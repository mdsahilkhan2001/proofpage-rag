// Checks that need no AI: is the quote really there, and is every number backed by it?
import type { Box } from "@proofpage/shared";
import type { Source } from "./retrieve.ts";

// Models tend to add a "$" that a table leaves out. Safe to ignore, because what is shown
// and checked afterwards is always the text of the document, not the model's copy.
const SKIP = /[\s|$€£¥₹\u00AD\u200B-\u200D\uFEFF]/;

/** Same letters, different typography: quotes, dashes, case and spacing don't change a quote. */
function simplify(char: string): string {
  if (SKIP.test(char)) return "";
  if (/[‘’‚′`]/.test(char)) return "'";
  if (/[“”„″«»]/.test(char)) return '"';
  if (/[‐‑‒–—−]/.test(char)) return "-";
  return char.toLowerCase();
}

/** Finds a quote in a text and returns where it stands there, or null. */
export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  let plain = "";
  const origin: number[] = []; // position in the text for every character of `plain`
  for (let i = 0; i < text.length; i++) {
    for (const c of simplify(text[i]!)) {
      plain += c;
      origin.push(i);
    }
  }
  const wanted = [...quote].map(simplify).join("");
  if (!/[\p{L}\d]/u.test(wanted)) return null;
  const at = plain.indexOf(wanted);
  if (at < 0) return null;
  // "10" must not be found inside "2010", nor "able" inside "unable".
  const start = origin[at]!;
  const end = origin[at + wanted.length - 1]! + 1;
  const joins = (a: string | undefined, b: string | undefined) => !!a && !!b && /[\p{L}\d]/u.test(a) && /[\p{L}\d]/u.test(b);
  if (joins(text[start - 1], text[start]) || joins(text[end - 1], text[end])) return null;
  return { start, end };
}

/** The lines of the page that a quote covers. A quote over a page break keeps its first page. */
export function locate(source: Source, range: { start: number; end: number }): { page: number; boxes: Box[] } {
  const hit = source.spans.filter((s) => s.start < range.end && s.end > range.start);
  const page = hit[0]?.page ?? source.pageStart;
  return { page, boxes: hit.filter((s) => s.page === page).map((s) => s.box) };
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const TENS = ["thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** All numbers in a text, without signs and separators: "$(1,250.50)" gives "1250.5". */
export function numbersIn(text: string): string[] {
  const digits = (text.match(/\d+(?:[,. ' ]\d{3})*(?:[.,]\d+)?/g) ?? []).map(normalizeNumber);
  const words = (text.toLowerCase().match(/[a-z]+(?:-[a-z]+)?/g) ?? []).flatMap((w) => {
    const [tens, unit] = w.split("-");
    const base = TENS.includes(tens!) ? (TENS.indexOf(tens!) + 3) * 10 : tens === "twenty" ? 20 : null;
    if (base !== null) return [String(base + (unit ? Math.max(0, WORDS.indexOf(unit)) : 0))];
    return WORDS.includes(w) && w !== "one" ? [String(WORDS.indexOf(w))] : [];
  });
  return [...digits, ...words];
}

function normalizeNumber(raw: string): string {
  let s = raw.replace(/[ ' ]/g, "");
  // 1.250,50 and 1,250.50 mean the same. The last separator is the decimal one, unless three digits follow.
  const last = Math.max(s.lastIndexOf(","), s.lastIndexOf("."));
  if (last >= 0) {
    const after = s.length - last - 1;
    const both = s.includes(",") && s.includes(".");
    const many = s.split(s[last]!).length > 2;
    const isDecimal = both || (!many && (after !== 3 || (s[last] === "." && s.startsWith("0."))));
    const whole = s.slice(0, last).replace(/[.,]/g, "");
    s = isDecimal ? `${whole}.${s.slice(last + 1)}` : whole + s.slice(last + 1);
  }
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s.replace(/^0+(?=\d)/, "");
}

/** Numbers in the claim that none of the given texts contain. */
export function unbackedNumbers(claim: string, evidence: string[]): string[] {
  const known = new Set(evidence.flatMap(numbersIn));
  return numbersIn(claim).filter((n) => !known.has(n));
}

/** The lines above the rows of a table: title, column headings, and the block the rows belong to. */
export const tableHead = (source: Source): string =>
  source.kind === "table"
    ? source.text
        .split("\n", 3)
        .filter((l) => /^(Table|Columns:|Labels above these rows:)/.test(l))
        .join("\n")
    : "";

/**
 * What may back a number besides the quote itself: where the quote stands. Column headings
 * are left out on purpose. A table lists every year there, and each value in a quoted row
 * already carries its own heading. The file name is left out too: "report-2023.pdf" says
 * nothing about a value that belongs to 2021.
 */
export const placeOf = (source: Source): string[] => [
  source.section ?? "",
  ...tableHead(source).split("\n").filter((l) => !l.startsWith("Columns:")),
];

export const operations = ["sum", "difference", "product", "quotient", "percent_change"] as const;
export type Calculation = { operation: (typeof operations)[number]; values: string[] };

/** Does the arithmetic the model asked for. Models are unreliable at it, and code isn't. */
export function calculate({ operation, values }: Calculation): { result: string; working: string } | null {
  const numbers = values.map(toNumber);
  if (numbers.length < 2 || numbers.length > 30 || numbers.some((n) => !Number.isFinite(n))) return null;
  const [a, b] = numbers as [number, number];
  if (!["sum", "product"].includes(operation) && numbers.length !== 2) return null;
  const show = (sign: string) => values.join(` ${sign} `);
  const format = (n: number, digits: number) => n.toLocaleString("en-US", { maximumFractionDigits: digits });
  const decimals = Math.max(...values.map((v) => /[.]\d+/.exec(v)?.[0].length ?? 1)) - 1;
  switch (operation) {
    case "sum":
      return done(format(numbers.reduce((x, y) => x + y, 0), decimals), show("+"));
    case "difference":
      return done(format(a - b, decimals), show("−"));
    case "product":
      return done(format(numbers.reduce((x, y) => x * y, 1), 2), show("×"));
    case "quotient":
      return b === 0 ? null : done(format(a / b, 2), show("÷"));
    case "percent_change":
      // From the first value to the second.
      return a <= 0 ? null : done(`${format(((b - a) / a) * 100, 1)}%`, `(${values[1]} − ${values[0]}) ÷ ${values[0]}`);
  }
}
const done = (result: string, steps: string) => ({ result, working: `${steps} = ${result}` });

function toNumber(value: string): number {
  const [digits] = value.match(/\d[\d,.'  ]*/) ?? [];
  if (!digits) return NaN;
  const negative = /\(.*\d.*\)/.test(value) || /^\s*[$€£¥₹]?\s*[-–−]/.test(value);
  return (negative ? -1 : 1) * Number(normalizeNumber(digits.trim()));
}
