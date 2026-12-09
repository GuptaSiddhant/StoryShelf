// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { onAPhone } from "../../.storybook/page.tsx";
import { jsxStory } from "../../.storybook/render.tsx";
import { Card, Meta as MetaText, SidebarLayout, SubNavLayout } from "./components.tsx";

const meta: Meta = { title: "UI/SubNav" };
export default meta;

const settingsLayout = jsxStory(() => (
  <SubNavLayout
    label="Project settings"
    items={[
      { label: "General", href: "#general", icon: "settings", active: true },
      { label: "Members", href: "#members", icon: "users" },
      { label: "Design", href: "#design", icon: "sparkles" },
      { label: "Webhooks", href: "#webhooks", icon: "webhook" },
    ]}
  >
    <Card>
      <MetaText>The active section's content sits beside the navigation.</MetaText>
    </Card>
  </SubNavLayout>
));

export const SettingsLayout = settingsLayout;

/** Below 880 px the list gives way to a select that names the current section. */
export const OnAPhone = onAPhone(settingsLayout);

export const WithSidebar = jsxStory(() => (
  <SidebarLayout label="Components" sidebar={<MetaText>Filter and rows go here.</MetaText>}>
    <Card>
      <MetaText>The content scrolls; the sidebar stays in view.</MetaText>
    </Card>
  </SidebarLayout>
));
