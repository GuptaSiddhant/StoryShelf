import { describe, expect, it } from "vitest";
import { aiOffEntry, installedAiVersion } from "./ai-off-entry.ts";

const resolver = (result: unknown): NodeJS.Require =>
  ((): unknown => {
    if (result instanceof Error) {
      throw result;
    }
    return result;
  }) as unknown as NodeJS.Require;

describe("installedAiVersion", () => {
  it("reads the installed package's version", () => {
    expect(installedAiVersion(resolver({ version: "1.2.3" }))).toBe("1.2.3");
  });
  it("is empty when the package is not installed or has no version", () => {
    expect(installedAiVersion(resolver(new Error("not found")))).toBe("");
    expect(installedAiVersion(resolver({}))).toBe("");
  });
});

describe("aiOffEntry", () => {
  it("says AI is off and keeps the version", () => {
    expect(aiOffEntry("1.2.3")).toMatchObject({
      name: "AI",
      version: "1.2.3",
      detail: "Off: no AI configured",
      state: "ok",
    });
  });
});
