import assert from "node:assert/strict"
import test from "node:test"

import { applyTheme, chooseTheme, onColorSchemeChange, readTheme, readThemeChoice, systemThemeNow, toggleTheme } from "./color-scheme.ts"

function fakeMedia() {
  const listeners = new Set<() => void>()
  const queries: string[] = []
  return {
    queries,
    listeners,
    match: (query: string) => {
      queries.push(query)
      return {
        addEventListener: (_type: string, listener: unknown) => { listeners.add(listener as () => void) },
        removeEventListener: (_type: string, listener: unknown) => { listeners.delete(listener as () => void) },
      } as unknown as Pick<MediaQueryList, "addEventListener" | "removeEventListener">
    },
    flip: () => { for (const listener of [...listeners]) listener() },
  }
}

test("a switch of the system colour scheme applies the theme again, until unsubscribed", () => {
  const media = fakeMedia()
  let applied = 0
  const stop = onColorSchemeChange(() => { applied += 1 }, media.match)
  assert.deepEqual(media.queries, ["(prefers-color-scheme: dark)"])
  assert.equal(applied, 0)
  media.flip()
  media.flip()
  assert.equal(applied, 2)
  stop()
  assert.equal(media.listeners.size, 0)
  media.flip()
  assert.equal(applied, 2)
})

test("without matchMedia, or when it throws, nothing is watched and nothing fails", () => {
  assert.doesNotThrow(() => onColorSchemeChange(() => { throw new Error("not called") }, undefined)())
  assert.doesNotThrow(() => onColorSchemeChange(() => undefined, () => { throw new Error("unsupported") })())
})

test("console defaults to dark theme and toggling updates theme and notifies listeners", () => {
  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const prevStorage = globalThis.localStorage
  const listeners = new Set<() => void>()
  const dataset: Record<string, string> = {}
  const store = new Map<string, string>()
  let themeColor = "#111112"
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      documentElement: { dataset },
      querySelector: () => ({ setAttribute: (_k: string, v: string) => { themeColor = v } }),
    },
  })
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      addEventListener: (_type: string, fn: () => void) => { listeners.add(fn) },
      removeEventListener: (_type: string, fn: () => void) => { listeners.delete(fn) },
      dispatchEvent: () => { for (const fn of [...listeners]) fn(); return true },
    },
  })
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
    },
  })
  try {
    assert.equal(readTheme(), "dark")
    let notified = 0
    const stop = onColorSchemeChange(() => { notified += 1 }, undefined)
    assert.equal(toggleTheme(), "light")
    assert.equal(dataset.theme, "light")
    assert.equal(themeColor, "#f4f4f1")
    assert.equal(notified, 1)
    applyTheme("dark")
    assert.equal(dataset.theme, "dark")
    assert.equal(themeColor, "#111112")
    assert.equal(notified, 2)
    stop()
    toggleTheme()
    assert.equal(notified, 2)
  } finally {
    Object.defineProperty(globalThis, "document", { configurable: true, value: prevDoc })
    Object.defineProperty(globalThis, "window", { configurable: true, value: prevWin })
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: prevStorage })
  }
})

test("the account menu's choice: Light and Dark are stored as they are; System draws the system's theme and stays System", () => {
  const prev = { document: globalThis.document, window: globalThis.window, localStorage: globalThis.localStorage, matchMedia: globalThis.matchMedia }
  const dataset: Record<string, string> = {}
  const store = new Map<string, string>()
  const seen: string[] = []
  let systemDark = false
  const define = (name: string, value: unknown) => { Object.defineProperty(globalThis, name, { configurable: true, writable: true, value }) }
  define("document", { documentElement: { dataset }, querySelector: () => null })
  // A listener of the change reads the choice: it must already be the one just made.
  define("window", { dispatchEvent: () => { seen.push(`${readThemeChoice()}:${dataset["theme"] ?? ""}`); return true }, addEventListener: () => undefined, removeEventListener: () => undefined })
  define("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } })
  define("matchMedia", (query: string) => ({ matches: query.includes("dark") ? systemDark : !systemDark }))
  try {
    assert.equal(readThemeChoice(), "dark", "nothing stored")
    chooseTheme("light")
    assert.deepEqual([readThemeChoice(), readTheme(), dataset["theme"]], ["light", "light", "light"])
    chooseTheme("system")
    assert.deepEqual([readThemeChoice(), systemThemeNow(), readTheme(), dataset["theme"]], ["system", "light", "light", "light"])
    systemDark = true
    assert.equal(dataset["theme"], "light", "drawn again only when asked")
    chooseTheme("system")
    assert.deepEqual([readThemeChoice(), readTheme(), dataset["theme"]], ["system", "dark", "dark"])
    chooseTheme("dark")
    assert.equal(readThemeChoice(), "dark")
    assert.deepEqual(seen, ["light:light", "system:light", "system:dark", "dark:dark"])
  } finally {
    for (const [name, value] of Object.entries(prev)) define(name, value)
  }
})
