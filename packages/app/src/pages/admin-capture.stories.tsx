// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { pageStory } from "../../.storybook/page.tsx";
import { adminData } from "../stories-fixtures/admin-system.ts";
import { renderAdminCapturePage } from "./admin-system.tsx";

const meta: Meta = { title: "Pages/Admin/Capture" };
export default meta;

export const Healthy = pageStory(() =>
  renderAdminCapturePage(
    adminData({
      capture: {
        cpus: 4,
        memoryMb: 8192,
        builds: { value: 2, auto: true },
        pages: { start: 2, max: 8 },
      },
      targets: [{ target: "chromium", reach: "loopback", status: "ready" }],
    }),
  ),
);

/** Capture runs on another host and the runner publishes no browsers: one empty state. */
export const NothingToSize = pageStory(() => renderAdminCapturePage(adminData()));

export const TargetUnreachable = pageStory(() =>
  renderAdminCapturePage(
    adminData({
      targets: [
        { target: "chromium", reach: "loopback", status: "ready" },
        { target: "chromium@sprite", reach: "url", status: "ready" },
      ],
      unreachable: new Map([
        ["chromium@sprite", { reason: "connection", since: "2026-11-20T15:55:00.000Z" }],
      ]),
    }),
  ),
);
