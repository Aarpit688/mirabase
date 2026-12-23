/**
 * The focus keeper. When the element that has the focus leaves the page, is disabled, hidden or made inert, the
 * browser drops the focus on the body: the keys of the list are dead and a screen reader starts at the top. One frame
 * later, if nothing else took it, the focus goes to where the person was: the open dialog, else the inspector it was
 * in, else the tab stop of a list they had been in, else `#main`.
 *
 * It never takes the focus when a page opens, and never after a click on empty space: only what was lost is given
 * back. A list the person has not been in gets no focus from here (a key could then act on a row they never chose);
 * `enterList` is the key that goes there.
 */

const STOPS = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
const LIST = '[data-keys~="list"]'
const INSPECTOR = '[data-keys~="inspector"]'

/** What had the focus last; `null` once the person left it themself. */
let last: Element | null = null
let inInspector = false
/** Calls of `giveBack` that wait for their element: the keeper leaves the focus to them. */
let giving = 0
/** The number of the last call of `giveBack`: an earlier one that still waits gives way to it. */
let turn = 0
const visited = new WeakSet<Element>()

const usable = (element: Element): boolean => element.isConnected && !element.matches(":disabled") && element.closest("[inert], [hidden]") === null

/** The element that has the focus, or `null` when it is on the body or on something that can no longer have it. */
export function focusedNow(): HTMLElement | null {
  const active = typeof document === "undefined" ? null : document.activeElement
  if (active === null || active === document.body || active === document.documentElement || !usable(active)) return null
  return active as HTMLElement
}

const stopOf = (list: Element): HTMLElement | null => list.querySelector<HTMLElement>('[data-row][tabindex="0"]') ?? list.querySelector<HTMLElement>('[tabindex="0"]')
const listsNow = (): Element[] => [...document.querySelectorAll(`#main ${LIST}`)].filter(usable)

function refuge(): HTMLElement | null {
  const dialog = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].filter(usable).at(-1)
  if (dialog !== undefined) return dialog.hasAttribute("tabindex") ? dialog : dialog.querySelector<HTMLElement>(STOPS)
  const inspector = inInspector ? document.querySelector<HTMLElement>(INSPECTOR) : null
  if (inspector !== null && usable(inspector)) return inspector
  const list = listsNow().find((each) => visited.has(each))
  return (list === undefined ? null : stopOf(list)) ?? document.getElementById("main")
}

/** Whether the focus was on something that can no longer have it, and nothing else took it. */
const lost = (): boolean => giving === 0 && last !== null && !usable(last) && focusedNow() === null

/** Starts the keeper; the frame does, once. Returns the function that stops it. */
export function keepFocus(): () => void {
  let frame = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const run = () => {
    timer = undefined
    // Without a scroll: the row may be far from what the person is looking at.
    if (lost()) refuge()?.focus({ preventScroll: true })
  }
  const check = () => {
    if (frame !== 0 || timer !== undefined || !lost()) return
    // A component that gives the focus back itself does so in an effect or a timeout: it goes first.
    frame = requestAnimationFrame(() => { frame = 0; timer = setTimeout(run, 0) })
  }
  const onFocusIn = (event: FocusEvent) => {
    if (!(event.target instanceof Element)) return
    last = event.target
    inInspector = last.closest(INSPECTOR) !== null
    const list = last.closest(LIST)
    if (list !== null) visited.add(list)
  }
  // The focus left an element that is still there: the person clicked beside it.
  const onFocusOut = () => { queueMicrotask(() => { if (last !== null && usable(last) && focusedNow() === null) last = null }) }
  const watcher = new MutationObserver(check)
  document.addEventListener("focusin", onFocusIn)
  document.addEventListener("focusout", onFocusOut)
  watcher.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled", "inert", "hidden"] })
  return () => {
    document.removeEventListener("focusin", onFocusIn)
    document.removeEventListener("focusout", onFocusOut)
    watcher.disconnect()
    if (frame !== 0) cancelAnimationFrame(frame)
    if (timer !== undefined) clearTimeout(timer)
    last = null
  }
}

/** How many frames `giveBack` waits for an element to stop being inert. */
const GIVE_BACK_FRAMES = 5

/**
 * Gives the focus back to the element that had it before a popover or a dialog took it, or to `#main` when nothing
 * had it. The element may still be inert in this commit (the dialog's layer closes with it): then a frame later,
 * unless something took the focus meanwhile. `#main` is where the focus rests, so it does not count as something.
 * Two calls at one moment (the palette closes and opens the switcher): the last one decides.
 */
export function giveBack(to: HTMLElement | null): void {
  const target = to ?? document.getElementById("main")
  turn += 1
  const mine = turn
  const before = focusedNow()
  const take = (): boolean => {
    target?.focus({ preventScroll: true })
    return document.activeElement === target
  }
  if (take()) return
  giving += 1
  const wait = (left: number) => {
    requestAnimationFrame(() => {
      const at = focusedNow()
      const taken = mine !== turn || (at !== null && at !== before && at.id !== "main") || take()
      if (!taken && left > 0 && target?.isConnected === true) { wait(left - 1); return }
      giving -= 1
      if (lost()) refuge()?.focus({ preventScroll: true })
    })
  }
  wait(GIVE_BACK_FRAMES)
}

/** J and K from outside a list: its tab stop gets the focus. False when the page has no list to go to. */
export function enterList(): boolean {
  const lists = listsNow()
  const stop = [...lists.filter((each) => visited.has(each)), ...lists].map(stopOf).find((each) => each !== null)
  if (stop === undefined || stop === null) return false
  stop.focus()
  return true
}
