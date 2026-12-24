import { useEffect, useRef, useSyncExternalStore } from "react"

/**
 * Work the console would lose if the page were left: text typed in the editor and not saved. (Uploads go on from page to
 * page; the dock asks before the tab closes, and sign-out asks about them.) A piece of work registers while it exists
 * (`useUnsavedWork`); the browser asks before the tab closes (`beforeunload`),
 * and a change of page inside the console asks through `leaveBlocked`. Every in-console page change must call it
 * before it moves the address. The browser's own Back and Forward buttons are asked through `watchHistory` (`nav.ts`).
 */
const held = new Set<{ readonly message: string }>()

/**
 * Holds the page while `unsaved` is true; `message` is what the console asks when the user changes page. Without one
 * only the browser asks, before the tab closes: for work whose change of page is asked about by `useMayLeave`, so that
 * nobody is asked twice.
 */
export function useUnsavedWork(unsaved: boolean, message?: string): void {
  useEffect(() => {
    if (!unsaved) return
    const work = message === undefined ? undefined : { message }
    if (work !== undefined) held.add(work)
    const ask = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener("beforeunload", ask)
    return () => {
      if (work !== undefined) held.delete(work)
      window.removeEventListener("beforeunload", ask)
    }
  }, [unsaved, message])
}

/** Whether a change of page should stop: something would be lost and the user, asked, said no. */
export function leaveBlocked(): boolean {
  const [first] = held
  return first !== undefined && !window.confirm(first.message)
}

// ---- Work inside an open record: asked in the page, not by the browser ----

const guards = new Set<() => boolean>()
const askers = new Set<() => void>()
let pending: (() => void) | undefined
let asked = false
let forced = false

function tell(): void {
  for (const listener of askers) listener()
}

/**
 * Holds the open record while `dirty()` is true: text typed in a form and not saved. One guard for every way out
 * (open another record, close, Previous / Next, a tab, a Space switch, a link, the palette, Back); each asks `mayLeave`
 * first. The form stands in an `Inspector` or beside a `LeaveQuestion`, which draw the question.
 */
export function useMayLeave(dirty: () => boolean): void {
  const latest = useRef(dirty)
  latest.current = dirty
  useEffect(() => guardLeave(() => latest.current()), [])
}

/** `useMayLeave` outside a component: holds until the returned function is called. */
export function guardLeave(dirty: () => boolean): () => void {
  guards.add(dirty)
  return () => {
    guards.delete(dirty)
    if (guards.size === 0 && asked) answerLeave(false)
  }
}

/**
 * Whether a move may go ahead. With unsaved text it may not: the question `Keep editing | Discard` is raised
 * (`useLeaveQuestion`, drawn by `x/LeaveQuestion.tsx` in the inspector foot or beside a form), and `retry` runs if the
 * person discards. With nowhere to draw the question there is no guard: a move is never stopped without a way on.
 */
export function mayLeave(retry?: () => void): boolean {
  if (forced || askers.size === 0 || ![...guards].some((dirty) => dirty())) return true
  pending = retry
  asked = true
  tell()
  return false
}

/** Answers the question: `discard` runs the move that was stopped, `false` keeps the person where they are. */
export function answerLeave(discard: boolean): void {
  const run = pending
  pending = undefined
  asked = false
  tell()
  if (!discard || run === undefined) return
  forced = true
  try { run() } finally { forced = false }
}

/** Registers a place that draws the question (`useLeaveQuestion` does); the question is raised only while one exists. */
export function watchLeaveQuestion(listener: () => void): () => void {
  askers.add(listener)
  return () => {
    askers.delete(listener)
    if (askers.size === 0 && asked) answerLeave(false)
  }
}

/** Whether a move is waiting for an answer. */
export function leaveAsked(): boolean {
  return asked
}

/** Whether a move is waiting for `Keep editing | Discard`, and the two answers. */
export function useLeaveQuestion(): { readonly asked: boolean; readonly keep: () => void; readonly discard: () => void } {
  const now = useSyncExternalStore(watchLeaveQuestion, () => asked, () => false)
  return { asked: now, keep: keepEditing, discard: discardWork }
}
const keepEditing = (): void => { answerLeave(false) }
const discardWork = (): void => { answerLeave(true) }
