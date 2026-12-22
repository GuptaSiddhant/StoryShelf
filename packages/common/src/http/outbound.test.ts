import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { guardedFetch } from "./outbound-fetch.ts";
import {
  assertOutboundUrl,
  checkOutboundUrl,
  configureOutbound,
  isBlockedAddress,
  OutboundRefusedError,
  outboundReasonText,
  type OutboundResolver,
} from "./outbound.ts";

const publicResolver: OutboundResolver = async () => [{ address: "93.184.216.34", family: 4 }];
const at =
  (...addresses: string[]): OutboundResolver =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

const init = (): { method: string; headers: Record<string, string>; signal: AbortSignal } => ({
  method: "GET",
  headers: {},
  signal: AbortSignal.timeout(5000),
});

afterEach(() => {
  configureOutbound();
});

describe("isBlockedAddress", () => {
  it.each([
    "127.0.0.1",
    "10.0.0.1",
    "172.16.5.4",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:169.254.169.254",
    "64:ff9b::a00:1",
    "garbage",
  ])("blocks %s", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])(
    "allows %s",
    (address) => {
      expect(isBlockedAddress(address)).toBe(false);
    },
  );
});

describe("assertOutboundUrl", () => {
  it("accepts a public https host", async () => {
    await expect(assertOutboundUrl("https://example.com/hook", publicResolver)).resolves.toEqual([
      { address: "93.184.216.34", family: 4 },
    ]);
  });

  it.each([
    "https://127.0.0.1/x",
    "https://10.0.0.1/x",
    "https://169.254.169.254/latest",
    "https://[::1]/x",
  ])("refuses the literal %s", async (url) => {
    await expect(assertOutboundUrl(url, publicResolver)).rejects.toMatchObject({
      reason: "address-not-public",
    });
  });

  it("refuses a name when any resolved address is private", async () => {
    await expect(
      assertOutboundUrl("https://evil.example/x", at("93.184.216.34", "10.0.0.1")),
    ).rejects.toMatchObject({ reason: "address-not-public" });
  });

  it("refuses http, userinfo, bad URLs and unresolvable hosts", async () => {
    expect(await checkOutboundUrl("http://example.com/x", publicResolver)).toBe("scheme-not-https");
    expect(await checkOutboundUrl("https://u:p@example.com/x", publicResolver)).toBe(
      "credentials-in-url",
    );
    expect(await checkOutboundUrl("nope", publicResolver)).toBe("invalid-url");
    expect(await checkOutboundUrl("https://x.example/", at())).toBe("unresolvable");
    expect(
      await checkOutboundUrl("https://x.example/", async () => {
        throw new Error("ENOTFOUND");
      }),
    ).toBe("unresolvable");
  });

  it("never puts the address or URL in the message", async () => {
    const error = await assertOutboundUrl("https://10.1.2.3/secret-path", publicResolver).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(OutboundRefusedError);
    expect((error as Error).message).not.toContain("10.1.2.3");
    expect((error as Error).message).not.toContain("secret-path");
    expect(outboundReasonText("address-not-public")).not.toMatch(/\d+\.\d+/u);
    expect(outboundReasonText("address-not-public")).toContain("outbound.allowHosts");
  });

  it("lets an allowlisted exact host reach a private address", async () => {
    configureOutbound({ allowHosts: ["GitLab.Internal.Example"] });
    await expect(
      assertOutboundUrl("https://gitlab.internal.example/api", at("10.0.0.5")),
    ).resolves.toHaveLength(1);
    expect(await checkOutboundUrl("https://other.internal.example/", at("10.0.0.5"))).toBe(
      "address-not-public",
    );
  });

  it("allows http only for an allowlisted host, and only with allowHttp", async () => {
    configureOutbound({ allowHosts: ["gitlab.internal.example"] });
    expect(await checkOutboundUrl("http://gitlab.internal.example/x", at("10.0.0.5"))).toBe(
      "scheme-not-https",
    );
    configureOutbound({ allowHttp: true });
    expect(await checkOutboundUrl("http://example.com/x", publicResolver)).toBe("scheme-not-https");
    configureOutbound({ allowHosts: ["gitlab.internal.example"], allowHttp: true });
    expect(await checkOutboundUrl("http://gitlab.internal.example/x", at("10.0.0.5"))).toBeNull();
    expect(await checkOutboundUrl("http://example.com/x", publicResolver)).toBe("scheme-not-https");
  });

  it("matches an expanded IPv6 entry against the URL's shortened form", async () => {
    configureOutbound({ allowHosts: ["[fd00:0:0:0:0:0:0:5]:8443"] });
    expect(await checkOutboundUrl("https://[fd00::5]:8443/", at("fd00::5"))).toBeNull();
    expect(await checkOutboundUrl("https://[fd00::5]/", at("fd00::5"))).toBe("address-not-public");
  });

  it("matches a host:port entry on that port only", async () => {
    configureOutbound({ allowHosts: ["gitlab.internal.example:8443"] });
    expect(await checkOutboundUrl("https://gitlab.internal.example:8443/", at("10.0.0.5"))).toBe(
      null,
    );
    expect(await checkOutboundUrl("https://gitlab.internal.example/", at("10.0.0.5"))).toBe(
      "address-not-public",
    );
  });

  it.each(["169.254.169.254", "fd00:ec2::254", "metadata.google.internal"])(
    "refuses to allowlist the metadata host %s",
    (host) => {
      expect(() => configureOutbound({ allowHosts: [host] })).toThrow(/metadata/u);
    },
  );

  it.each([
    ["169.254.169.254", "https://169.254.169.254/latest/meta-data/"],
    ["fd00:ec2::254", "https://[fd00:ec2::254]/latest/meta-data/"],
    ["metadata.google.internal", "https://metadata.google.internal/computeMetadata/v1/"],
  ])("refuses %s even when an allowlisted name resolves to it", async (address, url) => {
    configureOutbound({ allowHosts: ["gitlab.internal.example"], allowHttp: true });
    const resolver = address.includes(".google.") ? at("10.0.0.5") : at(address);
    expect(await checkOutboundUrl("https://gitlab.internal.example/", resolver)).toBe(
      address.includes(".google.") ? null : "address-not-public",
    );
    expect(await checkOutboundUrl(url, resolver)).toBe("address-not-public");
  });

  it("refuses an invalid allowlist entry without repeating it", () => {
    expect(() => configureOutbound({ allowHosts: ["https://secret.example/x"] })).toThrow(
      /^config\.outbound\.allowHosts: an entry has a scheme/u,
    );
    expect(() => configureOutbound({ allowHosts: ["https://secret.example/x"] })).not.toThrow(
      /secret/u,
    );
  });
});

describe("guardedFetch", () => {
  const servers: http.Server[] = [];
  afterEach(() => {
    for (const server of servers.splice(0)) {
      server.close();
    }
  });

  async function listen(handler: http.RequestListener): Promise<number> {
    const server = http.createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (server.address() as AddressInfo).port;
  }

  it("connects to the checked address and ignores later DNS", async () => {
    const port = await listen((_req, res) => res.end("ok"));
    configureOutbound({ allowHosts: ["hook.example"], allowHttp: true });
    const response = await guardedFetch(`http://hook.example:${port}/`, init(), at("127.0.0.1"));
    expect(await response.text()).toBe("ok");
  });

  it("refuses a redirect to a private address", async () => {
    const port = await listen((_req, res) => {
      res.writeHead(302, { location: "https://169.254.169.254/latest" });
      res.end();
    });
    configureOutbound({ allowHosts: ["hook.example"], allowHttp: true });
    await expect(
      guardedFetch(`http://hook.example:${port}/`, init(), (host) =>
        host === "hook.example" ? at("127.0.0.1")(host) : at("169.254.169.254")(host),
      ),
    ).rejects.toMatchObject({ reason: "address-not-public" });
  });

  it("refuses an allowlisted host's redirect to a private address that is not listed", async () => {
    const port = await listen((_req, res) => {
      res.writeHead(302, { location: `http://other.internal:${port}/` });
      res.end();
    });
    configureOutbound({ allowHosts: ["gitlab.internal"], allowHttp: true });
    await expect(
      guardedFetch(`http://gitlab.internal:${port}/`, init(), (host) =>
        host === "gitlab.internal" ? at("127.0.0.1")(host) : at("10.0.0.9")(host),
      ),
    ).rejects.toMatchObject({ reason: "scheme-not-https" });
    // Over https the same hop fails on its address.
    const secure = await listen((_req, res) => {
      res.writeHead(302, { location: "https://other.internal/" });
      res.end();
    });
    await expect(
      guardedFetch(`http://gitlab.internal:${secure}/`, init(), (host) =>
        host === "gitlab.internal" ? at("127.0.0.1")(host) : at("10.0.0.9")(host),
      ),
    ).rejects.toMatchObject({ reason: "address-not-public" });
  });

  it("bounds redirect hops", async () => {
    const port = await listen((_req, res) => {
      res.writeHead(302, { location: "/again" });
      res.end();
    });
    configureOutbound({ allowHosts: ["hook.example"], allowHttp: true });
    await expect(
      guardedFetch(`http://hook.example:${port}/`, init(), at("127.0.0.1")),
    ).rejects.toMatchObject({ reason: "too-many-redirects" });
  });

  it("sends a redirected POST as a GET without its body headers, and keeps a 307's body", async () => {
    const seen: { method?: string; length?: string; body: string }[] = [];
    const port = await listen((req, res) => {
      let body = "";
      req.on("data", (chunk: Buffer) => {
        body += chunk.toString();
      });
      req.on("end", () => {
        seen.push({ method: req.method, length: req.headers["content-length"], body });
        if (req.url === "/302" || req.url === "/307") {
          res.writeHead(Number(req.url.slice(1)), { location: "/done" });
        }
        res.end();
      });
    });
    configureOutbound({ allowHosts: ["a.example"], allowHttp: true });
    const post = {
      ...init(),
      method: "POST",
      headers: { "content-type": "text/plain", "content-length": "1" },
      body: "x",
    };
    await guardedFetch(`http://a.example:${port}/302`, post, at("127.0.0.1"));
    await guardedFetch(`http://a.example:${port}/307`, post, at("127.0.0.1"));
    expect(seen).toEqual([
      { method: "POST", length: "1", body: "x" },
      { method: "GET", length: undefined, body: "" },
      { method: "POST", length: "1", body: "x" },
      { method: "POST", length: "1", body: "x" },
    ]);
  });

  describe("redirect credentials", () => {
    it("drops credential headers on a cross-origin redirect", async () => {
      const headersAtB: Record<string, unknown> = {};
      const b = await listen((req, res) => {
        Object.assign(headersAtB, req.headers);
        res.end("ok");
      });
      const a = await listen((_req, res) => {
        res.writeHead(302, { location: `http://b.example:${b}/` });
        res.end();
      });
      configureOutbound({ allowHosts: ["a.example", "b.example"], allowHttp: true });
      await guardedFetch(
        `http://a.example:${a}/`,
        {
          ...init(),
          headers: { authorization: "Bearer s", "PRIVATE-TOKEN": "t", "content-type": "x/y" },
        },
        at("127.0.0.1"),
      );
      const headers = headersAtB;
      expect(headers["authorization"]).toBeUndefined();
      expect(headers["private-token"]).toBeUndefined();
    });

    it("keeps a 307 body's encoding across origins, and still no credentials", async () => {
      const seen: { encoding?: string; auth?: string; body: string }[] = [];
      const b = await listen((req, res) => {
        let body = "";
        req.on("data", (chunk: Buffer) => {
          body += chunk.toString("hex");
        });
        req.on("end", () => {
          seen.push({
            encoding: req.headers["content-encoding"],
            auth: req.headers.authorization,
            body,
          });
          res.end("ok");
        });
      });
      const a = await listen((req, res) => {
        req.resume();
        res.writeHead(307, { location: `http://b.example:${b}/` });
        res.end();
      });
      configureOutbound({ allowHosts: ["a.example", "b.example"], allowHttp: true });
      await guardedFetch(
        `http://a.example:${a}/`,
        {
          ...init(),
          method: "POST",
          headers: { authorization: "Bearer s", "content-encoding": "gzip", "content-length": "2" },
          body: new Uint8Array([0x1f, 0x8b]),
        },
        at("127.0.0.1"),
      );
      expect(seen).toEqual([{ encoding: "gzip", auth: undefined, body: "1f8b" }]);
    });

    it("keeps them on a same-origin redirect", async () => {
      const port = await listen((req, res) => {
        if (req.url === "/") {
          res.writeHead(302, { location: "/next" });
          res.end();
          return;
        }
        res.end(String(req.headers.authorization));
      });
      configureOutbound({ allowHosts: ["a.example"], allowHttp: true });
      const response = await guardedFetch(
        `http://a.example:${port}/`,
        { ...init(), headers: { authorization: "Bearer s" } },
        at("127.0.0.1"),
      );
      expect(await response.text()).toBe("Bearer s");
    });
  });
});
