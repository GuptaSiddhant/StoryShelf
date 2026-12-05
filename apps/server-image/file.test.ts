import { describe, expect, it } from "vitest";
import { BootRefusal, dataDirOf, imageFile, nonEmpty } from "./file.ts";

describe("the image's file view", () => {
  it("defaults the data directory to the image's volume", () => {
    expect(dataDirOf(imageFile({}))).toBe("/data");
    expect(dataDirOf(imageFile({ dataDir: "/srv/shelf" }))).toBe("/srv/shelf");
  });

  it("treats an empty variable as unset, and names its refusals", () => {
    expect([nonEmpty(""), nonEmpty("x")]).toEqual([undefined, "x"]);
    expect(new BootRefusal("dataDir").name).toBe("BootRefusal");
  });
});
