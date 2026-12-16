import { describe, expect, it } from "vitest";
import { extractPdf } from "../src/pdf/extract.ts";
import { all, makePdf, scannedPdf, table, text } from "./pdfs.ts";

const read = async (pdf: Buffer, maxPages = 20) => extractPdf(new Uint8Array(pdf), { maxPages });

const income = [
  ["", "2024", "2023", "2022"],
  ["Revenue", "$1,250.5", "$1,100.0", "$980.2"],
  ["Cost of sales", "(640.1)", "(590.4)", "(512.9)"],
  ["Operating profit", "610.4", "509.6", "467.3"],
  ["Net loss on disposal", "(12.5)", "-", "(3.1)"],
  ["Tax rate", "21.5%", "20.9%", "22.0%"],
];

describe("tables", () => {
  it("keeps each value with its row and its column heading", async () => {
    const { chunks } = await read(await makePdf(table(income, [320, 420, 520])));
    const found = chunks.find((c) => c.kind === "table")!;
    expect(found.text).toContain("Revenue | 2024: $1,250.5 | 2023: $1,100.0 | 2022: $980.2");
    expect(found.text).toContain("Cost of sales | 2024: (640.1) | 2023: (590.4) | 2022: (512.9)");
    expect(found.text).toContain("Tax rate | 2024: 21.5% | 2023: 20.9% | 2022: 22.0%");
  });

  it("leaves a missing value missing and doesn't shift the row", async () => {
    const rows = [...income, ["Grant income", "", "45.0", ""]];
    const { chunks } = await read(await makePdf(table(rows, [320, 420, 520])));
    expect(chunks[0]!.text).toMatch(/Grant income \| +\| 2023: 45\.0/);
  });

  it("joins a currency sign that stands apart from its number", async () => {
    const pdf = await makePdf((page, font) => {
      [["Cash", "1,250"], ["Debt", "(310)"], ["Equity", "940"]].forEach(([label, value], i) => {
        const y = 700 - i * 14;
        page.drawText(label!, { x: 60, y, size: 10, font });
        page.drawText("$", { x: 260, y, size: 10, font });
        page.drawText(value!, { x: 320 - font.widthOfTextAtSize(value!, 10), y, size: 10, font });
      });
    });
    const { chunks } = await read(pdf);
    expect(chunks[0]!.text).toContain("Cash | $1,250");
    expect(chunks[0]!.text).toContain("Debt | $(310)");
  });

  it("gives a heading that spans several columns to each of them", async () => {
    const pdf = await makePdf(
      all(
        (page, font) => page.drawText("Year ended December 31", { x: 355, y: 734, size: 10, font }),
        table(income, [320, 420, 520]),
      ),
    );
    const { chunks } = await read(pdf);
    expect(chunks.map((c) => c.text).join()).toContain("Year ended December 31 2023: $1,100.0");
  });

  it("carries the headings over to the next page", async () => {
    const more = [
      ["Interest paid", "(8.0)", "(7.5)", "(6.1)"],
      ["Dividends", "(90.0)", "(80.0)", "(75.0)"],
      ["Net cash", "499.9", "422.1", "386.2"],
    ];
    const { chunks } = await read(await makePdf(table(income, [320, 420, 520]), table(more, [320, 420, 520])));
    const second = chunks.find((c) => c.pageStart === 2)!;
    expect(second.text).toContain("Dividends | 2024: (90.0) | 2023: (80.0) | 2022: (75.0)");
  });

  it("repeats the headings in every part of a long table", async () => {
    const rows = [
      ["Item", "Units", "Price"],
      ...Array.from({ length: 48 }, (_, i) => [`Spare part number ${i + 1} for the main assembly`, `${i + 10}`, `${i}.50`]),
    ];
    const { chunks } = await read(await makePdf(table(rows, [380, 480], 760)));
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.text).toContain("Columns: Item | Units | Price");
    expect(chunks.map((c) => c.text).join("\n")).toContain("number 48 for the main assembly | Units: 57 | Price: 47.50");
  });
});

describe("tables seen in real reports", () => {
  it("keeps tables apart when there is a sentence between them", async () => {
    const sentence = "A summary of the future operating lease receipts as of December 31, 2024 follows below in millions.";
    const pdf = await makePdf(
      all(
        table(income, [320, 420, 520]),
        (page, font) => page.drawText(sentence, { x: 60, y: 720 - 6 * 14, size: 10, font }),
        table([["2025", "2026", "Later", "Total"], ["3,942", "3,077", "283", "7,302"]], [320, 420, 520], 720 - 7 * 14),
      ),
    );
    const tables = (await read(pdf)).chunks.filter((c) => c.kind === "table");
    expect(tables).toHaveLength(2);
    expect(tables[1]!.text).toContain("2025: 3,942 | 2026: 3,077 | Later: 283 | Total: 7,302");
  });

  it("keeps a heading printed over several lines in its own column", async () => {
    const rows = [["", "", "Total"], ["", "", "lease"], ["", "Year 1", "payments"], ["Offices", "1,422", "6,218"], ["Vehicles", "1,283", "5,651"]];
    const { chunks } = await read(await makePdf(table(rows, [320, 460])));
    expect(chunks.map((c) => c.text).join()).toContain("Offices | Year 1: 1,422 | Total lease payments: 6,218");
  });

  it("says which block the rows belong to in every part of a split table", async () => {
    const block = (year: string) => [[year], ...Array.from({ length: 14 }, (_, i) => [`Income from business line number ${i + 1}`, `${year.slice(2)},${100 + i}`, `${i},900`])];
    const rows = [["2023", "Products", "Services"], ...block("2023").slice(1), ...block("2022"), ["2021"], ["By line:"], ...block("2021").slice(1)];
    const { chunks } = await read(await makePdf(table(rows, [400, 500], 770)));
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.text).not.toMatch(/Columns:.*2023/);
    const last = chunks.at(-1)!.text;
    const at = last.lastIndexOf("number 14 ");
    // Going up from a row of 2021, the first year must be 2021.
    expect(last.slice(0, at).match(/(?<=^|rows: )20\d\d\b/gm)?.at(-1)).toBe("2021");
  });

  it("joins a label that is printed over two lines", async () => {
    const rows = [...income, ["Net earnings attributable to the owners"], ["of the parent company", "96,223", "22,759", "89,937"]];
    const { chunks } = await read(await makePdf(table(rows, [320, 420, 520])));
    expect(chunks[0]!.text).toContain("Net earnings attributable to the owners of the parent company | 2024: 96,223");
  });

  it("gives the currency sign of the next column to the next column", async () => {
    const pdf = await makePdf((page, font) =>
      [["Premiums", "83,403 $", "74,576"], ["Net result", "(22,759) $", "89,937"], ["Other", "(10.33) $", "39.70"]].forEach(([a, b, c], i) => {
        const y = 700 - i * 14;
        page.drawText(a!, { x: 60, y, size: 10, font });
        page.drawText(b!, { x: 260, y, size: 10, font });
        page.drawText(c!, { x: 420 - font.widthOfTextAtSize(c!, 10), y, size: 10, font });
      }),
    );
    expect((await read(pdf)).chunks[0]!.text).toContain("Net result | (22,759) | $89,937");
  });

  it("gives a heading over two of three columns to those two only", async () => {
    const pdf = await makePdf(
      all(
        (page, font) => page.drawText("Paid in the first two years", { x: 225, y: 734, size: 10, font }),
        table([["", "A", "B", "C"], ["North", "11", "12", "13"], ["South", "21", "22", "23"], ["West", "31", "32", "33"]], [270, 340, 520]),
      ),
    );
    const { chunks } = await read(pdf);
    expect(chunks.map((c) => c.text).join()).toContain(
      "South | Paid in the first two years A: 21 | Paid in the first two years B: 22 | C: 23",
    );
  });

  it("shows a table as printed, and says so, when its columns can't be told apart", async () => {
    const row = (cells: string[], shift: number, top: number) => table([cells], [270 + shift, 340 + shift, 520], top);
    const pdf = await makePdf(
      all(
        row(["", "Plan", "Actual", "Change"], 0, 720),
        row(["North", "1,100", "1,200", "100"], 0, 706),
        row(["South", "2,100", "2,200", "100"], 45, 692),
        row(["East", "3,100", "3,200", "100"], 10, 678),
        row(["West", "4,100", "4,200", "100"], 55, 664),
      ),
    );
    const { chunks, pages } = await read(pdf);
    expect(pages[0]).toMatchObject({ quality: "doubtful" });
    expect(chunks[0]!.text).toContain("unusual layout, shown as printed");
    expect(chunks[0]!.text).toContain("South | 2,100 | 2,200 | 100");
  });
});

describe("text", () => {
  const left = ["The supplier shall deliver the goods to the", "address named in the order and shall bear all", "costs of transport until they are accepted by", "the buyer at that address in good condition", "and without any damage to the packaging.", "Late delivery entitles the buyer to a refund", "of five percent for each full week of delay", "up to a maximum of twenty percent in total."];
  const right = ["Either party may end this agreement with a", "written notice of ninety days before the end", "of any calendar quarter during its first term", "and with thirty days after that first term has", "ended unless the parties agree otherwise in", "writing. All duties of confidence continue to", "apply for a period of three full years after", "the agreement has come to an end for any cause."];

  it("reads two columns one after the other", async () => {
    const pdf = await makePdf((page, font) => {
      left.forEach((l, i) => page.drawText(l, { x: 60, y: 700 - i * 13, size: 10, font }));
      right.forEach((l, i) => page.drawText(l, { x: 320, y: 700 - i * 13, size: 10, font }));
    });
    const joined = (await read(pdf)).chunks.map((c) => c.text).join(" ");
    expect(joined).toContain("bear all costs of transport until they are accepted by the buyer");
    expect(joined).toContain("a written notice of ninety days before the end of any calendar quarter");
  });

  it("reads three narrow columns one after the other", async () => {
    const columns = [
      ["If you were a citizen when your child was", "born, the child may be a citizen and may", "meet this test even if the other parent", "was not a citizen and the child was born", "in another country. You can claim them", "only when every other test is also met.", "Keep a record of the papers you used as", "proof for at least three years after that."],
      ["A foster child is a person who is placed", "with you by an agency, or by a judgment", "or other order of a court. To meet the", "age test, a child must be under nineteen", "at the end of the year and younger than", "you. A student may be older, but must be", "under twenty four when the year ends, or", "be disabled at any time during the year."],
      ["To meet this test, your child must have", "lived with you for more than half of the", "year. There are exceptions for absences", "that are only temporary, for children who", "were born or died during the year, and", "for children of parents who live apart.", "Time spent at a school counts as time at", "home, as long as the child will return."],
    ];
    const pdf = await makePdf((page, font) =>
      columns.forEach((lines, c) =>
        // Columns rarely share the same line positions, and the gaps between them are narrow.
        lines.forEach((l, i) => page.drawText(l, { x: 40 + c * 180, y: 700 - i * 11 - c * 3, size: 9, font })),
      ),
    );
    const { chunks } = await read(pdf);
    const joined = chunks.map((c) => c.text).join(" ");
    expect(chunks.every((c) => c.kind === "text")).toBe(true);
    for (const lines of columns) expect(joined).toContain(lines.join(" "));
  });

  it("remembers pages, sections and where each line sits", async () => {
    const pdf = await makePdf(
      text("1. Payment", "Invoices are due within 30 days of receipt."),
      text("2. Termination", "The notice period is 60 days."),
    );
    const { chunks, pageCount } = await read(pdf);
    expect(pageCount).toBe(2);
    const all = chunks.map((c) => c.text).join("\n");
    expect(all).toContain("The notice period is 60 days.");
    const chunk = chunks.find((c) => c.text.includes("notice period"))!;
    const at = chunk.text.indexOf("The notice period");
    const span = chunk.spans.find((s) => s.start <= at && s.end > at)!;
    expect(span.page).toBe(2);
    expect(span.box[0]).toBeCloseTo(0.1, 2);
    expect(span.box[1]).toBeCloseTo(1 - 714 / 800, 1);
  });

  it("drops running headers and page numbers but keeps the first header", async () => {
    const page = (n: number) =>
      all(
        (p, font) => {
          p.drawText("Confidential - Acme Ltd", { x: 60, y: 780, size: 8, font });
          p.drawText(`Page ${n} of 4`, { x: 280, y: 20, size: 8, font });
        },
        text(`This is the body of part ${n} and it says something useful.`),
      );
    const { chunks } = await read(await makePdf(page(1), page(2), page(3), page(4)));
    const joined = chunks.map((c) => c.text).join("\n");
    expect(joined.match(/Confidential/g)).toHaveLength(1);
    expect(joined).not.toContain("of 4");
    expect(joined).toContain("body of part 3");
  });

  it("loses no words when a long text is cut into chunks", async () => {
    const lines = (from: number) => Array.from({ length: 45 }, (_, i) => `word${from + i} alpha beta gamma delta epsilon zeta eta theta iota.`);
    const { chunks } = await read(await makePdf(text(...lines(0)), text(...lines(45)), text(...lines(90))));
    const joined = chunks.map((c) => c.text).join(" ");
    for (let i = 0; i < 135; i++) expect(joined).toContain(`word${i} `);
    for (const c of chunks) expect(c.tokens).toBeLessThanOrEqual(600);
  });
});

describe("files that can't be read", () => {
  it("says a scan is a scan", async () => {
    await expect(read(await scannedPdf())).rejects.toMatchObject({ problem: "scanned" });
  });
  it("refuses a damaged file", async () => {
    await expect(read(Buffer.from("%PDF-1.7 this is not really a pdf"))).rejects.toMatchObject({ problem: "corrupt" });
  });
  it("refuses a file with too many pages", async () => {
    const pages = Array.from({ length: 4 }, () => text("Hello"));
    await expect(read(await makePdf(...pages), 3)).rejects.toMatchObject({ problem: "too_many_pages" });
  });
  it("refuses a file without any text", async () => {
    await expect(read(await makePdf(() => undefined))).rejects.toMatchObject({ problem: "no_text" });
  });
});
