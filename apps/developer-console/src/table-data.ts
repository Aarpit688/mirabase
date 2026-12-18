/**
 * CSV and TSV as a table, for the preview: a small parser that knows quotes, doubled quotes and line breaks inside
 * quotes. The first row is the header; every other row is cut or padded to its width. Only the first rows and columns
 * are kept, and no more cells than `DELIMITED_MAX_CELLS`: this is a preview, not a spreadsheet, and a small file with a
 * very wide header must not make the browser draw millions of cells. The grid is drawn with React text nodes
 * (`table-view.tsx`).
 */
export const DELIMITED_MAX_ROWS = 2000
export const DELIMITED_MAX_COLUMNS = 200
export const DELIMITED_MAX_CELLS = 200_000

export type Delimiter = "," | "\t"

export type DelimitedTable = {
  readonly header: readonly string[]
  readonly rows: readonly (readonly string[])[]
  /** Rows after the header in the whole file. */
  readonly total: number
  /** Columns in the file's header; more than `header.length` when columns were cut. */
  readonly columns: number
  /** Rows were cut. */
  readonly truncated: boolean
}

/** Tab for TSV (by type or name), comma otherwise. */
export function delimiterOf(mediaType: string, path: string): Delimiter {
  const type = (mediaType.split(";")[0] ?? "").trim().toLowerCase()
  return type === "text/tab-separated-values" || path.toLowerCase().endsWith(".tsv") ? "\t" : ","
}

const fitRow = (cells: readonly string[], width: number): readonly string[] => Array.from({ length: width }, (_, index) => cells[index] ?? "")

export function parseDelimited(source: string, delimiter: Delimiter): DelimitedTable {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  const endRow = () => {
    row.push(cell)
    cell = ""
    if (row.some((value) => value !== "")) rows.push(row)
    row = []
  }
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] as string
    if (quoted) {
      if (char !== '"') cell += char
      else if (source[index + 1] === '"') {
        cell += '"'
        index += 1
      } else quoted = false
    } else if (char === '"' && cell === "") quoted = true
    else if (char === delimiter) {
      row.push(cell)
      cell = ""
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1
      endRow()
    } else cell += char
  }
  endRow()
  const [header = [], ...body] = rows
  const width = Math.min(header.length, DELIMITED_MAX_COLUMNS)
  const kept = Math.min(DELIMITED_MAX_ROWS, Math.floor(DELIMITED_MAX_CELLS / Math.max(width, 1)))
  return {
    header: header.slice(0, width),
    rows: body.slice(0, kept).map((cells) => fitRow(cells, width)),
    total: body.length,
    columns: header.length,
    truncated: body.length > kept,
  }
}
