import { describe, expect, it } from "vitest";
import { readSetting } from "./settings.ts";

const TOKEN_VALUE = "t".repeat(40);

describe("CLI settings", () => {
  it("reads the SHELF_ name, ignores a STORYSHELF_ one and treats empty as unset", () => {
    expect(readSetting({ SHELF_TOKEN: TOKEN_VALUE }, "SHELF_TOKEN")).toBe(TOKEN_VALUE);
    expect(readSetting({ STORYSHELF_TOKEN: TOKEN_VALUE }, "SHELF_TOKEN")).toBeUndefined();
    expect(readSetting({ SHELF_TOKEN: "" }, "SHELF_TOKEN")).toBeUndefined();
  });
});
