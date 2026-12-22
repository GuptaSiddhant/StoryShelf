/**
 * Abuse cases for the token routes (#1654, threat model 3.1 to 3.5 and 3.8): every purpose on every
 * route, lifetimes, the secret rotation, tampering, another build or project, and paths that try to
 * leave the build. Each route accepts its own purpose for its own build and nothing else, and every
 * refusal is the one 404 (its identity is `token-refusals.integration.test.ts`'s).
 */
import {
  MAX_STORYBOOK_URL_TTL,
  STORYBOOK_EXCHANGE_TTL,
  STORYBOOK_READ_TTL,
  type StorybookTokenPurpose,
} from "@storyshelf/core/utils";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ACCEPTS,
  bootTokens,
  FOREIGN,
  forge,
  nowSeconds,
  originOf,
  PREVIOUS,
  ROUTES,
  type TokenRoute,
  type TokenShelf,
} from "./token-boot.ts";

const PURPOSES: readonly StorybookTokenPurpose[] = ["capture", "read", "exchange", "cookie"];
/** The longest each route's purpose may claim. */
const CEILING: Record<TokenRoute, number> = {
  "/_s/": MAX_STORYBOOK_URL_TTL,
  "/_r/": STORYBOOK_READ_TTL,
  "/_x/": STORYBOOK_EXCHANGE_TTL,
};

let scratch = "";
let t: TokenShelf;

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "storyshelf-token-routes-"));
  t = await bootTokens({ scratchDir: scratch });
});

afterAll(async () => {
  try {
    await t.shelf.app.lifecycle.teardown();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

/** Whether the answer opened the build: its bytes, or the exchange's cookie and redirect. */
function opened(route: TokenRoute, response: Response, body: string): boolean {
  if (route === "/_x/") {
    return response.status === 302 && response.headers.get("set-cookie") !== null;
  }
  return response.status === 200 && body === t.a.body;
}

/** Ask for build A's file under `token` on `route`, and expect the one refusal. */
async function expectRefused(route: TokenRoute, token: string, rest = t.a.file): Promise<void> {
  const response = await t.request(route, token, rest);
  const body = await response.text();
  expect(opened(route, response, body)).toBe(false);
  expect(response.status).toBe(404);
  expect(body).toBe("Not found");
}

/** `text` with the character at `at` changed. */
function flip(text: string, at: number): string {
  return `${text.slice(0, at)}${text[at] === "A" ? "B" : "A"}${text.slice(at + 1)}`;
}

/** Variants of a valid token that must not open anything. */
function tampered(token: string, other: string): string[] {
  const [payload = "", signature = ""] = token.split(".");
  const [otherPayload = ""] = other.split(".");
  return [
    ...[0, 21, signature.length - 1].map((at) => `${payload}.${flip(signature, at)}`),
    ...[0, payload.length - 1].map((at) => `${flip(payload, at)}.${signature}`),
    `${otherPayload}.${signature}`,
    `${payload}.${signature.slice(0, -1)}`,
    `${payload.slice(1)}.${signature}`,
    `${payload}.`,
    `.${signature}`,
    payload,
    `${payload}${signature}`,
    `${payload}.${signature}A`,
    `${payload}.${signature}=`,
    `${payload}=.${signature}`,
    `${payload}.${signature.toUpperCase()}`,
    `${payload}.${signature.replaceAll("-", "+").replaceAll("_", "%2F")}`,
    `${payload}%2E${signature}x`,
    `%20${token}`,
    `${token}%20`,
    `${token}.${signature}`,
    `${token}${token}`,
  ].filter((variant) => decodeURIComponent(variant) !== token);
}

/** What `rest` under a good token answers, after the exchange's redirect on its own host. */
async function reach(route: TokenRoute, token: string, rest: string): Promise<Response> {
  const response = await t.request(route, token, rest);
  if (route !== "/_x/" || response.status !== 302) {
    return response;
  }
  const location = response.headers.get("location") ?? "";
  // The exchange only ever sends the browser on to a path of the same host.
  expect(location.startsWith("/")).toBe(true);
  expect(location.startsWith("//")).toBe(false);
  const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  return await t.shelf.app.request(`${originOf(route, t.a.buildId)}${location}`, {
    headers: { cookie },
  });
}

describe("purposes", () => {
  const matrix = ROUTES.flatMap((route) => PURPOSES.map((purpose) => [route, purpose] as const));

  it.each(matrix)(
    "%s with a %s token opens the build only when it is the route's own",
    async (route, purpose) => {
      const response = await t.request(route, t.sign(purpose), t.a.file);
      const body = await response.text();
      expect(opened(route, response, body)).toBe(ACCEPTS[route] === purpose);
      if (ACCEPTS[route] !== purpose) {
        expect(response.status).toBe(404);
      }
    },
  );

  it.each(ROUTES)(
    "%s refuses a token that names no purpose, under any purpose's key",
    async (route) => {
      const claims = `${t.a.project.id}:${t.a.buildId}:${String(nowSeconds() + 50)}`;
      for (const purpose of PURPOSES) {
        // oxlint-disable-next-line no-await-in-loop -- one key at a time keeps failures readable
        await expectRefused(route, forge(claims, purpose));
      }
    },
  );

  it.each(ROUTES)(
    "%s refuses a token whose claims name its purpose but whose key is another's",
    async (route) => {
      const claims = `${t.a.project.id}:${t.a.buildId}:${String(nowSeconds() + 50)}:${ACCEPTS[route]}`;
      for (const key of PURPOSES.filter((purpose) => purpose !== ACCEPTS[route])) {
        // oxlint-disable-next-line no-await-in-loop -- one key at a time keeps failures readable
        await expectRefused(route, forge(claims, key));
      }
    },
  );

  it("a forged token signed the way the server signs opens its own route (the forge is faithful)", async () => {
    const claims = `${t.a.project.id}:${t.a.buildId}:${String(nowSeconds() + 50)}:read`;
    const response = await t.request("/_r/", forge(claims, "read"), t.a.file);
    expect(await response.text()).toBe(t.a.body);
  });
});

describe("lifetimes", () => {
  it.each(ROUTES)("%s refuses an expired token and one that expires this second", async (route) => {
    const purpose = ACCEPTS[route];
    await expectRefused(route, t.sign(purpose, { now: Date.now() - (CEILING[route] + 5) * 1000 }));
    const boundary = forge(
      `${t.a.project.id}:${t.a.buildId}:${String(nowSeconds())}:${purpose}`,
      purpose,
    );
    await expectRefused(route, boundary);
  });

  it.each(ROUTES)(
    "%s refuses a token that claims more than its purpose's ceiling, though signed",
    async (route) => {
      const purpose = ACCEPTS[route];
      const exp = nowSeconds() + CEILING[route] + 120;
      await expectRefused(
        route,
        forge(`${t.a.project.id}:${t.a.buildId}:${String(exp)}:${purpose}`, purpose),
      );
      const far = "999999999999";
      await expectRefused(
        route,
        forge(`${t.a.project.id}:${t.a.buildId}:${far}:${purpose}`, purpose),
      );
    },
  );

  it.each(ROUTES)(
    "%s refuses a token minted ahead of the clock beyond its ceiling (not yet valid)",
    async (route) => {
      const purpose = ACCEPTS[route];
      const ahead = Date.now() + 10 * 60 * 1000;
      const ttlSeconds = route === "/_s/" ? MAX_STORYBOOK_URL_TTL : undefined;
      await expectRefused(route, t.sign(purpose, { now: ahead, ttlSeconds }));
    },
  );

  it.each(ROUTES)("%s refuses an expiry that is not a plain count of seconds", async (route) => {
    const purpose = ACCEPTS[route];
    const soon = nowSeconds() + 30;
    for (const exp of [
      `${String(soon)}.5`,
      `-${String(soon)}`,
      `+${String(soon)}`,
      "1e10",
      "",
      `0x${soon.toString(16)}`,
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one shape at a time keeps failures readable
      await expectRefused(
        route,
        forge(`${t.a.project.id}:${t.a.buildId}:${exp}:${purpose}`, purpose),
      );
    }
  });
});

describe("secrets", () => {
  it("a capture token signed with the previous secret still opens /_s/ during a rotation", async () => {
    const response = await t.request("/_s/", t.sign("capture", { secret: PREVIOUS }), t.a.file);
    expect(await response.text()).toBe(t.a.body);
  });

  it.each(["/_r/", "/_x/"] as const)(
    "%s refuses a token signed with the previous secret",
    async (route) => {
      await expectRefused(route, t.sign(ACCEPTS[route], { secret: PREVIOUS }));
    },
  );

  it.each(ROUTES)("%s refuses a token signed with a secret the server never had", async (route) => {
    await expectRefused(route, t.sign(ACCEPTS[route], { secret: FOREIGN }));
  });
});

describe("tampering", () => {
  it.each(ROUTES)(
    "%s refuses a flipped, truncated, padded, re-encoded or spliced token",
    async (route) => {
      const own = t.sign(ACCEPTS[route]);
      const other = t.sign(ACCEPTS[route], { projectId: t.b.project.id, buildId: t.b.buildId });
      const variants = tampered(own, other);
      expect(variants.length).toBeGreaterThan(20);
      for (const variant of variants) {
        // oxlint-disable-next-line no-await-in-loop -- one variant at a time keeps failures readable
        await expectRefused(route, variant);
      }
    },
  );

  it("refuses a signature whose last character differs only in the bits base64url pads", async () => {
    const token = t.sign("read");
    const [payload = "", signature = ""] = token.split(".");
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const last = alphabet.indexOf(signature.at(-1) ?? "A");
    // The last of 43 characters carries 4 bits of the signature and 2 bits of padding.
    const twin = alphabet[last - (last % 4) + ((last + 1) % 4)] ?? "A";
    // Both decode to the same 32 bytes; only the canonical spelling is the signature.
    expect(Buffer.from(`${signature.slice(0, -1)}${twin}`, "base64url")).toEqual(
      Buffer.from(signature, "base64url"),
    );
    await expectRefused("/_r/", `${payload}.${signature.slice(0, -1)}${twin}`);
  });

  it("refuses a token nested under another route's prefix", async () => {
    const capture = t.sign("capture");
    await expectRefused("/_s/", `_r/${capture}`);
    await expectRefused("/_r/", `_s/${capture}`);
    expect((await t.shelf.send(`/_s/_s/${capture}/${t.a.file}`)).status).toBe(404);
  });
});

describe("one build, one project", () => {
  it.each(ROUTES)(
    "%s refuses a token whose project and build do not belong together",
    async (route) => {
      const purpose = ACCEPTS[route];
      await expectRefused(
        route,
        t.sign(purpose, { projectId: t.b.project.id, buildId: t.a.buildId }),
      );
      await expectRefused(
        route,
        t.sign(purpose, { projectId: t.a.project.id, buildId: t.b.buildId }),
      );
      await expectRefused(route, t.sign(purpose, { buildId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" }));
    },
  );

  it.each(["/_s/", "/_r/"] as const)(
    "%s never serves build A's file under build B's token",
    async (route) => {
      const forB = t.sign(ACCEPTS[route], { projectId: t.b.project.id, buildId: t.b.buildId });
      expect(await (await t.request(route, forB, t.b.file)).text()).toBe(t.b.body);
      await expectRefused(route, forB, t.a.file);
    },
  );

  it("refuses build B's exchange token on build A's content host, and A's on B's", async () => {
    const forB = t.sign("exchange", { projectId: t.b.project.id, buildId: t.b.buildId });
    const onA = await t.request("/_x/", forB, "index.html");
    expect(onA.status).toBe(404);
    expect(onA.headers.get("set-cookie")).toBeNull();
    const onB = await t.request("/_x/", t.sign("exchange"), "index.html", {
      hostBuildId: t.b.buildId,
    });
    expect(onB.status).toBe(404);
    expect(onB.headers.get("set-cookie")).toBeNull();
  });

  it("refuses an exchange that is not a navigation, though its token is good", async () => {
    const response = await t.request("/_x/", t.sign("exchange"), "index.html", {
      headers: { "sec-fetch-mode": "no-cors", "sec-fetch-dest": "script" },
    });
    expect(response.status).toBe(404);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it.each(ROUTES)("%s answers reads only", async (route) => {
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      // oxlint-disable-next-line no-await-in-loop -- one method at a time keeps failures readable
      const response = await t.request(route, t.sign(ACCEPTS[route]), t.a.file, { method });
      expect([404, 405]).toContain(response.status);
      expect(response.headers.get("set-cookie")).toBeNull();
    }
  });
});

describe("paths after the token", () => {
  const ESCAPES = [
    "../index.html",
    "..%2findex.html",
    "%2e%2e/index.html",
    "%2e%2e%2findex.html",
    "assets/..%2f..%2findex.html",
    "assets/%252e%252e/%252e%252e/index.html",
    "..%5cindex.html",
    "assets%5c..%5c..%5cindex.html",
    "assets//a.js",
    "assets/a.js%00",
    "%00",
    "%ZZ",
    "....//index.html",
  ];

  it.each(ROUTES)("%s keeps every path inside the token's build", async (route) => {
    const token = t.sign(ACCEPTS[route]);
    const escapes = [
      ...ESCAPES,
      `..%2f..%2f${t.b.buildId}%2f${t.b.file}`,
      `..%2f..%2f_s%2f${t.sign("capture", { projectId: t.b.project.id, buildId: t.b.buildId })}%2f${t.b.file}`,
    ];
    for (const rest of escapes) {
      // oxlint-disable-next-line no-await-in-loop -- one path at a time keeps failures readable
      const response = await reach(route, token, rest);
      expect(response.status).toBe(404);
      // oxlint-disable-next-line no-await-in-loop -- the body of the answer just awaited
      expect(await response.text()).not.toContain(t.b.body);
    }
  });
});
