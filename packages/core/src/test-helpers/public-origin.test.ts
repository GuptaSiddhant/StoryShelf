import { describe, expect, it } from "vitest";
import { publicOriginOf, TEST_ORIGIN } from "./public-origin.ts";

describe("publicOriginOf", () => {
  it("answers the origin it was given, or none", async () => {
    expect(await publicOriginOf(TEST_ORIGIN)()).toBe(TEST_ORIGIN);
    expect(await publicOriginOf()()).toBeUndefined();
  });
});
