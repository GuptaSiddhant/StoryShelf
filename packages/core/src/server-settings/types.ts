/**
 * The shape of one server setting in the registry (ADR 0056): its key path in
 * `storyshelf.server.jsonc`, its zod schema, default, docs text, whether it is a secret, and the
 * environment names that set it today. The registry is data only: no module here reads the
 * environment or imports an adapter.
 */
import type { z } from "zod";

/** How an operator setting's environment text becomes its option value (`config-env.ts` parses it). */
export type OperatorSettingKind =
  | "days"
  | "days-or-off"
  | "bytes"
  | "count"
  | "seconds"
  | "boolean"
  | "viewports"
  | "model-id";

/** Which options bag an operator setting fills: `ShelfConfig` (the default) or the AI settings (#1548). */
export type OperatorSection = "config" | "ai";

/** The operator limits (#1529): the `ShelfConfig` (or AI) option a setting fills and how its text parses. */
export interface OperatorBinding {
  /** The option, as a path (`captureAssets.cacheMaxAgeSeconds`), in the `section`'s options. */
  readonly option: string;
  /** Default `config`: the `ShelfConfig`. `ai` fills the image's AI settings. */
  readonly section?: OperatorSection;
  readonly kind: OperatorSettingKind;
  /** The environment value the docs show (`500MB`); {@link ServerSetting.example} is the file's. */
  readonly envExample: string;
}

/** One server setting. */
export interface ServerSetting {
  /** The key path in the config file, dot-separated (`capture.concurrency`). */
  readonly key: string;
  /** The value's schema in the config file. */
  readonly schema: z.ZodType;
  /** The value used when the setting is absent; undefined when absent means "off" or "derived". */
  readonly default?: unknown;
  /** Docs text: what it does, in one or two sentences. */
  readonly description: string;
  /** A value valid for {@link schema}, shown in the docs and the JSON Schema. */
  readonly example: unknown;
  /**
   * A secret stays in the environment (ADR 0056, decision 2): it never appears in the config file or
   * its JSON Schema, and is shown only as set or unset.
   */
  readonly secret: boolean;
  /**
   * Today's environment names, kept until the image switches to the file (ADR 0056, task 3). Empty
   * for a setting only the file will carry.
   */
  readonly env: readonly string[];
  /** The secret may also be read from a file named by `<NAME>_FILE` today. */
  readonly envFile?: boolean;
  /** Set for the operator limits, which `resolveOperatorConfig` / `resolveAiSettings` read. */
  readonly operator?: OperatorBinding;
}

/** A pluggable part's fixed choice (ADR 0056, decision 5): never a module name from the file. */
export interface SettingKind {
  readonly kind: string;
  /** The package subpath imported lazily for this kind (`@storyshelf/storage/s3`). */
  readonly module: string;
  /** Optional peer packages the subpath needs installed. */
  readonly peers: readonly string[];
  readonly description: string;
}

/** Why a `SHELF_*` name the code reads is not a config-file setting. */
export type NonConfigReason =
  | "cli"
  | "break-glass"
  | "config-location"
  | "migration"
  | "internal"
  | "test-harness"
  | "bench"
  | "demo";

/** A `SHELF_*` name that stays outside the registry on purpose. */
export interface NonConfigName {
  readonly name: `SHELF_${string}`;
  readonly reason: NonConfigReason;
  readonly note: string;
}
