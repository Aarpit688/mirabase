import { useSyncExternalStore } from "react"

/** Below this width the console is laid out for a phone: two-line rows, bars that scroll, full-screen sheets. */
export const PHONE_QUERY = "(max-width: 767px)"

function watchPhone(listener: () => void): () => void {
  if (typeof matchMedia !== "function") return () => undefined
  const query = matchMedia(PHONE_QUERY)
  query.addEventListener("change", listener)
  return () => { query.removeEventListener("change", listener) }
}

/** Whether the window is a phone's now, outside a component. */
export const phoneNow = (): boolean => typeof matchMedia === "function" && matchMedia(PHONE_QUERY).matches

/** Whether the window is a phone's (`PHONE_QUERY`), followed as it changes. */
export function usePhone(): boolean {
  return useSyncExternalStore(watchPhone, phoneNow, () => false)
}
