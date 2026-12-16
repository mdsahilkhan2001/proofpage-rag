import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Extracted } from "./extract.ts";
import type { ChildMessage } from "./extract-child.ts";
import { ExtractError } from "./extract.ts";

const TIMEOUT_MS = 5 * 60_000;
const MEMORY_MB = 1024;

// The built bundle sits next to extract-child.js; in development tsx runs the .ts file.
const fromSource = import.meta.url.endsWith(".ts");
const child = fileURLToPath(new URL(fromSource ? "./extract-child.ts" : "./extract-child.js", import.meta.url));

/** The file was too much for the process that read it. */
export class ExtractCrash extends Error {}

export function runExtract(
  file: string,
  options: { maxPages: number; onPage?: (page: number, of: number) => void; signal?: AbortSignal },
): Promise<Extracted> {
  return new Promise((resolve, reject) => {
    const proc = fork(child, [file, String(options.maxPages)], {
      execArgv: [`--max-old-space-size=${MEMORY_MB}`, ...(fromSource ? ["--import", "tsx"] : [])],
      // It only needs to read one file, so it gets no keys and no database address.
      env: { PATH: process.env["PATH"], NODE_ENV: process.env["NODE_ENV"] },
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    const timer = setTimeout(() => proc.kill("SIGKILL"), TIMEOUT_MS);
    const stop = () => proc.kill("SIGKILL");
    options.signal?.addEventListener("abort", stop, { once: true });

    proc.on("message", (message: ChildMessage) => {
      if (message.type === "progress") options.onPage?.(message.page, message.of);
      else if (message.type === "done") resolve(message.result);
      else reject(new ExtractError(message.problem));
    });
    proc.on("error", reject);
    proc.on("exit", (code, signal) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", stop);
      // Does nothing if a result already arrived.
      reject(new ExtractCrash(`pdf reader stopped (${signal ?? code})`));
    });
  });
}
