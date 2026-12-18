import { useEffect, useRef, useState } from "react"

/**
 * The line shown when the first content of an empty Space arrives while this page waited for it. It fires on the change
 * from waiting to not waiting with content there, not on a state: the poll that merges the new entries (which ends the
 * waiting) and the counts that say something arrived land in the same render. `scope` is the Space; opening another one
 * that already has content is not an arrival. The line stays `ms` and goes away on its own.
 */
export function useFirstContentNote(waiting: boolean, arrived: boolean, scope: string, ms: number): boolean {
  const [shown, setShown] = useState(false)
  const waitedIn = useRef<string | undefined>(undefined)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    if (waiting) {
      waitedIn.current = scope
      return
    }
    if (waitedIn.current !== scope) {
      waitedIn.current = undefined
      return
    }
    if (!arrived) return
    waitedIn.current = undefined
    setShown(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { setShown(false) }, ms)
  }, [waiting, arrived, scope, ms])
  useEffect(() => () => { clearTimeout(timer.current) }, [])
  return shown
}
