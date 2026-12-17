/**
 * Test-only boot for the token-route abuse cases (#1654, threat model TB3): `subdomain` mode, so
 * all three token routes exist (`/_s/` capture and `/_r/` read on the portal, `/_x/` exchange on a
 * build's content host), with `testing` on and a rotation in progress (`previousSecret`). Two
 * private builds in two projects are uploaded through the API, as the CLI does.
 */
import type { Logger } from "@storyshelf/core/logger";
import {
  signStorybookToken,
  storybookExchangePath,
  storybookReadPath,
  storybookTokenPath,
  type StorybookTokenPurpose,
} from "@storyshelf/core/utils";
import { createHmac } from "node:crypto";
import { expect } from "vitest";
import { bootUploads, type ProjectRef, type Shelf } from "./harness.ts";
import { rawZip } from "./raw-zip.ts";

export const SECRET = "token-abuse-current-secret-token-abuse";
export const PREVIOUS = "token-abuse-previous-secret-token-abuse";
export const FOREIGN = "token-abuse-foreign-secret-token-abuse";
const BASE = "shelf.example.com";
export const PORTAL = `https://${BASE}`;
const viewer = { id: "u1", email: "a@example.com", name: "Ada", role: "admin" as const };

/** A navigation, which is all `/_x/` accepts. */
export const NAVIGATION = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } as const;

/** The token routes. */
export type TokenRoute = "/_s/" | "/_r/" | "/_x/";
export const ROUTES: readonly TokenRoute[] = ["/_s/", "/_r/", "/_x/"];
/** The purpose each route accepts, and nothing else. */
export const ACCEPTS: Record<TokenRoute, StorybookTokenPurpose> = {
  "/_s/": "capture",
  "/_r/": "read",
  "/_x/": "exchange",
};

/** The derivation contexts of `storybook-token.ts`, written out so a forged token can be signed. */
const KEY_CONTEXTS: Record<StorybookTokenPurpose, string> = {
  capture: "storyshelf/storybook-url/v1",
  read: "storyshelf/storybook-read/v1",
  exchange: "storyshelf/storybook-exchange/v1",
  cookie: "storyshelf/storybook-cookie/v1",
};

/** One uploaded build and the project it belongs to. */
export interface Hosted {
  project: ProjectRef;
  buildId: string;
  /** The only file it has besides `index.html`, and that file's bytes. */
  file: string;
  body: string;
}

/** What {@link bootTokens} builds. */
export interface TokenShelf {
  shelf: Shelf;
  a: Hosted;
  b: Hosted;
  /** A token signed by the server's own rules, for build A by default. */
  sign: (purpose: StorybookTokenPurpose, overrides?: SignOverrides) => string;
  /** A request for `rest` under `token` on `route`, on the host that route lives on. */
  request: (route: TokenRoute, token: string, rest: string, init?: TokenInit) => Promise<Response>;
}

export interface SignOverrides {
  secret?: string;
  projectId?: string;
  buildId?: string;
  ttlSeconds?: number;
  now?: number;
}

export interface TokenInit {
  headers?: Record<string, string>;
  /** The content host `/_x/` is asked on: build A's by default. */
  hostBuildId?: string;
  method?: string;
}

/** Boot the app with builds A and B; `shelf.app.lifecycle.teardown` must run afterwards. */
export async function bootTokens(options: {
  scratchDir: string;
  logger?: Logger;
  storybookUrlRateLimit?: number;
}): Promise<TokenShelf> {
  const shelf = await bootUploads({
    scratchDir: options.scratchDir,
    user: viewer,
    testing: true,
    origin: PORTAL,
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.storybookUrlRateLimit === undefined
      ? {}
      : { storybookUrlRateLimit: options.storybookUrlRateLimit }),
    config: {
      secret: SECRET,
      previousSecret: PREVIOUS,
      publicBaseUrl: PORTAL,
      storybookHosting: { mode: "subdomain", baseDomain: BASE },
    },
  });
  const a = await host(shelf, shelf.project, "assets/a.js", "console.log('build a')");
  const b = await host(shelf, await shelf.addProject("Other"), "assets/b.js", "console.log('b')");
  const sign = (purpose: StorybookTokenPurpose, overrides: SignOverrides = {}): string =>
    signStorybookToken({
      secret: overrides.secret ?? SECRET,
      projectId: overrides.projectId ?? a.project.id,
      buildId: overrides.buildId ?? a.buildId,
      purpose,
      ttlSeconds: overrides.ttlSeconds,
      now: overrides.now,
    });
  const request = async (
    route: TokenRoute,
    token: string,
    rest: string,
    init: TokenInit = {},
  ): Promise<Response> =>
    await shelf.app.request(
      `${originOf(route, init.hostBuildId ?? a.buildId)}${route}${token}/${rest}`,
      {
        method: init.method ?? "GET",
        headers: { ...(route === "/_x/" ? NAVIGATION : {}), ...init.headers },
      },
    );
  return { shelf, a, b, sign, request };
}

/** The origin `route` is served on: the portal, or the build's own content host for `/_x/`. */
export function originOf(route: TokenRoute, buildId: string): string {
  return route === "/_x/" ? `https://${buildId.toLowerCase()}.${BASE}` : PORTAL;
}

/** The root path of `token` on `route`, through `storybook-token.ts`'s own path builders. */
export function rootOf(route: TokenRoute, token: string): string {
  const paths = {
    "/_s/": storybookTokenPath,
    "/_r/": storybookReadPath,
    "/_x/": storybookExchangePath,
  };
  return paths[route](token);
}

async function host(
  shelf: Shelf,
  project: ProjectRef,
  file: string,
  body: string,
): Promise<Hosted> {
  const zip = rawZip([
    { name: "index.html", data: Buffer.from(`<html>${project.slug}</html>`) },
    { name: file, data: Buffer.from(body) },
  ]);
  const { response, buildId } = await shelf.upload(zip, "feature/tokens", project);
  expect(response.status).toBe(202);
  return { project, buildId, file, body };
}

/**
 * A token over any claims text, signed with `purpose`'s derived key: what a holder of the secret
 * could mint, used to reach the claim checks (lifetime ceilings, a missing purpose) that a token
 * from `signStorybookToken` never fails.
 */
export function forge(claims: string, purpose: StorybookTokenPurpose, secret = SECRET): string {
  const payload = Buffer.from(claims, "utf8").toString("base64url");
  const key = createHmac("sha256", secret).update(KEY_CONTEXTS[purpose]).digest();
  return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
}

/** Unix seconds now. */
export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
