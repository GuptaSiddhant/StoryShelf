import { describe, expect, it } from "vitest";
import { resolveConfig } from "./config.ts";

describe("resolveConfig", () => {
  it("reads env and trims trailing slashes", () => {
    expect(
      resolveConfig({ SHELF_URL: "https://s.example/", SHELF_TOKEN: "t", SHELF_SLUG: "web" }),
    ).toEqual({ url: "https://s.example", token: "t", slug: "web" });
  });

  it("lets overrides win", () => {
    expect(resolveConfig({ SHELF_URL: "http://a", SHELF_TOKEN: "x" }, { token: "y" })).toEqual({
      url: "http://a",
      token: "y",
    });
  });

  it("ignores a STORYSHELF_ name", () => {
    expect(resolveConfig({ SHELF_URL: "http://a", STORYSHELF_TOKEN: "t" })).toEqual({
      url: "http://a",
    });
  });

  it("throws without a url", () => {
    expect(() => resolveConfig({})).toThrow(/SHELF_URL.*--url.*storyshelf-mcp init/u);
  });
});
