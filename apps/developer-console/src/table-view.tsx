/**
 * Rows and columns in the preview: a CSV or TSV parsed in the browser (`table-data.ts`), or the first table the engine
 * read from a spreadsheet (`view=table`). Every cell is a React text node; nothing is read as HTML or as a formula.
 */
export function TableGrid({ columns, rows, label }: {
  readonly columns: readonly string[]
  readonly rows: readonly (readonly string[])[]
  /** Names the table for a screen reader: the file's name. */
  readonly label: string
}) {
  return (
    <div className="table-grid" tabIndex={0} role="region" aria-label={label}>
      <table>
        <thead>
          <tr>
            <th scope="col" className="table-grid-index" aria-hidden="true" />
            {columns.map((column, index) => <th key={index} scope="col">{column}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              <th scope="row" className="table-grid-index">{rowIndex + 1}</th>
              {columns.map((_, index) => <td key={index}>{row[index] ?? ""}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
