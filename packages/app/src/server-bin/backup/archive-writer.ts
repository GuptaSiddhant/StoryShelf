/** Write a backup archive: the manifest, the database snapshot, then the stored objects. */
import { open, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { constants, createGzip } from "node:zlib";
import {
  DATABASE_ENTRY,
  encodeManifest,
  MANIFEST_MEMBER_BYTES,
  type BackupManifest,
  type ManifestFacts,
} from "./manifest.ts";
import { isStorageKey, printable, STORAGE_PREFIX } from "./storage-key.ts";
import { isGone, storageKeys } from "./storage-tree.ts";
import { tarEnd, tarFileHeader, tarPadding } from "./tar-format.ts";

/** What goes into an archive, and the part of the manifest that is known beforehand. */
export interface ArchiveInput {
  /** The database snapshot. */
  snapshot: string;
  /** The storage directory. */
  storage: string;
  /** Its top-level directories to archive. */
  directories: readonly string[];
  facts: Pick<BackupManifest, "createdAt" | "storyshelfVersion" | "schemaRelease">;
  /** Aborts the write. */
  signal?: AbortSignal;
}

/** What an archive holds. */
export interface ArchiveTotals {
  database: { bytes: number };
  storage: { files: number; bytes: number };
  /** Files that were listed and then removed before they could be read. */
  vanished: number;
}

/** How much of a file is in memory at once. */
const CHUNK_BYTES = 256 * 1024;

/**
 * One file as tar blocks. The header fixes its size, so a file that is shorter when read fails, and
 * one that grew is cut there (storage replaces files, it never changes them in place).
 */
async function* tarFile(handle: FileHandle, name: string): AsyncGenerator<Buffer, number> {
  const { size, mtimeMs } = await handle.stat();
  yield tarFileHeader({ name, size, mtimeMs });
  for (let read = 0; read < size;) {
    const chunk = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, size - read));
    // oxlint-disable-next-line no-await-in-loop -- one chunk in memory at a time
    const { bytesRead } = await handle.read(chunk);
    if (bytesRead === 0) throw new Error(`${name} changed while it was being read`);
    read += bytesRead;
    yield chunk.subarray(0, bytesRead);
  }
  yield tarPadding(size);
  return size;
}

/** Open a stored file, or `null` when it was removed since it was listed. */
async function openStored(storage: string, key: string): Promise<FileHandle | null> {
  if (!isStorageKey(key)) {
    throw new Error(`${printable(key)} has a name that no archive can hold. Rename or move it`);
  }
  try {
    return await open(join(storage, key), "r");
  } catch (error) {
    if (isGone(error)) return null;
    throw error;
  }
}

/** Every stored object as tar blocks, counted into `totals`. */
async function* storageBlocks(input: ArchiveInput, totals: ArchiveTotals): AsyncGenerator<Buffer> {
  for (const directory of input.directories) {
    // oxlint-disable-next-line no-await-in-loop -- one stream: files follow each other
    for await (const key of storageKeys(input.storage, directory)) {
      const handle = await openStored(input.storage, key);
      if (handle === null) {
        totals.vanished += 1;
        continue;
      }
      try {
        totals.storage.bytes += yield* tarFile(handle, `${STORAGE_PREFIX}${key}`);
        totals.storage.files += 1;
      } finally {
        await handle.close();
      }
    }
  }
}

/** Everything after the manifest. The database comes first, as it was taken first. */
async function* archiveBlocks(input: ArchiveInput, totals: ArchiveTotals): AsyncGenerator<Buffer> {
  const snapshot = await open(input.snapshot, "r");
  try {
    totals.database.bytes = yield* tarFile(snapshot, DATABASE_ENTRY);
  } finally {
    await snapshot.close();
  }
  yield* storageBlocks(input, totals);
  yield tarEnd();
}

/** Replace the placeholder at the start of the finished file with the real manifest. */
async function finishManifest(file: FileHandle, facts: ManifestFacts): Promise<void> {
  const member = encodeManifest(facts);
  // The body starts right after it: another length would overwrite the archive's contents.
  if (member.length !== MANIFEST_MEMBER_BYTES) throw new Error("The backup manifest changed size");
  const { bytesWritten } = await file.write(member, 0, member.length, 0);
  if (bytesWritten !== member.length) throw new Error("The backup manifest was not fully written");
}

/**
 * Write the archive to `target`, a new file only its owner can read, streaming every file. The
 * manifest says `complete` only once all the rest is in the file, and the file is flushed to disk
 * before this resolves.
 */
export async function writeArchive(target: string, input: ArchiveInput): Promise<ArchiveTotals> {
  const totals: ArchiveTotals = {
    database: { bytes: 0 },
    storage: { files: 0, bytes: 0 },
    vanished: 0,
  };
  const { database, storage } = totals;
  const file = await open(target, "wx", 0o600);
  try {
    await file.writeFile(encodeManifest({ ...input.facts, complete: false, database, storage }));
    await pipeline(
      Readable.from(archiveBlocks(input, totals), { objectMode: false }),
      // Most bytes are PNGs, which do not shrink; the fastest level leaves the server its CPU.
      createGzip({ level: constants.Z_BEST_SPEED }),
      async (compressed: AsyncIterable<Buffer>) => {
        // Appends after the placeholder: `writeFile` on a handle goes on where the last one ended.
        for await (const chunk of compressed) await file.writeFile(chunk);
      },
      { signal: input.signal },
    );
    await finishManifest(file, { ...input.facts, complete: true, database, storage });
    await file.sync();
  } finally {
    await file.close();
  }
  return totals;
}
