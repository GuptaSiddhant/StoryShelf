import type { Meta } from "@storybook/html-vite";
// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { PendingInvite } from "@storyshelf/core/models";
import { pageStory } from "../../.storybook/page.tsx";
import { hoursAgo } from "../stories-fixtures/time.ts";
import {
  renderAdminPeoplePage,
  type AdminPeopleView,
  type PeopleRowView,
} from "./admin-people.tsx";

const meta: Meta = { title: "Pages/Admin/People" };
export default meta;

const person = (n: number, over: Partial<PeopleRowView> = {}): PeopleRowView => ({
  id: `01JUSER00000000${n}`,
  name: `Person ${n}`,
  email: `person${n}@example.com`,
  role: n === 1 ? "admin" : "member",
  disabled: false,
  lastLoginAt: hoursAgo(n * 20),
  projectCount: n % 4,
  methods: n % 2 === 0 ? ["Password", "Passkey"] : ["GitHub"],
  ...over,
});

const view = (over: Partial<AdminPeopleView> = {}): AdminPeopleView => ({
  users: Array.from({ length: 6 }, (_, i) => person(i + 1)),
  total: 6,
  page: 1,
  pageSize: 25,
  filter: "all",
  invites: { total: 0, rows: [] },
  ...over,
});

const invite = (n: number): PendingInvite => ({
  id: `01JINV00000000${n}`,
  name: `Invitee ${n}`,
  email: `invitee${n}@example.com`,
  createdAt: hoursAgo(n),
  expiresAt: new Date(Date.parse(hoursAgo(0)) + n * 86_400_000).toISOString(),
});

export const Populated = pageStory(() =>
  renderAdminPeoplePage(
    view({
      users: [
        person(1),
        person(2),
        person(3, { disabled: true }),
        person(4, { lastLoginAt: null, methods: [] }),
      ],
      total: 4,
      invites: { total: 2, rows: [invite(1), invite(3)] },
    }),
  ),
);

export const Paged = pageStory(() =>
  renderAdminPeoplePage(view({ total: 60, page: 2, invites: { total: 12, rows: [invite(1)] } })),
);

export const DisabledFilter = pageStory(() =>
  renderAdminPeoplePage(
    view({ filter: "disabled", users: [person(3, { disabled: true })], total: 1 }),
  ),
);

export const NoMatches = pageStory(() =>
  renderAdminPeoplePage(view({ filter: "never", users: [], total: 0 })),
);
