import type { InferRow } from "../db/define-table.ts";
import type { siteSettings } from "../db/tables/settings.ts";
/**
 * Row type of `site_settings`: a small key-value table for facts the app learns while running and
 * must share between instances (ADR 0007, decision 6: the public origin an admin's browser reported).
 */

/** One site-wide setting; `id` is the setting's key. */
export interface SiteSetting extends InferRow<typeof siteSettings> {}
