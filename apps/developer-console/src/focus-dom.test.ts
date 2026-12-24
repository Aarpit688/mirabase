// The focus keeper (shell/focus.ts): what the browser drops on the body when an element leaves, is disabled or hidden goes
// back to where the person was; it is never taken when a page opens or after a click on empty space.
import assert from "node:assert/strict"
import { after, beforeEach, test } from "node:test"
import { Window } from "happy-dom"

const window = new Window({ url: "http://127.0.0.1:4011/", width: 1440, height: 900 })
for (const name of ["document", "Element", "HTMLElement", "Node", "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  const value = window[name] as unknown
  Object.defineProperty(globalThis, name, { value: name.endsWith("AnimationFrame") ? (value as (...args: never[]) => unknown).bind(window) : value, configurable: true, writable: true })
}
const { enterList, focusedNow, giveBack, keepFocus } = await import("./shell/focus.ts")

const PAGE = `
  <aside><button id="nav">Search</button></aside>
  <main id="main" tabindex="-1">
    <div id="list" data-keys="list"><div id="r1" data-row="1" tabindex="0">one</div><div id="r2" data-row="2" tabindex="-1">two</div></div>
    <aside id="inspector" data-keys="inspector" tabindex="-1"><button id="confirm">Confirm</button><button id="reject">Reject</button></aside>
    <form id="form"><button id="save">Save</button></form>
  </main>`
let stop: () => void = () => undefined
const at = (id: string) => document.getElementById(id) as HTMLElement
const frames = () => new Promise((resolve) => { setTimeout(resolve, 60) })
/** The id of what has the focus; empty when nothing has it. */
const now = () => focusedNow()?.id ?? ""
/** What a browser does with a focused element that leaves or is disabled; happy-dom leaves the focus on a disabled one. */
const lose = async (change: () => void) => { change(); await frames() }

beforeEach(() => {
  stop()
  document.body.innerHTML = PAGE
  stop = keepFocus()
})
after(async () => { stop(); await window.happyDOM.close() })

test("nothing is focused when a page opens, and rows that come and go take no focus", async () => {
  await lose(() => { at("r1").remove() })
  assert.equal(now(), "")
})

test("a button of the inspector that leaves gives the focus to the inspector, not to the page", async () => {
  at("confirm").focus()
  await lose(() => { at("confirm").remove() })
  assert.equal(now(), "inspector")
})

test("a button that is disabled loses the focus too", async () => {
  at("reject").focus()
  await lose(() => { (at("reject") as HTMLButtonElement).disabled = true })
  assert.equal(now(), "inspector")
})

test("the inspector closes: the focus goes to the list the person has been in, on its tab stop", async () => {
  at("r1").focus()
  at("confirm").focus()
  await lose(() => { at("inspector").remove() })
  assert.equal(now(), "r1")
})

test("a list the person has not been in gets no focus: a key there would act on a row they never chose", async () => {
  at("save").focus()
  await lose(() => { at("form").remove() })
  assert.equal(now(), "main")
})

test("a component that takes the focus itself wins, and so does the person", async () => {
  at("save").focus()
  await lose(() => { at("form").remove(); at("nav").focus() })
  assert.equal(now(), "nav")
  // A click beside the element: it is still there, so nothing was lost.
  at("nav").blur()
  await frames()
  await lose(() => { at("nav").remove() })
  assert.equal(now(), "")
})

test("an open dialog keeps the focus inside itself", async () => {
  at("r1").focus()
  document.body.insertAdjacentHTML("beforeend", '<div role="dialog" aria-modal="true"><button id="a">A</button><button id="b">B</button></div>')
  at("b").focus()
  await lose(() => { at("b").remove() })
  assert.equal(now(), "a")
})

test("the focus is given back to an element that is inert until the dialog has gone", async () => {
  const side = at("nav").parentElement as HTMLElement
  side.setAttribute("inert", "")
  // happy-dom focuses an inert element; a browser does not.
  const real = at("nav").focus.bind(at("nav"))
  at("nav").focus = () => { if (!side.hasAttribute("inert")) real() }
  giveBack(at("nav"))
  assert.equal(now(), "")
  side.removeAttribute("inert")
  await frames()
  assert.equal(now(), "nav")
  at("nav").blur()
  giveBack(null)
  assert.equal(now(), "main", "nothing had it: the page")

  // The palette closes and gives the focus back to the row; what it opened asks for it in the same moment.
  const main = at("main")
  for (const inert of [main, side]) inert.setAttribute("inert", "")
  at("nav").focus = () => { if (!side.hasAttribute("inert")) real() }
  const row = at("r2").focus.bind(at("r2"))
  at("r2").focus = () => { if (!main.hasAttribute("inert")) row() }
  giveBack(at("r2"))
  giveBack(at("nav"))
  for (const inert of [main, side]) inert.removeAttribute("inert")
  await frames()
  assert.equal(now(), "nav")
})

test("J and K from outside go to the page's list", () => {
  assert.equal(enterList(), true)
  assert.equal(now(), "r1")
  at("list").remove()
  assert.equal(enterList(), false)
})
