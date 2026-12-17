/**
 * The names an uploaded Storybook zip may hold, checked while it streams. The same rules as the
 * baseline reader (`isUnsafeEntryName`) and the manifest materializer: no empty, `.` or `..`
 * segment, no backslash, NUL, absolute path or drive letter. A name is written once: a duplicate,
 * or a file where the archive already put a directory (or the other way round), is refused, so the
 * extracted tree never depends on which write finished last.
 */
import { isUnsafeEntryName } from "../utils/zip-read.ts";
import { ZipInvalidError } from "./invalid-zip.ts";

/** The names one extraction has seen so far. */
export class EntryNames {
  readonly #files = new Set<string>();
  readonly #dirs = new Set<string>();

  /**
   * Record the entry `path`, or say why it is refused. A directory entry's one trailing `/` is
   * dropped before the checks.
   */
  claim(path: string, directory: boolean): ZipInvalidError | null {
    const name = directory && path.endsWith("/") ? path.slice(0, -1) : path;
    const segments = name.split("/");
    if (isUnsafeEntryName(name) || segments.includes("")) {
      return new ZipInvalidError("Unsafe entry name in uploaded Storybook");
    }
    if (this.#clashes(name, segments, directory)) {
      return new ZipInvalidError("Duplicate entry name in uploaded Storybook");
    }
    this.#remember(name, segments, directory);
    return null;
  }

  #clashes(name: string, segments: readonly string[], directory: boolean): boolean {
    const taken = this.#files.has(name) || (!directory && this.#dirs.has(name));
    return taken || ancestorsOf(segments).some((ancestor) => this.#files.has(ancestor));
  }

  #remember(name: string, segments: readonly string[], directory: boolean): void {
    for (const ancestor of ancestorsOf(segments)) {
      this.#dirs.add(ancestor);
    }
    (directory ? this.#dirs : this.#files).add(name);
  }
}

/** `a`, `a/b` for `a/b/c`: every directory the name sits in. */
function ancestorsOf(segments: readonly string[]): string[] {
  return segments.slice(0, -1).map((_segment, index) => segments.slice(0, index + 1).join("/"));
}
