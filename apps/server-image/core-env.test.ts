import { describe, expect, it } from "vitest";
import { coreEnv, envText } from "./core-env.ts";

describe("coreEnv", () => {
  it("gives core's readers the file's settings under the names they read, beside the secrets", () => {
    const file = {
      notifications: {
        smtp: { host: "smtp.example.com", port: 465, secure: true, from: "a@example.com" },
        vapid: { publicKey: "BEl6", subject: "mailto:ops@example.com" },
      },
      integrations: { disabled: ["teams", "figma"] },
      design: { figma: { clientId: "abc" } },
      git: { github: { appId: "123" }, gitlab: { tokenExpires: "2027-06-30" } },
      observability: { enabled: false, metricsIntervalMs: 1000 },
      // Read by the image itself, never handed to core by name.
      dataDir: "/data",
      capture: { concurrency: 2 },
    };
    const env = coreEnv(file, { SHELF_SMTP_PASS: "pass", OTEL_SERVICE_NAME: "x" });
    expect(env).toEqual({
      SHELF_SMTP_PASS: "pass",
      OTEL_SERVICE_NAME: "x",
      SHELF_SMTP_HOST: "smtp.example.com",
      SHELF_SMTP_PORT: "465",
      SHELF_SMTP_SECURE: "true",
      SHELF_SMTP_FROM: "a@example.com",
      SHELF_VAPID_PUBLIC_KEY: "BEl6",
      SHELF_VAPID_SUBJECT: "mailto:ops@example.com",
      SHELF_INTEGRATIONS_DISABLED: "teams,figma",
      SHELF_FIGMA_CLIENT_ID: "abc",
      SHELF_GITHUB_APP_ID: "123",
      SHELF_GITLAB_TOKEN_EXPIRES: "2027-06-30",
      SHELF_OTEL_ENABLED: "false",
      SHELF_OTEL_METRICS_INTERVAL_MS: "1000",
    });
  });

  it("writes text the way each reader parses it", () => {
    expect([envText("a"), envText(3), envText(false), envText(["a", "b"])]).toEqual([
      "a",
      "3",
      "false",
      "a,b",
    ]);
  });
});
