/**
 * Compressing files for `/content` (#1735): used only when `/dedup` lists `gzip`. The hash stays the
 * one of the original file; the server expands, checks it and stores the original bytes.
 */
import { extname } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

const gzipAsync = promisify(gzip);

/** Text-like files of a built Storybook; images, fonts and archives are compressed already. */
const COMPRESSIBLE = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".map",
  ".md",
  ".mjs",
  ".svg",
  ".txt",
  ".wasm",
  ".xml",
]);

/** Smaller files are not worth the gzip header and the CPU. */
const MIN_BYTES = 1024;

/** Files compressed at once: the size of Node's default thread pool. */
const CONCURRENCY = 4;

/** One file of a `/content` request, named by the hash of its original bytes. */
export interface ContentFile {
  hash: string;
  data: Buffer;
  /** Set when `data` is the compressed form. */
  encoding?: "gzip";
}

/** The file compressed, or as it is when its type or size, or the result, does not pay. */
export async function compressFile(rel: string, file: ContentFile): Promise<ContentFile> {
  if (!COMPRESSIBLE.has(extname(rel).toLowerCase()) || file.data.length < MIN_BYTES) {
    return file;
  }
  const data = await gzipAsync(file.data, { level: 6 });
  return data.length < file.data.length ? { hash: file.hash, data, encoding: "gzip" } : file;
}

/** {@link compressFile} over a batch, a few at a time, keeping its order. */
export async function compressFiles(
  files: readonly (ContentFile & { rel: string })[],
): Promise<ContentFile[]> {
  const out: ContentFile[] = [];
  for (let at = 0; at < files.length; at += CONCURRENCY) {
    // oxlint-disable-next-line no-await-in-loop -- a few at a time bounds the zlib memory
    const done = await Promise.all(
      files
        .slice(at, at + CONCURRENCY)
        .map(async ({ rel, ...file }) => await compressFile(rel, file)),
    );
    out.push(...done);
  }
  return out;
}
