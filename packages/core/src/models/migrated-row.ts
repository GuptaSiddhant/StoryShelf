/** Start of `env_change` when a component is known to have changed (`changed` is its first key). */
export const KNOWN_CHANGE_PREFIX = '{"changed":["';

/**
 * Whether a snapshot row is an environment migration (ADR 0038): a known change of the capture
 * environment on a default-branch build. On any other branch the change is compared for review.
 */
export function isMigratedRow(
  snapshot: { envChange?: string | null | undefined },
  build: { isDefault?: boolean | undefined },
): boolean {
  return build.isDefault === true && snapshot.envChange?.startsWith(KNOWN_CHANGE_PREFIX) === true;
}
