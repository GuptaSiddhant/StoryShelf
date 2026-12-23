import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

/** HKDF `info` label: the derived key is good for stored credentials and nothing else. */
const KEY_PURPOSE = "storyshelf/credential-encryption/v1";

/**
 * The key new values are written with. It stays `"legacy"` for one release after reading HKDF
 * values shipped, so a downgrade or a rolling deploy never meets a value it can't read
 * (ADR 0053). Switching to `"hkdf"` is issue #1696.
 */
const WRITE_KEY: keyof typeof KEY_DERIVATIONS = "legacy";

/** Current server secret plus the one it replaced, kept only to decrypt older rows. */
export interface SecretKeys {
  current: string;
  previous?: string;
}

/** What credential models accept: a bare secret, a rotation pair, or nothing. */
export type SecretInput = string | SecretKeys | undefined;

/** Which key decrypted a payload. */
export type KeyUsed = "current" | "previous";

/** Thrown when a stored credential cannot be decrypted with any configured key. */
export class UndecryptableCredentialError extends Error {
  constructor(cause?: unknown) {
    super(
      "Stored credential cannot be decrypted: check that SHELF_SECRET (and SHELF_SECRET_PREVIOUS after a rotation) match the key it was encrypted with",
      { cause },
    );
    this.name = "UndecryptableCredentialError";
  }
}

function currentOf(secret: SecretInput): string | undefined {
  return typeof secret === "object" ? secret.current : secret;
}

/**
 * Encrypt a plaintext secret for storage.
 *
 * Format: `base64url(iv):base64url(authTag):base64url(ciphertext)` (12B IV).
 * Uses `secret` from `ShelfConfig.secret` — throws if missing so misconfiguration
 * fails loudly like `scratchDir` does in `capture/orchestrator.ts`.
 */
export function encrypt(input: SecretInput, plaintext: string): string {
  const secret = currentOf(input);
  if (!secret) {
    throw new Error("Cannot encrypt: ShelfConfig.secret is not configured");
  }
  const key = KEY_DERIVATIONS[WRITE_KEY](secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}:${tag.toString("base64url")}:${enc.toString("base64url")}`;
}

/**
 * Decrypt a value produced by {@link encrypt}, trying the current key first and
 * then the previous one (the rotation fallback).
 *
 * @param input - Server secret, or the current/previous pair during a rotation.
 * @param ciphertext - Encrypted payload in `iv:tag:ciphertext` (base64url) format.
 * @returns The original plaintext secret.
 * @throws If no secret is configured, the payload is malformed, or no key decrypts it.
 */
export function decrypt(input: SecretInput, ciphertext: string): string {
  return decryptWithKey(input, ciphertext).plaintext;
}

/** Like {@link decrypt}, also reporting which key matched. */
export function decryptWithKey(
  input: SecretInput,
  ciphertext: string,
): { plaintext: string; keyUsed: KeyUsed } {
  const current = currentOf(input);
  if (!current) {
    throw new Error("Cannot decrypt: ShelfConfig.secret is not configured");
  }
  try {
    return { plaintext: decryptWith(current, ciphertext), keyUsed: "current" };
  } catch (error) {
    const previous = typeof input === "object" ? input.previous : undefined;
    return { plaintext: decryptWithPrevious(previous, ciphertext, error), keyUsed: "previous" };
  }
}

/** The rotation fallback: the previous key's plaintext, or the current key's `failure` rethrown. */
function decryptWithPrevious(
  previous: string | undefined,
  ciphertext: string,
  failure: unknown,
): string {
  if (!previous) {
    throw failure;
  }
  try {
    return decryptWith(previous, ciphertext);
  } catch {
    throw failure;
  }
}

/**
 * Decrypt a stored credential, mapping any key mismatch or corruption to
 * {@link UndecryptableCredentialError} so callers can fail loudly with a
 * rotation hint. A missing secret keeps its own configuration error.
 */
export function decryptCredential(input: SecretInput, ciphertext: string): string {
  if (!currentOf(input)) {
    return decrypt(input, ciphertext);
  }
  try {
    return decrypt(input, ciphertext);
  } catch (error) {
    throw new UndecryptableCredentialError(error);
  }
}

/**
 * One secret's plaintext, under either of its keys.
 * GCM authenticates, so the wrong key throws instead of returning garbage.
 */
function decryptWith(secret: string, ciphertext: string): string {
  const payload = parsePayload(ciphertext);
  try {
    return open(KEY_DERIVATIONS.hkdf(secret), payload);
  } catch {
    return open(KEY_DERIVATIONS.legacy(secret), payload);
  }
}

function open(key: Buffer, { iv, tag, enc }: ReturnType<typeof parsePayload>): string {
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}

/** Split `iv:tag:ciphertext` (base64url) into its three buffers. */
function parsePayload(ciphertext: string): { iv: Buffer; tag: Buffer; enc: Buffer } {
  const [ivB64, tagB64, encB64] = ciphertext.split(":");
  if (!ivB64 || !tagB64 || !encB64) {
    throw new Error("Invalid encrypted payload format");
  }
  return {
    iv: Buffer.from(ivB64, "base64url"),
    tag: Buffer.from(tagB64, "base64url"),
    enc: Buffer.from(encB64, "base64url"),
  };
}

/** The two 32-byte AES-256 keys a server secret yields. Both are read; {@link WRITE_KEY} writes. */
const KEY_DERIVATIONS = {
  /** HKDF-SHA-256, bound to its purpose. */
  hkdf: (secret: string): Buffer => Buffer.from(hkdfSync("sha256", secret, "", KEY_PURPOSE, 32)),
  /** The bare SHA-256 of earlier releases. */
  legacy: (secret: string): Buffer => createHash("sha256").update(secret).digest(),
};
