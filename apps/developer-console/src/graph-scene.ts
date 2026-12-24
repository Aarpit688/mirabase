import type { LayoutPoint, LayoutResult } from "./graph-layout.ts"
import { boundsOf, fitBounds, keepInView, keepNodeInView, sideOf, type Bounds, type FitView } from "./graph-shape.ts"

/**
 * The memory graph's canvas: one Canvas draws every node, line and name; React is not involved.
 *
 * Why a canvas: with a thousand nodes every SVG element is a DOM node that is laid out again on each drag. Here a
 * frame strokes all quiet lines as one path and fills the nodes in a few batches.
 *
 * It draws only when asked: data, camera, the node pointed at or the open one changed. While a camera move or a
 * change of places is under way it draws every frame, then stops.
 *
 * What is written: every file's name, always; a memory's text when it is open, pointed at, in the neighbourhood of
 * the open node, or when the view is close enough to read them all. A name never covers a node or another name: it
 * goes to the side with room, and where there is none it is left out. Only the open and the pointed-at node are
 * always named, and then the names in their way give place.
 *
 * Pointing at a node, or opening one, lights its neighbourhood: its lines and nodes in ink, the rest in the grey
 * tones. Nothing is dimmed with transparency.
 */

export type SceneNode = {
  readonly id: string
  readonly kind: "file" | "memory"
  readonly label: string
  /** How many lines end at it. A file's size on the canvas follows it. */
  readonly degree: number
  /** A memory to review: drawn in the accent colour. */
  readonly review?: boolean
  /** A memory no longer in effect (replaced, rejected, dormant): drawn in grey. */
  readonly past?: boolean
  /** A file whose processing failed. */
  readonly failed?: boolean
}
export type SceneEdge = { readonly from: string; readonly to: string }
export type SceneModel = { readonly nodes: readonly SceneNode[]; readonly edges: readonly SceneEdge[] }

/** The colours and fonts of the canvas, read from the style sheet's tokens. */
export type SceneTheme = {
  readonly ink: string; readonly muted: string; readonly accent: string; readonly surface: string; readonly danger: string
  readonly tone2: string; readonly tone3: string; readonly text: string; readonly mono: string
}

/** A name as it was written in the last frame, in canvas pixels. */
export type SceneLabel = { readonly id: string; readonly text: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** Where the person left the camera: the zoom as a multiple of the fit, and the graph point at the canvas centre. */
export type SceneCamera = { readonly ratio: number; readonly cx: number; readonly cy: number }

type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
type Placed = Box & { readonly at: number; readonly text: string; readonly font: string; readonly color: string; readonly must: boolean }

type Item = {
  readonly node: SceneNode
  /** The square's side at scale 1. */
  readonly side: number
  x: number
  y: number
  fromX: number
  fromY: number
  toX: number
  toY: number
  neighbours: number[]
}

const TWEEN_MS = 360
const CAMERA_MS = 220
/** The zoom range, as multiples of the fit. */
const ZOOM_MIN = 0.5
const ZOOM_MAX = 12
/** The most a fit magnifies: a handful of nodes is not blown up to fill the pane. */
const FIT_CAP = 2.4
/** From this scale on there is room to write every memory's text, not only the lit ones. */
const READ_ALL_SCALE = 3
/** A graph this small names all its memories at any scale: a few squares without a word say nothing. */
const READ_ALL_COUNT = 6
/** How many links from the open memory count as its neighbourhood: its files, and the memories of those files. */
const DEPTH = 2
const LABEL_H = 16
/** Memory texts run to 40 columns, file names to 34, then an ellipsis. */
const [MEMORY_COLUMNS, FILE_COLUMNS] = [40, 34]
/** What a file's name is cut to, in turn, where the whole name has no room. */
const SHORT_COLUMNS = [20, 12]
const CELL = 48

function easeOut(t: number): number {
  return 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3)
}

/** Cuts by width, not by characters: a CJK character takes two columns. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/gu, " ").trim()
  let [out, used] = ["", 0]
  for (const char of flat) {
    used += (char.codePointAt(0) ?? 0) > 0x2e7f ? 2 : 1
    if (used > max) return `${out.trimEnd()}…`
    out += char
  }
  return out
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/** Boxes by the cells they touch: "does anything stand here" without comparing every pair. */
class Occupancy {
  private readonly cells = new Map<number, Box[]>()

  private each(box: Box, visit: (key: number) => boolean | undefined): void {
    const [x0, x1] = [Math.floor(box.x / CELL), Math.floor((box.x + box.w) / CELL)]
    const [y0, y1] = [Math.floor(box.y / CELL), Math.floor((box.y + box.h) / CELL)]
    for (let cy = y0; cy <= y1; cy += 1) for (let cx = x0; cx <= x1; cx += 1) if (visit((cy + 4096) * 8192 + cx + 4096) === true) return
  }

  add(box: Box): void {
    this.each(box, (key) => {
      const cell = this.cells.get(key)
      if (cell === undefined) this.cells.set(key, [box])
      else cell.push(box)
      return undefined
    })
  }

  remove(box: Box): void {
    this.each(box, (key) => {
      const cell = this.cells.get(key)
      if (cell !== undefined) this.cells.set(key, cell.filter((other) => other !== box))
      return undefined
    })
  }

  /** Whether something other than `own` overlaps `box`. */
  hit(box: Box, own?: Box): boolean {
    let found = false
    this.each(box, (key) => {
      for (const other of this.cells.get(key) ?? []) if (other !== own && overlaps(box, other)) { found = true; return true }
      return undefined
    })
    return found
  }
}

export class GraphScene {
  private readonly canvas: HTMLCanvasElement
  private readonly context: CanvasRenderingContext2D | null
  private theme: SceneTheme = { ink: "#141414", muted: "#55555b", accent: "#0558d6", surface: "#f4f4f1", danger: "#a93226", tone2: "#8d8d93", tone3: "#c4c4c7", text: "sans-serif", mono: "monospace" }
  private width = 0
  private height = 0
  private dpr = 1
  private items: Item[] = []
  private byId = new Map<string, number>()
  private edges: { readonly a: number; readonly b: number }[] = []
  private memories = 0
  private view: FitView = { k: 1, x: 0, y: 0 }
  private home: FitView = { k: 1, x: 0, y: 0 }
  /** The person zoomed, panned or moved a node: a resized canvas no longer re-fits the graph, until Fit. */
  private held = false
  private camera: { readonly from: FitView; readonly to: FitView; readonly start: number } | undefined
  private tweenStart = -Infinity
  /** The node under the pointer or the keyboard focus. */
  private pointed: number | undefined
  private selected: number | undefined
  private lit: Set<number> | undefined
  private litKey = ""
  private frame = 0
  private reducedMotion = false
  private readonly widths = new Map<string, number>()
  private screenX = new Float32Array(0)
  private screenY = new Float32Array(0)
  private written: SceneLabel[] = []

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.context = canvas.getContext("2d")
  }

  setTheme(theme: SceneTheme): void {
    this.theme = theme
    this.widths.clear()
    this.invalidate()
  }

  /** The fonts arrived after the first frame: the widths measured with the fallback font are stale. */
  fontsChanged(): void {
    this.widths.clear()
    this.invalidate()
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced
    if (!reduced) return
    this.tweenStart = -Infinity
    if (this.camera !== undefined) { this.view = { ...this.camera.to }; this.camera = undefined }
    this.invalidate()
  }

  setSize(width: number, height: number, dpr: number): void {
    // A canvas that has not been measured yet (hidden, not laid out) has no size: keep the old one.
    if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) return
    if (!(dpr > 0) || !Number.isFinite(dpr)) dpr = 1
    if (width === this.width && height === this.height && dpr === this.dpr) return
    const [oldW, oldH] = [this.width, this.height]
    this.width = width
    this.height = height
    this.dpr = dpr
    this.canvas.width = Math.round(width * dpr)
    this.canvas.height = Math.round(height * dpr)
    this.canvas.style.width = `${String(width)}px`
    this.canvas.style.height = `${String(height)}px`
    this.home = this.fit()
    if (oldW === 0 || this.items.length === 0) {
      // The first real size, or nothing to show yet: take the fit.
      this.camera = undefined
      this.view = { ...this.home }
    } else if (!this.held) {
      // The pane changed (the inspector opened, the window was resized): the graph glides to its new fit.
      this.moveCamera(this.home, true)
    } else {
      // The person's own view: same scale, same centre; the open node stays in sight.
      this.camera = undefined
      const [cx, cy] = [(oldW / 2 - this.view.x) / this.view.k, (oldH / 2 - this.view.y) / this.view.k]
      this.view = this.inView({ k: this.view.k, x: width / 2 - cx * this.view.k, y: height / 2 - cy * this.view.k })
      if (this.selected !== undefined) this.reveal(this.items[this.selected]!.node.id)
    }
    this.invalidate()
  }

  /**
   * New data. The first graph is drawn where it stands, at once. After that, nodes that stay glide from their old
   * place to the new one (`animate`), and the camera follows unless the person holds it.
   */
  setGraph(model: SceneModel, layout: LayoutResult, animate: boolean): void {
    const previous = new Map(this.items.map((item) => [item.node.id, item]))
    const idOf = (index: number | undefined): string | undefined => (index === undefined ? undefined : this.items[index]?.node.id)
    const [pointed, selected] = [idOf(this.pointed), idOf(this.selected)]
    this.items = model.nodes.map((node): Item => {
      // A place the layout did not give, or gave as NaN (a simulation that blew up), is the middle.
      const given = layout.get(node.id)
      const point = given !== undefined && Number.isFinite(given.x) && Number.isFinite(given.y) ? given : { x: 0, y: 0 }
      const old = previous.get(node.id)
      return { node, side: sideOf(node), x: old?.x ?? point.x, y: old?.y ?? point.y, fromX: old?.x ?? point.x, fromY: old?.y ?? point.y, toX: point.x, toY: point.y, neighbours: [] }
    })
    this.byId = new Map(this.items.map((item, at) => [item.node.id, at]))
    this.memories = this.items.reduce((sum, item) => (item.node.kind === "memory" ? sum + 1 : sum), 0)
    this.edges = []
    for (const edge of model.edges) {
      const [a, b] = [this.byId.get(edge.from), this.byId.get(edge.to)]
      if (a === undefined || b === undefined || a === b) continue
      this.edges.push({ a, b })
      this.items[a]!.neighbours.push(b)
      this.items[b]!.neighbours.push(a)
    }
    this.screenX = new Float32Array(this.items.length)
    this.screenY = new Float32Array(this.items.length)
    const glide = animate && previous.size > 0 && !this.reducedMotion
    this.tweenStart = glide ? performance.now() : -Infinity
    if (!glide) for (const item of this.items) { item.x = item.toX; item.y = item.toY }
    this.home = this.fit()
    if (!this.held) this.moveCamera(this.home, glide)
    this.pointed = pointed === undefined ? undefined : this.byId.get(pointed)
    this.selected = selected === undefined ? undefined : this.byId.get(selected)
    this.litKey = ""
    this.invalidate()
  }

  setSelected(id: string | undefined): void {
    const next = id === undefined ? undefined : this.byId.get(id)
    if (next === this.selected) return
    this.selected = next
    this.invalidate()
  }

  /** The node pointed at, by the mouse or by the keyboard focus. */
  setPointed(id: string | undefined): void {
    const next = id === undefined ? undefined : this.byId.get(id)
    if (next === this.pointed) return
    this.pointed = next
    this.invalidate()
  }

  /** Brings a node into the middle part of the canvas; one already there is left alone. */
  reveal(id: string): void {
    const at = this.byId.get(id)
    if (at === undefined || this.width === 0) return
    const item = this.items[at]!
    const view = this.camera?.to ?? this.view
    const [sx, sy] = [item.toX * view.k + view.x, item.toY * view.k + view.y]
    const [mx, my] = [Math.min(120, this.width * 0.18), Math.min(80, this.height * 0.18)]
    if (sx > mx && sx < this.width - mx && sy > my && sy < this.height - my) return
    this.moveCamera(this.inView({ k: view.k, x: this.width / 2 - item.toX * view.k, y: this.height / 2 - item.toY * view.k }), true)
    this.held = true
  }

  /** The node at a canvas point, the nearest when several are in reach; `margin` is wider for a fingertip. */
  hitTest(px: number, py: number, margin = 3): string | undefined {
    let [best, bestD] = [-1, Infinity]
    for (let at = 0; at < this.items.length; at += 1) {
      const item = this.items[at]!
      const reach = Math.max(5, this.sideOnScreen(item) / 2) + margin
      const dx = item.x * this.view.k + this.view.x - px
      const dy = item.y * this.view.k + this.view.y - py
      const d = dx * dx + dy * dy
      if (Math.abs(dx) <= reach && Math.abs(dy) <= reach && d < bestD) [best, bestD] = [at, d]
    }
    return best < 0 ? undefined : this.items[best]!.node.id
  }

  /**
   * The next node from `from` in a direction (arrow keys): the one that is near and close to that line. Without a
   * start, the node nearest the canvas centre.
   */
  toward(from: string | undefined, dx: number, dy: number): string | undefined {
    const origin = from === undefined ? undefined : this.byId.get(from)
    if (origin === undefined) {
      let [best, bestD] = [-1, Infinity]
      for (let at = 0; at < this.items.length; at += 1) {
        const item = this.items[at]!
        const d = (item.toX * this.view.k + this.view.x - this.width / 2) ** 2 + (item.toY * this.view.k + this.view.y - this.height / 2) ** 2
        if (d < bestD) [best, bestD] = [at, d]
      }
      return best < 0 ? undefined : this.items[best]!.node.id
    }
    const start = this.items[origin]!
    let [best, bestScore] = [-1, Infinity]
    for (let at = 0; at < this.items.length; at += 1) {
      if (at === origin) continue
      const [ox, oy] = [this.items[at]!.toX - start.toX, this.items[at]!.toY - start.toY]
      const along = ox * dx + oy * dy
      if (along <= 0) continue
      const across = Math.abs(ox * dy - oy * dx)
      // Within 60 degrees of the key's direction; sideways distance counts double.
      if (across > along * 1.75) continue
      const score = along + across * 2
      if (score < bestScore) [best, bestScore] = [at, score]
    }
    return best < 0 ? undefined : this.items[best]!.node.id
  }

  panBy(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    this.camera = undefined
    this.view = this.inView({ ...this.view, x: this.view.x + dx, y: this.view.y + dy })
    this.held = true
    this.invalidate()
  }

  zoomAt(factor: number, px: number, py: number, animate = false): void {
    if (!(factor > 0) || !Number.isFinite(factor) || !Number.isFinite(px) || !Number.isFinite(py)) return
    // From where the camera is headed, so a second click during a move does not start half-way.
    const from = this.camera?.to ?? this.view
    const k = Math.min(Math.max(this.home.k * ZOOM_MAX, READ_ALL_SCALE * 1.5), Math.max(this.home.k * ZOOM_MIN, from.k * factor))
    const ratio = k / from.k
    const next = this.inView({ k, x: px - (px - from.x) * ratio, y: py - (py - from.y) * ratio })
    this.held = true
    if (animate) this.moveCamera(next, true)
    else {
      this.camera = undefined
      this.view = next
      this.invalidate()
    }
  }

  zoomCentre(factor: number): void {
    this.zoomAt(factor, this.width / 2, this.height / 2, true)
  }

  /** Fit: the whole graph in the pane as it is now. */
  resetView(): void {
    this.held = false
    this.home = this.fit()
    this.moveCamera(this.home, true)
  }

  /**
   * Moves a node by a distance on the screen (a drag). A file takes along the memories that hang from it alone, so
   * a cluster moves as one.
   */
  moveNode(id: string, dx: number, dy: number): void {
    const at = this.byId.get(id)
    if (at === undefined || !Number.isFinite(dx) || !Number.isFinite(dy) || !(this.view.k > 0)) return
    const item = this.items[at]!
    const group = [at]
    if (item.node.kind === "file") for (const near of item.neighbours) if (this.items[near]!.neighbours.length === 1) group.push(near)
    this.tweenStart = -Infinity
    for (const index of group) {
      const moved = this.items[index]!
      moved.toX += dx / this.view.k
      moved.toY += dy / this.view.k
    }
    for (const other of this.items) { other.x = other.toX; other.y = other.toY }
    this.held = true
    this.invalidate()
  }

  /** Where every node stands now: kept by the page so the next visit shows the same picture. */
  places(): Map<string, LayoutPoint> {
    return new Map(this.items.map((item) => [item.node.id, { x: item.toX, y: item.toY }]))
  }

  /** The person's own view, to come back to; `undefined` while the graph is simply fitted. */
  get savedCamera(): SceneCamera | undefined {
    const view = this.camera?.to ?? this.view
    if (!this.held || this.width === 0 || !(this.home.k > 0) || !(view.k > 0)) return undefined
    return { ratio: view.k / this.home.k, cx: (this.width / 2 - view.x) / view.k, cy: (this.height / 2 - view.y) / view.k }
  }

  /** Back to a view the person left, without motion. */
  restoreCamera(camera: SceneCamera): void {
    if (this.items.length === 0 || this.width === 0 || ![camera.ratio, camera.cx, camera.cy].every(Number.isFinite) || !(camera.ratio > 0)) return
    const k = this.home.k * camera.ratio
    this.moveCamera(this.inView({ k, x: this.width / 2 - camera.cx * k, y: this.height / 2 - camera.cy * k }), false)
    this.held = true
  }

  /** The person zoomed, panned or moved a node since the last fit. */
  get heldByUser(): boolean {
    return this.held
  }

  /** The names written in the last frame. */
  get labels(): readonly SceneLabel[] {
    return this.written
  }

  /** Where a node is on the canvas now, and the side of its square. */
  screenOf(id: string): { readonly x: number; readonly y: number; readonly side: number } | undefined {
    const at = this.byId.get(id)
    if (at === undefined) return undefined
    const item = this.items[at]!
    return { x: item.x * this.view.k + this.view.x, y: item.y * this.view.k + this.view.y, side: this.sideOnScreen(item) }
  }

  /** The camera: graph point `p` is drawn at `p * k + (x, y)`. */
  get viewNow(): FitView {
    return this.view
  }

  destroy(): void {
    if (this.frame !== 0) cancelAnimationFrame(this.frame)
    this.frame = 0
  }

  invalidate(): void {
    if (this.frame !== 0 || this.context === null) return
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0
      this.draw(now)
    })
  }

  /** The camera that shows every node, with room at the sides for names and under the graph for the controls. */
  private fit(): FitView {
    const room = { x: Math.min(110, this.width * 0.14), top: Math.min(44, this.height * 0.08), bottom: Math.min(72, this.height * 0.14) }
    return fitBounds(this.bounds(), this.width, this.height, room, FIT_CAP)
  }

  private bounds(): Bounds | undefined {
    return boundsOf(this.items.map((item) => ({ x: item.toX, y: item.toY, r: item.side / 2 })))
  }

  /** A hand-made view kept over the graph: never an empty canvas, never a NaN camera. */
  private inView(view: FitView): FitView {
    const kept = keepInView(view, this.bounds(), this.width, this.height, this.home)
    return keepNodeInView(kept, this.items.map((item) => ({ x: item.toX, y: item.toY })), this.width, this.height)
  }

  private moveCamera(to: FitView, animate: boolean): void {
    if (!animate || this.reducedMotion || this.width === 0) {
      this.camera = undefined
      this.view = { ...to }
    } else this.camera = { from: { ...this.view }, to, start: performance.now() }
    this.invalidate()
  }

  /**
   * A square's side on the screen, in whole pixels: it follows the zoom up to one and a half times its size, and
   * down to half of it for a memory, four fifths for a file. Far out the files still stand out of the crowd of
   * their memories; close in no square grows into a tile.
   */
  private sideOnScreen(item: Item): number {
    const least = item.node.kind === "file" ? 0.8 : 0.5
    return Math.max(3, Math.round(Math.min(item.side * 1.5, Math.max(item.side * least, item.side * this.view.k))))
  }

  /** The lit nodes: the neighbours of the node pointed at; else the neighbourhood of the open one; else all (`undefined`). */
  private litNow(): Set<number> | undefined {
    const key = `${String(this.pointed)}|${String(this.selected)}`
    if (key === this.litKey) return this.lit
    this.litKey = key
    if (this.pointed !== undefined) this.lit = new Set([this.pointed, ...this.items[this.pointed]!.neighbours])
    else if (this.selected !== undefined) this.lit = this.within(this.selected, this.items[this.selected]!.node.kind === "memory" ? DEPTH : 1)
    else this.lit = undefined
    return this.lit
  }

  /** The nodes within `depth` links of `from`, itself first, nearer ones before farther ones. */
  private within(from: number, depth: number): Set<number> {
    const seen = new Set<number>([from])
    let edge = [from]
    for (let step = 0; step < depth && edge.length > 0; step += 1) {
      const next: number[] = []
      for (const at of edge) for (const other of this.items[at]!.neighbours) if (!seen.has(other)) { seen.add(other); next.push(other) }
      edge = next
    }
    return seen
  }

  private textWidth(context: CanvasRenderingContext2D, font: string, text: string): number {
    const key = `${font}|${text}`
    let width = this.widths.get(key)
    if (width === undefined) {
      context.font = font
      width = context.measureText(text).width
      this.widths.set(key, width)
    }
    return width
  }

  private draw(now: number): void {
    const context = this.context
    if (context === null || this.width === 0) return
    let busy = false
    if (this.camera !== undefined) {
      const t = easeOut((now - this.camera.start) / CAMERA_MS)
      const { from, to } = this.camera
      this.view = { k: from.k + (to.k - from.k) * t, x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }
      if (t >= 1) this.camera = undefined
      else busy = true
    }
    const tween = easeOut((now - this.tweenStart) / TWEEN_MS)
    if (tween < 1) busy = true

    const { ink, accent, surface, danger, tone2, tone3 } = this.theme
    const { k, x: vx, y: vy } = this.view
    context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    context.fillStyle = surface
    context.fillRect(0, 0, this.width, this.height)

    const count = this.items.length
    const sides = new Uint8Array(count)
    for (let at = 0; at < count; at += 1) {
      const item = this.items[at]!
      if (tween < 1) {
        item.x = item.fromX + (item.toX - item.fromX) * tween
        item.y = item.fromY + (item.toY - item.fromY) * tween
      } else { item.x = item.toX; item.y = item.toY }
      this.screenX[at] = Math.round(item.x * k + vx)
      this.screenY[at] = Math.round(item.y * k + vy)
      sides[at] = this.sideOnScreen(item)
    }
    const margin = 24
    const onScreen = (at: number): boolean => {
      const [sx, sy] = [this.screenX[at]!, this.screenY[at]!]
      return sx > -margin && sx < this.width + margin && sy > -margin && sy < this.height + margin
    }
    const lit = this.litNow()

    // Lines: the quiet ones as one dashed path in the lightest grey, then the lit ones in ink.
    context.lineWidth = 1
    for (const own of [false, true]) {
      if (own && lit === undefined) break
      context.beginPath()
      for (const edge of this.edges) {
        const mine = lit !== undefined && lit.has(edge.a) && lit.has(edge.b)
        if (mine !== own || (!onScreen(edge.a) && !onScreen(edge.b))) continue
        context.moveTo(this.screenX[edge.a]! + 0.5, this.screenY[edge.a]! + 0.5)
        context.lineTo(this.screenX[edge.b]! + 0.5, this.screenY[edge.b]! + 0.5)
      }
      context.setLineDash(own ? [] : [2, 3])
      context.strokeStyle = own ? ink : lit === undefined ? tone2 : tone3
      context.stroke()
    }
    context.setLineDash([])

    // Squares: a memory is filled, a file is hollow. The quiet ones first, so a lit square is never under one.
    const square = (at: number, quiet: boolean): void => {
      const node = this.items[at]!.node
      const side = sides[at]!
      const [left, top] = [this.screenX[at]! - Math.floor(side / 2), this.screenY[at]! - Math.floor(side / 2)]
      if (node.kind === "file") {
        context.fillStyle = surface
        context.fillRect(left, top, side, side)
        context.strokeStyle = node.failed === true ? danger : quiet ? tone2 : ink
        context.strokeRect(left + 0.5, top + 0.5, side - 1, side - 1)
      } else if (node.review === true && quiet) {
        // A memory to review keeps its colour when quiet, as an outline.
        context.fillStyle = surface
        context.fillRect(left, top, side, side)
        context.strokeStyle = accent
        context.strokeRect(left + 0.5, top + 0.5, side - 1, side - 1)
      } else {
        context.fillStyle = node.review === true ? accent : quiet || node.past === true ? tone2 : ink
        context.fillRect(left, top, side, side)
      }
    }
    for (const pass of [true, false]) {
      for (let at = 0; at < count; at += 1) {
        const quiet = lit !== undefined && !lit.has(at)
        if (quiet === pass && onScreen(at)) square(at, quiet)
      }
    }
    // The open node: a frame two pixels thick. The node pointed at: a thin one.
    const frame = (at: number, weight: number): void => {
      const side = sides[at]!
      const [left, top] = [this.screenX[at]! - Math.floor(side / 2), this.screenY[at]! - Math.floor(side / 2)]
      const gap = 2 + weight / 2
      context.lineWidth = weight
      context.strokeStyle = ink
      context.strokeRect(left - gap, top - gap, side + gap * 2, side + gap * 2)
      context.lineWidth = 1
    }
    if (this.selected !== undefined && onScreen(this.selected)) frame(this.selected, 2)
    if (this.pointed !== undefined && this.pointed !== this.selected && onScreen(this.pointed)) frame(this.pointed, 1)

    this.drawNames(context, sides, lit, onScreen)
    if (busy) this.invalidate()
  }

  private drawNames(context: CanvasRenderingContext2D, sides: Uint8Array, lit: Set<number> | undefined, onScreen: (at: number) => boolean): void {
    const { ink, muted, surface, text, mono } = this.theme
    const count = this.items.length
    const squares = new Occupancy()
    const names = new Occupancy()
    const nodeBox: (Box | undefined)[] = new Array<Box | undefined>(count)
    for (let at = 0; at < count; at += 1) {
      if (!onScreen(at)) continue
      const reach = sides[at]! / 2 + 2
      const box: Box = { x: this.screenX[at]! - reach, y: this.screenY[at]! - reach, w: reach * 2, h: reach * 2 }
      nodeBox[at] = box
      squares.add(box)
    }
    const placed: Placed[] = []
    const inside = (box: Box): boolean => box.x >= 2 && box.y >= 2 && box.x + box.w <= this.width - 2 && box.y + box.h <= this.height - 2

    const place = (at: number, must: boolean, color: string, weight = 400): void => {
      if (!onScreen(at)) return
      const node = this.items[at]!.node
      const file = node.kind === "file"
      const font = file ? `${String(weight)} 11px ${mono}` : `${String(weight)} 11.5px ${text}`
      let label = clip(node.label, file ? FILE_COLUMNS : MEMORY_COLUMNS)
      if (label === "") return
      const [cx, cy] = [this.screenX[at]!, this.screenY[at]!]
      const gap = Math.ceil(sides[at]! / 2) + 5
      let w = 0
      const placesFor = (written: string): Box[] => {
        w = Math.ceil(this.textWidth(context, font, written)) + 6
        const right: Box = { x: cx + gap, y: cy - LABEL_H / 2, w, h: LABEL_H }
        const left: Box = { x: cx - gap - w, y: cy - LABEL_H / 2, w, h: LABEL_H }
        const under: Box = { x: cx - Math.round(w / 2), y: cy + gap - 2, w, h: LABEL_H }
        const over: Box = { x: cx - Math.round(w / 2), y: cy - gap - LABEL_H + 2, w, h: LABEL_H }
        // A file's name hangs under it, a memory's text runs to the side; then the other sides; then the same places
        // moved a little (under and over starting or ending at the node, the sides half a line up or down), which
        // fits where a name in its first place would meet a neighbour.
        const nudged = [
          ...[under, over].flatMap((row): Box[] => [{ ...row, x: cx - 8 }, { ...row, x: cx - w + 8 }]),
          ...[right, left].flatMap((side): Box[] => [{ ...side, y: cy - LABEL_H + 2 }, { ...side, y: cy - 2 }]),
        ]
        // Near the pane's edge a centred name would run out: the same rows, moved in until the name is whole.
        const slid = [under, over].map((row): Box => ({ ...row, x: Math.max(4, Math.min(this.width - w - 4, row.x)) })).filter((row) => Math.abs(row.x + w / 2 - cx) <= w / 2 + gap)
        return file ? [under, right, left, over, ...nudged, ...slid] : [right, left, under, over, ...nudged, ...slid]
      }
      let tries = placesFor(label)
      const own = nodeBox[at]
      const free = (candidate: Box): boolean => !squares.hit(candidate, own) && !names.hit(candidate)
      let box = tries.find((candidate) => inside(candidate) && free(candidate))
      // A file in a crowd is still named: by the start of its name where the whole of it has no room.
      for (const columns of file && box === undefined ? SHORT_COLUMNS : []) {
        const short = clip(node.label, columns)
        if (short === label) break
        const shorter = placesFor(short)
        box = shorter.find((candidate) => inside(candidate) && free(candidate))
        if (box === undefined) continue
        label = short
        tries = shorter
        break
      }
      if (box === undefined) {
        // Nothing fits: what may run out of the pane below is the shortest form, of which most stays readable.
        if (file) label = clip(node.label, SHORT_COLUMNS.at(-1) ?? FILE_COLUMNS)
        tries = placesFor(label)
      }
      // And where even that has none, its name may run out of the pane, as on a map: the free place that shows most.
      if (box === undefined && file) {
        const shown = (candidate: Box): number => Math.min(this.width, candidate.x + candidate.w) - Math.max(0, candidate.x) + Math.min(0, Math.min(candidate.y, this.height - candidate.y - candidate.h)) * 8
        box = tries.filter(free).sort((a, b) => shown(b) - shown(a))[0]
      }
      if (box === undefined && must) {
        // The open and the pointed-at node are always named: on a side clear of other nodes if there is one, else on
        // the first side inside the pane, and the names written there give place.
        const forced = tries.find((candidate) => inside(candidate) && !squares.hit(candidate, own)) ?? tries.find(inside)
          ?? { ...tries[0]!, x: Math.max(2, Math.min(this.width - w - 2, tries[0]!.x)), y: Math.max(2, Math.min(this.height - LABEL_H - 2, tries[0]!.y)) }
        for (let index = placed.length - 1; index >= 0; index -= 1) {
          const other = placed[index]!
          if (other.must || !overlaps(other, forced)) continue
          names.remove(other)
          placed.splice(index, 1)
        }
        box = forced
      }
      if (box === undefined) return
      const entry: Placed = { ...box, at, text: label, font, color, must }
      names.add(entry)
      placed.push(entry)
    }

    const done = new Set<number>()
    const once = (at: number, must: boolean, color: string, weight?: number): void => {
      if (done.has(at)) return
      done.add(at)
      place(at, must, color, weight)
    }
    const colorOf = (at: number): string => (this.items[at]!.node.kind === "file" && (lit === undefined || !lit.has(at)) ? muted : lit === undefined || lit.has(at) ? ink : muted)
    if (this.selected !== undefined) once(this.selected, true, ink, 600)
    if (this.pointed !== undefined) once(this.pointed, true, ink)
    // Files, the most cited first: the same order every frame, so names do not come and go while the view moves.
    const files: number[] = []
    for (let at = 0; at < count; at += 1) if (this.items[at]!.node.kind === "file" && onScreen(at)) files.push(at)
    files.sort((a, b) => Number(lit?.has(b) ?? false) - Number(lit?.has(a) ?? false) || this.items[b]!.node.degree - this.items[a]!.node.degree || a - b)
    for (const at of files) once(at, false, colorOf(at))
    // The memories of the open node's neighbourhood, nearest first.
    if (this.selected !== undefined && this.pointed === undefined && lit !== undefined) for (const at of lit) once(at, false, ink)
    // Close enough to read, a handful of memories, or no file to name at all: every memory that has room.
    if (this.view.k >= READ_ALL_SCALE || this.memories <= READ_ALL_COUNT || this.memories === count) for (let at = 0; at < count; at += 1) if (this.items[at]!.node.kind === "memory") once(at, false, colorOf(at))

    context.textBaseline = "middle"
    context.textAlign = "left"
    // Every plate first, then the words: a name's plate never cuts into its neighbour's letters.
    context.fillStyle = surface
    for (const label of placed) context.fillRect(label.x, label.y + 1, label.w, label.h - 2)
    for (const label of placed) {
      context.font = label.font
      context.fillStyle = label.color
      context.fillText(label.text, label.x + 3, label.y + LABEL_H / 2 + 0.5)
    }
    context.textBaseline = "alphabetic"
    this.written = placed.map((label) => ({ id: this.items[label.at]!.node.id, text: label.text, x: label.x, y: label.y, w: label.w, h: label.h }))
  }
}
