/**
 * SSRF abuse cases on the outbound guard (threat model 6.1 and 6.2): how an attacker writes an
 * internal address in a URL, answers DNS with one, changes the answer between check and connect,
 * or redirects to one. Every case goes through the guard a project-set request uses, and the ones
 * that send assert that nothing internal was connected to. Hermetic: the only listener is loopback.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { httpBytes, httpJson, httpStatus, httpText } from "./http.ts";
import { guardedFetch, overrideGuardedNetwork } from "./outbound-fetch.ts";
import {
  checkOutboundUrl,
  configureOutbound,
  OutboundRefusedError,
  overrideOutboundResolver,
  type OutboundResolver,
} from "./outbound.ts";

const PUBLIC = "93.184.216.34";

/** A resolver that answers every name with `addresses`. */
const answering =
  (...addresses: string[]): OutboundResolver =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

const get = (): { method: string; headers: Record<string, string>; signal: AbortSignal } => ({
  method: "GET",
  headers: {},
  signal: AbortSignal.timeout(5000),
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  configureOutbound();
});

/** A loopback listener that counts its requests; closed after the test. */
async function listen(
  handler: http.RequestListener,
): Promise<{ port: number; paths: (string | undefined)[] }> {
  const paths: (string | undefined)[] = [];
  const server = http.createServer((request, response) => {
    paths.push(request.url);
    handler(request, response);
  });
  cleanups.push(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, paths };
}

describe("an internal address written into the URL", () => {
  it.each([
    ["loopback", "127.0.0.1"],
    ["loopback, another host in 127/8", "127.8.9.10"],
    ["loopback, short form", "127.1"],
    ["loopback, decimal", "2130706433"],
    ["loopback, hex", "0x7f000001"],
    ["loopback, octal", "0177.0.0.1"],
    ["loopback, trailing dot", "127.0.0.1."],
    ["loopback, fullwidth dots", "127。0。0。1"],
    ["loopback, enclosed digits", "①②⑦.⓪.⓪.①"],
    ["loopback, percent-encoded", "%31%32%37.0.0.1"],
    ["loopback, IPv6", "[::1]"],
    ["loopback, IPv4-mapped", "[::ffff:127.0.0.1]"],
    ["loopback, IPv4-mapped in hex", "[::ffff:7f00:1]"],
    ["loopback, IPv4-mapped and expanded", "[0:0:0:0:0:ffff:127.0.0.1]"],
    ["unspecified", "0.0.0.0"],
    ["unspecified, short form", "0"],
    ["unspecified, IPv6", "[::]"],
    ["RFC 1918, 10/8", "10.0.0.1"],
    ["RFC 1918, decimal", "167772161"],
    ["RFC 1918, 172.16/12 first", "172.16.0.1"],
    ["RFC 1918, 172.16/12 last", "172.31.255.254"],
    ["RFC 1918, 192.168/16", "192.168.1.1"],
    ["RFC 1918, IPv4-mapped", "[::ffff:10.0.0.1]"],
    ["carrier-grade NAT", "100.64.0.1"],
    ["link-local", "169.254.1.1"],
    ["link-local, IPv6", "[fe80::1]"],
    ["unique-local", "[fd12:3456::1]"],
    ["6to4 of a private address", "[2002:a00:1::]"],
    ["NAT64 of the metadata address", "[64:ff9b::a9fe:a9fe]"],
    ["loopback, IPv4-compatible", "[::127.0.0.1]"],
    ["loopback, IPv4-translated", "[::ffff:0:7f00:1]"],
    ["local-use NAT64 of the metadata address", "[64:ff9b:1::a9fe:a9fe]"],
    ["Teredo", "[2001:0:1::1]"],
    ["site-local", "[fec0::1]"],
    ["benchmarking", "198.19.255.254"],
    ["metadata", "169.254.169.254"],
    ["metadata, decimal", "2852039166"],
    ["metadata, hex", "0xa9fea9fe"],
    ["metadata, octal", "0251.0376.0251.0376"],
    ["metadata, IPv4-mapped", "[::ffff:169.254.169.254]"],
    ["metadata, IPv4-mapped in hex", "[::ffff:a9fe:a9fe]"],
    ["metadata, AWS IPv6", "[fd00:ec2::254]"],
    ["metadata, ECS task role", "169.254.170.2"],
    ["metadata, Alibaba", "100.100.100.200"],
    ["metadata, by name", "metadata.google.internal"],
    ["metadata, by name with a trailing dot", "METADATA.google.internal."],
  ])("is refused: %s (%s)", async (_label, host) => {
    // The resolver claims "public", so only the URL itself can be what refuses.
    expect(await checkOutboundUrl(`https://${host}/x`, answering(PUBLIC))).toBe(
      "address-not-public",
    );
    expect(await checkOutboundUrl(`https://${host}:8443/x`, answering(PUBLIC))).toBe(
      "address-not-public",
    );
  });

  it.each(["https://good.example@127.0.0.1/", "https://127.0.0.1:x@good.example/"])(
    "is refused when userinfo disguises the host: %s",
    async (url) => {
      expect(await checkOutboundUrl(url, answering(PUBLIC))).toBe("credentials-in-url");
    },
  );

  it.each([
    "http://good.example/",
    "file:///etc/passwd",
    "ftp://good.example/",
    "gopher://127.0.0.1:6379/_INFO",
    "data:text/plain,x",
    "unix:/var/run/docker.sock",
  ])("refuses the scheme of %s", async (url) => {
    expect(await checkOutboundUrl(url, answering(PUBLIC))).toBe("scheme-not-https");
  });
});

describe("a public name that resolves to an internal address", () => {
  it.each([
    ["loopback", ["127.0.0.1"]],
    ["IPv6 loopback", ["::1"]],
    ["RFC 1918", ["10.1.2.3"]],
    ["metadata", ["169.254.169.254"]],
    ["AWS IPv6 metadata", ["fd00:ec2::254"]],
    ["IPv4-mapped metadata", ["::ffff:169.254.169.254"]],
    ["expanded IPv4-mapped loopback", ["0:0:0:0:0:ffff:7f00:1"]],
    ["link-local with a zone", ["fe80::1%eth0"]],
    ["public first, private second", [PUBLIC, "192.168.0.1"]],
    ["public IPv4, private IPv6", [PUBLIC, "fd00::1"]],
    ["something that is not an address", ["not-an-address"]],
  ])("is refused: %s", async (_label, addresses) => {
    expect(await checkOutboundUrl("https://hook.example/", answering(...addresses))).toBe(
      "address-not-public",
    );
  });

  it("stays refused for metadata when the operator listed the name", async () => {
    configureOutbound({ allowHosts: ["gitlab.internal"], allowHttp: true });
    for (const address of [
      "169.254.169.254",
      "fd00:ec2::254",
      "::ffff:a9fe:a9fe",
      "::a9fe:a9fe",
      "::ffff:0:a9fe:a9fe",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b:1::a9fe:a9fe",
      "64:ff9b::6464:64c8",
      "2002:a9fe:a9fe::1",
    ]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one policy, checked address by address
      const reason = await checkOutboundUrl("http://gitlab.internal/", answering(address));
      expect(reason, address).toBe("address-not-public");
    }
  });
});

describe("DNS rebinding", () => {
  it("resolves once per request and connects to the checked answer, not a later one", async () => {
    const { port, paths } = await listen((_request, response) => response.end("checked"));
    configureOutbound({ allowHosts: ["rebind.example"], allowHttp: true });
    let lookups = 0;
    // The second answer is a closed address: a second lookup would fail or land elsewhere.
    const rebinding: OutboundResolver = async (host) => {
      lookups += 1;
      return await answering(lookups === 1 ? "127.0.0.1" : "169.254.169.254")(host);
    };
    const response = await guardedFetch(`http://rebind.example:${port}/hook`, get(), rebinding);
    expect(await response.text()).toBe("checked");
    expect({ lookups, paths }).toEqual({ lookups: 1, paths: ["/hook"] });
  });

  it("checks the name again on a redirect to the same host", async () => {
    const { port, paths } = await listen((_request, response) => {
      response.writeHead(302, { location: "/second" });
      response.end();
    });
    configureOutbound({ allowHosts: ["rebind.example"], allowHttp: true });
    let lookups = 0;
    const rebinding: OutboundResolver = async (host) => {
      lookups += 1;
      return await answering(lookups === 1 ? "127.0.0.1" : "169.254.169.254")(host);
    };
    await expect(
      guardedFetch(`http://rebind.example:${port}/first`, get(), rebinding),
    ).rejects.toMatchObject({ reason: "address-not-public" });
    expect(paths).toEqual(["/first"]);
  });
});

/** Send through the guard to a public host whose answer redirects to `location`. */
async function follow(location: string, status: number): Promise<{ sent: string[]; e: unknown }> {
  const sent: string[] = [];
  cleanups.push(
    overrideGuardedNetwork({
      // oxlint-disable-next-line eslint/require-await -- the transport is async by contract
      transport: async (target) => {
        sent.push(target);
        return new Response(null, { status, headers: { location } });
      },
    }),
  );
  const e = await guardedFetch("https://hook.example/", { ...get(), method: "POST" }, (host) =>
    answering(host === "hook.example" ? PUBLIC : "10.0.0.9")(host),
  ).catch((error: unknown) => error);
  return { sent, e };
}

describe("a redirect to an internal host", () => {
  const targets = [
    ["loopback", "https://127.0.0.1/admin", "address-not-public"],
    ["decimal loopback", "https://2130706433/", "address-not-public"],
    ["metadata", "https://169.254.169.254/latest/meta-data/", "address-not-public"],
    ["metadata over http", "http://169.254.169.254/latest/meta-data/", "scheme-not-https"],
    ["a name that resolves inside", "https://internal.example/", "address-not-public"],
    ["a scheme-relative internal host", "//10.0.0.1/", "address-not-public"],
    ["a local file", "file:///etc/passwd", "scheme-not-https"],
  ] as const;

  for (const status of [301, 302, 303, 307, 308]) {
    it.each(targets)(`is refused unsent on a ${status}: %s`, async (_label, location, reason) => {
      const { sent, e } = await follow(location, status);
      expect(e).toBeInstanceOf(OutboundRefusedError);
      expect(e).toMatchObject({ reason });
      expect(sent).toEqual(["https://hook.example/"]);
    });
  }
});

describe("every request helper with a project destination", () => {
  const helpers = { httpJson, httpText, httpStatus, httpBytes };

  it.each(Object.entries(helpers))(
    "%s refuses before connecting, does not retry, and names no address",
    async (_name, request) => {
      const { port, paths } = await listen((_request, response) => response.end("{}"));
      let lookups = 0;
      cleanups.push(
        overrideOutboundResolver(async (host) => {
          lookups += 1;
          return await answering("127.0.0.1")(host);
        }),
      );
      const error = await request(`https://hook.example:${port}/SECRETPATH`, {
        destination: "project",
        retries: 3,
      }).catch((refusal: unknown) => refusal);
      expect(error).toBeInstanceOf(OutboundRefusedError);
      expect(String((error as Error).stack)).not.toMatch(/127\.0\.0\.1|SECRETPATH|hook\.example/u);
      expect({ lookups, paths }).toEqual({ lookups: 1, paths: [] });
    },
  );
});
