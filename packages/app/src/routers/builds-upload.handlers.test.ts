import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

const warn = vi.fn();
vi.mock("../store.ts", () => ({ getStore: () => ({ logger: { warn } }) }));

const { manifestHash, manifestOf, verifiedUploads } = await import("./builds-upload.handlers.ts");

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

describe("manifestOf", () => {
  it("maps each path to its hash", () => {
    const files = [
      { rel: "a.js", hash: "h1", size: 1 },
      { rel: "b.js", hash: "h2", size: 2 },
    ];
    expect(manifestOf(files)).toEqual({ "a.js": "h1", "b.js": "h2" });
  });
});

describe("manifestHash", () => {
  it("is the same for any order of the same files", () => {
    expect(manifestHash({ a: "1", b: "2" })).toBe(manifestHash({ b: "2", a: "1" }));
  });

  it("differs when a hash differs", () => {
    expect(manifestHash({ a: "1" })).not.toBe(manifestHash({ a: "2" }));
  });
});

describe("verifiedUploads", () => {
  it("returns every file whose bytes match its hash", async () => {
    const form = new FormData();
    form.set(sha("hello"), new File(["hello"], "x"));
    const [file] = await verifiedUploads(form);
    expect(file?.hash).toBe(sha("hello"));
    expect(file?.buffer.toString()).toBe("hello");
  });

  it("refuses a key that is not a content hash", async () => {
    const form = new FormData();
    form.set("nope", new File(["hello"], "x"));
    await expect(verifiedUploads(form)).rejects.toMatchObject({ status: 400 });
    expect(warn).toHaveBeenCalledWith({ reason: "invalid content hash" }, "content upload refused");
  });

  it("refuses bytes that do not match their hash", async () => {
    const form = new FormData();
    form.set(sha("hello"), new File(["other"], "x"));
    await expect(verifiedUploads(form)).rejects.toMatchObject({ status: 400 });
  });

  it("refuses a field that is not a file", async () => {
    const form = new FormData();
    form.set(sha("hello"), "hello");
    await expect(verifiedUploads(form)).rejects.toMatchObject({ status: 400 });
  });
});
