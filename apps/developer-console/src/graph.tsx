import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { kindLabel } from "./board.tsx"
import { onColorSchemeChange } from "./color-scheme.ts"
import type { GraphMode, LayoutRequest, LayoutResult } from "./graph-layout.ts"
import {
  GraphScene, graphCounts, hubFloorOf, NODE_STYLES, nodeStyle, scanSequence, tileColor,
  type NodeStyle, type ScanProgress, type SceneModel, type SceneNode,
} from "./graph-scene.ts"
import { GestureTracker, hitMargin } from "./graph-gesture.ts"
import { fillHeight, quantizeAspect, wheelZoomFactor } from "./graph-shape.ts"
import { stepFocus } from "./graph-focus.ts"
import { useI18n, type MessageKey } from "./i18n.ts"
import { setPanel, useMemoryPanels } from "./memory-panels.ts"
import type { Graph, GraphNode } from "./space-data.ts"
import { PanelIcon, Skeleton } from "./ui.tsx"

/**
 * 记忆的脑图：每条记忆、每份资料是一个圆点，记忆连着它的每一个出处。力导向排成紧凑的一团，
 * 被很多条记忆引用的资料是枢纽，画得大，外加四角的准星。
 *
 * By default the graph has the whole width and runs to the bottom of the window; the list on its left and the Profile
 * on its right are closed and open from the two ends of the toolbar (`memory-panels.ts`). While the user has not
 * zoomed or panned, the graph is re-fitted whenever its canvas changes size; Reset goes back to that fit.
 *
 * 左边（展开时）是同一批节点按处理顺序排的清单，和图是同一个选中：在清单里上下走、点一行，图上那个节点挂上橙色标签；
 * 在图上点一个节点，清单滚到那一行。键盘只在清单里走，图本身是给眼睛看的（读屏读清单）。
 *
 * The first time a Space's graph is shown in a session (and when new memories or files come in) the nodes are "scanned"
 * in one by one; coming back to it later draws it at once. With reduced motion set, the final state is drawn at once.
 * Layout runs in a Worker (`graph-layout.ts`); drawing is on a Canvas (`graph-scene.ts`).
 *
 * The counts above the graph are what it draws (`graphCounts`), from the first frame; while it is laid out the frame
 * shows a skeleton, and "Loading graph…" only after a second.
 */

/** 排版的结果和请求号：主线程只认最新的那一次。 */
type Laid = { readonly key: string; readonly result: LayoutResult }

/**
 * 没有 Worker 的环境（测试、很旧的浏览器）在主线程里算。排版的库按需加载：主线程的包里不带它。
 * 以请求号为准，晚到的旧结果被丢掉（`laid.key` 和当前请求对不上）。
 */
function layOutHere(request: LayoutRequest & { readonly key: string }, done: (laid: Laid) => void): void {
  void import("./graph-layout.ts").then(({ computeLayout }) => { done({ key: request.key, result: computeLayout(request) }) })
}

/** 在 Worker 里排版；没有 Worker 时在主线程里算（见 `layOutHere`）。 */
function useLayout(request: (LayoutRequest & { readonly key: string }) | undefined): Laid | undefined {
  const [laid, setLaid] = useState<Laid | undefined>(undefined)
  const worker = useRef<Worker | undefined>(undefined)
  const seq = useRef(0)
  const keys = useRef(new Map<number, string>())
  useEffect(() => () => { worker.current?.terminate() }, [])
  useEffect(() => {
    if (request === undefined) return
    if (typeof Worker !== "function") {
      layOutHere(request, setLaid)
      return
    }
    if (worker.current === undefined) {
      try {
        worker.current = new Worker(new URL("./graph-layout.worker.ts", import.meta.url), { type: "module" })
      } catch {
        layOutHere(request, setLaid)
        return
      }
      worker.current.onmessage = (event: MessageEvent<{ readonly seq: number; readonly ids: readonly string[]; readonly xy: Float32Array }>) => {
        const { ids, xy } = event.data
        const key = keys.current.get(event.data.seq)
        keys.current.delete(event.data.seq)
        if (key === undefined || event.data.seq !== seq.current) return
        setLaid({ key, result: new Map(ids.map((id, at) => [id, { x: xy[at * 2]!, y: xy[at * 2 + 1]! }])) })
      }
    }
    // A worker that fails to load or throws (a stale module, a blocked script) would leave the graph "laying out"
    // forever: lay out here instead.
    worker.current.onerror = () => {
      worker.current?.terminate()
      worker.current = undefined
      layOutHere(request, setLaid)
    }
    seq.current += 1
    keys.current.set(seq.current, request.key)
    const { key: _key, ...body } = request
    worker.current.postMessage({ ...body, seq: seq.current })
  }, [request])
  return laid
}

function prefersReducedMotion(): boolean {
  try {
    return matchMedia("(prefers-reduced-motion: reduce)").matches
  } catch {
    return false
  }
}

/** 一行清单。只有它自己的选中、待扫状态变了才重画。 */
const Row = memo(function Row({ node, style, selected, pending, current, onPick, onHover }: {
  readonly node: SceneNode
  /** The node's style: its row carries the same swatch as the node on the canvas. */
  readonly style: NodeStyle
  readonly selected: boolean
  readonly pending: boolean
  /** 扫描正扫到它：和画布上挂标签的、页头写着的是同一个。 */
  readonly current: boolean
  readonly onPick: (id: string) => void
  readonly onHover: (id: string | undefined) => void
}) {
  return (
    <li
      id={`graph-row-${node.id}`} role="option" aria-selected={selected} data-id={node.id}
      className={[selected ? "is-selected" : "", pending ? "is-pending" : "", current ? "is-current" : ""].filter(Boolean).join(" ") || undefined}
      onClick={() => { onPick(node.id) }}
      onPointerEnter={() => { onHover(node.id) }}
      onPointerLeave={() => { onHover(undefined) }}
    >
      <NodeSwatch style={style} />
      <span className="graph-row-text">
        <span className="graph-row-name">{node.label}</span>
        <span className="graph-row-sub">{node.sub}</span>
      </span>
    </li>
  )
})

/** A node's swatch, as the canvas draws it: a square tile in the style's colour with the style's glyph. */
export function NodeSwatch({ style }: { readonly style: NodeStyle }) {
  const glyph = NODE_STYLES.find((item) => item.name === style)?.glyph ?? ""
  return <span className="node-swatch" data-style={style} style={{ background: tileColor(style) }} aria-hidden="true">{glyph}</span>
}

const EMPTY_PROGRESS: ScanProgress = { memories: 0, sources: 0, links: 0, indexed: 0, scanned: 0, total: 0, cursor: undefined, scanning: false, zoom: 100 }

/**
 * One layout: the grid, in which a memory sits beside the files it cites. The decorative ribbon and spiral
 * layouts said nothing the user could act on.
 */
const MODE: GraphMode = "ascii"

/** The graphs already scanned in this session (`scanKey`, one per page and Space): they are drawn at once when shown again. */
const scannedGraphs = new Set<string>()

/** True once `on` has held for `ms`: a loading note that is not worth showing for a short wait. */
function useAfter(on: boolean, ms: number): boolean {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!on) { setLate(false); return }
    const timer = setTimeout(() => { setLate(true) }, ms)
    return () => { clearTimeout(timer) }
  }, [on, ms])
  return late
}

/**
 * The zoom a graph was left at, by `viewKey` (one per page), kept while the console stays open: going into a record's
 * detail and coming back shows the graph as it was left (the pinned node is in the page's address).
 */
const savedZoom = new Map<string, number>()

/** The focus label read out for the node under keyboard focus: name, then type. */
function focusText(node: SceneNode | undefined): string {
  if (node === undefined) return ""
  return [node.label, node.type, node.sub].filter((part) => part !== undefined && part !== "").join(" · ")
}

export function GraphView({ graph, selected, matches, onSelect, onClear, viewKey, scanKey, compact = false, loading = false, empty }: {
  readonly graph: Graph
  readonly selected: string | undefined
  /** 搜索命中的记忆。给了就只亮它们和它们的来源，清单也只列它们。 */
  readonly matches?: ReadonlySet<string> | undefined
  readonly onSelect: (node: GraphNode) => void
  /** Esc on the canvas, or the clear control: unpin the selected node. */
  readonly onClear?: (() => void) | undefined
  /** Keeps the zoom when the page is left and opened again (see `savedZoom`). */
  readonly viewKey?: string | undefined
  /** On the Overview: a fixed height, no list and no Profile toggles. */
  readonly compact?: boolean
  /** The graph scans in once per session for this key (the page and the Space); later it is drawn at once. */
  readonly scanKey?: string | undefined
  /** The data behind the graph is still being read: the frame shows a skeleton. */
  readonly loading?: boolean
  /** What the empty frame says (a search or a filter with no result); by default "No memories in this state." */
  readonly empty?: ReactNode
}) {
  const { t, language } = useI18n()
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const scene = useRef<GraphScene | undefined>(undefined)
  const applied = useRef<Laid | undefined>(undefined)
  const viewKeyRef = useRef(viewKey)
  viewKeyRef.current = viewKey
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const [size, setSize] = useState<{ readonly w: number; readonly h: number } | undefined>(undefined)
  const [progress, setProgress] = useState<ScanProgress>(EMPTY_PROGRESS)
  const latest = useRef<ScanProgress>(EMPTY_PROGRESS)
  const flush = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const gesture = useRef(new GestureTracker())
  const [dragging, setDragging] = useState(false)
  const mode = MODE
  const body = useRef<HTMLDivElement>(null)
  const { panels, profileAvailable } = useMemoryPanels()
  const listOpen = panels.list

  // The graph runs to the bottom of the window: its height is the window's less where it starts and what sits right
  // under it in the same block (the legend), so the whole graph is in view without scrolling the page. A narrow
  // container (a phone) keeps its fixed height: the style sheet does not read the variable there.
  useLayoutEffect(() => {
    const node = body.current
    if (node === null || compact) return
    const apply = (): void => {
      const box = node.getBoundingClientRect()
      const frame = node.closest(".memory-graph")?.getBoundingClientRect()
      const below = (frame === undefined ? 0 : Math.max(0, frame.bottom - box.bottom)) + 16
      node.style.setProperty("--graph-fill", `${String(fillHeight(window.innerHeight, box.top + window.scrollY, below))}px`)
    }
    apply()
    window.addEventListener("resize", apply)
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(apply) : undefined
    observer?.observe(document.body)
    return () => {
      window.removeEventListener("resize", apply)
      observer?.disconnect()
    }
  }, [compact])

  const model = useMemo((): SceneModel => ({
    nodes: graph.nodes.map((node): SceneNode => ({
      id: node.id, kind: node.kind, label: node.label, degree: node.degree, at: node.at,
      type: t(node.kind === "file" ? "graph.legend.file" : "graph.legend.memory"),
      sub: node.kind === "file"
        ? t("graph.sub.file", { n: node.degree })
        : [node.memoryKind === undefined ? undefined : kindLabel(node.memoryKind, language), node.source].filter(Boolean).join(" · "),
      ...(node.status === undefined ? {} : { status: node.status }),
      ...(node.life === undefined ? {} : { life: node.life }),
      ...(node.state === undefined ? {} : { state: node.state }),
    })),
    edges: graph.edges,
  }), [graph, t, language])
  const byId = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph])
  const hubFloor = useMemo(() => hubFloorOf(graph.nodes.filter((node) => node.kind === "file").map((node) => node.degree)), [graph])
  const sequence = useMemo(() => scanSequence(model.nodes), [model])

  // 进度一帧一报，计数每 80 毫秒跟一次就够了（清单有上千行）；换了扫描的节点、扫完的那一下立刻跟。
  const onProgress = useCallback((next: ScanProgress) => {
    const moved = next.cursor !== latest.current.cursor
    latest.current = next
    // 正在扫的那一个换了就立刻跟（最多每 220 毫秒一次）：页头、清单和画布上的标签必须是同一个。
    if (!next.scanning || moved) {
      clearTimeout(flush.current)
      flush.current = undefined
      setProgress(next)
      return
    }
    flush.current ??= setTimeout(() => {
      flush.current = undefined
      setProgress(latest.current)
    }, 80)
  }, [])

  useLayoutEffect(() => {
    const node = canvas.current
    if (node === null) return
    const created = new GraphScene(node, onProgress)
    // 颜色取自样式表的变量。系统切换深浅色时变量跟着换，画布要再读一遍、重画（`setTheme` 会让画面失效）。
    const applyTheme = (): void => {
      const style = getComputedStyle(node)
      const read = (name: string, fallback: string): string => style.getPropertyValue(name).trim() || fallback
      created.setTheme({
        ink: read("--ink", "#141414"), muted: read("--muted", "#55555b"), accent: read("--accent", "#0558d6"),
        surface: read("--surface", "#f9f9f6"), danger: read("--danger", "#a93226"), font: style.fontFamily || "monospace",
      })
    }
    applyTheme()
    const stopWatchingScheme = onColorSchemeChange(applyTheme)
    created.setReducedMotion(prefersReducedMotion())
    scene.current = created
    // 开发时把画布挂到 window 上，量性能用（生产构建里这段被摇掉）。
    if (import.meta.env.DEV) Object.defineProperty(window, "__mirabaseGraph", { value: created, configurable: true })
    let query: MediaQueryList | undefined
    const onMotion = (event: MediaQueryListEvent) => { created.setReducedMotion(event.matches) }
    try {
      query = matchMedia("(prefers-reduced-motion: reduce)")
      query.addEventListener("change", onMotion)
    } catch {
      query = undefined
    }
    return () => {
      query?.removeEventListener("change", onMotion)
      stopWatchingScheme()
      if (viewKeyRef.current !== undefined && applied.current !== undefined) savedZoom.set(viewKeyRef.current, created.zoomRatio)
      created.destroy()
      scene.current = undefined
      clearTimeout(flush.current)
      flush.current = undefined
    }
  }, [onProgress])

  useEffect(() => {
    scene.current?.setRelationLabels(t("graph.rel.provenance"), t("graph.rel.supersedes"))
  }, [t, onProgress])

  // 画布跟着容器走；高分屏按设备像素画。
  const measure = useCallback(() => {
    const node = stage.current
    if (node === null) return
    const box = node.getBoundingClientRect()
    const [w, h] = [Math.max(200, Math.floor(box.width)), Math.max(200, Math.floor(box.height))]
    scene.current?.setSize(w, h, Math.min(3, window.devicePixelRatio || 1))
    setSize((current) => (current?.w === w && current.h === h ? current : { w, h }))
  }, [])
  useEffect(() => {
    const node = stage.current
    if (node === null) return
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => { observer.disconnect() }
  }, [measure])

  // Opening or closing a panel changes the shape of the canvas for good, so the graph is laid out again for the new
  // shape (the nodes glide to their new places) instead of being shrunk into it. Not once the user has zoomed or
  // panned: then the picture stays as it is and only the frame changes.
  const [shape, setShape] = useState(0)
  const laidAspect = useRef<number | undefined>(undefined)
  const panelsSeen = useRef(panels)
  useLayoutEffect(() => {
    if (panelsSeen.current === panels) return
    panelsSeen.current = panels
    measure()
    const box = stage.current?.getBoundingClientRect()
    if (box === undefined || box.height < 1 || scene.current?.heldByUser === true) return
    if (quantizeAspect(Math.max(200, Math.floor(box.width)) / Math.max(200, Math.floor(box.height))) !== laidAspect.current) setShape((current) => current + 1)
  }, [panels, measure])

  // 只在数据变了时重新排版，宽高比取那一刻画布的（到一位小数）。画布变宽变窄（右边的详情栏打开、窗口拖动）
  // 只重新取景，不重排：点一下节点整张图就挪个样，人就找不到刚才看的地方了。所以这里读的是 ref，不依赖 `size`。
  const requests = useRef(0)
  const latestSize = useRef(size)
  latestSize.current = size
  const ready = size !== undefined
  const request = useMemo(() => {
    const current = latestSize.current
    if (current === undefined || graph.nodes.length === 0) return undefined
    const aspect = quantizeAspect(current.w / current.h)
    laidAspect.current = aspect
    requests.current += 1
    return {
      key: String(requests.current),
      mode,
      nodes: graph.nodes.map(({ id, kind, degree }) => ({ id, kind, degree })),
      edges: graph.edges.map(({ from, to }) => ({ from, to })),
      aspect,
    }
  }, [graph, ready, mode, shape])
  const laid = useLayout(request)

  // 排版好了才交给画布：同一份排版只交一次。第一次和后来新进来的节点都“扫”出来。
  // Coming back to a page whose graph was left zoomed: the first layout is drawn at once, at that zoom, on the pinned node.
  useEffect(() => {
    // 筛选之后一条都没有：清空画布（不排版）。
    if (request === undefined && graph.nodes.length === 0) {
      scene.current?.setGraph(model, new Map(), false)
      return
    }
    if (laid === undefined || laid === applied.current || laid.key !== request?.key) return
    const first = applied.current === undefined
    applied.current = laid
    const zoom = first && viewKey !== undefined ? savedZoom.get(viewKey) : undefined
    // A graph already scanned in this session is drawn at once; nodes that arrive later still scan in.
    const seen = first && scanKey !== undefined && scannedGraphs.has(scanKey)
    if (scanKey !== undefined) scannedGraphs.add(scanKey)
    scene.current?.setGraph(model, laid.result, zoom === undefined && !seen)
    if (zoom !== undefined) {
      scene.current?.setSelected(selectedRef.current)
      scene.current?.restoreZoom(zoom, selectedRef.current)
    }
  }, [laid, model, request, graph, viewKey, scanKey])
  useEffect(() => { scene.current?.setSelected(selected) }, [selected, laid])
  useEffect(() => { scene.current?.setMatches(matches) }, [matches, laid])

  // 选中的那一行滚进清单的可见范围（只滚清单，不滚页面）。
  const scrollRow = useCallback((id: string | undefined, centre: boolean) => {
    const box = list.current
    if (box === null || id === undefined) return
    const row = box.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
    if (row === null) return
    const [top, bottom] = [row.offsetTop, row.offsetTop + row.offsetHeight]
    // 跟着扫描走时停在整行上（行高都一样），不让最上面露半行。
    if (centre) box.scrollTop = Math.max(0, Math.round((top - box.clientHeight / 3) / row.offsetHeight) * row.offsetHeight)
    else if (top < box.scrollTop) box.scrollTop = top
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight
  }, [])
  useEffect(() => { scrollRow(selected, false) }, [selected, scrollRow, listOpen])
  // 扫描时清单跟着走，正在扫的那一行停在上三分之一；用户在清单上时不抢。
  const listBusy = useRef(false)
  useEffect(() => { if (progress.scanning && !listBusy.current) scrollRow(progress.cursor, true) }, [progress.cursor, progress.scanning, scrollRow])

  const pick = useCallback((id: string) => {
    const node = byId.get(id)
    if (node === undefined) return
    onSelect(node)
    scene.current?.reveal(id)
  }, [byId, onSelect])
  const hover = useCallback((id: string | undefined) => { scene.current?.setHovered(id) }, [])
  // Keyboard focus on the canvas: the arrow keys walk the nodes in processing order and light each one like a hover,
  // Enter pins it, Esc lets go of the focus and the pinned node.
  const [focused, setFocused] = useState<string | undefined>(undefined)
  const focusNode = useCallback((id: string | undefined) => {
    setFocused(id)
    scene.current?.setHovered(id)
    if (id !== undefined) scene.current?.reveal(id)
  }, [])
  const clear = useCallback(() => {
    focusNode(undefined)
    onClear?.()
  }, [focusNode, onClear])

  const rows = useMemo(() => (matches === undefined ? sequence : sequence.filter((node) => matches.has(node.id) || node.id === selected)), [sequence, matches, selected])
  const hasRows = rows.length > 0

  // 清单滚到底时最上面也要是完整的一行：底部留白补到“可滚动的高度正好是整行”（行高都一样，44 像素；上下各有内边距）。
  useEffect(() => {
    const box = list.current
    if (box === null) return
    const fit = () => {
      const row = box.querySelector<HTMLElement>("li")
      if (row === null) return
      const style = getComputedStyle(box)
      const top = Number.parseFloat(style.paddingTop) || 0
      const height = row.offsetHeight
      const rest = (((box.clientHeight - top) % height) + height) % height
      box.style.paddingBottom = `${String(rest < 8 ? rest + height : rest)}px`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(box)
    return () => { observer.disconnect() }
  }, [hasRows, listOpen])

  // 还没扫到的行淡着。新进来的节点不一定排在最后（按进来的时间排），所以问画布，不按下标判。
  const pending = (id: string): boolean => progress.scanning && (scene.current?.isPending(id) ?? false)

  const focusIds = useMemo(() => (matches === undefined ? sequence : sequence.filter((node) => matches.has(node.id))).map((node) => node.id), [sequence, matches])
  const onCanvasKey = (event: React.KeyboardEvent<HTMLCanvasElement>) => {
    const step: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, PageDown: 10, PageUp: -10 }
    const delta = step[event.key]
    if (delta !== undefined) {
      event.preventDefault()
      focusNode(stepFocus(focusIds, focused ?? selected, delta))
      return
    }
    if ((event.key === "Enter" || event.key === " ") && focused !== undefined) {
      event.preventDefault()
      pick(focused)
      return
    }
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      clear()
    }
  }

  const onKey = (event: React.KeyboardEvent<HTMLOListElement>) => {
    if (rows.length === 0) return
    const at = rows.findIndex((node) => node.id === selected)
    const step: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10, Home: -Infinity, End: Infinity }
    const delta = step[event.key]
    if (delta === undefined) {
      if ((event.key === "Enter" || event.key === " ") && at < 0) { event.preventDefault(); pick(rows[0]!.id) }
      return
    }
    event.preventDefault()
    const next = delta === -Infinity ? 0 : delta === Infinity ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, (at < 0 ? (delta > 0 ? -1 : rows.length) : at) + delta))
    pick(rows[next]!.id)
  }

  // 指针：按下不动松开是点选（鼠标 3 像素、手指 10 像素以内，`graph-gesture.ts`），拖动是平移，两指捏合是缩放；没按着时是指着。
  const local = (event: { clientX: number; clientY: number }): readonly [number, number] => {
    const box = canvas.current?.getBoundingClientRect()
    return box === undefined ? [0, 0] : [event.clientX - box.left, event.clientY - box.top]
  }
  useEffect(() => {
    const node = canvas.current
    if (node === null) return
    const track = gesture.current
    const down = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return
      track.down(event.pointerId, { x: event.clientX, y: event.clientY }, event.pointerType)
      try { node.setPointerCapture(event.pointerId) } catch { /* 合成事件没有真的指针，捕获不了也不要紧。 */ }
    }
    const move = (event: PointerEvent) => {
      if (track.pressed > 0) {
        const wasMoving = track.moved
        const step = track.move(event.pointerId, { x: event.clientX, y: event.clientY })
        if (step.kind === "none") return
        if (!wasMoving) { setDragging(true); scene.current?.setHovered(undefined) }
        scene.current?.panBy(step.dx, step.dy)
        if (step.kind === "pinch" && step.factor !== 1) {
          const [x, y] = local({ clientX: step.at.x, clientY: step.at.y })
          scene.current?.zoomAt(step.factor, x, y)
        }
        return
      }
      // A finger is never "over" a node without pressing; a mouse or a hovering pen is.
      if (event.pointerType === "touch") return
      const [x, y] = local(event)
      const hit = scene.current?.hitTest(x, y)
      scene.current?.setHovered(hit)
      node.style.cursor = hit === undefined ? "grab" : "pointer"
    }
    const up = (event: PointerEvent) => {
      const tap = track.up(event.pointerId)
      if (track.pressed === 0) setDragging(false)
      if (!tap) return
      const [x, y] = local(event)
      const hit = scene.current?.hitTest(x, y, hitMargin(event.pointerType))
      if (hit !== undefined) pickRef.current(hit)
    }
    const leave = () => { if (track.pressed === 0) scene.current?.setHovered(undefined) }
    const cancel = (event: PointerEvent) => {
      track.cancel(event.pointerId)
      if (track.pressed === 0) setDragging(false)
    }
    // 滚轮缩放要拦住页面滚动，React 的滚轮监听是被动的，只能直接挂。横向滚动不拦，留给页面。
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey && Math.abs(event.deltaY) < Math.abs(event.deltaX)) return
      event.preventDefault()
      const [x, y] = local(event)
      scene.current?.zoomAt(wheelZoomFactor(event.deltaY, event.deltaMode, event.ctrlKey), x, y)
    }
    node.addEventListener("pointerdown", down)
    node.addEventListener("pointermove", move)
    node.addEventListener("pointerup", up)
    node.addEventListener("pointerleave", leave)
    node.addEventListener("pointercancel", cancel)
    node.addEventListener("wheel", wheel, { passive: false })
    return () => {
      node.removeEventListener("pointerdown", down)
      node.removeEventListener("pointermove", move)
      node.removeEventListener("pointerup", up)
      node.removeEventListener("pointerleave", leave)
      node.removeEventListener("pointercancel", cancel)
      node.removeEventListener("wheel", wheel)
    }
  }, [])
  const pickRef = useRef(pick)
  pickRef.current = pick

  const counts = graphCounts(graph, language)
  const memoryCount = graph.nodes.filter((node) => node.kind === "memory").length
  const summary = t("graph.summary", { m: memoryCount, s: graph.nodes.length - memoryCount, l: graph.edges.length })
  // The data is still read, or the worker is still laying out what there is: the frame holds a skeleton.
  const laying = loading || (graph.nodes.length > 0 && progress.total === 0)
  const lateLaying = useAfter(laying, 1000)
  const keysHint = useId()
  const styleOf = (node: SceneNode): NodeStyle => nodeStyle(node, node.kind === "file" && node.degree >= hubFloor)

  return (
    <div className={compact ? "graph-shell graph-compact" : "graph-shell"}>
      {/* On the Overview the chain strip above already gives the counts, over every file of the Space; the graph's own
          (sources that have memories) beside them would read as a second, different total. */}
      {!compact && (
        <div className="graph-live">
          <dl className="graph-counts">
            {counts.map(([label, value]) => (
              <div key={label}><dt>{t(label)}</dt><dd>{loading ? "–" : value}</dd></div>
            ))}
          </dl>
        </div>
      )}
      <div ref={body} className="graph-body" data-list={listOpen && !compact ? "open" : "closed"}>
        <div id="graph-list-panel" className="graph-side" hidden={!listOpen || compact}>
          <p className="graph-side-head"><span>{t("graph.order")}</span><span>{t("graph.listCount", { m: memoryCount, s: graph.nodes.length - memoryCount })}</span></p>
          <ol
            ref={list} className="graph-list" role="listbox" tabIndex={0} aria-label={t("graph.list")}
            aria-activedescendant={selected !== undefined && rows.some((node) => node.id === selected) ? `graph-row-${selected}` : undefined}
            onKeyDown={onKey}
            onPointerEnter={() => { listBusy.current = true }}
            onPointerLeave={() => { listBusy.current = false; hover(undefined) }}
            onFocus={() => { listBusy.current = true }}
            onBlur={() => { listBusy.current = false }}
          >
            {listOpen && !compact && rows.map((node) => (
              <Row key={node.id} node={node} style={styleOf(node)} selected={node.id === selected} pending={pending(node.id)} current={progress.scanning && progress.cursor === node.id} onPick={pick} onHover={hover} />
            ))}
          </ol>
        </div>
        <div className="graph-plot">
          <div className="graph-tools" role="group" aria-label={t("graph.controls")}>
            {!compact && <button
              type="button" className="graph-toggle graph-toggle-list" aria-expanded={listOpen} aria-controls="graph-list-panel"
              aria-label={t(listOpen ? "graph.list.hide" : "graph.list.show")} title={t(listOpen ? "graph.list.hide" : "graph.list.show")}
              onClick={() => { setPanel("list") }}
            >
              <PanelIcon name="list" />
            </button>}
            <button type="button" onClick={() => { scene.current?.zoomCentre(1 / 1.4) }} aria-label={t("graph.zoomOut")}>−</button>
            <output className="graph-zoom" aria-label={t("graph.zoom")} aria-live="off">{progress.zoom}%</output>
            <button type="button" onClick={() => { scene.current?.zoomCentre(1.4) }} aria-label={t("graph.zoomIn")}>+</button>
            <button type="button" onClick={() => { scene.current?.resetView() }}>{t("graph.fit")}</button>
            <button type="button" className="graph-locate" disabled={selected === undefined} onClick={() => { if (selected !== undefined) scene.current?.locate(selected) }}>{t("graph.locate")}</button>
            {onClear !== undefined && (
              // Written out, not a lone ×: this is the way back to the whole graph, beside Locate node. Drawn from the
              // first frame and disabled while nothing is selected, so the toolbar does not shift.
              <button type="button" className="graph-clear" disabled={selected === undefined} aria-keyshortcuts="Escape" title={`${t("graph.clear")} (Esc)`} onClick={clear}>{t("graph.clear")}</button>
            )}
            {!compact && (
              // Always drawn; disabled until the Profile has been read, or where this deployment or session has none.
              <button
                type="button" id="graph-profile-toggle" className="graph-toggle graph-toggle-profile"
                aria-expanded={profileAvailable && panels.profile} aria-controls={profileAvailable ? "memory-profile" : undefined} disabled={!profileAvailable}
                aria-label={t(!profileAvailable ? "graph.profile.unavailable" : panels.profile ? "profile.hide" : "profile.show")}
                title={t(!profileAvailable ? "graph.profile.unavailable" : panels.profile ? "profile.hide" : "profile.show")}
                onClick={() => { setPanel("profile") }}
              >
                <PanelIcon name="profile" />
              </button>
            )}
          </div>
          <div ref={stage} className={dragging ? "graph-stage is-dragging" : "graph-stage"}>
            <canvas
              ref={canvas} role="img" tabIndex={0} aria-label={`${t("graph.label")}：${summary}`} aria-describedby={keysHint}
              onKeyDown={onCanvasKey} onBlur={() => { if (focused !== undefined) focusNode(undefined) }}
            />
            <p id={keysHint} className="visually-hidden">{t("graph.keys")}</p>
            <p className="visually-hidden" aria-live="polite">{focusText(focused === undefined ? undefined : model.nodes.find((node) => node.id === focused))}</p>
            {laying && (
              <div className="graph-loading" role="status" aria-busy="true">
                <Skeleton width="100%" height="100%" />
                {lateLaying && <p className="graph-loading-text muted">{t("graph.loading")}</p>}
              </div>
            )}
            {!laying && graph.nodes.length === 0 && <div className="graph-empty muted" role="status">{empty ?? t("graph.empty")}</div>}
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * The legend lists only what this graph draws, each with the swatch the canvas paints (`NODE_STYLES`): memories by
 * state, files, files being processed or failed, hubs by the canvas's own rule (`hubFloorOf`), and the two kinds of line.
 */
export function GraphLegend({ graph }: { readonly graph: Graph }) {
  const { t } = useI18n()
  const hubFloor = hubFloorOf(graph.nodes.filter((node) => node.kind === "file").map((node) => node.degree))
  const present = new Set(graph.nodes.map((node) => nodeStyle(node, node.kind === "file" && node.degree >= hubFloor)))
  const edge = (kind: string): boolean => graph.edges.some((item) => item.kind === kind)
  const LABEL: Readonly<Record<NodeStyle, MessageKey>> = {
    in_effect: "graph.legend.memory", candidate: "graph.legend.candidate", dormant: "status.dormant", replaced: "status.replaced",
    superseded: "status.superseded", rejected: "status.rejected", forgotten: "status.forgotten",
    file: "graph.legend.file", hub: "legend.hub", pending: "graph.legend.pending", failed: "graph.legend.failed",
  }
  const order: readonly NodeStyle[] = ["in_effect", "candidate", "dormant", "replaced", "superseded", "rejected", "file", "hub", "pending", "failed"]
  return (
    <ul className="legend">
      {order.filter((style) => present.has(style)).map((style) => (
        <li key={style}><NodeSwatch style={style} />{t(LABEL[style])}</li>
      ))}
      {edge("provenance") && <li><span className="legend-line" aria-hidden="true" />{t("legend.provenance")}</li>}
      {edge("supersedes") && <li><span className="legend-line legend-line-dash" aria-hidden="true" />{t("legend.supersedes")}</li>}
      {/* The hint for the input in hand: the wheel with a mouse, two fingers on a touch screen (`shell/touch.css`). */}
      <li className="legend-hint legend-hint-fine">{t("graph.hint")}</li>
      <li className="legend-hint legend-hint-touch">{t("graph.hint.touch")}</li>
    </ul>
  )
}
