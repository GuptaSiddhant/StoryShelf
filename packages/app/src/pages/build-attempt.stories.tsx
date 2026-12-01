// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import type { Build } from "@storyshelf/core/schema";
import { onAPhone, pageStory } from "../../.storybook/page.tsx";
import { builds, project } from "../stories-fixtures/dataset.ts";
import { renderAttemptPage } from "./build-attempt.tsx";
import { renderAttemptsPage } from "./build-attempts.tsx";

const meta: Meta = { title: "Pages/Builds/Attempt" };
export default meta;

const build = (n: string): Build => {
  const found = builds.find((item) => item.id.endsWith(n));
  if (!found) throw new Error(`fixture missing: ${n}`);
  return found;
};
const FAILED = build("BLD003");
const REVIEW = build("BLD002");
const CAPTURING = build("BLD004");
const MAIN = build("BLD001");

export const Running = pageStory(() => renderAttemptPage(project, CAPTURING, 1));
export const Passed = pageStory(() => renderAttemptPage(project, REVIEW, 1));
export const FailedWithError = pageStory(() => renderAttemptPage(project, FAILED, 1));
export const Retried = pageStory(() => renderAttemptsPage(project, MAIN));
export const LongLog = pageStory(() => renderAttemptPage(project, MAIN, 2));
export const WarnAndErrorOnly = pageStory(() => renderAttemptPage(project, FAILED, 1, "warn"));
export const ErrorOnly = pageStory(() => renderAttemptPage(project, FAILED, 1, "error"));
export const FailedOnAPhone = onAPhone(pageStory(() => renderAttemptPage(project, FAILED, 1)));
export const NoAttempts = pageStory(() => renderAttemptsPage(project, build("BLD005")));
