// What the memory graph's canvas writes and draws (graph-scene.ts): which nodes are named, where a name goes, how a
// node pointed at or opened lights its neighbourhood, and what a click, a drag and an arrow key reach.
import assert from "node:assert/strict"
import { test } from "node:test"

import { clip, GraphScene, type SceneLabel, type SceneModel, type SceneNode, type SceneTheme } from "./graph-scene.ts"

// The scene asks for a frame whenever something changes; the tests draw by hand instead.
Object.defineProperty(globalThis, "requestAnimationFrame", { value: () => 1, configurable: true, writable: true })

type Fill = { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly color: string }
type Stroke = Fill & { readonly weight: number }
type Text = { readonly text: string; readonly color: string; readonly font: string }
type Record_ = { readonly fills: Fill[]; readonly strokes: Stroke[]; readonly texts: Text[]; readonly lines: { readonly color: string; readonly dash: readonly number[]; readonly segments: number }[]; readonly colors: Set<string> }

/** A 2D context that keeps what was drawn: squares, frames, lines by colour, and text. A character is 6 px wide. */
function recordingCanvas(): { readonly canvas: HTMLCanvasElement; readonly seen: Record_ } {
  const seen: Record_ = { fills: [], strokes: [], texts: [], lines: [], colors: new Set() }
  const state: Record<string, unknown> = { fillStyle: "", strokeStyle: "", font: "", lineWidth: 1, globalAlpha: 1 }
  let [segments, dash] = [0, [] as readonly number[]]
  const methods: Record<string, (...args: never[]) => unknown> = {
    fillRect: (x: number, y: number, w: number, h: number) => { seen.fills.push({ x, y, w, h, color: String(state["fillStyle"]) }) },
    strokeRect: (x: number, y: number, w: number, h: number) => { seen.strokes.push({ x, y, w, h, color: String(state["strokeStyle"]), weight: Number(state["lineWidth"]) }) },
    fillText: (text: string) => { seen.texts.push({ text, color: String(state["fillStyle"]), font: String(state["font"]) }) },
    measureText: (text: string) => ({ width: text.length * 6 }),
    beginPath: () => { segments = 0 },
    lineTo: () => { segments += 1 },
    setLineDash: (next: readonly number[]) => { dash = next },
    stroke: () => { seen.lines.push({ color: String(state["strokeStyle"]), dash, segments }) },
  }
  const context = new Proxy(state, {
    get: (target, key) => (typeof key === "string" && key in methods ? methods[key] : key in target ? target[key as string] : () => undefined),
    set(target, key, value) {
      if ((key === "fillStyle" || key === "strokeStyle") && typeof value === "string") seen.colors.add(value)
      if (key === "globalAlpha" && value !== 1) seen.colors.add(`alpha:${String(value)}`)
      target[key as string] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { canvas: { getContext: () => context, style: {}, width: 0, height: 0 } as unknown as HTMLCanvasElement, seen }
}

const THEME: SceneTheme = { ink: "#111111", muted: "#6b6b63", accent: "#0a50d8", surface: "#f4f4ef", danger: "#a3271c", tone2: "#8f8f87", tone3: "#b9b9b0", text: "Geist", mono: "Geist Mono" }

type Drawable = { draw(now: number): void }
type Built = { readonly scene: GraphScene; readonly seen: Record_; readonly draw: () => readonly SceneLabel[] }

function build(model: SceneModel, layout: ReadonlyMap<string, { x: number; y: number }>, width = 1000, height = 700): Built {
  const { canvas, seen } = recordingCanvas()
  const scene = new GraphScene(canvas)
  scene.setTheme(THEME)
  scene.setReducedMotion(true)
  scene.setSize(width, height, 1)
  scene.setGraph(model, layout, false)
  const draw = (): readonly SceneLabel[] => {
    seen.fills.length = 0; seen.strokes.length = 0; seen.texts.length = 0; seen.lines.length = 0
    seen.colors.clear()
    ;(scene as unknown as Drawable).draw(1e9)
    return scene.labels
  }
  return { scene, seen, draw }
}

const memory = (id: string, label: string, extra: Partial<SceneNode> = {}): SceneNode => ({ id, kind: "memory", label, degree: 1, ...extra })
const file = (id: string, label: string, degree: number, extra: Partial<SceneNode> = {}): SceneNode => ({ id, kind: "file", label, degree, ...extra })

/** Two files, far apart: `monday.md` with four memories, `dinner.md` with three, and one memory of no file. */
function two(): { readonly model: SceneModel; readonly layout: Map<string, { x: number; y: number }> } {
  const nodes = [
    file("f1", "monday.md", 4), file("f2", "dinner.md", 3),
    memory("m1", "Mina moved the meeting to Monday"), memory("m2", "Weekly review on Monday"), memory("m3", "Standup starts at nine"), memory("m4", "Retro every second Friday", { review: true }),
    memory("m5", "Prefers dinner at seven"), memory("m6", "No shellfish"), memory("m7", "Books the corner table"),
    memory("m8", "Speaks Spanish at home", { degree: 0 }),
  ]
  const edges = [["m1", "f1"], ["m2", "f1"], ["m3", "f1"], ["m4", "f1"], ["m5", "f2"], ["m6", "f2"], ["m7", "f2"]].map(([from, to]) => ({ from: from!, to: to! }))
  const layout = new Map([
    ["f1", { x: -150, y: 0 }], ["m1", { x: -190, y: -40 }], ["m2", { x: -110, y: -40 }], ["m3", { x: -190, y: 40 }], ["m4", { x: -110, y: 40 }],
    ["f2", { x: 150, y: 0 }], ["m5", { x: 110, y: -40 }], ["m6", { x: 190, y: -40 }], ["m7", { x: 150, y: 46 }],
    ["m8", { x: 0, y: 90 }],
  ])
  return { model: { nodes, edges }, layout }
}

const ids = (labels: readonly SceneLabel[]): readonly string[] => labels.map((label) => label.id).sort()
const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** The colour of the square drawn last at a node (a hollow square is its frame's colour). */
function squareOf(built: Built, id: string): string {
  const at = built.scene.screenOf(id)!
  const inside = (box: Fill): boolean => box.w <= 24 && box.h <= 24 && at.x >= box.x && at.x <= box.x + box.w && at.y >= box.y && at.y <= box.y + box.h
  const frame = [...built.seen.strokes].reverse().find((box) => inside(box) && box.w <= at.side)
  const fill = [...built.seen.fills].reverse().find(inside)
  return frame?.color ?? fill?.color ?? ""
}

test("names: with nothing open every file is named, in mono and the muted colour, and no memory", () => {
  const { model, layout } = two()
  const built = build(model, layout)
  assert.deepEqual(ids(built.draw()), ["f1", "f2"])
  for (const text of built.seen.texts) {
    assert.match(text.font, /^400 11px Geist Mono$/u)
    assert.equal(text.color, THEME.muted)
  }
  assert.deepEqual(built.seen.texts.map((text) => text.text).sort(), ["dinner.md", "monday.md"])
})

test("names: a memory pointed at is named, in ink; pointing elsewhere takes the name away", () => {
  const { model, layout } = two()
  const built = build(model, layout)
  built.scene.setPointed("m5")
  assert.deepEqual(ids(built.draw()), ["f1", "f2", "m5"])
  const text = built.seen.texts.find((item) => item.text === "Prefers dinner at seven")!
  assert.equal(text.color, THEME.ink)
  assert.match(text.font, /^400 11\.5px Geist$/u)
  // Its file is lit: its name turns to ink; the other file's stays muted.
  assert.equal(built.seen.texts.find((item) => item.text === "dinner.md")!.color, THEME.ink)
  assert.equal(built.seen.texts.find((item) => item.text === "monday.md")!.color, THEME.muted)
  built.scene.setPointed(undefined)
  assert.deepEqual(ids(built.draw()), ["f1", "f2"])
})

test("names: the open memory, its file and the other memories of that file; nothing of the other file", () => {
  const { model, layout } = two()
  const built = build(model, layout)
  built.scene.setSelected("m1")
  assert.deepEqual(ids(built.draw()), ["f1", "f2", "m1", "m2", "m3", "m4"])
  assert.match(built.seen.texts.find((item) => item.text.startsWith("Mina moved"))!.font, /^600 /u, "the open one in semibold")
  // An open file names its own memories, one link away.
  built.scene.setSelected("f2")
  assert.deepEqual(ids(built.draw()), ["f1", "f2", "m5", "m6", "m7"])
})

test("names: a handful of memories, or a graph without any file, names every memory that has room", () => {
  const few: SceneModel = { nodes: [file("f", "notes.md", 2), memory("a", "First thing"), memory("b", "Second thing")], edges: [{ from: "a", to: "f" }, { from: "b", to: "f" }] }
  assert.deepEqual(ids(build(few, new Map([["f", { x: 0, y: 0 }], ["a", { x: -40, y: 30 }], ["b", { x: 40, y: 30 }]])).draw()), ["a", "b", "f"])
  const loose: SceneModel = { nodes: Array.from({ length: 9 }, (_unused, at) => memory(`m${String(at)}`, `Loose thought ${String(at)}`, { degree: 0 })), edges: [] }
  const places = new Map(loose.nodes.map((node, at) => [node.id, { x: (at % 3) * 120 - 120, y: Math.floor(at / 3) * 40 - 40 }]))
  assert.equal(build(loose, places).draw().length, 9)
  const one = build({ nodes: [memory("only", "The only memory", { degree: 0 })], edges: [] }, new Map([["only", { x: 0, y: 0 }]]))
  assert.deepEqual(ids(one.draw()), ["only"])
  const at = one.scene.screenOf("only")!
  assert.ok(Math.abs(at.x - 500) < 1 && at.y > 250 && at.y < 400, "one node stands in the middle of the pane")
})

test("names: a file at the edge of a narrow pane keeps its whole name inside the pane", () => {
  // 390 px wide: both files stand nearer the edge than half their name is long. A memory stands beside each, and two
  // more where a name that starts at the file would end: only a name moved in from the edge has room.
  const nodes = [file("a", "notes-from-the-product-sync.md", 1), file("b", "shopify-app-listing-review.md", 1), memory("m", "One"), memory("n", "Two"), ...["p", "q", "r", "s"].map((id) => memory(id, id, { degree: 0 }))]
  const model: SceneModel = { nodes, edges: [{ from: "m", to: "a" }, { from: "n", to: "b" }] }
  const layout = new Map([
    ["a", { x: -100, y: -60 }], ["m", { x: -70, y: -60 }], ["p", { x: 10.7, y: -49 }], ["q", { x: 10.7, y: -71 }],
    ["b", { x: 100, y: 60 }], ["n", { x: 70, y: 60 }], ["r", { x: -10.7, y: 49 }], ["s", { x: -10.7, y: 71 }],
  ])
  const built = build(model, layout, 390, 600)
  const labels = built.draw()
  for (const id of ["a", "b"]) {
    const label = labels.find((item) => item.id === id)
    assert.ok(label !== undefined, `${id} is named`)
    assert.ok(label.x >= 0 && label.x + label.w <= 390, `${id}: ${String(label.x)} to ${String(label.x + label.w)}`)
  }
})

test("names: a file with no room for its whole name is named by the start of it", () => {
  // A row of memories under, over and beside the file leaves room for a dozen characters to the left, no more.
  const nodes = [file("f", "2026-12-15-product-sync-notes.md", 1), memory("m", "Own"), ...Array.from({ length: 24 }, (_unused, at) => memory(`w${String(at)}`, "wall", { degree: 0 }))]
  const layout = new Map<string, { x: number; y: number }>([["f", { x: 0, y: 0 }], ["m", { x: 14, y: 0 }]])
  for (let at = 0; at < 12; at += 1) {
    layout.set(`w${String(at)}`, { x: -110 + at * 20, y: -12 })
    layout.set(`w${String(at + 12)}`, { x: -110 + at * 20, y: 12 })
  }
  layout.set("w0", { x: -55, y: 0 })
  const built = build({ nodes, edges: [{ from: "m", to: "f" }] }, layout, 700, 500)
  const label = built.draw().find((item) => item.id === "f")
  assert.ok(label !== undefined, "the file is named")
  assert.ok(label.text.endsWith("…") && "2026-12-15-product-sync-notes.md".startsWith(label.text.slice(0, -1)), label.text)
  for (const node of nodes) {
    if (node.id === "f") continue
    const at = built.scene.screenOf(node.id)!
    assert.ok(!overlap(label, { x: at.x - at.side / 2, y: at.y - at.side / 2, w: at.side, h: at.side }), `over ${node.id}`)
  }
})

test("names: close in, every memory with room is named", () => {
  const { model, layout } = two()
  const built = build(model, layout)
  assert.ok(!ids(built.draw()).includes("m8"))
  const at = built.scene.screenOf("m8")!
  built.scene.zoomAt(3, at.x, at.y)
  assert.ok(built.scene.viewNow.k >= 3)
  assert.ok(ids(built.draw()).includes("m8"))
})

test("names: a text runs to 40 columns, a CJK character counting two, and white space is one space", () => {
  assert.equal(clip("Instant exchanges place a card hold of at most 400 EUR.", 40), "Instant exchanges place a card hold of a…")
  assert.equal(clip("short", 40), "short")
  assert.equal(clip("退款在首次承运商扫描时自动批准，金额低于八十欧元的订单无需人工审核。", 40), "退款在首次承运商扫描时自动批准，金额低于…")
  assert.equal(clip("  two\n lines  ", 40), "two lines")
  const long = "Refunds under 80 EUR are approved automatically at the first carrier scan."
  const built = build({ nodes: [memory("m", long, { degree: 0 })], edges: [] }, new Map([["m", { x: 0, y: 0 }]]))
  assert.deepEqual(built.draw().map((label) => label.text), [clip(long, 40)])
})

test("names: on the side with room. A memory at the right edge is named to its left, one at the left edge to its right", () => {
  const model: SceneModel = { nodes: [file("f", "a.md", 2), memory("left", "A memory at the left edge of the pane"), memory("right", "A memory at the right edge of the pane")], edges: [{ from: "left", to: "f" }, { from: "right", to: "f" }] }
  const built = build(model, new Map([["f", { x: 0, y: 0 }], ["left", { x: -300, y: 60 }], ["right", { x: 300, y: 60 }]]))
  const labels = built.draw()
  const [left, right] = [labels.find((label) => label.id === "left")!, labels.find((label) => label.id === "right")!]
  assert.ok(left.x > built.scene.screenOf("left")!.x, "to the right of the left node")
  assert.ok(right.x + right.w < built.scene.screenOf("right")!.x, "to the left of the right node")
  for (const label of labels) assert.ok(label.x >= 0 && label.x + label.w <= 1000 && label.y >= 0 && label.y + label.h <= 700, `${label.id} inside the pane`)
})

/** 12 files with 10 memories each, packed tightly: far more names than there is room for. */
function crowd(): { readonly model: SceneModel; readonly layout: Map<string, { x: number; y: number }> } {
  const nodes: SceneNode[] = []
  const edges: { from: string; to: string }[] = []
  const layout = new Map<string, { x: number; y: number }>()
  for (let f = 0; f < 12; f += 1) {
    const [fx, fy] = [(f % 4) * 70 - 105, Math.floor(f / 4) * 60 - 60]
    nodes.push(file(`f${String(f)}`, `2026-12-${String(f + 10)}-product-sync.md`, 10))
    layout.set(`f${String(f)}`, { x: fx, y: fy })
    for (let m = 0; m < 10; m += 1) {
      const id = `f${String(f)}m${String(m)}`
      nodes.push(memory(id, `Memory ${String(m)} of file ${String(f)} says a sentence of some length`))
      edges.push({ from: id, to: `f${String(f)}` })
      layout.set(id, { x: fx + Math.cos(m * 0.63) * 24, y: fy + Math.sin(m * 0.63) * 24 })
    }
  }
  return { model: { nodes, edges }, layout }
}

test("names: never over another name, never over a node; only the open and the pointed-at one may claim a place", () => {
  const { model, layout } = crowd()
  const built = build(model, layout, 900, 600)
  for (const [selected, pointed] of [[undefined, undefined], ["f5m3", undefined], ["f5m3", "f6m1"], [undefined, "f0"]] as const) {
    built.scene.setSelected(selected)
    built.scene.setPointed(pointed)
    const labels = built.draw()
    for (let a = 0; a < labels.length; a += 1) for (let b = a + 1; b < labels.length; b += 1) {
      assert.ok(!overlap(labels[a]!, labels[b]!), `${labels[a]!.id} over ${labels[b]!.id} (open ${String(selected)}, pointed ${String(pointed)})`)
    }
    for (const label of labels) {
      if (label.id === selected || label.id === pointed) continue
      for (const node of model.nodes) {
        if (node.id === label.id) continue
        const at = built.scene.screenOf(node.id)!
        const half = at.side / 2
        assert.ok(!overlap(label, { x: at.x - half, y: at.y - half, w: at.side, h: at.side }), `the name of ${label.id} covers ${node.id}`)
      }
    }
    if (selected !== undefined) assert.ok(labels.some((label) => label.id === selected), "the open node is always named")
    if (pointed !== undefined) assert.ok(labels.some((label) => label.id === pointed), "the node pointed at is always named")
  }
})

test("names: the same view gives the same names frame after frame, and pointing takes away only what is in the way", () => {
  const { model, layout } = crowd()
  const built = build(model, layout, 900, 600)
  const first = built.draw().map((label) => `${label.id}@${String(label.x)},${String(label.y)}`)
  assert.deepEqual(built.draw().map((label) => `${label.id}@${String(label.x)},${String(label.y)}`), first)
  built.scene.setPointed("f6m1")
  const pointing = built.draw()
  const claimed = pointing.find((label) => label.id === "f6m1")!
  const kept = new Set(pointing.map((label) => `${label.id}@${String(label.x)},${String(label.y)}`))
  const before = built.scene.labels
  built.scene.setPointed(undefined)
  for (const label of built.draw()) {
    if (overlap(label, claimed)) continue
    assert.ok(kept.has(`${label.id}@${String(label.x)},${String(label.y)}`), `${label.id} moved or went although nothing claimed its place`)
  }
  assert.ok(before.length > 0)
})

test("lighting: pointing at a file draws it and its memories in ink, the rest in the grey tones", () => {
  const { model, layout } = two()
  const built = build(model, layout)
  built.draw()
  assert.equal(squareOf(built, "m5"), THEME.ink)
  assert.equal(squareOf(built, "m4"), THEME.accent, "a memory to review is filled in the accent colour")
  assert.equal(squareOf(built, "f1"), THEME.ink, "a file is a hollow square with an ink frame")
  assert.deepEqual(built.seen.lines.filter((line) => line.segments > 0).map((line) => [line.color, line.dash.length > 0, line.segments]), [[THEME.tone2, true, 7]], "all lines quiet and dashed")

  built.scene.setPointed("f1")
  built.draw()
  for (const id of ["m1", "m2", "m3"]) assert.equal(squareOf(built, id), THEME.ink, id)
  for (const id of ["m5", "m6", "m7", "m8"]) assert.equal(squareOf(built, id), THEME.tone2, id)
  assert.equal(squareOf(built, "f2"), THEME.tone2)
  const lines = built.seen.lines.filter((line) => line.segments > 0)
  assert.deepEqual(lines.map((line) => [line.color, line.dash.length > 0, line.segments]), [[THEME.tone3, true, 3], [THEME.ink, false, 4]], "its own lines solid in ink, over the others")
  // The frame of the node pointed at is thin; the open node's is two pixels.
  built.scene.setSelected("m5")
  built.draw()
  const frames = built.seen.strokes.filter((stroke) => stroke.w > 12)
  assert.deepEqual(frames.map((stroke) => stroke.weight).sort(), [1, 2])
})

test("lighting: an open memory lights its file and that file's memories; a memory to review keeps its colour when quiet", () => {
  const { model, layout } = two()
  const built = build(model, layout)
  built.scene.setSelected("m5")
  built.draw()
  for (const id of ["m5", "m6", "m7"]) assert.equal(squareOf(built, id), THEME.ink, id)
  assert.equal(squareOf(built, "f2"), THEME.ink)
  for (const id of ["m1", "m2", "m3", "m8"]) assert.equal(squareOf(built, id), THEME.tone2, id)
  assert.equal(squareOf(built, "m4"), THEME.accent, "quiet, to review: an accent outline")
  assert.ok(built.seen.strokes.some((stroke) => stroke.color === THEME.accent))
  // Pointing at another node takes the light over while the pointer is there.
  built.scene.setPointed("m1")
  built.draw()
  assert.equal(squareOf(built, "m1"), THEME.ink)
  assert.equal(squareOf(built, "m6"), THEME.tone2)
})

test("lighting: only the theme's colours, never transparency; a failed file in the danger colour, a past memory grey", () => {
  const { model, layout } = two()
  const marked: SceneModel = { nodes: model.nodes.map((node) => (node.id === "f2" ? { ...node, failed: true } : node.id === "m3" ? { ...node, past: true } : node)), edges: model.edges }
  const built = build(marked, layout)
  for (const [selected, pointed] of [[undefined, undefined], ["m1", undefined], ["m1", "f2"]] as const) {
    built.scene.setSelected(selected)
    built.scene.setPointed(pointed)
    built.draw()
    const allowed = new Set<string>(Object.values(THEME))
    for (const color of built.seen.colors) assert.ok(allowed.has(color), `colour ${color}`)
  }
  built.scene.setSelected(undefined)
  built.scene.setPointed(undefined)
  built.draw()
  assert.equal(squareOf(built, "f2"), THEME.danger)
  assert.equal(squareOf(built, "m3"), THEME.tone2)
})

test("squares: they follow the zoom within bounds, and a file stays larger than a memory far out", () => {
  const { model, layout } = two()
  const built = build(model, layout)
  const at = (id: string): number => built.scene.screenOf(id)!.side
  for (let step = 0; step < 30; step += 1) built.scene.zoomAt(1.5, 500, 350)
  assert.equal(at("m1"), 9)
  assert.equal(at("f1"), 12)
  for (let step = 0; step < 60; step += 1) built.scene.zoomAt(0.7, 500, 350)
  assert.ok(at("m1") >= 3 && at("m1") <= 6)
  assert.ok(at("f1") > at("m1"))
})

test("pointer: a click finds the node under it, the nearest when two are in reach, and nothing on bare paper", () => {
  const { model, layout } = two()
  const built = build(model, layout)
  const m1 = built.scene.screenOf("m1")!
  assert.equal(built.scene.hitTest(m1.x + 2, m1.y - 2), "m1")
  assert.equal(built.scene.hitTest(m1.x + 14, m1.y), undefined)
  assert.equal(built.scene.hitTest(m1.x + 14, m1.y, 14), "m1", "a fingertip reaches further")
  const [f1, m2] = [built.scene.screenOf("f1")!, built.scene.screenOf("m2")!]
  assert.equal(built.scene.hitTest((f1.x * 3 + m2.x) / 4, (f1.y * 3 + m2.y) / 4, 40), "f1")
})

test("drag: a memory moves alone; a file takes along the memories that hang from it alone", () => {
  const { model, layout } = two()
  const shared: SceneModel = { nodes: model.nodes, edges: [...model.edges, { from: "m2", to: "f2" }] }
  const built = build(shared, layout)
  const k = built.scene.viewNow.k
  const before = built.scene.places()
  built.scene.moveNode("m1", 30, -12)
  const afterOne = built.scene.places()
  assert.ok(Math.abs(afterOne.get("m1")!.x - before.get("m1")!.x - 30 / k) < 1e-9 && Math.abs(afterOne.get("m1")!.y - before.get("m1")!.y + 12 / k) < 1e-9)
  assert.deepEqual(afterOne.get("f1"), before.get("f1"))
  built.scene.moveNode("f1", -50, 20)
  const after = built.scene.places()
  for (const id of ["f1", "m1", "m3", "m4"]) assert.ok(Math.abs(after.get(id)!.x - afterOne.get(id)!.x + 50 / k) < 1e-9, `${id} moved with its file`)
  assert.deepEqual(after.get("m2"), afterOne.get("m2"), "a memory of two files stays between them")
  assert.deepEqual(after.get("f2"), before.get("f2"))
  assert.equal(built.scene.heldByUser, true, "a picture the person arranged is not re-fitted behind their back")
  built.scene.moveNode("missing", 5, 5)
  built.scene.moveNode("f1", Number.NaN, 0)
  assert.deepEqual(built.scene.places().get("f1"), after.get("f1"))
})

test("keyboard: an arrow goes to the next node in that direction; without a start, to the node nearest the centre", () => {
  const { model, layout } = two()
  const built = build(model, layout)
  assert.equal(built.scene.toward(undefined, 1, 0), "m8")
  assert.equal(built.scene.toward("m2", 1, 0), "m5", "straight across to the other file's memory, not down to the loose one")
  assert.equal(built.scene.toward("m5", -1, 0), "m2")
  assert.equal(built.scene.toward("m7", 0, -1), "f2")
  assert.equal(built.scene.toward("m2", -1, 0), "m1")
  assert.equal(built.scene.toward("m3", -1, 0), undefined, "nothing further left")
  assert.equal(built.scene.toward("gone", 0, 1), "m8")
  // Every node can be reached from every other with the four arrows.
  const reached = new Set(["f1"])
  for (let round = 0; round < 12; round += 1) for (const id of [...reached]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const next = built.scene.toward(id, dx, dy)
    if (next !== undefined) reached.add(next)
  }
  assert.equal(reached.size, model.nodes.length)
})

test("reveal: a node near the edge is brought to the middle; one already in the middle part is left alone", () => {
  const { model, layout } = two()
  const built = build(model, layout)
  const view = { ...built.scene.viewNow }
  built.scene.reveal("m8")
  assert.deepEqual(built.scene.viewNow, view)
  built.scene.zoomAt(4, 500, 350)
  built.scene.reveal("m1")
  const at = built.scene.screenOf("m1")!
  assert.ok(at.x > 120 && at.x < 880 && at.y > 80 && at.y < 620, JSON.stringify(at))
})
