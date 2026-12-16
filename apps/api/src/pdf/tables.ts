// Step 2: find tables in a run of lines and rebuild their rows and columns.
import { isValue, type Cell, type Line, lineText, median } from "./lines.ts";

/** A year or date that stands alone, as the label of a block of rows. */
export const YEAR_LABEL = /^((year|quarter|period)s? ended )?((january|february|march|april|may|june|july|august|september|october|november|december)( \d{1,2},?)? )?(19|20)\d\d:?$/i;

export type Box = { x0: number; top: number; x1: number; bottom: number };
export type TableRow = { cells: string[]; box: Box };
export type Table = {
  title: string | null;
  /** One heading per column, "" when the table doesn't give one. */
  headers: string[];
  rows: TableRow[];
  /** False when values or headings couldn't be placed in one column without guessing. */
  clear: boolean;
  size: number;
};

/** Finds the line ranges [from, to) that look like tables. */
export function findTables(lines: Line[]): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = [];
  const closeTo = (a: Line, b: Line) => b.top - a.bottom < 1.6 * Math.max(a.size, b.size);
  const left = Math.min(...lines.map((l) => l.x0));
  const width = Math.max(...lines.map((l) => l.x1)) - left;
  // A full line of text between two tables ends the first one. Row labels are shorter.
  const isSentence = (l: Line) => l.cells.length === 1 && l.cells[0]!.text.length > 60 && l.x1 - l.x0 > 0.55 * width;
  let i = 0;
  while (i < lines.length) {
    if (lines[i]!.cells.length < 2) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < lines.length && closeTo(lines[end - 1]!, lines[end]!) && !isSentence(lines[end]!)) {
      if (lines[end]!.cells.length >= 2) {
        end++;
        continue;
      }
      // A lone label ("Operating expenses:") belongs to the table if more rows follow soon.
      const next = lines.findIndex((l, k) => k > end && l.cells.length >= 2);
      const gapFree = next > 0 && next - end <= 3 && lines.slice(end, next).every((l, k) => !isSentence(l) && closeTo(l, lines[end + k + 1]!));
      if (!gapFree) break;
      end = next;
    }
    const run = lines.slice(i, end);
    const multi = run.filter((l) => l.cells.length >= 2);
    const withValues = multi.filter((l) => l.cells.slice(1).some((c) => isValue(c.text)));
    const enough = multi.length >= 3 || (multi.length === 2 && withValues.length >= 1);
    if (enough && multi.length / run.length >= 0.4) {
      found.push({ from: i, to: end });
      i = end;
    } else {
      i++;
    }
  }
  return found;
}

type Column = { x0: number; x1: number };

/** Columns are the strips of the page that stay empty between cells in (almost) every row. */
function findColumns(rows: Line[], size: number): Column[] {
  const x0 = Math.min(...rows.map((l) => l.x0));
  const x1 = Math.max(...rows.map((l) => l.x1));
  const step = Math.max(size / 8, (x1 - x0) / 1500);
  const bins = Math.ceil((x1 - x0) / step) + 1;
  const covered = new Array<number>(bins).fill(0);
  for (const row of rows) {
    for (const c of row.cells) {
      const last = Math.floor((c.x1 - x0) / step);
      for (let b = Math.floor((c.x0 - x0) / step); b <= last; b++) covered[b]!++;
    }
  }
  // One odd row (a note, a subtotal) may cross the gap in a longer table.
  const allowed = rows.length >= 6 ? Math.max(1, Math.floor(rows.length * 0.1)) : 0;
  const columns: Column[] = [];
  let start: number | null = null;
  let empty = 0;
  const minGap = Math.max(1, Math.floor((0.45 * size) / step));
  for (let b = 0; b <= bins; b++) {
    const isEmpty = b === bins || covered[b]! <= allowed;
    if (!isEmpty) {
      start ??= b;
      empty = 0;
    } else if (start !== null) {
      empty++;
      if (empty >= minGap || b === bins) {
        columns.push({ x0: x0 + start * step, x1: x0 + (b - empty + 1) * step });
        start = null;
      }
    }
  }
  return columns;
}

const overlap = (c: Cell, col: Column) => Math.min(c.x1, col.x1) - Math.max(c.x0, col.x0);

function nearestColumn(cell: Cell, columns: Column[]): number {
  let best = 0;
  for (let i = 1; i < columns.length; i++) {
    const a = overlap(cell, columns[i]!);
    const b = overlap(cell, columns[best]!);
    if (a > b) best = i;
  }
  return best;
}

const boxOf = (line: Line): Box => ({ x0: line.x0, top: line.top, x1: line.x1, bottom: line.bottom });
const union = (a: Box, b: Box): Box => ({
  x0: Math.min(a.x0, b.x0),
  top: Math.min(a.top, b.top),
  x1: Math.max(a.x1, b.x1),
  bottom: Math.max(a.bottom, b.bottom),
});

/** Returns null when no stable columns are found: then the lines are kept as plain text. */
export function buildTable(allLines: Line[], titleText: string | null): Table | null {
  let lines = allLines;
  let title = titleText;
  const size = median(lines.map((l) => l.size));
  const multi = lines.filter((l) => l.cells.length >= 2);
  const withValues = multi.filter((l) => l.cells.some((c, i) => i > 0 && isValue(c.text)));
  // Headings often span several columns, so rows with data decide where the columns are.
  const columns = findColumns(withValues.length >= 2 ? withValues : multi, size);
  if (columns.length < 2 || columns.length > 20) return null;

  // "(in millions)" centred over the whole table describes all of it.
  while (lines[0]!.cells.length === 1 && lines[0]!.x0 <= columns[0]!.x1 && lines.length > 2) {
    title = [title, lineText(lines[0]!)].filter(Boolean).join(" ");
    lines = lines.slice(1);
  }

  const firstData = lines.findIndex((l) => l.cells.some((c, i) => (i > 0 || l.x0 > columns[0]!.x1) && isValue(c.text)));
  // In a table of words, the first row is taken as the heading.
  const firstRow = lines[0]!.cells;
  const looksLikeHeading = firstRow.length >= 2 && firstRow.every((c) => c.text.length <= 40 && !/[.;]$/.test(c.text));
  let headerCount = withValues.length >= 1 ? Math.min(Math.max(firstData, 0), 6) : looksLikeHeading ? 1 : 0;
  // "Revenues:" below the years is the first row, not a heading.
  while (headerCount > 0 && lines[headerCount - 1]!.cells.every((c) => c.x1 <= columns[0]!.x1 + 1 || c.x0 < columns[0]!.x0 + 1)) {
    if (lines[headerCount - 1]!.cells.length > 1) break;
    headerCount--;
  }
  const { headers, clear } = readHeaders(lines.slice(0, headerCount), columns);

  // "2023 | Manufacturing | McLane": the year labels the first block of rows. Kept as a
  // heading, it would stand above the rows of 2022 and 2021 as well.
  const blockLabel = YEAR_LABEL.test(headers[0]!) && !headers.slice(1).some((h) => YEAR_LABEL.test(h)) ? headers[0]! : null;
  if (blockLabel) headers[0] = "";

  let cellCount = 0;
  let unclear = 0;
  const rows: TableRow[] = [];
  if (blockLabel) rows.push({ cells: columns.map((_, i) => (i === 0 ? blockLabel : "")), box: boxOf(lines[0]!) });
  for (const line of lines.slice(headerCount)) {
    const cells = columns.map(() => "");
    for (const cell of line.cells) {
      cellCount++;
      const at = nearestColumn(cell, columns);
      // A value that reaches into a second column, or shares its column, is a guess.
      const alsoIn = columns.filter((col, i) => i !== at && overlap(cell, col) > 0.3 * (col.x1 - col.x0)).length;
      if (line.cells.length > 1 && (alsoIn > 0 || cells[at])) unclear++;
      cells[at] = cells[at] ? `${cells[at]} ${cell.text}` : cell.text;
    }
    const last = rows.at(-1);
    // Text that continues from the line above: no label of its own, or (in a table of
    // words) a label that starts in the middle of a sentence.
    const wraps =
      last &&
      (cells[0] === "" || (withValues.length < 2 && /^[\p{Ll}(]/u.test(cells[0]!))) &&
      !line.cells.some((c) => isValue(c.text)) &&
      line.top - last.box.bottom < 0.6 * size;
    const labelOnly = last && last.cells[0] !== "" && last.cells.slice(1).every((c) => !c) && !last.cells[0]!.endsWith(":");
    if (labelOnly && /^\p{Ll}/u.test(cells[0]!) && line.top - last.box.bottom < 0.6 * size) {
      // A long label printed over two lines, with its values on the second.
      last.cells = [`${last.cells[0]} ${cells[0]}`, ...cells.slice(1)];
      last.box = union(last.box, boxOf(line));
    } else if (wraps) {
      last.cells = last.cells.map((c, i) => [c, cells[i]].filter(Boolean).join(" "));
      last.box = union(last.box, boxOf(line));
    } else {
      rows.push({ cells, box: boxOf(line) });
    }
  }
  if (rows.length === 0) return null;
  // Values under no heading, beside columns that have one: they may have slipped sideways,
  // and then every value next to them could carry its neighbour's heading.
  const slipped =
    headers.slice(1).some(Boolean) && columns.some((_, k) => k > 0 && !headers[k] && rows.some((r) => isValue(r.cells[k]!)));
  if (!clear || slipped || unclear / Math.max(1, cellCount) > 0.15) {
    // Better no heading than a wrong one: keep the lines exactly as printed, headings included.
    const printed = lines.map((l) => ({ cells: l.cells.map((c) => c.text), box: boxOf(l) }));
    return { title, headers: [], rows: printed, clear: false, size };
  }
  return { title, headers, rows, clear: true, size };
}

/** Joins stacked headings per column. `clear` is false when a heading's columns had to be guessed. */
function readHeaders(lines: Line[], columns: Column[]): { headers: string[]; clear: boolean } {
  const headers = columns.map((): string[] => []);
  let clear = true;
  const values = columns.slice(1);
  lines.forEach((line, i) => {
    const groups = line.cells.filter((c) => c.x0 > columns[0]!.x1);
    const below = lines[i + 1]?.cells.filter((c) => c.x0 > columns[0]!.x1).length ?? 0;
    const spread = below > groups.length ? evenGroups(groups, values) : null;
    if (spread) {
      // "Year ended December 31" sits centred above several years: give it to each of them.
      spread.forEach((cell, k) => headers[k + 1]!.push(cell.text));
      for (const cell of line.cells) if (!groups.includes(cell)) headers[0]!.push(cell.text);
      return;
    }
    for (const cell of line.cells) {
      const under = columns.flatMap((col, k) => (overlap(cell, col) > 0.4 * Math.min(col.x1 - col.x0, cell.x1 - cell.x0) ? [k] : []));
      if (under.length > 1 && !under.includes(0)) {
        for (const k of under) headers[k]!.push(cell.text);
        if (below > 0 && below % groups.length !== 0) clear = false;
      } else {
        headers[nearestColumn(cell, columns)]!.push(cell.text);
      }
    }
  });
  return { headers: headers.map((h) => h.join(" ").replace(/\s+/g, " ").trim()), clear };
}

/** When each heading sits in the middle of an equal share of the columns, returns it per column. */
function evenGroups(cells: Cell[], columns: Column[]): Cell[] | null {
  const share = columns.length / cells.length;
  if (cells.length === 0 || share < 2 || !Number.isInteger(share)) return null;
  const perColumn: Cell[] = [];
  for (const [g, cell] of cells.entries()) {
    const group = columns.slice(g * share, (g + 1) * share);
    const [x0, x1] = [group[0]!.x0, group.at(-1)!.x1];
    const offCentre = Math.abs((cell.x0 + cell.x1) / 2 - (x0 + x1) / 2);
    if (offCentre > 0.2 * (x1 - x0)) return null;
    perColumn.push(...group.map(() => cell));
  }
  return perColumn;
}

/**
 * A heading centred above the value columns ("Year ended December 31") is a line of its
 * own, so it isn't part of the run. It belongs to the table, not to the text before it.
 */
export function includeSpanningHeader(lines: Line[], from: number, to: number, earliest: number): number {
  const firstCells = lines.slice(from, to).filter((l) => l.cells.length >= 2).map((l) => l.cells[0]!.x1);
  const labelsEnd = median(firstCells);
  let start = from;
  while (start > earliest && from - start < 2) {
    const line = lines[start - 1]!;
    if (line.cells.length !== 1 || line.x0 <= labelsEnd) break;
    if (lines[start]!.top - line.bottom > 1.6 * line.size) break;
    start--;
  }
  return start;
}

/** A short line right above a table is its title. */
export function titleAbove(lines: Line[], from: number): string | null {
  const above = lines[from - 1];
  if (!above || lines[from]!.top - above.bottom > 2 * above.size) return null;
  const text = lineText(above);
  return text.length <= 160 ? text : null;
}
