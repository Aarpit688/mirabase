/** Same limit as clipping and the API, in UTF-8 bytes. A broken reading copy must not reject the content write. */
export const MAX_SNAPSHOT_HTML_BYTES = 6_000_000

export function snapshotHtmlInput(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim() === "" || !value.isWellFormed() || value.includes("\0")) return undefined
  return Buffer.byteLength(value, "utf8") <= MAX_SNAPSHOT_HTML_BYTES ? value : undefined
}
