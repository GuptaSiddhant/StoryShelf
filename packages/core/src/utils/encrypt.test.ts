import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decrypt,
  decryptCredential,
  decryptWithKey,
  encrypt,
  UndecryptableCredentialError,
} from "./encrypt.ts";

describe("secret rotation keys", () => {
  it("round-trips with a bare secret", () => {
    expect(decrypt("a", encrypt("a", "value"))).toBe("value");
  });

  it("encrypts with the current key of a pair", () => {
    const stored = encrypt({ current: "new", previous: "old" }, "value");
    expect(decryptWithKey("new", stored)).toEqual({ plaintext: "value", keyUsed: "current" });
    expect(() => decrypt("old", stored)).toThrow();
  });

  it("falls back to the previous key and reports it", () => {
    const stored = encrypt("old", "value");
    expect(decryptWithKey({ current: "new", previous: "old" }, stored)).toEqual({
      plaintext: "value",
      keyUsed: "previous",
    });
  });

  it("fails when neither key matches", () => {
    const stored = encrypt("other", "value");
    expect(() => decrypt({ current: "new", previous: "old" }, stored)).toThrow();
    expect(() => decrypt("new", stored)).toThrow();
  });

  it("requires a configured secret", () => {
    expect(() => decrypt(undefined, "a:b:c")).toThrow("not configured");
    expect(() => encrypt(undefined, "x")).toThrow("not configured");
  });

  it("maps a mismatch to UndecryptableCredentialError but keeps the config error", () => {
    const stored = encrypt("old", "value");
    expect(() => decryptCredential("new", stored)).toThrow(UndecryptableCredentialError);
    expect(() => decryptCredential(undefined, stored)).toThrow("not configured");
    expect(decryptCredential({ current: "new", previous: "old" }, stored)).toBe("value");
  });

  it("rejects malformed payloads", () => {
    expect(() => decrypt("a", "not-a-payload")).toThrow("Invalid encrypted payload format");
  });
});

/** `encrypt` output of the release before HKDF, under {@link LEGACY_SECRET} (a test value). */
const LEGACY_CIPHERTEXT = "ARBNiSEcG-wkm1Me:P0BjI34p6Y7Oze0NXu9hfg:hYleH44ko8gSiUhvB2MR18ng";
const LEGACY_SECRET = "legacy-test-secret-not-a-real-one";

/** The HKDF key, derived independently of the module under test. */
function hkdfKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "", "storyshelf/credential-encryption/v1", 32));
}

/** A row under the HKDF key, sealed independently of the module under test. */
function sealWithHkdf(secret: string, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", hkdfKey(secret), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), enc].map((part) => part.toString("base64url")).join(":");
}

/** Decrypt with a given key, independently of the module under test. */
function openWith(key: Buffer, stored: string): string {
  const [iv, tag, enc] = stored.split(":").map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv!);
  decipher.setAuthTag(tag!);
  return Buffer.concat([decipher.update(enc!), decipher.final()]).toString("utf8");
}

describe("key derivation", () => {
  it("still reads a row written before HKDF", () => {
    expect(decryptWithKey(LEGACY_SECRET, LEGACY_CIPHERTEXT)).toEqual({
      plaintext: "stored-before-hkdf",
      keyUsed: "current",
    });
    expect(decryptCredential(LEGACY_SECRET, LEGACY_CIPHERTEXT)).toBe("stored-before-hkdf");
  });

  it("reads a row written before HKDF under the previous secret", () => {
    const keys = { current: "new", previous: LEGACY_SECRET };
    expect(decryptWithKey(keys, LEGACY_CIPHERTEXT)).toEqual({
      plaintext: "stored-before-hkdf",
      keyUsed: "previous",
    });
  });

  it("refuses a row written before HKDF under another secret", () => {
    expect(() => decryptCredential("new", LEGACY_CIPHERTEXT)).toThrow(UndecryptableCredentialError);
  });

  it("reads a row written under the HKDF key", () => {
    expect(decryptWithKey("a", sealWithHkdf("a", "value"))).toEqual({
      plaintext: "value",
      keyUsed: "current",
    });
  });

  it("reads a row written under the previous secret's HKDF key", () => {
    const stored = sealWithHkdf("old", "value");
    expect(decryptWithKey({ current: "new", previous: "old" }, stored)).toEqual({
      plaintext: "value",
      keyUsed: "previous",
    });
    expect(() => decryptCredential("new", stored)).toThrow(UndecryptableCredentialError);
  });

  it("writes new rows under the HKDF key, not the legacy one", () => {
    const stored = encrypt("a", "value");
    expect(openWith(hkdfKey("a"), stored)).toBe("value");
    expect(() => openWith(createHash("sha256").update("a").digest(), stored)).toThrow();
  });

  it("writes under the current secret's HKDF key during a rotation", () => {
    const stored = encrypt({ current: "new", previous: "old" }, "value");
    expect(openWith(hkdfKey("new"), stored)).toBe("value");
    expect(() => openWith(hkdfKey("old"), stored)).toThrow();
  });
});
