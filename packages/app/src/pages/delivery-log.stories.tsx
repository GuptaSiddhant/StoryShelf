// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { jsxStory } from "../../.storybook/render.tsx";
import { hoursAgo } from "../stories-fixtures/time.ts";
import { Card } from "../ui/components.tsx";
import { DeliveryLog, type DeliveryView } from "./delivery-log.tsx";

const meta: Meta = { title: "Pages/Project/Settings/Delivery log" };
export default meta;

const rows: DeliveryView[] = [
  {
    id: "d4",
    at: hoursAgo(1),
    event: "build:approved",
    outcome: "delivered",
    httpStatus: 200,
    error: null,
  },
  {
    id: "d3",
    at: hoursAgo(3),
    event: "build:created",
    outcome: "failed",
    httpStatus: 503,
    error: "HTTP 503: upstream unavailable",
  },
  {
    id: "d2",
    at: hoursAgo(26),
    event: "build:created",
    outcome: "failed",
    httpStatus: null,
    error: "request to https://hooks.example.com timed out",
  },
  {
    id: "d1",
    at: hoursAgo(50),
    event: "build:rejected",
    outcome: "delivered",
    httpStatus: 204,
    error: null,
  },
];

/** The log expanded: delivered and failed attempts, one with no HTTP status (a timeout). */
export const Expanded = jsxStory(() => (
  <Card>
    <DeliveryLog label="hooks.example.com" host="hooks.example.com" rows={rows} open />
  </Card>
));

/** Nothing sent yet: the empty state says so and how long attempts are kept. */
export const ExpandedEmpty = jsxStory(() => (
  <Card>
    <DeliveryLog label="hooks.example.com" host="hooks.example.com" rows={[]} open />
  </Card>
));

/** Collapsed, as a settings tab renders it: the count is the hint. */
export const Collapsed = jsxStory(() => (
  <Card>
    <DeliveryLog label="hooks.example.com" host="hooks.example.com" rows={rows} />
  </Card>
));
