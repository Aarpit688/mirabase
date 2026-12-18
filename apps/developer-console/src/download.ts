/**
 * Saving a file the console made or fetched (a CSV export, an invoice) through the browser's download. One helper for
 * every page: the object URL is revoked a minute after the click, because some browsers read the blob asynchronously and
 * an immediate revoke can leave an empty or failed download.
 */

/** How long the object URL stays valid after the click. */
export const REVOKE_AFTER_MS = 60_000

/** Text is saved as UTF-8 CSV unless another type is given; a Blob keeps its own type. */
export function saveFile(name: string, data: Blob | string, type = "text/csv;charset=utf-8"): void {
  const blob = typeof data === "string" ? new Blob([data], { type }) : data
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => { URL.revokeObjectURL(url) }, REVOKE_AFTER_MS)
}
