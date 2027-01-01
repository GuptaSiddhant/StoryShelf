import { createDecipheriv, hkdfSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { encrypt } from "../utils/encrypt.ts";
import { probeCredentials, reencryptCredentials } from "./credentials.ts";
import { NotificationChannelModel } from "./notification-channel.ts";
import { WebhookModel } from "./webhook.ts";

const OLD = "old-secret";
const NEW = "new-secret";
const KEYS = { current: NEW, previous: OLD };

async function seedUnderOld() {
  const { db } = makeDatabase();
  const webhook = await new WebhookModel(db, undefined, OLD).create("p1", {
    url: "https://example.com/hook",
    secret: "whsec_1",
    events: [],
  });
  const status = await new NotificationChannelModel(db, undefined, OLD).create({
    projectId: "p1",
    provider: "github",
    config: { owner: "o", repo: "r" },
    secret: "ghp_token",
  });
  const channel = await new NotificationChannelModel(db, undefined, OLD).create({
    projectId: "p1",
    provider: "slack",
    config: {},
    secret: "hook-secret",
  });
  return { db, webhook, status, channel };
}

describe("probeCredentials", () => {
  it("counts rows that need the previous key", async () => {
    const { db } = await seedUnderOld();
    const probe = await probeCredentials(db, KEYS);
    expect(probe).toEqual({ total: 3, current: 0, previous: 3, unreadable: [] });
  });

  it("reports rows no key can decrypt without their values", async () => {
    const { db } = await seedUnderOld();
    await new WebhookModel(db, undefined, "unrelated").create("p1", {
      url: "https://example.com/other",
      secret: "whsec_2",
      events: [],
    });
    const probe = await probeCredentials(db, KEYS);
    expect(probe.unreadable).toHaveLength(1);
    expect(probe.unreadable[0]?.source).toBe("webhooks");
    expect(JSON.stringify(probe)).not.toContain("whsec_2");
  });

  it("skips channels without a secret", async () => {
    const { db } = makeDatabase();
    await new NotificationChannelModel(db, undefined, NEW).create({
      projectId: "p1",
      provider: "slack",
      config: {},
    });
    expect((await probeCredentials(db, KEYS)).total).toBe(0);
  });
});

async function seedConnection() {
  const { db } = makeDatabase();
  const now = "2026-01-01T00:00:00.000Z";
  await db.insert(db.tables.gitConnections, {
    id: "conn1",
    provider: "github-app",
    name: "Acme",
    apiBase: null,
    config: "{}",
    secretEncrypted: encrypt(OLD, "private-key"),
    createdBy: null,
    state: "active",
    createdAt: now,
    updatedAt: now,
  } as never);
  return db;
}

describe("git connection secrets", () => {
  it("is probed and re-encrypted with the other credentials", async () => {
    const db = await seedConnection();
    expect(await probeCredentials(db, KEYS)).toMatchObject({ total: 1, previous: 1 });

    expect(await reencryptCredentials(db, KEYS)).toEqual({
      reencrypted: 1,
      failed: 0,
      unreadable: [],
    });

    expect(await probeCredentials(db, KEYS)).toMatchObject({ total: 1, current: 1, previous: 0 });
  });

  it("reports a connection no key can read under its own source name", async () => {
    const db = await seedConnection();
    const probe = await probeCredentials(db, { current: "x", previous: "y" });
    expect(probe.unreadable).toEqual([{ source: "git connections", id: "conn1" }]);
  });
});

describe("reencryptCredentials", () => {
  it("moves every table to the current key so the new secret alone works", async () => {
    const { db, webhook, status, channel } = await seedUnderOld();

    const result = await reencryptCredentials(db, KEYS);

    expect(result).toEqual({ reencrypted: 3, failed: 0, unreadable: [] });
    const onlyNew = NEW;
    const webhookRow = await new WebhookModel(db, undefined, onlyNew).get("p1", webhook.id);
    expect(new WebhookModel(db, undefined, onlyNew).decryptSecret(webhookRow!)).toBe("whsec_1");
    const channelModel = new NotificationChannelModel(db, undefined, onlyNew);
    const rows = await channelModel.list("p1");
    const statusRow = rows.find((row) => row.id === status.id);
    const channelRow = rows.find((row) => row.id === channel.id);
    expect(channelModel.decryptSecret(statusRow!)).toBe("ghp_token");
    expect(channelModel.decryptSecret(channelRow!)).toBe("hook-secret");
  });

  it("is idempotent", async () => {
    const { db } = await seedUnderOld();
    await reencryptCredentials(db, KEYS);
    expect(await reencryptCredentials(db, KEYS)).toEqual({
      reencrypted: 0,
      failed: 0,
      unreadable: [],
    });
    expect((await probeCredentials(db, KEYS)).current).toBe(3);
  });

  it("leaves unreadable rows untouched and reports them", async () => {
    const { db } = makeDatabase();
    const stranger = encrypt("unrelated", "whsec_x");
    await db.insert(db.tables.webhooks, {
      id: "w1",
      projectId: "p1",
      url: "https://example.com",
      secretEncrypted: stranger,
      events: "[]",
      createdAt: "2026-01-01T00:00:00.000Z",
    } as never);

    const result = await reencryptCredentials(db, KEYS);

    expect(result.unreadable).toEqual([{ source: "webhooks", id: "w1" }]);
    expect((await db.get(db.tables.webhooks, "w1"))?.["secretEncrypted"]).toBe(stranger);
  });

  it("counts a failed write and continues", async () => {
    const { db } = await seedUnderOld();
    const failing = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "update") {
          return async () => {
            throw new Error("write failed");
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });

    const result = await reencryptCredentials(failing, KEYS);

    expect(result.failed).toBe(3);
    expect(result.reencrypted).toBe(0);
  });
});

/** A webhook row sealed with the legacy key, as releases before HKDF wrote it (a test value). */
const LEGACY_CIPHERTEXT = "ARBNiSEcG-wkm1Me:P0BjI34p6Y7Oze0NXu9hfg:hYleH44ko8gSiUhvB2MR18ng";
const LEGACY_SECRET = "legacy-test-secret-not-a-real-one";

async function seedLegacyRow() {
  const { db } = makeDatabase();
  await db.insert(db.tables.webhooks, {
    id: "w1",
    projectId: "p1",
    url: "https://example.com",
    secretEncrypted: LEGACY_CIPHERTEXT,
    events: "[]",
    createdAt: "2026-01-01T00:00:00.000Z",
  } as never);
  const stored = async () => (await db.get(db.tables.webhooks, "w1"))?.["secretEncrypted"];
  return { db, stored };
}

/** Open a stored value with the secret's HKDF key only, independently of the code under test. */
function openWithHkdf(secret: string, value: string): string {
  const [iv, tag, enc] = value.split(":").map((part) => Buffer.from(part, "base64url"));
  const derived = hkdfSync("sha256", secret, "", "storyshelf/credential-encryption/v1", 32);
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(derived), iv!);
  decipher.setAuthTag(tag!);
  return Buffer.concat([decipher.update(enc!), decipher.final()]).toString("utf8");
}

describe("rows written under the legacy key", () => {
  it("move to the current secret's HKDF key on rotation", async () => {
    const { db, stored } = await seedLegacyRow();

    const result = await reencryptCredentials(db, { current: NEW, previous: LEGACY_SECRET });

    expect(result).toEqual({ reencrypted: 1, failed: 0, unreadable: [] });
    const rewritten = String(await stored());
    expect(openWithHkdf(NEW, rewritten)).toBe("stored-before-hkdf");
  });

  it("are left as they are under the current secret", async () => {
    const { db, stored } = await seedLegacyRow();
    const keys = { current: LEGACY_SECRET, previous: OLD };

    expect(await probeCredentials(db, keys)).toMatchObject({ current: 1, previous: 0 });
    expect(await reencryptCredentials(db, keys)).toMatchObject({ reencrypted: 0, failed: 0 });
    expect(await stored()).toBe(LEGACY_CIPHERTEXT);
  });
});
