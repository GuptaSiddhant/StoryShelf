import { configureOutbound, guardedFetch, type OutboundResolver } from "@storyshelf/core/utils";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_FORWARD_BODY_BYTES } from "./egress-forward.ts";
import { startEgressProxy, type EgressProxy } from "./egress-proxy.ts";

const PUBLIC = "93.184.216.34";

/** A loopback HTTP server that answers `name` and counts what reached it. */
async function counting(
  name: string,
  handler?: http.RequestListener,
): Promise<{ origin: string; port: number; hits: () => number; close: () => Promise<void> }> {
  let hits = 0;
  const server = http.createServer((request, response) => {
    hits += 1;
    if (handler) handler(request, response);
    else response.end(name);
  });
  server.on("connect", (_request, socket) => {
    hits += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    port,
    hits: () => hits,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}

/** A resolver that answers from a table, else the public test address. */
function resolverOf(table: Record<string, string[]> = {}): OutboundResolver {
  return async (host) => {
    await Promise.resolve();
    return (table[host] ?? [PUBLIC]).map((address) => ({
      address,
      family: address.includes(":") ? 6 : 4,
    }));
  };
}

/** A proxied `GET` of an absolute `http` URL: status and body. */
async function get(proxy: EgressProxy, url: string): Promise<{ status: number; body: string }> {
  const { port } = new URL(proxy.proxy.server);
  return await new Promise((resolve, reject) => {
    const request = http.request(
      { host: "127.0.0.1", port, path: url, headers: { host: new URL(url).host } },
      (response) => {
        let body = "";
        response.on("data", (chunk: Buffer) => {
          body += chunk.toString();
        });
        response.on("end", () => {
          resolve({ status: response.statusCode ?? 0, body });
        });
        response.on("error", reject);
      },
    );
    request.on("error", reject);
    request.end();
  });
}

/** The status of a proxied `POST` that announces `length` bytes and sends `sent` of them. */
async function postStatus(
  proxy: EgressProxy,
  url: string,
  length: number,
  sent: number,
): Promise<number> {
  const { port } = new URL(proxy.proxy.server);
  return await new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        method: "POST",
        path: url,
        headers: { host: new URL(url).host, "content-length": String(length) },
      },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      },
    );
    request.on("error", reject);
    request.write(Buffer.alloc(sent));
  });
}

/** A socket the test closes itself may report the close as an error; nothing to do. */
function ignoreError(): void {
  // Expected while the proxy shuts down.
}

/** The status line a `CONNECT` to `authority` gets. */
async function connectLine(proxy: EgressProxy, authority: string): Promise<string> {
  const { port } = new URL(proxy.proxy.server);
  return await new Promise((resolve, reject) => {
    const socket = net.connect(Number(port), "127.0.0.1", () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    socket.once("data", (chunk: Buffer) => {
      resolve(chunk.toString().split("\r\n")[0] ?? "");
      socket.destroy();
    });
    socket.on("error", reject);
  });
}

const cleanup: (() => Promise<void>)[] = [];
let own: Awaited<ReturnType<typeof counting>>;
let other: Awaited<ReturnType<typeof counting>>;

beforeEach(async () => {
  own = await counting("own build");
  other = await counting("other service");
  cleanup.push(own.close, other.close);
});

afterEach(async () => {
  configureOutbound();
  await Promise.all(cleanup.splice(0).map(async (close) => await close()));
});

/** A proxy for the `own` build whose tunnels reach `other` whatever address they were sent to. */
async function proxyFor(
  resolve: OutboundResolver = resolverOf(),
  timeoutMs?: number,
): Promise<{ proxy: EgressProxy; connected: { host: string; port: number }[] }> {
  const connected: { host: string; port: number }[] = [];
  const proxy = await startEgressProxy({
    base: `${own.origin}/`,
    resolve,
    fetcher: async (url, init) => await guardedFetch(url, init, resolve),
    timeoutMs,
    connect: (to) => {
      connected.push(to);
      return net.connect(other.port, "127.0.0.1");
    },
  });
  cleanup.push(proxy.close);
  return { proxy, connected };
}

describe("the capture browser's egress proxy", () => {
  it("serves the build's own origin directly", async () => {
    const { proxy } = await proxyFor();
    expect(await get(proxy, `${own.origin}/iframe.html`)).toEqual({
      status: 200,
      body: "own build",
    });
    expect(own.hits()).toBe(1);
  });

  it("refuses plain http to another loopback port, without reaching it", async () => {
    const { proxy } = await proxyFor();
    expect((await get(proxy, `${other.origin}/`)).status).toBe(403);
    expect((await get(proxy, "http://localhost:9/")).status).toBe(403);
    expect(other.hits()).toBe(0);
  });

  it.each([
    ["loopback", "127.0.0.1:443"],
    ["IPv6 loopback", "[::1]:443"],
    ["a name for loopback", "localhost:443"],
    ["RFC 1918 (10/8)", "10.0.0.5:443"],
    ["RFC 1918 (172.16/12)", "172.16.4.2:443"],
    ["RFC 1918 (192.168/16)", "192.168.1.10:443"],
    ["link-local", "169.254.10.10:443"],
    ["the metadata address", "169.254.169.254:443"],
    ["the metadata name", "metadata.google.internal:443"],
    ["a name resolving to RFC 1918", "intranet.example.com:443"],
    ["a name with one private address among public ones", "mixed.example.com:443"],
  ])("refuses a tunnel to %s and opens no connection", async (_name, authority) => {
    const { proxy, connected } = await proxyFor(
      resolverOf({
        localhost: ["127.0.0.1"],
        "intranet.example.com": ["10.1.2.3"],
        "mixed.example.com": [PUBLIC, "192.168.0.9"],
      }),
    );
    expect(await connectLine(proxy, authority)).toBe("HTTP/1.1 403 Forbidden");
    expect(connected).toEqual([]);
  });

  it("tunnels to a public host at the address it checked", async () => {
    const { proxy, connected } = await proxyFor();
    expect(await connectLine(proxy, "fonts.example.com:443")).toBe(
      "HTTP/1.1 200 Connection Established",
    );
    expect(connected).toEqual([{ host: PUBLIC, port: 443 }]);
  });

  it("connects to the address it checked, never resolving the name again", async () => {
    const answers = [[PUBLIC], ["127.0.0.1"]];
    const resolve = vi.fn<OutboundResolver>(async () => {
      await Promise.resolve();
      return (answers.shift() ?? ["127.0.0.1"]).map((address) => ({ address, family: 4 }));
    });
    const { proxy, connected } = await proxyFor(resolve);
    expect(await connectLine(proxy, "cdn.example.com:443")).toBe(
      "HTTP/1.1 200 Connection Established",
    );
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(connected).toEqual([{ host: PUBLIC, port: 443 }]);
  });

  it("checks every redirect of a plain http request again", async () => {
    const redirector = await counting("redirector", (_request, response) => {
      response.writeHead(302, { location: `${other.origin}/` });
      response.end();
    });
    cleanup.push(redirector.close);
    configureOutbound({ allowHosts: [`127.0.0.1:${String(redirector.port)}`], allowHttp: true });
    const { proxy } = await proxyFor();
    expect((await get(proxy, `${redirector.origin}/`)).status).toBe(403);
    expect(redirector.hits()).toBe(1);
    expect(other.hits()).toBe(0);
  });

  it("passes an operator-listed plain http host's answer through", async () => {
    configureOutbound({ allowHosts: [`127.0.0.1:${String(other.port)}`], allowHttp: true });
    const { proxy } = await proxyFor();
    expect(await get(proxy, `${other.origin}/x`)).toEqual({ status: 200, body: "other service" });
  });

  it("refuses a WebSocket upgrade sent without CONNECT", async () => {
    const { proxy } = await proxyFor();
    const { port } = new URL(proxy.proxy.server);
    const closed = await new Promise<boolean>((resolve) => {
      const socket = net.connect(Number(port), "127.0.0.1", () => {
        socket.write(
          `GET ${other.origin}/ HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n`,
        );
      });
      socket.on("close", () => {
        resolve(true);
      });
      socket.on("error", () => {
        resolve(true);
      });
    });
    expect(closed).toBe(true);
    expect(other.hits()).toBe(0);
  });

  it("answers a refused destination before reading the request body", async () => {
    const { proxy } = await proxyFor();
    expect(await postStatus(proxy, `${other.origin}/upload`, 1024, 0)).toBe(403);
    expect(other.hits()).toBe(0);
  });

  it("refuses a request body over the limit for an operator-listed host", async () => {
    configureOutbound({ allowHosts: [`127.0.0.1:${String(other.port)}`], allowHttp: true });
    const { proxy } = await proxyFor();
    const size = MAX_FORWARD_BODY_BYTES + 1;
    expect(await postStatus(proxy, `${other.origin}/upload`, size, size)).toBe(413);
    expect(other.hits()).toBe(0);
  });

  it("ends an upload that stops arriving at the request deadline", async () => {
    configureOutbound({ allowHosts: [`127.0.0.1:${String(other.port)}`], allowHttp: true });
    const { proxy } = await proxyFor(resolverOf(), 200);
    const started = Date.now();
    const status = await postStatus(proxy, `${other.origin}/upload`, 1024, 10).catch(() => 0);
    expect(Date.now() - started).toBeLessThan(5000);
    expect([0, 403]).toContain(status);
    expect(other.hits()).toBe(0);
  });

  it("ends the browser's answer when a host's body fails, and keeps serving", async () => {
    const failing = await counting("failing", (_request, response) => {
      response.writeHead(200, { "content-length": "100" });
      response.write("partial", () => {
        setTimeout(() => response.socket?.destroy(), 20);
      });
    });
    cleanup.push(failing.close);
    configureOutbound({ allowHosts: [`127.0.0.1:${String(failing.port)}`], allowHttp: true });
    const { proxy } = await proxyFor();
    await expect(get(proxy, `${failing.origin}/`)).rejects.toThrow();
    expect(await get(proxy, `${own.origin}/`)).toEqual({ status: 200, body: "own build" });
  });

  it("opens no connection for a browser that left while the name resolved", async () => {
    const { promise: held, resolve: release } = Promise.withResolvers<null>();
    const resolve = vi.fn<OutboundResolver>(async () => {
      await held;
      return [{ address: PUBLIC, family: 4 }];
    });
    const { proxy, connected } = await proxyFor(resolve);
    const { port } = new URL(proxy.proxy.server);
    const socket = net.connect(Number(port), "127.0.0.1", () => {
      socket.write("CONNECT cdn.example.com:443 HTTP/1.1\r\nHost: cdn.example.com:443\r\n\r\n");
    });
    await vi.waitFor(() => {
      expect(resolve).toHaveBeenCalled();
    });
    socket.destroy();
    await new Promise((done) => setTimeout(done, 50));
    release(null);
    await new Promise((done) => setTimeout(done, 50));
    expect(connected).toEqual([]);
  });

  it("closes while a tunnel is still open", async () => {
    const { proxy } = await proxyFor();
    const { port } = new URL(proxy.proxy.server);
    const socket = net.connect(Number(port), "127.0.0.1", () => {
      socket.write("CONNECT cdn.example.com:443 HTTP/1.1\r\nHost: cdn.example.com:443\r\n\r\n");
    });
    socket.on("error", ignoreError);
    await new Promise((done) => socket.once("data", done));
    const ended = new Promise((done) => socket.once("close", done));
    await proxy.close();
    await ended;
    expect(socket.destroyed).toBe(true);
  });
});
