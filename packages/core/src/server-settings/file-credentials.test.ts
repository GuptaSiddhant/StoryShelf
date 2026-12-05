import { describe, expect, it } from "vitest";
import { credentialPaths, isSecretShapedKey, urlCarriesCredential } from "./file-credentials.ts";

describe("config file credentials", () => {
  it.each(["password", "clientSecret", "apiToken", "privateKey", "PRIVATEKEY", "adminToken"])(
    "%s is a secret-shaped key",
    (name) => expect(isSecretShapedKey(name)).toBe(true),
  );

  it.each(["tokenExpires", "host", "secretive", "keys"])("%s is not secret-shaped", (name) =>
    expect(isSecretShapedKey(name)).toBe(false),
  );

  it.each([
    "https://user:pass@example.com",
    "https://user@example.com/",
    "postgres://u:p@db.internal:5432/shelf",
    "https://example.com/?token=abc",
    "https://example.com/?apikey=abc",
    "https://example.com/?api_key=abc",
    "https://example.com/?x-api-key=abc",
    "https://example.com/?access_token=abc",
    "https://example.com/?X-Amz-Signature=abc",
    "https://example.com/?sig=abc",
    "https://example.com/?password=abc",
    "https://example.com/?key=abc",
    "wss://browsers.example.com/playwright?token=abc",
  ])("%s carries a credential", (url) => expect(urlCarriesCredential(url)).toBe(true));

  it.each([
    "https://example.com",
    "https://example.com/path?page=2&sort=asc",
    "not a url",
    "example.com/?token=abc",
    "https://[::1/",
  ])("%s carries none", (url) => expect(urlCarriesCredential(url)).toBe(false));

  it("finds credentials anywhere inside a value, by path", () => {
    expect(
      credentialPaths(
        {
          links: ["https://ok.example.com", "https://u:p@bad.example.com"],
          deep: { href: "https://x.example.com/?token=1" },
        },
        "branding",
      ),
    ).toEqual(["branding.links[1]", "branding.deep.href"]);
    expect(credentialPaths(3, "n")).toEqual([]);
  });
});
