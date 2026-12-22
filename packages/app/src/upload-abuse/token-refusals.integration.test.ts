/**
 * What a caller learns from the token routes (#1654, threat model 3.6, 3.7 and 3.9): every refusal
 * is the same answer, headers and body, in about the same time, whatever was wrong with the token;
 * successes and refusals alike are `private, no-store` and `no-referrer`; one per-IP bucket covers
 * `/_s/`, `/_r/` and `/_x/` and is counted before the token is read; and no token reaches the log.
 */
import { STORYBOOK_TOKEN_SOURCE } from "@storyshelf/core/utils";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ACCEPTS,
  bootTokens,
  FOREIGN,
  forge,
  nowSeconds,
  PREVIOUS,
  ROUTES,
  type TokenRoute,
  type TokenShelf,
} from "./token-boot.ts";

/** Headers that differ per request by design: an id and a counter, never a verdict. */
const PER_REQUEST = new Set(["x-request-id", "x-ratelimit-remaining", "date"]);

const scratches: string[] = [];
const booted: TokenShelf[] = [];

afterAll(async () => {
  try {
    await Promise.all(booted.map(async (t) => await t.shelf.app.lifecycle.teardown()));
  } finally {
    await Promise.all(
      scratches.map(async (dir) => await rm(dir, { recursive: true, force: true })),
    );
  }
});

async function boot(
  options: Omit<Parameters<typeof bootTokens>[0], "scratchDir"> = {},
): Promise<TokenShelf> {
  const scratchDir = await mkdtemp(join(tmpdir(), "storyshelf-token-refusals-"));
  scratches.push(scratchDir);
  const t = await bootTokens({ scratchDir, ...options });
  booted.push(t);
  return t;
}

/** One way a request to `route` is refused, and how to send it. */
interface Refusal {
  name: string;
  send: () => Promise<Response>;
}

/** Every kind of refusal a route has, each a request that must get the one 404. */
function refusalsOf(t: TokenShelf, route: TokenRoute): Refusal[] {
  const purpose = ACCEPTS[route];
  const good = t.sign(purpose);
  const [payload = "", signature = ""] = good.split(".");
  const other = route === "/_s/" ? "read" : "capture";
  const claims = (exp: number, named = purpose): string =>
    `${t.a.project.id}:${t.a.buildId}:${String(exp)}:${named}`;
  const on =
    (token: string, rest = t.a.file, headers: Record<string, string> = {}) =>
    async () =>
      await t.request(route, token, rest, { headers });
  const refusals: Refusal[] = [
    { name: "malformed", send: on("garbage") },
    { name: "truncated", send: on(good.slice(0, -1)) },
    {
      name: "bad signature",
      send: on(`${payload}.${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`),
    },
    {
      name: "another build's payload",
      send: on(
        `${t.sign(purpose, { projectId: t.b.project.id, buildId: t.b.buildId }).split(".")[0] ?? ""}.${signature}`,
      ),
    },
    { name: "foreign secret", send: on(t.sign(purpose, { secret: FOREIGN })) },
    { name: "wrong purpose", send: on(t.sign(other)) },
    {
      name: "no purpose",
      send: on(forge(`${t.a.project.id}:${t.a.buildId}:${String(nowSeconds() + 30)}`, purpose)),
    },
    { name: "expired", send: on(forge(claims(nowSeconds() - 10), purpose)) },
    { name: "beyond the ceiling", send: on(forge(claims(nowSeconds() + 90_000), purpose)) },
    { name: "unknown build", send: on(t.sign(purpose, { buildId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" })) },
    { name: "build of another project", send: on(t.sign(purpose, { projectId: t.b.project.id })) },
    { name: "bad path", send: on(good, "%2e%2e/index.html") },
  ];
  // A good exchange sets the cookie and sends the browser on before any file is looked up.
  if (route !== "/_x/") {
    refusals.push({ name: "no such file", send: on(good, "assets/none.js") });
  }
  if (route !== "/_s/") {
    refusals.push({ name: "previous secret", send: on(t.sign(purpose, { secret: PREVIOUS })) });
  }
  if (route === "/_s/") {
    refusals.push({
      name: "session cookie",
      send: on(good, t.a.file, { cookie: "__Host-storyshelf_session=s" }),
    });
  }
  if (route === "/_x/") {
    refusals.push(
      {
        name: "not a navigation",
        send: on(good, t.a.file, { "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" }),
      },
      {
        name: "another build's host",
        send: async () => await t.request(route, good, t.a.file, { hostBuildId: t.b.buildId }),
      },
    );
  }
  return refusals;
}

/** A refusal as a caller sees it, without the per-request headers. */
async function observed(response: Response): Promise<string> {
  const headers = [...response.headers.entries()]
    .filter(([name]) => !PER_REQUEST.has(name))
    .toSorted(([left], [right]) => left.localeCompare(right));
  return JSON.stringify({ status: response.status, headers, body: await response.text() });
}

describe("refusal identity", () => {
  let t: TokenShelf;
  beforeAll(async () => {
    t = await boot();
  });

  it.each(ROUTES)(
    "%s answers every refusal with the same status, headers and body",
    async (route) => {
      const refusals = refusalsOf(t, route);
      const seen = new Map<string, string[]>();
      for (const refusal of refusals) {
        // oxlint-disable-next-line no-await-in-loop -- one request at a time keeps the counter's header out of it
        const answer = await observed(await refusal.send());
        seen.set(answer, [...(seen.get(answer) ?? []), refusal.name]);
      }
      expect([...seen.values()]).toEqual([refusals.map((refusal) => refusal.name)]);
      const [answer = ""] = seen.keys();
      const { status, headers, body } = JSON.parse(answer) as {
        status: number;
        headers: [string, string][];
        body: string;
      };
      expect(status).toBe(404);
      expect(body).toBe("Not found");
      const named = new Map(headers);
      expect(named.get("cache-control")).toBe("private, no-store");
      expect(named.get("referrer-policy")).toBe("no-referrer");
      expect(named.get("x-content-type-options")).toBe("nosniff");
      for (const absent of [
        "set-cookie",
        "etag",
        "location",
        "access-control-allow-origin",
        "last-modified",
      ]) {
        expect(named.has(absent)).toBe(false);
      }
    },
  );

  it("answers a refusal on /_s/ and on /_r/ alike", async () => {
    const capture = await observed(await refusalsOf(t, "/_s/")[0]!.send());
    const read = await observed(await refusalsOf(t, "/_r/")[0]!.send());
    expect(read).toBe(capture);
  });

  it.each(ROUTES)(
    "%s refuses in about the same time whatever was wrong (tolerant)",
    async (route) => {
      const refusals = refusalsOf(t, route);
      const ROUNDS = 15;
      const times = new Map<string, number[]>(refusals.map((refusal) => [refusal.name, []]));
      for (let round = 0; round < ROUNDS; round += 1) {
        for (const refusal of refusals) {
          const started = performance.now();
          // oxlint-disable-next-line no-await-in-loop -- interleaved and serial, so load hits every kind alike
          await (await refusal.send()).arrayBuffer();
          times.get(refusal.name)?.push(performance.now() - started);
        }
      }
      const medians = [...times.values()].map(
        (samples) => samples.toSorted((x, y) => x - y)[Math.floor(ROUNDS / 2)] ?? 0,
      );
      // In-process answers take about a millisecond; a refusal that did measurably more work for one
      // kind of token (a lookup, a retry, a sleep) shows up as tens of milliseconds.
      expect(Math.max(...medians) - Math.min(...medians)).toBeLessThan(50);
    },
  );
});

describe("cache headers on success", () => {
  let t: TokenShelf;
  beforeAll(async () => {
    t = await boot();
  });

  it.each(ROUTES)("%s answers its own token private, no-store and referrer-less", async (route) => {
    const response = await t.request(route, t.sign(ACCEPTS[route]), t.a.file);
    expect(response.status).toBe(route === "/_x/" ? 302 : 200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).not.toMatch(/public|s-maxage|max-age/u);
  });

  it("gives a capture answer no freshness from a request header or query", async () => {
    const response = await t.shelf.app.request(
      `https://shelf.example.com/_s/${t.sign("capture")}/${t.a.file}?max-age=31536000&cache=public`,
      { headers: { "cache-control": "max-age=31536000", pragma: "cache" } },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
});

/** The headers of a request from client `address`. */
function ip(address: string): Record<string, string> {
  return { "x-forwarded-for": address };
}

describe("one rate-limit bucket per client IP for /_s/, /_r/ and /_x/", () => {
  const LIMIT = 4;

  it("counts every route in one bucket, before the token is read, and answers 429 alike", async () => {
    const t = await boot({ storybookUrlRateLimit: LIMIT });
    const from = ip("203.0.113.20");
    const spent = [
      await t.request("/_s/", "garbage", t.a.file, { headers: from }),
      await t.request("/_r/", "garbage", t.a.file, { headers: from }),
      await t.request("/_x/", "garbage", t.a.file, { headers: from }),
      await t.request("/_r/", t.sign("read"), t.a.file, { headers: from }),
    ];
    expect(spent.map((response) => response.status)).toEqual([404, 404, 404, 200]);
    const limited = [
      await t.request("/_s/", t.sign("capture"), t.a.file, { headers: from }),
      await t.request("/_r/", t.sign("read"), t.a.file, { headers: from }),
      await t.request("/_x/", t.sign("exchange"), t.a.file, { headers: from }),
      await t.request("/_s/", "garbage", t.a.file, { headers: from }),
      await t.shelf.app.request(`https://shelf.example.com/%5Fr/${t.sign("read")}/${t.a.file}`, {
        headers: from,
      }),
    ];
    expect(limited.map((response) => response.status)).toEqual(limited.map(() => 429));
    const bodies = await Promise.all(limited.map(async (response) => await response.text()));
    expect(new Set(bodies).size).toBe(1);
    for (const response of limited) {
      expect(response.headers.get("set-cookie")).toBeNull();
    }
  });

  it("gives another client IP its own bucket", async () => {
    const t = await boot({ storybookUrlRateLimit: LIMIT });
    for (let i = 0; i < LIMIT + 1; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the bucket must be spent before the next client asks
      await t.request("/_s/", "garbage", t.a.file, { headers: ip("203.0.113.21") });
    }
    expect(
      (await t.request("/_r/", "garbage", t.a.file, { headers: ip("203.0.113.21") })).status,
    ).toBe(429);
    const other = await t.request("/_r/", t.sign("read"), t.a.file, {
      headers: ip("198.51.100.21"),
    });
    expect(other.status).toBe(200);
  });
});

describe("logs", () => {
  it("never carries a token, valid or not, decoded or not, at any level", async () => {
    const lines: string[] = [];
    const logger = pino(
      { level: "trace" },
      {
        write: (line: string) => {
          lines.push(line);
        },
      },
    );
    const t = await boot({ logger });
    const tokens = ROUTES.map((route) => [route, t.sign(ACCEPTS[route])] as const);
    for (const [route, token] of tokens) {
      for (const rest of [t.a.file, "assets/none.js", "%2e%2e/index.html"]) {
        // oxlint-disable-next-line no-await-in-loop -- one request at a time
        await t.request(route, token, rest);
      }
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      await t.request(route, token.replaceAll("-", "%2D"), t.a.file);
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      await t.request(route, `${token.slice(0, -1)}A`, t.a.file);
    }
    await t.shelf.app.request(`https://shelf.example.com/%5Fs/${t.sign("capture")}/${t.a.file}`);
    const logged = lines.join("\n");
    // The request log saw every route, through redaction.
    for (const route of ROUTES) {
      expect(logged).toContain(`${route}[redacted]`);
    }
    const decoded = decodeURIComponent(logged.replaceAll(/%(?![0-9A-Fa-f]{2})/gu, "%25"));
    for (const [, token] of tokens) {
      const [payload = "", signature = ""] = token.split(".");
      for (const text of [logged, decoded]) {
        expect(text).not.toContain(signature);
        expect(text).not.toContain(payload);
        expect(text).not.toContain(signature.slice(0, 20));
      }
    }
    expect(new RegExp(STORYBOOK_TOKEN_SOURCE, "u").test(decoded)).toBe(false);
  });
});
