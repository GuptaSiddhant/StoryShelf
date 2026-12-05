import AdmZip from "adm-zip";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleError } from "./default.ts";
import { resetTokenFlagWarning } from "./token-flag.ts";
import { runUpload, resolveIdentity, type GitIdentityProbe } from "./upload.ts";

let dir: string;

function baseOptions(): {
  url: string;
  slug: string;
  token: string;
  sha: string;
  branch: string;
  cwd: string;
  zip: boolean;
} {
  return {
    url: "https://shelf.example.com",
    slug: "demo",
    token: "ci-token",
    sha: "abc123",
    branch: "main",
    zip: true,
    cwd: dir,
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "storyshelf-cli-upload-"));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function throwsWithout(field: string, partial: Record<string, string>, message: string): void {
  it(`throws without ${field}`, async () => {
    await expect(runUpload({ ...partial, cwd: dir })).rejects.toThrow(message);
  });
}

describe("runUpload validation", () => {
  const cases: { field: string; partial: Record<string, string>; message: string }[] = [
    {
      field: "url",
      partial: { slug: "demo", token: "t", sha: "s", branch: "b" },
      message: "--url is required",
    },
    {
      field: "slug",
      partial: { url: "u", token: "t", sha: "s", branch: "b" },
      message: "--slug is required",
    },
    {
      field: "token",
      partial: { url: "u", slug: "s", sha: "s", branch: "b" },
      message: "--token is required",
    },
  ];
  for (const { field, partial, message } of cases) {
    throwsWithout(field, partial, message);
  }

  it("skips silently when the branch matches skip", async () => {
    const fetched = vi.fn(async (): Promise<{ ok: boolean; json: () => Promise<unknown> }> => {
      await Promise.resolve();
      return {
        ok: true,
        json: async (): Promise<unknown> => {
          await Promise.resolve();
          return { id: "b1" };
        },
      };
    });
    vi.stubGlobal("fetch", fetched);
    await runUpload({ ...baseOptions(), branch: "dependabot/npm", skip: "dependabot/*" });
    expect(fetched).not.toHaveBeenCalled();
  });
});

function writeFixture(target: string): void {
  const buildDir = join(target, "storybook-static");
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(join(buildDir, "index.json"), JSON.stringify({ v: 5, entries: {} }));
  writeFileSync(join(buildDir, "iframe.html"), "<html></html>");
}

describe("runUpload success", () => {
  it("posts JSON metadata then streams the zip with PUT", async () => {
    writeFixture(dir);
    const calls: { method: string; url: string; contentType: string | null }[] = [];
    let putBytes: Buffer = Buffer.alloc(0);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        await Promise.resolve();
        if (url.includes("/builds/in-flight")) {
          return okJson([]);
        }
        const headers = new Headers(init?.headers);
        calls.push({
          method: init?.method ?? "GET",
          url,
          contentType: headers.get("content-type"),
        });
        if ((init?.method ?? "") === "PUT") {
          putBytes = await collectBody(init?.body);
          return okJson({ id: "b1" });
        }
        return okJson({ build: { id: "b1" }, uploadUrl: "/api/v1/projects/demo/builds/b1/zip" });
      }),
    );

    await runUpload({ ...baseOptions(), buildDir: "storybook-static", label: ["pr=123"] });

    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ method: "POST", contentType: "application/json" });
    expect(calls[1]).toMatchObject({
      method: "PUT",
      url: "https://shelf.example.com/api/v1/projects/demo/builds/b1/zip",
      contentType: "application/zip",
    });
    const zip = new AdmZip(putBytes);
    expect(
      zip
        .getEntries()
        .map((entry) => entry.entryName)
        .toSorted(),
    ).toEqual(["iframe.html", "index.json"]);
  });

  it.each(["flag", "env", "config"])(
    "sends one slash before /api/v1 for a trailing-slash url from the %s",
    async (source) => {
      writeFixture(dir);
      const urls: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
          await Promise.resolve();
          if (url.includes("/builds/in-flight")) {
            return okJson([]);
          }
          urls.push(url);
          if ((init?.method ?? "") === "PUT") {
            await collectBody(init?.body);
            return okJson({ id: "b1" });
          }
          return okJson({ build: { id: "b1" }, uploadUrl: "/api/v1/projects/demo/builds/b1/zip" });
        }),
      );
      const options: Record<string, string | boolean | undefined> = {
        ...baseOptions(),
        buildDir: "storybook-static",
        url: source === "flag" ? "https://shelf.example.com//" : undefined,
      };
      if (source === "env") vi.stubEnv("SHELF_URL", "https://shelf.example.com/");
      if (source === "config") {
        mkdirSync(join(dir, ".storybook"), { recursive: true });
        writeFileSync(
          join(dir, ".storybook", "storyshelf.json"),
          JSON.stringify({ slug: "demo", url: "https://shelf.example.com/" }),
        );
      }
      await runUpload(options);
      expect(urls[0]).toBe("https://shelf.example.com/api/v1/projects/demo/builds");
      expect(urls.every((url) => !url.includes("//api"))).toBe(true);
    },
  );

  it("prints an actionable message and exits non-zero when the server answers 422", async () => {
    writeFixture(dir);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        await Promise.resolve();
        if ((init?.method ?? "") === "PUT") {
          await collectBody(init?.body);
          return new Response(JSON.stringify({ message: "Invalid Storybook zip" }), {
            status: 422,
            headers: { "content-type": "application/json" },
          });
        }
        return okJson({ build: { id: "b1" }, uploadUrl: "/api/v1/projects/demo/builds/b1/zip" });
      }),
    );
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const savedExitCode = process.exitCode;
    try {
      await runUpload({ ...baseOptions(), buildDir: "storybook-static" }).catch(handleError);
      expect(process.exitCode).toBe(1);
      const printed = stderr.mock.calls.map(([chunk]) => String(chunk)).join("");
      expect(printed).toContain("Invalid Storybook zip");
      expect(printed).toMatch(/maxZipEntries[\s\S]*maxUnzippedBytes/u);
      expect(printed).toContain("build b1 failed and takes no further upload");
      expect(printed).not.toContain("reuse");
    } finally {
      stderr.mockRestore();
      process.exitCode = savedExitCode;
    }
  });

  it("throws on invalid --label flags", async () => {
    writeFixture(dir);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await Promise.resolve();
        return okJson({ build: { id: "b1" }, uploadUrl: "/x" });
      }),
    );
    await expect(runUpload({ ...baseOptions(), label: ["noequals"] })).rejects.toThrow(
      "--label must be key=value",
    );
  });
});

describe("runUpload dry run", () => {
  it("sends no requests and reports what would upload", async () => {
    const buildDir = join(dir, "storybook-static");
    mkdirSync(buildDir, { recursive: true });
    writeFileSync(join(buildDir, "index.json"), "{}");
    const fetched = vi.fn(async () => {
      await Promise.resolve();
      return okJson({});
    });
    vi.stubGlobal("fetch", fetched);
    await runUpload({ ...baseOptions(), dryRun: true });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("still runs the build step before reporting", async () => {
    const fetched = vi.fn(async () => {
      await Promise.resolve();
      return okJson({});
    });
    vi.stubGlobal("fetch", fetched);
    await expect(
      runUpload({
        ...baseOptions(),
        buildDir: "storybook-static",
        buildCommand: "exit 1",
        dryRun: true,
      }),
    ).rejects.toThrow();
    expect(fetched).not.toHaveBeenCalled();
  });
});

/** Collect a streamed request body into a buffer. */
async function collectBody(body: unknown): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body as Readable) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

function okJson(payload: unknown): Response {
  return {
    ok: true,
    headers: new Headers(),
    status: 200,
    text: async (): Promise<string> => {
      await Promise.resolve();
      return "";
    },
    json: async (): Promise<unknown> => {
      await Promise.resolve();
      return payload;
    },
  } as Response;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function writeBuild(target: string): void {
  const buildDir = join(target, "storybook-static");
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(
    join(buildDir, "index.json"),
    JSON.stringify({
      v: 5,
      entries: {
        a: { id: "a", importPath: "src/a.stories.tsx" },
        b: { id: "b", importPath: "src/b.stories.tsx" },
      },
    }),
  );
  writeFileSync(
    join(buildDir, "preview-stats.json"),
    JSON.stringify({
      modules: [
        { id: "src/a.stories.tsx", importedIds: ["src/a.tsx"] },
        { id: "src/b.stories.tsx", importedIds: ["src/b.tsx"] },
      ],
    }),
  );
  writeFileSync(join(buildDir, "iframe.html"), "<html></html>");
}

function commitAll(cwd: string, message: string): void {
  git(cwd, ["add", "."]);
  git(cwd, ["-c", "user.email=test@example.com", "-c", "user.name=test", "commit", "-m", message]);
}

describe("runUpload affected capture", () => {
  interface SeenCall {
    method: string;
    url: string;
    body?: unknown;
  }

  function stubFetch(created: unknown): { calls: SeenCall[] } {
    const calls: SeenCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        await Promise.resolve();
        if (url.includes("/builds/in-flight")) {
          return okJson([]);
        }
        const method = init?.method ?? "GET";
        calls.push({ method, url });
        if (method === "POST" && typeof init?.body === "string") {
          calls[calls.length - 1]!.body = JSON.parse(init.body) as unknown;
        }
        if (method === "PUT") {
          return okJson({ id: "b1" });
        }
        if (url.endsWith("/affected") || url.endsWith("/usage")) {
          return okJson({ id: "b1" });
        }
        return okJson(created);
      }),
    );
    return { calls };
  }

  it("posts a full-capture computation outside a git repository", async () => {
    writeBuild(dir);
    const { calls } = stubFetch({
      build: { id: "b1" },
      uploadUrl: "/x",
      baselineSha: "abc123",
    });

    await runUpload({ ...baseOptions(), buildDir: "storybook-static" });

    expect(calls.map((call) => call.method)).toEqual(["POST", "POST", "PUT"]);
    expect(calls[1]?.url).toContain("/builds/b1/affected");
    const body = calls[1]?.body as { affectedImportPaths: string[] | null };
    expect(body.affectedImportPaths).toBeNull();
  });

  it("posts the selective set for a git change", async () => {
    git(dir, ["-c", "init.defaultBranch=main", "init"]);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "a.tsx"), "v1");
    writeFileSync(join(dir, "src", "b.tsx"), "v1");
    writeBuild(dir);
    commitAll(dir, "base");
    const base = git(dir, ["rev-parse", "HEAD"]);
    writeFileSync(join(dir, "src", "a.tsx"), "v2");
    commitAll(dir, "change a");
    const head = git(dir, ["rev-parse", "HEAD"]);
    const { calls } = stubFetch({
      build: { id: "b1" },
      uploadUrl: "/x",
      baselineSha: base,
    });

    await runUpload({ ...baseOptions(), sha: head, buildDir: "storybook-static" });

    const affected = calls.find((call) => call.url.endsWith("/affected"));
    expect(affected?.method).toBe("POST");
    expect(affected?.body).toMatchObject({
      baselineSha: base,
      affectedImportPaths: ["src/a.stories.tsx"],
    });
    expect(calls.some((call) => call.method === "PUT")).toBe(true);
  });

  it("posts package usage even for a full capture", async () => {
    writeBuild(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { "@acme/ds": "*" } }));
    mkdirSync(join(dir, "node_modules/@acme/ds"), { recursive: true });
    writeFileSync(
      join(dir, "node_modules/@acme/ds/package.json"),
      JSON.stringify({ version: "2.4.0" }),
    );
    writeFileSync(
      join(dir, "storybook-static", "preview-stats.json"),
      JSON.stringify({
        modules: [
          { id: "src/a.stories.tsx", importedIds: ["node_modules/@acme/ds/dist/Button.js"] },
        ],
      }),
    );
    const { calls } = stubFetch({ build: { id: "b1" }, uploadUrl: "/x", baselineSha: null });

    await runUpload({ ...baseOptions(), buildDir: "storybook-static", full: true });

    const usage = calls.find((call) => call.url.endsWith("/builds/b1/usage"));
    expect(usage?.body).toEqual({
      usage: [
        {
          storyImportPath: "src/a.stories.tsx",
          packageName: "@acme/ds",
          modulePath: "node_modules/@acme/ds/dist/Button.js",
          version: "2.4.0",
        },
      ],
    });
    expect(calls.at(-1)?.method).toBe("PUT");
  });

  it("skips the affected post when --full is set", async () => {
    writeBuild(dir);
    const { calls } = stubFetch({
      build: { id: "b1" },
      uploadUrl: "/x",
      baselineSha: "abc123",
    });

    await runUpload({ ...baseOptions(), buildDir: "storybook-static", full: true });

    expect(calls.map((call) => call.method)).toEqual(["POST", "PUT"]);
  });

  it("never asks for a skip source with --full, even with --skip-unchanged", async () => {
    writeBuild(dir);
    const { calls } = stubFetch({ build: { id: "b1" }, uploadUrl: "/x", baselineSha: "abc123" });

    await runUpload({
      ...baseOptions(),
      buildDir: "storybook-static",
      full: true,
      skipUnchanged: true,
    });

    expect(calls.some((call) => call.url.includes("skip-source"))).toBe(false);
    expect(calls.map((call) => call.method)).toEqual(["POST", "PUT"]);
  });

  it("uploads normally when the skip hint is null", async () => {
    writeBuild(dir);
    const { calls } = stubFetch({ build: { id: "b1" }, uploadUrl: "/x", baselineSha: null });
    const fetchMock = vi.mocked(fetch);
    const inner = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) =>
      typeof url === "string" && url.includes("skip-source")
        ? await Promise.resolve(okJson(null))
        : inner(url, init),
    );

    await runUpload({ ...baseOptions(), buildDir: "storybook-static", skipUnchanged: true });

    expect(calls.map((call) => call.method)).toContain("PUT");
    expect(calls.some((call) => call.url.endsWith("/builds/skipped"))).toBe(false);
  });

  it("reads SHELF_SKIP_UNCHANGED and skips without creating a build or uploading a zip", async () => {
    vi.stubEnv("SHELF_SKIP_UNCHANGED", "1");
    git(dir, ["-c", "init.defaultBranch=main", "init"]);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "a.tsx"), "v1");
    writeBuild(dir);
    commitAll(dir, "base");
    const base = git(dir, ["rev-parse", "HEAD"]);
    writeFileSync(join(dir, "README.md"), "docs");
    commitAll(dir, "docs only");
    const head = git(dir, ["rev-parse", "HEAD"]);
    const { calls } = stubFetch({ build: { id: "b9" }, buildUrl: "/b9" });
    const fetchMock = vi.mocked(fetch);
    const inner = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) =>
      typeof url === "string" && url.includes("skip-source")
        ? await Promise.resolve(okJson({ sourceBuildId: "b0", sha: base }))
        : inner(url, init),
    );

    await runUpload({ ...baseOptions(), sha: head, buildDir: "storybook-static" });

    // The hint is answered by the override above; the only other call is the skipped-build POST.
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "POST /api/v1/projects/demo/builds/skipped",
    ]);
  });

  it("prints a notice and skips the affected post when the server reports testing: false", async () => {
    writeBuild(dir);
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const { calls } = stubFetch({
      build: { id: "b1" },
      uploadUrl: "/x",
      baselineSha: "abc123",
      testing: false,
    });

    await runUpload({ ...baseOptions(), buildDir: "storybook-static" });

    const output = write.mock.calls.map(([chunk]) => String(chunk)).join("");
    write.mockRestore();
    expect(output).toContain("Build created: b1");
    expect(output).toContain("Testing is off on this server");
    expect(output).not.toContain("Full capture");
    expect(calls.map((call) => call.method)).toEqual(["POST", "PUT"]);
  });

  it("prints the build page link joined to the server URL", async () => {
    writeBuild(dir);
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    stubFetch({ build: { id: "b1" }, uploadUrl: "/x", buildUrl: "/projects/demo/builds/b1" });

    await runUpload({ ...baseOptions(), buildDir: "storybook-static" });

    const output = write.mock.calls.map(([chunk]) => String(chunk)).join("");
    write.mockRestore();
    expect(output).toMatch(
      /View the build: https?:\/\/[^\s/]+(?<port>:\d+)?\/projects\/demo\/builds\/b1/u,
    );
    expect(output).not.toContain("Build created");
  });

  it("prints no notice when the server has testing on", async () => {
    writeBuild(dir);
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    stubFetch({ build: { id: "b1" }, uploadUrl: "/x", baselineSha: null, testing: true });

    await runUpload({ ...baseOptions(), buildDir: "storybook-static" });

    const output = write.mock.calls.map(([chunk]) => String(chunk)).join("");
    write.mockRestore();
    expect(output).not.toContain("Testing is off");
  });

  it("merges config-file and flag untraced globs", async () => {
    git(dir, ["-c", "init.defaultBranch=main", "init"]);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "a.tsx"), "v1");
    writeFileSync(join(dir, "src", "b.tsx"), "v1");
    writeBuild(dir);
    mkdirSync(join(dir, ".storybook"), { recursive: true });
    writeFileSync(
      join(dir, ".storybook", "storyshelf.json"),
      JSON.stringify({ slug: "demo", untraced: ["src/a.tsx"] }),
    );
    commitAll(dir, "base");
    const base = git(dir, ["rev-parse", "HEAD"]);
    writeFileSync(join(dir, "src", "a.tsx"), "v2");
    writeFileSync(join(dir, "src", "b.tsx"), "v2");
    commitAll(dir, "change both");
    const head = git(dir, ["rev-parse", "HEAD"]);
    const { calls } = stubFetch({
      build: { id: "b1" },
      uploadUrl: "/x",
      baselineSha: base,
    });

    await runUpload({
      url: "https://shelf.example.com",
      token: "ci-token",
      sha: head,
      buildDir: "storybook-static",
      untraced: ["src/b.tsx"],
      cwd: dir,
      zip: true,
    });

    const affected = calls.find((call) => call.url.endsWith("/affected"));
    expect(affected?.body).toMatchObject({
      baselineSha: base,
      changedFiles: ["src/a.tsx", "src/b.tsx"],
      affectedImportPaths: [],
    });
  });

  it("prints one line naming the baseline when the checkout does not hold it", async () => {
    git(dir, ["-c", "init.defaultBranch=main", "init"]);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "a.tsx"), "v1");
    writeBuild(dir);
    mkdirSync(join(dir, ".storybook"), { recursive: true });
    writeFileSync(join(dir, ".storybook", "storyshelf.json"), JSON.stringify({ slug: "demo" }));
    commitAll(dir, "base");
    const head = git(dir, ["rev-parse", "HEAD"]);
    // A full-length commit id this checkout has never fetched (a shallow clone's missing parent).
    const missing = "abcdef1234567890abcdef1234567890abcdef12";
    stubFetch({ build: { id: "b1" }, uploadUrl: "/x", baselineSha: missing });
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await runUpload({
      url: "https://shelf.example.com",
      token: "ci-token",
      sha: head,
      buildDir: "storybook-static",
      cwd: dir,
      zip: true,
    });

    const output = write.mock.calls.map(([chunk]) => String(chunk)).join("");
    write.mockRestore();
    expect(output.split("\n")).toContain(
      "Full capture: the baseline commit abcdef1 is not in this checkout (shallow clone? fetch more history): rendering all stories",
    );
    expect(output).not.toContain("fatal");
    expect(output).not.toContain("Command failed");
  });

  it("synthesizes a local identity outside a git repository", async () => {
    // Ambient CI env (e.g. GITHUB_SHA on Actions runners) would take
    // precedence over synthesis — blank it so this tests the fallback.
    vi.stubEnv("GITHUB_SHA", "");
    vi.stubEnv("GITHUB_REF_NAME", "");
    writeBuild(dir);
    const { calls } = stubFetch({
      build: { id: "b1" },
      uploadUrl: "/x",
      baselineSha: null,
    });
    const { sha: _sha, branch: _branch, ...rest } = baseOptions();

    await runUpload({ ...rest, buildDir: "storybook-static" });

    const created = calls[0]?.body as { gitSha: string; gitBranch: string };
    expect(created.gitSha.startsWith("local-")).toBe(true);
    expect(created.gitBranch).toBe("local");
  });
});

describe("resolveIdentity", () => {
  const nullProbe: GitIdentityProbe = {
    headSha: () => null,
    branchName: () => null,
  };

  it("prefers flags over everything", () => {
    vi.stubEnv("GITHUB_SHA", "env-sha");
    vi.stubEnv("GITHUB_REF_NAME", "env-branch");
    const probe: GitIdentityProbe = {
      headSha: () => "git-sha",
      branchName: () => "git-branch",
    };
    expect(resolveIdentity(dir, { sha: "flag-sha", branch: "flag-branch" }, probe)).toEqual({
      sha: "flag-sha",
      branch: "flag-branch",
      synthesized: false,
    });
  });

  it("falls back to env, then git, then synthesis per field", () => {
    vi.stubEnv("GITHUB_SHA", "env-sha");
    vi.stubEnv("GITHUB_REF_NAME", "");
    const probe: GitIdentityProbe = {
      headSha: () => "git-sha",
      branchName: () => "git-branch",
    };
    expect(resolveIdentity(dir, {}, probe)).toEqual({
      sha: "env-sha",
      branch: "git-branch",
      synthesized: false,
    });
  });

  it("synthesizes a unique local identity without git", () => {
    vi.stubEnv("GITHUB_SHA", "");
    vi.stubEnv("GITHUB_REF_NAME", "");
    const first = resolveIdentity(dir, {}, nullProbe);
    const second = resolveIdentity(dir, {}, nullProbe);
    expect(first.sha.startsWith("local-")).toBe(true);
    expect(first.branch).toBe("local");
    expect(first.synthesized).toBe(true);
    expect(first.sha).not.toBe(second.sha);
  });
});

/** Capture what the CLI writes to stdout and stderr, and lay a built Storybook into `target`. */
function captureOutput(target: string): { out: () => string; err: () => string } {
  mkdirSync(join(target, "storybook-static"), { recursive: true });
  writeFileSync(join(target, "storybook-static", "index.json"), "{}");
  let out = "";
  let err = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    out += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    err += String(chunk);
    return true;
  });
  return { out: () => out, err: () => err };
}

/** Run git quietly in `cwd`. */
function runGit(args: string[], cwd: string): void {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    stdio: "ignore",
  });
}

describe("runUpload resolution", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetTokenFlagWarning();
  });

  it("uploads a GitHub pull request under its head commit and branch", async () => {
    const event = join(dir, "event.json");
    writeFileSync(
      event,
      JSON.stringify({ number: 5, pull_request: { head: { sha: "head-sha" } } }),
    );
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("GITHUB_EVENT_NAME", "pull_request");
    vi.stubEnv("GITHUB_EVENT_PATH", event);
    vi.stubEnv("GITHUB_SHA", "merge-sha");
    vi.stubEnv("GITHUB_REF_NAME", "5/merge");
    vi.stubEnv("GITHUB_HEAD_REF", "feature/x");
    const { out } = captureOutput(dir);
    await runUpload({
      url: "https://s.example",
      slug: "demo",
      token: "t",
      cwd: dir,
      dryRun: true,
      verbose: true,
    });
    expect(out()).toContain(
      "sha: head-sha (GitHub pull_request: GITHUB_EVENT_PATH pull_request.head.sha)",
    );
    expect(out()).toContain("branch: feature/x (GitHub pull_request: GITHUB_HEAD_REF)");
    expect(out()).toContain("as head-sha on feature/x");
    expect(out()).not.toContain("merge-sha");
  });

  it("warns on --token naming the flag, never printing the value, and still uploads", async () => {
    const { out, err } = captureOutput(dir);
    await runUpload({ ...baseOptions(), token: "shelf_secret_value", dryRun: true });
    expect(err()).toContain("--token");
    expect(err()).toContain("SHELF_TOKEN");
    expect(err() + out()).not.toContain("shelf_secret_value");
    expect(out()).toContain("Dry run");
  });

  it("warns on a shallow clone when affected capture is on, and never fails", async () => {
    const origin = join(dir, "origin");
    mkdirSync(origin);
    runGit(["init", "-q", "-b", "main"], origin);
    runGit(["commit", "-q", "--allow-empty", "-m", "a"], origin);
    runGit(["commit", "-q", "--allow-empty", "-m", "b"], origin);
    const clone = join(dir, "clone");
    runGit(["clone", "-q", "--depth", "1", `file://${origin}`, clone], dir);
    const { err } = captureOutput(clone);
    await runUpload({ ...baseOptions(), cwd: clone, dryRun: true });
    expect(err()).toContain("shallow clone");
    expect(err()).toContain("fetch-depth: 0");
  });

  it("stays quiet about a shallow clone with --full", async () => {
    const origin = join(dir, "origin");
    mkdirSync(origin);
    runGit(["init", "-q", "-b", "main"], origin);
    runGit(["commit", "-q", "--allow-empty", "-m", "a"], origin);
    runGit(["commit", "-q", "--allow-empty", "-m", "b"], origin);
    const clone = join(dir, "clone");
    runGit(["clone", "-q", "--depth", "1", `file://${origin}`, clone], dir);
    const { err } = captureOutput(clone);
    await runUpload({ ...baseOptions(), cwd: clone, dryRun: true, full: true });
    expect(err()).not.toContain("shallow clone");
  });
});
