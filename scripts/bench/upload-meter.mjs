// oxlint-disable-next-line unicorn/no-abusive-eslint-disable
/* oxlint-disable */
/**
 * What one upload cost (#1735): the bytes the CLI sent to `/content`, the server's CPU while it
 * answered, and what compressing those bytes takes. The server runs in this process, so its CPU is
 * `process.cpuUsage()` around the request, zlib's thread pool included.
 */
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { round } from "./instrument.mjs";

const zip = promisify(gzip);
const unzip = promisify(gunzip);
const cpuMs = (since) => {
  const { user, system } = process.cpuUsage(since);
  return (user + system) / 1000;
};

/** Wrap the app's `fetch`; `meter.take()` reports the `/content` requests since the last call. */
export function meterUploads(fetchApp) {
  let requests = [];
  const meteredFetch = async (request, ...rest) => {
    if (!new URL(request.url).pathname.endsWith("/content"))
      return await fetchApp(request, ...rest);
    const copy = request.clone();
    const body = Buffer.from(await copy.arrayBuffer());
    const parsed = new Request(request.url, { method: "POST", headers: request.headers, body });
    const started = process.cpuUsage();
    const response = await fetchApp(parsed, ...rest);
    requests.push({ request: parsed, body, serverCpu: cpuMs(started) });
    return response;
  };
  const take = async () => {
    const taken = requests;
    requests = [];
    const total = { wireBytes: 0, fileBytes: 0, gzipFiles: 0, gzipMs: 0, serverCpuMs: 0 };
    for (const { request, body, serverCpu } of taken) {
      total.wireBytes += body.length;
      total.serverCpuMs += serverCpu;
      const form = await new Response(body, { headers: request.headers }).formData();
      for (const [name, value] of form.entries()) {
        const sent = Buffer.from(await value.arrayBuffer());
        if (!name.startsWith("gzip:")) {
          total.fileBytes += sent.length;
          continue;
        }
        // Compress again, as the CLI did, to time it on its own.
        const original = await unzip(sent);
        const started = performance.now();
        await zip(original, { level: 6 });
        total.gzipMs += performance.now() - started;
        total.fileBytes += original.length;
        total.gzipFiles += 1;
      }
    }
    return { ...total, gzipMs: round(total.gzipMs), serverCpuMs: round(total.serverCpuMs) };
  };
  return { fetch: meteredFetch, take };
}
