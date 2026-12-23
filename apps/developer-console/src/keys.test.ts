// The keyboard map: what a key press is called, and where it is a command (not in fields, on controls, while composing,
// while repeating, or when single keys are switched off).
import assert from "node:assert/strict"
import test from "node:test"

import { handlersFor, isCommand, isPrintable, keyOf, placeOf, type KeyHandler, type KeyMap, type KeyScope } from "./shell/keys.ts"

const press = (key: string, extra: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; isComposing: boolean; repeat: boolean }> = {}) =>
  ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...extra })

test("a key is named by event.key: letters in lower case, Shift on letters and named keys, mod for the platform", () => {
  assert.equal(keyOf(press("j"), true), "j")
  assert.equal(keyOf(press("J", { shiftKey: true }), true), "shift+j")
  assert.equal(keyOf(press("Enter"), true), "Enter")
  assert.equal(keyOf(press("Enter", { shiftKey: true }), true), "shift+Enter")
  assert.equal(keyOf(press("?", { shiftKey: true }), true), "?", "a symbol already carries its Shift")
  assert.equal(keyOf(press("/"), true), "/")
  assert.equal(keyOf(press("ñ"), true), "ñ")
  assert.equal(keyOf(press("ArrowDown"), true), "ArrowDown")
  assert.equal(keyOf(press(" "), true), "Space")
  assert.equal(keyOf(press("k", { metaKey: true }), true), "mod+k")
  assert.equal(keyOf(press("k", { ctrlKey: true }), false), "mod+k")
  assert.equal(keyOf(press("k", { ctrlKey: true }), true), undefined, "Control is not the command key on Apple keyboards")
  assert.equal(keyOf(press("k", { metaKey: true }), false), undefined)
  assert.equal(keyOf(press("Enter", { metaKey: true }), true), "mod+Enter")
})

test("Backspace is Delete", () => {
  assert.equal(keyOf(press("Backspace"), true), "Delete")
  assert.equal(keyOf(press("Delete"), false), "Delete")
})

test("never a command: with Alt, while composing, a modifier alone, a repeat (arrows may repeat)", () => {
  assert.equal(keyOf(press("[", { altKey: true }), false), undefined)
  assert.equal(keyOf(press("@", { altKey: true, ctrlKey: true }), false), undefined, "AltGr")
  assert.equal(keyOf(press("y", { isComposing: true }), true), undefined)
  assert.equal(keyOf(press("Process"), true), undefined)
  assert.equal(keyOf(press("Shift", { shiftKey: true }), true), undefined)
  assert.equal(keyOf(press("Dead"), true), undefined)
  assert.equal(keyOf(press("y", { repeat: true }), true), undefined)
  assert.equal(keyOf(press("Delete", { repeat: true }), true), undefined)
  assert.equal(keyOf(press("ArrowDown", { repeat: true }), true), "ArrowDown")
})

test("printable keys are single characters without the command key", () => {
  for (const key of ["j", "shift+j", "/", "?", "1"]) assert.equal(isPrintable(key), true, key)
  for (const key of ["Enter", "Escape", "Delete", "ArrowUp", "mod+k", "mod+z", "shift+Enter", "Space"]) assert.equal(isPrintable(key), false, key)
})

const ROW = { typing: false, control: false }
const FIELD = { typing: true, control: true }
const BUTTON = { typing: false, control: true }

test("off in fields: a key there is text; Escape and the command key still work, except undo", () => {
  for (const key of ["j", "y", "/", "?", "Delete", "Enter", "ArrowDown", "shift+j"]) assert.equal(isCommand(key, FIELD, true), false, key)
  assert.equal(isCommand("Escape", FIELD, true), true)
  assert.equal(isCommand("mod+k", FIELD, true), true)
  assert.equal(isCommand("mod+z", FIELD, true), false, "in a field Command-Z undoes the typing")
  assert.equal(isCommand("mod+z", ROW, true), true)
})

test("off on buttons, links, checkboxes, tabs and menus: they keep their own Enter and Space", () => {
  for (const key of ["Enter", "Space", "y", "n", "e", "Delete", "x"]) assert.equal(isCommand(key, BUTTON, true), false, key)
  assert.equal(isCommand("Escape", BUTTON, true), true)
  assert.equal(isCommand("mod+k", BUTTON, true), true)
  for (const key of ["Enter", "y", "Delete", "x", "j"]) assert.equal(isCommand(key, ROW, true), true, key)
})

test("switched off in Help: no single character acts; named keys and the command key stay", () => {
  for (const key of ["j", "k", "y", "n", "e", "x", "s", "c", "u", "/", "?", "shift+j", "1"]) assert.equal(isCommand(key, ROW, false), false, key)
  for (const key of ["Enter", "Escape", "ArrowDown", "Delete", "mod+k", "mod+z"]) assert.equal(isCommand(key, ROW, false), true, key)
})

/** A stand-in for an element: `closest` answers for the selectors whose marks it carries. */
function element(marks: readonly string[], tagName = "TR") {
  return { tagName, isContentEditable: false, getAttribute: () => null, closest: (selector: string) => (marks.some((mark) => selector.includes(mark)) ? {} : null) } as unknown as EventTarget
}

test("the place of a press: the scopes the focus is inside, innermost first, and whether it is on a control", () => {
  assert.deepEqual(placeOf(element(['[data-keys~="list"]'])).scopes, ["list", "page"])
  assert.deepEqual(placeOf(element(['[data-keys~="inspector"]', '[data-keys~="list"]'])).scopes, ["inspector", "list", "page"])
  assert.deepEqual(placeOf(element([])).scopes, ["page"])
  assert.deepEqual(placeOf(null), { typing: false, control: false, scopes: ["page"] })
  assert.equal(placeOf(element(["button"], "BUTTON")).control, true)
  assert.equal(placeOf(element(["[role=tab]"])).control, true)
  assert.equal(placeOf(element(["input"], "INPUT")).typing, true)
  assert.equal(placeOf(element(['[data-keys~="list"]'])).control, false, "a row is not a control: Enter opens it")
})

test("handlers: the innermost scope first, the newest registration of a scope first", () => {
  const order: string[] = []
  const say = (name: string, pass = false): KeyHandler => () => { order.push(name); return pass ? false : undefined }
  const all: { scope: KeyScope; map: { current: KeyMap } }[] = [
    { scope: "page", map: { current: { Escape: say("page"), "g h": say("go home") } } },
    { scope: "list", map: { current: { Escape: say("list", true), y: say("confirm") } } },
    { scope: "inspector", map: { current: { Escape: say("inspector", true) } } },
    { scope: "list", map: { current: { Escape: say("menu", true) } } },
  ]
  for (const handler of handlersFor("Escape", ["inspector", "list", "page"], all)) if (handler({} as KeyboardEvent) !== false) break
  assert.deepEqual(order, ["inspector", "menu", "list", "page"])
  // Within a scope the order decides, not the moment of mounting: the inspector closes before the page clears ticks.
  const page: { scope: KeyScope; map: { current: KeyMap }; order?: number }[] = [
    { scope: "page", order: 1, map: { current: { Escape: say("close inspector", true) } } },
    { scope: "page", map: { current: { Escape: say("clear ticks", true) } } },
    { scope: "page", order: -1, map: { current: { Escape: say("frame", true) } } },
    { scope: "page", map: { current: { Escape: say("clear filter", true) } } },
  ]
  order.length = 0
  for (const handler of handlersFor("Escape", ["page"], page)) handler({} as KeyboardEvent)
  assert.deepEqual(order, ["close inspector", "clear filter", "clear ticks", "frame"])
  assert.equal(handlersFor("y", ["page"], all).length, 0, "a row key is not heard outside a list")
  assert.equal(handlersFor("y", ["list", "page"], all).length, 1)
  assert.equal(handlersFor("g h", ["page"], all).length, 1)
})
