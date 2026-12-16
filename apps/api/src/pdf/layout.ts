// Step 3: from pages of lines to a flat list of headings, paragraphs and tables.
import { readingOrder } from "./columns.ts";
import { buildLines, type Cell, type Item, type Line, lineText, median } from "./lines.ts";
import { type Box, buildTable, findTables, includeSpanningHeader, type Table, titleAbove } from "./tables.ts";

/** How far the text is turned on the page. Items are stored as if the page were upright. */
export type Turn = 0 | 90 | 180 | 270;
export type PageText = { page: number; width: number; height: number; turn: Turn; items: Item[] };

export type TextPiece = { text: string; box: Box };
export type Block = { page: number } & (
  | { kind: "heading"; pieces: TextPiece[] }
  | { kind: "paragraph"; pieces: TextPiece[] }
  | { kind: "table"; table: Table }
);

const PAGE_NUMBER = /^(page\s*)?[-–—\s]*\d{1,4}(\s*(of|\/)\s*\d{1,4})?[-–—\s]*$/i;
const NUMBERED_HEADING =
  /^((\d{1,2}(\.\d{1,3})*\.?|\(\d{1,2}\)|[A-Z]\.|[IVX]{1,5}\.)\s+\p{Lu}|(article|section|chapter|part|schedule|appendix|annex|exhibit|table|figure)\s+[\dA-Z])/iu;

/** Dates, years and units say what a table means, even when every page repeats them. */
const GIVES_MEANING =
  /\b(19|20)\d\d\b|\b(january|february|march|april|may|june|july|august|september|october|november|december)\b|million|thousand|billion|percent|unaudited|[$€£¥₹%]/i;

/** Running headers and footers would otherwise cut into sentences and fill up search results. */
export function dropRepeatedEdges(pages: PageText[]): PageText[] {
  const key = (c: Cell) => c.text.replace(/\d+/g, "#").toLowerCase();
  const edges = pages.map((p) => {
    const lines = buildLines(p.items.filter((i) => i.baseline < 0.1 * p.height || i.baseline > 0.92 * p.height));
    return lines
      .filter((l) => l.top > p.height / 2 || !GIVES_MEANING.test(lineText(l)))
      .flatMap((line) => line.cells.map((cell) => ({ line, cell, key: key(cell) })));
  });
  const seenOn = new Map<string, number>();
  for (const cells of edges) for (const k of new Set(cells.map((c) => c.key))) seenOn.set(k, (seenOn.get(k) ?? 0) + 1);

  const kept = new Set<string>();
  return pages.map((page, n) => {
    const drop = edges[n]!.filter(({ cell, key: k }) => {
      if (PAGE_NUMBER.test(cell.text)) return true;
      if (seenOn.get(k)! < 3) return false;
      // Kept once: it may hold a fact, such as a document number or "Confidential".
      if (kept.has(k)) return true;
      kept.add(k);
      return false;
    });
    const isDropped = (i: Item) =>
      drop.some(({ line, cell }) => Math.abs(i.baseline - line.baseline) < 0.5 * line.size && i.x0 >= cell.x0 - 1 && i.x1 <= cell.x1 + 1);
    return drop.length ? { ...page, items: page.items.filter((i) => !isDropped(i)) } : page;
  });
}

/** The most common text size, by number of characters. */
export function bodySize(pages: PageText[]): number {
  const chars = new Map<number, number>();
  for (const item of pages.flatMap((p) => p.items)) {
    const size = Math.round(item.size * 2) / 2;
    chars.set(size, (chars.get(size) ?? 0) + item.text.length);
  }
  return [...chars].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
}

const asPiece = (l: Line): TextPiece => ({
  text: lineText(l),
  box: { x0: l.x0, top: l.top, x1: l.x1, bottom: l.bottom },
});

export function toBlocks(page: PageText, body: number): Block[] {
  return readingOrder(page.items).flatMap((flow) => {
    const blocks: Block[] = [];
    let at = 0;
    for (const run of findTables(flow)) {
      const { to } = run;
      const from = includeSpanningHeader(flow, run.from, to, at);
      const table = buildTable(flow.slice(from, to), titleAbove(flow, from));
      if (!table) continue;
      blocks.push(...toText(flow.slice(at, from), page.page, body), { kind: "table", page: page.page, table });
      at = to;
    }
    blocks.push(...toText(flow.slice(at), page.page, body));
    return blocks;
  });
}

function isHeading(text: string, size: number, body: number): boolean {
  if (text.length > 120 || !/\p{L}{2,}/u.test(text) || /^[•◦▪■□●○‣➢*–—-]/.test(text)) return false;
  if (size >= 1.15 * body) return true;
  if (/[.,;:]$/.test(text) && !/^\d+(\.\d+)*\.$/.test(text)) return false;
  const letters = text.replace(/[^\p{L}]/gu, "");
  const allCaps = letters.length >= 4 && letters === letters.toUpperCase() && letters !== letters.toLowerCase();
  return allCaps || (text.length <= 90 && NUMBERED_HEADING.test(text));
}

const STARTS_ITEM = /^([•◦▪■□●○‣➢*]|[–—-]\s|\(?([a-z]|[ivx]{1,4}|\d{1,2})[.)]\s)/i;

function toText(lines: Line[], page: number, body: number): Block[] {
  if (lines.length === 0) return [];
  const gaps = lines.slice(1).map((l, i) => l.baseline - lines[i]!.baseline);
  const leading = median(gaps.filter((g) => g > 0)) || body * 1.2;

  const blocks: Block[] = [];
  let group: Line[] = [];
  const close = () => {
    if (!group.length) return;
    const text = group.map(lineText).join(" ");
    const heading = group.length <= 3 && isHeading(text, median(group.map((l) => l.size)), body);
    blocks.push({ kind: heading ? "heading" : "paragraph", page, pieces: group.map(asPiece) });
    group = [];
  };
  for (const line of lines) {
    const last = group.at(-1);
    const text = lineText(line);
    const newBlock =
      last &&
      (line.baseline - last.baseline > 1.35 * leading ||
        line.baseline < last.baseline ||
        Math.abs(line.size - last.size) > 0.12 * Math.max(line.size, last.size) ||
        STARTS_ITEM.test(text) ||
        // "4.2 Termination" directly above its text, with no extra space.
        (group.length === 1 && isHeading(lineText(last), last.size, body)) ||
        (NUMBERED_HEADING.test(text) && isHeading(text, line.size, body)));
    if (newBlock) close();
    group.push(line);
  }
  close();
  return blocks;
}
