import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { DeliveryLog, hostOfTarget, type DeliveryView } from "./delivery-log.tsx";

const row = (over: Partial<DeliveryView> = {}): DeliveryView => ({
  id: "d1",
  at: "2026-12-01T12:00:00.000Z",
  event: "build:approved",
  outcome: "delivered",
  httpStatus: 200,
  error: null,
  ...over,
});

async function html(node: unknown): Promise<string> {
  const app = new Hono();
  app.get("/", (c) => c.html(node as never));
  return await (await app.request("/")).text();
}

describe("hostOfTarget", () => {
  it("keeps the host and drops the path, query and credentials", () => {
    expect(
      hostOfTarget("https://user:pw@hooks.example.com:8443/services/T0/SECRET?token=abc"),
    ).toBe("hooks.example.com:8443");
    expect(hostOfTarget("acme/widgets")).toBeNull();
  });
});

describe("DeliveryLog", () => {
  it("says nothing was sent yet when there are no rows", async () => {
    const out = await html(<DeliveryLog label="w" host="hooks.example.com" rows={[]} />);
    expect(out).toContain("none yet");
    expect(out).toContain("Sent to hooks.example.com");
    expect(out).not.toContain("<table");
  });

  it("lists each attempt with its outcome, status and error", async () => {
    const out = await html(
      <DeliveryLog
        label="w"
        host="hooks.example.com"
        rows={[
          row(),
          row({ id: "d2", outcome: "failed", httpStatus: 502, error: "HTTP 502: bad gateway" }),
          row({ id: "d3", outcome: "failed", httpStatus: null, error: "timed out" }),
        ]}
      />,
    );
    expect(out).toContain("Delivered");
    expect(out).toContain("Failed");
    expect(out).toContain(">502<");
    expect(out).toContain("HTTP 502: bad gateway");
    expect(out).toContain("timed out");
  });
});
