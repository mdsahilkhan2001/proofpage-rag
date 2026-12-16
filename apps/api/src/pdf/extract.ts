// Reads a PDF into chunks. Runs in a child process, see extract-child.ts.
import { createRequire } from "node:module";
import path from "node:path";
import type { PageReport } from "@proofpage/shared";
import { getDocument, OPS, PasswordException, Util, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFPageProxy, TextItem } from "pdfjs-dist/types/src/display/api.js";
import { type ChunkDraft, chunkBlocks } from "./chunk.ts";
import { type Block, bodySize, dropRepeatedEdges, type PageText, toBlocks, type Turn } from "./layout.ts";
import type { Item } from "./lines.ts";

/** Problems the user can do something about. The text for each is in documents/messages.ts. */
export type ExtractProblem = "encrypted" | "corrupt" | "too_many_pages" | "no_text" | "scanned";
export class ExtractError extends Error {
  constructor(readonly problem: ExtractProblem) {
    super(problem);
  }
}

export type Extracted = { pageCount: number; pages: PageReport[]; chunks: ChunkDraft[] };

const assets = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));

export async function extractPdf(
  data: Uint8Array,
  options: { maxPages: number; onPage?: (page: number, of: number) => void },
): Promise<Extracted> {
  const task = getDocument({
    data,
    // The file comes from a stranger: no network and no fonts installed here.
    disableFontFace: true,
    useSystemFonts: false,
    cMapUrl: `${assets}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assets}/standard_fonts/`,
    verbosity: VerbosityLevel.ERRORS,
  });
  const pdf = await task.promise.catch((err: unknown) => {
    throw new ExtractError(err instanceof PasswordException ? "encrypted" : "corrupt");
  });

  try {
    if (pdf.numPages > options.maxPages) throw new ExtractError("too_many_pages");
    const reports: PageReport[] = [];
    const readable: PageText[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      // One damaged page must not cost the user the other 200.
      const result = await readPage(pdf, n).catch(
        (): PageResult => ({ report: { page: n, quality: "unreadable", note: "This page is damaged." }, text: null }),
      );
      reports.push(result.report);
      if (result.text) readable.push(result.text);
      options.onPage?.(n, pdf.numPages);
    }

    const pages = dropRepeatedEdges(readable);
    const body = bodySize(pages);
    const blocks: Block[] = pages.flatMap((p) => toBlocks(p, body));
    const chunks = chunkBlocks(blocks, pages);
    if (chunks.length === 0) {
      throw new ExtractError(reports.some((r) => r.quality === "scanned") ? "scanned" : "no_text");
    }
    for (const block of blocks) {
      if (block.kind !== "table" || block.table.clear) continue;
      const report = reports[block.page - 1]!;
      if (report.quality === "good") {
        report.quality = "doubtful";
        report.note = "A table on this page has an unusual layout. Check its numbers against the original.";
      }
    }
    return { pageCount: pdf.numPages, pages: reports, chunks };
  } finally {
    await task.destroy();
  }
}

// Only joined letters. Full Unicode normalising would also turn 10² into 102.
const splitLigatures = (s: string) => s.replace(/[\uFB00-\uFB06]/g, (c) => c.normalize("NFKC"));

type PageResult = { report: PageReport; text: PageText | null };

async function readPage(pdf: { getPage(n: number): Promise<PDFPageProxy> }, n: number): Promise<PageResult> {
  const page = await pdf.getPage(n);
  try {
    const { items, width, height, turn } = await readItems(page);
    const text = items.map((i) => i.text).join("");
    const chars = text.replace(/\s/g, "").length;

    if (chars < 25) {
      const images = await countDrawing(page);
      if (images.images > 0) {
        return {
          report: { page: n, quality: "scanned", note: "This page is a picture, so its text can't be searched." },
          text: null,
        };
      }
      if (chars === 0) {
        // Hundreds of shapes and no text: letters drawn as outlines.
        const drawn = images.shapes > 300;
        return {
          report: drawn
            ? { page: n, quality: "unreadable", note: "The text on this page is drawn as shapes and can't be read." }
            : { page: n, quality: "blank" },
          text: null,
        };
      }
    }
    // Fonts without a proper character map come out as private symbols or boxes.
    const broken = text.match(/[-�\u0000-\u0008\u000E-\u001F]/g)?.length ?? 0;
    if (broken / chars > 0.1) {
      return {
        report: { page: n, quality: "unreadable", note: "The font on this page hides its letters from other programs." },
        text: null,
      };
    }
    return {
      report: { page: n, quality: "good" },
      text: { page: n, width, height, turn, items },
    };
  } finally {
    page.cleanup();
  }
}

/** Text items in page coordinates with y down. Sideways pages are turned upright. */
async function readItems(page: PDFPageProxy): Promise<{ items: Item[] } & Pick<PageText, "width" | "height" | "turn">> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const placed = content.items
    .filter((i): i is TextItem => "str" in i && i.str.trim() !== "")
    .map((i) => {
      const m = Util.transform(viewport.transform, i.transform) as number[];
      const angle = Math.round((Math.atan2(m[1]!, m[0]!) * 180) / Math.PI);
      return { text: i.str, x: m[4]!, y: m[5]!, width: i.width, size: Math.hypot(m[2]!, m[3]!), angle };
    });

  const chars = new Map<Turn, number>();
  for (const i of placed) {
    const quarter = (((Math.round(i.angle / 90) * 90) % 360) + 360) % 360 as Turn;
    chars.set(quarter, (chars.get(quarter) ?? 0) + i.text.length);
  }
  const turn = [...chars].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const sideways = turn === 90 || turn === 270;
  const [w, h] = [viewport.width, viewport.height];
  const upright = (x: number, y: number): [number, number] =>
    turn === 90 ? [y, w - x] : turn === 180 ? [w - x, h - y] : turn === 270 ? [h - y, x] : [x, y];

  const items = placed
    // Slanted text is a watermark or a stamp. It would cut through the lines below it.
    .filter((i) => Math.abs(((i.angle - turn + 540) % 360) - 180) < 5)
    .map((i): Item => {
      const [x, y] = upright(i.x, i.y);
      return { text: splitLigatures(i.text), x0: x, x1: x + i.width, baseline: y, size: i.size };
    })
    // Text too small to see, or placed off the page, isn't part of what the reader sees.
    .filter((i) => i.size >= 2.5 && i.x1 > 0 && i.baseline > 0 && i.x0 < (sideways ? h : w) && i.baseline < (sideways ? w : h) + i.size);

  return { items, turn, width: sideways ? h : w, height: sideways ? w : h };
}

async function countDrawing(page: PDFPageProxy): Promise<{ images: number; shapes: number }> {
  const { fnArray } = await page.getOperatorList();
  const imageOps = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
  return {
    images: fnArray.filter((f) => imageOps.has(f)).length,
    shapes: fnArray.filter((f) => f === OPS.constructPath).length,
  };
}
