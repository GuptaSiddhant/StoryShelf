/**
 * The delivery log of one webhook or git link (#1527): its last attempts, newest first, with when,
 * the event, the outcome, the HTTP status and the redacted error. The target shows as its host
 * only; a row never carries a body, a header, a token or a URL path.
 */
import type { FC } from "hono/jsx";
import {
  Absent,
  Badge,
  Disclosure,
  Meta,
  RelativeTime,
  Table,
  statusLabel,
} from "../ui/components.tsx";

/** One logged attempt as the tab shows it. */
export interface DeliveryView {
  id: string;
  /** ISO-8601 time the attempt ended. */
  at: string;
  event: string;
  /** `delivered` or `failed`. */
  outcome: string;
  httpStatus: number | null;
  /** Redacted when it was written; null on a delivered send. */
  error: string | null;
}

/** The host of a target URL, or null when it is not a URL (the log never shows a path). */
export function hostOfTarget(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

const DeliveryRows: FC<{ rows: DeliveryView[] }> = (props) => {
  return (
    <tbody>
      {props.rows.map((row) => (
        <tr key={row.id}>
          <td class="nowrap">
            <RelativeTime value={row.at} />
          </td>
          <td class="mono">{row.event}</td>
          <td>
            <Badge tone={row.outcome === "delivered" ? "success" : "danger"}>
              {statusLabel(row.outcome)}
            </Badge>
          </td>
          <td class="nowrap">{row.httpStatus ?? <Absent />}</td>
          <td class="truncate max-w-cell">{row.error ?? <Absent />}</td>
        </tr>
      ))}
    </tbody>
  );
};

/** The log under one target: collapsed, with the number of attempts as its hint. */
export const DeliveryLog: FC<{
  /** Names the table for a screen reader, e.g. the webhook's host. */
  label: string;
  /** The target's host, shown above the table; null shows nothing. */
  host: string | null;
  rows: DeliveryView[];
  /** Expanded: for stories, which show a fixed state. Production leaves it collapsed. */
  open?: boolean;
}> = ({ label, host, rows, open = false }) => {
  return (
    <Disclosure
      variant="inline"
      open={open}
      title="Recent deliveries"
      hint={rows.length === 0 ? "none yet" : String(rows.length)}
    >
      {host === null ? null : <Meta>Sent to {host}</Meta>}
      {rows.length === 0 ? (
        <Meta>Nothing has been sent yet. Attempts appear here for 30 days.</Meta>
      ) : (
        <Table dense label={`Deliveries to ${label}`}>
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Event</th>
                <th>Outcome</th>
                <th>HTTP</th>
                <th>Error</th>
              </tr>
            </thead>
            <DeliveryRows rows={rows} />
          </table>
        </Table>
      )}
    </Disclosure>
  );
};
