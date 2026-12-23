// Where the nodes of the memory graph stand (graph-layout.ts): memories round their file, no grid, the pane's shape,
// the same picture for the same data, and a picture that keeps its shape when the data changes a little.
import assert from "node:assert/strict"
import { test } from "node:test"

import { computeLayout, type LayoutEdge, type LayoutNode, type LayoutResult } from "./graph-layout.ts"

type Sample = { readonly nodes: LayoutNode[]; readonly edges: LayoutEdge[] }

/** `files` files, each with `each` memories of its own; `loose` memories that cite no file. */
function sample(files: number, each: number, loose = 0): Sample {
  const nodes: LayoutNode[] = []
  const edges: LayoutEdge[] = []
  for (let f = 0; f < files; f += 1) {
    nodes.push({ id: `file:f${String(f)}`, kind: "file", degree: each })
    for (let m = 0; m < each; m += 1) {
      nodes.push({ id: `memory:f${String(f)}-m${String(m)}`, kind: "memory", degree: 1 })
      edges.push({ from: `memory:f${String(f)}-m${String(m)}`, to: `file:f${String(f)}` })
    }
  }
  for (let m = 0; m < loose; m += 1) nodes.push({ id: `memory:loose-${String(m)}`, kind: "memory", degree: 0 })
  return { nodes, edges }
}

const distance = (layout: LayoutResult, a: string, b: string): number => Math.hypot(layout.get(a)!.x - layout.get(b)!.x, layout.get(a)!.y - layout.get(b)!.y)

function box(layout: LayoutResult): { readonly w: number; readonly h: number; readonly cx: number; readonly cy: number } {
  const xs = [...layout.values()].map((point) => point.x)
  const ys = [...layout.values()].map((point) => point.y)
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2 }
}

function closest(layout: LayoutResult): number {
  const points = [...layout.values()]
  let least = Infinity
  for (let a = 0; a < points.length; a += 1) for (let b = a + 1; b < points.length; b += 1) least = Math.min(least, Math.hypot(points[a]!.x - points[b]!.x, points[a]!.y - points[b]!.y))
  return least
}

test("layout: every memory stands nearer its own file than any other file", () => {
  const graph = sample(8, 6)
  const layout = computeLayout({ ...graph, aspect: 1.4 })
  assert.equal(layout.size, graph.nodes.length)
  for (const edge of graph.edges) {
    const own = distance(layout, edge.from, edge.to)
    for (let f = 0; f < 8; f += 1) {
      const other = `file:f${String(f)}`
      if (other !== edge.to) assert.ok(own < distance(layout, edge.from, other), `${edge.from} is nearer ${other} than ${edge.to}`)
    }
  }
})

test("layout: no grid of cells, and no two nodes on top of each other", () => {
  const layout = computeLayout({ ...sample(10, 5, 4), aspect: 1.2 })
  // On a lattice every coordinate is a multiple of the cell; here hardly any two nodes share a row or a column.
  const rows = new Set([...layout.values()].map((point) => Math.round(point.y)))
  const columns = new Set([...layout.values()].map((point) => Math.round(point.x)))
  assert.ok(rows.size > layout.size * 0.6, `${String(rows.size)} rows for ${String(layout.size)} nodes`)
  assert.ok(columns.size > layout.size * 0.6, `${String(columns.size)} columns for ${String(layout.size)} nodes`)
  assert.ok(closest(layout) >= 12, `closest pair ${String(closest(layout))}`)
})

test("layout: the picture takes the shape of its pane", () => {
  const graph = sample(14, 4)
  const wide = box(computeLayout({ ...graph, aspect: 1.8 }))
  const tall = box(computeLayout({ ...graph, aspect: 0.6 }))
  assert.ok(wide.w / wide.h > 1.4, `wide pane: ${String(wide.w / wide.h)}`)
  assert.ok(tall.w / tall.h < 0.75, `tall pane: ${String(tall.w / tall.h)}`)
  // The middle of the picture is the origin: the camera centres it without a second pass.
  assert.ok(Math.abs(wide.cx) < 1e-6 && Math.abs(wide.cy) < 1e-6)
})

test("layout: the same data gives the same picture, whatever order it arrives in", () => {
  const graph = sample(9, 5, 3)
  const first = computeLayout({ ...graph, aspect: 1.3 })
  const again = computeLayout({ nodes: [...graph.nodes].reverse(), edges: [...graph.edges].reverse().map((edge) => ({ from: edge.to, to: edge.from })), aspect: 1.3 })
  for (const [id, point] of first) assert.deepEqual(again.get(id), point, id)
})

test("layout: a graph that gains a few nodes keeps its shape when seeded with its old places", () => {
  const before = sample(8, 5)
  const old = computeLayout({ ...before, aspect: 1.3 })
  const grown: Sample = {
    nodes: [...before.nodes.filter((node) => node.id !== "file:f0"), { id: "file:f0", kind: "file", degree: 7 }, { id: "memory:new-1", kind: "memory", degree: 1 }, { id: "memory:new-2", kind: "memory", degree: 1 }],
    edges: [...before.edges, { from: "memory:new-1", to: "file:f0" }, { from: "memory:new-2", to: "file:f0" }],
  }
  // The places on the canvas are not the ones a fresh layout gives (the person moved nodes; here: mirrored).
  const standing = new Map([...old].map(([id, point]) => [id, { x: -point.x, y: point.y }]))
  const seeded = computeLayout({ ...grown, aspect: 1.3, seeds: standing })
  const span = box(old).w
  const moved = [...standing].map(([id, point]) => Math.hypot(seeded.get(id)!.x - point.x, seeded.get(id)!.y - point.y))
  assert.ok(Math.max(...moved) < span * 0.12, `a node moved ${String(Math.max(...moved))} of ${String(span)}`)
  // The newcomers stand with their file, not in the middle of the picture.
  assert.ok(distance(seeded, "memory:new-1", "file:f0") < 60)
  assert.ok(distance(seeded, "memory:new-2", "file:f0") < 60)
})

test("layout: memories that cite no file gather in a group of their own", () => {
  const graph = sample(6, 5, 9)
  const layout = computeLayout({ ...graph, aspect: 1.3 })
  const loose = graph.nodes.filter((node) => node.id.startsWith("memory:loose")).map((node) => node.id)
  let reach = 0
  for (const a of loose) for (const b of loose) reach = Math.max(reach, distance(layout, a, b))
  assert.ok(reach < 90, `the loose memories span ${String(reach)}`)
  // No file sits inside that group.
  for (let f = 0; f < 6; f += 1) assert.ok(Math.min(...loose.map((id) => distance(layout, id, `file:f${String(f)}`))) > 16)
  // The point they gather round is not a node of the result.
  assert.equal(layout.size, graph.nodes.length)
})

test("layout: one node, two nodes, no links and one file with 300 memories", () => {
  assert.deepEqual([...computeLayout({ nodes: [{ id: "memory:a", kind: "memory", degree: 0 }], edges: [], aspect: 1.5 })], [["memory:a", { x: 0, y: 0 }]])
  assert.equal(computeLayout({ nodes: [], edges: [], aspect: 1 }).size, 0)
  const pair = computeLayout({ ...sample(1, 1), aspect: 1.5 })
  assert.ok(distance(pair, "file:f0", "memory:f0-m0") > 20 && distance(pair, "file:f0", "memory:f0-m0") < 60)
  const scattered = computeLayout({ ...sample(0, 0, 30), aspect: 1.5 })
  assert.ok(closest(scattered) >= 12)
  assert.ok(box(scattered).w < 140 && box(scattered).h < 140, "thirty loose memories are one compact group")
  const huge = sample(1, 300)
  const disc = computeLayout({ ...huge, aspect: 1.5 })
  assert.ok(closest(disc) >= 11, `closest pair ${String(closest(disc))}`)
  const far = Math.max(...huge.edges.map((edge) => distance(disc, edge.from, edge.to)))
  assert.ok(far < 190, `the farthest memory is ${String(far)} from its file`)
  for (const point of disc.values()) assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y))
})

test("layout: edges to nodes that are not in the graph, loops and bad aspects are ignored", () => {
  const layout = computeLayout({
    nodes: [{ id: "file:a", kind: "file", degree: 1 }, { id: "memory:b", kind: "memory", degree: 1 }],
    edges: [{ from: "memory:b", to: "file:a" }, { from: "memory:b", to: "file:gone" }, { from: "memory:b", to: "memory:b" }],
    aspect: Number.NaN,
  })
  assert.equal(layout.size, 2)
  for (const point of layout.values()) assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y))
})

test("layout: two thousand nodes are laid out in a few seconds at worst", () => {
  const graph = sample(250, 7)
  const started = performance.now()
  const layout = computeLayout({ ...graph, aspect: 1.5 })
  const took = performance.now() - started
  assert.equal(layout.size, 2000)
  // About half a second on an idle laptop; the bound only catches a layout that went quadratic.
  assert.ok(took < 8000, `${String(Math.round(took))} ms`)
  for (const point of layout.values()) assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y))
})
