import { describe, expect, it } from "vitest";
import { isServerConfigError, ServerConfigError } from "./file-errors.ts";

describe("ServerConfigError", () => {
  it("lists one problem per line under the file's origin", () => {
    const error = new ServerConfigError("/app/config/storyshelf.server.jsonc", [
      "a: unknown key",
      "b: unknown key",
    ]);
    expect(error.message).toBe(
      "The server config file (/app/config/storyshelf.server.jsonc) refuses boot:\n  - a: unknown key\n  - b: unknown key",
    );
    expect(isServerConfigError(error)).toBe(true);
    expect(isServerConfigError(new Error("x"))).toBe(false);
  });
});
