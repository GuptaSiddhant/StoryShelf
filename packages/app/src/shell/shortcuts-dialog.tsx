import type { HtmlEscapedString } from "hono/utils/html";
import { Button, Kbd } from "../ui/components.tsx";
import { shortcutsDialog } from "../ui/styles/review-layout.ts";
const SHORTCUTS: { keys: string[]; action: string }[] = [
  { keys: ["j", "→"], action: "Next snapshot" },
  { keys: ["k", "←"], action: "Previous snapshot" },
  { keys: ["[", "]"], action: "Previous / next browser of this story" },
  { keys: ["a"], action: "Approve (all browsers of the story and mode)" },
  { keys: ["r"], action: "Reject" },
  { keys: ["1", "–", "5"], action: "Side by side, swipe, onion skin, diff, flip" },
  { keys: ["f"], action: "Cycle zoom (fit, 100%, 200%, 400%)" },
  { keys: ["+", "–"], action: "Zoom in / out" },
  { keys: ["t"], action: "Flip baseline / current" },
  { keys: ["?"], action: "Show this help" },
];

/**
 * Native dialog listing the review page's keyboard shortcuts. The shell renders it on every page:
 * the help menu opens it (`[data-shortcuts-open]`), and `?` opens it on the review page.
 */
export function ShortcutsDialog(): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <dialog class={shortcutsDialog} data-shortcuts aria-labelledby="shortcuts-title">
      <h2 id="shortcuts-title">Keyboard shortcuts</h2>
      <p class="muted">On the build review page.</p>
      <dl>
        {SHORTCUTS.map((item) => (
          <>
            <dt>
              <Kbd keys={item.keys} />
            </dt>
            <dd>{item.action}</dd>
          </>
        ))}
      </dl>
      <form method="dialog">
        <Button variant="secondary" size="sm" type="submit">
          Close
        </Button>
      </form>
    </dialog>
  );
}
