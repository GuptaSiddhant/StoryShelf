import { describe, expect, it } from "vitest";
import { asString, decodeRest } from "./ui.handlers.ts";

describe("asString", () => {
  it("trims a text field", () => {
    expect(asString("  web  ")).toBe("web");
  });

  it("is undefined for a missing field or a file", () => {
    expect(asString(null)).toBeUndefined();
    expect(asString(new File([""], "x"))).toBeUndefined();
  });
});

describe("decodeRest", () => {
  it("decodes a percent-encoded remainder", () => {
    expect(decodeRest("a%20b/c")).toBe("a b/c");
  });

  it("is empty for a malformed escape", () => {
    expect(decodeRest("%E0%A4%A")).toBe("");
  });
});
