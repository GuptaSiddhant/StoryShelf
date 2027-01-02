/**
 * Storage adapter interface: binary objects for screenshots, diffs, and archives.
 */
import type { Buffer } from "node:buffer";
import type { Readable } from "node:stream";
import type { Adapter } from "./metadata.ts";

/** Blob storage abstraction for screenshots, diffs and Storybook archives. */
export interface StorageAdapter extends Adapter<{ readonly category: "storage" }> {
  /**
   * The absolute directory that holds every object, each at its key, when the objects are plain
   * files on this host. Only such an adapter sets it: `storyshelf-server backup` reads the files there.
   */
  readonly localDirectory?: string;
  /** Read the bytes stored at `path`. */
  read(path: string): Promise<Buffer>;
  /** Write `data` to `path`, creating parent directories as needed. */
  write(path: string, data: Buffer): Promise<void>;
  /** Delete the object at `path` if it exists. */
  delete(path: string): Promise<void>;
  /** Return whether an object exists at `path`. */
  exists(path: string): Promise<boolean>;
  /** List object paths under the given key prefix. */
  list(prefix: string): Promise<string[]>;
  /**
   * Stream `stream` to `path`, creating parent directories as needed.
   * Resolves when the stream is fully consumed and persisted.
   */
  writeStream(path: string, stream: Readable): Promise<void>;
  /**
   * Open a stream for the bytes stored at `path`.
   * Rejects when no object exists at `path`.
   */
  readStream(path: string): Promise<Readable>;
}
