import { createUrlBuilder } from "@storyshelf/core/urls";
import { DocumentLayout, type RenderedContent } from "../shell/document.tsx";
import { getStore, testingEnabled } from "../store.ts";
import { Button, PageHeader, SubNavLayout } from "../ui/components.tsx";
import { ADMIN_LABELS, adminHref, adminSectionsShown, type AdminSection } from "./admin-tabs.ts";

const urls = createUrlBuilder("/");

/**
 * The frame every System section shares: the page header (with "Invite a user" on every section, so
 * inviting stays two clicks away; epic #1534) over the section list and the section's body.
 */
export function renderAdminPage(
  section: AdminSection,
  body: unknown,
  options: { description?: string; meta?: unknown } = {},
): RenderedContent {
  const store = getStore();
  const label = ADMIN_LABELS[section];
  const items = adminSectionsShown({
    testing: testingEnabled(store),
    aiEnabled: store.ai !== undefined,
    authEnabled: store.authEnabled,
  }).map((entry) => ({
    label: ADMIN_LABELS[entry],
    href: adminHref(entry),
    active: entry === section,
  }));
  return (
    <DocumentLayout
      layout="sections"
      title={section === "overview" ? "System" : `System · ${label}`}
      nav={{
        active: "admin",
        trail: section === "overview" ? [] : [{ label: "System", href: urls.admin() }, { label }],
      }}
    >
      <PageHeader
        title="System"
        description={
          options.description ??
          "Adapter inventory with in-depth health. Visible to site admins only."
        }
        meta={options.meta}
        actions={
          store.authEnabled ? (
            <Button variant="secondary" size="sm" href={urls.adminInviteNew()}>
              Invite a user
            </Button>
          ) : null
        }
      />
      <SubNavLayout label="System sections" items={items}>
        {body}
      </SubNavLayout>
    </DocumentLayout>
  );
}
