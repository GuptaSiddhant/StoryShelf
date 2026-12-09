import type { FC } from "hono/jsx";
import { PageCrumbs } from "./breadcrumbs.tsx";
import { css } from "./css.ts";
import { Icon } from "./icons/icon.tsx";
import type { IconName } from "./icons/paths.ts";
const cardBase = css`
  /* card */
  background: var(--surface-card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow);
`;

const cardColumn = css`
  /* card-column */
  ${cardBase}
  display: flex;
  flex-direction: column;
  height: 100%;
`;

const cardPadded = css`
  /* card-padded */
  ${cardBase}
  padding: var(--space-4);
  /* The card's children are one flow: the card sets the gap, not each child. */
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: var(--space-3);
`;

const cardDanger = css`
  /* card-danger */
  ${cardPadded}
  border-color: var(--status-rejected);
`;

const cardSection = css`
  /* card-section */
  padding: var(--space-4);
`;

const cardSectionDivider = css`
  /* card-section-divider */
  ${cardSection}
  border-bottom: 1px solid var(--border);
`;

const pageHeader = css`
  /* page-header */
  margin: 0;
`;

const pageHeaderRow = css`
  /* page-header-row */
  display: flex;
  gap: var(--space-4);
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
`;

const pageHeaderTitle = css`
  /* page-header-title */
  margin: 0;
  font-size: var(--text-2xl);
  line-height: 1.2;
  letter-spacing: -0.02em;
  font-weight: var(--weight-bold);
`;

const pageHeaderDesc = css`
  /* page-header-desc */
  margin: var(--space-1) 0 0;
  color: var(--text-secondary);
  font-size: var(--text-base);
  max-width: 65ch;
  /* Links inside running text must not rely on colour alone. */
  & a {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
`;

const pageHeaderMeta = css`
  /* page-header-meta */
  margin: var(--space-2) 0 0;
  color: var(--text-secondary);
  font-size: var(--text-sm);
  display: flex;
  gap: var(--space-2);
  align-items: center;
  flex-wrap: wrap;
  font-variant-numeric: tabular-nums;
  /* A date never breaks across lines while the line has room: wrap between items instead. */
  & time {
    white-space: nowrap;
  }
`;

const pageHeaderActions = css`
  /* page-header-actions */
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
  align-items: center;
`;

const sectionTitleH2 = css`
  /* section-title */
  margin: 0;
  font-size: var(--text-lg);
  font-weight: var(--weight-semibold);
  letter-spacing: -0.01em;
`;

const sectionTitleRow = css`
  /* section-title-row */
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
`;

const sectionTitleH3 = css`
  /* section-title-sm */
  ${sectionTitleH2}
  font-size: var(--text-base);
`;

const sectionTitleDanger = css`
  /* section-title-danger */
  ${sectionTitleH3}
  color: var(--status-rejected-fg);
`;

/** Card or section heading (h2 by default, h3 for subsections). */

/** Card container, padded by default, with an optional danger tone. */
export const Card: FC<{
  children?: unknown;
  padded?: boolean;
  tone?: "neutral" | "danger";
  /** Flex column filling its grid cell, so a footer can sit at the bottom of equal-height cards. */
  fill?: boolean;
  [key: string]: unknown;
}> = ({ children, padded = true, tone = "neutral", fill = false, ...rest }) => {
  if (fill) {
    return (
      <div class={cardColumn} {...rest}>
        {children}
      </div>
    );
  }
  if (!padded) {
    return (
      <div class={cardBase} {...rest}>
        {children}
      </div>
    );
  }
  return (
    <div class={tone === "danger" ? cardDanger : cardPadded} {...rest}>
      {children}
    </div>
  );
};

/** Padded card section, with an optional bottom divider. */
export const CardSection: FC<{ divider?: boolean; children?: unknown }> = ({
  divider = false,
  children,
}) => {
  return <div class={divider ? cardSectionDivider : cardSection}>{children}</div>;
};

type StatusTone = "neutral" | "success" | "warning" | "danger" | "info";

const stripBase = css`
  /* status-strip */
  display: grid;
  gap: var(--space-2);
  margin-bottom: var(--space-4);
  padding: var(--space-3) var(--space-4);
  background: var(--surface-card);
  border: 1px solid var(--border);
  border-left: 3px solid var(--text-muted);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow);
`;
const stripEdge: Record<StatusTone, Promise<string>> = {
  neutral: stripBase,
  success: css`
    /* status-strip-success */
    ${stripBase}
    border-left-color: var(--status-approved);
  `,
  warning: css`
    /* status-strip-warning */
    ${stripBase}
    border-left-color: var(--status-new);
  `,
  danger: css`
    /* status-strip-danger */
    ${stripBase}
    border-left-color: var(--status-rejected);
  `,
  info: css`
    /* status-strip-info */
    ${stripBase}
    border-left-color: var(--status-info);
  `,
};
const stripRow = css`
  /* status-strip-row */
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
  justify-content: space-between;
  min-width: 0;
`;
const stripTitle = css`
  /* status-strip-title */
  display: flex;
  gap: var(--space-2);
  align-items: center;
  margin: 0;
  font-size: var(--text-lg);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-tight);
`;
const stripMeta = css`
  /* status-strip-meta */
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--text-sm);
`;
const stripDetail = css`
  /* status-strip-detail */
  flex: 1 1 16rem;
  min-width: 0;
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
`;

/** The status strip: a 3 px status-coloured edge, the status as the heading, one primary action. */
const StatusStrip: FC<{
  title: unknown;
  meta?: unknown;
  detail?: unknown;
  actions?: unknown;
  status: { tone: StatusTone; icon?: IconName };
  id?: string;
  oob?: boolean;
}> = ({ title, meta, detail, actions, status, id, oob }) => (
  <header class={stripEdge[status.tone]} id={id} hx-swap-oob={oob ? "true" : undefined}>
    <PageCrumbs />
    <div class={stripRow}>
      <h1 class={stripTitle}>
        {status.icon ? <Icon name={status.icon} /> : null}
        {title}
      </h1>
      {meta ? <p class={stripMeta}>{meta}</p> : null}
    </div>
    {detail || actions ? (
      <div class={stripRow}>
        <div class={stripDetail}>{detail}</div>
        {actions ? <div class={pageHeaderActions}>{actions}</div> : null}
      </div>
    ) : null}
  </header>
);

/**
 * Page header with title, description, meta line, and actions (the shell's breadcrumbs sit directly above the h1).
 * With `status` it becomes the status strip: the title is the status, `detail` is the line under it
 * (progress, or the reason), and `actions` hold the one primary button.
 */
export const PageHeader: FC<{
  title: unknown;
  description?: unknown;
  meta?: unknown;
  actions?: unknown;
  /** `2` for a section header on a page whose own heading is the h1 (one h1 per page). */
  level?: 1 | 2;
  /** Renders the status-strip variant, edged in the tone's colour. */
  status?: { tone: StatusTone; icon?: IconName };
  /** Status strip only: the second line (progress bar or failure reason). */
  detail?: unknown;
  /** Status strip only: an element id, so an HTMX swap can find the header. */
  id?: string;
  /** Status strip only: mark the header for an out-of-band swap. */
  oob?: boolean;
}> = ({ title, description, meta, actions, level = 1, status, detail, id, oob }) => {
  if (status) {
    return (
      <StatusStrip
        title={title}
        meta={meta}
        detail={detail}
        actions={actions}
        status={status}
        id={id}
        oob={oob}
      />
    );
  }
  return (
    <div class={pageHeader}>
      <div class={pageHeaderRow}>
        <div>
          {level === 1 ? <PageCrumbs /> : null}
          {level === 1 ? (
            <h1 class={pageHeaderTitle}>{title}</h1>
          ) : (
            <h2 class={pageHeaderTitle}>{title}</h2>
          )}
          {description ? <p class={pageHeaderDesc}>{description}</p> : null}
          {meta ? <p class={pageHeaderMeta}>{meta}</p> : null}
        </div>
        {actions ? <div class={pageHeaderActions}>{actions}</div> : null}
      </div>
    </div>
  );
};

/**
 * Card or section heading (h2 by default, h3 for subsections). `actions` (an h2 only) sit at the end
 * of the title row: the one place a list's secondary "Add" button goes, so the primary stays for the
 * empty state.
 */
export const SectionTitle: FC<{
  level?: 2 | 3;
  tone?: "neutral" | "danger";
  actions?: unknown;
  children?: unknown;
}> = ({ level = 2, tone = "neutral", actions, children }) => {
  if (level === 3) {
    return <h3 class={tone === "danger" ? sectionTitleDanger : sectionTitleH3}>{children}</h3>;
  }
  const title = <h2 class={sectionTitleH2}>{children}</h2>;
  return actions ? (
    <div class={sectionTitleRow}>
      {title}
      {actions}
    </div>
  ) : (
    title
  );
};
