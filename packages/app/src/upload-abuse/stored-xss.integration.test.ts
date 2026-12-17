/**
 * Stored XSS from an uploaded Storybook's `index.json` into portal pages (#1653, threat model 2.6).
 * Every field the catalog reads (`id`, `title`/`kind`, `name`/`story`, `importPath`, `tags`) carries
 * markup; the zip goes through the real upload, and every portal page that renders the catalog must
 * show it as text: escaped, never as a tag or a `javascript:` link.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bootUploads, type Shelf } from "./harness.ts";
import { rawZip } from "./raw-zip.ts";

/** Markup that runs if a page ever writes it out unescaped, in text or in an attribute. */
const PAYLOAD = `PWN"'><img src=x onerror=alert(1)><script>alert(1)</script><svg onload=alert(1)>`;
const LINK = "javascript:alert(1)";
/** What an unescaped payload leaves in a page; none of it may appear. */
const LIVE_MARKUP = [/<img src=x/iu, /<script>alert/iu, /<svg onload/iu, /PWN"/u, /PWN'/u];
const SCRIPT_URL = /\b(?:href|src|action|formaction|hx-get|hx-post)\s*=\s*["']?\s*javascript:/iu;

const INDEX = {
  v: 5,
  entries: {
    [`xss--${PAYLOAD}`]: {
      type: "story",
      id: `xss--${PAYLOAD}`,
      title: `Attack/${PAYLOAD}`,
      name: PAYLOAD,
      importPath: `./src/${PAYLOAD}.stories.tsx`,
      tags: [PAYLOAD, "dev"],
    },
    [`docs--${PAYLOAD}`]: {
      type: "docs",
      id: `docs--${PAYLOAD}`,
      title: `Attack/${PAYLOAD}`,
      name: PAYLOAD,
      importPath: `./src/${PAYLOAD}.mdx`,
    },
    "legacy--x": {
      id: "legacy--x",
      kind: `Legacy/${PAYLOAD}`,
      story: PAYLOAD,
      importPath: LINK,
      tags: [LINK],
    },
  },
};

let scratch = "";
let shelf: Shelf;
let buildId = "";

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "storyshelf-abuse-xss-"));
  shelf = await bootUploads({ scratchDir: scratch });
  const zip = rawZip([
    { name: "index.html", data: Buffer.from("<html></html>") },
    { name: "iframe.html", data: Buffer.from("<html></html>") },
    { name: "index.json", data: Buffer.from(JSON.stringify(INDEX)) },
  ]);
  const upload = await shelf.upload(zip);
  expect(upload.response.status).toBe(202);
  buildId = upload.buildId;
});
afterAll(async () => {
  try {
    await shelf.app.lifecycle.teardown();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

/** The page at `path`, after the portal's own redirects (a hosting-only project page forwards). */
async function page(path: string): Promise<string> {
  let response = await shelf.send(path);
  for (let hops = 0; hops < 3 && response.status === 302; hops += 1) {
    const location = response.headers.get("location") ?? "";
    expect(location.startsWith("/"), `${path} -> ${location}`).toBe(true);
    // oxlint-disable-next-line no-await-in-loop -- redirects are followed one after the other
    response = await shelf.send(location);
  }
  expect(response.status, path).toBe(200);
  return await response.text();
}

function expectInert(body: string, path: string): void {
  for (const pattern of LIVE_MARKUP) {
    expect(body, `${path} ${String(pattern)}`).not.toMatch(pattern);
  }
  expect(body, path).not.toMatch(SCRIPT_URL);
}

/** The portal pages that render the uploaded build's catalog, under the project's path. */
const CATALOG_PAGES = ["", "/builds", "/builds/:build", "/library", "/labels"];

describe("catalog fields from an uploaded index.json", () => {
  it("are rendered, escaped, on the library page", async () => {
    const body = await page(`/projects/${shelf.project.slug}/library`);
    expect(body).toContain("PWN&quot;");
    expectInert(body, "library");
  });

  it.each(CATALOG_PAGES)("never reach the project page %s as markup", async (suffix) => {
    const path = `/projects/${shelf.project.slug}${suffix.replace(":build", buildId)}`;
    expectInert(await page(path), path);
  });

  it("never reach a component or label page as markup", async () => {
    const library = await page(`/projects/${shelf.project.slug}/library`);
    const links = [
      ...library.matchAll(/href="(?<link>\/projects\/[^"]+\/(?:components|labels)\/[^"]+)"/gu),
    ].map((match) => (match.groups?.["link"] ?? "").replaceAll("&amp;", "&"));
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      // oxlint-disable-next-line no-await-in-loop -- one page at a time keeps failures readable
      const response = await shelf.send(link);
      expect([200, 404], link).toContain(response.status);
      // oxlint-disable-next-line no-await-in-loop -- see above
      expectInert(await response.text(), link);
    }
  });
});
