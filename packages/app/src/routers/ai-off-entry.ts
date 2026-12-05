/** The System adapters row for AI when no `ai` option is wired: it says so and still shows the version. */
import { createRequire } from "node:module";
import type { AdapterReportFull } from "./health-report.ts";

/** Version of the installed `@storyshelf/ai`, or "" when it is not installed (never throws). */
export function installedAiVersion(
  resolve: NodeJS.Require = createRequire(import.meta.url),
): string {
  try {
    const pkg = resolve("@storyshelf/ai/package.json") as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "";
  } catch {
    return "";
  }
}

/** The "AI is off" adapters entry. */
export function aiOffEntry(version = installedAiVersion()): AdapterReportFull {
  return {
    category: "ai",
    kind: "ai",
    name: "AI",
    version,
    hasLifecycle: false,
    state: "ok",
    detail: "Off: no AI configured",
  };
}
