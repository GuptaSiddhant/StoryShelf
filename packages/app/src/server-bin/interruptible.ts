import { onShutdownSignals } from "../node/signals.ts";

/** Run `fn` with a signal that SIGINT or SIGTERM aborts, so it can clean up before the exit. */
export async function interruptible<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const release = onShutdownSignals((name) => {
    controller.abort(new Error(`interrupted by ${name}`));
  });
  try {
    return await fn(controller.signal);
  } catch (error) {
    // A stream reports an abort as its own error; the reason says more.
    if ((error as Error).name === "AbortError") controller.signal.throwIfAborted();
    throw error;
  } finally {
    release();
  }
}
