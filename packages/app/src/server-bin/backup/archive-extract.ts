/** Unpack a backup archive into empty staging directories, checking everything it claims. */
import { createReadStream } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import {
  DATABASE_ENTRY,
  MANIFEST_BYTES,
  MANIFEST_ENTRY,
  parseManifest,
  STORAGE_PREFIX,
  type BackupManifest,
} from "./manifest.ts";
import { readTar, type TarEntry } from "./tar-reader.ts";

/** Where to unpack. Nothing outside is written. */
export interface Staging {
  /** The database file to create. */
  database: string;
  /** An existing, empty directory for the stored objects. */
  storage: string;
}

/**
 * The storage key an entry names. Refuses a name that is not a plain path below a top-level storage
 * directory: absolute, with `..`, `.` or empty parts, or at a place a backup never takes from.
 */
export function storageKeyOf(name: string): string {
  const key = name.slice(STORAGE_PREFIX.length);
  const parts = key.split("/");
  const plain = parts.every((part) => part !== "" && part !== "." && part !== "..");
  const portable = !key.includes("\0") && (sep === "/" || !/[\\:]/u.test(key));
  const stored = parts.length > 1 && !key.startsWith(".") && parts[0] !== "lost+found";
  if (!name.startsWith(STORAGE_PREFIX) || !plain || !portable || !stored) {
    throw new Error(`The archive holds "${name}", which is not a place for stored files`);
  }
  return key;
}

/** Write an entry to a new file; one that exists is an entry listed twice. Returns when it is closed. */
async function writeEntry(entry: TarEntry, path: string, mode?: number): Promise<void> {
  const file = await open(path, "wx", mode);
  try {
    for await (const chunk of entry.contents) await file.writeFile(chunk);
    if (mode !== undefined) await file.sync();
  } finally {
    await file.close();
  }
}

async function readManifestEntry(entry: TarEntry | undefined): Promise<BackupManifest> {
  if (entry?.name !== MANIFEST_ENTRY || entry.size !== MANIFEST_BYTES) {
    throw new Error("not a StoryShelf backup");
  }
  const pieces: Buffer[] = [];
  for await (const chunk of entry.contents) pieces.push(Buffer.from(chunk));
  const manifest = parseManifest(Buffer.concat(pieces).toString("utf8"));
  if (!manifest.complete) throw new Error("The archive was never finished");
  return manifest;
}

function mismatch(what: string): Error {
  return new Error(`The archive does not match its manifest: ${what}`);
}

async function extractStored(entry: TarEntry, storage: string): Promise<void> {
  const path = join(storage, storageKeyOf(entry.name));
  await mkdir(dirname(path), { recursive: true });
  await writeEntry(entry, path);
}

/** Unpack the stored objects, stopping as soon as there is more than the manifest says. */
async function extractStorage(
  entries: AsyncGenerator<TarEntry>,
  storage: string,
  expected: BackupManifest["storage"],
): Promise<void> {
  const found = { files: 0, bytes: 0 };
  for await (const entry of entries) {
    found.files += 1;
    found.bytes += entry.size;
    if (found.files > expected.files || found.bytes > expected.bytes) {
      throw mismatch("it holds more stored files");
    }
    await extractStored(entry, storage);
  }
  if (found.files !== expected.files || found.bytes !== expected.bytes) {
    throw mismatch("stored files are missing");
  }
}

/** The next entry; `undefined` at the end. */
async function nextEntry(entries: AsyncGenerator<TarEntry>): Promise<TarEntry | undefined> {
  const result = await entries.next();
  return result.done === true ? undefined : result.value;
}

async function extract(source: AsyncIterable<Buffer>, staging: Staging): Promise<BackupManifest> {
  const entries = readTar(source);
  const manifest = await readManifestEntry(await nextEntry(entries));
  const database = await nextEntry(entries);
  if (database?.name !== DATABASE_ENTRY || database.size !== manifest.database.bytes) {
    throw mismatch("the database is missing or has another size");
  }
  await writeEntry(database, staging.database, 0o600);
  await extractStorage(entries, staging.storage, manifest.storage);
  return manifest;
}

/**
 * Unpack the archive at `file` into `staging`, one chunk at a time. Resolves only when the archive is
 * whole: its end is there, gzip's checksum holds, and its contents are exactly what the manifest
 * says. Otherwise it throws, and the caller discards the staging directories.
 */
export async function extractArchive(
  file: string,
  staging: Staging,
  signal?: AbortSignal,
): Promise<BackupManifest> {
  const result: { manifest?: BackupManifest } = {};
  await pipeline(
    createReadStream(file),
    createGunzip(),
    async (source: AsyncIterable<Buffer>) => {
      result.manifest = await extract(source, staging);
    },
    { signal },
  );
  if (result.manifest === undefined) throw new Error("not a StoryShelf backup");
  return result.manifest;
}
