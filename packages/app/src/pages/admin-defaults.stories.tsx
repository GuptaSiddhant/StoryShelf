// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { pageStory } from "../../.storybook/page.tsx";
import { TESTING_ONLY } from "../shelf-defaults.ts";
import { renderAdminDefaultsPage, type AdminDefaultsData } from "./admin-defaults.tsx";

const meta: Meta = { title: "Pages/Admin/Defaults" };
export default meta;

const base: AdminDefaultsData = {
  defaults: {},
  counts: {},
  testing: true,
  testingOnly: TESTING_ONLY,
};

/** Nothing set: every field reads "Not set" and no count is shown. */
export const Empty = pageStory(() => renderAdminDefaultsPage(base));

/** Some defaults set: each shows its value and how many existing projects differ. */
export const SomeSet = pageStory(() =>
  renderAdminDefaultsPage({
    ...base,
    defaults: {
      pixelThreshold: 0.2,
      browsers: ["chromium", "firefox"],
      reviewEnabled: true,
      reviewApprovals: 2,
    },
    counts: { pixelThreshold: 3, browsers: 0, reviewEnabled: 1, reviewApprovals: 1 },
  }),
);

/** Testing off: the capture fields are hidden. */
export const TestingOff = pageStory(
  () => renderAdminDefaultsPage({ ...base, testing: false, defaults: { reviewApprovals: 2 } }),
  { store: { testing: false } },
);

/** A refused save names the key and keeps what was typed. */
export const Refused = pageStory(() =>
  renderAdminDefaultsPage({
    ...base,
    values: { reviewApprovals: "99" },
    error: 'Invalid shelf default "reviewApprovals": Too big: expected number to be <=20',
  }),
);
