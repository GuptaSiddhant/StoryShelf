import { describe, expect, it } from "vitest";
import { daysOrOff, httpUrl, modelId, port, positiveInt, viewport } from "./schemas.ts";

describe("shared setting schemas", () => {
  it("accepts and refuses as the environment's parsers do", () => {
    expect(positiveInt.safeParse(1).success).toBe(true);
    expect(positiveInt.safeParse(0).success).toBe(false);
    expect(daysOrOff.safeParse(null).success).toBe(true);
    expect(port.safeParse(65_536).success).toBe(false);
    expect(httpUrl.safeParse("ftp://example.com").success).toBe(false);
    expect(modelId.safeParse("two words").success).toBe(false);
    expect(viewport.safeParse({ name: "a", width: 1, height: 1, extra: 1 }).success).toBe(false);
  });
});
