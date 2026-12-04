/**
 * Browser golden path against the running Fly container (issue #941; gated by `SHELF_E2E=1`).
 *
 * The Fly dry run (`.github/workflows/fly-dry-run.yml`, `e2e: true`) has already booted the
 * production image with password sign-in, a confirmed `SHELF_PUBLIC_BASE_URL` and the read-only demo
 * account, and run `apps/fly-app/seed.sh`. The demo seeds no project of its own (#1275), so this spec
 * creates one with the admin token, uploads a baseline and one changed build, signs in, links the
 * project to a stub GitLab on the runner, reviews the build with the keyboard, checks that the stub
 * received the `success` status for the build's commit, checks the private build stays private and
 * opens its Storybook, signs in as the demo account and checks it is read-only, and runs axe on
 * every app page visited.
 *
 * The stub is reached from the container as `host.docker.internal`, a private address, so the
 * status arrives only through the operator allow-list (`SHELF_OUTBOUND_ALLOW_HOSTS` and
 * `SHELF_OUTBOUND_ALLOW_HTTP`, #1515), which the workflow sets. The workflow also declares the stub
 * as the environment's GitLab connection (`SHELF_GITLAB_*`), so the link is to a configured
 * connection, which has no database row (#1543).
 *
 * Every wait is on API state (`vi.waitFor`) or a DOM state; there are no sleeps and no retries.
 */
import {
  axeInjectionScript,
  inPageRunAxe,
  loadAxeSource,
  resolveA11yRun,
} from "@storyshelf/runner/a11y";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const run = promisify(execFile);
const env = process.env;
const enabled = env["SHELF_E2E"] === "1";
const repoRoot = resolve(import.meta.dirname, "../../..");

const BASE = env["SHELF_URL"] ?? "http://127.0.0.1:3000";
const SHELF_ADMIN_TOKEN = env["SHELF_ADMIN_TOKEN"] ?? "";
const EMAIL = env["E2E_EMAIL"] ?? "";
const PASSWORD = env["E2E_PASSWORD"] ?? "";
const DEMO_EMAIL = "demo@storyshelf.js.org";
const DEMO_PASSWORD = env["E2E_DEMO_PASSWORD"] ?? "";
/** The demo project the read-only account is a viewer of (`demo-viewer.ts`). */
const DEMO_SLUG = "storyshelf-ui";
const FIXTURE_STATIC = join(repoRoot, "fixtures/storybook-10/storybook-static");
const CLI = join(repoRoot, "packages/cli/dist/index.js");
/** A failed run leaves its Playwright trace here (CI uploads the folder); a passing run keeps none. */
const TRACE_DIR = env["E2E_TRACE_DIR"] ?? join(repoRoot, ".tmp/e2e-trace");

/** This spec's own project (created in the first test); its `main` build is the baseline. */
let SLUG = "";
const BRANCH = "feature/e2e-golden-path";
/** The story the variant repaints; every other story renders as in the baseline. */
const CHANGED_STORY = "components-button--secondary";
/** Poll interval for API state: the API allows 100 requests a minute per client (shared). */
const POLL_MS = 2000;
const PATCHED_BACKGROUND = "rgb(253, 224, 71)";
/** The stub GitLab: the port the container reaches it on, and the token it expects. */
const GITLAB_PORT = Number(env["E2E_GITLAB_PORT"] ?? "8929");
const GITLAB_TOKEN = env["E2E_GITLAB_TOKEN"] ?? "";
/** The repository the project links to, and the id the stub gives it. */
const GITLAB_PATH = "acme/e2e";
const GITLAB_PROJECT_ID = 4242;

/** A commit status the stub received. */
interface PostedStatus {
  sha: string;
  state: string;
  context: string;
}

/** A JSON answer from the stub GitLab. */
function answer(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/**
 * The few GitLab endpoints a link uses: the token probe, the project lookup that approves it, and
 * commit statuses, which it records. Anything else answers 404 and is listed in `seen` for the failure message.
 */
function startGitLabStub(): Promise<{
  server: Server;
  statuses: PostedStatus[];
  seen: string[];
}> {
  const statuses: PostedStatus[] = [];
  const seen: string[] = [];
  const project = { id: GITLAB_PROJECT_ID, path_with_namespace: GITLAB_PATH };
  const projectPaths = new Set([
    `/api/v4/projects/${encodeURIComponent(GITLAB_PATH)}`,
    `/api/v4/projects/${GITLAB_PROJECT_ID}`,
  ]);
  const statusPath = /^\/api\/v4\/projects\/[^/]+\/statuses\/(?<sha>[^/?]+)$/u;
  const recordStatus = async (
    req: IncomingMessage,
    res: ServerResponse,
    sha: string,
  ): Promise<void> => {
    let text = "";
    for await (const chunk of req) text += String(chunk);
    const body = JSON.parse(text) as { state?: string; context?: string; name?: string };
    const context = body.context ?? body.name ?? "";
    statuses.push({ sha: decodeURIComponent(sha), state: body.state ?? "", context });
    return answer(res, 201, { id: statuses.length, ...body });
  };
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = (req.url ?? "").split("?")[0] ?? "";
    seen.push(`${req.method} ${path}`);
    if (req.headers["private-token"] !== GITLAB_TOKEN) return answer(res, 401, {});
    if (req.method === "GET" && projectPaths.has(path)) return answer(res, 200, project);
    // The System page's health probe.
    if (req.method === "GET" && path === "/api/v4/personal_access_tokens/self") {
      return answer(res, 200, { active: true, revoked: false });
    }
    const sha = statusPath.exec(path)?.groups?.["sha"];
    if (req.method === "POST" && sha !== undefined) return await recordStatus(req, res, sha);
    return answer(res, 404, { message: "404 Not Found" });
  };
  const server = createServer((req, res) => {
    handle(req, res).catch(() => answer(res, 500, {}));
  });
  return new Promise((resolveStub, reject) => {
    server.once("error", reject);
    // Every interface: the container reaches the runner through the Docker bridge.
    server.listen(GITLAB_PORT, "0.0.0.0", () => resolveStub({ server, statuses, seen }));
  });
}

/** POST a form with the page's own session (same origin, so only the server's rules can refuse). */
async function postForm(
  page: Page,
  path: string,
  body: string,
): Promise<{ status: number; text: string }> {
  return await page.evaluate(
    async ([url, data]) => {
      const response = await fetch(url as string, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: data as string,
      });
      return { status: response.status, text: await response.text() };
    },
    [`${BASE}${path}`, body] as const,
  );
}

/** The CSRF token the page at `path` carries for this session. */
async function csrfOf(page: Page, path: string): Promise<string> {
  await page.goto(`${BASE}${path}`);
  const token = /name="csrf_token"\s+value="(?<token>[^"]+)"/u.exec(await page.content())?.groups?.[
    "token"
  ];
  if (!token) throw new Error(`no csrf_token on ${path}`);
  // Form-encoded: a signature may hold `+` or `/`.
  return encodeURIComponent(token);
}

interface Snapshot {
  storyId: string;
  status: string;
}
interface BuildBody {
  id: string;
  status: string;
  public: boolean;
}

const api = async <T>(path: string): Promise<T> => {
  const response = await fetch(`${BASE}/api/v1${path}`, {
    headers: { authorization: `Bearer ${SHELF_ADMIN_TOKEN}` },
  });
  if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
  return (await response.json()) as T;
};

const apiPost = async (path: string, body: unknown): Promise<void> => {
  const response = await fetch(`${BASE}/api/v1${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${SHELF_ADMIN_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`POST ${path} answered ${response.status}: ${await response.text()}`);
  }
};

/** The built fixture with one story's stage repainted by a CSS patch keyed on the story id. */
async function writeVariant(into: string): Promise<void> {
  await cp(FIXTURE_STATIC, into, { recursive: true });
  const file = join(into, "iframe.html");
  const patch =
    `<script>document.documentElement.dataset.story=new URLSearchParams(location.search).get("id")</script>` +
    `<style>html[data-story="${CHANGED_STORY}"] body{background:#fde047!important}</style>`;
  await writeFile(file, (await readFile(file, "utf8")).replace("</head>", `${patch}</head>`));
}

/** Upload with the workspace CLI; resolves to the new build's id. */
async function upload(buildDir: string, sha: string, branch = BRANCH): Promise<string> {
  const args = [
    CLI,
    "upload",
    "--url",
    BASE,
    "--slug",
    SLUG,
    "--token",
    SHELF_ADMIN_TOKEN,
    "--sha",
    sha,
    "--branch",
    branch,
    "--build-dir",
    buildDir,
    "--full",
  ];
  const { stdout } = await run(process.execPath, args);
  const id =
    /^\s*Build:\s+(?<id>[0-9A-Z]{26})\s*$/mu.exec(stdout)?.groups?.["id"] ??
    /Build created: (?<id>\w+)/u.exec(stdout)?.groups?.["id"];
  if (!id) throw new Error(`no build id in CLI output: ${stdout}`);
  return id;
}

/** Wait until a build has left the capture queue. */
async function settled(id: string): Promise<void> {
  // One request per tick: `/api/v1` allows 100 requests a minute per client, shared with the CLI.
  await vi.waitFor(
    async () => {
      const build = await api<BuildBody>(`/projects/${SLUG}/builds/${id}`);
      expect(["pending", "capturing", "comparing"]).not.toContain(build.status);
    },
    { timeout: 120_000, interval: POLL_MS },
  );
}

/** Create this spec's project and approve a baseline `main` build of the unchanged fixture. */
async function createProjectWithBaseline(): Promise<void> {
  const response = await fetch(`${BASE}/api/v1/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${SHELF_ADMIN_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({
      name: "E2E golden path",
      gitRepository: "acme/e2e",
      gitDefaultBranch: "main",
      requireVerifiedDefault: false,
    }),
  });
  if (!response.ok) {
    throw new Error(`create project answered ${response.status}: ${await response.text()}`);
  }
  SLUG = ((await response.json()) as { slug: string }).slug;
  // Both shas (this one and the variant's below) must be hex: the API validates them (#1278).
  const baseline = await upload(
    FIXTURE_STATIC,
    `ba5e${Date.now().toString(16)}`.padEnd(40, "0"),
    "main",
  );
  await settled(baseline);
  await apiPost(`/projects/${SLUG}/builds/${baseline}/approve-all`, {});
}

describe.skipIf(!enabled)("golden path in a browser, on the Fly container", () => {
  // Undefined in `afterAll` when `beforeAll` failed before launching them.
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;
  let scratch = "";
  let buildId = "";
  const sha = `e2e${Date.now().toString(16)}`.padEnd(40, "0");
  let failed = false;
  /** Set by the first test once its project and builds exist; every later test needs them. */
  let setupDone = false;
  /** Fail at once with the cause, not after each later test waits out its own timeout. */
  const requireSetup = (): void => {
    if (!setupDone) throw new Error("setup failed in the first test; see its error above");
  };
  const opened = (): { browser: Browser; context: BrowserContext } => {
    if (browser === undefined || context === undefined) throw new Error("the browser never opened");
    return { browser, context };
  };
  let gitlab: Awaited<ReturnType<typeof startGitLabStub>> | undefined;
  /** What the stub received, for a failure message. */
  const seenByStub = (): string =>
    gitlab === undefined || gitlab.seen.length === 0 ? "nothing" : gitlab.seen.join(", ");
  /** Set once the project's GitLab link is approved; the status assertion needs it. */
  let linked = false;

  /** Run axe on the page as it is now; only serious and critical violations fail. */
  const expectAccessible = async (name: string): Promise<void> => {
    await page.evaluate(axeInjectionScript(await loadAxeSource()));
    const found = await page.evaluate(inPageRunAxe, resolveA11yRun(null));
    const blocking = found.filter((one) => one.impact === "serious" || one.impact === "critical");
    expect(blocking, `axe on ${name}`).toEqual([]);
  };

  beforeAll(async () => {
    expect(
      SHELF_ADMIN_TOKEN && EMAIL && PASSWORD && GITLAB_TOKEN,
      "SHELF_ADMIN_TOKEN, E2E_EMAIL, E2E_PASSWORD, E2E_GITLAB_TOKEN",
    ).toBeTruthy();
    gitlab = await startGitLabStub();
    scratch = await mkdtemp(join(tmpdir(), "storyshelf-e2e-"));
    browser = await chromium.launch();
    context = await browser.newContext();
    await context.tracing.start({ screenshots: true, snapshots: true });
    page = await context.newPage();
  }, 60_000);

  afterEach((task) => {
    failed ||= task.task.result?.state === "fail";
  });

  afterAll(async () => {
    // A trace is kept only for a failed run.
    await context?.tracing.stop(failed ? { path: join(TRACE_DIR, "trace.zip") } : {});
    await context?.close();
    await browser?.close();
    gitlab?.server.close();
    await rm(scratch, { recursive: true, force: true });
  });

  it("creates a project with a baseline and a changed build", async () => {
    await createProjectWithBaseline();
    const variant = join(scratch, "variant");
    await writeVariant(variant);
    buildId = await upload(variant, sha);
    await settled(buildId);
    const snaps = await api<Snapshot[]>(`/projects/${SLUG}/builds/${buildId}/snapshots`);
    expect(snaps.filter((snap) => snap.status === "changed").map((snap) => snap.storyId)).toEqual([
      CHANGED_STORY,
    ]);
    setupDone = true;
  }, 300_000);

  it("signs in through the login page", async () => {
    await page.goto(`${BASE}/auth/login`);
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await expectAccessible("sign-in");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL(`${BASE}/`);
  }, 60_000);

  it("links the project to the stub GitLab, approved at once", async () => {
    requireSetup();
    // The stub GitLab is the container's env-declared connection (`SHELF_GITLAB_*`). The operator
    // switch approves a link a project admin requests once the host covers the repository.
    const csrf = await csrfOf(page, "/admin/git");
    const saved = await postForm(
      page,
      "/admin/git/settings",
      `anyRepository=on&csrf_token=${csrf}`,
    );
    expect(saved.status, `/admin/git/settings: ${saved.text.slice(0, 300)}`).toBeLessThan(400);
    const repository = encodeURIComponent(GITLAB_PATH);
    const created = await postForm(
      page,
      `/projects/${SLUG}/settings/git`,
      `repository=${repository}&prefix=&csrf_token=${csrf}`,
    );
    expect(created.status, `link request: ${created.text.slice(0, 300)}`).toBeLessThan(400);
    // The server says how it went in its flash cookie: approved at once, or only requested.
    const cookie = (await opened().context.cookies(BASE)).find(
      (one) => one.name === "storyshelf_flash",
    );
    expect(
      decodeURIComponent(cookie?.value ?? ""),
      `the link was not approved at once; the stub saw: ${seenByStub()}`,
    ).toContain("Repository linked");
    linked = true;
  }, 60_000);

  it("reviews the changed build: count, comparison, approve with the keyboard", async () => {
    requireSetup();
    await page.goto(`${BASE}/projects/${SLUG}/builds/${buildId}`);
    // The build page is the review workspace: the header counts the changes still waiting for a
    // verdict (one here), and the comparison of the selected change is on the page itself.
    await page.getByRole("button", { name: "Approve remaining 1", exact: true }).waitFor();
    await expectAccessible("build page");

    await page
      .getByRole("group", { name: /screenshot$/iu })
      .first()
      .waitFor({ state: "visible" });
    await expectAccessible("comparison");
    await page.keyboard.press("a");
    await page
      .locator("[data-toast-region]")
      .getByText(/^Approved/u)
      .waitFor();

    await vi.waitFor(
      async () => {
        const snaps = await api<Snapshot[]>(`/projects/${SLUG}/builds/${buildId}/snapshots`);
        expect(snaps.find((snap) => snap.storyId === CHANGED_STORY)?.status).toBe("approved");
      },
      { timeout: 30_000, interval: POLL_MS },
    );
    expect((await api<BuildBody>(`/projects/${SLUG}/builds/${buildId}`)).status).toBe("approved");
  }, 120_000);

  it("posts the success status for the build's commit to the stub, through the allow-list", async () => {
    requireSetup();
    if (!linked) throw new Error("the GitLab link was not set up; see the link test's error above");
    // The stub is plain http on a private address: only the allow-list lets the status through.
    await vi.waitFor(
      () => {
        const forSha = (gitlab?.statuses ?? []).filter((status) => status.sha === sha);
        expect(
          forSha.map((status) => `${status.context}=${status.state}`),
          `statuses for ${sha}; the stub saw: ${seenByStub()}`,
        ).toContainEqual(expect.stringMatching(/\/testing=success$/u));
      },
      { timeout: 60_000, interval: 1000 },
    );
  }, 90_000);

  it("keeps a private build private, and opens its Storybook once signed in", async () => {
    requireSetup();
    // The project is private (no `publicBranchRegex`): an anonymous visitor gets neither the build's
    // Storybook nor its settings.
    const project = await api<{ publicBranchRegex: string | null }>(`/projects/${SLUG}`);
    expect(project.publicBranchRegex).toBeNull();
    const anonymous = await fetch(`${BASE}/_/${buildId}/`, { redirect: "manual" });
    expect(anonymous.status).not.toBe(200);
    expect(await anonymous.text()).not.toContain("sb-manager");

    const settings = await fetch(`${BASE}/projects/${SLUG}/settings`, { redirect: "manual" });
    expect(settings.status).toBe(302);
    expect(settings.headers.get("location")).toMatch(/^\/auth\/login\?return_to=/u);

    await page.goto(`${BASE}/projects/${SLUG}/builds/${buildId}`);
    await page.getByLabel("More build actions").click();
    await page.getByRole("menuitem", { name: /^Open Storybook/u }).click();
    await page.waitForURL(new RegExp(`/_/${buildId}/`, "u"));
    await page
      .frameLocator("iframe#storybook-preview-iframe")
      .locator("#storybook-root > *")
      .first()
      .waitFor({ state: "visible" });

    // It is the variant that was uploaded: the patched story paints the stage.
    await page.goto(`${BASE}/_/${buildId}/?path=/story/${CHANGED_STORY}`);
    await page
      .frameLocator("iframe#storybook-preview-iframe")
      .locator("#storybook-root button")
      .waitFor({ state: "visible" });
    const frame = page.frames().find((one) => one.url().includes("iframe.html"));
    const paint = await frame
      ?.locator("body")
      .evaluate((body) => body.ownerDocument.defaultView?.getComputedStyle(body).backgroundColor);
    expect(paint).toBe(PATCHED_BACKGROUND);
  }, 60_000);

  it("signs in as the read-only demo account: sees storyshelf-ui, cannot write", async () => {
    requireSetup();
    expect(DEMO_PASSWORD, "E2E_DEMO_PASSWORD").toBeTruthy();
    const demo = await opened().browser.newContext();
    try {
      const view = await demo.newPage();
      await view.goto(`${BASE}/auth/login`);
      await view.getByLabel("Email").fill(DEMO_EMAIL);
      await view.getByLabel("Password").fill(DEMO_PASSWORD);
      await view.getByRole("button", { name: "Sign in", exact: true }).click();
      await view.waitForURL(`${BASE}/`);

      // The server adds the membership once `storyshelf-ui` exists (`demo-viewer.ts`, each minute).
      // `/` is a landing page; the project list is `/projects`, whose card links to the project.
      await vi.waitFor(
        async () => {
          await view.goto(`${BASE}/projects`);
          await view
            .locator(`a[href^="/projects/${DEMO_SLUG}/"]:visible`)
            .first()
            .waitFor({ state: "visible", timeout: 1000 });
        },
        { timeout: 120_000, interval: 5000 },
      );
      // Only that project: this spec's own project is listed nowhere on the page (cards or the
      // project switcher), and its pages and API answer 404 as for a project that does not exist.
      expect(await view.locator(`a[href^="/projects/${SLUG}/"]`).count()).toBe(0);
      expect(await view.getByText("E2E golden path").count()).toBe(0);
      expect((await demo.request.get(`${BASE}/projects/${SLUG}/builds/${buildId}`)).status()).toBe(
        404,
      );
      expect((await demo.request.get(`${BASE}/api/v1/projects/${SLUG}`)).status()).toBe(404);

      // Writes with the demo account's own session (same origin, so only its role can refuse).
      const write = (path: string, body: string, headers: Record<string, string> = {}) =>
        view.evaluate(
          async ([url, data, extra]) =>
            (
              await fetch(url as string, {
                method: "POST",
                headers: {
                  "content-type": "application/x-www-form-urlencoded",
                  ...(extra as object),
                },
                body: data as string,
              })
            ).status,
          [`${BASE}${path}`, body, headers] as const,
        );
      await view.goto(`${BASE}/profile`);
      const csrf =
        (await view.content()).match(/name="csrf_token"\s+value="(?<token>[^"]+)"/u)?.[1] ?? "";
      expect(await write("/profile", `name=Changed&csrf_token=${csrf}`)).toBe(403);
      expect(await write(`/api/v1/projects/${DEMO_SLUG}/builds/none/comments`, "body=hi")).toBe(
        403,
      );
    } finally {
      await demo.close();
    }
  }, 180_000);
});
