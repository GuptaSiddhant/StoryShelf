import {
  effectiveSettings,
  type ConfigEnv,
  type LoadedServerConfig,
} from "@storyshelf/core/config";
import type { ServerConfigView } from "./pages/admin-server-config.tsx";

/**
 * The Configuration card's data (#1530), built once at boot from the file and the same `env` the
 * instance's settings were read from, so the card matches what the server applied.
 */
export function serverConfigView(loaded: LoadedServerConfig, env: ConfigEnv): ServerConfigView {
  return { location: loaded.location ?? null, settings: effectiveSettings(loaded.file, env) };
}
