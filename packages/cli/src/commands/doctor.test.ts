import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveConnection } from "./connection.ts";
import { runDoctor } from "./doctor.ts";

let dir: string;
let savedExitCode: typeof process.exitCode;

function mockFetch(handler: (url: string, init?: RequestInit) => unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      await Promise.resolve();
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
          return handler(url, init);
        },
      };
    }),
  );
}

function setupStorybook(): void {
  mkdirSync(join(dir, ".storybook"), { recursive: true });
  writeFileSync(join(dir, ".storybook", "main.ts"), "export default {};\n");
}

function seedValidOutput(): void {
  const outDir = join(dir, "storybook-static");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "index.json"), "{}");
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "storyshelf-cli-doctor-"));
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("resolveConnection", () => {
  it("throws without a url", async () => {
    await expect(resolveConnection({ slug: "demo", token: "t", cwd: dir })).rejects.toThrow(
      "--url is required",
    );
  });

  it("throws without a slug", async () => {
    await expect(
      resolveConnection({ url: "https://shelf.example.com", token: "t", cwd: dir }),
    ).rejects.toThrow("--slug is required");
  });

  it("throws without a token", async () => {
    await expect(
      resolveConnection({ url: "https://shelf.example.com", slug: "demo", cwd: dir }),
    ).rejects.toThrow("--token is required");
  });

  it("resolves flags over the config file", async () => {
    mkdirSync(join(dir, ".storybook"), { recursive: true });
    writeFileSync(
      join(dir, ".storybook", "storyshelf.json"),
      JSON.stringify({ slug: "file-slug", url: "https://file.example.com" }),
    );
    await expect(
      resolveConnection({ url: "https://flag.example.com", slug: "demo", token: "t", cwd: dir }),
    ).resolves.toEqual({
      url: "https://flag.example.com",
      slug: "demo",
      token: "t",
    });
  });
});

describe("resolveConnection url", () => {
  const withSlash = "https://shelf.example.com/";
  const clean = "https://shelf.example.com";

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("drops a trailing slash from the flag", async () => {
    const resolved = await resolveConnection({
      url: withSlash,
      slug: "demo",
      token: "t",
      cwd: dir,
    });
    expect(resolved.url).toBe(clean);
  });

  it("drops a trailing slash from the environment", async () => {
    vi.stubEnv("SHELF_URL", `${withSlash}//`);
    const resolved = await resolveConnection({ slug: "demo", token: "t", cwd: dir });
    expect(resolved.url).toBe(clean);
  });

  it("drops a trailing slash from the config file and keeps a path prefix", async () => {
    mkdirSync(join(dir, ".storybook"), { recursive: true });
    writeFileSync(
      join(dir, ".storybook", "storyshelf.json"),
      JSON.stringify({ slug: "demo", url: "https://shelf.example.com/shelf/" }),
    );
    const resolved = await resolveConnection({ token: "t", cwd: dir });
    expect(resolved.url).toBe("https://shelf.example.com/shelf");
  });
});

describe("runDoctor", () => {
  it("passes everything when setup, server, and output are ready", async () => {
    setupStorybook();
    seedValidOutput();
    mockFetch(() => ({ name: "Demo", slug: "demo" }));
    await runDoctor({
      url: "https://shelf.example.com",
      slug: "demo",
      token: "ci-token",
      cwd: dir,
    });
    expect(process.exitCode).toBeUndefined();
  });

  it("lists each resolved identity value with its source, and never the token", async () => {
    setupStorybook();
    seedValidOutput();
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("GITHUB_EVENT_NAME", "push");
    vi.stubEnv("GITHUB_SHA", "tip-sha");
    vi.stubEnv("GITHUB_REF_NAME", "main");
    mockFetch(() => ({ name: "Demo", slug: "demo" }));
    let out = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
    await runDoctor({
      url: "https://shelf.example.com",
      slug: "demo",
      token: "shelf_secret_value",
      cwd: dir,
    });
    expect(out).toContain("CI provider: GitHub Actions");
    expect(out).toContain("sha: tip-sha (GitHub push: GITHUB_SHA)");
    expect(out).toContain("branch: main (GitHub push: GITHUB_REF_NAME)");
    expect(out).not.toContain("shelf_secret_value");
  });

  it("fails when storybook setup is missing", async () => {
    seedValidOutput();
    mockFetch(() => ({ slug: "demo" }));
    await runDoctor({
      url: "https://shelf.example.com",
      slug: "demo",
      token: "ci-token",
      cwd: dir,
    });
    expect(process.exitCode).toBe(1);
  });

  it("fails when connection details are missing", async () => {
    setupStorybook();
    seedValidOutput();
    await runDoctor({ cwd: dir });
    expect(process.exitCode).toBe(1);
  });

  it("fails when the server rejects the token", async () => {
    setupStorybook();
    seedValidOutput();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await Promise.resolve();
        return {
          ok: false,
          headers: new Headers(),
          status: 403,
          text: async (): Promise<string> => {
            await Promise.resolve();
            return "forbidden";
          },
          json: async (): Promise<unknown> => {
            await Promise.resolve();
            return {};
          },
        };
      }),
    );
    await runDoctor({
      url: "https://shelf.example.com",
      slug: "demo",
      token: "bad",
      cwd: dir,
    });
    expect(process.exitCode).toBe(1);
  });

  it("fails when the token can read the project but not upload, and says why", async () => {
    setupStorybook();
    seedValidOutput();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        await Promise.resolve();
        if (url.endsWith("/usage")) {
          return Response.json(
            { error: { message: "This token has the viewer role" } },
            { status: 403 },
          );
        }
        return Response.json(url.endsWith("/health") ? { auth: true } : { name: "Demo" });
      }),
    );
    const lines: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    });
    await runDoctor({ url: "https://shelf.example.com", slug: "demo", token: "t", cwd: dir });
    expect(process.exitCode).toBe(1);
    expect(lines.join("")).toContain(
      "Token may not upload: forbidden (403) — This token has the viewer role",
    );
  });

  it("passes the upload check when the probe reaches the build lookup (404)", async () => {
    setupStorybook();
    seedValidOutput();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        await Promise.resolve();
        if (url.endsWith("/usage")) {
          return Response.json({ error: { message: "Build not found" } }, { status: 404 });
        }
        return Response.json(url.endsWith("/health") ? { auth: true } : { name: "Demo" });
      }),
    );
    const lines: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    });
    await runDoctor({ url: "https://shelf.example.com", slug: "demo", token: "t", cwd: dir });
    expect(process.exitCode).toBeUndefined();
    expect(lines.join("")).toContain("Token may upload builds");
  });

  it("passes the upload check without probing when the server has sign-in off", async () => {
    setupStorybook();
    seedValidOutput();
    const seen: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        await Promise.resolve();
        seen.push(url);
        return Response.json(url.endsWith("/health") ? { auth: false } : { name: "Demo" });
      }),
    );
    await runDoctor({ url: "https://shelf.example.com", slug: "demo", token: "t", cwd: dir });
    expect(process.exitCode).toBeUndefined();
    expect(seen.some((url) => url.endsWith("/usage"))).toBe(false);
  });

  it("warns but passes when the build output is missing", async () => {
    setupStorybook();
    mockFetch(() => ({ slug: "demo" }));
    await runDoctor({
      url: "https://shelf.example.com",
      slug: "demo",
      token: "ci-token",
      cwd: dir,
    });
    expect(process.exitCode).toBeUndefined();
  });

  it("fails when the build output lacks index.json", async () => {
    setupStorybook();
    mkdirSync(join(dir, "storybook-static"), { recursive: true });
    writeFileSync(join(dir, "storybook-static", "other.txt"), "x");
    mockFetch(() => ({ slug: "demo" }));
    await runDoctor({
      url: "https://shelf.example.com",
      slug: "demo",
      token: "ci-token",
      cwd: dir,
    });
    expect(process.exitCode).toBe(1);
  });

  it("warns about synthetic identity without git", async () => {
    setupStorybook();
    seedValidOutput();
    mockFetch(() => ({ name: "Demo", slug: "demo" }));
    const lines: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string): boolean => {
      lines.push(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      await runDoctor({
        url: "https://shelf.example.com",
        slug: "demo",
        token: "ci-token",
        cwd: dir,
      });
    } finally {
      process.stdout.write = write;
    }
    expect(lines.some((line) => line.includes("No git repository"))).toBe(true);
    expect(process.exitCode).toBeUndefined();
  });

  it("reports the project root and repository root affected capture will use", async () => {
    const repo = realpathSync(dir);
    const git = (args: string[]): string =>
      execFileSync("git", args, { cwd: repo, encoding: "utf8" });
    git(["-c", "init.defaultBranch=main", "init"]);
    const project = join(repo, "packages", "app");
    mkdirSync(join(project, ".storybook"), { recursive: true });
    writeFileSync(join(project, ".storybook", "main.ts"), "export default {};\n");
    mkdirSync(join(project, "storybook-static"), { recursive: true });
    writeFileSync(join(project, "storybook-static", "index.json"), "{}");
    writeFileSync(join(project, "storybook-static", "preview-stats.json"), "{}");
    git(["add", "."]);
    git(["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-m", "init"]);
    mockFetch(() => ({ name: "Demo", slug: "demo" }));
    const lines: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string): boolean => {
      lines.push(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      await runDoctor({
        url: "https://shelf.example.com",
        slug: "demo",
        token: "ci-token",
        cwd: project,
      });
    } finally {
      process.stdout.write = write;
    }
    const ready = lines.find((line) => line.includes("Affected capture ready")) ?? "";
    expect(ready).toContain(`Storybook project ${project}`);
    expect(ready).toContain(`repository root ${repo}`);
    expect(process.exitCode).toBeUndefined();
  });
});
