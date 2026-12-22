import { TargetLaunchError } from "@storyshelf/core/adapter/capture-runner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHROMIUM_ARGS, FIREFOX_PREFS, launchLocal } from "./launch.ts";

const launched = vi.hoisted(() => ({
  chromium: vi.fn(async (_options: unknown) => ({ kind: "chromium" })),
  firefox: vi.fn(async (_options: unknown) => ({ kind: "firefox" })),
  webkit: vi.fn(async (_options: unknown) => ({ kind: "webkit" })),
}));

vi.mock("playwright-core", () => ({
  chromium: { launch: launched.chromium },
  firefox: { launch: launched.firefox },
  webkit: { launch: launched.webkit },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("launchLocal", () => {
  it("launches Chromium with full-tile raster, so no earlier frame's pixels survive (#1605)", async () => {
    await launchLocal({ target: "chromium", channel: undefined });

    const options = launched.chromium.mock.calls[0]?.[0] as { args: string[] };
    expect(options.args).toContain("--disable-partial-raster");
    expect(options.args).toEqual([...CHROMIUM_ARGS]);
  });

  it("keeps the low-memory flags and never a pixel-shifting one", () => {
    expect(CHROMIUM_ARGS).toEqual(
      expect.arrayContaining(["--disable-dev-shm-usage", "--disable-background-networking"]),
    );
    expect(CHROMIUM_ARGS).not.toContain("--disable-gpu");
    expect(CHROMIUM_ARGS).not.toContain("--single-process");
  });

  it("passes a channel through and leaves the host its signals", async () => {
    await launchLocal({ target: "chromium", channel: "chrome-beta" });

    expect(launched.chromium).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: "chrome-beta",
        handleSIGINT: false,
        handleSIGTERM: false,
      }),
    );
  });

  it("gives Firefox and WebKit no Chromium flags", async () => {
    await launchLocal({ target: "firefox", channel: undefined });
    await launchLocal({ target: "webkit", channel: undefined });

    expect(launched.firefox.mock.calls[0]?.[0]).not.toHaveProperty("args");
    expect(launched.webkit.mock.calls[0]?.[0]).not.toHaveProperty("args");
  });

  it("keeps Chromium's WebRTC on the context's proxy, with no UDP around it", async () => {
    await launchLocal({ target: "chromium", channel: undefined });

    const options = launched.chromium.mock.calls[0]?.[0] as { args: string[] };
    expect(options.args).toContain("--force-webrtc-ip-handling-policy=disable_non_proxied_udp");
  });

  it("launches Firefox so loopback requests and WebRTC use the context's proxy", async () => {
    await launchLocal({ target: "firefox", channel: undefined });

    expect(launched.firefox).toHaveBeenCalledWith(
      expect.objectContaining({
        handleSIGTERM: false,
        firefoxUserPrefs: {
          "network.proxy.allow_hijacking_localhost": true,
          "network.proxy.no_proxies_on": "",
          "media.peerconnection.ice.proxy_only": true,
        },
      }),
    );
    expect(FIREFOX_PREFS["network.proxy.allow_hijacking_localhost"]).toBe(true);
  });

  it("reports a browser that would not start as a launch error, first line only", async () => {
    launched.chromium.mockRejectedValueOnce(new Error("Executable doesn't exist\nInstall hints"));

    const failure = launchLocal({ target: "chromium", channel: undefined });

    await expect(failure).rejects.toBeInstanceOf(TargetLaunchError);
    await expect(failure).rejects.toThrow("Executable doesn't exist");
  });
});
