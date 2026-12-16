// Step 4: pack blocks into chunks of about 500 tokens that still know where they came from.
import { countTokens } from "gpt-tokenizer";
import type { TextSpan } from "../db/schema.ts";
import type { Block, PageText, TextPiece } from "./layout.ts";
import { isValue } from "./lines.ts";
import { type Box, type Table, YEAR_LABEL } from "./tables.ts";

export const TARGET_TOKENS = 500;
const OVERLAP_TOKENS = 75;

/** Starts the line that names the labels standing above a part of a split table. */
export const LABELS_ABOVE = "Labels above these rows:";

export type ChunkDraft = {
  kind: "text" | "table";
  section: string | null;
  pageStart: number;
  pageEnd: number;
  text: string;
  tokens: number;
  spans: TextSpan[];
};

/** A longer "heading" is a sentence. Repeating it in front of every value would only confuse. */
const MAX_HEADER = 60;

type Part = { page: number; text: string; spans: TextSpan[]; tokens: number };
type ToFraction = (page: number, box: Box) => TextSpan["box"];

export function chunkBlocks(blocks: Block[], pages: PageText[]): ChunkDraft[] {
  const sizes = new Map(pages.map((p) => [p.page, p]));
  const clamp = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1e4) / 1e4;
  const toFraction: ToFraction = (page, b) => {
    const p = sizes.get(page)!;
    const [left, top, right, bottom] = [b.x0 / p.width, b.top / p.height, b.x1 / p.width, b.bottom / p.height];
    // Back to the page as it is displayed, so the highlight lands on the right spot.
    const box: TextSpan["box"] =
      p.turn === 90
        ? [1 - bottom, left, 1 - top, right]
        : p.turn === 180
          ? [1 - right, 1 - bottom, 1 - left, 1 - top]
          : p.turn === 270
            ? [top, 1 - right, bottom, 1 - left]
            : [left, top, right, bottom];
    return box.map(clamp) as TextSpan["box"];
  };
  const words = new Set(
    blocks.flatMap((b) =>
      b.kind === "table" ? [] : b.pieces.flatMap((p) => p.text.toLowerCase().match(/\p{L}+(-\p{L}+)*/gu) ?? []),
    ),
  );

  const chunks: ChunkDraft[] = [];
  let section: string | null = null; // the heading we are under now
  let startedIn: string | null = null; // the heading the current chunk began under
  let parts: Part[] = [];
  let fresh = 0; // parts added since the last chunk, so overlap alone never becomes a chunk
  const size = () => parts.reduce((n, p) => n + p.tokens, 0);

  const flush = (overlap: boolean) => {
    if (fresh > 0) chunks.push(join("text", startedIn, parts, "\n\n"));
    const last = parts.at(-1);
    parts = overlap && last && last.tokens <= OVERLAP_TOKENS ? [last] : [];
    fresh = 0;
  };

  let previousTable: { table: Table; page: number } | null = null;
  for (const block of mergeHeadings(blocks)) {
    if (block.kind === "table") {
      flush(false);
      const table = continueTable(block.table, block.page, previousTable);
      previousTable = { table, page: block.page };
      chunks.push(...chunkTable(table, block.page, section, toFraction));
      continue;
    }
    previousTable = null;
    const part = joinPieces(block.pieces, block.page, words, toFraction);
    if (block.kind === "heading") {
      // A short section stays with the next one, so a chunk isn't a lone sentence.
      if (size() > TARGET_TOKENS * 0.3) flush(false);
      section = part.text;
    }
    for (const piece of splitLong(part)) {
      if (size() + piece.tokens > TARGET_TOKENS) flush(true);
      if (fresh === 0) startedIn = section;
      parts.push(piece);
      fresh++;
    }
  }
  flush(false);
  return chunks;
}

/** A title printed over two lines arrives as two headings. */
function mergeHeadings(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const block of blocks) {
    const last = out.at(-1);
    if (
      block.kind === "heading" &&
      last?.kind === "heading" &&
      last.page === block.page &&
      last.pieces.length + block.pieces.length <= 3 &&
      sameSize(last.pieces.at(-1)!.box, block.pieces[0]!.box) &&
      block.pieces[0]!.box.top - last.pieces.at(-1)!.box.bottom < height(block.pieces[0]!.box) &&
      !/^\d/.test(block.pieces[0]!.text)
    ) {
      out[out.length - 1] = { ...last, pieces: [...last.pieces, ...block.pieces] };
    } else {
      out.push(block);
    }
  }
  return out;
}
const height = (b: Box) => b.bottom - b.top;
const sameSize = (a: Box, b: Box) => Math.abs(height(a) - height(b)) < 0.5;

function joinPieces(pieces: TextPiece[], page: number, words: Set<string>, toFraction: ToFraction): Part {
  let text = "";
  const spans: TextSpan[] = [];
  for (const piece of pieces) {
    if (text) {
      const broken = /(\p{L}+)-$/u.exec(text);
      const rest = /^\p{Ll}+/u.exec(piece.text);
      if (broken && rest) {
        // "informa-" + "tion": drop the hyphen only if the document uses the joined word elsewhere.
        const joined = (broken[1]! + rest[0]).toLowerCase();
        const hyphenated = `${broken[1]!}-${rest[0]}`.toLowerCase();
        if (words.has(joined) || !words.has(hyphenated)) text = text.slice(0, -1);
      } else {
        text += " ";
      }
    }
    const start = text.length;
    text += piece.text;
    spans.push({ page, start, end: text.length, box: toFraction(page, piece.box) });
  }
  return { page, text, spans, tokens: countTokens(text) };
}

/** Cuts a paragraph longer than a chunk at sentence ends, or at spaces if it has none. */
function splitLong(part: Part): Part[] {
  if (part.tokens <= TARGET_TOKENS) return [part];
  const out: Part[] = [];
  const perToken = part.text.length / part.tokens;
  const maxChars = Math.floor(TARGET_TOKENS * perToken * 0.9);
  let start = 0;
  while (start < part.text.length) {
    let end = Math.min(part.text.length, start + maxChars);
    if (end < part.text.length) {
      const window = part.text.slice(start, end);
      const sentence = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("; "));
      const space = window.lastIndexOf(" ");
      end = start + (sentence > maxChars / 2 ? sentence + 2 : space > 0 ? space + 1 : maxChars);
    }
    const text = part.text.slice(start, end);
    const spans = part.spans
      .filter((s) => s.end > start && s.start < end)
      .map((s) => ({ ...s, start: Math.max(0, s.start - start), end: Math.min(end, s.end) - start }));
    out.push({ page: part.page, text, spans, tokens: countTokens(text) });
    start = end;
  }
  return out;
}

/** A table that runs on to the next page often prints no headings there. */
function continueTable(table: Table, page: number, previous: { table: Table; page: number } | null): Table {
  if (!previous || page - previous.page > 1 || previous.table.headers.length !== table.headers.length) return table;
  if (!table.clear || !previous.table.clear || table.headers.some(Boolean)) return table;
  return { ...table, headers: previous.table.headers, title: table.title ?? previous.table.title };
}

/**
 * Each value is written next to its column heading: "Revenue | 2023: $10 | 2022: $9".
 * A quote from the row then carries the meaning of the number with it.
 */
export function rowText(cells: string[], headers: string[]): string {
  return cells
    .map((cell, i) => {
      const header = headers[i] ?? "";
      // A subtotal line without a label. Saying so keeps its numbers from being read as a label.
      if (i === 0 && !cell) return cells.some(Boolean) ? "(no label)" : "";
      const isData = i > 0 || isValue(cell);
      return isData && cell && header && header.length <= MAX_HEADER ? `${header}: ${cell}` : cell;
    })
    .join(" | ")
    .replace(/( \| )+$/, "")
    .trim();
}

function chunkTable(table: Table, page: number, section: string | null, toFraction: ToFraction): ChunkDraft[] {
  const head = [
    `Table${table.clear ? "" : " (unusual layout, shown as printed)"}${table.title ? `: ${table.title}` : ""}`,
    ...(table.headers.some(Boolean) ? [`Columns: ${table.headers.map((h) => h || "(no heading)").join(" | ")}`] : []),
  ].join("\n");
  const headPart: Part = { page, text: head, spans: [], tokens: countTokens(head) };

  const chunks: ChunkDraft[] = [];
  let rows: Part[] = [];
  // Lines with only a label: a period ("2021") and, inside it, groups ("Costs and expenses:").
  let period = "";
  let groups: string[] = [];
  let afterLabel = false;
  let partLabels = ""; // the labels in force where this part begins
  const flush = () => {
    const start: Part = partLabels ? { ...headPart, text: `${head}\n${LABELS_ABOVE} ${partLabels}` } : headPart;
    if (rows.length) chunks.push(join("table", section, [start, ...rows], "\n"));
    rows = [];
  };
  for (const row of table.rows) {
    const text = rowText(row.cells, table.headers);
    if (!text) continue;
    const part: Part = {
      page,
      text,
      spans: [{ page, start: 0, end: text.length, box: toFraction(page, row.box) }],
      tokens: countTokens(text) + 1,
    };
    const size = headPart.tokens + rows.reduce((n, r) => n + r.tokens, 0);
    if (rows.length && size + part.tokens > TARGET_TOKENS) flush();
    const isLabel = row.cells.length > 1 && row.cells.slice(1).every((c) => !c) && text.length <= 80;
    if (rows.length === 0) partLabels = [period, ...groups].filter(Boolean).join(" > ");
    if (isLabel && YEAR_LABEL.test(text)) {
      period = text;
      groups = [];
    } else if (isLabel) {
      // Two labels in a row are nested. One after data starts a new group.
      groups = afterLabel ? [...groups, text] : [text];
    }
    afterLabel = isLabel;
    rows.push(part);
  }
  flush();
  return chunks;
}

function join(kind: ChunkDraft["kind"], section: string | null, parts: Part[], glue: string): ChunkDraft {
  let text = "";
  const spans: TextSpan[] = [];
  for (const part of parts) {
    if (text) text += glue;
    const offset = text.length;
    text += part.text;
    spans.push(...part.spans.map((s) => ({ ...s, start: s.start + offset, end: s.end + offset })));
  }
  return {
    kind,
    section: section?.slice(0, 200) ?? null,
    pageStart: Math.min(...parts.map((p) => p.page)),
    pageEnd: Math.max(...parts.map((p) => p.page)),
    text,
    tokens: countTokens(text),
    spans,
  };
}
