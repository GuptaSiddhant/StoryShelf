import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { compressFile, compressFiles } from "./compress.ts";

const text = Buffer.from("export const story = 1;\n".repeat(200));

describe("compressFile", () => {
  it("compresses a text file and keeps the original's hash", async () => {
    const out = await compressFile("assets/App.JS", { hash: "h", data: text });
    expect(out).toMatchObject({ hash: "h", encoding: "gzip" });
    expect(out.data.length).toBeLessThan(text.length);
    expect(gunzipSync(out.data)).toEqual(text);
  });

  it.each([
    ["an image", "logo.png", text],
    ["a font", "font.woff2", text],
    ["a small file", "a.js", Buffer.from("x".repeat(100))],
    ["a file that does not shrink", "noise.js", randomBytes(4096)],
  ])("leaves %s as it is", async (_name, rel, data) => {
    const file = { hash: "h", data };
    await expect(compressFile(rel, file)).resolves.toBe(file);
  });
});

describe("compressFiles", () => {
  it("keeps the order over more files than it runs at once", async () => {
    const files = Array.from({ length: 11 }, (_, at) => ({
      rel: `f${at}.js`,
      hash: String(at),
      data: text,
    }));
    const out = await compressFiles(files);
    expect(out.map((file) => file.hash)).toEqual(files.map((file) => file.hash));
    expect(out.every((file) => file.encoding === "gzip")).toBe(true);
  });
});
