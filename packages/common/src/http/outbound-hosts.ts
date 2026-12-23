/**
 * The operator's outbound allow-list (`config.outbound.allowHosts`, `SHELF_OUTBOUND_ALLOW_HOSTS`):
 * exact host names, or `host:port`. Parsing is strict (no scheme, path, wildcard, CIDR range or
 * credentials), and a cloud metadata address is never an entry: the guard refuses it even when an
 * operator lists it, because reaching it hands out the machine's cloud credentials.
 */
import { BlockList, isIP } from "node:net";

/** One allow-list entry: an exact host (lower case, IPv6 without brackets), optionally one port. */
export interface OutboundHostEntry {
  host: string;
  /** Only this port when set; any port when not. */
  port?: number;
}

/** A parsed entry, or why it was refused (a phrase that never repeats the entry). */
export type OutboundHostParse =
  | { ok: true; entry: OutboundHostEntry }
  | { ok: false; problem: string };

/** Host names that answer as a cloud metadata service. */
const METADATA_NAMES = new Set(["metadata.google.internal", "metadata.goog", "metadata"]);

/** Addresses of cloud metadata services: link-local IPv4 (AWS, GCP, Azure, ECS), AWS IPv6, Alibaba. */
const METADATA = new BlockList();
METADATA.addSubnet("169.254.0.0", 16, "ipv4");
// Single addresses as full-length subnets (the app's Storybook shim of `node:net` has only `addSubnet`).
METADATA.addSubnet("100.100.100.200", 32, "ipv4");
METADATA.addSubnet("fd00:ec2::254", 128, "ipv6");
// The IPv4 ones again where IPv6 carries an IPv4 address: compatible, translated and NAT64.
for (const prefix of ["::", "::ffff:0:", "64:ff9b::", "64:ff9b:1::"]) {
  METADATA.addSubnet(`${prefix}a9fe:0`, 112, "ipv6");
  METADATA.addSubnet(`${prefix}6464:64c8`, 128, "ipv6");
}
// 6to4 holds it right after its prefix.
METADATA.addSubnet("2002:a9fe::", 32, "ipv6");
METADATA.addSubnet("2002:6464:64c8::", 48, "ipv6");

/** Whether `host` (a name or a literal address, brackets allowed) is a cloud metadata service. */
export function isMetadataHost(host: string): boolean {
  const bare = bareHost(host);
  if (METADATA_NAMES.has(bare.replace(/\.$/u, ""))) {
    return true;
  }
  const family = isIP(bare);
  return family !== 0 && METADATA.check(bare, family === 4 ? "ipv4" : "ipv6");
}

/** Lower case, trimmed, without IPv6 brackets. */
export function bareHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replaceAll(/^\[|\]$/gu, "");
}

const LABEL = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/u;
const PORT = /^\d{1,5}$/u;
const BRACKETED = /^\[(?<host>[^\]]+)\](?::(?<port>[^:]*))?$/u;

function isHostName(host: string): boolean {
  return host.length <= 253 && host.split(".").every((label) => LABEL.test(label));
}

/** Shape rules checked before the host itself is read, in the order an operator meets them. */
const SHAPE_RULES: readonly (readonly [(value: string) => boolean, string])[] = [
  [(value) => value === "", "is empty"],
  [(value) => value.includes("://"), "has a scheme; list the host only"],
  [(value) => value.includes("@"), "has a username or password"],
  [(value) => value.includes("*"), "is a wildcard; list exact hosts"],
  [(value) => /\/\d{1,3}$/u.test(value), "is a CIDR range; list exact hosts"],
  [(value) => /[/?#\s]/u.test(value), "has a path or other characters a host does not"],
];

function shapeProblem(value: string): string | null {
  return SHAPE_RULES.find(([test]) => test(value))?.[1] ?? null;
}

/** `[v6]` or `[v6]:port`; undefined when not bracketed, null when the brackets hold no IPv6. */
function bracketed(value: string): { host: string; port?: string } | null | undefined {
  const groups = BRACKETED.exec(value)?.groups;
  if (groups === undefined) {
    return undefined;
  }
  const host = groups["host"] ?? "";
  return isIP(host) === 6 ? { host, port: groups["port"] } : null;
}

function hostAndPort(value: string): { host: string; port?: string } | null {
  const inBrackets = bracketed(value);
  if (inBrackets !== undefined) {
    return inBrackets;
  }
  if (isIP(value) === 6) {
    return { host: value };
  }
  const parts = value.split(":");
  const [host = "", port] = parts;
  const valid = parts.length <= 2 && (isIP(host) === 4 || isHostName(host));
  return valid ? { host, port } : null;
}

function portOf(raw: string | undefined): number | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const port = Number(raw);
  return PORT.test(raw) && port >= 1 && port <= 65_535 ? port : null;
}

/** An IPv6 address in the form a URL's hostname takes (`fd00:0::5` → `fd00::5`), so entries match. */
function canonicalHost(host: string): string {
  return isIP(host) === 6 ? bareHost(new URL(`http://[${host}]/`).hostname) : host;
}

/** The entry `value` names (lower case, shape already checked), or why it is refused. */
function entryOf(value: string): OutboundHostEntry | string {
  const parts = hostAndPort(value);
  if (parts === null) {
    return "is not a host name, an IP address or host:port";
  }
  const port = portOf(parts.port);
  if (port === null) {
    return "has a port that is not a number from 1 to 65535";
  }
  const host = canonicalHost(parts.host);
  if (isMetadataHost(host)) {
    return "is a cloud metadata address, which is never allowed";
  }
  return port === undefined ? { host } : { host, port };
}

/** Parse one allow-list entry: `gitlab.internal`, `gitlab.internal:8443`, `10.0.0.5`, `[fd00::5]:443`. */
export function parseOutboundHost(raw: string): OutboundHostParse {
  const value = raw.trim().toLowerCase();
  const entry = shapeProblem(value) ?? entryOf(value);
  return typeof entry === "string" ? { ok: false, problem: entry } : { ok: true, entry };
}

/** Whether `url` names a listed host (and, for an entry with a port, that port). */
export function matchesOutboundHost(entries: readonly OutboundHostEntry[], url: URL): boolean {
  const host = bareHost(url.hostname);
  const port = url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
  return entries.some(
    (entry) => entry.host === host && (entry.port === undefined || entry.port === port),
  );
}
