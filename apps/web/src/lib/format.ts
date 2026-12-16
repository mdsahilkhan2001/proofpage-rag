export const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** [3, 4, 5, 9] becomes "pages 3 to 5, 9". */
export function pageList(pages: number[]): string {
  const ranges: [number, number][] = [];
  for (const page of pages) {
    const last = ranges.at(-1);
    if (last && page === last[1] + 1) last[1] = page;
    else ranges.push([page, page]);
  }
  const shown = ranges.slice(0, 6).map(([a, b]) => (a === b ? `${a}` : `${a} to ${b}`));
  const rest = ranges.length > 6 ? " and more" : "";
  return `${pages.length === 1 ? "page" : "pages"} ${shown.join(", ")}${rest}`;
}
