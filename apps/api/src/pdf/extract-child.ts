// Reads one PDF in its own process. A hostile or huge file can crash or stall this
// process, but not the worker that looks after everyone else's documents.
import { readFile } from "node:fs/promises";
import { ExtractError, extractPdf, type Extracted, type ExtractProblem } from "./extract.ts";

export type ChildMessage =
  | { type: "progress"; page: number; of: number }
  | { type: "done"; result: Extracted }
  | { type: "problem"; problem: ExtractProblem };

const [file, maxPages] = process.argv.slice(2);
const send = (message: ChildMessage) =>
  new Promise<void>((resolve) => process.send!(message, undefined, {}, () => resolve()));

try {
  const result = await extractPdf(new Uint8Array(await readFile(file!)), {
    maxPages: Number(maxPages),
    onPage: (page, of) => void send({ type: "progress", page, of }),
  });
  await send({ type: "done", result });
} catch (err) {
  if (!(err instanceof ExtractError)) throw err;
  await send({ type: "problem", problem: err.problem });
}
process.disconnect();
