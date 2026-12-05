/**
 * Capture: whether it runs, the runner's tunables, the image engine, and the remote browsers
 * (ADR 0050). `remoteBrowsers` is a list; today's `SHELF_REMOTE_BROWSER_*` variables describe one
 * entry of kind `remote`.
 */
import { z } from "zod";
import { browserEngine, nonNegativeInt, positiveInt, text } from "./schemas.ts";
import type { ServerSetting } from "./types.ts";

export const CAPTURE_ROWS = [
  {
    key: "capture.enabled",
    schema: z.boolean(),
    default: true,
    description:
      "`false` runs hosting only, with no browser (`SHELF_CAPTURE=off`; the `-hosting` image sets it).",
    example: false,
    secret: false,
    env: ["SHELF_CAPTURE"],
  },
  {
    key: "capture.concurrency",
    schema: positiveInt,
    description: "Stories captured at once per browser. Unset, the runner sizes it from the host.",
    example: 2,
    secret: false,
    env: ["SHELF_CAPTURE_CONCURRENCY"],
  },
  {
    key: "capture.navigationTimeoutMs",
    schema: positiveInt,
    description: "Milliseconds a story's page may take to load. Unset, sized from the host.",
    example: 30_000,
    secret: false,
    env: ["SHELF_NAVIGATION_TIMEOUT_MS"],
  },
  {
    key: "capture.recycleBrowserEvery",
    schema: nonNegativeInt,
    description: "Restart the browser after this many stories; unset or 0 never does.",
    example: 500,
    secret: false,
    env: ["SHELF_BROWSER_RECYCLE_EVERY"],
  },
  {
    key: "capture.reusePages",
    schema: z.boolean(),
    default: true,
    description: "Reuse a page between stories (default `true`).",
    example: false,
    secret: false,
    env: ["SHELF_REUSE_PAGES"],
  },
  {
    key: "imageEngine.kind",
    schema: z.enum(["pngjs", "sharp"]),
    default: "pngjs",
    description: "The PNG codec: `pngjs` (pure JavaScript, the default) or `sharp`.",
    example: "sharp",
    secret: false,
    env: ["SHELF_IMAGE_ENGINE"],
  },
  {
    key: "imageEngine.diffWorkers",
    schema: nonNegativeInt,
    description:
      "Worker threads for image diffs; `0` diffs on the main thread. Unset, one fewer than the CPUs.",
    example: 3,
    secret: false,
    env: ["SHELF_DIFF_WORKERS"],
  },
] as const satisfies readonly ServerSetting[];

export const REMOTE_BROWSER_ROWS = [
  {
    key: "remoteBrowsers[].kind",
    schema: z.enum(["remote", "azure-playwright"]),
    description:
      "Which remote browser: `remote` (Playwright or CDP at an endpoint) or `azure-playwright` (an Azure Playwright Workspace). Today the `SHELF_REMOTE_BROWSER_*` variables make one `remote` entry.",
    example: "remote",
    secret: false,
    env: [],
  },
  {
    key: "remoteBrowsers[].endpoint",
    schema: z.string().regex(/^(?:wss?|https?):\/\//u),
    description:
      "The remote browser's endpoint (`ws(s)://`, or `http(s)://` with CDP). A secret: its query or user info can carry a credential.",
    example: "wss://browsers.example.com/playwright",
    secret: true,
    env: ["SHELF_REMOTE_BROWSER_ENDPOINT"],
  },
  {
    key: "remoteBrowsers[].token",
    schema: text,
    description: "Bearer token sent to the remote browser endpoint.",
    example: "<token>",
    secret: true,
    env: ["SHELF_REMOTE_BROWSER_TOKEN"],
  },
  {
    key: "remoteBrowsers[].protocol",
    schema: z.enum(["playwright", "cdp"]),
    description: "How the endpoint is driven; declared, never inferred.",
    example: "playwright",
    secret: false,
    env: ["SHELF_REMOTE_BROWSER_PROTOCOL"],
  },
  {
    key: "remoteBrowsers[].reach",
    schema: z.enum(["loopback", "url"]),
    description:
      "How the browser reaches the Storybook: through the connection (`loopback`, Playwright only) or a signed URL on the public origin (`url`).",
    example: "loopback",
    secret: false,
    env: ["SHELF_REMOTE_BROWSER_REACH"],
  },
  {
    key: "remoteBrowsers[].name",
    schema: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/u),
    default: "remote",
    description: "The target's name half (`chromium@<name>`); never `azure`.",
    example: "grid",
    secret: false,
    env: ["SHELF_REMOTE_BROWSER_NAME"],
  },
  {
    key: "remoteBrowsers[].engines",
    schema: z.array(browserEngine).min(1),
    default: ["chromium"],
    description: "The engines the remote browser runs (comma-separated in the environment).",
    example: ["chromium", "firefox"],
    secret: false,
    env: ["SHELF_REMOTE_BROWSER_ENGINES"],
  },
  {
    key: "remoteBrowsers[].sessions",
    schema: positiveInt,
    default: 1,
    description: "Browser sessions the endpoint may run at once.",
    example: 4,
    secret: false,
    env: ["SHELF_REMOTE_BROWSER_SESSIONS"],
  },
  {
    key: "remoteBrowsers[].maxConnections",
    schema: positiveInt,
    description: "Most connections this process opens to the endpoint at once.",
    example: 2,
    secret: false,
    env: ["SHELF_REMOTE_BROWSER_MAX_CONNECTIONS"],
  },
] as const satisfies readonly ServerSetting[];
