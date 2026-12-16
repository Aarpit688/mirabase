import { useEffect } from "react"

/**
 * Work the console would lose if the page were left: uploads still going, text typed in the editor and not saved. A
 * piece of work registers while it exists (`useUnsavedWork`); the browser asks before the tab closes (`beforeunload`),
 * and a change of page inside the console asks through `leaveBlocked`. Every in-console page change must call it
 * before it moves the address. The browser's own Back and Forward buttons are asked through `watchHistory` (`nav.ts`).
 */
const held = new Set<{ readonly message: string }>()

/** Holds the page while `unsaved` is true; `message` is what the console asks when the user changes page. */
export function useUnsavedWork(unsaved: boolean, message: string): void {
  useEffect(() => {
    if (!unsaved) return
    const work = { message }
    held.add(work)
    const ask = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener("beforeunload", ask)
    return () => {
      held.delete(work)
      window.removeEventListener("beforeunload", ask)
    }
  }, [unsaved, message])
}

/** Whether a change of page should stop: something would be lost and the user, asked, said no. */
export function leaveBlocked(): boolean {
  const [first] = held
  return first !== undefined && !window.confirm(first.message)
}
