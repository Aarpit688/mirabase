import type { GraphMode, LayoutResult } from "./graph-layout.ts"
import { boundsOf, fitBounds, keepInView, keepNodeInView, radiusOf, type Bounds } from "./graph-shape.ts"
import { LIFE_STATES, LIFE_SWATCH, type LifeState } from "./layers/memory-life.ts"
import { localeOf, type Language } from "./i18n.ts"

/**
 * 脑图的画布：一张 Canvas 画全部节点、连线和名字，不碰 React。
 *
 * 为什么不用 SVG：几百上千个节点、几千条线时，SVG 的每个元素都是一个 DOM 节点，拖动一下全部重排重绘；
 * Canvas 一帧把全部连线拼成一条路径画一笔、节点按样式分几批画，一千个节点、三千条线一帧两三毫秒。
 *
 * 只在需要时画：数据、镜头、指着的、选中的变了才请求下一帧；扫描、补间、镜头动画进行中才连续画，
 * 停下以后一帧都不画。高分屏按设备像素画：线是一个设备像素宽，字落在整像素上，不糊。
 *
 * 名字只写重要的：选中的（橙色标签）、指着的和它的邻居、搜到的、被引得最多的前几个；放大后多写一些。
 * 名字不压别的名字、不出画布：右边放不下试左边，再试下面、上面，都不行就不写。
 */

export type SceneNode = {
  readonly id: string
  readonly kind: "file" | "memory"
  readonly label: string
  /** 名字下面的一行小字：记忆写类型和出处，资料写被几条记忆引用。 */
  readonly sub: string
  /** What the node is ("Memory", "Source"): the first part of the hover and keyboard-focus label. */
  readonly type?: string
  readonly degree: number
  readonly status?: string
  /** A memory's state (`lifeStateOf`): its node takes that state's swatch. */
  readonly life?: LifeState
  readonly state?: string
  /** 进来的时间（ISO）：扫描按这个先后。 */
  readonly at: string
}
export type SceneEdge = { readonly from: string; readonly to: string; readonly kind: "provenance" | "supersedes" }
export type SceneModel = { readonly nodes: readonly SceneNode[]; readonly edges: readonly SceneEdge[] }

/** 扫描进行到哪了：已经亮起来的记忆、资料、连线、已索引的资料，正在扫的那一个（`scanned` 是它在处理顺序里排第几）。 */
export type ScanProgress = {
  readonly memories: number
  readonly sources: number
  readonly links: number
  readonly indexed: number
  readonly scanned: number
  readonly total: number
  readonly cursor: string | undefined
  readonly scanning: boolean
  /** 相对“看全图”的缩放倍数，百分数。 */
  readonly zoom: number
}

/**
 * The counts beside the graph, as label and value, each named by its scope: the memories drawn, the source
 * files they cite, the links between them. Taken from the graph itself, never from the scan's progress, so they never
 * tick up from 0 while the filter chips above already have their numbers.
 */
export function graphCounts(graph: { readonly nodes: readonly { readonly kind: string }[]; readonly edges: readonly unknown[] }, language: Language): readonly (readonly ["graph.count.memories" | "graph.count.sources" | "graph.count.links", string])[] {
  const n = (value: number): string => value.toLocaleString(localeOf(language))
  const memories = graph.nodes.reduce((sum, node) => (node.kind === "memory" ? sum + 1 : sum), 0)
  return [
    ["graph.count.memories", n(memories)],
    ["graph.count.sources", n(graph.nodes.length - memories)],
    ["graph.count.links", n(graph.edges.length)],
  ]
}

type Theme = { readonly ink: string; readonly muted: string; readonly accent: string; readonly surface: string; readonly danger: string; readonly font: string }
type View = { k: number; x: number; y: number }
type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly at?: number }


type Rgb = readonly [number, number, number]
const HOVER_BLUE: Rgb = [4, 106, 249]

/** How a node is drawn: one style for each kind of file, and one for each memory state (`LIFE_SWATCH`). */
export type NodeStyle = "failed" | "pending" | "hub" | "file" | LifeState

/**
 * The one table of node styles, colour and glyph, in the order of `Item.style`. The canvas draws a node's tile in its
 * colour and, zoomed in, its glyph; the legend draws its swatch from the same table. Memories of
 * one state share one glyph, the same as the Lifecycle tab's.
 */
export const NODE_STYLES: readonly { readonly name: NodeStyle; readonly rgb: Rgb; readonly glyph: string }[] = [
  { name: "failed", rgb: [205, 44, 61], glyph: "!" },
  { name: "pending", rgb: [181, 112, 14], glyph: ":" },
  { name: "hub", rgb: [101, 60, 207], glyph: "#" },
  { name: "file", rgb: HOVER_BLUE, glyph: "F" },
  ...LIFE_STATES.map((state) => ({ name: state, rgb: LIFE_SWATCH[state].rgb, glyph: LIFE_SWATCH[state].glyph })),
]

/** A memory's state from its raw status, for a node that does not carry `life`. */
function lifeOfStatus(status: string | undefined): LifeState {
  return status === "candidate" ? "candidate" : status === "superseded" ? "superseded" : status === "rejected" ? "rejected" : "in_effect"
}

/** The style a node is drawn in. */
export function nodeStyle(node: Pick<SceneNode, "kind" | "state" | "status" | "life">, hub: boolean): NodeStyle {
  if (node.kind === "file") return node.state === "failed" ? "failed" : node.state === "readable" || node.state === "searchable" ? "pending" : hub ? "hub" : "file"
  return node.life ?? lifeOfStatus(node.status)
}

function styleIndex(node: SceneNode, hub: boolean): number {
  return NODE_STYLES.findIndex((style) => style.name === nodeStyle(node, hub))
}

/**
 * How many memories a file must be cited by to be drawn as a hub: at least 12, and only the ten most cited (the top
 * 8% when there are fewer). The legend lists a hub by the same rule.
 */
export function hubFloorOf(fileDegrees: readonly number[]): number {
  const files = [...fileDegrees].sort((a, b) => b - a)
  return Math.max(12, files[Math.min(9, Math.floor(files.length * 0.08))] ?? Infinity)
}

/**
 * A style's tile colour as the canvas paints it, at `weight` between the paper (0) and the full hue (1): the legend's
 * swatch uses it, so the mark beside a name is the mark on the canvas.
 */
export function tileColor(style: NodeStyle, weight = 0.7): string {
  const hue = NODE_STYLES.find((item) => item.name === style)?.rgb ?? HOVER_BLUE
  const mix = (paper: number, channel: number): number => Math.round(paper + (channel - paper) * weight)
  return `rgb(${String(mix(249, hue[0]))}, ${String(mix(249, hue[1]))}, ${String(mix(247, hue[2]))})`
}

/** 一个节点在画布里的全部状态。`x`、`y` 是排版坐标（以簇中心为原点），补间时从 `from` 走到 `to`。 */
type Item = {
  readonly node: SceneNode
  readonly r: number
  readonly hub: boolean
  readonly order: number
  readonly style: number
  x: number
  y: number
  fromX: number
  fromY: number
  toX: number
  toY: number
  /** 扫描到它的时刻（`performance.now()` 的毫秒）。 */
  shownAt: number
  neighbours: number[]
}

const FADE_MS = 340
/** 刚扫到的节点外面那道橙圈多久淡完。 */
const RING_MS = 720
const HOVER_MS = 680
/** 刚扫到的记忆连向出处的线亮多久：比圈短，同一时刻只亮最近的几条，不连成一张橙色的网。 */
const LINK_FLASH_MS = 360
/** 平时连线的不透明度：一层灰雾，不是一张黑网。 */
const EDGE_ALPHA = 0.05
const TWEEN_MS = 400
const CAMERA_MS = 240
/** 镜头的缩放范围，相对“看全图”那一档。 */
const ZOOM_MIN = 0.6
const ZOOM_MAX = 10

// 生产构建会把 #ffffff 压成 #fff：三位、四位、八位十六进制都要认，否则底色读成黑色。
// 认不出的值返回 fallback，不再默认成黑色。
export function parseColor(value: string, fallback: Rgb = [0, 0, 0]): Rgb {
  const text = value.trim()
  const hex = /^#([0-9a-f]{3,8})$/iu.exec(text)
  if (hex !== null) {
    const digits = hex[1]!
    const short = digits.length === 3 || digits.length === 4
    if (!short && digits.length !== 6 && digits.length !== 8) return fallback
    const channel = (at: 0 | 1 | 2): number =>
      short ? Number.parseInt(digits[at]! + digits[at]!, 16) : Number.parseInt(digits.slice(at * 2, at * 2 + 2), 16)
    return [channel(0), channel(1), channel(2)]
  }
  const parts = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/iu.exec(text)
  return parts === null ? fallback : [Number(parts[1]), Number(parts[2]), Number(parts[3])]
}

function rgba(color: Rgb, alpha: number): string {
  return `rgba(${String(color[0])},${String(color[1])},${String(color[2])},${String(Math.round(alpha * 1000) / 1000)})`
}

function easeOut(t: number): number {
  return 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3)
}

/** 一个字占几格：汉字等全角字两格，其余一格。截断按宽度，不按字数。 */
function clip(text: string, max: number): string {
  let [out, used] = ["", 0]
  for (const char of text) {
    used += char.charCodeAt(0) > 0x2e7f ? 2 : 1
    if (used > max) return `${out}…`
    out += char
  }
  return out
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/** 扫描的先后：时间早的先；同一刻先资料后记忆（先有资料，才提炼出记忆）；再按 id，保证确定。 */
function scanOrder(a: SceneNode, b: SceneNode): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1
  if (a.kind !== b.kind) return a.kind === "file" ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export function scanSequence(nodes: readonly SceneNode[]): readonly SceneNode[] {
  return [...nodes].sort(scanOrder)
}

export class GraphScene {
  private readonly canvas: HTMLCanvasElement
  private readonly context: CanvasRenderingContext2D | null
  private readonly onProgress: (progress: ScanProgress) => void
  private theme: Theme = { ink: "#141414", muted: "#55555b", accent: "#0558d6", surface: "#f9f9f6", danger: "#a93226", font: "monospace" }
  private colors = { ink: parseColor("#141414"), muted: parseColor("#55555b"), accent: parseColor("#0558d6"), surface: parseColor("#f9f9f6"), danger: parseColor("#a93226") }
  private mode: GraphMode = "ascii"
  private width = 0
  private height = 0
  private dpr = 1
  private items: Item[] = []
  private byId = new Map<string, number>()
  private edges: { readonly a: number; readonly b: number; readonly dashed: boolean }[] = []
  private view: View = { k: 1, x: 0, y: 0 }
  private home: View = { k: 1, x: 0, y: 0 }
  /** 用户自己动过镜头：数据变了不再把镜头拉回全图。 */
  private moved = false
  /** The user zoomed or panned by hand: a resized canvas no longer re-fits the graph, until Reset. */
  private userMoved = false
  private camera: { readonly from: View; readonly to: View; readonly start: number } | undefined
  private tweenStart = -Infinity
  private scanEnd = -Infinity
  private hovered: number | undefined
  private hoverStarted = -Infinity
  private selected: number | undefined
  private matches: ReadonlySet<number> | undefined
  private frame = 0
  private reducedMotion = false
  private widths = new Map<string, number>()
  private screenX = new Float32Array(0)
  private screenY = new Float32Array(0)
  private lastProgress = ""
  /**
   * 排版那一刻“看全图”的比例。节点画多大、写几个名字都按它算，不按当下的全图比例：
   * 详情栏打开、画布变窄时全图比例变小，节点和名字不该因此变多变大。
   */
  private baseK = 1
  /** 还没扫到的节点：一个很淡的影子，扫描一开始整团的轮廓就在那里。 */
  private relationLabels = { provenance: "Memory to source", supersedes: "Replaces older memory" }
  private alpha = new Float32Array(0)
  private tagCursor: { readonly at: number; readonly since: number } | undefined
  /** 最近几帧画了多久（毫秒），量性能用。 */
  readonly timings: number[] = []

  constructor(canvas: HTMLCanvasElement, onProgress: (progress: ScanProgress) => void) {
    this.canvas = canvas
    this.context = canvas.getContext("2d")
    this.onProgress = onProgress
    this.setTheme(this.theme)
  }

  setTheme(theme: Theme): void {
    this.theme = theme
    this.colors = { ink: parseColor(theme.ink, [31, 37, 26]), muted: parseColor(theme.muted, [100, 109, 97]), accent: parseColor(theme.accent, [229, 103, 62]), surface: parseColor(theme.surface, [255, 255, 255]), danger: parseColor(theme.danger, [169, 50, 38]) }
    if (this.mode === "galaxy") {
      this.colors = { ...this.colors, ink: [222, 232, 255], muted: [173, 185, 213], surface: [24, 23, 34], accent: [218, 226, 255] }
    }
    if (this.mode === "ribbon") {
      this.colors = { ...this.colors, ink: [240, 240, 236], muted: [178, 178, 175], surface: [14, 14, 16], accent: [237, 237, 230] }
    }
    this.widths.clear()
    this.invalidate()
  }

  setMode(mode: GraphMode): void {
    this.mode = mode
    this.moved = false
    this.userMoved = false
    this.setTheme(this.theme)
  }

  setRelationLabels(provenance: string, supersedes: string): void {
    this.relationLabels = { provenance, supersedes }
    this.invalidate()
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced
    if (reduced) {
      this.scanEnd = -Infinity
      for (const item of this.items) item.shownAt = -Infinity
      this.invalidate()
    }
  }

  setSize(width: number, height: number, dpr: number): void {
    // A canvas that has not been measured yet (hidden, not laid out) is no size at all: keep the old one.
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
    this.home = this.fitView(this.items.map((_, at) => at))
    // The canvas changed (a panel opened or closed, the window was resized). Until the user zooms or pans by hand the
    // graph is re-fitted to it, and that fit is the new 100%. After that: same scale, same centre, nodes keep their
    // size, and the selected node stays in view. No data yet: take the fit.
    if (oldW === 0 || this.items.length === 0) {
      // The first real size, or nothing to show yet: take the fit, and the fit is 100%.
      this.camera = undefined
      this.view = { ...this.home }
      if (!this.userMoved) this.baseK = this.home.k
    } else if (!this.userMoved) {
      this.baseK = this.home.k
      this.moved = this.matches !== undefined && this.matches.size > 0
      this.moveCamera(this.autoView(), false)
    } else {
      this.camera = undefined
      const [cx, cy] = [(oldW / 2 - this.view.x) / this.view.k, (oldH / 2 - this.view.y) / this.view.k]
      this.view = this.inView({ k: this.view.k, x: width / 2 - cx * this.view.k, y: height / 2 - cy * this.view.k })
      // 选中的和它的邻居一起挪到剩下的画面中间（详情栏打开时画布变窄，常常把它们挤到边上）。
      if (this.selected !== undefined) {
        const group = [this.selected, ...this.items[this.selected]!.neighbours]
        this.moveCamera(this.centreOn(group, this.view.k), true)
      }
    }
    this.invalidate()
  }

  /**
   * 换一份数据。已经在图上的节点从原位置补间到新位置；新来的节点按进来的先后依次“扫”出来。
   * `scan` 为假（或用户要求少动画）时直接画出最终状态。
   */
  setGraph(model: SceneModel, layout: LayoutResult, scan: boolean): void {
    const now = performance.now()
    const previous = new Map(this.items.map((item) => [item.node.id, item]))
    const previousId = (index: number | undefined): string | undefined =>
      index === undefined ? undefined : this.items[index]?.node.id
    const hovered = previousId(this.hovered)
    const selected = previousId(this.selected)
    const matches = this.matches === undefined ? undefined : [...this.matches].flatMap((index) => {
      const id = previousId(index)
      return id === undefined ? [] : [id]
    })
    // 枢纽：被引得最多的那几份资料（至少被 12 条记忆引用，最多 10 个），深色、画外圈和四角的准星。
    const hubFloor = hubFloorOf(model.nodes.filter((node) => node.kind === "file").map((node) => node.degree))
    const sequence = scanSequence(model.nodes)
    const fresh = sequence.filter((node) => !previous.has(node.id))
    const animate = scan && !this.reducedMotion && fresh.length > 0
    // 扫描最多 4.8 秒，先快后慢（ease-out）：第 i 个节点在 D·(1−√(1−i/n)) 时亮起。
    const duration = Math.min(4800, 1050 + fresh.length * 11)
    const freshAt = new Map(fresh.map((node, at) => [node.id, at]))
    const start = this.scanEnd > now ? this.scanEnd : now + 80
    this.items = sequence.map((node, order): Item => {
      // A position the layout did not give, or gave as NaN (a simulation that blew up), goes to the centre.
      const given = layout.get(node.id)
      const point = given !== undefined && Number.isFinite(given.x) && Number.isFinite(given.y) ? given : { x: 0, y: 0 }
      const old = previous.get(node.id)
      const at = freshAt.get(node.id)
      return {
        node, order, r: radiusOf(node), hub: node.kind === "file" && node.degree >= hubFloor,
        style: styleIndex(node, node.kind === "file" && node.degree >= hubFloor),
        x: old?.x ?? point.x, y: old?.y ?? point.y, fromX: old?.x ?? point.x, fromY: old?.y ?? point.y, toX: point.x, toY: point.y,
        shownAt: old !== undefined ? old.shownAt : animate && at !== undefined ? start + duration * (1 - Math.sqrt(1 - at / fresh.length)) : -Infinity,
        neighbours: [],
      }
    })
    this.byId = new Map(this.items.map((item, at) => [item.node.id, at]))
    this.tagCursor = undefined
    this.edges = []
    for (const edge of model.edges) {
      const [a, b] = [this.byId.get(edge.from), this.byId.get(edge.to)]
      if (a === undefined || b === undefined) continue
      this.edges.push({ a, b, dashed: edge.kind === "supersedes" })
      this.items[a]!.neighbours.push(b)
      this.items[b]!.neighbours.push(a)
    }
    this.screenX = new Float32Array(this.items.length)
    this.screenY = new Float32Array(this.items.length)
    this.alpha = new Float32Array(this.items.length)
    this.tweenStart = previous.size > 0 && !this.reducedMotion ? now : -Infinity
    if (animate) this.scanEnd = start + duration + RING_MS
    if (this.tweenStart < 0) for (const item of this.items) { item.x = item.toX; item.y = item.toY }
    const targetHome = this.fitView(this.items.map((_, at) => at))
    this.home = targetHome
    this.baseK = targetHome.k
    if (!this.moved) this.moveCamera(targetHome, previous.size > 0)
    this.hovered = hovered === undefined ? undefined : this.byId.get(hovered)
    this.selected = selected === undefined ? undefined : this.byId.get(selected)
    this.matches = matches === undefined ? undefined : new Set(matches.flatMap((id) => {
      const index = this.byId.get(id)
      return index === undefined ? [] : [index]
    }))
    this.invalidate()
  }

  setSelected(id: string | undefined): void {
    const next = id === undefined ? undefined : this.byId.get(id)
    if (next === this.selected) return
    this.selected = next
    this.invalidate()
  }

  setHovered(id: string | undefined): void {
    const next = id === undefined ? undefined : this.byId.get(id)
    if (next === this.hovered) return
    this.hovered = next
    this.hoverStarted = next === undefined ? -Infinity : performance.now()
    this.invalidate()
  }

  setMatches(ids: ReadonlySet<string> | undefined): void {
    if (ids === undefined) {
      if (this.matches !== undefined) {
        this.matches = undefined
        this.resetView()
      }
      return
    }
    const set = new Set<number>()
    for (const id of ids) { const at = this.byId.get(id); if (at !== undefined) set.add(at) }
    this.matches = set
    // 搜到东西时把镜头移过去：命中的和它们的邻居放在画布中间，最多放大到全图的 2.5 倍。
    if (set.size > 0) {
      this.moveCamera(this.autoView(), true)
      this.moved = true
    }
    this.invalidate()
  }

  /** 把一个节点挪进画面（已经在画面中间一带就不动）。键盘在清单里上下走时用。 */
  reveal(id: string, animate = true): void {
    const at = this.byId.get(id)
    if (at === undefined) return
    const item = this.items[at]!
    const [sx, sy] = [item.toX * this.view.k + this.view.x, item.toY * this.view.k + this.view.y]
    const [mx, my] = [this.width * 0.18, this.height * 0.18]
    if (sx > mx && sx < this.width - mx && sy > my && sy < this.height - my) return
    this.moveCamera({ k: this.view.k, x: this.width / 2 - item.toX * this.view.k, y: this.height / 2 - item.toY * this.view.k }, animate)
    this.moved = true
  }

  /**
   * Centre a node and its direct links on the canvas, zoomed in to at least twice the fit ("Locate node").
   * Unlike `reveal`, it always moves: the user asked for it.
   */
  locate(id: string): void {
    const at = this.byId.get(id)
    if (at === undefined) return
    const group = [at, ...this.items[at]!.neighbours]
    const k = Math.max(this.view.k, Math.min(this.home.k * 2, this.fitView(group).k))
    this.moveCamera(this.inView(this.centreOn(group, k)), true)
    this.moved = true
    this.userMoved = true
  }

  /** How far the user has zoomed from the fit (1 is the fit); kept when a page is left, see `restoreZoom`. */
  get zoomRatio(): number {
    return this.home.k > 0 ? this.view.k / this.home.k : 1
  }

  /**
   * Back to a zoom the user left the page at: `ratio` times the fit, centred on `id` (the pinned node) when given,
   * else on the middle of the graph. Without motion: the view is restored, not shown again.
   */
  restoreZoom(ratio: number, id: string | undefined): void {
    if (!(ratio > 0) || !Number.isFinite(ratio) || this.items.length === 0) return
    const at = id === undefined ? undefined : this.byId.get(id)
    const k = this.home.k * ratio
    const view = at === undefined
      ? { k, x: this.width / 2 - ((this.width / 2 - this.home.x) / this.home.k) * k, y: this.height / 2 - ((this.height / 2 - this.home.y) / this.home.k) * k }
      : this.centreOn([at], k)
    this.moveCamera(this.inView(view), false)
    this.moved = Math.abs(ratio - 1) > 0.01 || at !== undefined
    this.userMoved = this.moved
  }

  /** 这个节点还没扫到。 */
  isPending(id: string): boolean {
    const at = this.byId.get(id)
    return at !== undefined && this.items[at]!.shownAt > performance.now()
  }

  private glyphSize(scale: number): number {
    return Math.round(Math.max(6, Math.min(16, 9 * scale)))
  }

  /** Hit the nearest visible ASCII cell, with a pointer margin: a few pixels for a mouse, more for a fingertip. */
  hitTest(px: number, py: number, margin = 3): string | undefined {
    const now = performance.now()
    let [best, bestD] = [-1, Infinity]
    const reach = this.glyphSize(this.radiusScale()) / 2 + margin
    for (let at = 0; at < this.items.length; at += 1) {
      const item = this.items[at]!
      if (item.shownAt > now) continue
      const dx = Math.round(item.x * this.view.k + this.view.x) - px
      const dy = Math.round(item.y * this.view.k + this.view.y) - py
      const d = dx * dx + dy * dy
      if (Math.abs(dx) <= reach && Math.abs(dy) <= reach && d < bestD) [best, bestD] = [at, d]
    }
    return best < 0 ? undefined : this.items[best]!.node.id
  }

  panBy(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    this.camera = undefined
    this.view = this.inView({ ...this.view, x: this.view.x + dx, y: this.view.y + dy })
    this.moved = true
    this.userMoved = true
    this.invalidate()
  }

  zoomAt(factor: number, px: number, py: number, animate = false): void {
    if (!(factor > 0) || !Number.isFinite(factor) || !Number.isFinite(px) || !Number.isFinite(py)) return
    // Zoom from where the camera is headed, so a click during an animation does not start from a half-way view.
    const from = this.camera?.to ?? this.view
    const k = Math.min(this.home.k * ZOOM_MAX, Math.max(this.home.k * ZOOM_MIN, from.k * factor))
    const ratio = k / from.k
    const next = this.inView({ k, x: px - (px - from.x) * ratio, y: py - (py - from.y) * ratio })
    this.moved = true
    this.userMoved = true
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

  /** The user has zoomed or panned by hand since the last fit. */
  get heldByUser(): boolean {
    return this.userMoved
  }

  /** Back to the whole graph fitted to the canvas as it is now; that fit is 100% again. */
  resetView(): void {
    this.moved = false
    this.userMoved = false
    this.baseK = this.home.k
    this.moveCamera(this.home, true)
  }

  /** Where the camera rests when the user has not moved it: on the search matches and their neighbours, else the whole graph. */
  private autoView(): View {
    if (this.matches === undefined || this.matches.size === 0) return this.home
    const around = new Set<number>()
    for (const at of this.matches) { around.add(at); for (const near of this.items[at]!.neighbours) around.add(near) }
    const fit = this.fitView([...around])
    return this.centreOn([...around], Math.min(fit.k, this.home.k * 2.5))
  }

  destroy(): void {
    if (this.frame !== 0) cancelAnimationFrame(this.frame)
    this.frame = 0
  }

  /** 看全部给定节点的镜头：留出边距，名字写在节点旁边要有地方。 */
  private fitView(indices: readonly number[]): View {
    // 最多放大到 2.2 倍（`FIT_MAX`）：节点少时不把一小团撑满整张画布。节点的半径跟着这一档一起放大（见 `radiusScale`），所以撑开的是整团，不是空隙。
    // Points that are not finite are skipped; with none left the fit is the identity, centred (`fitBounds`).
    return fitBounds(this.boundsOf(indices), this.width, this.height)
  }

  private boundsOf(indices: readonly number[]): Bounds | undefined {
    return boundsOf(indices.map((at) => { const item = this.items[at]!; return { x: item.toX, y: item.toY, r: item.r } }))
  }

  /** A hand-made view kept over the graph (`keepInView`): never an empty canvas, never a NaN camera. */
  private inView(view: View): View {
    const kept = keepInView(view, this.boundsOf(this.items.map((_, at) => at)), this.width, this.height, this.home)
    return keepNodeInView(kept, this.items.map((item) => ({ x: item.toX, y: item.toY })), this.width, this.height)
  }

  private centreOn(indices: readonly number[], k: number): View {
    let [sx, sy] = [0, 0]
    for (const at of indices) { sx += this.items[at]!.toX; sy += this.items[at]!.toY }
    return { k, x: this.width / 2 - (sx / indices.length) * k, y: this.height / 2 - (sy / indices.length) * k }
  }

  private moveCamera(to: View, animate: boolean): void {
    if (!animate || this.reducedMotion) {
      this.camera = undefined
      this.view = { ...to }
    } else this.camera = { from: { ...this.view }, to, start: performance.now() }
    this.invalidate()
  }

  /**
   * 节点画多大：看全图时是排版半径的 1 到 1.5 倍（整团放大两倍时节点只大 1.4 倍：小点、细线、看得见空隙，
   * 不是一盘挤在一起的圆片）；再往里放大时按平方根变大，放大十倍节点大约三倍。
   */
  private radiusScale(): number {
    const base = Math.max(0.6, this.baseK)
    return Math.min(1.5, Math.max(1, Math.sqrt(base))) * Math.sqrt(Math.max(0.2, this.view.k / base))
  }

  invalidate(): void {
    if (this.frame !== 0 || this.context === null) return
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0
      this.draw(now)
    })
  }

  private draw(now: number): void {
    const context = this.context
    if (context === null || this.width === 0) return
    const started = performance.now()
    const ribbonMoves = this.mode === "ribbon" && !this.reducedMotion && this.items.length > 0
    const ribbonPhase = ribbonMoves ? (now % 4800) / 4800 * Math.PI * 2 : 0
    let busy = ribbonMoves

    if (this.camera !== undefined) {
      const t = easeOut((now - this.camera.start) / CAMERA_MS)
      const { from, to } = this.camera
      this.view = { k: from.k + (to.k - from.k) * t, x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }
      if (t >= 1) this.camera = undefined
      else busy = true
    }
    const tween = easeOut((now - this.tweenStart) / TWEEN_MS)
    if (tween < 1) busy = true
    if (now < this.scanEnd) busy = true

    const { ink, accent, surface } = this.colors
    const dpr = this.dpr
    const { k, x: vx, y: vy } = this.view
    const scale = this.radiusScale()
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.fillStyle = rgba(surface, 1)
    context.fillRect(0, 0, this.width, this.height)

    // 每个节点这一帧在哪、亮到几成（0 是还没扫到，画成一个很淡的影子）。
    const count = this.items.length
    const alpha = this.alpha
    for (let at = 0; at < count; at += 1) {
      const item = this.items[at]!
      if (tween < 1) {
        item.x = item.fromX + (item.toX - item.fromX) * tween
        item.y = item.fromY + (item.toY - item.fromY) * tween
      } else { item.x = item.toX; item.y = item.toY }
      this.screenX[at] = item.x * k + vx
      this.screenY[at] = item.y * k + vy
      alpha[at] = item.shownAt === -Infinity ? 1 : Math.min(1, Math.max(0, (now - item.shownAt) / FADE_MS))
    }
    const margin = 40
    const onScreen = (at: number): boolean => {
      const [sx, sy] = [this.screenX[at]!, this.screenY[at]!]
      return sx > -margin && sx < this.width + margin && sy > -margin && sy < this.height + margin
    }

    if (this.mode === "ribbon") {
      // The field is decorative. Its brighter, flowing ridge is seeded by actual nodes.
      const frame = Math.floor(ribbonPhase * 18)
      for (let grain = 0; grain < 4200; grain += 1) {
        const x = (grain * 137.731) % this.width
        const y = (grain * 71.319) % this.height
        const level = ((grain * 37 + frame * 19) % 31) / 31
        context.fillStyle = rgba(ink, 0.015 + level * 0.085)
        context.fillRect(Math.floor(x), Math.floor(y), 1, 1)
      }
    }

    // Overlapping halos expose local density without changing node positions.
    if (this.mode === "galaxy") {
      context.globalCompositeOperation = "lighter"
      const spread = Math.max(15, Math.min(34, 26 * scale))
      for (let at = 0; at < count; at += 1) {
        if (alpha[at]! <= 0 || !onScreen(at)) continue
        const item = this.items[at]!
        const x = this.screenX[at]!
        const y = this.screenY[at]!
        const hue: Rgb = item.hub ? [239, 174, 123] : item.node.kind === "file" ? [112, 152, 230] : [183, 88, 143]
        const radius = spread * (item.hub ? 1.45 : 1)
        const halo = context.createRadialGradient(x, y, 0, x, y, radius)
        halo.addColorStop(0, rgba(hue, alpha[at]! * (item.hub ? 0.15 : 0.075)))
        halo.addColorStop(0.45, rgba(hue, alpha[at]! * 0.027))
        halo.addColorStop(1, rgba(hue, 0))
        context.fillStyle = halo
        context.fillRect(x - radius, y - radius, radius * 2, radius * 2)
      }
      context.globalCompositeOperation = "source-over"
    }

    // 聚焦：指着的节点和它的邻居（其余淡到两成）；在搜索时是命中的和它们的来源；选中时是选中的和它的邻居（其余淡到三成多，
    // 不像指着时那么狠：选中是停留的状态，周围的结构还要看得见）。
    let lit: Set<number> | undefined
    let dimTo = 1
    let litEdge: ((a: number, b: number) => boolean) | undefined
    const focus = this.hovered
    const hoverAge = this.reducedMotion || focus === undefined ? HOVER_MS : Math.min(HOVER_MS, Math.max(0, now - this.hoverStarted))
    const hoverLinks = easeOut((hoverAge - 120) / (HOVER_MS - 120))
    if (hoverAge < HOVER_MS) busy = true
    const selected = this.selected
    if (focus !== undefined) {
      lit = new Set([focus, ...this.items[focus]!.neighbours])
      dimTo = 0.16
      litEdge = (a, b) => a === focus || b === focus
    } else if (this.matches !== undefined) {
      const matches = this.matches
      lit = new Set<number>()
      for (const at of matches) { lit.add(at); for (const near of this.items[at]!.neighbours) lit.add(near) }
      dimTo = 0.16
      litEdge = (a, b) => matches.has(a) || matches.has(b)
    } else if (selected !== undefined) {
      lit = new Set([selected, ...this.items[selected]!.neighbours])
      dimTo = 0.36
      litEdge = (a, b) => a === selected || b === selected
    }

    // 连线：一层很淡的灰雾。完全亮起来的拼成一条路径画一笔；正在淡入的单独画；聚焦的那几条最后画在上面。
    const hair = Math.max(0.6, 1 / dpr)
    context.lineWidth = hair
    context.strokeStyle = rgba(ink, lit === undefined ? EDGE_ALPHA : EDGE_ALPHA * 0.35)
    context.beginPath()
    const fading: number[] = []
    const strong: number[] = []
    for (let at = 0; at < this.edges.length; at += 1) {
      const edge = this.edges[at]!
      const visible = Math.min(alpha[edge.a]!, alpha[edge.b]!)
      if (visible <= 0) continue
      if ((litEdge?.(edge.a, edge.b) ?? false) || edge.dashed) { strong.push(at); continue }
      if (visible < 1) { fading.push(at); continue }
      context.moveTo(this.screenX[edge.a]!, this.screenY[edge.a]!)
      context.lineTo(this.screenX[edge.b]!, this.screenY[edge.b]!)
    }
    context.stroke()
    for (const at of fading) {
      const edge = this.edges[at]!
      context.strokeStyle = rgba(ink, EDGE_ALPHA * Math.min(alpha[edge.a]!, alpha[edge.b]!))
      context.beginPath()
      context.moveTo(this.screenX[edge.a]!, this.screenY[edge.a]!)
      context.lineTo(this.screenX[edge.b]!, this.screenY[edge.b]!)
      context.stroke()
    }
    for (const at of strong) {
      const edge = this.edges[at]!
      const on = litEdge?.(edge.a, edge.b) ?? false
      const ofSelection = on && focus === undefined && this.matches === undefined
      context.globalAlpha = Math.min(alpha[edge.a]!, alpha[edge.b]!)
      context.setLineDash(edge.dashed ? [2, 2] : [])
      context.lineWidth = ofSelection ? 1.25 : on ? 0.9 : hair
      context.strokeStyle = ofSelection ? rgba(accent, 0.85) : on ? focus === undefined ? rgba(ink, 0.34) : rgba(HOVER_BLUE, 0.64 * hoverLinks) : rgba(ink, lit === undefined ? 0.4 : 0.1)
      context.beginPath()
      context.moveTo(this.screenX[edge.a]!, this.screenY[edge.a]!)
      context.lineTo(this.screenX[edge.b]!, this.screenY[edge.b]!)
      context.stroke()
    }
    context.setLineDash([])
    context.globalAlpha = 1

    const scanningNow = now < this.scanEnd - RING_MS
    // Paint node glyphs or particle clouds at the same data coordinates.
    const paint = (indices: readonly number[], opacity: number, ghost = false) => {
      context.globalAlpha = opacity
      context.textAlign = "center"
      context.textBaseline = "middle"
      const size = this.glyphSize(scale)
      const closeUp = k / this.baseK >= 1.55
      context.font = `600 ${size}px ui-monospace, monospace`
      for (const at of indices) {
        const item = this.items[at]!
        const sx = Math.round(this.screenX[at]!)
        const sy = Math.round(this.screenY[at]!)
        if (this.mode !== "ascii") {
          const galaxy = this.mode === "galaxy"
          const dust: Rgb = galaxy ? (item.hub ? [255, 206, 145] : item.node.kind === "file" ? [130, 173, 255] : [208, 138, 236]) : ink
          const density = galaxy ? (item.hub ? 42 : 22) : (item.hub ? 72 : 48)
          const spread = size * (item.hub ? 2.8 : 1.9)
          for (let grain = 0; grain < density; grain += 1) {
            const angle = grain * 2.399963 + at * 1.618
            const distance = Math.sqrt(grain / density) * spread * (1 + 0.24 * Math.sin(grain * 3.95 + at))
            const travel = ribbonPhase + item.toX / 42
            const crest = Math.pow(0.5 + 0.5 * Math.cos(travel), 4)
            const shimmer = 0.55 + 0.45 * Math.sin(ribbonPhase * 3 + grain * 1.74 + at)
            const intensity = galaxy ? 1 : (0.38 + crest * 1.35) * (0.5 + shimmer * 0.8)
            context.fillStyle = rgba(dust, ghost ? 0.02 : Math.min(0.84, (0.06 + (1 - grain / density) * 0.32) * intensity))
            const drift = ribbonMoves ? Math.sin(travel + angle * 0.12) * (4 + distance * 0.55) : 0
            const lift = ribbonMoves ? Math.cos(travel + angle) * distance * 0.38 : 0
            const spray = galaxy ? 1 : grain % 5 === 0 ? 2.2 : 0.65
            context.fillRect(Math.round(sx + Math.cos(angle) * distance + drift), Math.round(sy + Math.sin(angle) * distance * spray + lift), 1, 1)
          }
          context.fillStyle = rgba(ink, ghost ? 0.1 : item.hub ? 1 : 0.7)
          context.fillRect(sx - 1, sy - 1, item.hub ? 4 : 2, item.hub ? 4 : 2)
          continue
        }
        const hue = NODE_STYLES[item.style]?.rgb ?? HOVER_BLUE
        const depth = Math.min(1, Math.log2(1 + item.node.degree) / 5)
        const weight = ghost ? 0.06 : 0.26 + depth * 0.74
        const tile: Rgb = [
          Math.round(249 + (hue[0] - 249) * weight),
          Math.round(249 + (hue[1] - 249) * weight),
          Math.round(247 + (hue[2] - 247) * weight),
        ]
        const detail = closeUp || at === this.hovered || at === this.selected
        const cellSize = detail ? Math.max(size, Math.min(18, Math.floor(k * 9) - 1)) : Math.max(2, Math.min(5, k * (item.hub ? 7 : 5)))
        context.fillStyle = rgba(tile, 1)
        context.fillRect(sx - cellSize / 2, sy - cellSize / 2, cellSize, cellSize)
        if (!detail || ghost) continue
        context.fillStyle = depth >= 0.8 ? "#fff" : "#16161a"
        context.fillText(NODE_STYLES[item.style]?.glyph ?? "", sx, sy)
      }
      context.textAlign = "start"
      context.textBaseline = "alphabetic"
      context.globalAlpha = 1
    }
    const ghosts: number[] = []
    const dim: number[] = []
    const full: number[] = []
    for (let at = 0; at < count; at += 1) {
      if (!onScreen(at)) continue
      if (alpha[at]! < 1) ghosts.push(at)
      if (alpha[at]! <= 0) continue
      if (alpha[at]! < 1) {
        paint([at], alpha[at]! * (lit !== undefined && !lit.has(at) ? dimTo : 1))
        continue
      }
      if (lit !== undefined && !lit.has(at)) dim.push(at)
      else full.push(at)
    }
    paint(ghosts, 1, true)
    paint(dim, dimTo)
    paint(full, 1)

    // 扫描：刚扫到的节点已经是自己的颜色，外面一道橙色的圈只变淡、不变色（橙色叠在灰上会混出褐色）。
    let cursor: number | undefined
    context.strokeStyle = rgba(accent, 1)
    context.lineWidth = 1
    for (let at = 0; at < count; at += 1) {
      const item = this.items[at]!
      const since = now - item.shownAt
      if (item.shownAt === -Infinity || since < 0) continue
      if (cursor === undefined || item.shownAt > this.items[cursor]!.shownAt) cursor = at
      if (since > RING_MS || !onScreen(at)) continue
      context.globalAlpha = 0.75 * (1 - since / RING_MS)
      context.beginPath()
      context.arc(this.screenX[at]!, this.screenY[at]!, item.r * scale + 2.5, 0, Math.PI * 2)
      context.stroke()
    }
    context.globalAlpha = 1
    // 刚扫到的记忆连向它的出处：那几条线短暂地亮成橙色，看得见它挂到了哪几个资料上。
    if (scanningNow) {
      context.strokeStyle = rgba(accent, 1)
      context.lineWidth = 0.9
      for (const edge of this.edges) {
        const [a, b] = [this.items[edge.a]!, this.items[edge.b]!]
        const newest = Math.max(a.shownAt, b.shownAt)
        const since = now - newest
        if (since < 0 || since > LINK_FLASH_MS || Math.min(alpha[edge.a]!, alpha[edge.b]!) <= 0) continue
        context.globalAlpha = 0.4 * (1 - since / LINK_FLASH_MS)
        context.beginPath()
        context.moveTo(this.screenX[edge.a]!, this.screenY[edge.a]!)
        context.lineTo(this.screenX[edge.b]!, this.screenY[edge.b]!)
        context.stroke()
      }
      context.globalAlpha = 1
    }
    const scanning = scanningNow
    // 正在扫的那个挂标签，每 220 毫秒才换一个节点：一秒扫一百多个，跟着每个跳就是一片闪烁。页头和清单跟的是同一个。
    if (!scanning) this.tagCursor = undefined
    else if (cursor !== undefined && (this.tagCursor === undefined || now - this.tagCursor.since > 220)) this.tagCursor = { at: cursor, since: now }
    const tagged = selected ?? this.tagCursor?.at

    // 选中的（扫描时是正在扫的那个）：实心的橙点、一圈橙色和四个刻度。指着的：一圈墨色。
    if (tagged !== undefined && alpha[tagged]! > 0) {
      const item = this.items[tagged]!
      const [sx, sy, r] = [this.screenX[tagged]!, this.screenY[tagged]!, item.r * scale]
      context.strokeStyle = rgba(accent, 1)
      context.lineWidth = 1.25
      context.beginPath()
      context.rect(sx - r - 4.5, sy - r - 4.5, 2 * r + 9, 2 * r + 9)
      context.stroke()
      context.lineWidth = 1
      context.beginPath()
      for (const [cx, cy] of [[0, 1], [0, -1]] as const) {
        context.moveTo(sx + cx * (r + 6.5), sy + cy * (r + 6.5))
        context.lineTo(sx + cx * (r + 9.5), sy + cy * (r + 9.5))
      }
      context.stroke()
    }
    if (this.hovered !== undefined && this.hovered !== tagged && alpha[this.hovered]! > 0) {
      const item = this.items[this.hovered]!
      const pulse = 1 - hoverAge / HOVER_MS
      context.strokeStyle = rgba(HOVER_BLUE, 0.8 + pulse * 0.2)
      context.lineWidth = 1 + pulse
      context.beginPath()
      const r = item.r * scale + 3 + pulse * 5
      context.rect(this.screenX[this.hovered]! - r, this.screenY[this.hovered]! - r, r * 2, r * 2)
      context.stroke()
    }

    this.drawLabels(context, alpha, lit, tagged)

    const elapsed = performance.now() - started
    this.timings.push(elapsed)
    if (this.timings.length > 240) this.timings.shift()
    this.report(now, scanning ? this.tagCursor?.at : undefined, scanning)
    if (busy) this.invalidate()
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

  /**
   * 一个实心的标签（橙底白字是选中的，墨底白字是指着的）：朝簇的外面开（节点在簇中心的右边就往右），
   * 和节点之间一道短的引线，外面一圈底色把压着的线隔开。返回它占的地方。
   */
  private drawTag(context: CanvasRenderingContext2D, at: number, text: string, sub: string | undefined, fill: string, foreground?: string): Box {
    const { surface } = this.colors
    const item = this.items[at]!
    const scale = this.radiusScale()
    const tagFont = `500 11px ${this.theme.font}`
    const subFont = `400 9.5px ${this.theme.font}`
    const [sx, sy, r] = [this.screenX[at]!, this.screenY[at]!, item.r * scale + 4.5]
    const nameW = this.textWidth(context, tagFont, text)
    const subW = sub === undefined ? 0 : this.textWidth(context, subFont, sub) + 10
    const w = Math.ceil(nameW + subW + 14)
    const h = 20
    const outward = sx >= this.view.x
    const gap = 7
    let x = outward ? sx + r + gap : sx - r - gap - w
    if (x + w > this.width - 4) x = sx - r - gap - w
    if (x < 4) x = sx + r + gap
    x = Math.max(4, Math.min(x, this.width - w - 4))
    const snap = (value: number): number => Math.round(value * this.dpr) / this.dpr
    const box: Box = { x: snap(x), y: snap(Math.min(this.height - h - 4, Math.max(4, sy - h / 2))), w, h }
    const leftward = box.x < sx
    context.strokeStyle = fill
    context.lineWidth = 1
    context.beginPath()
    context.moveTo(leftward ? sx - r : sx + r, sy)
    context.lineTo(leftward ? box.x + box.w : box.x, sy)
    context.stroke()
    context.fillStyle = rgba(surface, 1)
    context.fillRect(box.x - 1.5, box.y - 1.5, box.w + 3, box.h + 3)
    context.fillStyle = fill
    context.fillRect(box.x, box.y, box.w, box.h)
    context.textBaseline = "middle"
    context.font = tagFont
    context.fillStyle = foreground ?? rgba(surface, 1)
    context.fillText(text, snap(box.x + 7), snap(box.y + h / 2 + 0.5))
    if (sub !== undefined) {
      context.font = subFont
      context.fillStyle = foreground ?? rgba(surface, 0.68)
      context.fillText(sub, snap(box.x + 7 + nameW + 10), snap(box.y + h / 2 + 0.5))
    }
    context.textBaseline = "alphabetic"
    return { x: box.x - 2, y: box.y - 2, w: box.w + 4, h: box.h + 4 }
  }

  private drawLabels(context: CanvasRenderingContext2D, alpha: Float32Array, lit: Set<number> | undefined, tagged: number | undefined): void {
    const { ink, muted, accent, surface } = this.colors
    const scale = this.radiusScale()
    const nameFont = `500 11px ${this.theme.font}`
    const subFont = `400 9.5px ${this.theme.font}`
    const inside = (box: Box): boolean => box.x >= 4 && box.y >= 4 && box.x + box.w <= this.width - 4 && box.y + box.h <= this.height - 4
    const snap = (value: number): number => Math.round(value * this.dpr) / this.dpr
    /** 已经写下的名字和标签：谁都不能压它们。 */
    const labels: Box[] = []
    /** 枢纽的圆和准星：只有枢纽自己的名字和聚焦的邻居可以靠过去。 */
    const hubs: Box[] = []
    /** 别的资料的圆点：平时的名字不压它们（记忆的小点可以压，名字下面垫着底）。 */
    const sources: Box[] = []

    if (tagged !== undefined && alpha[tagged]! > 0) labels.push(this.drawTag(context, tagged, clip(this.items[tagged]!.node.label, 34), undefined, rgba(accent, 1)))
    const hovered = this.hovered !== undefined && alpha[this.hovered]! > 0 ? this.hovered : undefined
    if (hovered !== undefined && hovered !== tagged) {
      const node = this.items[hovered]!.node
      const sub = node.type === undefined ? clip(node.sub, 24) : clip(`${node.type} · ${node.sub}`, 34)
      labels.push(this.drawTag(context, hovered, clip(node.label, 40), sub, rgba(HOVER_BLUE, 1), "#fff"))
    }

    const zoom = this.view.k / this.baseK
    // 平时写的名字有上限：看全图时 8 到 14 个（按画布面积），放大以后按倍数多写。
    // 指着或选中时，不相关的名字在放大到 1.8 倍以前一个都不写，之后写一半。搜索（没指着东西）不算，见下。
    const full = Math.min(120, Math.round(Math.max(4, Math.min(9, (this.width * this.height) / 48000)) * Math.max(1, Math.pow(zoom, 1.5))))
    // A search with nothing pointed at: the matches are what the user asked for, so their names come first (up to 10)
    // and their sources follow at the usual budget; the dimmed rest get none. Before this the search counted as a focus
    // with no centre, so below 1.8x zoom not one name was written (retest 2026-12-13: labels gone after a search).
    const searched = hovered === undefined ? this.matches : undefined
    const budget = lit === undefined || searched !== undefined ? full : zoom < 1.8 ? 0 : Math.round(full / 2)
    const centre = hovered ?? (this.matches === undefined ? this.selected : undefined)
    const visible: number[] = []
    for (let at = 0; at < this.items.length; at += 1) {
      if (at === tagged || at === hovered || alpha[at]! < 0.6) continue
      const [sx, sy] = [this.screenX[at]!, this.screenY[at]!]
      if (sx < 0 || sx > this.width || sy < 0 || sy > this.height) continue
      visible.push(at)
      const item = this.items[at]!
      if (item.node.kind !== "file") continue
      const r = item.r * scale + (item.hub ? 9 : 1.5)
      const disc = { x: sx - r, y: sy - r, w: r * 2, h: r * 2, at }
      if (item.hub) hubs.push(disc)
      else sources.push(disc)
    }
    // 先写聚焦的邻居（指着时最多 6 个，选中时最多 10 个：选中的记忆的出处要全写出来，和详情一一对上），
    // 再写枢纽（被引得最多的先），再两类轮流：被引得多的资料、最近进来的记忆。
    const byDegreeDesc = (a: number, b: number): number => this.items[b]!.node.degree - this.items[a]!.node.degree
    const near = searched !== undefined ? visible.filter((at) => searched.has(at)).sort(byDegreeDesc).slice(0, 10)
      : lit === undefined || centre === undefined ? [] : visible.filter((at) => lit.has(at)).sort(byDegreeDesc).slice(0, hovered !== undefined ? 6 : 10)
    const quiet = searched !== undefined ? visible.filter((at) => lit?.has(at) === true && !near.includes(at))
      : visible.filter((at) => lit === undefined || !lit.has(at) || centre === undefined)
    const hubFirst = quiet.filter((at) => this.items[at]!.hub).sort((a, b) => this.items[b]!.node.degree - this.items[a]!.node.degree)
    const byDegree = quiet.filter((at) => !this.items[at]!.hub).sort((a, b) => this.items[b]!.node.degree - this.items[a]!.node.degree || this.items[a]!.order - this.items[b]!.order)
    const recent = byDegree.filter((at) => this.items[at]!.node.kind === "memory").sort((a, b) => this.items[b]!.order - this.items[a]!.order)
    const mixed: number[] = []
    const seen = new Set<number>([...near, ...hubFirst])
    for (let at = 0; at < Math.max(byDegree.length, recent.length); at += 1) {
      for (const pick of [recent[at], byDegree[at * 2], byDegree[at * 2 + 1]]) {
        if (pick !== undefined && !seen.has(pick)) { seen.add(pick); mixed.push(pick) }
      }
    }
    // 名字随放大变长：看全图时截到 22 格，放大到两倍半以后基本写全。
    const maxName = Math.round(Math.min(40, 22 + Math.max(0, zoom - 1) * 12))
    const nearSet = new Set(near)
    let written = 0
    context.textBaseline = "alphabetic"
    for (const at of [...near, ...hubFirst, ...mixed]) {
      const urgent = nearSet.has(at)
      if (!urgent && written >= budget) break
      const item = this.items[at]!
      const relation = hovered === undefined || !urgent ? undefined : this.edges.find(
        (edge) => (edge.a === hovered && edge.b === at) || (edge.b === hovered && edge.a === at),
      )
      const name = clip(item.node.label, maxName)
      const sub = relation === undefined ? clip(item.node.sub, 30) : this.relationLabels[relation.dashed ? "supersedes" : "provenance"]
      const w = Math.ceil(Math.max(this.textWidth(context, nameFont, name), this.textWidth(context, subFont, sub))) + 6
      const h = 26
      const [sx, sy, r] = [this.screenX[at]!, this.screenY[at]!, item.r * scale + (item.hub ? 10 : 5)]
      // 朝外写：聚焦时离开中心节点的方向，平时离开簇中心的方向。
      const from = centre !== undefined && urgent ? this.screenX[centre]! : this.view.x
      const away = Math.sign(sx - from) || 1
      const right: Box = { x: sx + r, y: sy - 10, w, h }
      const left: Box = { x: sx - r - w, y: sy - 10, w, h }
      const tries: readonly Box[] = [
        away > 0 ? right : left,
        away > 0 ? left : right,
        { x: sx - w / 2, y: sy + r - 2, w, h },
        { x: sx - w / 2, y: sy - r - h + 2, w, h },
        { ...(away > 0 ? right : left), y: sy + 2 },
        { ...(away > 0 ? right : left), y: sy - h - 2 },
      ]
      const clear = (box: Box): boolean => inside(box)
        && !labels.some((other) => overlaps(box, other))
        && (urgent || !hubs.some((other) => other.at !== at && overlaps(box, other)))
        && (urgent || item.hub || !sources.some((other) => other.at !== at && overlaps(box, other)))
      const box = tries.find(clear)
      if (box === undefined) continue
      labels.push({ x: box.x - 3, y: box.y - 2, w: box.w + 6, h: box.h + 4 })
      if (!urgent) written += 1
      // 名字下面垫一块底色：压在线和小点上照样读得清，比描边干净。
      const faded = lit !== undefined && !lit.has(at)
      const opacity = Math.min(1, alpha[at]!) * (faded ? 0.5 : 1)
      context.globalAlpha = opacity * 0.86
      context.fillStyle = relation === undefined ? rgba(surface, 1) : relation.dashed ? "#6841be" : rgba(HOVER_BLUE, 1)
      context.fillRect(snap(box.x - 1), snap(box.y), Math.ceil(w + 2), h)
      context.globalAlpha = opacity
      const [tx, ty] = [snap(box.x + 2), snap(box.y + 11)]
      context.font = nameFont
      context.fillStyle = relation === undefined ? rgba(ink, 1) : "#fff"
      context.fillText(name, tx, ty)
      context.font = subFont
      context.fillStyle = relation === undefined ? rgba(muted, 1) : "#fff"
      context.fillText(sub, tx, ty + 12)
    }
    context.globalAlpha = 1
  }

  /** 把扫描进度和缩放倍数交出去（只在变了时）：页头的计数、清单和缩放按钮跟着走。 */
  private report(now: number, cursor: number | undefined, scanning: boolean): void {
    // 计数截到正在扫的那一个（页头写着它的序号）：记忆数加资料数就等于这个序号，不会比它多出一截。
    const until = cursor === undefined ? now : this.items[cursor]!.shownAt
    let [memories, sources, indexed, scanned] = [0, 0, 0, 0]
    for (const item of this.items) {
      if (item.shownAt > until) continue
      scanned += 1
      if (item.node.kind === "memory") memories += 1
      else {
        sources += 1
        if (item.node.state === "indexed") indexed += 1
      }
    }
    let links = 0
    for (const edge of this.edges) if (this.items[edge.a]!.shownAt <= until && this.items[edge.b]!.shownAt <= until) links += 1
    const cursorId = cursor === undefined ? undefined : this.items[cursor]!.node.id
    const cursorOrder = cursor === undefined ? scanned : this.items[cursor]!.order + 1
    const ratio = this.view.k / this.baseK
    const zoom = Number.isFinite(ratio) && ratio > 0 ? Math.round(ratio * 100) : 100
    const key = `${String(memories)}|${String(sources)}|${String(links)}|${String(indexed)}|${String(cursorOrder)}|${cursorId ?? ""}|${String(scanning)}|${String(this.items.length)}|${String(zoom)}`
    if (key === this.lastProgress) return
    this.lastProgress = key
    this.onProgress({ memories, sources, links, indexed, scanned: cursorOrder, total: this.items.length, cursor: cursorId, scanning, zoom })
  }
}
