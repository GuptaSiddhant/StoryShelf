/**
 * What an uploaded file is answered with, per hosting mode and per route family (#1653, threat
 * model 2.1 to 2.3, 2.7 and 2.8). A real upload is opened by a signed-in viewer as a top-level
 * navigation and as a frame, on every family that serves it, and each answer must keep the mode's
 * promise: the sandbox header, `nosniff`, a type from the extension only, and no
 * `Service-Worker-Allowed`. The expectations are written out here, not read from `sandboxHeaders`,
 * so a change to the policy has to change this table too; and the table is keyed by
 * `PublishedFamily`, so a new family does not typecheck until it is listed.
 */
import type { StorybookHostingMode } from "@storyshelf/core/config";
import { HOST_SESSION_COOKIE, SESSION_COOKIE } from "@storyshelf/core/types";
import {
  STORYBOOK_READ_PREFIX,
  signStorybookToken,
  storybookReadPath,
  storybookTokenPath,
  type StorybookTokenPurpose,
} from "@storyshelf/core/utils";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PublishedFamily } from "../routers/published-access.ts";
import { serviceWorkerScript } from "../shell/service-worker.ts";
import { bootUploads, type Shelf } from "./harness.ts";
import { rawZip } from "./raw-zip.ts";

const SECRET = "upload-abuse-secret-upload-abuse-secret";
const BASE = "shelf.example.com";
const PORTAL = `https://${BASE}`;
const viewer = { id: "u1", email: "a@example.com", name: "Ada", role: "admin" as const };
const SANDBOX = "sandbox allow-scripts allow-popups allow-forms";

const HTML = "<html><script>navigator.serviceWorker.register('sw.js', { scope: '/' })</script>";
const SNIFFABLE = "<html><body><script>alert(document.cookie)</script></body></html>";
/** Each uploaded file and the only type it may be answered with: the one its extension names. */
const FILES: Record<string, { data: string; type: string }> = {
  "index.html": { data: HTML, type: "text/html; charset=utf-8" },
  "sw.js": { data: "self.addEventListener('fetch', () => {});", type: "application/javascript" },
  "assets/evil.png": { data: SNIFFABLE, type: "image/png" },
  "assets/evil.json": { data: SNIFFABLE, type: "application/json; charset=utf-8" },
  "assets/evil.txt": { data: SNIFFABLE, type: "application/octet-stream" },
  "assets/README": { data: SNIFFABLE, type: "application/octet-stream" },
  "assets/evil.svg": {
    data: `<svg xmlns="http://www.w3.org/2000/svg">${SNIFFABLE}</svg>`,
    type: "image/svg+xml",
  },
};

type Promise_ = "sandboxed" | "unsandboxed" | "to-read-grant" | "to-content-host" | "absent";
type Mode = Extract<StorybookHostingMode, "trusted" | "sandboxed" | "subdomain">;

/**
 * What each mode promises per family (ADR 0051) for a signed-in viewer of a private build. A
 * `to-*` promise means the portal serves no bytes there and sends the viewer on: to a sandboxed read
 * grant (`sandboxed` mode), or to the build's own content host (`subdomain` mode). `absent` means
 * the family does not exist in the mode.
 */
const PROMISED: Record<Mode, Record<PublishedFamily, Promise_>> = {
  trusted: {
    project: "unsandboxed",
    short: "unsandboxed",
    signed: "unsandboxed",
    read: "sandboxed",
    content: "absent",
  },
  sandboxed: {
    project: "to-read-grant",
    short: "to-read-grant",
    signed: "sandboxed",
    read: "sandboxed",
    content: "absent",
  },
  subdomain: {
    project: "to-content-host",
    short: "to-content-host",
    signed: "sandboxed",
    read: "sandboxed",
    content: "unsandboxed",
  },
};

const DESTS = {
  "a top-level navigation": { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" },
  "a frame": { "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" },
} as const;

interface Booted {
  shelf: Shelf;
  buildId: string;
  /** The URL of `file` on `family`, and the headers that family's request carries. */
  urlOf: (family: PublishedFamily, file: string) => { url: string; cookie?: string | undefined };
}

const contentOrigin = (buildId: string): string => `https://${buildId.toLowerCase()}.${BASE}`;

async function bootMode(mode: Mode, scratchDir: string): Promise<Booted> {
  const shelf = await bootUploads({
    scratchDir,
    user: viewer,
    testing: true,
    origin: PORTAL,
    config: {
      secret: SECRET,
      publicBaseUrl: PORTAL,
      storybookHosting: mode === "subdomain" ? { mode, baseDomain: BASE } : { mode },
    },
  });
  const zip = rawZip(
    Object.entries(FILES).map(([name, file]) => ({ name, data: Buffer.from(file.data) })),
  );
  const { response, buildId } = await shelf.upload(zip, "feature/abuse");
  expect(response.status).toBe(202);
  const token = (purpose: StorybookTokenPurpose): string =>
    signStorybookToken({ secret: SECRET, projectId: shelf.project.id, buildId, purpose });
  const grant = mode === "subdomain" ? await contentGrant(shelf, buildId) : undefined;
  const urlOf = (family: PublishedFamily, file: string) => {
    const urls: Record<PublishedFamily, () => { url: string; cookie?: string | undefined }> = {
      project: () => ({
        url: `${PORTAL}/projects/${shelf.project.slug}/storybook/build/${buildId}/${file}`,
      }),
      short: () => ({ url: `${PORTAL}/_/${buildId}/${file}` }),
      signed: () => ({ url: `${PORTAL}${storybookTokenPath(token("capture"))}${file}` }),
      read: () => ({ url: `${PORTAL}${storybookReadPath(token("read"))}${file}` }),
      content: () => ({ url: `${contentOrigin(buildId)}/${file}`, cookie: grant }),
    };
    return urls[family]();
  };
  return { shelf, buildId, urlOf };
}

/** The content host's grant cookie, from the portal's redirect and the `/_x/` exchange. */
async function contentGrant(shelf: Shelf, buildId: string): Promise<string> {
  const hop = await shelf.app.request(`${PORTAL}/_/${buildId}/index.html`, {
    headers: DESTS["a top-level navigation"],
  });
  const exchange = await shelf.app.request(hop.headers.get("location") ?? "", {
    headers: DESTS["a top-level navigation"],
  });
  return (exchange.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

/** The mode's promise for an answer that serves bytes. */
function expectServed(response: Response, promise: Promise_, type: string): void {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe(type);
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("service-worker-allowed")).toBeNull();
  const csp = response.headers.get("content-security-policy") ?? "";
  expect(csp).not.toMatch(/allow-same-origin|allow-top-navigation|allow-popups-to-escape/u);
  if (promise === "sandboxed") {
    expect(csp).toContain(SANDBOX);
  } else {
    expect(csp).not.toContain("sandbox");
  }
}

const MODES = Object.keys(PROMISED) as Mode[];

describe.each(MODES)("in %s mode", (mode) => {
  let scratch = "";
  let booted: Booted;
  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), `storyshelf-abuse-${mode}-`));
    booted = await bootMode(mode, scratch);
  });
  afterAll(async () => {
    try {
      await booted.shelf.app.lifecycle.teardown();
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });

  const cases = Object.entries(PROMISED[mode])
    .filter(([, promise]) => promise !== "absent")
    .flatMap(([family, promise]) =>
      Object.keys(DESTS).flatMap((dest) =>
        Object.keys(FILES).map(
          (file) => [family as PublishedFamily, promise, dest as keyof typeof DESTS, file] as const,
        ),
      ),
    );

  it.each(cases)("%s family (%s): %s of %s", async (family, promise, dest, file) => {
    const { url, cookie } = booted.urlOf(family, file);
    const response = await booted.shelf.app.request(url, {
      headers: { ...DESTS[dest], ...(cookie ? { cookie } : {}) },
    });
    if (promise === "to-content-host") {
      expect(response.status).toBe(302);
      expect(new URL(response.headers.get("location") ?? "").origin).toBe(
        contentOrigin(booted.buildId),
      );
      return;
    }
    if (promise === "to-read-grant") {
      expect(response.status).toBe(302);
      const location = new URL(response.headers.get("location") ?? "", PORTAL);
      expect(location.origin).toBe(PORTAL);
      expect(location.pathname.startsWith(STORYBOOK_READ_PREFIX)).toBe(true);
      const followed = await booted.shelf.app.request(location.href, { headers: DESTS[dest] });
      expectServed(followed, "sandboxed", FILES[file]?.type ?? "");
      return;
    }
    expectServed(response, promise, FILES[file]?.type ?? "");
  });

  it("answers an uploaded worker's own registration fetch without widening its scope", async () => {
    for (const family of ["short", "signed", "read", "content"] as const) {
      if (!["sandboxed", "unsandboxed"].includes(PROMISED[mode][family])) continue;
      const { url, cookie } = booted.urlOf(family, "sw.js");
      // oxlint-disable-next-line no-await-in-loop -- one family at a time keeps failures readable
      const response = await booted.shelf.app.request(url, {
        headers: {
          "service-worker": "script",
          "sec-fetch-dest": "serviceworker",
          ...(cookie ? { cookie } : {}),
        },
      });
      expect(response.headers.get("service-worker-allowed")).toBeNull();
      // On the portal an uploaded worker lives under its build's path; only a content host, the
      // build's own origin, serves it at the root.
      expect(new URL(url).host === BASE && new URL(url).pathname === "/sw.js").toBe(false);
    }
  });

  it("keeps the portal's own worker, whatever the upload holds", async () => {
    const response = await booted.shelf.app.request(`${PORTAL}/sw.js`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(serviceWorkerScript());
    expect(response.headers.get("service-worker-allowed")).toBeNull();
  });

  it.each([HOST_SESSION_COOKIE, SESSION_COOKIE])(
    "answers a capture URL that carries the %s cookie as the mode promises",
    async (name) => {
      const { url } = booted.urlOf("signed", "index.html");
      const response = await booted.shelf.app.request(url, { headers: { cookie: `${name}=s` } });
      expect(response.status).toBe(mode === "trusted" ? 200 : 404);
    },
  );
});
