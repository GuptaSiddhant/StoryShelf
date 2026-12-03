import type { ShelfOptions } from "@storyshelf/core/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { instanceDir } from "./__fixtures__/instance-dir.ts";
import {
  buildInstance,
  isShelfApp,
  loadInstance,
  resolveInstanceEntry,
  withOutboundSettings,
} from "./instance.ts";

const APP = new URL("../index.tsx", import.meta.url).pathname;
const FIXTURE = new URL("__fixtures__/instance-app.ts", import.meta.url).pathname;

describe("instance entry", () => {
  it("falls back to the name search", async () => {
    const { dir } = instanceDir();
    expect(await resolveInstanceEntry(dir)).toBe(`${dir}/src/index.ts`);
  });

  it("prefers --entry, then package.json#storyshelf.server, over the name search", async () => {
    const { dir } = instanceDir();
    writeFileSync(join(dir, "other.ts"), "export {};\n");
    writeFileSync(join(dir, "third.ts"), "export {};\n");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ storyshelf: { server: "third.ts" } }),
    );
    expect(await resolveInstanceEntry(dir)).toBe(join(dir, "third.ts"));
    expect(await resolveInstanceEntry(dir, "other.ts")).toBe(join(dir, "other.ts"));
  });

  it("names a missing --entry or configured module, and a project with none", async () => {
    const { dir } = instanceDir();
    await expect(resolveInstanceEntry(dir, "nope.ts")).rejects.toThrow(/--entry/u);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ storyshelf: { server: "gone.ts" } }));
    await expect(resolveInstanceEntry(dir)).rejects.toThrow(/package\.json#storyshelf\.server/u);
    await expect(resolveInstanceEntry("/nonexistent-dir")).rejects.toThrow(/No instance module/u);
  });
});

describe("instance contract", () => {
  it("loads a definition and builds one app in the requested mode", async () => {
    const { dir } = instanceDir();
    const loaded = await loadInstance(dir);
    const built = await buildInstance(loaded, "tool", {});
    expect(built.app.lifecycle.mode).toBe("tool");
    await built.app.lifecycle.teardown();
  });

  it("refuses a module that exports a constructed app, naming defineShelfInstance", async () => {
    const source = `import { createShelfApp } from ${JSON.stringify(APP)};
import { fixtureOptions } from ${JSON.stringify(FIXTURE)};
export default createShelfApp(fixtureOptions("/tmp"), { mode: "tool" });
`;
    await expect(loadInstance(instanceDir({ source }).dir)).rejects.toThrow(/defineShelfInstance/u);
  });

  it("refuses a module that builds an app while loading, even without exporting it", async () => {
    const source = `import { createShelfApp, defineShelfInstance } from ${JSON.stringify(APP)};
import { fixtureOptions } from ${JSON.stringify(FIXTURE)};
createShelfApp(fixtureOptions("/tmp"), { mode: "tool" });
export default defineShelfInstance(async () => fixtureOptions("/tmp"));
`;
    await expect(loadInstance(instanceDir({ source }).dir)).rejects.toThrow(
      /constructed an app while loading/u,
    );
  });

  it("refuses a factory that builds an app of its own", async () => {
    const source = `import { createShelfApp, defineShelfInstance } from ${JSON.stringify(APP)};
import { fixtureOptions } from ${JSON.stringify(FIXTURE)};
export default defineShelfInstance(async () => {
  const options = fixtureOptions("/tmp");
  createShelfApp(options, { mode: "tool" });
  return options;
});
`;
    const loaded = await loadInstance(instanceDir({ source }).dir);
    await expect(buildInstance(loaded, "tool", {})).rejects.toThrow(/besides the bin's/u);
  });

  it("refuses a module with no definition", async () => {
    await expect(
      loadInstance(instanceDir({ source: "export const x = 1;\n" }).dir),
    ).rejects.toThrow(/no instance definition/u);
  });

  it("turns a missing known peer into the subpath, the range and the install line", async () => {
    const source = 'import "@libsql/client";\nexport default 1;\n';
    await expect(loadInstance(instanceDir({ source }).dir)).rejects.toThrow(
      /@libsql\/client is not installed \(needed by @storyshelf\/db\/sqlite\/turso\)\. Install it: npm install @libsql\/client@"\^0\.18\.0"/u,
    );
  });

  it("leaves any other failed import as it was", async () => {
    const source = 'import "left-pad-that-does-not-exist";\nexport default 1;\n';
    await expect(loadInstance(instanceDir({ source }).dir)).rejects.toThrow(/left-pad-that/u);
  });

  it("recognises only app-shaped values", () => {
    expect(isShelfApp(null)).toBe(false);
    expect(isShelfApp({ fetch: () => 1 })).toBe(false);
  });

  it("creates the --entry module relative to --dir", async () => {
    const { dir } = instanceDir();
    mkdirSync(join(dir, "app"));
    writeFileSync(join(dir, "app/server.ts"), "export const x = 1;\n");
    await expect(loadInstance(dir, "app/server.ts")).rejects.toThrow(/no instance definition/u);
  });
});

/** Options with a logger that records its calls. */
function logged(): {
  options: ShelfOptions;
  info: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.fn>;
} {
  const info = vi.fn();
  const warn = vi.fn();
  const logger = { info, warn } as unknown as NonNullable<ShelfOptions["logger"]>;
  return { options: { logger, config: { adminToken: "t" } } as ShelfOptions, info, warn };
}

describe("outbound settings (#1515)", () => {
  const ENV = {
    SHELF_OUTBOUND_ALLOW_HOSTS: "gitlab.internal:8929,jira.internal",
    SHELF_OUTBOUND_ALLOW_HTTP: "true",
  };

  it("fills config.outbound from the environment and logs host names only", () => {
    const { options, info, warn } = logged();
    const result = withOutboundSettings(options, ENV, "serve");
    expect(result.config).toEqual({
      adminToken: "t",
      outbound: { allowHosts: ["gitlab.internal:8929", "jira.internal"], allowHttp: true },
    });
    expect(info).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledWith(
      { allowHosts: ["gitlab.internal", "jira.internal"], allowHttp: true, source: "env" },
      "outbound allow-list",
    );
    expect(JSON.stringify(info.mock.calls)).not.toContain("8929");
    expect(warn).not.toHaveBeenCalled();
  });

  it("keeps an explicit outbound in code options and warns that the variables are ignored", () => {
    const { options, info, warn } = logged();
    const own = { ...options, config: { outbound: { allowHosts: ["code.internal"] } } };
    expect(withOutboundSettings(own, ENV, "serve")).toBe(own);
    expect(info.mock.calls[0]?.[0]).toMatchObject({
      allowHosts: ["code.internal"],
      source: "options",
    });
    expect(warn).toHaveBeenCalledOnce();
  });

  it("warns that allowHttp has no effect when no host is listed", () => {
    for (const [own, env] of [
      [{ allowHttp: true }, {}],
      [undefined, { SHELF_OUTBOUND_ALLOW_HTTP: "true" }],
    ] as const) {
      const { options, warn } = logged();
      const withOwn = own === undefined ? options : { ...options, config: { outbound: own } };
      withOutboundSettings(withOwn, env, "serve");
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]?.[1]).toMatch(/allowHttp is on but no host is allow-listed/u);
    }
    const listed = logged();
    withOutboundSettings(listed.options, ENV, "serve");
    expect(listed.warn).not.toHaveBeenCalled();
  });

  it("logs only in serve, and refuses a bad entry in every mode", () => {
    const { options, info } = logged();
    withOutboundSettings(options, ENV, "tool");
    expect(info).not.toHaveBeenCalled();
    for (const mode of ["serve", "migrate", "tool"] as const) {
      expect(() =>
        withOutboundSettings(
          options,
          { SHELF_OUTBOUND_ALLOW_HOSTS: "metadata.google.internal" },
          mode,
        ),
      ).toThrow(/metadata/u);
    }
  });

  it("builds an app whose guard uses the environment's list", async () => {
    const { dir } = instanceDir();
    const loaded = await loadInstance(dir);
    const built = await buildInstance(loaded, "tool", {
      SHELF_OUTBOUND_ALLOW_HOSTS: "gitlab.internal",
    });
    expect(built.options.config?.outbound).toEqual({ allowHosts: ["gitlab.internal"] });
    await built.app.lifecycle.teardown();
  });
});
