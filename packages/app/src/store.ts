import type { CaptureQueue } from "@storyshelf/core/adapter/capture-queue";
import type { CaptureRunner } from "@storyshelf/core/adapter/capture-runner";
import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import type { DesignProvider } from "@storyshelf/core/adapter/design";
import type { NotifierProvider } from "@storyshelf/core/adapter/notifier";
import type { StorageAdapter } from "@storyshelf/core/adapter/storage";
import type { Ai } from "@storyshelf/core/ai";
import type { BuildStatePublisher } from "@storyshelf/core/build-state";
import { createCatalogLoader, type CatalogLoader } from "@storyshelf/core/catalog";
import type { NotificationsConfig, ShelfConfig, UIConfig } from "@storyshelf/core/config";
import type { IntegrationStatus } from "@storyshelf/core/integrations";
import type { GitLinkConfig, Vapid } from "@storyshelf/core/integrations";
import type { Logger } from "@storyshelf/core/logger";
import type { GitConnectionModel, PublicOriginResolver } from "@storyshelf/core/models";
import type { AuthUser } from "@storyshelf/core/types";
import { AsyncLocalStorage } from "node:async_hooks";
import type { PublishService } from "./publish-setup.ts";

/** The nonce of one request's script policy, and whether a rendered page wrote it. */
export interface ScriptNonce {
  readonly value: string;
  used: boolean;
}

/** Request-scoped dependencies and session state. */
export interface Store {
  db: DatabaseAdapter;
  storage: StorageAdapter;
  config: ShelfConfig;
  ui: UIConfig;
  logger: Logger;
  user: AuthUser | null;
  authEnabled: boolean;
  /** The script policy's nonce; read it through `shell/script-nonce.ts` (absent in hand-built stores). */
  scriptNonce?: ScriptNonce | undefined;
  /** Raw session cookie value ("default" when anonymous); binds CSRF tokens. */
  sessionId: string;
  /** `options.testing` is set: capture, compare and baselines run here (ADR 0006). */
  testing: boolean;
  /** `options.skippedBuilds` is on: the skip-source and skipped-build endpoints answer (ADR 0044). */
  skippedBuilds?: boolean;
  enqueueCapture?: (buildId: string, reqId?: string) => Promise<void>;
  captureQueue?: CaptureQueue | null;
  /** This instance runs capture jobs itself, so retry and the compute-jobs controls apply. */
  capturesHere?: boolean;
  /** Publishing: completion and the `publish` job queue (absent in hand-built stores). */
  publish?: PublishService;
  /** Cancels the unfinished jobs of a build, of every kind (absent in hand-built stores). */
  cancelBuildJobs?: (buildId: string) => Promise<boolean>;
  /** Shows a build's state on its git channels (absent in hand-built stores: delivered inline). */
  buildState?: BuildStatePublisher;
  /** Explicit `testing.concurrency`; unset means sized from the hardware. */
  captureConcurrency?: number;
  /** `testing.leaseSeconds`; unset means the default lease (the Jobs tab flags jobs older than it). */
  leaseSeconds?: number | undefined;
  /**
   * The capture runner (`options.testing.runner`): its targets decide which browsers a project may
   * pick, and its image engine re-diffs, thumbnails and reports on the health page.
   */
  runner?: Pick<CaptureRunner, "metadata" | "images"> | undefined;
  /** The public origin: configured, detected from the platform, or reported by an admin (ADR 0007). */
  publicOrigin?: PublicOriginResolver | undefined;
  /** Design providers (Figma, …); empty when none is wired. */
  design: DesignProvider[];
  /** Notifiers offered to projects: registered and available (issue #1126). */
  notifiers: NotifierProvider[];
  /** The web push identity (ADR 0048); absent ⇒ push is off. */
  push?: Vapid | undefined;
  /**
   * Every integration kind with its standing (issue #1126); absent in hand-built stores, which
   * read as "everything wired is available".
   */
  integrations?: readonly IntegrationStatus[];
  /** Links declared in configuration: shown as managed, never edited here (ADR 0054, decision 9). */
  gitConfiguredLinks?: readonly GitLinkConfig[] | undefined;
  /** Brand/sender settings for outgoing notifications (`notifications.config`). */
  notificationsConfig?: NotificationsConfig;
  /** AI insights surface; absent ⇒ AI off site-wide. */
  ai?: Ai;
  /** The server's git connections, configured and stored (ADR 0054); absent in hand-built stores. */
  gitConnections?: GitConnectionModel;
}

const storage = new AsyncLocalStorage<Store>();

/** Run a function with the given request store in scope. */
export function runWithStore<T>(store: Store, fn: () => T): T {
  return storage.run(store, fn);
}

/** Return the current request store, throwing outside a request scope. */
export function getStore(): Store {
  const store = storage.getStore();
  if (!store) {
    throw new Error("Store not available. Use runWithStore().");
  }
  return store;
}

/**
 * Whether this instance has `testing` (`options.testing` is set): it captures and compares builds,
 * so pages layer snapshot data (screenshots, statuses, design links) onto what the catalog gives
 * them. Without it the same pages render from the published Storybook alone, and the routes
 * classified `testing` answer 404 (`requireTesting`).
 */
export function testingEnabled(store: Store = getStore()): boolean {
  return store.testing;
}

/** The catalog loader pages read; hand-built stores without one get an uncached loader. */
export function catalogOf(store: Store = getStore()): CatalogLoader {
  return (
    store.publish?.catalog ??
    createCatalogLoader({ db: store.db, storage: store.storage, logger: store.logger })
  );
}
