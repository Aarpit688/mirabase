// The memory graph as the page mounts it (pages/memory/MemoryGraph.tsx over graph.tsx): what a screen reader gets of
// the canvas, the controls and the legend, the keyboard, and the picture kept between two visits.
import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import type { Graph, GraphNode } from "./space-data.ts"

type Props = Readonly<Record<string, unknown>>
type Scene = import("./graph-scene.ts").GraphScene

const window = new Window({ url: "https://console.test/memory", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLCanvasElement", "Text", "Event", "KeyboardEvent", "MouseEvent", "FocusEvent", "InputEvent",
  "MutationObserver", "ResizeObserver", "matchMedia", "CSS", "getSelection", "dispatchEvent", "addEventListener", "removeEventListener",
] as const
for (const name of DOM_GLOBALS) {
  const value = (window as unknown as Record<string, unknown>)[name]
  Object.defineProperty(globalThis, name, { value: typeof value === "function" && !/^[A-Z]/u.test(name) ? value.bind(window) : value, configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
// The pane has a size: 800 x 600. Without one the graph waits and lays nothing out.
Object.defineProperty(window.HTMLElement.prototype, "getBoundingClientRect", {
  configurable: true,
  value(this: HTMLElement) { return this.classList.contains("x-graph-stage") || this.tagName === "CANVAS" ? { x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 } : { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 } },
})

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: typeof import("./i18n.ts")
let MemoryGraph: ComponentType<Props>

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true },
    cacheDir: "node_modules/.vite/test-graph-dom", resolve: { conditions: ["mirabase-local"] }, ssr: { resolve: { conditions: ["mirabase-local"] } },
  })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as typeof import("./i18n.ts")
  MemoryGraph = (await server.ssrLoadModule("/src/pages/memory/MemoryGraph.tsx") as { default: ComponentType<Props> }).default
  // The layout is loaded on demand where there is no Worker: read ahead, so no test waits for it to compile.
  await server.ssrLoadModule("/src/graph-layout.ts")
})
after(async () => {
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
const unmount = (): void => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
}
beforeEach(() => {
  unmount()
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
})

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
// In development the canvas's scene hangs on `window`: the tests read places and the camera from it.
const scene = (): Scene => (window as unknown as { __mirabaseGraph: Scene }).__mirabaseGraph
async function until(what: string, check: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (check()) return
    await act(async () => { await pause(20) })
  }
  assert.fail(`timed out waiting for ${what}`)
}

function node(id: string, kind: "file" | "memory", label: string, degree: number, extra: Partial<GraphNode> = {}): GraphNode {
  return { id, kind, label, degree, at: "2026-12-20T10:00:00Z", ...(kind === "memory" ? { memoryId: id.slice(7), status: "confirmed" as const } : { entryId: id.slice(5) }), ...extra }
}

function graphOf(review = false): Graph {
  return {
    nodes: [
      node("file:a", "file", "pricing.md", 2), node("file:b", "file", "launch-plan.md", 1),
      node("memory:1", "memory", "Pro plan costs 29 USD per seat per month.", 1), node("memory:2", "memory", "Annual billing gives a 15% discount.", 1, review ? { status: "candidate", life: "candidate" } : {}),
      node("memory:3", "memory", "Version 3.0 launches in February.", 1),
    ],
    edges: [{ from: "memory:1", to: "file:a", kind: "provenance" }, { from: "memory:2", to: "file:a", kind: "provenance" }, { from: "memory:3", to: "file:b", kind: "provenance" }],
  }
}

type Calls = { readonly picked: GraphNode[]; cleared: number }

async function mount(props: Props, language: "en" | "zh" | "es" = "en"): Promise<{ readonly host: HTMLElement; readonly calls: Calls; readonly render: (next: Props) => Promise<void> }> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  const calls: Calls = { picked: [], cleared: 0 }
  const value = { language, t: i18n.translator(language), setLanguage: () => undefined }
  const render = async (next: Props): Promise<void> => {
    const all = { selected: undefined, loading: false, spaceId: "col_1", onPick: (picked: GraphNode) => { calls.picked.push(picked) }, onClear: () => { calls.cleared += 1 }, ...next }
    await act(async () => { root?.render(createElement(i18n.LanguageContext.Provider, { value }, createElement(MemoryGraph, all))) })
    await act(async () => { await pause(20) })
  }
  await render(props)
  return { host, calls, render }
}

const text = (element: Element | null): string => (element?.textContent ?? "").replace(/\s+/gu, " ").trim()
function key(target: Element, name: string): void {
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })) })
}

test("the canvas is one tab stop, named by what it draws; the controls are zoom out, zoom in and Fit", async () => {
  const { host } = await mount({ graph: graphOf() })
  const canvas = host.querySelector("canvas")!
  assert.equal(canvas.getAttribute("tabindex"), "0")
  assert.equal(canvas.getAttribute("aria-label"), "Memory graph: 3 memories, 2 files")
  assert.match(text(document.getElementById(canvas.getAttribute("aria-describedby")!)), /Arrow keys move between nodes/u)
  const tools = [...host.querySelectorAll(".x-graph-tools button")]
  assert.deepEqual(tools.map((button) => button.getAttribute("aria-label") ?? text(button)), ["Zoom out", "Zoom in", "Fit"])
  await until("the layout", () => scene().places().size === 5)
  assert.equal(host.querySelector('[aria-busy="true"]'), null)
})

test("the legend lists only what the graph draws", async () => {
  const { host, render } = await mount({ graph: graphOf() })
  assert.deepEqual([...host.querySelectorAll(".x-graph-legend li")].map(text), ["Memory", "File"])
  await render({ graph: graphOf(true) })
  assert.deepEqual([...host.querySelectorAll(".x-graph-legend li")].map(text), ["Memory", "To review", "File"])
  const only: Graph = { nodes: [node("memory:9", "memory", "Added by hand.", 0, { status: "candidate", life: "candidate" })], edges: [] }
  await render({ graph: only })
  assert.deepEqual([...host.querySelectorAll(".x-graph-legend li")].map(text), ["To review"])
})

test("no node: the page's own words stand in the pane, without controls or legend; while loading, a skeleton", async () => {
  const { host, render } = await mount({ graph: { nodes: [], edges: [] }, empty: "No memories yet." })
  assert.equal(text(host.querySelector(".x-graph-empty")), "No memories yet.")
  assert.equal(host.querySelector(".x-graph-tools"), null)
  assert.equal(host.querySelector(".x-graph-legend"), null)
  assert.equal(host.querySelector("canvas")!.getAttribute("aria-label"), "Memory graph: 0 memories, 0 files")
  await render({ graph: { nodes: [], edges: [] }, loading: true })
  assert.equal(host.querySelector(".x-graph-empty"), null)
  assert.equal(text(host.querySelector('.x-graph-wait[aria-busy="true"]')), "Loading graph…")
})

test("keyboard: arrows walk the nodes and read them out, Enter opens, Escape lets go and then closes", async () => {
  const { host, calls, render } = await mount({ graph: graphOf() })
  await until("the layout", () => scene().places().size === 5)
  const canvas = host.querySelector("canvas")!
  const live = host.querySelector('[aria-live="polite"]')!
  assert.equal(text(live), "")
  key(canvas, "Enter")
  assert.equal(calls.picked.length, 0, "nothing in focus: Enter opens nothing")
  key(canvas, "ArrowRight")
  const first = text(live)
  assert.match(first, /\. (Memory|File, \d memor(y|ies))$/u)
  const seen = new Set([first])
  for (const arrow of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"]) { key(canvas, arrow); seen.add(text(live)) }
  assert.ok(seen.size >= 3, [...seen].join(" | "))
  assert.ok([...seen].some((line) => line === "pricing.md. File, 2 memories") || [...seen].some((line) => line.endsWith(". Memory")))
  const focused = text(live)
  key(canvas, "Enter")
  assert.equal(calls.picked.length, 1)
  assert.ok(focused.startsWith(calls.picked[0]!.label))
  // With a node open: the first Escape lets go of the keyboard's node, the second closes the open one.
  await render({ graph: graphOf(), selected: calls.picked[0]!.id })
  key(canvas, "Escape")
  assert.equal(text(live), "")
  assert.equal(calls.cleared, 0)
  key(canvas, "Escape")
  assert.equal(calls.cleared, 1)
  // Nothing open and nothing in focus: Escape is the page's.
  await render({ graph: graphOf() })
  let bubbled = 0
  host.addEventListener("keydown", () => { bubbled += 1 })
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
  act(() => { canvas.dispatchEvent(event) })
  assert.equal(bubbled, 1)
  assert.equal(event.defaultPrevented, false)
  assert.equal(calls.cleared, 1)
})

test("keyboard: plus and minus zoom, 0 fits; a letter is left to the page", async () => {
  const { host } = await mount({ graph: graphOf() })
  await until("the layout", () => scene().places().size === 5)
  const canvas = host.querySelector("canvas")!
  scene().setReducedMotion(true)
  const fit = scene().viewNow.k
  key(canvas, "+")
  assert.ok(scene().viewNow.k > fit)
  key(canvas, "-")
  key(canvas, "-")
  assert.ok(scene().viewNow.k < fit)
  key(canvas, "0")
  assert.equal(scene().viewNow.k, fit)
  const letter = new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true })
  act(() => { canvas.dispatchEvent(letter) })
  assert.equal(letter.defaultPrevented, false)
})

test("the buttons zoom and fit the canvas", async () => {
  const { host } = await mount({ graph: graphOf() })
  await until("the layout", () => scene().places().size === 5)
  scene().setReducedMotion(true)
  const fit = scene().viewNow.k
  const [out, zoomIn, fitButton] = [...host.querySelectorAll<HTMLButtonElement>(".x-graph-tools button")]
  act(() => { zoomIn!.click() })
  assert.ok(Math.abs(scene().viewNow.k - fit * 1.4) < 1e-9)
  act(() => { out!.click(); out!.click() })
  assert.ok(scene().viewNow.k < fit)
  act(() => { fitButton!.click() })
  assert.equal(scene().viewNow.k, fit)
})

test("the picture is kept: leaving and coming back shows the nodes where they stood, moved ones too, and the view", async () => {
  const first = await mount({ graph: graphOf(), spaceId: "col_keep" })
  await until("the layout", () => scene().places().size === 5)
  scene().setReducedMotion(true)
  scene().moveNode("memory:3", 60, -20)
  scene().zoomAt(1.5, 200, 200)
  const places = scene().places()
  const view = { ...scene().viewNow }
  const old = scene()
  unmount()
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const again = await mount({ graph: graphOf(), spaceId: "col_keep" })
  await until("the second mount", () => scene() !== old && scene().places().size === 5)
  assert.deepEqual([...scene().places()].sort(), [...places].sort())
  assert.ok(Math.abs(scene().viewNow.k - view.k) < 1e-6 && Math.abs(scene().viewNow.x - view.x) < 1e-3 && Math.abs(scene().viewNow.y - view.y) < 1e-3)
  assert.ok(first.host !== undefined && again.host !== undefined)
  // Another Space starts from its own layout.
  unmount()
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  await mount({ graph: graphOf(), spaceId: "col_other" })
  await until("the other Space", () => scene().places().size === 5)
  assert.notDeepEqual(scene().places().get("memory:3"), places.get("memory:3"))
})

test("new rows join the picture: the nodes that were there keep their places as far as the newcomers allow", async () => {
  const { render } = await mount({ graph: graphOf(), spaceId: "col_grow" })
  await until("the layout", () => scene().places().size === 5)
  const before = scene().places()
  const grown: Graph = {
    nodes: [...graphOf().nodes.map((item) => (item.id === "file:b" ? { ...item, degree: 2 } : item)), node("memory:4", "memory", "The launch needs a changelog entry.", 1)],
    edges: [...graphOf().edges, { from: "memory:4", to: "file:b", kind: "provenance" }],
  }
  await render({ graph: grown, spaceId: "col_grow" })
  await until("the grown layout", () => scene().places().size === 6)
  const after = scene().places()
  for (const [id, point] of before) assert.ok(Math.hypot(after.get(id)!.x - point.x, after.get(id)!.y - point.y) < 12, `${id} moved ${String(Math.hypot(after.get(id)!.x - point.x, after.get(id)!.y - point.y))}`)
  assert.ok(Math.hypot(after.get("memory:4")!.x - after.get("file:b")!.x, after.get("memory:4")!.y - after.get("file:b")!.y) < 60)
  // The same rows with another status are the same picture: no layout, no move.
  await render({ graph: { nodes: grown.nodes.map((item) => (item.id === "memory:1" ? { ...item, status: "candidate" as const, life: "candidate" as const } : item)), edges: grown.edges }, spaceId: "col_grow" })
  assert.deepEqual([...scene().places()].sort(), [...after].sort())
})

test("Chinese and Spanish: the canvas's name and the controls", async () => {
  const zh = await mount({ graph: graphOf(true) }, "zh")
  assert.equal(zh.host.querySelector("canvas")!.getAttribute("aria-label"), "记忆图谱：3 条记忆，2 个文件")
  assert.deepEqual([...zh.host.querySelectorAll(".x-graph-legend li")].map(text), ["记忆", "待审核", "文件"])
  unmount()
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const es = await mount({ graph: graphOf() }, "es")
  assert.equal(es.host.querySelector("canvas")!.getAttribute("aria-label"), "Grafo de memoria: 3 memorias, 2 archivos")
  assert.deepEqual([...es.host.querySelectorAll(".x-graph-tools button")].map((button) => button.getAttribute("aria-label") ?? text(button)), ["Alejar", "Acercar", "Ajustar"])
})
