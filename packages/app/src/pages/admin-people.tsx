import type { DirectoryUser, PendingInvite, UserDirectoryFilter } from "@storyshelf/core/models";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import type { RenderedContent } from "../shell/document.tsx";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  HStack,
  Meta,
  RelativeTime,
  SectionTitle,
  Segmented,
  Table,
  VStack,
  statusLabel,
} from "../ui/components.tsx";
import { renderAdminPage } from "./admin-layout.tsx";

const urls = createUrlBuilder("/");

/** One row of the People table: a directory user with their sign-in methods named. */
export interface PeopleRowView extends DirectoryUser {
  /** Labels such as "Password", "Passkey" or a provider's name; empty when none is recorded. */
  methods: string[];
}

/** What the People tab shows. Emails are in it, so only a shelf admin's page renders it. */
export interface AdminPeopleView {
  users: PeopleRowView[];
  total: number;
  page: number;
  pageSize: number;
  filter: UserDirectoryFilter;
  invites: { total: number; rows: PendingInvite[] };
}

const FILTERS: { value: UserDirectoryFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "disabled", label: "Disabled" },
  { value: "never", label: "Never signed in" },
];

/** The People URL for a filter and page; `all` and page 1 are the bare path. */
export function peopleHref(filter: UserDirectoryFilter, page: number): string {
  const query = new URLSearchParams();
  if (filter !== "all") query.set("filter", filter);
  if (page > 1) query.set("page", String(page));
  return urls.admin("people", Object.fromEntries(query));
}

function UsersTable(props: {
  rows: PeopleRowView[];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <Table dense label="Users">
      <table>
        <thead>
          <tr>
            <th>User</th>
            <th>Role</th>
            <th>Sign-in</th>
            <th>Last sign-in</th>
            <th>Projects</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => (
            <tr>
              <td>
                <div class="truncate max-w-cell">{row.name}</div>
                <Meta>{row.email}</Meta>
              </td>
              <td>
                {statusLabel(row.role)}{" "}
                {row.disabled ? <Badge tone="danger">Disabled</Badge> : null}
              </td>
              <td>{row.methods.length === 0 ? "none" : row.methods.join(", ")}</td>
              <td>{row.lastLoginAt ? <RelativeTime value={row.lastLoginAt} /> : "Never"}</td>
              <td>{row.projectCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Table>
  );
}

function Pager(props: { view: AdminPeopleView }): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { page, pageSize, total, filter } = props.view;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <HStack justify="between">
      <Meta>
        Page {page} of {pages}, {total} {total === 1 ? "user" : "users"}
      </Meta>
      <HStack>
        {page > 1 ? (
          <Button variant="secondary" size="sm" href={peopleHref(filter, page - 1)}>
            Previous
          </Button>
        ) : null}
        {page < pages ? (
          <Button variant="secondary" size="sm" href={peopleHref(filter, page + 1)}>
            Next
          </Button>
        ) : null}
      </HStack>
    </HStack>
  );
}

function UsersCard(props: {
  view: AdminPeopleView;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { view } = props;
  return (
    <Card>
      <SectionTitle>Users</SectionTitle>
      <VStack>
        <Segmented
          label="Filter users"
          items={FILTERS.map((entry) => ({
            label: entry.label,
            value: entry.value,
            href: peopleHref(entry.value, 1),
            active: entry.value === view.filter,
          }))}
        />
        {view.users.length === 0 ? (
          <EmptyState
            title={view.filter === "all" ? "No users yet" : "No users match this filter"}
            description={
              view.filter === "all"
                ? "Invite a user to give them an account."
                : "Choose All to see everyone."
            }
          />
        ) : (
          <>
            <UsersTable rows={view.users} />
            <Pager view={view} />
          </>
        )}
      </VStack>
    </Card>
  );
}

function InvitesTable(props: {
  rows: PendingInvite[];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { rows } = props;
  return (
    <Table dense label="Pending invites">
      <table>
        <thead>
          <tr>
            <th>Invitee</th>
            <th>Expires</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr>
              <td>
                <div class="truncate max-w-cell">{row.name}</div>
                <Meta>{row.email}</Meta>
              </td>
              <td>
                <RelativeTime value={row.expiresAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Table>
  );
}

function InvitesCard(props: {
  invites: AdminPeopleView["invites"];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { total, rows } = props.invites;
  return (
    <Card>
      <SectionTitle
        actions={
          <Button variant="secondary" size="sm" href={urls.adminInviteNew()}>
            Invite a user
          </Button>
        }
      >
        Pending invites
      </SectionTitle>
      {total === 0 ? (
        <EmptyState
          title="No invites waiting"
          description="Every invite has been accepted or has expired."
        />
      ) : (
        <VStack>
          <InvitesTable rows={rows} />
          {total > rows.length ? (
            <Meta>
              Showing {rows.length} of {total} pending invites.
            </Meta>
          ) : null}
        </VStack>
      )}
    </Card>
  );
}

/** System → People: who has an account and how they sign in, then the invites still open. */
export function renderAdminPeoplePage(view: AdminPeopleView): RenderedContent {
  return renderAdminPage(
    "people",
    <VStack gap="lg">
      <UsersCard view={view} />
      <InvitesCard invites={view.invites} />
    </VStack>,
    { description: "Accounts, sign-in and invites. Visible to site admins only." },
  );
}
