/**
 * Compressed files in a `/content` upload (#1735). The `/dedup` answer lists the encodings the
 * server accepts; a client may then send a file compressed, under the field name `gzip:<hash>`
 * instead of `<hash>`. The hash is that of the original bytes, which are what gets stored.
 */
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

/** Encodings `/content` accepts, as `/dedup` announces them. */
export const CONTENT_ENCODINGS = ["gzip"] as const;

/** What marks a compressed part: a hash is hex only, so no plain field name starts with it. */
export const GZIP_PREFIX = "gzip:";

/**
 * Most bytes the compressed files of one request may expand to. A compressed body's size says little
 * about what it expands to, so expansion has its own cap. The CLI compresses only files up to its
 * 16 MiB batch, so a request of its own stays well below.
 */
export const MAX_EXPANDED_BYTES = 64 * 1024 * 1024;

const gunzipAsync = promisify(gunzip);

/** Why a compressed part was refused: past the limit, or not a whole gzip stream. */
export class GzipPartError extends Error {
  override readonly name = "GzipPartError";
  readonly reason: "too-large" | "bad-gzip";

  constructor(reason: "too-large" | "bad-gzip") {
    super(reason);
    this.reason = reason;
  }
}

function codeOf(error: unknown): string {
  return error instanceof Error && "code" in error ? String(error.code) : "";
}

/** Expand a gzip part, stopping (not finishing) once more than `maxBytes` come out. */
export async function expandGzip(data: Buffer, maxBytes: number): Promise<Buffer> {
  try {
    // zlib refuses a limit of 0, and an empty budget still has to admit an empty file.
    const expanded = await gunzipAsync(data, { maxOutputLength: Math.max(maxBytes, 1) });
    if (expanded.length > maxBytes) throw new GzipPartError("too-large");
    return expanded;
  } catch (error) {
    const code = codeOf(error);
    if (code === "ERR_BUFFER_TOO_LARGE") throw new GzipPartError("too-large");
    if (code.startsWith("Z_")) throw new GzipPartError("bad-gzip");
    throw error;
  }
}
