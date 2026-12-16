import { PDFDocument, type PDFFont, type PDFPage, StandardFonts } from "pdf-lib";

// Small PDFs made in code, so each test shows exactly what is on the page.

type Draw = (page: PDFPage, font: PDFFont) => void;

export async function makePdf(...pages: Draw[]): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const draw of pages) draw(pdf.addPage([600, 800]), font);
  return Buffer.from(await pdf.save());
}

/** Lines of text from the top, 14 points apart. */
export const text =
  (...lines: string[]): Draw =>
  (page, font) =>
    lines.forEach((line, i) => page.drawText(line, { x: 60, y: 720 - i * 14, size: 10, font }));

/** Rows of cells. The first column starts at the left, the others end at the given x positions. */
export const table =
  (rows: string[][], ends: number[], top = 720): Draw =>
  (page, font) =>
    rows.forEach((row, r) =>
      row.forEach((cell, c) => {
        if (!cell) return;
        const x = c === 0 ? 60 : ends[c - 1]! - font.widthOfTextAtSize(cell, 10);
        page.drawText(cell, { x, y: top - r * 14, size: 10, font });
      }),
    );

export const all =
  (...draws: Draw[]): Draw =>
  (page, font) =>
    draws.forEach((d) => d(page, font));

/** A page that is only a picture, like a scan. */
export async function scannedPdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  // 1 x 1 pixel PNG
  const image = await pdf.embedPng(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  );
  pdf.addPage([600, 800]).drawImage(image, { x: 0, y: 0, width: 600, height: 800 });
  return Buffer.from(await pdf.save());
}
