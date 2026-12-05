import { describe, expect, it } from "vitest";
import { describeProfiles, thinkingOf } from "./describe.ts";
import type { AiState } from "./state.ts";

function model(provider: string, modelId: string): never {
  return { specificationVersion: "v3", provider, modelId } as never;
}

function stateOf(profiles: AiState["profiles"]): AiState {
  return {
    profiles,
    defaultProfile: "a",
    budget: { visionWeight: 5, perProjectCallsPerHour: 50 },
    limits: {},
  };
}

describe("thinkingOf", () => {
  it("reads a thinking budget and effort, and nothing else", () => {
    expect(
      thinkingOf({
        anthropic: { thinking: { type: "enabled", budgetTokens: 2000 }, apiKey: "sk-secret" },
      }),
    ).toBe("enabled, budget 2000");
    expect(thinkingOf({ openai: { reasoningEffort: "low", headers: "x" } })).toBe("low");
    expect(thinkingOf({ openai: { apiKey: "sk-secret" } })).toBeUndefined();
    expect(thinkingOf({})).toBeUndefined();
  });
});

describe("describeProfiles", () => {
  it("lists provider, model, thinking and image settings without secrets", () => {
    const profiles = describeProfiles(
      stateOf({
        a: {
          defaultModel: {
            model: model("anthropic.messages", "m1"),
            vision: true,
            providerOptions: {
              anthropic: { thinking: { type: "enabled", budgetTokens: 1000 }, apiKey: "sk-secret" },
            },
          },
        },
        b: {
          defaultModel: model("openai.chat", "m2"),
          models: { vision: model("openai.chat", "m3") },
        },
        c: { defaultModel: model("ollama", "m4"), models: { vision: null } },
      }),
    );
    expect(profiles).toEqual([
      { name: "a", model: "anthropic.messages:m1", thinking: "enabled, budget 1000", images: "on" },
      { name: "b", model: "openai.chat:m2", images: "on", imageModel: "openai.chat:m3" },
      { name: "c", model: "ollama:m4", images: "off" },
    ]);
    expect(JSON.stringify(profiles)).not.toContain("sk-secret");
  });
});
