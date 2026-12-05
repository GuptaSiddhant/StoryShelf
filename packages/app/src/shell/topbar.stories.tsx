// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { onAPhone, pageStory } from "../../.storybook/page.tsx";
import { resolveHtml } from "../../.storybook/render.tsx";
import { project } from "../stories-fixtures/dataset.ts";
import { PageHeader } from "../ui/components.tsx";
import { DocumentLayout } from "./document.tsx";

/** The top bar's account states on a project page; the bar itself is the real shell. */
const meta: Meta = { title: "Pages/Shell/Top bar" };
export default meta;

const page = (): Promise<string> =>
  resolveHtml(
    <DocumentLayout
      title="Builds"
      nav={{ active: "builds", projectSlug: project.slug, projectName: project.name }}
    >
      <PageHeader title="Builds" description="The bar above is the shell." />
    </DocumentLayout>,
  );

const ada = { id: "ada", email: "ada@example.com", name: "Ada Lovelace" } as const;

/** No sign-in configured: System, help and an account menu holding the theme. */
export const WithoutSignIn = pageStory(page);

/** A shelf admin: System sits beside help and the account menu. */
export const Admin = pageStory(page, {
  store: { authEnabled: true, user: { ...ada, role: "admin" } },
});
export const AdminOnAPhone = onAPhone(Admin);

/** A member: no System link. */
export const Member = pageStory(page, {
  store: { authEnabled: true, user: { ...ada, role: "member" } },
});

/** Sign-in on but nobody signed in: the account menu offers Sign in. */
export const SignedOut = pageStory(page, { store: { authEnabled: true, user: null } });
