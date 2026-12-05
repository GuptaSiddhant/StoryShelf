import { AiUsageModel } from "@storyshelf/core/models";
import { makeDatabase } from "@storyshelf/core/test-helpers";
import { describe, expect, it } from "vitest";
import type { InsightDeps } from "./deps.ts";
import { fakeAi } from "./test-support.ts";
import { buildUsageReport } from "./usage-report.ts";

const usage = { projectId: "p1", task: "triage", model: "m", insightId: null } as const;

describe("buildUsageReport profiles", () => {
  it("adds each profile's configured model and marks a removed profile as not configured", async () => {
    const { db } = makeDatabase();
    const model = new AiUsageModel(db);
    await Promise.all(
      ["insight", "retired"].map(
        async (profile) =>
          await model.record({
            ...usage,
            profile,
            inputTokens: 10,
            outputTokens: 5,
            estimated: false,
            images: 0,
            status: "ok",
          } as never),
      ),
    );
    const ai = fakeAi();
    ai.describeProfiles = () => [
      { name: "insight", model: "anthropic.messages:m1", images: "off" },
      { name: "idle", model: "openai.chat:m2", images: "off" },
    ];
    const deps: InsightDeps = { ai, db } as never;
    const report = await buildUsageReport(deps);
    const byName = Object.fromEntries(report.profiles.map((p) => [p.profile, p]));
    expect(byName["insight"]?.configured?.model).toBe("anthropic.messages:m1");
    expect(byName["retired"]?.configured).toBeNull();
    expect(byName["idle"]).toMatchObject({ tokens: 0, calls: 0 });
    expect(byName["idle"]?.configured?.name).toBe("idle");
  });
});
