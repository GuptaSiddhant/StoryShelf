/** Read-only description of the configured profiles for the System page (never keys or endpoints). */
import type { AiProfileInfo } from "@storyshelf/core/ai";
import { effectiveSlot, modelId } from "./client.ts";
import type { AiState } from "./state.ts";
import type { ProfileConfig, SlotProviderOptions } from "./types.ts";

/** Only these scalar settings are ever read from provider options; nothing else is copied out. */
const EFFORT_KEYS = ["reasoningEffort", "reasoning_effort", "effort"] as const;
const BUDGET_KEYS = ["budgetTokens", "budget_tokens", "thinkingBudget"] as const;

function scalar(source: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" || typeof value === "number") {
      return String(value);
    }
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function namespaceThinking(options: Record<string, unknown>): string | undefined {
  const nested = asRecord(options["thinking"]) ?? asRecord(options["thinkingConfig"]) ?? undefined;
  const effort = scalar(options, EFFORT_KEYS);
  const budget = scalar(nested ?? options, BUDGET_KEYS);
  const kind = nested === undefined ? undefined : scalar(nested, ["type"]);
  const parts = [kind, effort, budget === undefined ? undefined : `budget ${budget}`].filter(
    (part): part is string => part !== undefined,
  );
  return parts.length === 0 ? undefined : parts.join(", ");
}

/** A short thinking/reasoning summary from a slot's provider options, or undefined when none is set. */
export function thinkingOf(providerOptions: SlotProviderOptions | undefined): string | undefined {
  for (const options of Object.values(providerOptions ?? {})) {
    const found = namespaceThinking(asRecord(options) ?? {});
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

function describeProfile(name: string, profile: ProfileConfig): AiProfileInfo {
  const base = effectiveSlot(profile, "triage");
  const withImages = effectiveSlot(profile, "triage", true);
  const thinking = thinkingOf(base.providerOptions);
  const baseId = modelId(base.model);
  const imageId = modelId(withImages.model);
  return {
    name,
    model: baseId,
    ...(thinking === undefined ? {} : { thinking }),
    images: withImages.vision ? "on" : "off",
    ...(withImages.vision && imageId !== baseId ? { imageModel: imageId } : {}),
  };
}

/** Every configured profile, in configuration order. */
export function describeProfiles(state: AiState): AiProfileInfo[] {
  return Object.entries(state.profiles).map(([name, profile]) => describeProfile(name, profile));
}
