import { open } from "node:fs/promises";

/** Flush a directory, so a rename, a new file or a removal in it survives a power cut. */
export async function syncDirectory(dir: string): Promise<void> {
  try {
    await using handle = await open(dir, "r");
    await handle.sync();
  } catch {
    // Not every platform can: Windows cannot open a directory. The change itself is still atomic.
  }
}
