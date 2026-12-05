/**
 * Let a timer stop holding the process open. Node's timers have `unref`; a Cloudflare Worker's
 * `setTimeout` (a hosting-only host, ADR 0050) can return a plain number, so the method is optional
 * at runtime whatever the Node types say.
 */
export function unrefTimer(handle: unknown): void {
  if (hasUnref(handle)) {
    handle.unref();
  }
}

function hasUnref(handle: unknown): handle is { unref: () => void } {
  return (
    typeof handle === "object" &&
    handle !== null &&
    "unref" in handle &&
    typeof handle.unref === "function"
  );
}
