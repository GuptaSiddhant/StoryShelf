/**
 * The network path of a local capture browser (TB5 in docs/security/threat-model.md): a forward
 * proxy on the runner's loopback interface that every context of a local browser uses (Playwright's
 * per-context `proxy`). Chromium, Firefox (`FIREFOX_PREFS` in `launch.ts`) and WebKit send loopback
 * through it too. The build's own origin goes directly to the static server; plain `http` goes
 * through the outbound guard (`egress-forward.ts`); `https` and `wss` are `CONNECT` tunnels to a
 * checked, pinned address (`egress-tunnel.ts`). Because it is a proxy rather than request
 * interception, the browser keeps its HTTP cache, and a service worker's or WebSocket's traffic
 * takes the same path. A remote browser never uses it: it reaches the build over its own network.
 */
import type { OutboundResolver } from "@storyshelf/core/utils";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { forwardRequest, type GuardFetch } from "./egress-forward.ts";
import { openTunnel, type TunnelConnect } from "./egress-tunnel.ts";

/** The `proxy` option every context of a local capture browser takes. */
export interface ContextProxy {
  server: string;
}

/** A running egress proxy. */
export interface EgressProxy {
  /** The proxy option a browser context takes. */
  proxy: ContextProxy;
  close(): Promise<void>;
}

/** What the proxy needs: the build's own origin, and test seams for the network. */
export interface EgressProxyOptions {
  /** The static server's root URL; its origin is reached directly. */
  base: string;
  fetcher?: GuardFetch | undefined;
  resolve?: OutboundResolver | undefined;
  connect?: TunnelConnect | undefined;
  /** How long one guarded `http` request may take (`FORWARD_TIMEOUT_MS` by default). */
  timeoutMs?: number | undefined;
}

/** Start the proxy on an ephemeral loopback port. */
export async function startEgressProxy(options: EgressProxyOptions): Promise<EgressProxy> {
  const own = new URL(options.base).origin;
  const server = http.createServer((request, response) => {
    forwardRequest(request, response, {
      own,
      fetcher: options.fetcher,
      resolve: options.resolve,
      timeoutMs: options.timeoutMs,
    }).catch(ignore);
  });
  const tunnels = new Set<Duplex>();
  server.on("connect", (request, socket, head) => {
    tunnels.add(socket);
    socket.once("close", () => {
      tunnels.delete(socket);
    });
    openTunnel(request, socket, head, {
      own,
      resolve: options.resolve,
      connect: options.connect,
    }).catch(ignore);
  });
  // A WebSocket upgrade sent without CONNECT would bypass the tunnel's check; none is accepted.
  server.on("upgrade", (_request, socket) => {
    socket.destroy();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    proxy: { server: `http://127.0.0.1:${String(port)}` },
    close: async () => {
      server.closeAllConnections();
      // A socket handed to the `connect` listener is no longer the server's to close.
      for (const socket of tunnels) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}

/** Each handler answers its own failures; nothing is left to do with a rejection here. */
function ignore(): void {
  // The connection already closed.
}
