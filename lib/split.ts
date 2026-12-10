import { PDFDocument } from "pdf-lib";

// Merlin IDP reads at most 20 pages per call and Tray has no step that can split a PDF, so the
// app splits the contract before handing it to CON-P. Each part is a PDF of its own; first_page
// is where it starts in the whole file, so every page keeps its original number through the read.

export const PART_PAGES = 20;

export type Part = { index: number; first_page: number; page_count: number; bytes: Uint8Array };

export async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  if (src.getPageCount() === 0) throw new Error("The PDF has no pages.");
  return src;
}

/** One part at a time, so a large contract never holds all its parts in memory at once
 *  (a 105 MB, 400-page upload ran out of memory when it did, 2026-12-09). */
export async function* eachPart(src: PDFDocument, size = PART_PAGES): AsyncGenerator<Part> {
  const total = src.getPageCount();
  for (let start = 0, index = 1; start < total; start += size, index++) {
    const count = Math.min(size, total - start);
    const out = await PDFDocument.create({ updateMetadata: false });
    const pages = await out.copyPages(src, Array.from({ length: count }, (_, i) => start + i));
    pages.forEach((p) => out.addPage(p));
    yield { index, first_page: start + 1, page_count: count, bytes: await out.save({ useObjectStreams: true }) };
  }
}

export async function splitPdf(bytes: Uint8Array, size = PART_PAGES): Promise<{ page_count: number; parts: Part[] }> {
  const src = await loadPdf(bytes);
  const parts: Part[] = [];
  for await (const p of eachPart(src, size)) parts.push(p);
  return { page_count: src.getPageCount(), parts };
}
