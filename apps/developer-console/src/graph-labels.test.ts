import assert from "node:assert/strict"
import { test } from "node:test"

import { LIFE_STATES } from "./layers/memory-life.ts"
import { GraphScene, graphCounts, hubFloorOf, NODE_STYLES, nodeStyle, type SceneModel, type SceneNode } from "./graph-scene.ts"

/**
 * Names written on the memory graph. Retest 2026-12-13 (local console, real clicks): after a search on the Memories
 * page every name on the graph was gone, because a search counted as a focus with no centre and such a focus writes
 * no names below 1.8x zoom.
 */

// The scene asks for a frame whenever something changes; the tests draw by hand instead.
Object.defineProperty(globalThis, "requestAnimationFrame", { value: () => 1, configurable: true, writable: true })

/** A 2D context that records the text drawn and does nothing else. */
function recordingCanvas(written: string[]): HTMLCanvasElement {
  const context: Record<string | symbol, unknown> = {}
  const proxy: CanvasRenderingContext2D = new Proxy(context, {
    get(target, key) {
      if (key === "fillText") return (text: string) => { written.push(text) }
      if (key === "measureText") return (text: string) => ({ width: text.length * 6 })
      if (key === "createRadialGradient" || key === "createLinearGradient") return () => ({ addColorStop: () => undefined })
      if (key in target) return target[key]
      return () => undefined
    },
    set(target, key, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { getContext: () => proxy, style: {}, width: 0, height: 0 } as unknown as HTMLCanvasElement
}

/** Three memories from two sources, spread out so their names do not collide. */
function smallGraph(): { readonly model: SceneModel; readonly layout: Map<string, { x: number; y: number }> } {
  const nodes: SceneNode[] = [
    { id: "f1", kind: "file", label: "notes/monday.md", degree: 2, sub: "", state: "indexed", at: "2026-12-12T00:00:00Z" },
    { id: "f2", kind: "file", label: "notes/dinner.md", degree: 1, sub: "", state: "indexed", at: "2026-12-12T00:00:00Z" },
    { id: "m1", kind: "memory", label: "Mina moved the meeting to Monday", degree: 1, sub: "", status: "confirmed", at: "2026-12-12T00:00:00Z" },
    { id: "m2", kind: "memory", label: "Prefers dinner at seven", degree: 1, sub: "", status: "confirmed", at: "2026-12-12T00:00:00Z" },
    { id: "m3", kind: "memory", label: "Weekly review on Monday", degree: 1, sub: "", status: "confirmed", at: "2026-12-12T00:00:00Z" },
  ]
  const edges: SceneModel["edges"][number][] = [
    { from: "m1", to: "f1", kind: "provenance" },
    { from: "m3", to: "f1", kind: "provenance" },
    { from: "m2", to: "f2", kind: "provenance" },
  ]
  const layout = new Map([
    ["f1", { x: -120, y: -60 }], ["f2", { x: 120, y: 60 }],
    ["m1", { x: -160, y: 40 }], ["m2", { x: 160, y: -40 }], ["m3", { x: -40, y: 90 }],
  ])
  return { model: { nodes, edges } as SceneModel, layout }
}

type Drawable = { draw(now: number): void }

function drawn(matches: ReadonlySet<string> | undefined): readonly string[] {
  const written: string[] = []
  const scene = new GraphScene(recordingCanvas(written), () => undefined)
  scene.setReducedMotion(true)
  scene.setSize(1200, 600, 1)
  const { model, layout } = smallGraph()
  scene.setGraph(model, layout, false)
  scene.setMatches(matches)
  written.length = 0
  ;(scene as unknown as Drawable).draw(1_000_000)
  return written
}

test("graph names: with no search, names are written", () => {
  const written = drawn(undefined)
  assert.ok(written.some((text) => text.startsWith("Mina moved")), JSON.stringify(written))
})

test("graph names: a search keeps the names of the matches and their sources", () => {
  const written = drawn(new Set(["m2"]))
  assert.ok(written.some((text) => text.startsWith("Prefers dinner")), JSON.stringify(written))
  assert.ok(written.some((text) => text.startsWith("notes/dinner")), JSON.stringify(written))
  // The dimmed rest stay unnamed.
  assert.ok(!written.some((text) => text.startsWith("Mina moved")), JSON.stringify(written))
})

test("graph names: a search with several matches names every match", () => {
  const written = drawn(new Set(["m1", "m3"]))
  assert.ok(written.some((text) => text.startsWith("Mina moved")), JSON.stringify(written))
  assert.ok(written.some((text) => text.startsWith("Weekly review")), JSON.stringify(written))
})

test("graph counts: named by scope and taken from the graph itself, with no Indexed share", () => {
  const graph = {
    nodes: [{ kind: "memory" }, { kind: "memory" }, { kind: "memory" }, { kind: "file" }, { kind: "file" }],
    edges: [{}, {}, {}],
  }
  assert.deepEqual(graphCounts(graph, "en"), [["graph.count.memories", "3"], ["graph.count.sources", "2"], ["graph.count.links", "3"]])
  assert.deepEqual(graphCounts({ nodes: [{ kind: "memory" }], edges: [] }, "en").map(([label]) => label), ["graph.count.memories", "graph.count.sources", "graph.count.links"])
})

test("graph styles: one table for canvas and legend; a memory takes its state's style, a file its processing state", () => {
  const names = NODE_STYLES.map((style) => style.name)
  for (const state of LIFE_STATES) assert.ok(names.includes(state), state)
  assert.equal(new Set(names).size, names.length)
  assert.equal(nodeStyle({ kind: "memory", life: "dormant" }, false), "dormant")
  assert.equal(nodeStyle({ kind: "memory", status: "candidate" }, false), "candidate")
  assert.equal(nodeStyle({ kind: "memory", status: "confirmed" }, false), "in_effect")
  assert.equal(nodeStyle({ kind: "file", state: "failed" }, true), "failed")
  assert.equal(nodeStyle({ kind: "file", state: "searchable" }, false), "pending")
  assert.equal(nodeStyle({ kind: "file", state: "indexed" }, true), "hub")
  assert.equal(nodeStyle({ kind: "file", state: "indexed" }, false), "file")
})

test("graph hubs: at least 12 citing memories, and only the most cited files", () => {
  assert.equal(hubFloorOf([3, 2, 1]), 12)
  assert.equal(hubFloorOf([]), Infinity)
  const many = Array.from({ length: 200 }, (_unused, index) => index)
  assert.equal(hubFloorOf(many), 190)
})
