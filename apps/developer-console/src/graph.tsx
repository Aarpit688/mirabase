import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react"

import { onColorSchemeChange } from "./color-scheme.ts"
import type { LayoutRequest, LayoutResult } from "./graph-layout.ts"
import { GraphScene, type SceneCamera, type SceneModel, type SceneNode } from "./graph-scene.ts"
import { GestureTracker, hitMargin } from "./graph-gesture.ts"
import { graphSignature, quantizeAspect, reshape, sameShape, wheelZoomFactor, type Point } from "./graph-shape.ts"
import { GRAPH_STRINGS } from "./graph-strings.ts"
import { useStrings } from "./i18n.ts"
import type { Graph, GraphNode } from "./space-data.ts"
import { Skeleton } from "./ui.tsx"
import "./graph.css"

/**
 * The memory graph: every memory and every file it came from is a square, a memory joined to each of its files, so
 * the memories of one file gather round it. The canvas fills its pane; the page draws the controls and the legend
 * round it (through `handle`).
 *
 * The picture is stable. Places come from the data alone (`graph-layout.ts`, in a Worker), the first graph is drawn
 * where it stands without a run-in, and the places and the person's view are kept while the console is open
 * (`layoutKey`): leaving the page and coming back, or reading the next hundred rows, does not reshuffle it.
 *
 * Mouse: point at a node to light its neighbours, click to open it, drag it to move it, drag the paper to pan, wheel
 * to zoom. Touch: drag to pan, pinch to zoom, tap to open. Keyboard: the canvas is one tab stop; arrows walk to the
 * next node in that direction, Enter opens it, + and - zoom, 0 fits, Escape clears. The node in focus is read out.
 */

type Laid = { readonly signature: string; readonly result: LayoutResult }
type Job = LayoutRequest & { readonly signature: string }

/** What is kept of a graph between visits, by `layoutKey`. */
type Kept = { signature: string; aspect: number; places: ReadonlyMap<string, Point>; camera: SceneCamera | undefined }
const keptGraphs = new Map<string, Kept>()
const KEPT_MAX = 12

function keep(key: string, value: Kept): void {
  keptGraphs.delete(key)
  keptGraphs.set(key, value)
  // The oldest goes first: a Map lists its keys in the order they were set.
  while (keptGraphs.size > KEPT_MAX) keptGraphs.delete(keptGraphs.keys().next().value!)
}

/** Without a Worker (tests, a blocked script) the layout runs here; its library is loaded on demand. */
function layOutHere(job: Job, done: (laid: Laid) => void): void {
  void import("./graph-layout.ts").then(({ computeLayout }) => { done({ signature: job.signature, result: computeLayout(job) }) })
}

/** Lays out in a Worker and answers with the latest job's result only. */
function useLayout(job: Job | undefined): Laid | undefined {
  const [laid, setLaid] = useState<Laid | undefined>(undefined)
  const worker = useRef<Worker | undefined>(undefined)
  const seq = useRef(0)
  const signatures = useRef(new Map<number, string>())
  useEffect(() => () => { worker.current?.terminate() }, [])
  useEffect(() => {
    if (job === undefined) return
    if (typeof Worker !== "function") {
      layOutHere(job, setLaid)
      return
    }
    if (worker.current === undefined) {
      try {
        worker.current = new Worker(new URL("./graph-layout.worker.ts", import.meta.url), { type: "module" })
      } catch {
        layOutHere(job, setLaid)
        return
      }
      worker.current.onmessage = (event: MessageEvent<{ readonly seq: number; readonly ids: readonly string[]; readonly xy: Float32Array }>) => {
        const { ids, xy } = event.data
        const signature = signatures.current.get(event.data.seq)
        signatures.current.delete(event.data.seq)
        if (signature === undefined || event.data.seq !== seq.current) return
        setLaid({ signature, result: new Map(ids.map((id, at) => [id, { x: xy[at * 2]!, y: xy[at * 2 + 1]! }])) })
      }
    }
    // A worker that fails to load or throws would leave the graph waiting for ever: lay out here instead.
    worker.current.onerror = () => {
      worker.current?.terminate()
      worker.current = undefined
      layOutHere(job, setLaid)
    }
    seq.current += 1
    signatures.current.set(seq.current, job.signature)
    const { signature: _signature, ...body } = job
    worker.current.postMessage({ ...body, seq: seq.current })
  }, [job])
  return laid
}

function prefersReducedMotion(): boolean {
  try {
    return matchMedia("(prefers-reduced-motion: reduce)").matches
  } catch {
    return false
  }
}

/** True once `on` has held for `ms`: a wait too short to notice shows nothing. */
function useAfter(on: boolean, ms: number): boolean {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!on) { setLate(false); return }
    const timer = setTimeout(() => { setLate(true) }, ms)
    return () => { clearTimeout(timer) }
  }, [on, ms])
  return late
}

/** A memory that is not in effect and not to review: replaced, rejected, dormant, forgotten. */
function isPast(node: GraphNode): boolean {
  const state = node.life ?? node.status
  return state !== undefined && state !== "in_effect" && state !== "confirmed" && state !== "candidate"
}

function sceneNode(node: GraphNode): SceneNode {
  if (node.kind === "file") return { id: node.id, kind: "file", label: node.label, degree: node.degree, ...(node.state === "failed" ? { failed: true } : {}) }
  const review = (node.life ?? node.status) === "candidate"
  return { id: node.id, kind: "memory", label: node.label, degree: node.degree, ...(review ? { review: true } : {}), ...(isPast(node) ? { past: true } : {}) }
}

const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }

/** What the page's own controls can ask of the canvas. */
export type GraphHandle = { readonly zoom: (factor: number) => void; readonly fit: () => void }

export function GraphView({ graph, selected, onSelect, onClear, layoutKey, loading = false, empty, handle }: {
  readonly graph: Graph
  readonly selected: string | undefined
  readonly onSelect: (node: GraphNode) => void
  /** Escape on the canvas: close the open node. */
  readonly onClear?: (() => void) | undefined
  /** Keeps the places and the view while the console is open: one key per page and Space. */
  readonly layoutKey?: string | undefined
  /** The data behind the graph is still being read. */
  readonly loading?: boolean
  /** What stands in the graph's place when it has no node. */
  readonly empty?: ReactNode
  readonly handle?: Ref<GraphHandle> | undefined
}) {
  const s = useStrings(GRAPH_STRINGS)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<GraphScene | undefined>(undefined)
  const gesture = useRef(new GestureTracker())
  const [ready, setReady] = useState(false)
  const readyRef = useRef(false)
  const [applied, setApplied] = useState<string | undefined>(undefined)
  const appliedRef = useRef<string | undefined>(undefined)
  const keyRef = useRef(layoutKey)
  keyRef.current = layoutKey
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  /** The pane's shape the picture on the canvas was laid out for, and the shape to lay out for next. */
  const laidAspect = useRef(1)
  const [shape, setShape] = useState(1)

  useImperativeHandle(handle, () => ({
    zoom: (factor: number) => { scene.current?.zoomCentre(factor) },
    fit: () => { scene.current?.resetView() },
  }), [])

  /** Writes down where the nodes stand and how the person looks at them, for the next visit. */
  const remember = useCallback(() => {
    const [key, signature, current] = [keyRef.current, appliedRef.current, scene.current]
    if (key === undefined || signature === undefined || current === undefined) return
    keep(key, { signature, aspect: laidAspect.current, places: current.places(), camera: current.savedCamera })
  }, [])

  useLayoutEffect(() => {
    const node = canvas.current
    if (node === null) return
    const created = new GraphScene(node)
    // The colours are the style sheet's tokens; when the scheme changes they are read again.
    const applyTheme = (): void => {
      const style = getComputedStyle(node)
      const read = (name: string, fallback: string): string => style.getPropertyValue(name).trim() || fallback
      created.setTheme({
        ink: read("--ink", "#141414"), muted: read("--muted", "#55555b"), accent: read("--accent", "#0558d6"), surface: read("--bg", "#f4f4f1"),
        danger: read("--danger", "#a93226"), tone2: read("--tone-2", "#8d8d93"), tone3: read("--tone-3", "#c4c4c7"),
        text: read("--font", "sans-serif"), mono: read("--mono", "monospace"),
      })
    }
    applyTheme()
    const stopWatchingScheme = onColorSchemeChange(applyTheme)
    created.setReducedMotion(prefersReducedMotion())
    scene.current = created
    // In development the scene hangs on `window` for measuring; the production build drops this line.
    if (import.meta.env.DEV) Object.defineProperty(window, "__mirabaseGraph", { value: created, configurable: true })
    let query: MediaQueryList | undefined
    const onMotion = (event: MediaQueryListEvent): void => { created.setReducedMotion(event.matches) }
    try {
      query = matchMedia("(prefers-reduced-motion: reduce)")
      query.addEventListener("change", onMotion)
    } catch {
      query = undefined
    }
    // Names measured before the web fonts arrived have the fallback font's widths.
    let alive = true
    void (document as { readonly fonts?: { readonly ready?: Promise<unknown> } }).fonts?.ready?.then(() => { if (alive) created.fontsChanged() })
    return () => {
      alive = false
      query?.removeEventListener("change", onMotion)
      stopWatchingScheme()
      remember()
      created.destroy()
      scene.current = undefined
      appliedRef.current = undefined
    }
  }, [remember])

  // The canvas follows its pane, in device pixels.
  useEffect(() => {
    const node = stage.current
    if (node === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const measure = (): void => {
      const box = node.getBoundingClientRect()
      const [w, h] = [Math.floor(box.width), Math.floor(box.height)]
      if (w < 1 || h < 1) return
      scene.current?.setSize(w, h, Math.min(3, window.devicePixelRatio || 1))
      const aspect = quantizeAspect(w / h)
      if (!readyRef.current) {
        readyRef.current = true
        setShape(aspect)
        setReady(true)
        return
      }
      // The pane took another shape for good (the inspector opened, the window was turned): the picture is laid out
      // for it, once the size has come to rest. Not when the person holds the view: then only the frame changes.
      clearTimeout(timer)
      timer = setTimeout(() => { if (scene.current?.heldByUser !== true) setShape(aspect) }, 140)
    }
    measure()
    if (typeof ResizeObserver !== "function") return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
    }
  }, [])

  const model = useMemo((): SceneModel => ({ nodes: graph.nodes.map(sceneNode), edges: graph.edges }), [graph])
  const byId = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph])
  const signature = useMemo(() => graphSignature(graph), [graph])
  const graphRef = useRef(graph)
  graphRef.current = graph

  // A layout is asked for when the nodes or lines changed, or the pane took another shape; never for a pane a few
  // pixels wider. A graph seen before in this session, in a pane of this shape, takes its kept places as they are.
  // Every other layout starts from the places on the canvas (with the nodes the person moved) or of the last visit,
  // so the picture changes as little as the new data or shape allow.
  const plan = useMemo((): { readonly laid?: Laid; readonly job?: Job } => {
    const current = graphRef.current
    if (!ready || current.nodes.length === 0) return {}
    const kept = layoutKey === undefined ? undefined : keptGraphs.get(layoutKey)
    const standing = appliedRef.current === undefined ? undefined : scene.current?.places()
    if (standing !== undefined && appliedRef.current === signature && sameShape(laidAspect.current, shape)) return { laid: { signature, result: standing } }
    if (standing === undefined && kept?.signature === signature && sameShape(kept.aspect, shape)) {
      laidAspect.current = kept.aspect
      return { laid: { signature, result: kept.places } }
    }
    const seeds = standing !== undefined ? reshape(standing, laidAspect.current, shape) : kept === undefined ? undefined : reshape(kept.places, kept.aspect, shape)
    return { job: { signature: `${signature}@${String(shape)}`, nodes: current.nodes.map(({ id, kind, degree }) => ({ id, kind, degree })), edges: current.edges.map(({ from, to }) => ({ from, to })), aspect: shape, seeds } }
  }, [signature, ready, layoutKey, shape])
  const computed = useLayout(plan.job)
  const laid = plan.laid ?? (computed !== undefined && computed.signature === plan.job?.signature ? computed : undefined)

  useEffect(() => {
    const current = scene.current
    if (current === undefined) return
    if (graph.nodes.length === 0) {
      current.setGraph(model, new Map(), false)
      appliedRef.current = undefined
      setApplied(undefined)
      return
    }
    if (laid === undefined) return
    const first = appliedRef.current === undefined
    current.setGraph(model, laid.result, !first)
    if (laid !== plan.laid) laidAspect.current = shape
    appliedRef.current = signature
    setApplied(signature)
    current.setSelected(selectedRef.current)
    if (layoutKey === undefined) return
    const kept = keptGraphs.get(layoutKey)
    if (first && kept?.camera !== undefined) current.restoreCamera(kept.camera)
    keep(layoutKey, { signature, aspect: laidAspect.current, places: current.places(), camera: first ? kept?.camera : current.savedCamera })
    // `plan` and `shape` are read as they were in the render that brought this layout: they change with `laid`.
  }, [laid, model, graph, layoutKey, signature])
  useEffect(() => { scene.current?.setSelected(selected) }, [selected, applied])

  const pick = useCallback((id: string) => {
    const node = byId.get(id)
    if (node !== undefined) onSelect(node)
  }, [byId, onSelect])
  const pickRef = useRef(pick)
  pickRef.current = pick

  // The keyboard's node: lit like the one under the mouse, and read out.
  const [focused, setFocused] = useState<string | undefined>(undefined)
  const focusNode = useCallback((id: string | undefined) => {
    setFocused(id)
    scene.current?.setPointed(id)
    if (id !== undefined) scene.current?.reveal(id)
  }, [])
  const onKey = (event: React.KeyboardEvent<HTMLCanvasElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const arrow = ARROWS[event.key]
    if (arrow !== undefined) {
      event.preventDefault()
      const next = scene.current?.toward(focused ?? selected, arrow[0], arrow[1])
      if (next !== undefined) focusNode(next)
      return
    }
    if ((event.key === "Enter" || event.key === " ") && focused !== undefined) {
      event.preventDefault()
      pick(focused)
      return
    }
    if (event.key === "+" || event.key === "=" || event.key === "-" || event.key === "0") {
      event.preventDefault()
      if (event.key === "0") scene.current?.resetView()
      else scene.current?.zoomCentre(event.key === "-" ? 1 / 1.4 : 1.4)
      return
    }
    if (event.key === "Escape" && (focused !== undefined || selected !== undefined)) {
      event.preventDefault()
      event.stopPropagation()
      const hadFocus = focused !== undefined
      focusNode(undefined)
      // The first Escape lets go of the keyboard's node, the next closes the open one.
      if (!hadFocus) onClear?.()
    }
  }

  // Pointers. A press that stays put is a click on the node under it; one that moves drags that node, or the paper;
  // two fingers pinch. Listened to on the element: the wheel must be stopped from scrolling the page, which React's
  // passive listener cannot do.
  const [drag, setDrag] = useState(false)
  const [over, setOver] = useState(false)
  useEffect(() => {
    const node = canvas.current
    if (node === null) return
    const track = gesture.current
    let grabbed: string | undefined
    const local = (event: { readonly clientX: number; readonly clientY: number }): readonly [number, number] => {
      const box = node.getBoundingClientRect()
      return [event.clientX - box.left, event.clientY - box.top]
    }
    const down = (event: PointerEvent): void => {
      if (event.pointerType === "mouse" && event.button !== 0) return
      // A finger pans: on a phone a node is too small a handle, and the paper must always move.
      grabbed = track.pressed === 0 && event.pointerType !== "touch" ? scene.current?.hitTest(...local(event), hitMargin(event.pointerType)) : undefined
      track.down(event.pointerId, { x: event.clientX, y: event.clientY }, event.pointerType)
      try { node.setPointerCapture(event.pointerId) } catch { /* A synthetic event has no pointer to capture. */ }
    }
    const move = (event: PointerEvent): void => {
      if (track.pressed > 0) {
        const wasMoving = track.moved
        const step = track.move(event.pointerId, { x: event.clientX, y: event.clientY })
        if (step.kind === "none") return
        if (!wasMoving) setDrag(true)
        if (step.kind === "pan" && grabbed !== undefined) {
          scene.current?.moveNode(grabbed, step.dx, step.dy)
          return
        }
        scene.current?.setPointed(undefined)
        scene.current?.panBy(step.dx, step.dy)
        if (step.kind === "pinch" && step.factor !== 1) scene.current?.zoomAt(step.factor, ...local({ clientX: step.at.x, clientY: step.at.y }))
        return
      }
      // A finger is never "over" a node without pressing; a mouse or a hovering pen is.
      if (event.pointerType === "touch") return
      const hit = scene.current?.hitTest(...local(event))
      scene.current?.setPointed(hit)
      setOver(hit !== undefined)
    }
    const up = (event: PointerEvent): void => {
      const tap = track.up(event.pointerId)
      if (track.pressed === 0) {
        setDrag(false)
        if (!tap && grabbed !== undefined) rememberRef.current()
        grabbed = undefined
      }
      if (!tap) return
      const hit = scene.current?.hitTest(...local(event), hitMargin(event.pointerType))
      if (hit !== undefined) pickRef.current(hit)
    }
    const leave = (): void => {
      if (track.pressed > 0) return
      scene.current?.setPointed(undefined)
      setOver(false)
    }
    const cancel = (event: PointerEvent): void => {
      track.cancel(event.pointerId)
      if (track.pressed === 0) { setDrag(false); grabbed = undefined }
    }
    const wheel = (event: WheelEvent): void => {
      // A sideways scroll is left to the page.
      if (!event.ctrlKey && !event.metaKey && Math.abs(event.deltaY) < Math.abs(event.deltaX)) return
      event.preventDefault()
      scene.current?.zoomAt(wheelZoomFactor(event.deltaY, event.deltaMode, event.ctrlKey), ...local(event))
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
  const rememberRef = useRef(remember)
  rememberRef.current = remember

  const memories = graph.nodes.reduce((sum, node) => (node.kind === "memory" ? sum + 1 : sum), 0)
  // The data is still read, or the first layout is still computed. A layout that takes a moment shows nothing; one
  // that takes longer shows the skeleton. A later layout keeps the picture that is there.
  const laying = graph.nodes.length > 0 && applied === undefined
  const lateLaying = useAfter(laying, 400)
  const keysHint = useId()
  const focusedNode = focused === undefined ? undefined : byId.get(focused)

  return (
    <div ref={stage} className="x-graph-stage" data-drag={drag ? "true" : undefined} data-over={over ? "true" : undefined}>
      <canvas
        ref={canvas} role="application" tabIndex={0} aria-label={s("label", { m: memories, f: graph.nodes.length - memories })} aria-describedby={keysHint}
        onKeyDown={onKey} onBlur={() => { if (focused !== undefined) focusNode(undefined) }}
      />
      <p id={keysHint} className="visually-hidden">{s("keys")}</p>
      <p className="visually-hidden" aria-live="polite">
        {focusedNode === undefined ? "" : `${focusedNode.label}. ${focusedNode.kind === "file" ? s("node.file", { n: focusedNode.degree }) : s("node.memory")}`}
      </p>
      {(loading || (laying && lateLaying)) && (
        <div className="x-graph-wait" role="status" aria-busy="true">
          <Skeleton width="100%" height="100%" />
          <span className="visually-hidden">{s("loading")}</span>
        </div>
      )}
      {!loading && graph.nodes.length === 0 && <div className="x-graph-empty" role="status">{empty}</div>}
    </div>
  )
}
