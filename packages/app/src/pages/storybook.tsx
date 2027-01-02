import type { Build, Project } from "@storyshelf/core/schema";
import type { FC } from "hono/jsx";
import type { RenderedContent } from "../shell/document.tsx";
import { InlineScript } from "../shell/inline-script.tsx";
import { PreviewDocument } from "../shell/preview-document.tsx";
import { getStore } from "../store.ts";
import { Button, EmptyState, HStack, VStack } from "../ui/components.tsx";
import { css } from "../ui/css.ts";

/** How often, and how many times, the Preparing page checks again on its own. */
const CHECK_EVERY_MS = 5000;
const CHECK_LIMIT = 60;

const bar = css`
  /* preview-bar */
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-height: var(--topbar-height);
  padding: var(--space-2) var(--space-4);
  background: var(--surface-card);
  border-bottom: 1px solid var(--border);
  color: var(--text-primary);
  font-size: var(--text-base);
`;

const crumbSeparator = css`
  /* preview-crumb-separator */
  color: var(--text-secondary);
`;

const crumbLink = css`
  /* preview-crumb-link */
  color: var(--text-secondary);
  &:hover {
    color: var(--text-primary);
  }
`;

const crumbBranch = css`
  /* preview-crumb-branch */
  font-weight: var(--weight-semibold);
`;

const crumbSha = css`
  /* preview-crumb-sha */
  color: var(--text-secondary);
`;

const barActions = css`
  /* preview-bar-actions */
  margin-left: auto;
`;

const stage = css`
  /* preview-stage */
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
`;

const frame = css`
  /* preview-frame */
  flex: 1;
  width: 100%;
  border: 0;
`;

const waiting = css`
  /* preview-waiting */
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
`;

const waitingStatus = css`
  /* preview-waiting-status */
  margin: 0;
  color: var(--text-secondary);
`;

/** The bar's crumbs: product, project, branch and short sha, with the app's "›" separators. */
const Crumbs: FC<{ name: string; project: Project; build: Build; slug: string }> = ({
  name,
  project,
  build,
  slug,
}) => (
  <>
    <a class={crumbLink} href="/">
      {name}
    </a>
    <span class={crumbSeparator} aria-hidden="true">
      ›
    </span>
    <a class={crumbLink} href={`/projects/${slug}/builds`}>
      {project.name}
    </a>
    <span class={crumbSeparator} aria-hidden="true">
      ›
    </span>
    <span class={crumbBranch}>{build.gitBranch}</span>
    <code class={crumbSha}>{build.gitSha.slice(0, 7)}</code>
  </>
);

/**
 * Placeholder shown while a build's statics are not yet available.
 * It checks again on its own (pausable, capped; no meta refresh, WCAG 2.2.1) and reloads once
 * extraction lands and the route serves the live page. "Check again" works without JavaScript.
 */
export function renderStorybookPreparingPage(
  project: Project,
  build: Build,
  slug: string,
): RenderedContent {
  const name = getStore().ui.name ?? "StoryShelf";
  return (
    <PreviewDocument title={`${project.name} Storybook`}>
      <header class={bar}>
        <Crumbs name={name} project={project} build={build} slug={slug} />
      </header>
      <main class={waiting} data-preparing>
        <EmptyState
          headingLevel={1}
          title="Preparing preview"
          action={
            <VStack align="center">
              <p class={waitingStatus} id="prep-status" role="status" aria-live="polite">
                Preparing preview. This page checks again every {CHECK_EVERY_MS / 1000} seconds.
              </p>
              <HStack justify="center">
                <Button variant="secondary" size="sm" id="prep-toggle" hidden>
                  Pause automatic check
                </Button>
                <a href="">Check again</a>
                <a href={`/projects/${slug}/builds/${build.id}`}>View build status</a>
              </HStack>
            </VStack>
          }
        />
      </main>
      <InlineScript source={PREPARING_SCRIPT} />
    </PreviewDocument>
  );
}

/** Polls the same URL; reloads once the answer is no longer the Preparing page. Plain text only. */
const PREPARING_SCRIPT = `(function () {
  var status = document.getElementById("prep-status");
  var toggle = document.getElementById("prep-toggle");
  if (!status || !toggle || window.__ssPreparing) return;
  window.__ssPreparing = true;
  var left = ${CHECK_LIMIT};
  var paused = false;
  var timer = null;
  function say(text) { status.textContent = text; }
  function schedule() { if (!paused && left > 0) timer = setTimeout(check, ${CHECK_EVERY_MS}); }
  function check() {
    left -= 1;
    fetch(location.href, { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { return r.text(); })
      .then(function (t) {
        if (t.indexOf("data-preparing") === -1) { say("Ready. Loading the Storybook."); location.reload(); return; }
        if (left <= 0) { say("Still preparing. Automatic checks stopped; use Check again."); toggle.hidden = true; return; }
        schedule();
      })
      .catch(function () { if (left > 0) schedule(); else { say("Automatic checks stopped; use Check again."); toggle.hidden = true; } });
  }
  toggle.hidden = false;
  toggle.addEventListener("click", function () {
    paused = !paused;
    clearTimeout(timer);
    toggle.textContent = paused ? "Resume automatic check" : "Pause automatic check";
    say(paused ? "Automatic check paused." : "Preparing preview. Checking again shortly.");
    if (!paused) schedule();
  });
  schedule();
})();`;

/**
 * The copy button: copy the page's absolute link, then say so for a moment. The viewer has none of
 * the app shell, so this listener is its own, not the client bundle's.
 */
const COPY_LINK_SCRIPT = `document.addEventListener("click", function (e) {
  var button = e.target instanceof Element ? e.target.closest("[data-copy-url]") : null;
  if (!button || !navigator.clipboard) return;
  navigator.clipboard.writeText(location.origin + button.dataset.copyUrl).then(function () {
    button.textContent = "Copied!";
    setTimeout(function () { button.textContent = "Copy link"; }, 1500);
  }, function () {});
});`;

/** What a landing link asks the framed preview to open. */
export interface FramedStory {
  storyId?: string;
  viewMode?: "docs";
  /** `globals` and `args`, as `storyParams` (`routers/story-link.ts`) allowed them. */
  params?: readonly (readonly [string, string])[];
}

/**
 * Landing page for a published Storybook build. Presents the live Storybook
 * (via an iframe against the same build's statics) with the project chrome, so
 * the URL is shareable with designers/managers (ADR 0011). `story` is what `linkedStory` and
 * `storyParams` (`routers/story-link.ts`) accepted; the values are only encoded here, not checked again.
 */
export function renderStorybookPage(
  project: Project,
  build: Build,
  slug: string,
  story: FramedStory = {},
): RenderedContent {
  const name = getStore().ui.name ?? "StoryShelf";
  const iframeSrc = `./iframe.html${storyQuery("id", story)}`;
  const copyUrl = `/projects/${slug}/storybook/build/${build.id}/${storyQuery("storyId", story)}`;
  return (
    <PreviewDocument title={`${project.name} Storybook`}>
      <header class={bar}>
        <Crumbs name={name} project={project} build={build} slug={slug} />
        <span class={barActions}>
          <HStack>
            <Button
              variant="secondary"
              size="sm"
              href="./index.html"
              target="_blank"
              rel="noopener"
              title="Open full Storybook manager in new tab"
            >
              View full Storybook ↗
            </Button>
            <Button variant="secondary" size="sm" data-copy-url={copyUrl}>
              Copy link
            </Button>
          </HStack>
        </span>
      </header>
      <main class={stage}>
        <h1 class="visually-hidden">{project.name} Storybook</h1>
        <iframe class={frame} src={iframeSrc} title={`${project.name} Storybook`} />
      </main>
      <InlineScript source={COPY_LINK_SCRIPT} />
    </PreviewDocument>
  );
}

/** `?<idName>=…&viewMode=docs&globals=…&args=…`, or nothing when the link names none of them. */
function storyQuery(idName: "id" | "storyId", story: FramedStory): string {
  const { storyId, viewMode, params = [] } = story;
  const query = new URLSearchParams(storyId ? { [idName]: storyId } : {});
  if (storyId && viewMode === "docs") {
    query.set("viewMode", viewMode);
  }
  for (const [name, value] of params) {
    query.set(name, value);
  }
  return query.size > 0 ? `?${query.toString()}` : "";
}
