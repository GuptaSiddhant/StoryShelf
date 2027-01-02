import { readFile, stat } from "node:fs/promises";
/**
 * File-by-file upload (`/dedup`, `/content`, `/manifest`): stores a build's files content-addressed
 * and needs no zip extraction on the server, so it publishes on any host, serverless included.
 * `upload` uses it by default, and also when the server refuses a zip over its inline limit.
 */
import { join, resolve } from "node:path";
import { RequestError, type createClient } from "../client.ts";
import { describeFileProgress } from "../output.ts";
import { compressFiles, type ContentFile } from "./compress.ts";
import { hashFiles, walkFiles, type HashedFile } from "./dedup.ts";

/** Progress sink for callers that show none. */
function noProgress(): void {
  // nothing to show
}

/** Files sent in one `/content` request. */
const BATCH_FILES = 50;
/** Bytes sent in one `/content` request (a single larger file goes alone). */
const BATCH_BYTES = 16 * 1024 * 1024;
/** Hashes asked about in one `/dedup` request. */
const DEDUP_CHUNK = 5000;

/** File count and total bytes of a build directory (for the summary and zip progress). */
export async function measureBuild(
  cwd: string,
  buildDir: string,
): Promise<{ files: number; bytes: number }> {
  const root = resolve(cwd, buildDir);
  const files = await walkFiles(cwd, buildDir);
  const sizes = await Promise.all(files.map(async (rel) => (await stat(join(root, rel))).size));
  return { files: files.length, bytes: sizes.reduce((sum, size) => sum + size, 0) };
}

/** What the server answers a zip it cannot extract inline and cannot hand to a job. */
export function isOverInlineLimit(error: unknown): boolean {
  return error instanceof RequestError && error.status === 413 && error.message.includes("/dedup");
}

/** The server has no hash routes (an older release): nothing was sent, so a zip upload can follow. */
export class HashRoutesMissingError extends Error {
  override readonly name = "HashRoutesMissingError";
}

/** Where a build's files are and which build they belong to. */
export interface FileUploadTarget {
  slug: string;
  buildId: string;
  cwd: string;
  buildDir: string;
}

/** Upload every file of the build directory the server lacks, then post the manifest. */
export async function uploadFileByFile(
  client: ReturnType<typeof createClient>,
  target: FileUploadTarget,
  log: (line: string) => void,
  progress: (text: string) => void = noProgress,
): Promise<void> {
  const files = await hashFiles(
    target.cwd,
    target.buildDir,
    await walkFiles(target.cwd, target.buildDir),
  );
  const { needed, gzip } = await neededHashes(client, target, files).catch((error: unknown) => {
    if (error instanceof RequestError && error.status === 404) {
      throw new HashRoutesMissingError("The server has no /dedup route", { cause: error });
    }
    throw error;
  });
  const toSend = firstFileOfEach(files, needed);
  log(`Uploading ${toSend.length} of ${files.length} files (the server has the rest)`);
  await sendAll(client, { ...target, gzip }, toSend, progress);
  await client.projects.builds.postManifest(target.slug, target.buildId, files);
}

/** The build's files and whether the server takes them compressed. */
type SendTarget = FileUploadTarget & { gzip: boolean };

/** Send the files in batches, reporting `sent/total files` after each. */
async function sendAll(
  client: ReturnType<typeof createClient>,
  target: SendTarget,
  toSend: HashedFile[],
  progress: (text: string) => void,
): Promise<void> {
  let sent = 0;
  let gzip = target.gzip;
  progress(describeFileProgress(sent, toSend.length));
  for (const batch of batches(toSend)) {
    // oxlint-disable-next-line no-await-in-loop -- batches go one after another to bound memory
    gzip = await sendBatch(client, { ...target, gzip }, batch);
    sent += batch.length;
    progress(describeFileProgress(sent, toSend.length));
  }
}

async function neededHashes(
  client: ReturnType<typeof createClient>,
  target: FileUploadTarget,
  files: HashedFile[],
): Promise<{ needed: Set<string>; gzip: boolean }> {
  const unique = [...new Set(files.map((file) => file.hash))];
  const needed = new Set<string>();
  let gzip = false;
  for (let at = 0; at < unique.length; at += DEDUP_CHUNK) {
    // oxlint-disable-next-line no-await-in-loop -- sequential chunks keep the request size bounded
    const answer = await client.projects.builds.dedup(
      target.slug,
      target.buildId,
      unique.slice(at, at + DEDUP_CHUNK),
    );
    for (const hash of answer.needed) {
      needed.add(hash);
    }
    gzip = answer.encodings?.includes("gzip") ?? false;
  }
  return { needed, gzip };
}

/** One file per needed hash (identical files are sent once). */
function firstFileOfEach(files: HashedFile[], needed: Set<string>): HashedFile[] {
  const seen = new Set<string>();
  return files.filter((file) => {
    if (!needed.has(file.hash) || seen.has(file.hash)) {
      return false;
    }
    seen.add(file.hash);
    return true;
  });
}

/** Split into requests of at most {@link BATCH_FILES} files and {@link BATCH_BYTES} bytes (one big file goes alone). */
function batches(files: HashedFile[]): HashedFile[][] {
  const out: HashedFile[][] = [];
  for (const file of files) {
    const last = out.at(-1);
    if (last && fitsBatch(last, file)) {
      last.push(file);
    } else {
      out.push([file]);
    }
  }
  return out;
}

function fitsBatch(batch: HashedFile[], file: HashedFile): boolean {
  const bytes = batch.reduce((sum, member) => sum + member.size, 0);
  return batch.length < BATCH_FILES && bytes + file.size <= BATCH_BYTES;
}

/** Send one batch; answers whether to go on compressing. */
async function sendBatch(
  client: ReturnType<typeof createClient>,
  target: SendTarget,
  batch: HashedFile[],
): Promise<boolean> {
  const root = resolve(target.cwd, target.buildDir);
  const files = await Promise.all(
    batch.map(async ({ rel, hash }) => ({ rel, hash, data: await readFile(join(root, rel)) })),
  );
  // A file over the batch size travels alone and plain: the server limits what one request expands to.
  const compress = target.gzip && batch.every((file) => file.size <= BATCH_BYTES);
  const plain = files.map(({ hash, data }) => ({ hash, data }));
  const content = compress ? await compressFiles(files) : plain;
  const refused = await sendContent(client, target, content, plain);
  return target.gzip && !refused;
}

/** Send the request; true when its compressed form was refused and it went again plain. */
async function sendContent(
  client: ReturnType<typeof createClient>,
  target: FileUploadTarget,
  content: ContentFile[],
  plain: ContentFile[],
): Promise<boolean> {
  try {
    await client.projects.builds.uploadContent(target.slug, target.buildId, content);
    return false;
  } catch (error) {
    if (!isRefusedCompression(error, content)) throw error;
    // In a rolling deploy `/dedup` may be answered by a new copy and `/content` by an old one.
    await client.projects.builds.uploadContent(target.slug, target.buildId, plain);
    return true;
  }
}

/** A 400 for a request with compressed files: the server that got it may not read them. */
function isRefusedCompression(error: unknown, content: readonly ContentFile[]): boolean {
  return (
    error instanceof RequestError &&
    error.status === 400 &&
    content.some((file) => file.encoding !== undefined)
  );
}
