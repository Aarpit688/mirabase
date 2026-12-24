/**
 * Sizes and cameras of the memory graph. The layout (in a Worker) and the canvas (on the main thread) both read them,
 * so they live apart from the force simulation: the main bundle does not carry that library.
 */

export type LayoutNode = { readonly id: string; readonly kind: "file" | "memory"; readonly degree: number }

/**
 * The side of a node's square at scale 1, in pixels. Four sizes only: a memory, and a file by how many memories cite
 * it (1-4, 5-11, 12 or more). Sizes that vary continuously read as noise; steps read as "a file, a busy file, a hub".
 */
export function sideOf(node: Pick<LayoutNode, "kind" | "degree">): number {
  if (node.kind === "memory") return 6
  return node.degree >= 12 ? 13 : node.degree >= 5 ? 10 : 8
}

/** The aspect ratio to one decimal: a window one pixel wider is not a reason to lay out again. */
export function quantizeAspect(aspect: number): number {
  if (!Number.isFinite(aspect)) return 1
  return Math.round(Math.min(2.4, Math.max(0.5, aspect)) * 10) / 10
}

/** A node's place, in pixels at scale 1. */
export type Point = { readonly x: number; readonly y: number }

/** Which nodes and lines a graph has, as one short text: two graphs with the same one share a layout. */
export function graphSignature(graph: { readonly nodes: readonly { readonly id: string }[]; readonly edges: readonly { readonly from: string; readonly to: string }[] }): string {
  let value = 0x811c9dc5
  const feed = (text: string): void => {
    for (let at = 0; at < text.length; at += 1) {
      value ^= text.charCodeAt(at)
      value = Math.imul(value, 0x01000193)
    }
    value = Math.imul(value ^ 0x1f, 0x01000193)
  }
  for (const id of graph.nodes.map((node) => node.id).sort()) feed(id)
  for (const edge of graph.edges.map((item) => (item.from < item.to ? `${item.from}>${item.to}` : `${item.to}>${item.from}`)).sort()) feed(edge)
  return `${String(graph.nodes.length)}.${String(graph.edges.length)}.${(value >>> 0).toString(36)}`
}

/** A pane this much wider or narrower than the one the picture was laid out for gets a layout of its own. */
const RESHAPE = 1.3

export function sameShape(a: number, b: number): boolean {
  return Math.max(a, b) / Math.min(a, b) < RESHAPE
}

/**
 * The places of a picture pressed into another shape: wider and flatter, or narrower and taller. What was left stays
 * left and what was above stays above, so the next layout only has to make room, not find the nodes again.
 */
export function reshape(places: ReadonlyMap<string, Point>, from: number, to: number): Map<string, Point> {
  const stretch = Math.sqrt(to / from)
  if (!Number.isFinite(stretch) || !(stretch > 0)) return new Map(places)
  return new Map([...places].map(([id, point]) => [id, { x: point.x * stretch, y: point.y / stretch }]))
}

/** A camera: world point `p` is drawn at `p * k + (x, y)`. */
export type FitView = { readonly k: number; readonly x: number; readonly y: number }
export type Bounds = { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number }

/** The most a fit magnifies: a handful of nodes is not blown up to fill the canvas. */
export const FIT_MAX = 2.2
/** The least a fit shrinks: a runaway layout (a node flung far away) still leaves the rest of the graph visible. */
export const FIT_MIN = 0.02

const finite = (value: number): boolean => Number.isFinite(value)

/**
 * Bounds that can be fitted: every side a finite number and min <= max. Anything else (no nodes, a NaN position from
 * a layout that has not settled) is no bounds at all.
 */
export function usableBounds(bounds: Bounds | undefined): Bounds | undefined {
  if (bounds === undefined) return undefined
  const { minX, maxX, minY, maxY } = bounds
  if (![minX, maxX, minY, maxY].every(finite) || minX > maxX || minY > maxY) return undefined
  return bounds
}

/** The box around the given points, skipping any that are not finite; `undefined` when none is. */
export function boundsOf(points: Iterable<{ readonly x: number; readonly y: number; readonly r?: number }>): Bounds | undefined {
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const { x, y, r = 0 } of points) {
    if (!finite(x) || !finite(y)) continue
    const pad = finite(r) ? Math.max(0, r) : 0
    minX = Math.min(minX, x - pad); maxX = Math.max(maxX, x + pad)
    minY = Math.min(minY, y - pad); maxY = Math.max(maxY, y + pad)
  }
  return minX === Infinity ? undefined : { minX, maxX, minY, maxY }
}

/** Room kept free round a fitted graph, in pixels: at the sides, above and under it. */
export type FitRoom = { readonly x: number; readonly top: number; readonly bottom: number }

/**
 * The camera that shows all of `bounds` centred in a `width` x `height` canvas. The margin leaves room for the names
 * written beside the nodes (8% of the width up to 72px, 6% of the height up to 40px, or `room` when given); the scale
 * stays between `FIT_MIN` and `max`. A canvas with no size yet, or nothing (or nothing finite) to show, gets the
 * identity scale centred on the canvas. The result is always finite.
 */
export function fitBounds(bounds: Bounds | undefined, width: number, height: number, room?: FitRoom, max = FIT_MAX): FitView {
  const [w, h] = [finite(width) ? Math.max(0, width) : 0, finite(height) ? Math.max(0, height) : 0]
  const usable = usableBounds(bounds)
  if (usable === undefined || w <= 0 || h <= 0) return { k: 1, x: w / 2, y: h / 2 }
  const padX = room?.x ?? Math.min(72, w * 0.08)
  const [top, bottom] = room === undefined ? [Math.min(40, h * 0.06), Math.min(40, h * 0.06)] : [room.top, room.bottom]
  const raw = Math.min(
    Math.max(1, w - padX * 2) / Math.max(usable.maxX - usable.minX, 1),
    Math.max(1, h - top - bottom) / Math.max(usable.maxY - usable.minY, 1),
  )
  const k = Math.min(max, Math.max(FIT_MIN, finite(raw) ? raw : 1))
  return { k, x: w / 2 - ((usable.minX + usable.maxX) / 2) * k, y: top + (h - top - bottom) / 2 - ((usable.minY + usable.maxY) / 2) * k }
}

/**
 * Keeps the graph in view after a pan or zoom. On each axis the graph's box on screen must overlap the canvas by half
 * of whichever is smaller (the box or the canvas): zoomed out, at least half the graph is visible; zoomed in past the
 * canvas, the canvas centre stays over the graph. A pan or a scroll-wheel zoom anchored off the graph can no longer
 * leave an empty canvas. A view that is not finite falls back to `fallback`.
 */
export function keepInView(view: FitView, bounds: Bounds | undefined, width: number, height: number, fallback: FitView): FitView {
  if (![view.k, view.x, view.y].every(finite) || view.k <= 0) return fallback
  const usable = usableBounds(bounds)
  if (usable === undefined || !(width > 0) || !(height > 0)) return view
  const axis = (offset: number, lo: number, hi: number, length: number): number => {
    const [a, b] = [lo * view.k + offset, hi * view.k + offset]
    const need = Math.min(b - a, length) / 2
    if (b < need) return offset + (need - b)
    if (a > length - need) return offset - (a - (length - need))
    return offset
  }
  return { k: view.k, x: axis(view.x, usable.minX, usable.maxX, width), y: axis(view.y, usable.minY, usable.maxY, height) }
}

/**
 * Keeps at least one node on the canvas, inside a 10% inset: a sparse graph zoomed far in can have the canvas centre
 * over its box and still show nothing (a corner of the box with no node in it). When no node is inside the inset, the
 * view moves just far enough to bring the node nearest the canvas centre to the inset's edge.
 */
export function keepNodeInView(view: FitView, points: readonly { readonly x: number; readonly y: number }[], width: number, height: number): FitView {
  if (!(width > 0) || !(height > 0) || points.length === 0) return view
  const [left, right, top, bottom] = [width * 0.1, width * 0.9, height * 0.1, height * 0.9]
  let best: readonly [number, number] | undefined
  let bestD = Infinity
  for (const point of points) {
    if (!finite(point.x) || !finite(point.y)) continue
    const [sx, sy] = [point.x * view.k + view.x, point.y * view.k + view.y]
    if (sx >= left && sx <= right && sy >= top && sy <= bottom) return view
    const d = (sx - width / 2) ** 2 + (sy - height / 2) ** 2
    if (d < bestD) [best, bestD] = [[sx, sy], d]
  }
  if (best === undefined) return view
  const [sx, sy] = best
  return { k: view.k, x: view.x + (Math.min(right, Math.max(left, sx)) - sx), y: view.y + (Math.min(bottom, Math.max(top, sy)) - sy) }
}

/**
 * The zoom factor for one wheel event. A pinch (ctrl) is fine-grained; a plain wheel or trackpad scroll is capped per
 * event, so one momentum flick of a trackpad does not jump straight to the maximum. Line and page deltas are turned
 * into pixels first.
 */
export function wheelZoomFactor(deltaY: number, deltaMode: number, pinch: boolean): number {
  if (!finite(deltaY)) return 1
  const pixels = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1)
  if (pinch) return Math.exp(-Math.max(-100, Math.min(100, pixels)) * 0.01)
  return Math.exp(-Math.max(-40, Math.min(40, pixels)) * 0.0022)
}

/** The shortest the graph gets when it fills the window: below this the page scrolls instead. */
export const FILL_MIN = 320

/**
 * The height of the graph when it runs to the bottom of the window: the window's height less where the graph starts
 * (`top`, in page coordinates) and what has to stay in view under it (`below`: its legend and a margin).
 */
export function fillHeight(viewport: number, top: number, below: number): number {
  return Math.max(FILL_MIN, Math.floor(viewport - top - below))
}
