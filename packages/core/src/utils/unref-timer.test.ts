import { describe, expect, it, vi } from "vitest";
import { unrefTimer } from "./unref-timer.ts";

describe("unrefTimer", () => {
  it("unrefs a Node timer", () => {
    const handle = setTimeout(() => {}, 60_000);
    unrefTimer(handle);
    expect(handle.hasRef()).toBe(false);
    clearTimeout(handle);
  });

  it("calls unref with the handle as this", () => {
    const handle = {
      unref: vi.fn(function (this: unknown) {
        return this;
      }),
    };
    unrefTimer(handle);
    expect(handle.unref).toHaveReturnedWith(handle);
  });

  it("ignores a numeric timer id and a handle without unref", () => {
    expect(() => {
      unrefTimer(42);
      unrefTimer({});
      unrefTimer(null);
    }).not.toThrow();
  });
});
