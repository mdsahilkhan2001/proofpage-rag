// Puts a page into reading order: down the first column of text, then the next.
// Columns are found before lines are built. The other way round, text from two columns that
// happens to sit at the same height is glued into one line and can't be told apart again.
import { buildLines, type Item, type Line, lineText, median } from "./lines.ts";

/** Each returned list is one stretch of text to be read from top to bottom. */
export function readingOrder(items: Item[], depth = 0): Line[][] {
  if (items.length === 0) return [];
  if (depth < 4) {
    for (const gutter of findGutters(items)) {
      const flows = splitAt(items, gutter, depth);
      if (flows) return flows;
    }
  }
  const lines = buildLines(items);
  return lines.length ? [lines] : [];
}

/**
 * Splits where text runs in two columns. Text that crosses the gutter (a heading, a wide
 * table) divides the page into bands, and each band is judged on its own.
 */
function splitAt(items: Item[], gutter: number, depth: number): Line[][] | null {
  const crossing = items.filter((i) => i.x0 < gutter - 1 && i.x1 > gutter + 1);
  // Everything on the same line as crossing text belongs with it.
  const isFull = (i: Item) => crossing.some((c) => Math.abs(c.baseline - i.baseline) < 0.5 * Math.max(c.size, i.size));
  const sorted = items.toSorted((a, b) => a.baseline - b.baseline);

  const bands: { full: boolean; items: Item[] }[] = [];
  for (const item of sorted) {
    const full = isFull(item);
    const last = bands.at(-1);
    if (last?.full === full) last.items.push(item);
    else bands.push({ full, items: [item] });
  }

  const flows: Line[][] = [];
  let rest: Item[] = [];
  let found = false;
  const closeRest = () => {
    flows.push(...readingOrder(rest, 4));
    rest = [];
  };
  for (const band of bands) {
    const left = band.items.filter((i) => i.x1 <= gutter + 1);
    const right = band.items.filter((i) => i.x1 > gutter + 1);
    if (!band.full && isText(left, depth) && isText(right, depth)) {
      found = true;
      closeRest();
      flows.push(...readingOrder(left, depth + 1), ...readingOrder(right, depth + 1));
    } else {
      rest.push(...band.items);
    }
  }
  closeRest();
  return found ? flows : null;
}

/** One column of prose, or several next to each other: with three columns, one side holds two. */
function isText(items: Item[], depth: number): boolean {
  if (isProse(items)) return true;
  if (depth >= 3 || items.length < 6) return false;
  return findGutters(items).some((gutter) => {
    const left = items.filter((i) => i.x1 <= gutter + 1);
    const right = items.filter((i) => i.x0 >= gutter - 1);
    if (left.length + right.length < 0.95 * items.length) return false;
    return isText(left, depth + 1) && isText(right, depth + 1);
  });
}

/** Prose fills the width of its column. Cells of a table are short and leave gaps. */
function isProse(items: Item[]): boolean {
  const lines = buildLines(items);
  if (lines.length < 3) return false;
  const width = Math.max(...lines.map((l) => l.x1)) - Math.min(...lines.map((l) => l.x0));
  const fill = lines.map((l) => l.cells.reduce((sum, c) => sum + c.x1 - c.x0, 0) / width);
  const sentences = lines.filter((l) => /\p{L}{2,}.*\s.*\p{L}{2,}/u.test(lineText(l))).length;
  return median(fill) > 0.65 && sentences / lines.length > 0.6;
}

/** Vertical strips that (almost) no text touches, best first. */
function findGutters(items: Item[]): number[] {
  const x0 = Math.min(...items.map((i) => i.x0));
  const x1 = Math.max(...items.map((i) => i.x1));
  const size = median(items.map((i) => i.size));
  const bins = Math.max(1, Math.ceil(x1 - x0)); // one point each
  // How much height of text touches each strip.
  const covered = new Array<number>(bins + 1).fill(0);
  for (const i of items) {
    for (let b = Math.floor(i.x0 - x0); b <= Math.min(bins, i.x1 - x0); b++) covered[b]! += i.size;
  }
  const limit = 0.3 * Math.max(...covered);
  const strips: { at: number; text: number; width: number }[] = [];
  let start: number | null = null;
  for (let b = Math.floor(bins * 0.1); b <= bins * 0.9; b++) {
    if (covered[b]! <= limit) {
      start ??= b;
      continue;
    }
    if (start !== null && b - start >= 0.6 * size) {
      const strip = covered.slice(start, b);
      strips.push({ at: x0 + (start + b) / 2, text: Math.min(...strip), width: b - start });
    }
    start = null;
  }
  return strips
    .sort((a, b) => a.text - b.text || b.width - a.width)
    .slice(0, 5)
    .map((s) => s.at);
}
