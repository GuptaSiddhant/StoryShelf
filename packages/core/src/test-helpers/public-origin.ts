/** The public origin tests resolve to. */
export const TEST_ORIGIN = "https://shelf.example.com";

/**
 * A `publicOrigin()` that always answers `origin`, for a job's deps (or `{ url }` of a resolver).
 * No argument is "no confirmed origin".
 */
export function publicOriginOf(origin?: string): () => Promise<string | undefined> {
  return async () => await Promise.resolve(origin);
}
