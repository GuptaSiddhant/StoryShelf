/**
 * Read the tar format `tar-format.ts` writes, and nothing more. An archive is hostile input: a link,
 * a device, a directory entry or an unknown extension is refused rather than skipped, because this
 * command never writes one and a reader that guesses can be led outside its directory.
 */
import { printable } from "./storage-key.ts";
import { PAX_FILE_NAME, TAR_BLOCK } from "./tar-format.ts";

/** One file of the archive. Its contents must be read to the end before the next one. */
export interface TarEntry {
  name: string;
  size: number;
  contents: AsyncIterable<Buffer>;
}

/** Larger than any path a file system takes; a pax header is held in memory. */
const MAX_PAX_BYTES = 64 * 1024;

function damaged(why: string): Error {
  return new Error(`The archive is damaged: ${why}`);
}

/** Takes exact amounts from a stream of chunks of any size. */
class ByteReader {
  readonly #chunks: AsyncIterator<Buffer>;
  #rest: Buffer = Buffer.alloc(0);

  constructor(source: AsyncIterable<Buffer>) {
    this.#chunks = source[Symbol.asyncIterator]();
  }

  /** The next piece, at most `max` bytes and never empty; `null` at the end. */
  async next(max: number): Promise<Buffer | null> {
    while (this.#rest.length === 0) {
      // oxlint-disable-next-line no-await-in-loop -- a stream is read in order
      const result = await this.#chunks.next();
      if (result.done === true) return null;
      this.#rest = result.value;
    }
    const piece = this.#rest.subarray(0, max);
    this.#rest = this.#rest.subarray(piece.length);
    return piece;
  }

  /** The next `size` bytes, piece by piece. */
  async *stream(size: number): AsyncGenerator<Buffer> {
    for (let left = size; left > 0;) {
      // oxlint-disable-next-line no-await-in-loop -- as above
      const piece = await this.next(left);
      if (piece === null) throw damaged("it ends too early");
      left -= piece.length;
      yield piece;
    }
  }

  /** The next `size` bytes together. */
  async take(size: number): Promise<Buffer> {
    const pieces: Buffer[] = [];
    for await (const piece of this.stream(size)) pieces.push(piece);
    return Buffer.concat(pieces);
  }
}

/** A NUL-terminated header field as text. */
function text(block: Buffer, start: number, length: number): string {
  const field = block.toString("latin1", start, start + length);
  const end = field.indexOf("\0");
  return end === -1 ? field : field.slice(0, end);
}

function octal(block: Buffer, start: number, length: number): number {
  const digits = text(block, start, length).trim();
  if (!/^[0-7]+$/u.test(digits)) throw damaged("a header has no valid number");
  return Number.parseInt(digits, 8);
}

interface Header {
  name: string;
  size: number;
  type: string;
}

/** Parse a header block whose checksum holds. */
function parseHeader(block: Buffer): Header {
  const unsigned = Buffer.from(block).fill(" ", 148, 156);
  let sum = 0;
  for (const byte of unsigned) sum += byte;
  if (octal(block, 148, 8) !== sum) throw damaged("a header does not match its checksum");
  return { name: text(block, 0, 100), size: octal(block, 124, 12), type: text(block, 156, 1) };
}

/** What a pax header says; only the two records this command writes are known. */
interface PaxRecords {
  path?: string;
  size?: number;
}

/** Add one record, `<key>=<value>\n`, to what the header said before it. */
function addRecord(found: PaxRecords, record: string): void {
  const [, key, value] = /^(?<key>path|size)=(?<value>.+)\n$/su.exec(record) ?? [];
  if (value === undefined || (key === "size" && !/^\d+$/u.test(value))) {
    throw damaged("it has a header this command does not write");
  }
  if (found[key as keyof PaxRecords] !== undefined) throw damaged("a header says one thing twice");
  if (key === "path") found.path = value;
  else found.size = Number(value);
}

/** The records of a pax header, each `<length> <key>=<value>\n`. */
function parsePax(body: Buffer): PaxRecords {
  const found: PaxRecords = {};
  for (let at = 0; at < body.length;) {
    const match = /^(?<length>\d{1,6}) /u.exec(body.toString("latin1", at, at + 8));
    const length = Number(match?.groups?.["length"]);
    addRecord(found, body.toString("utf8", at + (match?.[0].length ?? 0), at + length));
    at += length;
  }
  return found;
}

/**
 * Apply a pax header to the classic one after it. The writer leaves a fixed value where pax has the
 * real one; anything else there means that two readers could see two different files.
 */
function applyPax(file: Header, pax: PaxRecords): Header {
  const agrees =
    (pax.path === undefined || file.name === PAX_FILE_NAME) &&
    (pax.size === undefined || file.size === 0);
  if (!agrees) throw damaged("two headers of a file disagree");
  return { ...file, name: pax.path ?? file.name, size: pax.size ?? file.size };
}

/** The header of the next file, with its pax header applied; `null` at the end marker. */
async function nextHeader(reader: ByteReader): Promise<Header | null> {
  const block = await reader.take(TAR_BLOCK);
  if (block.every((byte) => byte === 0)) return null;
  const header = parseHeader(block);
  if (header.type !== "x") return header;
  if (header.size > MAX_PAX_BYTES) throw damaged("a header is too long");
  const pax = parsePax(await reader.take(header.size));
  await reader.take(paddingOf(header.size));
  return applyPax(parseHeader(await reader.take(TAR_BLOCK)), pax);
}

function paddingOf(size: number): number {
  return (TAR_BLOCK - (size % TAR_BLOCK)) % TAR_BLOCK;
}

/** Throw unless the second empty block follows the first, and then nothing. */
async function expectEnd(reader: ByteReader): Promise<void> {
  const block = await reader.take(TAR_BLOCK);
  if (!block.every((byte) => byte === 0) || (await reader.next(1)) !== null) {
    throw damaged("it goes on after its end");
  }
}

/**
 * The files of the tar stream `source`, in order. Throws when the stream ends before the end marker,
 * or holds anything but regular files. Reads to the very end, so gzip checks its own checksum.
 */
export async function* readTar(source: AsyncIterable<Buffer>): AsyncGenerator<TarEntry> {
  const reader = new ByteReader(source);
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- a stream is read in order
    const header = await nextHeader(reader);
    if (header === null) break;
    const { name, size, type } = header;
    if (type !== "0")
      throw new Error(`The archive holds ${printable(name)}, which is not a regular file`);
    if (!Number.isSafeInteger(size)) throw damaged("a file has no valid size");
    yield { name, size, contents: reader.stream(size) };
    // oxlint-disable-next-line no-await-in-loop -- as above
    await reader.take(paddingOf(size));
  }
  await expectEnd(reader);
}
