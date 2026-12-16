// Step 1 of reading a page: turn loose text items into lines of cells.
// A PDF has no words, lines or tables, only strings placed at coordinates.

/** A piece of text as the PDF places it. y grows downwards. */
export type Item = { text: string; x0: number; x1: number; baseline: number; size: number };

/** Text with no large gap inside it: a whole line of prose, or one table cell. */
export type Cell = { text: string; x0: number; x1: number };

export type Line = {
  cells: Cell[];
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  baseline: number;
  size: number;
};

/** A number as it appears in a table: 1,234 (5.6) $7 8% -9 — but also n/a style dashes. */
const NUMBER = /^[-+–−(]?\s*[$€£¥₹]?\s*[-–−(]?\d[\d,.' ]*\s*[%)]*\s*[%)xX]?(\s*\(?[a-z0-9]{1,2}\))?$/;
const DASH = /^[$€£¥₹]?\s*[-–—−]+$/;
const YEAR = /^(19|20)\d\d$/;

export const isNumeric = (s: string) => NUMBER.test(s) || DASH.test(s);
/** A number that is data. A bare year is more often a column heading. */
export const isValue = (s: string) => isNumeric(s) && !YEAR.test(s);

const DOT_LEADER = /(?:\s*[.·…]){4,}\s*/;
const CURRENCY_ONLY = /^[-–−(]?[$€£¥₹][-–−(]?$/;
const OPENING_ONLY = /^[-–−(]$/;
const CLOSING_ONLY = /^(%|\)|\)%|%\))$/;
const BULLET = /^([•◦▪■□●○‣➢*·–—-]|\(?([a-z]|[ivx]{1,4}|\d{1,2})[.)])$/i;
const SECTION_NUMBER = /^\d{1,2}(\.\d{1,3})*\.?$/;

/** "Revenue ........ 100" is a label and a value joined by dots, not one text. */
function splitDotLeaders(item: Item): Item[] {
  const parts = item.text.split(DOT_LEADER);
  if (parts.length === 1) return [item];
  const perChar = (item.x1 - item.x0) / item.text.length;
  let from = 0;
  return parts.flatMap((part) => {
    const text = part.trim();
    if (!text) return [];
    const start = item.text.indexOf(text, from);
    from = start + text.length;
    return [{ ...item, text, x0: item.x0 + start * perChar, x1: item.x0 + from * perChar }];
  });
}

/** Some PDFs store the end of one value and the "$" of the next as one text: ") $". */
function splitTrailingCurrency(item: Item): Item[] {
  const match = /^(.*[\d)%–—-])(\s+)([$€£¥₹])\s*$/.exec(item.text);
  if (!match) return [item];
  const perChar = (item.x1 - item.x0) / item.text.length;
  const signAt = item.x0 + (match[1]!.length + match[2]!.length) * perChar;
  return [
    { ...item, text: match[1]!, x1: item.x0 + match[1]!.length * perChar },
    { ...item, text: match[3]!, x0: signAt },
  ];
}

function toCells(items: Item[], size: number): Cell[] {
  const cells: Cell[] = [];
  for (const item of items.toSorted((a, b) => a.x0 - b.x0)) {
    const last = cells.at(-1);
    const gap = last ? item.x0 - last.x1 : 0;
    if (!last) {
      cells.push({ text: item.text, x0: item.x0, x1: item.x1 });
      continue;
    }
    // Some PDFs print the same text twice, slightly shifted, to make it look bold.
    if (gap < -0.5 * (item.x1 - item.x0) && last.text.endsWith(item.text)) continue;

    const text = item.text.trim();
    const numbersSideBySide = gap > 0.6 * size && isNumeric(last.text) && isNumeric(text);
    // The "$" of the next column often sits close to the number before it.
    const nextCurrency = gap > 0 && CURRENCY_ONLY.test(text) && /[\d)%–—-]$/.test(last.text.trim());
    if (gap > 1.3 * size || numbersSideBySide || nextCurrency) {
      cells.push({ text: item.text, x0: item.x0, x1: item.x1 });
    } else {
      const space = gap > 0.12 * size && !/\s$/.test(last.text) && !/^\s/.test(item.text);
      last.text += (space ? " " : "") + item.text;
      last.x1 = Math.max(last.x1, item.x1);
    }
  }
  for (const cell of cells) cell.text = cell.text.replace(/\s+/g, " ").trim();
  return joinStrays(cells.filter((c) => c.text), size);
}

/** Joins signs and bullets that stand apart from the text they belong to. */
function joinStrays(cells: Cell[], size: number): Cell[] {
  const out: Cell[] = [];
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i]!;
    const next = cells[i + 1];
    const last = out.at(-1);
    if (last && CLOSING_ONLY.test(cell.text) && /\d$/.test(last.text)) {
      last.text += cell.text;
      last.x1 = cell.x1;
    } else if (
      next &&
      isNumeric(next.text) &&
      (CURRENCY_ONLY.test(cell.text) ||
        // A lone dash in a column means "nothing". It is a minus sign only right next to its number.
        (OPENING_ONLY.test(cell.text) && next.x0 - cell.x1 < 0.6 * size))
    ) {
      cells[i + 1] = { text: `${cell.text}${next.text}`, x0: cell.x0, x1: next.x1 };
    } else if (
      next &&
      i === 0 &&
      (BULLET.test(cell.text) ||
        // "2.1   Termination" is a heading, but "1 | Widget | 5" is a table row.
        (cells.length === 2 && SECTION_NUMBER.test(cell.text) && !isNumeric(next.text)))
    ) {
      cells[i + 1] = { text: `${cell.text} ${next.text}`, x0: cell.x0, x1: next.x1 };
    } else {
      out.push({ ...cell });
    }
  }
  return out;
}

export function buildLines(items: Item[]): Line[] {
  const groups: { baseline: number; size: number; items: Item[] }[] = [];
  const visible = items.filter((i) => i.text.trim()).flatMap(splitDotLeaders).flatMap(splitTrailingCurrency);
  // Large text first: it sets the line, and a footnote mark then joins it instead of moving it.
  for (const item of visible.sort((a, b) => b.size * b.text.length - a.size * a.text.length)) {
    const group = groups.find((g) => Math.abs(g.baseline - item.baseline) < 0.4 * Math.max(g.size, Math.min(item.size, 1.5 * g.size)));
    if (group) group.items.push(item);
    else groups.push({ baseline: item.baseline, size: item.size, items: [item] });
  }
  return groups
    .map((g): Line => {
      const cells = toCells(g.items, g.size);
      return {
        cells,
        x0: cells[0]?.x0 ?? 0,
        x1: cells.at(-1)?.x1 ?? 0,
        top: g.baseline - 0.8 * g.size,
        bottom: g.baseline + 0.25 * g.size,
        baseline: g.baseline,
        size: g.size,
      };
    })
    .filter((l) => l.cells.length > 0)
    .sort((a, b) => a.baseline - b.baseline);
}

export const lineText = (line: Line) => line.cells.map((c) => c.text).join(" ");

export const median = (values: number[]): number => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};
