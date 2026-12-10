import { AlignmentType, BorderStyle, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import type { Shown } from "@project/lib/abstract";
import { abstractBlocks, TANGO_HEADER, tangoRows, toCsv } from "@project/lib/export";

// The lease abstract as a Word document: the document's name and type, whether it is approved,
// then each section as a table of field, value and the page it was read from.

const FONT = "Calibri";
const SIZE = 20; // half-points: 10pt
const GREY = "BFBFBF";
const border = { style: BorderStyle.SINGLE, size: 4, color: GREY };
const borders = { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border };

const cell = (text: string, opts: { bold?: boolean; width: number; italic?: boolean } = { width: 30 }) => new TableCell({
  width: { size: opts.width, type: WidthType.PERCENTAGE },
  children: String(text || "").split("\n").map((line) => new Paragraph({ children: [new TextRun({ text: line, bold: opts.bold, italics: opts.italic, font: FONT, size: SIZE })] })),
});

export async function buildDocx(sections: Shown[], meta: { fileName: string; docType: string; state: string }): Promise<Blob> {
  const children: (Paragraph | Table)[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: "Lease abstract", font: FONT })] }),
    new Paragraph({ children: [new TextRun({ text: meta.fileName, bold: true, font: FONT, size: 24 })] }),
    new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: [meta.docType, meta.state].filter(Boolean).join(" · "), font: FONT, size: SIZE, color: "555555" })] }),
  ];
  for (const b of abstractBlocks(sections)) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 80 }, children: [new TextRun({ text: b.title, font: FONT })] }));
    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders,
      rows: [
        new TableRow({ tableHeader: true, children: [cell("Field", { bold: true, width: 28 }), cell("Value", { bold: true, width: 52 }), cell("Page", { bold: true, width: 8 }), cell("Status", { bold: true, width: 12 })] }),
        ...b.lines.map((l) => new TableRow({ children: [cell(l.label, { width: 28 }), cell(l.value, { width: 52 }), cell(l.page ? String(l.page) : "", { width: 8 }), cell(l.status, { width: 12, italic: true })] })),
      ],
    }));
  }
  children.push(new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 300 }, children: [new TextRun({
    text: "Every value was read from the document and checked against the page it is printed on; \"to check\" marks a value that could not be confirmed there.", font: FONT, size: 16, color: "777777" })] }));
  const doc = new Document({ styles: { default: { document: { run: { font: FONT, size: SIZE } } } }, sections: [{ children }] });
  return Packer.toBlob(doc);
}

/** The Tango load file: one line per field, under its Tango tab and field name. */
export function buildTangoCsv(sections: Shown[]): Blob {
  return new Blob(["﻿" + toCsv([TANGO_HEADER, ...tangoRows(sections)])], { type: "text/csv;charset=utf-8" });
}
