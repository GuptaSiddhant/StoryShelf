import type { LookupAddress } from "node:dns";
/**
 * Outbound guard for URLs a project configured (webhooks, chat, GitLab hosts).
 *
 * `https` only; the host is resolved and refused when any address is loopback, private, link-local,
 * unique-local, CGNAT, multicast or unspecified. The request connects to an address that was
 * checked ({@link pinnedLookup}), so DNS cannot change between check and connect. The operator
 * allowlist names exact hosts (or `host:port`) that may resolve to private addresses; plain `http`
 * needs both the allowlist and `allowHttp`. A cloud metadata address is refused even when listed.
 * A refusal carries a reason code and never the resolved address.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { UserFacingError } from "../errors/user-facing-error.ts";
import {
  bareHost as normalizeHost,
  isMetadataHost,
  matchesOutboundHost,
  parseOutboundHost,
  type OutboundHostEntry,
} from "./outbound-hosts.ts";

/** Why a project-set URL was refused. */
export type OutboundReason =
  | "invalid-url"
  | "scheme-not-https"
  | "credentials-in-url"
  | "address-not-public"
  | "unresolvable"
  | "too-many-redirects";

/** Operator policy for project-set URLs (`config.outbound`). */
export interface OutboundPolicy {
  /**
   * Exact hostnames, or `host:port`, that may resolve to private addresses. No wildcards, schemes,
   * paths or CIDR ranges; a cloud metadata host is refused even when listed.
   */
  allowHosts?: readonly string[];
  /** Permit plain `http`, for allow-listed hosts only. Every other host stays `https`. */
  allowHttp?: boolean;
}

/** Thrown when a project-set URL fails the guard. The message holds no address. */
export class OutboundRefusedError extends UserFacingError {
  readonly reason: OutboundReason;

  constructor(reason: OutboundReason) {
    super(`Outbound URL refused: ${MESSAGES[reason]}`);
    this.name = "OutboundRefusedError";
    this.reason = reason;
  }
}

const MESSAGES: Record<OutboundReason, string> = {
  "invalid-url": "not a valid URL",
  "scheme-not-https": "must use https",
  "credentials-in-url": "must not contain a username or password",
  "address-not-public": "points at a private or local address",
  unresolvable: "the host does not resolve",
  "too-many-redirects": "too many redirects",
};

/** Redirect hops followed for a guarded request. */
export const MAX_OUTBOUND_REDIRECTS = 3;

let policy: { allowHosts: OutboundHostEntry[]; allowHttp: boolean } = {
  allowHosts: [],
  allowHttp: false,
};

/**
 * Set the process-wide policy (`createShelfApp` calls it with `config.outbound`).
 * @throws {TypeError} On an entry that is not an exact host or `host:port`, or is a metadata host.
 */
export function configureOutbound(next?: OutboundPolicy): void {
  const allowHosts = (next?.allowHosts ?? []).map((raw) => {
    const parsed = parseOutboundHost(raw);
    if (!parsed.ok) {
      throw new TypeError(`config.outbound.allowHosts: an entry ${parsed.problem}`);
    }
    return parsed.entry;
  });
  policy = { allowHosts, allowHttp: next?.allowHttp === true };
}

function isAllowedHost(url: URL): boolean {
  return matchesOutboundHost(policy.allowHosts, url);
}

/** Resolver seam for tests. */
export type OutboundResolver = (hostname: string) => Promise<LookupAddress[]>;

const systemResolver: OutboundResolver = async (hostname) =>
  await dnsLookup(hostname, { all: true, order: "verbatim" });

let defaultResolver: OutboundResolver = systemResolver;

/** Test seam: the resolver every check uses when none is passed. Returns the restore function. */
export function overrideOutboundResolver(next: OutboundResolver): () => void {
  const previous = defaultResolver;
  defaultResolver = next;
  return () => {
    defaultResolver = previous;
  };
}

const BLOCKED = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15], // benchmarking, used inside networks
  ["224.0.0.0", 3],
] as const) {
  BLOCKED.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 96], // unspecified, loopback and IPv4-compatible
  ["::ffff:0:0:0", 96], // IPv4-translated
  ["64:ff9b::", 96], // NAT64 reaches IPv4
  ["64:ff9b:1::", 48], // local-use NAT64
  ["2001::", 32], // Teredo embeds IPv4
  ["2002::", 16], // 6to4 embeds IPv4
  ["fc00::", 7], // unique-local
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local
  ["ff00::", 8], // multicast
] as const) {
  BLOCKED.addSubnet(network, prefix, "ipv6");
}

/**
 * Whether a literal address is one a project URL may not reach. `BlockList` treats an IPv4-mapped
 * IPv6 address as its IPv4 address. Anything that is not a literal address is blocked.
 */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) {
    return true;
  }
  return BLOCKED.check(address, family === 4 ? "ipv4" : "ipv6");
}

/** Parse and apply the scheme rules; returns the URL. */
function parseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OutboundRefusedError("invalid-url");
  }
  // Both: `allowHttp` alone opens no host, and listing a host alone keeps it on https.
  const httpOk = policy.allowHttp && isAllowedHost(url);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && httpOk)) {
    throw new OutboundRefusedError("scheme-not-https");
  }
  if (url.username !== "" || url.password !== "") {
    throw new OutboundRefusedError("credentials-in-url");
  }
  return url;
}

function bareHost(url: URL): string {
  return normalizeHost(url.hostname);
}

async function addressesOf(hostname: string, resolve: OutboundResolver): Promise<LookupAddress[]> {
  const family = isIP(hostname);
  if (family !== 0) {
    return [{ address: hostname, family }];
  }
  try {
    return await resolve(hostname);
  } catch {
    throw new OutboundRefusedError("unresolvable");
  }
}

/** A listed host may reach a private address, never a metadata one (its name may resolve there). */
function refusedAddress(url: URL, address: string): boolean {
  return isAllowedHost(url) ? isMetadataHost(address) : isBlockedAddress(address);
}

/**
 * Resolve the host of a project-set URL and refuse it when any address is not public.
 *
 * @returns The checked addresses to connect to, in resolver order.
 * @throws {OutboundRefusedError} With a reason code and no address in the message.
 */
export async function assertOutboundUrl(
  raw: string,
  resolve: OutboundResolver = defaultResolver,
): Promise<LookupAddress[]> {
  const url = parseUrl(raw);
  const hostname = bareHost(url);
  if (isMetadataHost(hostname)) {
    throw new OutboundRefusedError("address-not-public");
  }
  const addresses = await addressesOf(hostname, resolve);
  if (addresses.length === 0) {
    throw new OutboundRefusedError("unresolvable");
  }
  if (addresses.some((a) => refusedAddress(url, a.address))) {
    throw new OutboundRefusedError("address-not-public");
  }
  return addresses;
}

/** Non-throwing {@link assertOutboundUrl}: the reason code, or null when the URL is acceptable. */
export async function checkOutboundUrl(
  raw: string,
  resolve: OutboundResolver = defaultResolver,
): Promise<OutboundReason | null> {
  try {
    await assertOutboundUrl(raw, resolve);
    return null;
  } catch (error) {
    if (error instanceof OutboundRefusedError) {
      return error.reason;
    }
    throw error;
  }
}

/** User-facing text for a refusal reason, safe to show in a form. */
export function outboundReasonText(reason: OutboundReason): string {
  const hint = OPERATOR_HINTS[reason];
  return `URL refused: ${MESSAGES[reason]}${hint ? `. ${hint}` : ""}`;
}

/** What the operator can change; shown beside the refusal so a project admin knows who to ask. */
const OPERATOR_HINTS: Partial<Record<OutboundReason, string>> = {
  "scheme-not-https":
    "Use an https URL, or ask the operator to allow this host in the outbound.allowHosts setting (SHELF_OUTBOUND_ALLOW_HOSTS) and turn on outbound.allowHttp (SHELF_OUTBOUND_ALLOW_HTTP)",
  "address-not-public":
    "A private host is refused unless the operator adds its exact hostname to the outbound.allowHosts setting (SHELF_OUTBOUND_ALLOW_HOSTS)",
};
