/**
 * AI insights on the product image (ADR 0016, #1548): Anthropic, text only, one `default` profile
 * with images and thinking off, built from the config file's `ai.*` settings (ADR 0056) and off unless
 * `ANTHROPIC_API_KEY` is set.
 *
 * The key is never read here beyond "is it set": the Anthropic provider takes it from the environment
 * itself when it makes a call, so it is not in the config this file builds, the boot log, an error or
 * the API output. It must be a Console API key (`sk-ant-api…`); a Claude subscription or Claude Code
 * OAuth token is not supported.
 */
import type { Ai } from "@storyshelf/core/ai";
import type { AiSettings } from "@storyshelf/core/config";

/** Anthropic's cheapest current model, used when `ai.model` is unset. */
export const DEFAULT_AI_MODEL = "claude-haiku-5-5";
/** Tokens a day when `ai.dailyTokens` is unset. */
export const DEFAULT_DAILY_TOKENS = 100_000;
/** AI calls one project may make in an hour when `ai.callsPerProjectPerHour` is unset. */
export const DEFAULT_CALLS_PER_PROJECT_PER_HOUR = 5;
/** Output caps per task: small, since insights are short JSON answers. */
export const TRIAGE_MAX_TOKENS = 1000;
export const HEALTH_MAX_TOKENS = 2000;

/**
 * Thinking tokens count against the output cap, so with thinking on a small cap can run out before
 * the JSON answer starts. The provider drops this (with a warning) on a model that cannot turn
 * thinking off.
 */
const NO_THINKING = { anthropic: { thinking: { type: "disabled" } } } as const;

type Env = Readonly<Record<string, string | undefined>>;

/** What the image does with AI: the surface (absent while off) and what the boot log says about it. */
export interface AiChoice {
  ai: Ai | undefined;
  /** The model in use (null while AI is off) and the keys the config file set; never the key. */
  log: { aiModel: string | null; aiSettings: string[] };
}

async function buildAi(settings: AiSettings): Promise<Ai> {
  // Loaded only with a key set: the SDK publishes TypeScript under its `source` condition, which a
  // run from source (`scripts/smoke.sh`, `nub`) cannot strip under node_modules. The bundle is unaffected.
  const [{ anthropic }, { createAi }] = await Promise.all([
    import("@ai-sdk/anthropic"),
    import("@storyshelf/ai"),
  ]);
  const model = anthropic(settings.model ?? DEFAULT_AI_MODEL);
  return createAi({
    profiles: {
      default: {
        defaultModel: model,
        models: {
          vision: null,
          triage: { model, maxTokens: TRIAGE_MAX_TOKENS, providerOptions: NO_THINKING },
          health: { model, maxTokens: HEALTH_MAX_TOKENS, providerOptions: NO_THINKING },
        },
      },
    },
    budget: {
      dailyTokens: settings.dailyTokens ?? DEFAULT_DAILY_TOKENS,
      perProjectCallsPerHour: settings.callsPerProjectPerHour ?? DEFAULT_CALLS_PER_PROJECT_PER_HOUR,
    },
  });
}

/**
 * The AI surface, or `undefined` while `ANTHROPIC_API_KEY` is unset or empty (then the app has no AI:
 * `501 ai-disabled` and no UI). `settings` are the file's `ai.*` keys, already validated by the loader.
 * Nothing is enabled for a project by itself: a site admin picks the profile under Project settings → AI.
 */
export async function aiFrom(env: Env, settings: AiSettings = {}): Promise<AiChoice> {
  const aiSettings = Object.keys(settings).map((key) => `ai.${key}`);
  const key = env["ANTHROPIC_API_KEY"];
  if (key === undefined || key === "") {
    return { ai: undefined, log: { aiModel: null, aiSettings } };
  }
  const ai = await buildAi(settings);
  return { ai, log: { aiModel: ai.modelId(ai.defaultProfile(), "triage"), aiSettings } };
}
