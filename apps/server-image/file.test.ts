import { describe, expect, it } from "vitest";
import { BootRefusal, dataDirOf, emailFromOf, imageFile, nonEmpty } from "./file.ts";

describe("the image's file view", () => {
  it("defaults the data directory to the image's volume", () => {
    expect(dataDirOf(imageFile({}))).toBe("/data");
    expect(dataDirOf(imageFile({ dataDir: "/srv/shelf" }))).toBe("/srv/shelf");
  });

  it("takes the sender of the transport it opens: SMTP with a host, else SES", () => {
    const smtp = { host: "smtp.example.com", from: "smtp@example.com" };
    const ses = { from: "ses@example.com" };
    expect(emailFromOf(imageFile({ notifications: { smtp, ses } }))).toBe("smtp@example.com");
    expect(emailFromOf(imageFile({ notifications: { smtp: { from: smtp.from }, ses } }))).toBe(
      "ses@example.com",
    );
    expect(emailFromOf(imageFile({}))).toBeUndefined();
  });

  it("treats an empty variable as unset, and names its refusals", () => {
    expect([nonEmpty(""), nonEmpty("x")]).toEqual([undefined, "x"]);
    expect(new BootRefusal("dataDir").name).toBe("BootRefusal");
  });
});
