import { describe, expect, it } from "vitest";
import { readS3Bucket, readSetting } from "./read.ts";

const SECRET_VALUE = "s".repeat(40);

describe("readSetting", () => {
  it("reads the SHELF_ name", () => {
    expect(readSetting({ SHELF_SECRET: SECRET_VALUE }, "SHELF_SECRET")).toBe(SECRET_VALUE);
  });

  it("ignores an unprefixed or STORYSHELF_ name", () => {
    expect(readSetting({ SECRET: SECRET_VALUE }, "SHELF_SECRET")).toBeUndefined();
    expect(readSetting({ STORYSHELF_URL: "u" }, "SHELF_URL")).toBeUndefined();
  });
});

describe("readS3Bucket", () => {
  it("prefers SHELF_S3_BUCKET, else takes Fly's BUCKET_NAME, and treats empty as unset", () => {
    expect(readS3Bucket({ SHELF_S3_BUCKET: "own", BUCKET_NAME: "fly" })).toBe("own");
    expect(readS3Bucket({ BUCKET_NAME: "fly" })).toBe("fly");
    expect(readS3Bucket({ SHELF_S3_BUCKET: "", BUCKET_NAME: "fly" })).toBe("fly");
    expect(readS3Bucket({ BUCKET_NAME: "" })).toBeUndefined();
    expect(readS3Bucket({ AWS_BUCKET: "old", S3_BUCKET: "old" })).toBeUndefined();
  });
});
