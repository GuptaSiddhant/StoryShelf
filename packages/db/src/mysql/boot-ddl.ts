/**
 * The MySQL DDL every boot runs before the additive migrations: the tables generated from core's
 * neutral definitions, then the hand-written auth engine tables. Tables are
 * `IF NOT EXISTS`; MySQL has no such form for an index, so `runDdl` ignores an index that exists.
 */
import { AUTH_DDL } from "./auth-ddl.ts";
import { GENERATED_DDL } from "./generated-ddl.ts";

/** Every StoryShelf table, and every index an older database can take before its columns are added. */
export const DDL = `${GENERATED_DDL}${AUTH_DDL}`;
