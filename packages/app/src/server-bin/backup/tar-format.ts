/**
 * The part of the tar format a backup archive uses: regular files, with a pax header for what the
 * classic header cannot hold (a name that is long or not ASCII, a size of 8 GiB or more). Written
 * here because Node has gzip but no tar, and a backup should not need a dependency for 512-byte
 * headers. Any `tar` reads the result.
 */

/** The unit of a tar file: headers and padded contents are multiples of it. */
export const TAR_BLOCK = 512;

/** What a header says about the file after it. */
export interface TarFile {
  name: string;
  size: number;
  mtimeMs: number;
}

/** What the classic header is called when the pax header before it has the real name. */
export const PAX_FILE_NAME = "pax-file";

const NAME_BYTES = 100;
const MAX_CLASSIC_SIZE = 0o77777777777;
const ASCII = /^[\u0020-\u007E]+$/u;

/** `value` as zero-padded octal digits that fill `length` bytes, the last of them NUL. */
function octal(value: number, length: number): string {
  return `${value.toString(8).padStart(length - 1, "0")}\0`;
}

/** One classic (ustar) header block. */
function headerBlock(file: TarFile, type: "0" | "x"): Buffer {
  const block = Buffer.alloc(TAR_BLOCK);
  block.write(file.name, 0, NAME_BYTES, "latin1");
  const mtime = Math.max(0, Math.floor(file.mtimeMs / 1000));
  // mode, uid, gid, size, mtime, then eight spaces where the checksum goes, then the type.
  const fields = [octal(0o600, 8), octal(0, 8), octal(0, 8), octal(file.size, 12)];
  block.write(`${fields.join("")}${octal(mtime, 12)}${" ".repeat(8)}${type}`, 100, "latin1");
  block.write("ustar\u000000", 257, "latin1");
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "latin1");
  return block;
}

/** A pax record, `<length> <key>=<value>\n`, whose length counts its own digits. */
function paxRecord(key: string, value: string): string {
  const rest = Buffer.byteLength(` ${key}=${value}\n`);
  let length = rest + String(rest).length;
  length = rest + String(length).length;
  return `${length} ${key}=${value}\n`;
}

/** The zero bytes that fill the last block of `size` bytes of content. */
export function tarPadding(size: number): Buffer {
  return Buffer.alloc((TAR_BLOCK - (size % TAR_BLOCK)) % TAR_BLOCK);
}

/** The header of a regular file: one block, after a pax header when the file needs one. */
export function tarFileHeader(file: TarFile): Buffer {
  const longName = !ASCII.test(file.name) || file.name.length > NAME_BYTES;
  const largeSize = file.size > MAX_CLASSIC_SIZE;
  if (!longName && !largeSize) return headerBlock(file, "0");
  const records = [
    ...(longName ? [paxRecord("path", file.name)] : []),
    ...(largeSize ? [paxRecord("size", String(file.size))] : []),
  ];
  const pax = Buffer.from(records.join(""));
  return Buffer.concat([
    headerBlock({ name: "pax-header", size: pax.length, mtimeMs: file.mtimeMs }, "x"),
    pax,
    tarPadding(pax.length),
    headerBlock(
      {
        // Readers take both from the pax header; these only keep the classic fields valid.
        name: longName ? PAX_FILE_NAME : file.name,
        size: largeSize ? 0 : file.size,
        mtimeMs: file.mtimeMs,
      },
      "0",
    ),
  ]);
}

/** The end of a tar file: two empty blocks. An archive without it was cut short. */
export function tarEnd(): Buffer {
  return Buffer.alloc(2 * TAR_BLOCK);
}
