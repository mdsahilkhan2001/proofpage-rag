// Prints what ProofPage reads from a PDF: npm run read -w @proofpage/api -- file.pdf [from] [to]
import { readFile } from "node:fs/promises";
import { extractPdf } from "../src/pdf/extract.ts";

const [file, from = "1", to = from] = process.argv.slice(2);
const started = performance.now();
const result = await extractPdf(new Uint8Array(await readFile(file!)), { maxPages: 1000 });
const seconds = ((performance.now() - started) / 1000).toFixed(1);

for (const c of result.chunks.filter((c) => c.pageStart <= Number(to) && c.pageEnd >= Number(from))) {
  console.log(`\n--- ${c.kind}, page ${c.pageStart}-${c.pageEnd}, ${c.tokens} tokens, section: ${c.section ?? "none"}`);
  console.log(c.text);
}
const count = (q: string) => result.pages.filter((p) => p.quality === q).map((p) => p.page);
console.log(`\n${result.pageCount} pages in ${seconds}s, ${result.chunks.length} chunks (${result.chunks.filter((c) => c.kind === "table").length} tables), largest ${Math.max(...result.chunks.map((c) => c.tokens))} tokens`);
for (const q of ["doubtful", "scanned", "unreadable", "blank"]) if (count(q).length) console.log(`${q}: ${count(q).length} pages:`, count(q).slice(0, 30).join(", "));
