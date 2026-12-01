// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX
import type { Meta } from "@storybook/html-vite";
import { jsxStory } from "../../.storybook/render.tsx";
import { LogView, type LogViewRow } from "./components.tsx";

const meta: Meta = { title: "UI/LogView" };
export default meta;

const row = (
  seq: number,
  level: string,
  message: string,
  fields: string | null = null,
): LogViewRow => ({
  seq,
  level,
  offset: `+00:${String(seq * 7).padStart(2, "0")}.250`,
  time: "2026-01-15T12:00:00.000Z",
  message,
  fields,
});

const rows: LogViewRow[] = [
  row(1, "info", "capture started", "stories=214 browser=chromium"),
  row(2, "debug", "launching browser"),
  row(3, "warn", "story slow to settle", "storyId=button--primary waitedMs=4200"),
  row(4, "error", "page.goto: 404 for iframe.html\n    at capture (runner.ts:42)"),
];

export const Levels = jsxStory(() => <LogView rows={rows} />);

export const LongLines = jsxStory(() => (
  <LogView
    rows={[row(1, "info", "x".repeat(300), "path=/a/very/long/path/that/keeps/going".repeat(5))]}
  />
));

export const Empty = jsxStory(() => <LogView rows={[]} empty="No log lines were recorded." />);
