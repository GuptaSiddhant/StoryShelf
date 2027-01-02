import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin.ts", import.meta.url));

/** `storyshelf-server` in a process of its own, from source; `preload` is a module it loads first. */
export function spawnBin(args: string[], preload?: string): ReturnType<typeof spawn> {
  const loaded = preload === undefined ? [] : ["--import", preload];
  return spawn(process.execPath, ["--conditions=source", ...loaded, bin, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** A running `serve`: its address, and how to stop it. */
export interface RunningServer {
  url: string;
  /** Stop with `signal` (default SIGTERM) and wait for the exit. */
  stop: (signal?: NodeJS.Signals) => Promise<void>;
}

/** A port nothing listens on (`serve` takes no "any free port"). */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0);
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}

/** Start `serve` for the instance in `dir` on a free port and wait until it listens. */
export async function startServerProcess(dir: string): Promise<RunningServer> {
  const child = spawnBin(["serve", "--dir", dir, "--port", String(await freePort())]);
  const exited = once(child, "exit");
  const url = await new Promise<string>((resolve, reject) => {
    let output = "";
    const read = (chunk: Buffer): void => {
      output += chunk.toString();
      const found = /listening on (?<url>\S+)/u.exec(output)?.groups?.["url"];
      if (found !== undefined) resolve(found);
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.once("exit", () => {
      reject(new Error(`serve ended before it listened: ${output}`));
    });
  });
  return {
    url,
    stop: async (signal = "SIGTERM") => {
      child.kill(signal);
      await exited;
    },
  };
}
