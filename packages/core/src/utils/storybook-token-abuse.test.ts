/**
 * Exhaustive abuse sweeps over signing and verifying (#1654, threat model 3.1 to 3.5): every purpose
 * against every other, every truncation and every one-character change of a token, the rotation per
 * purpose, the ceilings per purpose and claims that only a secret holder could sign. The routes'
 * answers are `packages/app/src/upload-abuse/token-*.integration.test.ts`'s.
 */
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  MAX_STORYBOOK_URL_TTL,
  STORYBOOK_COOKIE_TTL,
  STORYBOOK_EXCHANGE_TTL,
  STORYBOOK_READ_TTL,
  signStorybookToken,
  type StorybookTokenPurpose,
  verifyStorybookToken,
} from "./storybook-token.ts";

const NOW = Date.UTC(2026, 11, 1);
const NOW_S = NOW / 1000;
const SECRET = "abuse-current-secret";
const PURPOSES: readonly StorybookTokenPurpose[] = ["capture", "read", "exchange", "cookie"];
const CEILING: Record<StorybookTokenPurpose, number> = {
  capture: MAX_STORYBOOK_URL_TTL,
  read: STORYBOOK_READ_TTL,
  exchange: STORYBOOK_EXCHANGE_TTL,
  cookie: STORYBOOK_COOKIE_TTL,
};
const CONTEXTS: Record<StorybookTokenPurpose, string> = {
  capture: "storyshelf/storybook-url/v1",
  read: "storyshelf/storybook-read/v1",
  exchange: "storyshelf/storybook-exchange/v1",
  cookie: "storyshelf/storybook-cookie/v1",
};
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function sign(purpose: StorybookTokenPurpose, secret = SECRET): string {
  return signStorybookToken({
    secret,
    projectId: "01PROJECT",
    buildId: "01BUILD",
    purpose,
    now: NOW,
    ttlSeconds: 60,
  });
}

/** Any claims text, signed with `purpose`'s derived key, as only a holder of the secret could. */
function forge(claims: string, purpose: StorybookTokenPurpose, secret = SECRET): string {
  const payload = Buffer.from(claims, "utf8").toString("base64url");
  const key = createHmac("sha256", secret).update(CONTEXTS[purpose]).digest();
  return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
}

describe("purposes", () => {
  const matrix = PURPOSES.flatMap((minted) => PURPOSES.map((asked) => [minted, asked] as const));

  it.each(matrix)("a %s token verifies as %s only when they are the same", (minted, asked) => {
    const result = verifyStorybookToken(sign(minted), SECRET, asked, NOW);
    expect(result.ok).toBe(minted === asked);
    if (minted !== asked) {
      expect(result).toEqual({ ok: false, reason: "signature" });
    }
  });

  it.each(PURPOSES)(
    "%s refuses claims that name no purpose or another one, under its own key",
    (purpose) => {
      const ids = `01PROJECT:01BUILD:${String(NOW_S + 30)}`;
      expect(verifyStorybookToken(forge(ids, purpose), SECRET, purpose, NOW)).toEqual({
        ok: false,
        reason: "scope",
      });
      for (const named of PURPOSES.filter((other) => other !== purpose)) {
        expect(
          verifyStorybookToken(forge(`${ids}:${named}`, purpose), SECRET, purpose, NOW),
        ).toEqual({ ok: false, reason: "scope" });
      }
    },
  );

  it.each(PURPOSES)("%s refuses claims whose purpose is spelled another way", (purpose) => {
    const ids = `01PROJECT:01BUILD:${String(NOW_S + 30)}`;
    for (const spelled of [
      purpose.toUpperCase(),
      ` ${purpose}`,
      `${purpose} `,
      `${purpose}\n`,
      `${purpose}:x`,
      `${purpose}\u0000`,
    ]) {
      expect(
        verifyStorybookToken(forge(`${ids}:${spelled}`, purpose), SECRET, purpose, NOW).ok,
      ).toBe(false);
    }
  });
});

describe("tampering", () => {
  it.each(PURPOSES)("%s refuses every truncation of a token, without throwing", (purpose) => {
    const token = sign(purpose);
    for (let length = 0; length < token.length; length += 1) {
      expect(verifyStorybookToken(token.slice(0, length), SECRET, purpose, NOW).ok).toBe(false);
      expect(
        verifyStorybookToken(token.slice(token.length - length), SECRET, purpose, NOW).ok,
      ).toBe(false);
    }
  });

  it.each(PURPOSES)("%s refuses every one-character change anywhere in a token", (purpose) => {
    const token = sign(purpose);
    for (let at = 0; at < token.length; at += 1) {
      if (token[at] === ".") continue;
      const swapped =
        BASE64URL[(BASE64URL.indexOf(token[at] ?? "A") + 1) % BASE64URL.length] ?? "A";
      const changed = `${token.slice(0, at)}${swapped}${token.slice(at + 1)}`;
      expect(verifyStorybookToken(changed, SECRET, purpose, NOW).ok).toBe(false);
    }
  });

  it.each(PURPOSES)("%s refuses the other spellings of the same signature bytes", (purpose) => {
    const [payload = "", signature = ""] = sign(purpose).split(".");
    const last = BASE64URL.indexOf(signature.at(-1) ?? "A");
    for (let pad = 1; pad < 4; pad += 1) {
      // The last of 43 characters carries 4 bits of the signature and 2 bits of padding.
      const twin = `${signature.slice(0, -1)}${BASE64URL[last - (last % 4) + ((last + pad) % 4)] ?? "A"}`;
      expect(Buffer.from(twin, "base64url")).toEqual(Buffer.from(signature, "base64url"));
      expect(verifyStorybookToken(`${payload}.${twin}`, SECRET, purpose, NOW).ok).toBe(false);
    }
  });

  it.each(PURPOSES)(
    "%s refuses padding, other alphabets, whitespace and extra parts",
    (purpose) => {
      const token = sign(purpose);
      const [payload = "", signature = ""] = token.split(".");
      const standard = Buffer.from(signature, "base64url").toString("base64");
      for (const variant of [
        `${token}=`,
        `${payload}=.${signature}`,
        `${payload}.${standard}`,
        ` ${token}`,
        `${token}\n`,
        `${token}.${signature}`,
        `/_s/${token}`,
        `${token}/`,
        `${token.replaceAll("-", "%2D")}%2D`,
      ]) {
        expect(verifyStorybookToken(variant, SECRET, purpose, NOW).ok).toBe(false);
      }
    },
  );

  it.each(PURPOSES)("%s refuses a signature lifted from another token", (purpose) => {
    const [, signature = ""] = sign(purpose).split(".");
    const [otherPayload = ""] = signStorybookToken({
      secret: SECRET,
      projectId: "01PROJECT",
      buildId: "01OTHER",
      purpose,
      now: NOW,
      ttlSeconds: 60,
    }).split(".");
    expect(verifyStorybookToken(`${otherPayload}.${signature}`, SECRET, purpose, NOW)).toEqual({
      ok: false,
      reason: "signature",
    });
  });

  it.each(PURPOSES)("%s refuses a non-string token without throwing", (purpose) => {
    const token = sign(purpose);
    for (const value of [
      Buffer.from(token),
      { toString: () => token },
      [token],
      null,
      Number.NaN,
    ]) {
      expect(verifyStorybookToken(value, SECRET, purpose, NOW)).toEqual({
        ok: false,
        reason: "malformed",
      });
    }
  });
});

describe("secrets and rotation", () => {
  const rotation = { current: "abuse-new-secret", previous: SECRET };

  it.each(PURPOSES)(
    "%s verifies a previous-secret token only when it is a capture token",
    (purpose) => {
      const result = verifyStorybookToken(sign(purpose, SECRET), rotation, purpose, NOW);
      expect(result.ok).toBe(purpose === "capture");
      expect(verifyStorybookToken(sign(purpose, rotation.current), rotation, purpose, NOW).ok).toBe(
        true,
      );
    },
  );

  it.each(PURPOSES)("%s never verifies against an empty or missing current secret", (purpose) => {
    const token = sign(purpose);
    expect(verifyStorybookToken(token, "", purpose, NOW).ok).toBe(false);
    expect(verifyStorybookToken(token, { current: "", previous: "" }, purpose, NOW).ok).toBe(false);
    if (purpose !== "capture") {
      expect(verifyStorybookToken(token, { current: "", previous: SECRET }, purpose, NOW).ok).toBe(
        false,
      );
    }
  });

  it.each(PURPOSES)(
    "%s is not the raw HMAC of the secret, nor another purpose's key",
    (purpose) => {
      const [payload = ""] = sign(purpose).split(".");
      const raw = `${payload}.${createHmac("sha256", SECRET).update(payload).digest("base64url")}`;
      expect(verifyStorybookToken(raw, SECRET, purpose, NOW).ok).toBe(false);
    },
  );
});

/** The claims of build 01BUILD for `purpose`, expiring at `exp`. */
function expiring(exp: number | string, purpose: StorybookTokenPurpose): string {
  return `01PROJECT:01BUILD:${String(exp)}:${purpose}`;
}

describe("lifetimes", () => {
  it.each(PURPOSES)("%s expires at the second it names, and never before", (purpose) => {
    expect(
      verifyStorybookToken(forge(expiring(NOW_S + 1, purpose), purpose), SECRET, purpose, NOW).ok,
    ).toBe(true);
    expect(
      verifyStorybookToken(forge(expiring(NOW_S, purpose), purpose), SECRET, purpose, NOW),
    ).toEqual({ ok: false, reason: "expired" });
    expect(
      verifyStorybookToken(forge(expiring(0, purpose), purpose), SECRET, purpose, NOW),
    ).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it.each(PURPOSES)(
    "%s refuses a signed claim past its ceiling, up to the largest expiry",
    (purpose) => {
      const ceiling = CEILING[purpose];
      expect(
        verifyStorybookToken(
          forge(expiring(NOW_S + ceiling, purpose), purpose),
          SECRET,
          purpose,
          NOW,
        ).ok,
      ).toBe(true);
      for (const exp of [NOW_S + ceiling + 1, NOW_S + 10 * ceiling, 999_999_999_999]) {
        expect(
          verifyStorybookToken(forge(expiring(exp, purpose), purpose), SECRET, purpose, NOW),
        ).toEqual({ ok: false, reason: "scope" });
      }
    },
  );

  it.each(PURPOSES)(
    "%s refuses a token minted ahead of the verifier's clock past its ceiling",
    (purpose) => {
      const ahead = signStorybookToken({
        secret: SECRET,
        projectId: "01PROJECT",
        buildId: "01BUILD",
        purpose,
        now: NOW + 60_000,
        ttlSeconds: CEILING[purpose],
      });
      expect(verifyStorybookToken(ahead, SECRET, purpose, NOW)).toEqual({
        ok: false,
        reason: "scope",
      });
    },
  );

  it.each(PURPOSES)("%s refuses an expiry that is not a plain count of seconds", (purpose) => {
    const soon = NOW_S + 30;
    for (const exp of [
      `${String(soon)}.0`,
      `-${String(soon)}`,
      `+${String(soon)}`,
      "1e10",
      "",
      "1234567890123",
      `0x${soon.toString(16)}`,
      ` ${String(soon)}`,
    ]) {
      expect(
        verifyStorybookToken(forge(expiring(exp, purpose), purpose), SECRET, purpose, NOW).ok,
      ).toBe(false);
    }
  });

  it.each(PURPOSES)("%s refuses ids that would smuggle another field", (purpose) => {
    const exp = String(NOW_S + 30);
    for (const ids of [
      "01PROJECT:01BUILD:01EXTRA",
      "01PROJECT/../x:01BUILD",
      ":01BUILD",
      "01PROJECT:",
      "01PROJECT:01BUILD\n",
    ]) {
      expect(
        verifyStorybookToken(forge(`${ids}:${exp}:${purpose}`, purpose), SECRET, purpose, NOW).ok,
      ).toBe(false);
    }
  });
});
