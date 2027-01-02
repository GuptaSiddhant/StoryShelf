/**
 * The first entry of a backup archive: what is in it, and proof that it was finished.
 *
 * It comes first, so a reader can refuse an archive or judge its age without unpacking it, yet its
 * totals are known only at the end. So it is a gzip member of its own with a fixed length
 * (uncompressed, padded with spaces): a placeholder with `complete: false` is written first, and the
 * real manifest overwrites it once everything else is in the file. Gzip members concatenate, so the
 * archive stays an ordinary `.tar.gz`.
 */
import { open } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import { TAR_BLOCK, tarFileHeader } from "./tar-format.ts";

/** The manifest's name in the archive. */
export const MANIFEST_ENTRY = "manifest.json";
/** The database snapshot's name in the archive. */
export const DATABASE_ENTRY = "database.sqlite";
/** The prefix of every stored object in the archive; the rest of the name is its storage key. */
export const STORAGE_PREFIX = "storage/";

const FORMAT = "storyshelf-backup";
const FORMAT_VERSION = 1;
/** The manifest's size in the archive, padding included. */
export const MANIFEST_BYTES = 8 * TAR_BLOCK;

/** What a backup archive says about itself. */
export interface BackupManifest {
  format: typeof FORMAT;
  /** Raised when an older release could not read the archive. */
  formatVersion: number;
  /** False until the whole archive was written. */
  complete: boolean;
  /** When the backup started (ISO-8601). */
  createdAt: string;
  /** The release that wrote the archive. */
  storyshelfVersion: string;
  /** The release that last migrated the database (ADR 0053); `null` when it recorded none. */
  schemaRelease: string | null;
  database: { bytes: number };
  storage: { files: number; bytes: number };
}

/** What a backup fills in; the format fields are this module's. */
export type ManifestFacts = Omit<BackupManifest, "format" | "formatVersion">;

/** The manifest as the archive's first gzip member. Every manifest has the same length. */
export function encodeManifest(facts: ManifestFacts): Buffer {
  const manifest: BackupManifest = { format: FORMAT, formatVersion: FORMAT_VERSION, ...facts };
  const body = Buffer.alloc(MANIFEST_BYTES, " ");
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  if (Buffer.byteLength(text) > MANIFEST_BYTES) throw new Error("The backup manifest is too long");
  body.write(text);
  const header = tarFileHeader({
    name: MANIFEST_ENTRY,
    size: MANIFEST_BYTES,
    mtimeMs: Date.parse(facts.createdAt),
  });
  return gzipSync(Buffer.concat([header, body]), { level: 0 });
}

/** The manifest's place in the archive file: its first bytes, always this many. */
export const MANIFEST_MEMBER_BYTES = encodeManifest({
  complete: false,
  createdAt: new Date(0).toISOString(),
  storyshelfVersion: "0.0.0",
  schemaRelease: null,
  database: { bytes: 0 },
  storage: { files: 0, bytes: 0 },
}).length;

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function hasFacts(value: Partial<BackupManifest>): boolean {
  return (
    typeof value.complete === "boolean" &&
    typeof value.createdAt === "string" &&
    typeof value.storyshelfVersion === "string" &&
    (value.schemaRelease === null || typeof value.schemaRelease === "string") &&
    isCount(value.database?.bytes) &&
    isCount(value.storage?.files) &&
    isCount(value.storage.bytes)
  );
}

/** The manifest in `text`, checked field by field; throws when it is not one this release reads. */
export function parseManifest(text: string): BackupManifest {
  const value = JSON.parse(text) as Partial<BackupManifest> | null;
  if (value?.format !== FORMAT) throw new Error("not a StoryShelf backup");
  if (value.formatVersion !== FORMAT_VERSION) {
    throw new Error(`backup format ${String(value.formatVersion)} is not supported`);
  }
  if (!hasFacts(value)) throw new Error("the backup manifest is damaged");
  return value as BackupManifest;
}

/** Read up to `length` bytes from the start of `file`. */
async function readStart(file: string, length: number): Promise<Buffer> {
  const handle = await open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * The manifest of the archive at `file`, from its first few kilobytes. Throws when the file is not a
 * StoryShelf backup. The caller judges `complete`.
 */
export async function readArchiveManifest(file: string): Promise<BackupManifest> {
  const start = await readStart(file, MANIFEST_MEMBER_BYTES);
  let tar: Buffer;
  try {
    tar = gunzipSync(start, { maxOutputLength: TAR_BLOCK + MANIFEST_BYTES });
  } catch {
    throw new Error("not a StoryShelf backup");
  }
  const named = tar.toString("latin1", 0, MANIFEST_ENTRY.length + 1) === `${MANIFEST_ENTRY}\0`;
  if (!named) throw new Error("not a StoryShelf backup");
  return parseManifest(tar.toString("utf8", TAR_BLOCK));
}
