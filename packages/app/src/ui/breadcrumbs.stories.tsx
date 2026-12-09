// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX
import type { Meta } from "@storybook/html-vite";
import { onAPhone } from "../../.storybook/page.tsx";
import { jsxStory } from "../../.storybook/render.tsx";
import { CrumbsContext } from "./breadcrumbs.tsx";
import { PageHeader } from "./components.tsx";

const meta: Meta = { title: "UI/Breadcrumbs" };
export default meta;

const trail = [
  { label: "Builds", href: "/projects/storyshelf-ui/builds" },
  { label: "feature/crumbs · abc1234", href: "/projects/storyshelf-ui/builds/b1" },
];

/** The trail is an eyebrow line directly above the page title, aligned with it; `›` only between items. */
export const AboveTheTitle = jsxStory(() => (
  <CrumbsContext.Provider value={trail}>
    <PageHeader title="Attempt 2" description="Captured on chromium." />
  </CrumbsContext.Provider>
));

/** One crumb: the parent alone, no separator. */
export const SingleCrumb = jsxStory(() => (
  <CrumbsContext.Provider value={[{ label: "System", href: "/admin" }]}>
    <PageHeader title="System" description="Storage." />
  </CrumbsContext.Provider>
));

/** No trail: nothing is drawn above the title. */
export const None = jsxStory(() => <PageHeader title="Settings" />);

/** At 375px only the parent crumb shows. */
export const OnAPhone = onAPhone(AboveTheTitle);
