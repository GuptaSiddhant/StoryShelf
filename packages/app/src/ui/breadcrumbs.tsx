import { createContext, useContext, type FC } from "hono/jsx";
import { css } from "./css.ts";

/** One level of the trail; every crumb handed to the page links somewhere. */
export interface Crumb {
  label: string;
  href: string;
}

/** The trail the shell resolved for this page; `PageHeader` shows it above its h1. */
export const CrumbsContext = createContext<readonly Crumb[]>([]);

const trailNav = css`
  /* crumb-trail */
  margin: 0 0 var(--space-1);
  ol {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--text-secondary);
    font-size: var(--text-sm);
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
  }
  li + li::before {
    content: "›";
    color: var(--text-muted);
  }
  a {
    overflow: hidden;
    max-width: 28ch;
    color: var(--text-secondary);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  a:hover {
    color: var(--text-primary);
    text-decoration: none;
  }
  /* Narrow screens keep only the parent. */
  @media (max-width: 880px) {
    li:not(:last-child) {
      display: none;
    }
  }
`;

/** The ancestors of a page as a small eyebrow line; renders nothing for an empty trail. */
export const CrumbTrail: FC<{ crumbs: readonly Crumb[] }> = ({ crumbs }) =>
  crumbs.length === 0 ? null : (
    <nav class={trailNav} aria-label="Breadcrumb">
      <ol>
        {crumbs.map((crumb) => (
          <li key={crumb.href}>
            <a href={crumb.href}>{crumb.label}</a>
          </li>
        ))}
      </ol>
    </nav>
  );

/** The shell's trail for this page, read where the page's h1 is drawn. */
export const PageCrumbs: FC = () => <CrumbTrail crumbs={useContext(CrumbsContext)} />;
