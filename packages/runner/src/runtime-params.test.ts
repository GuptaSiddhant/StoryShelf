import { deferred } from "@storyshelf/core/test-helpers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { extractAllParameters } from "./runtime-params.ts";

type Preview = { extract?: () => Promise<unknown>; ready?: () => Promise<unknown> };

/** A page whose `evaluate` runs the shipped function in this scope, against the stubbed Storybook global. */
function pageWith(preview?: Preview) {
  if (preview) Reflect.set(globalThis, "__STORYBOOK_PREVIEW__", preview);
  return {
    evaluate: async (fn: unknown, ...args: unknown[]) =>
      await (fn as (...a: unknown[]) => Promise<unknown>)(...args),
  };
}

const ENTRIES = { "a--b": { parameters: { storyshelf: { delay: 5 } } } };

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, "__STORYBOOK_PREVIEW__");
});

describe("extractAllParameters", () => {
  it("waits for the preview to finish starting instead of extracting too early (SB_PREVIEW_API_0005)", async () => {
    const readyStarted = deferred();
    const gate = deferred();
    let initialised = false;
    let extractCalled = false;
    const preview: Preview = {
      ready: async () => {
        readyStarted.resolve();
        await gate.promise;
        initialised = true;
      },
      extract: async () => {
        extractCalled = true;
        if (!initialised) throw new Error("SB_PREVIEW_API_0005: extract before initialization");
        return ENTRIES;
      },
    };
    const pending = extractAllParameters(pageWith(preview));
    await readyStarted.promise;
    expect(extractCalled).toBe(false);
    gate.resolve();
    expect((await pending)["a--b"]).toMatchObject({ delay: 5 });
  });

  it("gives up waiting after 15 s and extracts anyway, so the failure is the preview's own", async () => {
    // Hold the preview's 15 s timer instead of waiting for it, and fire it by hand.
    const timers: { callback: () => void; delay: unknown }[] = [];
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      callback: () => void,
      delay: unknown,
    ) => {
      timers.push({ callback, delay });
      return 0;
    }) as never);
    let extractCalled = false;
    const preview: Preview = {
      ready: async () => await new Promise(() => {}),
      extract: async () => {
        extractCalled = true;
        throw new Error("SB_PREVIEW_API_0005: extract before initialization");
      },
    };
    const pending = extractAllParameters(pageWith(preview));
    const outcome = expect(pending).rejects.toThrow("SB_PREVIEW_API_0005");
    expect(extractCalled).toBe(false);
    expect(timers.map((timer) => timer.delay)).toEqual([15_000]);
    timers[0]?.callback();
    await outcome;
    expect(extractCalled).toBe(true);
  });

  it("still extracts from a preview that has no ready()", async () => {
    const parameters = await extractAllParameters(pageWith({ extract: async () => ENTRIES }));
    expect(Object.keys(parameters)).toEqual(["a--b"]);
  });

  it("reads nothing from a page without a preview", async () => {
    expect(await extractAllParameters(pageWith())).toEqual({});
  });

  it("reads a story's viewport from the extracted globals (Storybook 9+) next to its parameters", async () => {
    const entries = {
      "a--story": {
        parameters: { viewport: { defaultViewport: "tablet" } },
        globals: { viewport: { value: "mobile1", isRotated: false } },
        storyGlobals: { viewport: { value: "mobile1", isRotated: false } },
      },
      "a--project": {
        parameters: {},
        globals: { viewport: { value: "desktop", isRotated: false } },
        storyGlobals: {},
      },
      "a--legacy": { parameters: { viewport: { defaultViewport: "tablet" } } },
    };
    const parameters = await extractAllParameters(pageWith({ extract: async () => entries }));
    expect(parameters["a--story"]?.viewport).toEqual({
      defaultViewport: "tablet",
      storyGlobalViewport: "mobile1",
      globalViewport: "mobile1",
    });
    expect(parameters["a--project"]?.viewport).toEqual({ globalViewport: "desktop" });
    expect(parameters["a--legacy"]?.viewport).toEqual({ defaultViewport: "tablet" });
  });
});
