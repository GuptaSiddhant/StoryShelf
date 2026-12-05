/**
 * Field schemas of the project settings, shared by the settings forms, the API and the shelf
 * defaults (ADR 0055, decision 2): a default can never hold a value a project would refuse.
 */
import { z } from "zod";
import { BROWSER_NAMES, TARGET_NAME_PATTERN } from "../adapters/capture-target.ts";
import { storybookUrlTtlOverrideError } from "../utils/storybook-token.ts";

/** A capture target: an engine (`chromium`) or a remote one, `<engine>@<name>` (ADR 0007). */
export const captureTargetSchema = z
  .string()
  .regex(
    new RegExp(
      `^(?:${BROWSER_NAMES.join("|")})(?:@${TARGET_NAME_PATTERN.source.slice(1, -1)})?$`,
      "u",
    ),
    "Expected an engine (chromium, firefox, webkit, chrome) or <engine>@<name>",
  );

/** Capture targets, primary first. */
export const browsersSchema = z.array(captureTargetSchema).min(1).max(3);

/** Mode names to capture. */
export const modesAllowlistSchema = z.array(z.string().min(1)).max(50);

/** Approvals a build needs before it is accepted when `testing` is off. */
export const reviewApprovalsSchema = z.number().int().min(1).max(20);

/** Per-story play timeout in milliseconds. */
export const playTimeoutMsSchema = z.number().int().min(1000).max(30_000);

/** Seconds a signed Storybook URL stays valid (ADR 0007, decision 5). */
export const storybookUrlTtlSchema = z
  .number()
  .int()
  .superRefine((seconds, ctx) => {
    const message = storybookUrlTtlOverrideError(seconds);
    if (message !== undefined) {
      ctx.addIssue({ code: "custom", message });
    }
  });

/** Viewports a project captures: unique names, whole positive sizes. */
export const viewportsSchema = z
  .array(
    z.object({
      name: z.string().min(1),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    }),
  )
  .min(1)
  .max(20)
  .refine((viewports) => new Set(viewports.map((v) => v.name)).size === viewports.length, {
    message: "Viewport names must be unique",
  });
