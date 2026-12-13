import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Ratchet: every outbound request core makes to a host that a project configures (a git provider's
 * API base, a chat or webhook URL, a push endpoint) passes `destination: "project"`, so it goes
 * through the outbound guard (TB6 in docs/security/threat-model.md). A request to an operator-set
 * host lives in one of the files below; any other file's request must name the destination in its
 * options literal, so a new provider cannot leave it out.
 */
const SRC = import.meta.dirname;

/** Files whose requests go only to hosts the operator or site admin sets, with the reason. */
const OPERATOR_SET: Record<string, string> = {
  "integrations/git/connections/covered-repositories.ts": "git connection (site admin)",
  "integrations/git/connections/exchange.ts": "git connection (site admin)",
  "integrations/git/connections/health.ts": "git connection (site admin)",
  "integrations/git/connections/installation.ts": "git connection (site admin)",
  "integrations/git/connections/link-host.ts": "git connection (site admin)",
  "integrations/email/http.ts": "email HTTP endpoint (operator)",
  "integrations/design/figma/api.ts": "Figma API (operator)",
  "integrations/design/figma/oauth.ts": "Figma OAuth (operator)",
  "utils/latest-version.ts": "a fixed release feed",
};

/** The start of an outbound request call, up to its opening parenthesis. */
const REQUEST_CALL =
  /\b(?:httpJson|httpStatus|httpText|httpBytes|guardedFetch)\s*(?:<[^()]*>)?\s*\(/gu;
const PROJECT_DESTINATION = /\bdestination\s*:\s*["']project["']/u;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "test-helpers" ? [] : sourceFiles(path);
    const isSource = /\.tsx?$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name);
    return isSource ? [path] : [];
  });
}

/** The text between a call's opening parenthesis (at `open`) and its matching close. */
function argumentsAt(text: string, open: number): string {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    depth += char === "(" ? 1 : char === ")" ? -1 : 0;
    if (depth === 0) return text.slice(open + 1, index);
  }
  return text.slice(open + 1);
}

/** `file:line` of every request call in `text` whose arguments do not name the project destination. */
function unguardedCalls(file: string, text: string): string[] {
  return [...text.matchAll(REQUEST_CALL)]
    .filter(
      (match) => !PROJECT_DESTINATION.test(argumentsAt(text, match.index + match[0].length - 1)),
    )
    .map((match) => `${file}:${String(text.slice(0, match.index).split("\n").length)}`);
}

describe("requests to project-set hosts go through the outbound guard", () => {
  it('names destination: "project" on every request outside the operator-set files', () => {
    const offenders = sourceFiles(SRC).flatMap((path) => {
      const file = path.slice(SRC.length + 1);
      return file in OPERATOR_SET ? [] : unguardedCalls(file, readFileSync(path, "utf8"));
    });
    expect(offenders).toEqual([]);
  });

  it("lists only operator-set files that exist and make requests", () => {
    const stale = Object.keys(OPERATOR_SET).filter((file) => {
      try {
        return [...readFileSync(join(SRC, file), "utf8").matchAll(REQUEST_CALL)].length === 0;
      } catch {
        return true;
      }
    });
    expect(stale).toEqual([]);
  });

  it("finds a request that leaves the destination out", () => {
    const text = [
      "await httpJson<T[]>(`${base}/x`, { headers });",
      'await httpStatus(url, { method: "POST", destination: "project" });',
    ].join("\n");
    expect(unguardedCalls("a.ts", text)).toEqual(["a.ts:1"]);
  });
});
