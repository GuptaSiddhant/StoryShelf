/**
 * Sentinel values for the server's secrets, searched for in everything the app says (threat model
 * 8.1 and 8.2): each GET route's answer to a site admin (the most any caller is shown), refusals of
 * a presented credential, every log line at `trace`, and every span.
 */
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import {
  GitConnectionModel,
  NotificationChannelModel,
  TokenModel,
  WebhookModel,
} from "@storyshelf/core/models";
import {
  createTestBuild,
  createTestProject,
  makeDatabase,
  makeStorage,
  publicNetworkForTests,
} from "@storyshelf/core/test-helpers";
import { Writable } from "node:stream";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShelfApp } from "../index.tsx";
import { listRegisteredRoutes } from "../routes/enumerate.ts";
import { stubAuth } from "../test-helpers/stub-auth.ts";
import { stubRunner } from "../test-runner.ts";

const ORIGIN = "https://shelf.example.com";
/** The part every sentinel shares, so one search finds any of them, whole or cut. */
const MARK = "SENTINEL";
const SERVER_SECRET = `${MARK}-server-secret-0123456789abcdef`;
const ADMIN_TOKEN = `${MARK}-admin-token-0123456789abcdef`;
const GITHUB_KEY = `-----BEGIN PRIVATE KEY-----\n${MARK}githubkey\n-----END PRIVATE KEY-----`;
const SLACK_URL = `https://hooks.slack.example/services/T0/B0/${MARK}slackpathslackpath`;
const WEBHOOK_URL = `https://hooks.example/${MARK}webhookpath/in`;
const admin = { id: "u1", email: "a@example.com", name: "Ada", role: "admin" as const };

const cleanups: (() => unknown)[] = [];
let exporter = new InMemorySpanExporter();

beforeEach(() => {
  exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  trace.setGlobalTracerProvider(provider);
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  cleanups.push(publicNetworkForTests(), async () => {
    await provider.shutdown();
    trace.disable();
    context.disable();
  });
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- the app stops before the tracer it uses
    await cleanup();
  }
  vi.unstubAllGlobals();
});

/** A database holding one of each stored credential, and what to search for besides {@link MARK}. */
async function seed() {
  const { db } = makeDatabase();
  const project = await createTestProject(db, db.tables, { name: "web" });
  const build = await createTestBuild(db, db.tables, project.id);
  await new GitConnectionModel(db, SERVER_SECRET).create({
    provider: "github-app",
    name: "GitHub",
    config: { appId: "1" },
    secret: GITHUB_KEY,
  });
  const channels = new NotificationChannelModel(
    db,
    { notificationChannels: db.tables.notificationChannels },
    SERVER_SECRET,
  );
  for (const projectId of [project.id, null]) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- two rows, in order
    await channels.create({ projectId, provider: "slack-webhook", config: {}, secret: SLACK_URL });
  }
  const webhooks = new WebhookModel(db, { webhooks: db.tables.webhooks }, SERVER_SECRET);
  await webhooks.create(project.id, { url: WEBHOOK_URL, secret: `whsec_${MARK}` });
  const issued = await new TokenModel(db, { tokens: db.tables.tokens }).issue(project.id, {
    name: "CI",
    userId: admin.id,
  });
  return { db, build, token: issued.value };
}

/** The app over {@link seed}, with everything it logs. */
async function boot() {
  const seeded = await seed();
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  const app = createShelfApp({
    database: seeded.db,
    storage: makeStorage().storage,
    logger: pino({ level: "trace" }, stream),
    auth: stubAuth(admin),
    testing: { runner: stubRunner() },
    config: { secret: SERVER_SECRET, adminToken: ADMIN_TOKEN, publicBaseUrl: ORIGIN },
  });
  cleanups.push(async () => await app.lifecycle.teardown());
  await app.lifecycle.setup();
  return { ...seeded, app, lines };
}

/** Everything recorded on spans, as one text. */
function spanText(): string {
  return JSON.stringify(
    exporter
      .getFinishedSpans()
      .map(({ name, attributes, events, status }) => ({ name, attributes, events, status })),
  );
}

/** A response as one text: status line, headers and body. */
async function said(response: Response): Promise<string> {
  return JSON.stringify([...response.headers]) + (await response.text());
}

describe("the server's secrets", () => {
  beforeEach(() => {
    // Git probes a page may run: refused, so their failure paths speak too.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => await Promise.resolve(Response.json({ message: "no" }, { status: 401 }))),
    );
  });

  it("are in no GET answer to a site admin, no log line and no span", async () => {
    const { app, build, token, lines } = await boot();
    const paths = listRegisteredRoutes(app)
      .filter(({ method }) => method === "GET")
      .map(({ path }) =>
        path
          .replace(":slug", "web")
          .replace(":buildId", build.id)
          .replaceAll(/:[A-Za-z]+/gu, "x")
          .replaceAll("*", "index.html"),
      );
    expect(paths.length).toBeGreaterThan(80);
    let answered = 0;
    for (const path of paths) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time keeps a failure's path readable
      const response = await app.request(`${ORIGIN}${path}`);
      answered += response.ok ? 1 : 0;
      // oxlint-disable-next-line eslint/no-await-in-loop -- same
      const text = await said(response);
      expect(text, path).not.toContain(MARK);
      expect(text, path).not.toContain(token);
    }
    // Enough of the crawl was real pages, not refusals.
    expect(answered).toBeGreaterThan(40);
    expect(lines.length).toBeGreaterThan(paths.length);
    expect(lines.filter((line) => line.includes(MARK) || line.includes(token))).toEqual([]);
    expect(exporter.getFinishedSpans().length).toBeGreaterThan(0);
    expect(spanText()).not.toContain(MARK);
  });

  it("shows stored credentials only as present, and URLs only masked", async () => {
    const { app } = await boot();
    const channels = await app.request(`${ORIGIN}/api/v1/projects/web/notification-channels`);
    expect(await channels.json()).toMatchObject([{ provider: "slack-webhook", hasSecret: true }]);
    const webhooks = await app.request(`${ORIGIN}/api/v1/projects/web/webhooks`);
    const [webhook] = (await webhooks.json()) as Record<string, unknown>[];
    expect(webhook).toMatchObject({ url: "https://hooks.example/…" });
    expect(Object.keys(webhook ?? {}).toSorted()).toEqual(["events", "id", "url"]);
  });

  it("are in no refusal of a credential, whichever header carried it", async () => {
    const { app, lines } = await boot();
    const attempts: Record<string, string>[] = [
      { authorization: `Bearer ${MARK}-guess` },
      { authorization: `Basic ${MARK}-guess` },
      { authorization: `Bearer ${ADMIN_TOKEN}x` },
      { authorization: `Bearer ${ADMIN_TOKEN}` },
      { cookie: `storyshelf_session=${MARK}-guess` },
      { "x-csrf-token": `${MARK}-guess` },
    ];
    for (const headers of attempts) {
      for (const method of ["GET", "POST"]) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- the log is read after all of them
        const response = await app.request(`${ORIGIN}/api/v1/projects`, {
          method,
          headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
          ...(method === "POST" ? { body: "{" } : {}),
        });
        // oxlint-disable-next-line eslint/no-await-in-loop -- same
        expect(await said(response)).not.toContain(MARK);
      }
    }
    expect(lines.filter((line) => line.includes(MARK))).toEqual([]);
    expect(spanText()).not.toContain(MARK);
  });
});
