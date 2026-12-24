import { deflateSync } from "node:zlib"

import { expect, test } from "vitest"

import { createPdfTextExtractor } from "../src/index.js"

const stream = (body: string, entries = ""): string => `<< /Length ${body.length} ${entries}>>\nstream\n${body}\nendstream`

/** A file with these objects, numbered from 1. The first one is the catalog. */
function pdfOf(objects: readonly string[]): Uint8Array {
  let pdf = "%PDF-1.4\n"
  const offsets = objects.map((body, index) => {
    const at = pdf.length
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
    return `${String(at).padStart(10, "0")} 00000 n \n`
  })
  const size = objects.length + 1
  const xref = pdf.length
  pdf += `xref\n0 ${size}\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}

/**
 * One page with two text runs. The font's ToUnicode table maps the glyphs A to D to the given text. A and B together
 * are 24.012 wide in Helvetica at 18 pt, so the second run starts exactly where the first one ends.
 */
function twoRunPdf(glyphs: Readonly<Record<string, string>>): Uint8Array {
  const hex = (text: string): string => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, "0")).join("")
  const map = Object.entries(glyphs).map(([code, text]) => `<${hex(code).slice(2)}> <${hex(text)}>`)
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    stream("BT /F1 18 Tf 72 700 Td (AB) Tj 24.012 0 Td (CD) Tj ET"),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>",
    stream(["begincmap", "1 begincodespacerange", "<00> <FF>", "endcodespacerange", `${map.length} beginbfchar`, ...map, "endbfchar", "endcmap"].join("\n")),
  ])
}

test.each([
  ["Latin with decomposed accents", { A: "c", B: "e\u0301", C: "d", D: "e" }, "ce\u0301de"],
  ["Thai", { A: "\u0E01", B: "\u0E23\u0E4C", C: "\u0E19", D: "\u0E32" }, "\u0E01\u0E23\u0E4C\u0E19\u0E32"],
])("%s: a glyph with its own combining mark puts no space before the next text run", async (_name, glyphs, expected) => {
  const { text } = await createPdfTextExtractor().extract({ bytes: twoRunPdf(glyphs), filename: "marks.pdf", mime: "application/pdf" })
  expect(text).toEqual([expected])
})

test("a page whose data is damaged keeps the text above the damage, and the other pages are read", async () => {
  const lines = Array.from({ length: 200 }, (_, at) => `(line ${String(at)} of ${String(at * 7919)}) Tj T*`).join("\n")
  const data = deflateSync(`BT /F1 12 Tf 14 TL 72 700 Td\n${lines}\nET`).toString("hex")
  const page = (contents: number): string =>
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents ${String(contents)} 0 R >>`
  const bytes = pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    page(6),
    page(7),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream(`${data.slice(0, data.length / 4 * 2)}>`, "/Filter [/ASCIIHexDecode /FlateDecode] "),
    stream("BT /F1 12 Tf 72 700 Td (the second page) Tj ET"),
  ])
  const { text } = await createPdfTextExtractor().extract({ bytes, filename: "damaged.pdf", mime: "application/pdf" })
  expect(text[0]).toContain("line 0 of 0\nline 1 of 7919\n")
  expect(text[0]).not.toContain("line 199 ")
  expect(text[1]).toBe("the second page")
})
