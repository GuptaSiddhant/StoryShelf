import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { ProfileModel } from "./admin-ai.tsx";

async function html(node: unknown): Promise<string> {
  const app = new Hono();
  app.get("/", (c) => c.html((node ?? "") as never));
  return await (await app.request("/")).text();
}

describe("ProfileModel", () => {
  it("shows model, thinking and images", async () => {
    const text = await html(
      ProfileModel({
        info: {
          name: "a",
          model: "anthropic.messages:m1",
          thinking: "budget 2000",
          images: "on",
          imageModel: "anthropic.messages:m2",
        },
      }),
    );
    expect(text).toContain("anthropic.messages:m1");
    expect(text).toContain("thinking: budget 2000");
    expect(text).toContain("images: anthropic.messages:m2");
  });

  it("says not configured for a removed profile and images off", async () => {
    expect(await html(ProfileModel({ info: null }))).toContain("not configured");
    const off = await html(ProfileModel({ info: { name: "a", model: "p:m", images: "off" } }));
    expect(off).toContain("images: off");
  });
});
