import type { FC } from "hono/jsx";
import { css } from "./css.ts";
import { statusLabel } from "./feedback.tsx";

/** One line of a log, already formatted: the page owns what the numbers and times mean. */
export interface LogViewRow {
  /** The line number, also its anchor (`#L<seq>`). */
  seq: number;
  /** `debug`, `info`, `warn` or `error`. */
  level: string;
  /** Time since the log began, as `+01:12.345`. */
  offset: string;
  /** The absolute time, shown as a tooltip. */
  time: string;
  message: string;
  /** Dim `key=value` pairs, or null. */
  fields: string | null;
}

const logSurface = css`
  /* log-view */
  margin: 0;
  padding: var(--space-2) 0;
  background: var(--surface-subtle);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  list-style: none;
  min-width: 0;
`;

const logRow = css`
  /* log-row */
  display: grid;
  grid-template-columns: 5ch 11ch 6ch minmax(0, 1fr);
  column-gap: var(--space-3);
  padding: 0 var(--space-3);
  &:target {
    background: var(--accent-subtle);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  @media (max-width: 480px) {
    & {
      grid-template-columns: 5ch minmax(0, 1fr);
    }
  }
`;

const logRowError = css`
  /* log-row-error */
  ${logRow}
  background: var(--status-rejected-bg);
`;

const logSeq = css`
  /* log-seq */
  color: var(--text-secondary);
  text-align: right;
  text-decoration: none;
  &:hover {
    text-decoration: underline;
  }
`;

const logOffset = css`
  /* log-offset */
  color: var(--text-secondary);
  @media (max-width: 480px) {
    & {
      display: none;
    }
  }
`;

const logLevelBase = css`
  /* log-level */
  font-weight: var(--weight-semibold);
  text-transform: uppercase;
  @media (max-width: 480px) {
    & {
      display: none;
    }
  }
`;

const logLevelError = css`
  /* log-level-error */
  ${logLevelBase}
  color: var(--status-rejected-fg);
`;

const logLevelWarn = css`
  /* log-level-warn */
  ${logLevelBase}
  color: var(--status-new-fg);
`;

const logLevelInfo = css`
  /* log-level-info */
  ${logLevelBase}
  color: var(--status-info-fg);
`;

const logLevelDebug = css`
  /* log-level-debug */
  ${logLevelBase}
  color: var(--text-secondary);
`;

const LEVEL_CLASS: Record<string, Promise<string>> = {
  error: logLevelError,
  warn: logLevelWarn,
  info: logLevelInfo,
};

const logMessage = css`
  /* log-message */
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
`;

const logFields = css`
  /* log-fields */
  margin-inline-start: var(--space-2);
  color: var(--text-secondary);
`;

const logNotice = css`
  /* log-notice */
  margin: 0 0 var(--space-2);
  color: var(--text-secondary);
  font-size: var(--text-sm);
`;

/**
 * A terminal-style log: one row per line with an anchored line number, the time since the log
 * began, a level tag and the message with its fields dimmed after it. The surface is made from
 * theme tokens, so it follows light and dark. Long lines wrap; nothing scrolls sideways.
 */
export const LogView: FC<{ rows: LogViewRow[]; label?: string; empty?: string }> = ({
  rows,
  label = "Log",
  empty = "No log lines.",
}) => {
  if (rows.length === 0) {
    return <p class={logNotice}>{empty}</p>;
  }
  return (
    <ol class={logSurface} aria-label={label}>
      {rows.map((row) => (
        <li key={row.seq} id={`L${row.seq}`} class={row.level === "error" ? logRowError : logRow}>
          <a class={logSeq} href={`#L${row.seq}`} aria-label={`Line ${row.seq}`}>
            {row.seq}
          </a>
          <span class={logOffset} title={row.time}>
            {row.offset}
          </span>
          <span class={LEVEL_CLASS[row.level] ?? logLevelDebug}>{statusLabel(row.level)}</span>
          <span class={logMessage}>
            {row.message}
            {row.fields ? <span class={logFields}>{row.fields}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
};
