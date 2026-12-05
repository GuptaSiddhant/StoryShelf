import { describe, expect, it } from "vitest";
import { isServerConfigError, type ServerConfigError } from "./file-errors.ts";
import { parseServerConfigText } from "./file-parse.ts";

const SENTINEL = "sentinel-value-7c1f";

/** The refusal of `text`, which must be a {@link ServerConfigError}. */
function refusal(text: string): ServerConfigError {
  try {
    parseServerConfigText(text, "test.jsonc");
  } catch (error) {
    expect(isServerConfigError(error)).toBe(true);
    return error as ServerConfigError;
  }
  throw new Error("expected a refusal");
}

describe("parseServerConfigText", () => {
  it("accepts comments and trailing commas", () => {
    const text = `{
      // a line comment
      "capture": { "concurrency": 2, }, /* a block comment */
      "outbound": { "allowHosts": ["a.example.com",], },
    }`;
    expect(parseServerConfigText(text, "x")).toEqual({
      capture: { concurrency: 2 },
      outbound: { allowHosts: ["a.example.com"] },
    });
  });

  it("reads an empty or comment-only file as an empty object", () => {
    expect(parseServerConfigText("", "x")).toEqual({});
    expect(parseServerConfigText("  // nothing yet\n", "x")).toEqual({});
  });

  it("refuses a syntax error by position, without the text around it", () => {
    const error = refusal(`{\n  "branding": { "name": "${SENTINEL}" ]\n}`);
    expect(error.problems[0]).toMatch(/^line 2:\d+: /u);
    expect(error.message).toContain("test.jsonc");
    expect(error.message).not.toContain(SENTINEL);
  });

  it("refuses a top level that is not an object", () => {
    expect(refusal(`["${SENTINEL}"]`).problems).toEqual([
      "the top level must be an object ({ ... })",
    ]);
    expect(refusal(`"${SENTINEL}"`).message).not.toContain(SENTINEL);
  });

  it("refuses a duplicate key by path, also inside lists", () => {
    const error = refusal(
      `{ "capture": { "concurrency": 1, "concurrency": 2 }, "remoteBrowsers": [{ "kind": "remote", "kind": "${SENTINEL}" }] }`,
    );
    expect(error.problems).toEqual([
      "capture.concurrency: set more than once",
      "remoteBrowsers[0].kind: set more than once",
    ]);
    expect(error.message).not.toContain(SENTINEL);
  });

  it("refuses prototype keys before they reach an object", () => {
    const error = refusal(
      `{ "__proto__": { "polluted": "${SENTINEL}" }, "a": { "constructor": 1 } }`,
    );
    expect(error.problems).toEqual(["__proto__: unknown key", "a.constructor: unknown key"]);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });
});
