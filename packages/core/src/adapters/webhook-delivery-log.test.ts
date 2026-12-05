import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeliveryLogModel } from "../models/delivery-log.ts";
import { WebhookModel } from "../models/webhook.ts";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { publicNetworkForTests } from "../test-helpers/public-network.ts";
import { emitWebhookEvent } from "./webhook-events.ts";

const SECRET = "test-server-secret";

async function setup(): Promise<{ db: ReturnType<typeof makeDatabase>["db"]; webhookId: string }> {
  const { db } = makeDatabase();
  const webhook = await new WebhookModel(db, { webhooks: db.tables.webhooks }, SECRET).create(
    "p1",
    {
      url: "https://example.com/hook/SECRETPATH?token=abc",
      secret: "whsec",
      events: [],
    },
  );
  return { db, webhookId: webhook.id };
}

const emit = async (db: ReturnType<typeof makeDatabase>["db"]): Promise<void> => {
  await emitWebhookEvent(db, { webhooks: db.tables.webhooks }, "p1", "build:approved", {}, SECRET);
};

describe("webhook delivery log", () => {
  let restore: (() => void) | undefined;
  beforeEach(() => {
    restore = publicNetworkForTests();
  });
  afterEach(() => {
    restore?.();
    vi.unstubAllGlobals();
  });

  it("logs a delivered send with no error", async () => {
    const { db, webhookId } = await setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => await Promise.resolve(new Response("{}", { status: 200 }))),
    );
    await emit(db);
    const { rows } = await new DeliveryLogModel(db).deliveriesFor({
      projectId: "p1",
      targetKind: "webhook",
      targetId: webhookId,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ event: "build:approved", outcome: "delivered", error: null });
  });

  it("logs a refused send with its HTTP status and never the URL path or body", async () => {
    const { db, webhookId } = await setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => await Promise.resolve(new Response("nope SECRETPATH", { status: 500 }))),
    );
    await emit(db);
    const { rows } = await new DeliveryLogModel(db).deliveriesFor({
      projectId: "p1",
      targetKind: "webhook",
      targetId: webhookId,
    });
    expect(rows[0]).toMatchObject({ outcome: "failed", httpStatus: 500 });
    expect(JSON.stringify(rows)).not.toContain("token=abc");
  });

  it("still delivers when the log cannot be written", async () => {
    const { db } = await setup();
    vi.spyOn(db, "insert").mockRejectedValue(new Error("db down"));
    const fetchMock = vi.fn(async () => await Promise.resolve(new Response("{}", { status: 200 })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(emit(db)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
