/**
 * A path as every list, sentence and inspector writes it: without the leading slash (`policies/returns.md`). The
 * root keeps its slash: it has no other name.
 */
export function shownPath(path: string): string {
  return path.length > 1 && path.startsWith("/") ? path.slice(1) : path
}

/** The last part of a path: the file's name (`returns.md`); a folder's path ends in its own name. */
export function fileName(path: string): string {
  const trimmed = path.endsWith("/") && path.length > 1 ? path.slice(0, -1) : path
  return trimmed.slice(trimmed.lastIndexOf("/") + 1)
}
