/**
 * SSRF through each destination a project or a person sets (threat model 6.1): a webhook, a Slack or
 * Teams URL, a push endpoint, a GitHub API base and a GitLab host. Each sender is driven against a
 * name that resolves inside the network and against a public host that redirects there; both must
 * end refused with nothing sent inside. The guard's own address table is in
 * `packages/common/src/http/outbound-abuse.test.ts`; `project-destinations.test.ts` is the source scan.
 */
import { createECDH } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { emitWebhookEvent } from "../adapters/webhook-events.ts";
import { DeliveryLogModel } from "../models/delivery-log.ts";
import { WebhookModel } from "../models/webhook.ts";
import { makeDatabase } from "../test-helpers/index.ts";
import { overrideGuardedNetwork } from "../utils/outbound-fetch.ts";
import { overrideOutboundResolver } from "../utils/outbound.ts";
import { slackWebhookNotifier } from "./chat/slack.ts";
import { teamsWorkflowNotifier } from "./chat/teams.ts";
import { gitHubNotifier } from "./git/github.ts";
import { gitLabNotifier } from "./git/gitlab.ts";
import { createPushNotifier } from "./push/notifier.ts";
import { createVapid } from "./push/vapid.ts";

const HOST = "target.example";
const SECRET_PATH = "SENTINEL-secret-path";
const URL_SET = `https://${HOST}/${SECRET_PATH}`;
const REFUSED = "Outbound URL refused: points at a private or local address";

const channel = { id: "c1", projectId: "p1", provider: "x", config: {}, events: [], enabled: true };
const formatted = { subject: "s", text: "t", markdown: "m", html: "<p>h</p>" };
const status = {
  channel,
  target: { kind: "status", sha: "abc", context: "storyshelf/testing" },
  state: "success",
  url: "https://shelf.example/b/1",
} as const;
const repo = { owner: "acme", repo: "widgets" };

function keyPair(): { publicKey: string; privateKey: string } {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey().toString("base64url"),
    privateKey: ecdh.getPrivateKey().toString("base64url"),
  };
}

/** One delivery of each kind to {@link URL_SET}'s host; rejects when it is refused. */
const SENDERS: Record<string, () => Promise<unknown>> = {
  slack: async () => {
    const adapter = slackWebhookNotifier.create({ config: {}, secret: URL_SET });
    await adapter.send({ channel, formatted });
  },
  teams: async () => {
    const adapter = teamsWorkflowNotifier.create({ config: {}, secret: URL_SET });
    await adapter.send({ channel, formatted });
  },
  push: async () => {
    const vapid = createVapid({ ...keyPair(), subject: "mailto:ops@example.com" });
    const auth = Buffer.alloc(16, 5).toString("base64url");
    const config = { endpoint: URL_SET, p256dh: keyPair().publicKey, auth };
    await createPushNotifier(vapid).create({ config }).send({ channel, formatted });
  },
  "github api base": async () => {
    const config = { ...repo, apiUrl: `https://${HOST}/api/v3` };
    await gitHubNotifier.create({ config, secret: "t" }).setState(status);
  },
  "gitlab host": async () => {
    const config = { ...repo, host: `https://${HOST}` };
    await gitLabNotifier.create({ config, secret: "t" }).setState(status);
  },
  "gitlab branch lookup": async () => {
    const config = { ...repo, host: `https://${HOST}` };
    const adapter = gitLabNotifier.create({ config, secret: "t" });
    await adapter.commitOnBranch?.({ sha: "abc", branch: "main" });
  },
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A network where {@link HOST} resolves to `address` and every answer is `respond()`. */
function network(address: string, respond: () => Response): string[] {
  const sent: string[] = [];
  cleanups.push(
    overrideOutboundResolver(async (host) => [
      { address: host === HOST ? address : "10.0.0.9", family: address.includes(":") ? 6 : 4 },
    ]),
    overrideGuardedNetwork({
      // oxlint-disable-next-line eslint/require-await -- the transport is async by contract
      transport: async (target) => {
        sent.push(new URL(target).host);
        return respond();
      },
    }),
  );
  return sent;
}

const INTERNAL = ["127.0.0.1", "10.0.0.5", "169.254.169.254", "fd00:ec2::254", "::ffff:7f00:1"];

describe.each(Object.entries(SENDERS))("%s", (_name, send) => {
  it.each(INTERNAL)("sends nothing when its host resolves to %s", async (address) => {
    const sent = network(address, () => Response.json({}));
    await expect(send()).rejects.toThrow(REFUSED);
    expect(sent).toEqual([]);
  });

  it("does not follow a redirect into the network", async () => {
    const location = "https://internal.example/latest/meta-data/";
    const sent = network(
      "93.184.216.34",
      () => new Response(null, { status: 307, headers: { location } }),
    );
    await expect(send()).rejects.toThrow(REFUSED);
    expect(new Set(sent)).toEqual(new Set([HOST]));
  });
});

describe("a project webhook", () => {
  it.each(INTERNAL)("sends nothing when its host resolves to %s", async (address) => {
    const sent = network(address, () => Response.json({}));
    const { db } = makeDatabase();
    const tables = { webhooks: db.tables.webhooks };
    // Stored straight through the model: DNS may change after the save-time check passed.
    const webhook = await new WebhookModel(db, tables, "s").create("p1", {
      url: URL_SET,
      secret: "whsec-plain",
    });
    await emitWebhookEvent(db, tables, "p1", "build:created", {}, "s");
    expect(sent).toEqual([]);
    const { rows } = await new DeliveryLogModel(db).deliveriesFor({
      projectId: "p1",
      targetKind: "webhook",
      targetId: webhook.id,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ outcome: "failed", httpStatus: null });
    expect(JSON.stringify(rows)).not.toContain(SECRET_PATH);
    expect(JSON.stringify(rows)).not.toContain(address);
  });
});
