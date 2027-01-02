/** Handlers for the build upload endpoints: zip, dedup, content and manifest (`builds.ts`). */
import { DEFAULT_MAX_UPLOAD_BYTES } from "@storyshelf/core/config";
import { BuildModel } from "@storyshelf/core/models";
import { ContentCollectingError, recordContentUses } from "@storyshelf/core/publish";
import type { Build } from "@storyshelf/core/schema";
import { contentKey, isContentHash, storybookZipPath } from "@storyshelf/core/utils";
import type { HonoRequest } from "hono";
import { HTTPException } from "hono/http-exception";
import { createHash } from "node:crypto";
import { getStore } from "../store.ts";
import { storeUploadStream } from "./builds.handlers.ts";
import { expandGzip, GZIP_PREFIX, GzipPartError, MAX_EXPANDED_BYTES } from "./content-encoding.ts";
import { discardZip, planUpload, publishUpload } from "./publish-upload.ts";
import { withUploadStorage } from "./upload-storage-errors.ts";

/** A file of a manifest: its path, its content hash and its size. */
export interface ManifestFile {
  rel: string;
  hash: string;
  size: number;
}

/** SHA-256 of the manifest with its paths sorted, so the same files hash the same in any order. */
export function manifestHash(manifest: Record<string, string>): string {
  const sorted = Object.entries(manifest).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

/** Store the manifest and complete publishing: the files are content-addressed, nothing to extract. */
async function writeManifest(
  projectId: string,
  buildId: string,
  files: ManifestFile[],
  manifest: Record<string, string>,
): Promise<void> {
  await recordUses(projectId, buildId, files);
  await withUploadStorage("manifest", buildId, async () => {
    await getStore().storage.write(
      `${projectId}/builds/${buildId}/storybook/manifest.json`,
      Buffer.from(JSON.stringify(manifest)),
    );
  });
  await getStore().publish?.completer.complete(buildId, { ok: true });
}

/** Claim the manifest for the build: false when this very manifest was already accepted. */
async function claimOnce(builds: BuildModel, buildId: string, sha256: string): Promise<boolean> {
  const claim = await builds.claimManifest(buildId, sha256);
  if (claim === "conflict") {
    throw new HTTPException(409, { message: "This build already accepted a different manifest" });
  }
  return claim !== "duplicate";
}

/**
 * Write-once publish: the first manifest of a build claims it and publishes; the same one again
 * resolves false (nothing to do) and another is a 409. A publish that fails gives the claim back.
 */
export async function publishManifest(
  projectId: string,
  buildId: string,
  files: ManifestFile[],
  manifest: Record<string, string>,
): Promise<boolean> {
  const builds = new BuildModel(getStore().db);
  const sha256 = manifestHash(manifest);
  if (!(await claimOnce(builds, buildId, sha256))) return false;
  try {
    await writeManifest(projectId, buildId, files, manifest);
  } catch (error) {
    await builds.releaseManifest(buildId, sha256);
    throw error;
  }
  return true;
}

/** The path-to-hash manifest of the files, in the order given. */
export function manifestOf(files: readonly ManifestFile[]): Record<string, string> {
  const manifest: Record<string, string> = {};
  for (const file of files) {
    manifest[file.rel] = file.hash;
  }
  return manifest;
}

/** Decide how the stored zip is published; a zip this host cannot publish is removed and refused. */
async function planOrDiscard(
  zipBytes: number,
  projectId: string,
  buildId: string,
): Promise<"inline" | "job"> {
  try {
    return planUpload(zipBytes);
  } catch (error) {
    await discardZip(projectId, buildId);
    throw error;
  }
}

/** Stream the zip into storage, publish it (inline or as a job) and return the published build. */
export async function storeZipUpload(
  projectId: string,
  build: Build,
  body: ReadableStream<Uint8Array> | null,
  requestId: string | undefined,
): Promise<Build> {
  if (build.status === "failed") {
    throw new HTTPException(409, {
      message: `Build ${build.id} failed; run storyshelf upload again to create a new build`,
    });
  }
  const maxBytes = getStore().config.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  const zipBytes = await withUploadStorage("zip", build.id, async () => {
    return await storeUploadStream(
      getStore().storage,
      storybookZipPath(projectId, build.id),
      body,
      maxBytes,
    );
  });
  const route = await planOrDiscard(zipBytes, projectId, build.id);
  const published = await publishUpload(route, build, requestId);
  await getStore().enqueueCapture?.(build.id, requestId);
  return published;
}

/** The hashes the storage does not hold yet, in the order given. */
export async function missingHashes(hashes: readonly string[]): Promise<string[]> {
  const needed: string[] = [];
  for (const hash of hashes) {
    // oxlint-disable-next-line no-await-in-loop -- one lookup at a time keeps storage load flat
    if (!(await getStore().storage.exists(contentKey(hash)))) {
      needed.push(hash);
    }
  }
  return needed;
}

/** Record the build's use of each stored blob; a blob a collector already claimed is a 409 to retry. */
export async function recordUses(
  projectId: string,
  buildId: string,
  files: readonly { hash: string }[],
  sizes?: ReadonlyMap<string, number>,
): Promise<void> {
  try {
    await recordContentUses(
      getStore().db,
      getStore().storage,
      { projectId, buildId },
      files.map((file) => file.hash),
      undefined,
      sizes,
    );
  } catch (error) {
    if (!(error instanceof ContentCollectingError)) throw error;
    throw new HTTPException(409, {
      message: "Some content was being collected: upload the missing files again and retry",
    });
  }
}

/** Answer 400 and log only the reason: the refused value is never logged or echoed. */
function refuseUpload(reason: string, message: string): never {
  getStore().logger.warn({ reason }, "content upload refused");
  throw new HTTPException(400, { message });
}

/** Answer 400 for a hash that is not a SHA-256 hex digest. */
function refuseInvalidHash(hash: string): void {
  if (!isContentHash(hash)) refuseUpload("invalid content hash", "Invalid content hash");
}

/**
 * The shared `content/<hash>` blob belongs to no project, so its bytes must be what its name says:
 * an upload whose SHA-256 differs from its hash is refused, or one project could plant bytes under
 * a hash another project's manifest names.
 */
function refuseMismatch(hash: string, buffer: Buffer): void {
  const digest = createHash("sha256").update(buffer).digest("hex");
  if (digest !== hash)
    refuseUpload("content does not match its hash", "Content does not match its hash");
}

/** What is left of a request's expansion budget; each compressed file takes its size from it. */
interface ExpansionBudget {
  left: number;
}

/** The original bytes of a compressed part, or the refusal a plain upload of them would get. */
async function expandedPart(data: Buffer, budget: ExpansionBudget): Promise<Buffer> {
  try {
    const expanded = await expandGzip(data, budget.left);
    budget.left -= expanded.length;
    return expanded;
  } catch (error) {
    if (!(error instanceof GzipPartError)) throw error;
    if (error.reason === "too-large") {
      getStore().logger.warn({ reason: "expanded size over limit" }, "content upload refused");
      throw new HTTPException(413, { message: "Upload exceeds size limit" });
    }
    return refuseUpload("content is not a whole gzip stream", "Content does not match its hash");
  }
}

/** One part of a multipart upload, expanded if it is marked compressed, checked against its hash. */
async function verifiedPart(
  name: string,
  value: FormDataEntryValue,
  budget: ExpansionBudget,
): Promise<{ hash: string; buffer: Buffer }> {
  if (!(value instanceof File)) refuseUpload("not a file", "Only files can be uploaded");
  const compressed = name.startsWith(GZIP_PREFIX);
  const hash = compressed ? name.slice(GZIP_PREFIX.length) : name;
  refuseInvalidHash(hash);
  const sent = Buffer.from(await value.arrayBuffer());
  const buffer = compressed ? await expandedPart(sent, budget) : sent;
  refuseMismatch(hash, buffer);
  return { hash, buffer };
}

/**
 * The files of a multipart content upload; each key is a valid hash and names its own bytes. One
 * part at a time, so one request expands one file at a time and never past `maxExpandedBytes`.
 */
export async function verifiedUploads(
  form: FormData,
  maxExpandedBytes: number = MAX_EXPANDED_BYTES,
): Promise<{ hash: string; buffer: Buffer }[]> {
  const budget = { left: maxExpandedBytes };
  const files: { hash: string; buffer: Buffer }[] = [];
  for (const [name, value] of form.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- sequential expansion bounds memory and CPU
    files.push(await verifiedPart(name, value, budget));
  }
  return files;
}

/** Write one content blob under its hash. */
async function writeContent(buildId: string, hash: string, buffer: Buffer): Promise<void> {
  await withUploadStorage("content", buildId, async () => {
    await getStore().storage.write(contentKey(hash), buffer);
  });
}

/** Store the files of a multipart upload; every file is checked before anything is written. */
async function storeMultipart(projectId: string, buildId: string, form: FormData): Promise<void> {
  const files = await verifiedUploads(form);
  for (const { hash, buffer } of files) {
    // oxlint-disable-next-line no-await-in-loop -- one write at a time keeps the order stable
    await writeContent(buildId, hash, buffer);
  }
  const sizes = new Map(files.map(({ hash, buffer }) => [hash, buffer.length]));
  await recordUses(projectId, buildId, files, sizes);
}

/** Store one file sent with `PUT`-style semantics: the hash travels in `x-content-hash`. */
async function storeSingle(projectId: string, buildId: string, req: HonoRequest): Promise<void> {
  const hash = req.header("x-content-hash") ?? "";
  refuseInvalidHash(hash);
  const buffer = Buffer.from(await req.arrayBuffer());
  refuseMismatch(hash, buffer);
  await writeContent(buildId, hash, buffer);
  await recordUses(projectId, buildId, [{ hash }], new Map([[hash, buffer.length]]));
}

/** Store the content of a build: a multipart form of files, or a single file with a hash header. */
export async function storeContentUpload(
  projectId: string,
  buildId: string,
  req: HonoRequest,
): Promise<void> {
  const contentType = req.header("content-type") ?? "";
  await (contentType.includes("multipart/")
    ? storeMultipart(projectId, buildId, await req.formData())
    : storeSingle(projectId, buildId, req));
}
