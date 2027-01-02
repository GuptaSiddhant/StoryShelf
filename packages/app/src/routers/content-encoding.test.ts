import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { CONTENT_ENCODINGS, expandGzip, GZIP_PREFIX } from "./content-encoding.ts";

describe("expandGzip", () => {
  it("is announced as gzip and marked by a prefix no hash can have", () => {
    expect(CONTENT_ENCODINGS).toEqual(["gzip"]);
    expect(GZIP_PREFIX).toBe("gzip:");
  });

  it("returns the original bytes, up to exactly the limit", async () => {
    const original = randomBytes(4096);
    await expect(expandGzip(gzipSync(original), 4096)).resolves.toEqual(original);
    await expect(expandGzip(gzipSync(Buffer.alloc(0)), 0)).resolves.toHaveLength(0);
  });

  it("refuses one byte over the limit", async () => {
    await expect(expandGzip(gzipSync(Buffer.alloc(4097)), 4096)).rejects.toMatchObject({
      reason: "too-large",
    });
    await expect(expandGzip(gzipSync(Buffer.alloc(1)), 0)).rejects.toMatchObject({
      reason: "too-large",
    });
  });

  it("stops a small body that expands far past the limit", async () => {
    const bomb = gzipSync(Buffer.alloc(256 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(300 * 1024);
    const before = process.memoryUsage().arrayBuffers;
    await expect(expandGzip(bomb, 1024 * 1024)).rejects.toMatchObject({ reason: "too-large" });
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(32 * 1024 * 1024);
  });

  it("refuses a truncated, corrupt or plain body", async () => {
    const whole = gzipSync(Buffer.from("x".repeat(5000)));
    await expect(expandGzip(whole.subarray(0, -10), 10_000)).rejects.toMatchObject({
      reason: "bad-gzip",
    });
    await expect(expandGzip(Buffer.from("not gzip at all"), 100)).rejects.toMatchObject({
      reason: "bad-gzip",
    });
    await expect(expandGzip(Buffer.alloc(0), 100)).rejects.toMatchObject({ reason: "bad-gzip" });
  });
});
