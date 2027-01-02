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

/** A change whose earlier environment was never recorded: unknown, so never a mismatch. */
const UNKNOWN_CHANGE_PREFIX = '{"changed":["unknown"';

/**
 * Whether a snapshot row is an environment mismatch (ADR 0038): a build that is not a default-branch
 * build was compared with a baseline from a known different capture environment.
 */
export function isMismatchRow(
  snapshot: { envChange?: string | null | undefined },
  build: { isDefault?: boolean | undefined },
): boolean {
  return (
    build.isDefault === false &&
    snapshot.envChange?.startsWith(KNOWN_CHANGE_PREFIX) === true &&
    !snapshot.envChange.startsWith(UNKNOWN_CHANGE_PREFIX)
  );
}
