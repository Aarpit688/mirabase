/**
 * Which Office Open XML format a file is, decided from what the file list says before any request: the media type
 * first, then the extension. Only the three OOXML formats are drawn in the browser; the older binary formats (`.doc`,
 * `.ppt`, `.xls`) are not, and nothing is guessed from the content. The viewer is `OfficeView.tsx`.
 */
export type OfficeFormat = "docx" | "pptx" | "xlsx"

const OFFICE_TYPES: Readonly<Record<string, OfficeFormat>> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
}

export function officeFormatOf(mediaType: string, path: string): OfficeFormat | undefined {
  const type = (mediaType.split(";")[0] ?? "").trim().toLowerCase()
  const byType = OFFICE_TYPES[type]
  if (byType !== undefined) return byType
  const extension = /\.(docx|pptx|xlsx)$/iu.exec(path.trim())?.[1]?.toLowerCase()
  return extension === "docx" || extension === "pptx" || extension === "xlsx" ? extension : undefined
}
