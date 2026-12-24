/**
 * Whether a modal layer is open: the inspector as a sheet (below 1280 px), the phone menu. The layer is drawn inside
 * the page, the sidebar and the bar are the frame's; this is how the frame learns to make them inert meanwhile.
 * Notices and the upload dock stay reachable (Undo).
 */
import { useEffect, useSyncExternalStore } from "react"

let open = 0
const listeners = new Set<() => void>()

function tell(): void {
  for (const listener of listeners) listener()
}

/** Counts one open layer until the returned function is called. */
export function openModalLayer(): () => void {
  let closed = false
  open += 1
  tell()
  return () => {
    if (closed) return
    closed = true
    open -= 1
    tell()
  }
}

export function modalOpen(): boolean {
  return open > 0
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Counts this component as an open modal layer while `on` is true. */
export function useModalLayer(on: boolean): void {
  useEffect(() => (on ? openModalLayer() : undefined), [on])
}

/** Whether any modal layer is open: the frame sets `inert` on its sidebar and bar. */
export function useModalOpen(): boolean {
  return useSyncExternalStore(subscribe, modalOpen, () => false)
}
