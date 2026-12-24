import { useCallback, useEffect, useRef, useState } from "react"

import { ApiError } from "../../api.ts"

/** One read. `gone`: the server has no such record (404). */
export type Read<T> =
  | { readonly state: "reading" }
  | { readonly state: "ready"; readonly value: T }
  | { readonly state: "gone" }
  | { readonly state: "failed"; readonly error: unknown }

/** Reads one thing for a key; the answer for an older key is dropped. Without a key nothing is read. */
export function useRead<T>(key: string | undefined, load: () => Promise<T>): readonly [Read<T>, () => void] {
  const [read, setRead] = useState<{ readonly key: string; readonly read: Read<T> } | undefined>(undefined)
  const [turn, setTurn] = useState(0)
  const latest = useRef(load)
  latest.current = load
  useEffect(() => {
    if (key === undefined) return
    let live = true
    const settle = (next: Read<T>) => { if (live) setRead({ key, read: next }) }
    latest.current().then(
      (value) => { settle({ state: "ready", value }) },
      (error: unknown) => { settle(error instanceof ApiError && error.status === 404 ? { state: "gone" } : { state: "failed", error }) },
    )
    return () => { live = false }
  }, [key, turn])
  const again = useCallback(() => { setRead(undefined); setTurn((now) => now + 1) }, [])
  return [read !== undefined && read.key === key ? read.read : { state: "reading" }, again]
}
