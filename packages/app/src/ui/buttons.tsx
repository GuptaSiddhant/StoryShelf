import type { FC } from "hono/jsx";
import { css } from "./css.ts";
import { edgeFade } from "./edge-fade.ts";
import { Icon } from "./icons/icon.tsx";
import type { IconName } from "./icons/paths.ts";
export type ButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "danger"
  | "danger-secondary"
  | "outline";
export type ButtonSize = "md" | "sm";

const btnBase = css`
  /* btn */
  appearance: none;
  border: 1px solid transparent;
  border-radius: var(--radius);
  padding: var(--space-2) var(--space-4);
  font-weight: var(--weight-semibold);
  font-size: var(--text-base);
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  line-height: 1.2;
  /* Top-aligned so a button in a <form> (a block with a line box) is exactly
     as tall as the button instead of picking up a baseline strut. */
  vertical-align: top;
  min-height: var(--control-md);
  transition:
    background var(--dur-fast) var(--ease),
    border-color var(--dur-fast) var(--ease),
    filter var(--dur-fast) var(--ease),
    transform var(--dur-fast) var(--ease);
  &:active:not(:disabled):not([aria-disabled="true"]) {
    transform: translateY(1px);
  }
  &:disabled,
  &[aria-disabled="true"] {
    opacity: 1;
    background: var(--surface-muted);
    border-color: var(--border);
    color: var(--text-secondary);
    box-shadow: none;
    filter: none;
    cursor: not-allowed;
  }
  &[aria-disabled="true"] {
    pointer-events: none;
  }
`;

const btnPrimary = css`
  /* btn-primary */
  ${btnBase}
  background: var(--accent);
  color: var(--accent-contrast);
  border-color: var(--accent);
  box-shadow: var(--shadow);
  &:hover {
    filter: brightness(1.06);
    text-decoration: none;
  }
`;

const btnPrimarySm = css`
  /* btn-primary-sm */
  ${btnPrimary}
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  min-height: var(--control-sm);
`;

const btnSecondary = css`
  /* btn-secondary */
  ${btnBase}
  background: var(--surface-card);
  color: var(--text-primary);
  border-color: var(--border);
  box-shadow: var(--shadow);
  &:hover {
    background: var(--surface-subtle);
    text-decoration: none;
  }
`;

const btnSecondarySm = css`
  /* btn-secondary-sm */
  ${btnSecondary}
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  min-height: var(--control-sm);
`;

const btnOutline = css`
  /* btn-outline */
  ${btnSecondary}
  &:hover {
    background: var(--surface-subtle);
    text-decoration: none;
  }
`;

const btnOutlineSm = css`
  /* btn-outline-sm */
  ${btnOutline}
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  min-height: var(--control-sm);
`;

const btnGhost = css`
  /* btn-ghost */
  ${btnBase}
  background: transparent;
  color: var(--text-secondary);
  border-color: transparent;
  &:hover {
    background: var(--surface-muted);
    color: var(--text-primary);
    text-decoration: none;
  }
`;

const btnGhostSm = css`
  /* btn-ghost-sm */
  ${btnGhost}
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  min-height: var(--control-sm);
`;

const btnDanger = css`
  /* btn-danger */
  ${btnBase}
  background: var(--status-rejected-solid);
  color: var(--status-rejected-contrast);
  border-color: var(--status-rejected-solid);
  &:hover {
    filter: brightness(1.06);
    text-decoration: none;
  }
`;

const btnDangerSm = css`
  /* btn-danger-sm */
  ${btnDanger}
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  min-height: var(--control-sm);
`;

/** A destructive action that is not the main one: secondary weight, danger text (e.g. Reject). */
const btnDangerSecondary = css`
  /* btn-danger-secondary */
  ${btnSecondary}
  color: var(--status-rejected-fg);
  &:hover {
    background: var(--status-rejected-bg);
    border-color: var(--status-rejected-border);
    text-decoration: none;
  }
`;

const btnDangerSecondarySm = css`
  /* btn-danger-secondary-sm */
  ${btnDangerSecondary}
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  min-height: var(--control-sm);
`;

const btnClasses: Record<ButtonVariant, Record<ButtonSize, Promise<string>>> = {
  primary: { md: btnPrimary, sm: btnPrimarySm },
  secondary: { md: btnSecondary, sm: btnSecondarySm },
  outline: { md: btnOutline, sm: btnOutlineSm },
  ghost: { md: btnGhost, sm: btnGhostSm },
  danger: { md: btnDanger, sm: btnDangerSm },
  "danger-secondary": { md: btnDangerSecondary, sm: btnDangerSecondarySm },
};

const tabsNav = css`
  /* tabs */
  ${edgeFade}
  position: relative;
  display: flex;
  gap: var(--space-1);
  border-bottom: 1px solid var(--border);
  overflow-x: auto;
`;

const tabsLink = css`
  /* tabs-link */
  display: inline-flex;
  align-items: center;
  min-height: var(--control-md);
  padding: var(--space-2) var(--space-3);
  border-bottom: 2px solid transparent;
  color: var(--text-secondary);
  font-size: var(--text-base);
  text-decoration: none;
  white-space: nowrap;
  font-weight: var(--weight-semibold);
  &:hover {
    color: var(--text-primary);
    text-decoration: none;
  }
`;

const tabsLinkActive = css`
  /* tabs-link-active */
  ${tabsLink}
  color: var(--text-primary);
  border-bottom-color: var(--accent);
`;

/** A link that shows the external-link icon opens in a new tab, without opener or referrer. */
export function externalLinkAttrs(icon: string | undefined): { target?: string; rel?: string } {
  return icon === "external-link" ? { target: "_blank", rel: "noopener noreferrer" } : {};
}

/** Button or link styled as a button (renders an anchor when `href` is set). */
export const Button: FC<{
  variant?: ButtonVariant;
  size?: ButtonSize;
  type?: "button" | "submit" | "reset";
  href?: string;
  disabled?: boolean;
  /** Leading icon from the sprite. */
  icon?: IconName;
  children?: unknown;
  [key: string]: unknown;
}> = ({
  variant = "primary",
  size = "md",
  type = "button",
  href,
  disabled,
  icon,
  children,
  ...rest
}) => {
  const cls = btnClasses[variant][size];
  const content = (
    <>
      {icon ? <Icon name={icon} size={size === "sm" ? "sm" : "md"} /> : null}
      {children}
    </>
  );
  if (href) {
    return (
      <a
        class={cls}
        href={href}
        aria-disabled={disabled ? "true" : undefined}
        {...rest}
        {...externalLinkAttrs(icon)}
      >
        {content}
      </a>
    );
  }
  return (
    <button class={cls} type={type} disabled={disabled} {...rest}>
      {content}
    </button>
  );
};

/** Tab navigation bar for section switching. */
export const Tabs: FC<{
  tabs: { label: string; href: string; active?: boolean }[];
  label?: string;
}> = ({ tabs, label = "Sections" }) => {
  return (
    <nav class={tabsNav} aria-label={label} data-scroll-active>
      {tabs.map((tab) => (
        <a
          class={tab.active ? tabsLinkActive : tabsLink}
          href={tab.href}
          aria-current={tab.active ? "page" : undefined}
        >
          {tab.label}
        </a>
      ))}
    </nav>
  );
};
