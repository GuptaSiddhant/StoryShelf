/**
 * The server's own settings: its origin, data directory, proxies, shutdown, Storybook hosting,
 * outbound policy, observability, and the signing secrets.
 */
import { z } from "zod";
import { nonNegativeInt, positiveInt, stringList, text } from "./schemas.ts";
import type { ServerSetting } from "./types.ts";

/** A trusted proxy entry: an IP address or a CIDR (`parseTrustProxy` and the config schema check it fully). */
const proxyEntry = z.string().regex(/^[\dA-Fa-f:.]+(?:\/\d{1,3})?$/u);

export const SERVER_ROWS = [
  {
    key: "publicBaseUrl",
    schema: z.url({ protocol: /^https?$/u }),
    description:
      "The address people open, which links and notifications use. Unset, the server asks an admin to confirm the detected origin.",
    example: "https://shelf.example.com",
    secret: false,
    env: ["SHELF_PUBLIC_BASE_URL"],
  },
  {
    key: "dataDir",
    schema: text,
    default: "/data",
    description:
      "Directory for SQLite, local storage and scratch files (default `/data` in the image).",
    example: "/data",
    secret: false,
    env: ["SHELF_DATA_DIR"],
  },
  {
    key: "trustProxy",
    schema: z.union([
      z.number().int().min(1).max(10),
      z.literal("fly"),
      z.array(proxyEntry).min(1),
      z.literal(false),
    ]),
    description:
      "Proxies that may name the client: a hop count, a list of IPs or CIDRs, or `fly`. Unset trusts none, except on Fly, where it is `fly`; `false` opts out there.",
    example: 1,
    secret: false,
    env: ["SHELF_TRUST_PROXY"],
  },
  {
    key: "shutdownGraceSeconds",
    schema: nonNegativeInt,
    description:
      "Seconds the SIGTERM drain may take before running jobs are handed back. Set it a few seconds below the platform's stop timeout (3 on Fly, else 30).",
    example: 25,
    secret: false,
    env: ["SHELF_SHUTDOWN_GRACE_SECONDS"],
  },
  {
    key: "storybookHosting.mode",
    schema: z.enum(["trusted", "sandboxed", "subdomain"]),
    default: "trusted",
    description:
      "Where published Storybooks are served and how uploaded code is isolated (ADR 0051).",
    example: "subdomain",
    secret: false,
    env: ["SHELF_STORYBOOK_HOSTING"],
  },
  {
    key: "storybookHosting.baseDomain",
    schema: text,
    description:
      "The domain content hosts live under, with `subdomain` hosting. Only the config file can set it.",
    example: "stories.example.com",
    secret: false,
    env: [],
  },
  {
    key: "outbound.allowHosts",
    schema: stringList,
    description:
      "Exact hostnames, or `host:port`, that project URLs may reach even on a private address.",
    example: ["gitlab.internal.example.com"],
    secret: false,
    env: ["SHELF_OUTBOUND_ALLOW_HOSTS"],
  },
  {
    key: "outbound.allowHttp",
    schema: z.boolean(),
    default: false,
    description: "`true` lets the hosts in `outbound.allowHosts` use plain `http`.",
    example: true,
    secret: false,
    env: ["SHELF_OUTBOUND_ALLOW_HTTP"],
  },
  {
    key: "updateCheck.enabled",
    schema: z.boolean(),
    default: true,
    description:
      "`false` turns off the daily lookup of the latest published release that the admin Server tab shows; set it on an air-gapped install. The request carries no instance id and no origin (default `true`). Only the config file can set it.",
    example: false,
    secret: false,
    env: [],
  },
  {
    key: "observability.enabled",
    schema: z.boolean(),
    description:
      "Turn OpenTelemetry export on or off. Unset, it is on when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.",
    example: true,
    secret: false,
    env: ["SHELF_OTEL_ENABLED"],
  },
  {
    key: "observability.metricsIntervalMs",
    schema: positiveInt,
    description: "Milliseconds between metric exports.",
    example: 60_000,
    secret: false,
    env: ["SHELF_OTEL_METRICS_INTERVAL_MS"],
  },
] as const satisfies readonly ServerSetting[];

/** The signing secrets and the bootstrap admin token. */
export const SERVER_SECRET_ROWS = [
  {
    key: "secret",
    schema: z.string().min(32),
    description:
      "Signs sessions and Storybook URLs and encrypts stored credentials; at least 32 characters.",
    example: "<64 hex characters from openssl rand -hex 32>",
    secret: true,
    env: ["SHELF_SECRET"],
  },
  {
    key: "previousSecret",
    schema: text,
    description:
      "The secret `secret` replaced, used only to decrypt credentials during a rotation.",
    example: "<the old secret>",
    secret: true,
    env: ["SHELF_SECRET_PREVIOUS"],
  },
  {
    key: "adminToken",
    schema: z.string().min(32),
    description:
      "Bootstrap site-admin bearer token for the API and `storyshelf-server` commands; never mints sessions; at least 32 characters.",
    example: "<64 hex characters from openssl rand -hex 32>",
    secret: true,
    env: ["SHELF_ADMIN_TOKEN"],
  },
] as const satisfies readonly ServerSetting[];
