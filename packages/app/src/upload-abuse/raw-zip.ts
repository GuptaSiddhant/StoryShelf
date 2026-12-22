/**
 * A test-only zip writer that writes exactly what it is given: any entry name (traversal, NUL,
 * backslash, duplicates), any Unix mode (a symlink entry) and a declared size that may lie. Zip
 * libraries clean names up, which is the opposite of what an abuse-case test needs.
 */
import { crc32, deflateRawSync } from "node:zlib";

/** One entry, written in the order given. */
export interface RawEntry {
  name: string;
  data?: Buffer;
  /** Unix mode stored in the external attributes (default a regular `0644` file). */
  mode?: number;
  /** Deflate the data instead of storing it. */
  deflate?: boolean;
  /** The uncompressed size written in both headers, instead of the real one. */
  declaredSize?: number;
}

const LOCAL = 0x04_03_4b_50;
const CENTRAL = 0x02_01_4b_50;
const END = 0x06_05_4b_50;
/** General purpose flag bit 11: names are UTF-8. */
const UTF8 = 0x08_00;
/** "Made by" Unix (3), version 2.0 (20), so readers honour the mode. */
const MADE_BY_UNIX = 0x03_14;
const VERSION = 20;
/** The Unix mode sits in the high 16 bits of the external attributes. */
const MODE_SHIFT = 0x1_00_00;
const REGULAR_FILE = 0o100_644;

/** A little-endian header field: its width in bytes and its value. */
type Field = readonly [bytes: 2 | 4, value: number];

function pack(fields: readonly Field[]): Buffer {
  const buffer = Buffer.alloc(fields.reduce((sum, [bytes]) => sum + bytes, 0));
  let at = 0;
  for (const [bytes, value] of fields) {
    at = bytes === 2 ? buffer.writeUInt16LE(value, at) : buffer.writeUInt32LE(value, at);
  }
  return buffer;
}

interface Sizes {
  crc: number;
  compressed: number;
  size: number;
  method: number;
}

/** The bytes of a zip holding `entries`. */
export function rawZip(entries: readonly RawEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const local = localOf(entry);
    centrals.push(centralOf(entry, offset));
    locals.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(centrals);
  return Buffer.concat([...locals, central, endOf(entries.length, central.length, offset)]);
}

/** The end-of-central-directory record. */
function endOf(count: number, centralLength: number, centralOffset: number): Buffer {
  return pack([
    [4, END],
    [2, 0],
    [2, 0],
    [2, count],
    [2, count],
    [4, centralLength],
    [4, centralOffset],
    [2, 0],
  ]);
}

function bodyOf(entry: RawEntry): { body: Buffer; sizes: Sizes } {
  const data = entry.data ?? Buffer.alloc(0);
  const body = entry.deflate === true ? deflateRawSync(data) : data;
  const sizes = {
    crc: crc32(data),
    compressed: body.length,
    size: entry.declaredSize ?? data.length,
    method: entry.deflate === true ? 8 : 0,
  };
  return { body, sizes };
}

/** CRC, compressed size and size, as both headers write them. */
const sizeFields = (sizes: Sizes): Field[] => [
  [4, sizes.crc],
  [4, sizes.compressed],
  [4, sizes.size],
];

function localOf(entry: RawEntry): Buffer {
  const name = Buffer.from(entry.name, "utf8");
  const { body, sizes } = bodyOf(entry);
  const header = pack([
    [4, LOCAL],
    [2, VERSION],
    [2, UTF8],
    [2, sizes.method],
    [2, 0],
    [2, 0],
    ...sizeFields(sizes),
    [2, name.length],
    [2, 0],
  ]);
  return Buffer.concat([header, name, body]);
}

function centralOf(entry: RawEntry, offset: number): Buffer {
  const name = Buffer.from(entry.name, "utf8");
  const { sizes } = bodyOf(entry);
  const header = pack([
    [4, CENTRAL],
    [2, MADE_BY_UNIX],
    [2, VERSION],
    [2, UTF8],
    [2, sizes.method],
    [2, 0],
    [2, 0],
    ...sizeFields(sizes),
    [2, name.length],
    [2, 0],
    [2, 0],
    [2, 0],
    [2, 0],
    [4, (entry.mode ?? REGULAR_FILE) * MODE_SHIFT],
    [4, offset],
  ]);
  return Buffer.concat([header, name]);
}
