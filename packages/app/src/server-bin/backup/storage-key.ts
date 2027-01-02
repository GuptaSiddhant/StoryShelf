/** Which stored files an archive can hold: one rule for writing and for reading. */

/** The prefix of every stored object in the archive; the rest of the name is its storage key. */
export const STORAGE_PREFIX = "storage/";

/** A name as it is safe to print: a hostile one could carry terminal control codes. */
export function printable(name: string): string {
  return JSON.stringify(name.length > 200 ? `${name.slice(0, 200)}…` : name);
}

/** Separators and drive letters of other systems, and control characters. No storage key has them. */
const FORBIDDEN = /[\\\p{Cc}]|(?:^|\/)[A-Za-z]:/u;

/** Whether `key` is a plain relative path below a top-level directory that a backup takes from. */
export function isStorageKey(key: string): boolean {
  const parts = key.split("/");
  return (
    parts.length > 1 &&
    parts.every((part) => part !== "" && part !== "." && part !== "..") &&
    !key.startsWith(".") &&
    parts[0] !== "lost+found" &&
    !FORBIDDEN.test(key)
  );
}

/**
 * The storage key an archive entry names. Refuses a name that is absolute, leaves the storage
 * directory, or is at a place a backup never takes from.
 */
export function storageKeyOf(name: string): string {
  const key = name.slice(STORAGE_PREFIX.length);
  if (!name.startsWith(STORAGE_PREFIX) || !isStorageKey(key)) {
    throw new Error(`The archive holds ${printable(name)}, which is not a place for stored files`);
  }
  return key;
}
