import { createHash } from "node:crypto";
import { EMBEDDING_DIMENSIONS } from "../config.ts";
import type { Ai } from "./index.ts";

// For automated tests only (config.ts refuses it elsewhere). Texts that share words get
// similar vectors. It proves the plumbing works and says nothing about answer quality.
export const fakeAi: Ai = {
  embed: (texts) =>
    Promise.resolve(
      texts.map((text) => {
        const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
        for (const word of text.toLowerCase().match(/[\p{L}\d]+/gu) ?? ["empty"]) {
          const at = createHash("md5").update(word).digest().readUInt32BE(0) % EMBEDDING_DIMENSIONS;
          vector[at]!++;
        }
        const length = Math.hypot(...vector);
        return vector.map((v) => v / length);
      }),
    ),
  // Tests say what the model answers, see test/ask.test.ts.
  generate: () => Promise.reject(new Error("no fake answer was set up for this test")),
};
