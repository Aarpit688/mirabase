import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force"

import { quantizeAspect, sideOf, type LayoutNode, type Point } from "./graph-shape.ts"

export type { LayoutNode } from "./graph-shape.ts"

/**
 * Where the nodes of the memory graph stand: one force simulation, run to its end before anything is drawn.
 *
 * - A memory is pulled to each file it cites, so the memories of one file gather round it; files push each other
 *   apart, so every file has its own cluster. Memories that cite no file gather round a point of their own.
 * - The pull to the centre is set apart for the two axes by the canvas's aspect ratio: the picture takes the shape
 *   of its pane instead of a circle in the middle of it.
 * - The result depends on the data alone. Nodes are sorted by id, start from places derived from their ids, and the
 *   simulation runs a fixed number of rounds: the same graph gives the same picture on every visit.
 * - `seeds` are the places of an earlier layout. Nodes that have one start there and the simulation only settles, so
 *   a graph that gained or lost a few nodes keeps its shape.
 *
 * No DOM here: the browser runs this in a Worker (`graph-layout.worker.ts`); without one it is loaded on demand.
 */

export type LayoutEdge = { readonly from: string; readonly to: string }
export type LayoutPoint = Point
export type LayoutRequest = {
  readonly nodes: readonly LayoutNode[]
  readonly edges: readonly LayoutEdge[]
  /** The canvas's width divided by its height. */
  readonly aspect: number
  readonly seeds?: ReadonlyMap<string, LayoutPoint> | undefined
}
/** A place for every node, in pixels at scale 1, with the middle of the picture at the origin. */
export type LayoutResult = ReadonlyMap<string, LayoutPoint>

/** FNV-1a: a stable 32-bit number for an id. */
function hash(text: string): number {
  let value = 0x811c9dc5
  for (let at = 0; at < text.length; at += 1) {
    value ^= text.charCodeAt(at)
    value = Math.imul(value, 0x01000193)
  }
  return value >>> 0
}

type SimNode = SimulationNodeDatum & { readonly id: string; readonly side: number; readonly hub: boolean; readonly degree: number; x: number; y: number }

/** The point that memories without a file gather round. It is never returned: nothing is drawn there. */
const LOOSE = "\u0000loose"
const GOLDEN = Math.PI * (3 - Math.sqrt(5))

/** How far a memory stands from its file, centre to centre, before the others crowd it outwards. */
const REACH = 26
/** The clear space round a memory's square, and round a file's (its name is written under it). */
const [MEMORY_ROOM, FILE_ROOM] = [4.5, 10]

export function computeLayout(request: LayoutRequest): LayoutResult {
  const count = request.nodes.length
  if (count === 0) return new Map()
  const aspect = quantizeAspect(request.aspect)
  const sorted = [...request.nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const known = new Set(sorted.map((node) => node.id))
  const edges = request.edges
    .filter((edge) => edge.from !== edge.to && known.has(edge.from) && known.has(edge.to))
    .map((edge) => (edge.from < edge.to ? { source: edge.from, target: edge.to } : { source: edge.to, target: edge.from }))
    .sort((a, b) => (a.source === b.source ? (a.target < b.target ? -1 : 1) : a.source < b.source ? -1 : 1))
  const linked = new Map<string, string[]>()
  for (const edge of edges) {
    linked.set(edge.source, [...(linked.get(edge.source) ?? []), edge.target])
    linked.set(edge.target, [...(linked.get(edge.target) ?? []), edge.source])
  }
  const loose = sorted.filter((node) => node.kind === "memory" && !linked.has(node.id))
  // One loose memory needs no meeting point; with the files of a graph, two or more do.
  const gather = loose.length >= 2
  const hubs = sorted.filter((node) => node.kind === "file")
  const hubCount = hubs.length + (gather ? 1 : 0)

  // Starting places. Files on a sunflower spiral, the most cited in the middle; a memory next to its first file.
  const seeds = request.seeds
  const spread = REACH * 2.6
  const start = new Map<string, LayoutPoint>()
  const spiral = (at: number): LayoutPoint => {
    const radius = Math.sqrt(at + 0.5) * spread
    return { x: Math.cos(at * GOLDEN) * radius * Math.sqrt(aspect), y: (Math.sin(at * GOLDEN) * radius) / Math.sqrt(aspect) }
  }
  const byWeight = [...hubs].sort((a, b) => b.degree - a.degree || (a.id < b.id ? -1 : 1))
  byWeight.forEach((node, at) => { start.set(node.id, seeds?.get(node.id) ?? spiral(at)) })
  if (gather) start.set(LOOSE, spiral(hubs.length))
  const near = (id: string, to: LayoutPoint): LayoutPoint => {
    const seed = hash(id)
    const angle = ((seed & 0xffff) / 0x10000) * Math.PI * 2
    const radius = REACH * (0.4 + (seed >>> 16) / 0x10000)
    return { x: to.x + Math.cos(angle) * radius, y: to.y + Math.sin(angle) * radius }
  }
  // Two passes: a memory that replaces another may only find its neighbour's place once that one has been put.
  for (let pass = 0; pass < 2; pass += 1) {
    for (const node of sorted) {
      if (start.has(node.id)) continue
      const seeded = seeds?.get(node.id)
      if (seeded !== undefined) { start.set(node.id, seeded); continue }
      const anchor = (linked.get(node.id) ?? (gather ? [LOOSE] : [])).map((id) => start.get(id)).find((point) => point !== undefined)
      if (anchor !== undefined) start.set(node.id, near(node.id, anchor))
      else if (pass === 1) start.set(node.id, near(node.id, { x: 0, y: 0 }))
    }
  }

  const nodes: SimNode[] = sorted.map((node) => ({ id: node.id, side: sideOf(node), hub: node.kind === "file", degree: node.degree, ...start.get(node.id)! }))
  if (gather) nodes.push({ id: LOOSE, side: 0, hub: true, degree: loose.length, ...start.get(LOOSE)! })
  const links: SimulationLinkDatum<SimNode>[] = [...edges, ...(gather ? loose.map((node) => ({ source: node.id, target: LOOSE })) : [])]

  // A graph that mostly stands where it stood only settles: fewer rounds from a cooler start.
  const kept = seeds === undefined ? 0 : sorted.reduce((sum, node) => (seeds.has(node.id) ? sum + 1 : sum), 0)
  const warm = kept >= count * 0.5
  const large = count > 900
  const rounds = warm ? 90 : large ? 150 : 300
  // Without the pull, clusters that share no memory drift apart for ever; it grows gently with the number of
  // clusters so a hundred files still make one picture.
  const pull = 0.035 + Math.min(0.05, hubCount * 0.0006)
  const room = (node: SimNode): number => (node.id === LOOSE ? 0 : node.side / 2 + (node.hub ? FILE_ROOM : MEMORY_ROOM))
  const simulation = forceSimulation<SimNode>(nodes)
    .stop()
    .alpha(warm ? 0.25 : 1)
    .alphaDecay(1 - Math.pow(0.001, 1 / rounds))
    .velocityDecay(0.45)
    .force("link", forceLink<SimNode, SimulationLinkDatum<SimNode>>(links).id((node) => node.id)
      .distance((link) => {
        const [a, b] = [link.source as SimNode, link.target as SimNode]
        if (a.id === LOOSE || b.id === LOOSE) return 1
        return a.hub || b.hub ? REACH + (a.side + b.side) / 2 : REACH * 0.8
      }))
    .force("charge", forceManyBody<SimNode>()
      .strength((node) => (node.hub ? -(70 + 18 * Math.sqrt(node.degree)) : -22))
      .distanceMax(320).theta(large ? 1.2 : 0.9))
    .force("collide", forceCollide<SimNode>(room).strength(0.85).iterations(large ? 1 : 2))
    .force("x", forceX<SimNode>(0).strength(pull / aspect))
    .force("y", forceY<SimNode>(0).strength(pull * aspect))
  simulation.tick(rounds)

  // The origin is the middle of the picture's box: that is what the camera centres.
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const node of nodes) {
    if (node.id === LOOSE || !Number.isFinite(node.x) || !Number.isFinite(node.y)) continue
    minX = Math.min(minX, node.x); maxX = Math.max(maxX, node.x)
    minY = Math.min(minY, node.y); maxY = Math.max(maxY, node.y)
  }
  // A seeded layout keeps its origin: nodes that did not move must not shift because the box grew on one side.
  const [cx, cy] = warm || minX === Infinity ? [0, 0] : [(minX + maxX) / 2, (minY + maxY) / 2]
  const result = new Map<string, LayoutPoint>()
  for (const node of nodes) if (node.id !== LOOSE) result.set(node.id, { x: node.x - cx, y: node.y - cy })
  return result
}
