/**
 * `New Space` from outside the switcher (the palette): the switcher holds the form, so it is asked to open with the
 * form shown. One listener at a time: the frame draws one switcher.
 */
let open: (() => void) | undefined

/** Opens the switcher with its form for a new Space; does nothing while no switcher is drawn. */
export function askNewSpace(): void {
  open?.()
}

/** The switcher says how it opens its form; the returned function takes that back. */
export function onNewSpace(listener: () => void): () => void {
  open = listener
  return () => { if (open === listener) open = undefined }
}
