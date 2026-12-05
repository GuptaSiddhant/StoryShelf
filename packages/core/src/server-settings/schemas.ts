/**
 * The small zod schemas the registry's settings share. They describe a value in the config file;
 * the environment's text forms (`500MB`, `off`) are parsed elsewhere (`config-env.ts`).
 */
import { z } from "zod";

/** A whole number of 1 or more. */
export const positiveInt = z.number().int().positive();

/** A whole number of 0 or more. */
export const nonNegativeInt = z.number().int().nonnegative();

/** A TCP port. */
export const port = z.number().int().min(1).max(65_535);

/** A non-empty string. */
export const text = z.string().min(1);

/** An `http:` or `https:` URL. */
export const httpUrl = z.url({ protocol: /^https?$/u });

/** Days, or `null` to keep rows forever. */
export const daysOrOff = positiveInt.nullable();

/** A viewport stories are captured in. */
export const viewport = z.strictObject({
  name: text,
  width: positiveInt,
  height: positiveInt,
});

/** Viewports with unique names: two of one name would share a capture's identity, and one would be lost. */
export const viewports = z
  .array(viewport)
  .min(1)
  .refine((list) => new Set(list.map(({ name }) => name)).size === list.length, {
    message: "viewport names must be unique",
  });

/** The browser engines a capture target runs. */
export const browserEngine = z.enum(["chromium", "firefox", "webkit", "chrome"]);

/** A model id, as the environment accepts it. */
export const modelId = z.string().regex(/^[\w.:/-]{1,100}$/u);

/** Comma-free lists in the file; the environment's comma-separated text maps to these. */
export const stringList = z.array(text);
