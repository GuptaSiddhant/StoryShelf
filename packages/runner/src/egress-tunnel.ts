/**
 * `CONNECT` tunnels through the capture browser's egress proxy (`egress-proxy.ts`): how the browser
 * reaches every `https` and `wss` host. The authority is checked with `assertOutboundUrl` as an
 * `https` URL (public addresses only, or an operator-listed host), and the tunnel connects to the
 * checked address itself, never resolving the name again. The bytes are relayed as they are: TLS
 * runs between the browser and the host, never through the runner. A refused authority answers
 * `403` and the connection closes.
 */
import { assertOutboundUrl, type OutboundResolver } from "@storyshelf/core/utils";
import type { IncomingMessage } from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";

/** Opens the upstream connection; `net.connect` outside tests. */
export type TunnelConnect = (options: { host: string; port: number }) => Duplex;

export interface TunnelOptions {
  /** The build's own origin (`http://127.0.0.1:<port>`); its authority connects directly. */
  own: string;
  resolve?: OutboundResolver | undefined;
  connect?: TunnelConnect | undefined;
}

/** Answer one `CONNECT`: a relayed tunnel to the checked address, or `403`. */
export async function openTunnel(
  request: IncomingMessage,
  client: Duplex,
  head: Buffer,
  options: TunnelOptions,
): Promise<void> {
  const gone = watchClient(client);
  const target = await tunnelTarget(request.url ?? "", options);
  if (target === null) {
    client.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    return;
  }
  if (gone() || client.destroyed) {
    client.destroy();
    return;
  }
  const connect = options.connect ?? ((to): Duplex => net.connect(to));
  relay(client, connect(target), head);
}

/**
 * Watch the browser's side while the name resolves: whether it hung up, since its `end` and
 * `close` are not emitted again for a listener added later.
 */
function watchClient(client: Duplex): () => boolean {
  let gone = false;
  const leave = (): void => {
    gone = true;
  };
  client.on("error", () => {
    client.destroy();
  });
  client.once("end", leave);
  client.once("close", leave);
  return () => gone;
}

/** Relay bytes both ways once `upstream` connects; either side closing ends the other. */
function relay(client: Duplex, upstream: Duplex, head: Buffer): void {
  upstream.on("error", () => {
    client.destroy();
  });
  client.once("close", () => {
    upstream.destroy();
  });
  upstream.once("connect", () => {
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) upstream.write(head);
    upstream.pipe(client);
    client.pipe(upstream);
  });
}

/** Where a `CONNECT` authority may go: the own origin as named, else its checked address; null when refused. */
export async function tunnelTarget(
  authority: string,
  options: Pick<TunnelOptions, "own" | "resolve">,
): Promise<{ host: string; port: number } | null> {
  const url = parseAuthority(authority);
  if (url === null) {
    return null;
  }
  const own = new URL(options.own);
  const port = Number(url.port || "443");
  if (url.hostname === own.hostname && String(port) === own.port) {
    return { host: own.hostname, port };
  }
  return await checkedAddress(url, port, options.resolve);
}

/** The first address the outbound guard accepted for `url`, or null when it refused. */
async function checkedAddress(
  url: URL,
  port: number,
  resolve: OutboundResolver | undefined,
): Promise<{ host: string; port: number } | null> {
  try {
    const [first] = await assertOutboundUrl(url.href, resolve);
    return first ? { host: first.address, port } : null;
  } catch {
    return null;
  }
}

/** A `CONNECT` authority as an `https` URL, or null when it is not one. */
function parseAuthority(authority: string): URL | null {
  try {
    return new URL(`https://${authority}/`);
  } catch {
    return null;
  }
}
