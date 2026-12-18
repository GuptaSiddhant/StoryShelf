import type { OutboundResolver } from "@storyshelf/core/utils";
import { describe, expect, it } from "vitest";
import { tunnelTarget } from "./egress-tunnel.ts";

const OWN = "http://127.0.0.1:41234";
const resolve: OutboundResolver = async (host) => {
  await Promise.resolve();
  return [{ address: host === "private.example.com" ? "10.0.0.1" : "93.184.216.34", family: 4 }];
};

describe("tunnelTarget", () => {
  it("pins a public host to the address it checked, defaulting to port 443", async () => {
    expect(await tunnelTarget("cdn.example.com:443", { own: OWN, resolve })).toEqual({
      host: "93.184.216.34",
      port: 443,
    });
    expect(await tunnelTarget("cdn.example.com", { own: OWN, resolve })).toEqual({
      host: "93.184.216.34",
      port: 443,
    });
  });

  it("lets the build's own authority through as named", async () => {
    expect(await tunnelTarget("127.0.0.1:41234", { own: OWN, resolve })).toEqual({
      host: "127.0.0.1",
      port: 41234,
    });
  });

  it("refuses a private, loopback or malformed authority", async () => {
    expect(await tunnelTarget("private.example.com:443", { own: OWN, resolve })).toBeNull();
    expect(await tunnelTarget("127.0.0.1:41235", { own: OWN, resolve })).toBeNull();
    expect(await tunnelTarget("bad host:443", { own: OWN, resolve })).toBeNull();
  });
});
