import { describe, expect, it } from "vitest";
import { tokenIsStale } from "./settings-tokens.tsx";

const NOW = new Date("2026-06-01T00:00:00.000Z");

describe("tokenIsStale", () => {
  it("flags a token last used over 90 days ago", () => {
    expect(
      tokenIsStale(
        { createdAt: "2025-01-01T00:00:00.000Z", lastUsedAt: "2026-01-01T00:00:00.000Z" },
        NOW,
      ),
    ).toBe(true);
  });

  it("does not flag a recently used token, however old", () => {
    expect(
      tokenIsStale(
        { createdAt: "2024-01-01T00:00:00.000Z", lastUsedAt: "2026-05-30T00:00:00.000Z" },
        NOW,
      ),
    ).toBe(false);
  });

  it("judges a never-used token by its age", () => {
    expect(tokenIsStale({ createdAt: "2026-05-01T00:00:00.000Z", lastUsedAt: null }, NOW)).toBe(
      false,
    );
    expect(tokenIsStale({ createdAt: "2026-01-01T00:00:00.000Z", lastUsedAt: null }, NOW)).toBe(
      true,
    );
  });
});
