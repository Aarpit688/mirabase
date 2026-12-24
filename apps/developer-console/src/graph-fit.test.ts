import assert from "node:assert/strict"
import { test } from "node:test"

import { GraphScene, type SceneModel, type SceneNode } from "./graph-scene.ts"
import { FIT_MAX, FIT_MIN, boundsOf, fitBounds, graphSignature, keepInView, keepNodeInView, quantizeAspect, reshape, sameShape, sideOf, wheelZoomFactor, type Bounds, type FitView } from "./graph-shape.ts"

const finiteView = (view: FitView): boolean => [view.k, view.x, view.y].every(Number.isFinite) && view.k > 0

test("fit: a zero-size or unmeasured canvas gets the identity, never a huge scale", () => {
  const bounds: Bounds = { minX: -180, maxX: 162, minY: -27, maxY: 18 }
  for (const [w, h] of [[0, 0], [0, 600], [800, 0], [-5, 300], [Number.NaN, 400], [Infinity, 400]] as const) {
    const view = fitBounds(bounds, w, h)
    assert.equal(view.k, 1, `${String(w)}x${String(h)}`)
    assert.ok(finiteView(view))
  }
})

test("fit: a single node, and all nodes at one point, are centred at the capped scale", () => {
  const single = fitBounds(boundsOf([{ x: 40, y: -12, r: 3 }]), 1240, 587)
  assert.equal(single.k, FIT_MAX)
  assert.ok(Math.abs(single.x + 40 * single.k - 620) < 1e-9)
  assert.ok(Math.abs(single.y - 12 * single.k - 293.5) < 1e-9)
  const stacked = fitBounds(boundsOf(Array.from({ length: 93 }, () => ({ x: 5, y: 5 }))), 1240, 587)
  assert.equal(stacked.k, FIT_MAX)
  assert.ok(finiteView(stacked))
})

test("fit: NaN and infinite positions are skipped; nothing finite is no bounds", () => {
  assert.equal(boundsOf([{ x: Number.NaN, y: 1 }, { x: 2, y: Infinity }]), undefined)
  assert.deepEqual(boundsOf([{ x: Number.NaN, y: 0 }, { x: 10, y: -4 }, { x: -10, y: 4 }]), { minX: -10, maxX: 10, minY: -4, maxY: 4 })
  assert.deepEqual(fitBounds({ minX: Number.NaN, maxX: 3, minY: 0, maxY: 1 }, 800, 600), { k: 1, x: 400, y: 300 })
  assert.deepEqual(fitBounds({ minX: 5, maxX: -5, minY: 0, maxY: 1 }, 800, 600), { k: 1, x: 400, y: 300 })
})

test("fit: a very wide canvas is bounded by the height, and a runaway layout by FIT_MIN", () => {
  const view = fitBounds({ minX: -200, maxX: 200, minY: -150, maxY: 150 }, 2560, 400)
  assert.ok(Math.abs(view.k - (400 - 48) / 300) < 1e-9)
  assert.ok(view.k * 400 < 2560)
  const runaway = fitBounds({ minX: -1e9, maxX: 1e9, minY: 0, maxY: 1 }, 1240, 587)
  assert.equal(runaway.k, FIT_MIN)
  assert.ok(finiteView(runaway))
})

test("keepInView: a view pushed off the graph is pulled back so the graph stays on the canvas", () => {
  const bounds: Bounds = { minX: -180, maxX: 162, minY: -27, maxY: 18 }
  const home = fitBounds(bounds, 1240, 587)
  // Ten times the fit, anchored in an empty corner: this once left a blank canvas.
  const off: FitView = { k: home.k * 10, x: 5039, y: 2135 }
  const kept = keepInView(off, bounds, 1240, 587, home)
  const [left, right] = [bounds.minX * kept.k + kept.x, bounds.maxX * kept.k + kept.x]
  const [top, bottom] = [bounds.minY * kept.k + kept.y, bounds.maxY * kept.k + kept.y]
  assert.ok(left <= 620 && right >= 620, `${String(left)}..${String(right)}`)
  assert.ok(top <= 293.5 && bottom >= 293.5, `${String(top)}..${String(bottom)}`)
  // A view already over the graph is left alone; a NaN view falls back.
  assert.deepEqual(keepInView(home, bounds, 1240, 587, home), home)
  assert.deepEqual(keepInView({ k: Number.NaN, x: 0, y: 0 }, bounds, 1240, 587, home), home)
})

test("keepNodeInView: a sparse graph zoomed in over an empty corner of its box is moved onto a node", () => {
  // Two nodes at opposite corners; the canvas centre sits over the empty middle of their box.
  const points = [{ x: -100, y: -100 }, { x: 100, y: 100 }]
  const view: FitView = { k: 20, x: 600, y: 300 }
  const kept = keepNodeInView(view, points, 1200, 600)
  const shown = points.filter((point) => {
    const [sx, sy] = [point.x * kept.k + kept.x, point.y * kept.k + kept.y]
    return sx >= 120 - 1e-9 && sx <= 1080 + 1e-9 && sy >= 60 - 1e-9 && sy <= 540 + 1e-9
  })
  assert.equal(shown.length, 1)
  // A view that already shows a node is unchanged.
  assert.deepEqual(keepNodeInView({ k: 1, x: 600, y: 300 }, points, 1200, 600), { k: 1, x: 600, y: 300 })
})

test("wheel: one trackpad flick event is capped; a pinch stays fine-grained", () => {
  assert.ok(wheelZoomFactor(-1200, 0, false) < 1.1)
  assert.ok(wheelZoomFactor(1200, 0, false) > 0.9)
  assert.equal(wheelZoomFactor(Number.NaN, 0, false), 1)
  assert.ok(wheelZoomFactor(-3, 1, false) > 1)
  assert.ok(wheelZoomFactor(-10, 0, true) > wheelZoomFactor(-10, 0, false))
})

test("fit: room kept free at the sides, above and under the graph; the scale capped where asked", () => {
  const bounds: Bounds = { minX: -100, maxX: 100, minY: -100, maxY: 100 }
  const view = fitBounds(bounds, 800, 600, { x: 100, top: 40, bottom: 80 }, 5)
  assert.equal(view.k, (600 - 120) / 200)
  // Centred in what is left: the graph's middle sits 20 px above the canvas's.
  assert.equal(view.y, 40 + (600 - 120) / 2)
  assert.equal(view.x, 400)
  assert.equal(fitBounds(boundsOf([{ x: 0, y: 0 }]), 800, 600, { x: 100, top: 40, bottom: 80 }, 2.4).k, 2.4)
  // Room larger than the canvas still gives a finite, positive scale.
  assert.ok(finiteView(fitBounds(bounds, 120, 90, { x: 100, top: 60, bottom: 60 }, 2.4)))
})

test("sizes: a memory, and a file by how many memories cite it", () => {
  assert.equal(sideOf({ kind: "memory", degree: 40 }), 6)
  assert.deepEqual([1, 4, 5, 11, 12, 300].map((degree) => sideOf({ kind: "file", degree })), [8, 8, 10, 10, 13, 13])
  assert.equal(quantizeAspect(1.6449), 1.6)
  assert.equal(quantizeAspect(9), 2.4)
  assert.equal(quantizeAspect(Number.NaN), 1)
})

test("signature: the same nodes and lines in any order; a new node or line changes it", () => {
  const nodes = [{ id: "file:a" }, { id: "memory:b" }, { id: "memory:c" }]
  const edges = [{ from: "memory:b", to: "file:a" }, { from: "memory:c", to: "file:a" }]
  const base = graphSignature({ nodes, edges })
  assert.equal(graphSignature({ nodes: [...nodes].reverse(), edges: [{ from: "file:a", to: "memory:c" }, { from: "memory:b", to: "file:a" }] }), base)
  assert.notEqual(graphSignature({ nodes: [...nodes, { id: "memory:d" }], edges }), base)
  assert.notEqual(graphSignature({ nodes, edges: edges.slice(0, 1) }), base)
  assert.notEqual(graphSignature({ nodes: [{ id: "file:a" }, { id: "memory:bmemory:c" }], edges: [] }), graphSignature({ nodes: [{ id: "file:amemory:b" }, { id: "memory:c" }], edges: [] }))
})

test("reshape: a picture pressed into a narrower pane keeps left left and above above", () => {
  const places = new Map([["a", { x: -200, y: -50 }], ["b", { x: 200, y: 50 }]])
  const tall = reshape(places, 1.8, 0.6)
  assert.ok(tall.get("a")!.x < tall.get("b")!.x && tall.get("a")!.y < tall.get("b")!.y)
  const [w, h] = [tall.get("b")!.x - tall.get("a")!.x, tall.get("b")!.y - tall.get("a")!.y]
  assert.ok(Math.abs(w / h - (400 / 100) * (0.6 / 1.8)) < 1e-9, "the box's ratio changes by the ratio of the panes")
  assert.deepEqual([...reshape(places, 0, 1.2)], [...places], "a pane without a shape changes nothing")
  assert.equal(sameShape(1.6, 1.8), true)
  assert.equal(sameShape(1.8, 1.0), false)
  assert.equal(sameShape(0.6, 0.9), false)
})

function fakeCanvas(): HTMLCanvasElement {
  return { getContext: () => null, style: {}, width: 0, height: 0 } as unknown as HTMLCanvasElement
}

type Peek = { readonly view: FitView; readonly home: FitView }

/** 93 memories of 27 files, laid out as a wide flat band. */
function band(): { readonly model: SceneModel; readonly layout: Map<string, { x: number; y: number }> } {
  const nodes: SceneNode[] = []
  const edges: SceneModel["edges"][number][] = []
  const layout = new Map<string, { x: number; y: number }>()
  for (let at = 0; at < 27; at += 1) {
    nodes.push({ id: `f${String(at)}`, kind: "file", label: `file ${String(at)}`, degree: 3 })
    layout.set(`f${String(at)}`, { x: -180 + at * 13, y: (at % 5) * 9 - 27 })
  }
  for (let at = 0; at < 93; at += 1) {
    nodes.push({ id: `m${String(at)}`, kind: "memory", label: `memory ${String(at)}`, degree: 1 })
    edges.push({ from: `m${String(at)}`, to: `f${String(at % 27)}` })
    layout.set(`m${String(at)}`, { x: -180 + (at * 37) % 342, y: (at % 6) * 9 - 27 })
  }
  return { model: { nodes, edges }, layout }
}

function sceneOf(width: number, height: number): { readonly scene: GraphScene; readonly peek: Peek; readonly layout: Map<string, { x: number; y: number }>; readonly model: SceneModel } {
  const scene = new GraphScene(fakeCanvas())
  scene.setReducedMotion(true)
  scene.setSize(width, height, 2)
  const { model, layout } = band()
  scene.setGraph(model, layout, false)
  return { scene, peek: scene as unknown as Peek, layout, model }
}

test("scene: scrolled in hard at an empty corner, the graph is still on the canvas", () => {
  const { scene, peek, layout } = sceneOf(1240, 587)
  assert.equal(peek.view.k, peek.home.k)
  for (let tick = 0; tick < 200; tick += 1) scene.zoomAt(wheelZoomFactor(-400, 0, false), 150, 100)
  assert.ok(peek.view.k <= peek.home.k * 12 + 1e-9)
  const { k, x, y } = peek.view
  const shown = [...layout.values()].filter((point) => {
    const [sx, sy] = [point.x * k + x, point.y * k + y]
    return sx >= 124 && sx <= 1116 && sy >= 58.7 && sy <= 528.3
  })
  assert.ok(shown.length > 0, JSON.stringify(peek.view))
  assert.equal(scene.heldByUser, true)
  scene.resetView()
  assert.deepEqual(peek.view, peek.home)
  assert.equal(scene.heldByUser, false)
})

test("scene: zooming out stops at half the fit", () => {
  const { scene, peek } = sceneOf(1240, 587)
  for (let tick = 0; tick < 200; tick += 1) scene.zoomAt(0.8, 620, 290)
  assert.ok(Math.abs(peek.view.k - peek.home.k * 0.5) < 1e-9)
})

test("scene: a graph given before the canvas had a size is fitted once it has one", () => {
  const scene = new GraphScene(fakeCanvas())
  const peek = scene as unknown as Peek
  scene.setReducedMotion(true)
  const { model, layout } = band()
  scene.setGraph(model, layout, false)
  scene.setSize(0, 0, 1)
  scene.setSize(1822, 900, 2)
  assert.deepEqual(peek.view, peek.home)
  assert.ok(peek.home.k > 1)
})

test("scene: the fit leaves the bottom of the pane to the controls and room at the sides for names", () => {
  const { scene, layout } = sceneOf(900, 700)
  for (const id of layout.keys()) {
    const at = scene.screenOf(id)!
    assert.ok(at.x >= 110 - 7 && at.x <= 900 - 110 + 7, `${id} at x ${String(at.x)}`)
    assert.ok(at.y >= 44 - 7 && at.y <= 700 - 72 + 7, `${id} at y ${String(at.y)}`)
  }
})

test("scene: NaN positions from a layout do not poison the camera", () => {
  const scene = new GraphScene(fakeCanvas())
  const peek = scene as unknown as Peek
  scene.setReducedMotion(true)
  scene.setSize(1440, 700, 1)
  const { model, layout } = band()
  layout.set("m3", { x: Number.NaN, y: Number.NaN })
  layout.set("f2", { x: Infinity, y: 0 })
  scene.setGraph(model, layout, false)
  assert.ok(finiteView(peek.view))
  assert.ok(peek.view.k > 1 && peek.view.k <= 2.4)
})

test("scene: a resized pane re-fits the graph until the person moves the view; then scale and centre stay", () => {
  const { scene, peek } = sceneOf(1200, 700)
  scene.setSize(700, 700, 2)
  assert.deepEqual(peek.view, peek.home, "not held: the new fit")
  scene.panBy(40, 0)
  const before = { ...peek.view }
  const centre = (700 / 2 - before.x) / before.k
  scene.setSize(1000, 700, 2)
  assert.equal(peek.view.k, before.k, "held: the scale stays")
  assert.ok(Math.abs((1000 / 2 - peek.view.x) / peek.view.k - centre) < 1e-6, "and so does the graph point at the centre")
})

test("scene: the first graph stands where it is laid out; a later one glides from the old places", () => {
  const scene = new GraphScene(fakeCanvas())
  scene.setSize(1000, 700, 1)
  const { model, layout } = band()
  // With motion allowed: nothing runs in on the first graph.
  scene.setGraph(model, layout, true)
  const view = scene.viewNow
  assert.deepEqual(view, (scene as unknown as Peek).home)
  const first = scene.screenOf("m5")!
  assert.ok(Math.abs(first.x - (layout.get("m5")!.x * view.k + view.x)) < 1e-6)
  const moved = new Map([...layout].map(([id, point]) => [id, { x: point.x + 30, y: point.y }]))
  scene.setGraph(model, moved, true)
  assert.ok(Math.abs(scene.screenOf("m5")!.x - first.x) < 1e-6, "still at the old place: the move is drawn over the next frames")
  assert.deepEqual(scene.places().get("m5"), moved.get("m5"))
})

test("scene: the person's view comes back as it was left; a fitted graph leaves nothing to restore", () => {
  const { scene, model, layout } = sceneOf(1000, 700)
  assert.equal(scene.savedCamera, undefined)
  scene.zoomAt(2, 300, 200)
  scene.panBy(-40, 25)
  const left = scene.savedCamera!
  const was = scene.screenOf("f3")!
  const next = new GraphScene(fakeCanvas())
  next.setReducedMotion(true)
  next.setSize(1000, 700, 2)
  next.setGraph(model, layout, false)
  next.restoreCamera(left)
  const now = next.screenOf("f3")!
  assert.ok(Math.abs(now.x - was.x) < 1e-6 && Math.abs(now.y - was.y) < 1e-6)
  assert.equal(next.heldByUser, true)
  next.restoreCamera({ ratio: Number.NaN, cx: 0, cy: 0 })
  assert.ok(finiteView(next.viewNow))
})
