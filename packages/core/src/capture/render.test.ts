import { describe, expect, it, vi } from "vitest";
import { PER_CAPTURE_BUDGET_MS, signStorybookToken } from "../utils/storybook-token.ts";
import {
  RENDER_TIMEOUT_MS,
  renderBudgetMs,
  renderWithTimeout,
  type RenderRequest,
} from "./render.ts";

describe("renderBudgetMs", () => {
  it("keeps the default floor for small matrices", () => {
    expect(renderBudgetMs(10)).toBe(RENDER_TIMEOUT_MS);
  });

  it("scales with the capture count for large matrices", () => {
    // 1,000 captures on a one-page host must not be cancelled at 15 minutes.
    expect(renderBudgetMs(1000)).toBe(1000 * PER_CAPTURE_BUDGET_MS);
    expect(renderBudgetMs(1000)).toBeGreaterThan(RENDER_TIMEOUT_MS);
  });

  it("honours an explicit budget even when it is shorter", () => {
    expect(renderBudgetMs(1000, 50)).toBe(50);
  });
});

describe("renderWithTimeout", () => {
  it("scrubs a signed Storybook URL from a failure's error text", async () => {
    const token = signStorybookToken({
      secret: "k",
      projectId: "p1",
      buildId: "b1",
      purpose: "capture",
    });
    const runner = {
      render: async () =>
        await Promise.resolve({
          captures: [],
          failures: [
            {
              story: { id: "a" },
              viewportName: "desktop",
              error: `goto https://x.test/_s/${token}/iframe.html failed`,
            },
          ],
        }),
      cancel: async () => {},
    };
    const result = await renderWithTimeout(runner as never, {} as RenderRequest, 1000);
    expect(result.failures[0]?.error).toBe("goto https://x.test/_s/[redacted]/iframe.html failed");
  });

  it("cancels only this render when its budget runs out", async () => {
    const cancel = vi.fn(async () => {});
    const runner = { render: async () => await new Promise<never>(() => {}), cancel };
    const request = { buildId: "b1", runId: "r1" } as RenderRequest;
    await expect(renderWithTimeout(runner as never, request, 5)).rejects.toThrow(
      "Render timed out after 5ms",
    );
    expect(cancel).toHaveBeenCalledWith("b1", "r1");
  });

  it("does not cancel when the runner fails within its budget", async () => {
    const cancel = vi.fn(async () => {});
    const runner = { render: async () => await Promise.reject(new Error("boom")), cancel };
    await expect(renderWithTimeout(runner as never, {} as RenderRequest, 1000)).rejects.toThrow(
      "boom",
    );
    expect(cancel).not.toHaveBeenCalled();
  });
});
