import { createAi } from "@storyshelf/ai";
import type * as AiModule from "@storyshelf/ai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  aiFromEnv,
  DEFAULT_AI_MODEL,
  DEFAULT_CALLS_PER_PROJECT_PER_HOUR,
  DEFAULT_DAILY_TOKENS,
  HEALTH_MAX_TOKENS,
  TRIAGE_MAX_TOKENS,
} from "./ai.ts";

// The real engine runs; the spy only records what it was given (the caps are not on the `Ai` surface).
vi.mock("@storyshelf/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof AiModule>();
  return { ...actual, createAi: vi.fn(actual.createAi) };
});

const KEY = "sk-ant-api03-THIS-IS-A-SECRET-KEY";
/** How the engine names an Anthropic model (the id it stores with an insight). */
const idOf = (model: string): string => `anthropic.messages:${model}`;
const withKey = { ANTHROPIC_API_KEY: KEY } as const;

beforeEach(() => {
  vi.mocked(createAi).mockClear();
});

describe("aiFromEnv", () => {
  it.each([{}, { ANTHROPIC_API_KEY: "" }, { ANTHROPIC_API_KEY: undefined }])(
    "gives no AI without the key, whatever SHELF_AI_* says (%o)",
    async (env) => {
      const result = await aiFromEnv({ ...env, SHELF_AI_MODEL: "claude-sonnet-5-5" });
      expect(result.ai).toBeUndefined();
      expect(result.log).toEqual({ aiModel: null, aiSettings: ["SHELF_AI_MODEL"] });
      expect(createAi).not.toHaveBeenCalled();
    },
  );

  it("still refuses a bad SHELF_AI_* value while AI is off", async () => {
    await expect(aiFromEnv({ SHELF_AI_DAILY_TOKENS: "many" })).rejects.toThrow(
      "SHELF_AI_DAILY_TOKENS",
    );
  });

  it("gives one `default` profile with images off and the defaults", async () => {
    const { ai, log } = await aiFromEnv(withKey);

    expect(ai?.profileNames()).toEqual(["default"]);
    expect(ai?.defaultProfile()).toBe("default");
    expect(ai?.modelId("default", "triage")).toBe(idOf(DEFAULT_AI_MODEL));
    expect(ai?.modelId("default", "health")).toBe(idOf(DEFAULT_AI_MODEL));
    // Vision off: no screenshot can be sent, whatever the call asks for.
    expect(ai?.hasVision("default", "triage")).toBe(false);
    expect(ai?.budget()).toMatchObject({ dailyTokens: 100_000, perProjectCallsPerHour: 5 });
    expect([DEFAULT_DAILY_TOKENS, DEFAULT_CALLS_PER_PROJECT_PER_HOUR]).toEqual([100_000, 5]);
    expect(log).toEqual({ aiModel: idOf("claude-haiku-5-5"), aiSettings: [] });
  });

  it("reads SHELF_AI_MODEL, SHELF_AI_DAILY_TOKENS and SHELF_AI_CALLS_PER_PROJECT_PER_HOUR", async () => {
    const { ai, log } = await aiFromEnv({
      ...withKey,
      SHELF_AI_MODEL: "claude-sonnet-5-5",
      SHELF_AI_DAILY_TOKENS: "250000",
      SHELF_AI_CALLS_PER_PROJECT_PER_HOUR: "12",
    });

    expect(ai?.modelId("default", "triage")).toBe(idOf("claude-sonnet-5-5"));
    expect(ai?.modelId("default", "health")).toBe(idOf("claude-sonnet-5-5"));
    expect(ai?.budget()).toMatchObject({ dailyTokens: 250_000, perProjectCallsPerHour: 12 });
    expect(log.aiSettings).toEqual([
      "SHELF_AI_MODEL",
      "SHELF_AI_DAILY_TOKENS",
      "SHELF_AI_CALLS_PER_PROJECT_PER_HOUR",
    ]);
  });

  it("lets code options win over the variables", async () => {
    const { ai } = await aiFromEnv(
      { ...withKey, SHELF_AI_MODEL: "from-env", SHELF_AI_DAILY_TOKENS: "5" },
      { model: "claude-sonnet-5-5" },
    );

    expect(ai?.modelId("default", "triage")).toBe(idOf("claude-sonnet-5-5"));
    expect(ai?.budget().dailyTokens).toBe(5);
  });

  it("hands the engine the text-only profile and the small output caps", async () => {
    await aiFromEnv(withKey);

    const [options] = vi.mocked(createAi).mock.calls[0] ?? [];
    const profile = options?.profiles["default"];
    expect(Object.keys(options?.profiles ?? {})).toEqual(["default"]);
    expect(profile?.models?.vision).toBeNull();
    expect(profile?.models?.triage).toMatchObject({ maxTokens: TRIAGE_MAX_TOKENS });
    expect(profile?.models?.health).toMatchObject({ maxTokens: HEALTH_MAX_TOKENS });
    expect([TRIAGE_MAX_TOKENS, HEALTH_MAX_TOKENS]).toEqual([1000, 2000]);
    // Thinking is off, so it cannot spend the small output cap before the JSON answer.
    const off = { anthropic: { thinking: { type: "disabled" } } };
    expect(profile?.models?.triage).toMatchObject({ providerOptions: off });
    expect(profile?.models?.health).toMatchObject({ providerOptions: off });
  });

  it("passes the boot check without a billed call", async () => {
    const { ai } = await aiFromEnv(withKey);

    await expect(ai?.setup()).resolves.toBeUndefined();
    await expect(ai?.health()).resolves.toEqual({ ok: true });
  });
});

describe("what reaches a log", () => {
  it("names the model and never the key", async () => {
    const { ai, log } = await aiFromEnv(withKey);

    const observable = JSON.stringify([
      log,
      ai?.profileNames(),
      ai?.budget(),
      ai?.limits(),
      await ai?.health(),
      vi.mocked(createAi).mock.calls,
    ]);
    expect(observable).not.toContain(KEY);
    expect(observable).not.toContain("sk-ant");
  });

  it("refuses a bad value without echoing it or the key", async () => {
    const error = await aiFromEnv({ ...withKey, SHELF_AI_MODEL: "bad model;" }).catch(
      (caught: unknown) => caught as Error,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("SHELF_AI_MODEL");
    expect((error as Error).message).not.toContain("bad model");
    expect((error as Error).message).not.toContain(KEY);
  });
});
