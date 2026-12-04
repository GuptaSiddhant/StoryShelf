import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SETTING_KINDS } from "./kinds.ts";

const ROOT = join(import.meta.dirname, "../../../..");

interface ManifestPeer {
  optional: boolean;
  subpaths?: string[];
}

const MANIFEST = JSON.parse(readFileSync(join(ROOT, "config/version-manifest.json"), "utf8")) as {
  packages: Record<string, { peers: Record<string, ManifestPeer> }>;
};

/** `@storyshelf/db/postgres/rds-iam` → `["@storyshelf/db", "./postgres/rds-iam"]`. */
function splitModule(module: string): [string, string] {
  const [scope = "", name = "", ...rest] = module.split("/");
  return [`${scope}/${name}`, `./${rest.join("/")}`];
}

describe("pluggable kinds (ADR 0056, decision 5)", () => {
  const entries = Object.entries(SETTING_KINDS).flatMap(([part, kinds]) =>
    kinds.map((entry) => [`${part}:${entry.kind}`, entry] as const),
  );

  it("gives each part unique kinds", () => {
    for (const kinds of Object.values(SETTING_KINDS)) {
      const names = kinds.map((entry) => entry.kind);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it.each(entries)("%s lists optional peers its package declares", (_id, entry) => {
    const [owner] = splitModule(entry.module);
    const peers = MANIFEST.packages[owner]?.peers;
    expect(peers, `${owner} is in the version manifest`).toBeDefined();
    for (const peer of entry.peers) {
      const declared = peers?.[peer];
      expect(declared?.optional, `${owner} declares ${peer} as an optional peer`).toBe(true);
    }
  });

  it("names every optional peer a kind's subpath needs", () => {
    for (const [, entry] of entries) {
      const [owner, subpath] = splitModule(entry.module);
      const needed = Object.entries(MANIFEST.packages[owner]?.peers ?? {})
        .filter(([, peer]) => peer.optional && (peer.subpaths ?? []).includes(subpath))
        .map(([name]) => name);
      expect(entry.peers).toEqual(expect.arrayContaining(needed));
    }
  });
});
