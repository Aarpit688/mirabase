/**
 * The topic map of the Knowledge page, drawn as a contour map: one island per topic, its area the topic's facts, its
 * rings the topic's source files (`knowledge-cloud-layout.ts`; `topicMeasure`). An engine from before fact topics sends
 * no fact count; its topics are then drawn by files (area) and independent sources (rings), as they were, and the legend
 * says so. Hairlines only: the outline is the console's
 * dashed rule, the rings inside are solid and each band a flat step darker toward the summit, where the name sits.
 * The map is the Topics section's main view; the list the page always had is one switch away, and is all there is at
 * 640px of content width and below.
 *
 * It reads nothing itself: the topics are the knowledge map's (`map.topics`), so a deployment without
 * `knowledge_topics` never mounts it. Pressing an island, or a topic's name in the list, selects the topic and shows
 * the page's own topic card and the topic's facts (`facts`) under the map or the list. Dashed routes between related topics are drawn only when a topic carries `related`; the knowledge map does
 * not send it today.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"

import { useI18n } from "./i18n.ts"
import type { KnowledgeTopic } from "./knowledge-api.ts"
import {
  COUNT_FONT, LIST_ONLY_WIDTH, canvasHeight, fitCloud, fitLabel, labelBox, linksOf, packCloud, placeBeside, quantizeCloudAspect, ringCount, ringPath, ringsOf,
  roomForRings, routePath, shapeOf, shortName, textWidth,
  type BlobShape, type Box, type CloudTopic, type LabelFit,
} from "./knowledge-cloud-layout.ts"
import { countText, topicLegendKey, topicMeasure } from "./knowledge-model.ts"
import "./knowledge-cloud.css"

/** A field the map draws when a topic has it. Not part of the knowledge map today. */
export type TopicExtras = {
  readonly related?: readonly { readonly id: string; readonly weight?: number }[]
}

type Topic = KnowledgeTopic & TopicExtras

const VIEW_KEY = "mirabase-console-topics-view"
type View = "map" | "list"

function storedView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "map"
  } catch {
    return "map"
  }
}

function cloudTopic(topic: Topic): CloudTopic {
  const { size, depth } = topicMeasure(topic)
  return { id: topic.id, label: topic.label, size, depth, ...(Array.isArray(topic.related) ? { related: topic.related } : {}) }
}

/** The ring's class: the outline, a ring inside it, and the summit (the innermost, when there is more than the outline). */
function ringClass(index: number, count: number): string {
  return index === 0 ? "kc-ring kc-shore" : index === count - 1 ? "kc-ring kc-summit" : "kc-ring"
}

/** The tiny island that leads a topic's row in the list: the topic's own outline with one ring inside. */
export function TopicSwatch({ id }: { readonly id: string }) {
  const paths = useMemo(() => {
    const shape = shapeOf(id)
    return ringsOf(id, shape, 2).map((ring) => ringPath(shape, 12, 12, 10.5 / shape.outer, ring, 36))
  }, [id])
  return (
    <svg className="kc-swatch" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
      {paths.map((d, index) => <path key={index} className={ringClass(index, 2)} d={d} />)}
    </svg>
  )
}

const SKELETON = [["kt_skeleton_a", 300, 144, 100, 4], ["kt_skeleton_b", 128, 162, 50, 3], ["kt_skeleton_c", 474, 120, 56, 3], ["kt_skeleton_d", 552, 216, 22, 2]] as const

/** The canvas before there is anything to draw: the same height, so the page does not jump. */
export function TopicCloudSkeleton() {
  const { t } = useI18n()
  const paths = useMemo(() => SKELETON.flatMap(([id, cx, cy, radius, count]) => {
    const shape = shapeOf(id)
    return ringsOf(id, shape, count).map((ring) => ringPath(shape, cx, cy, radius, ring, 36))
  }), [])
  return (
    <div className="kc-canvas kc-skeleton" role="status">
      <span className="visually-hidden">{t("common.loading")}</span>
      <svg viewBox="0 0 600 288" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
        {paths.map((d, index) => <path key={index} d={d} />)}
      </svg>
    </div>
  )
}

/** The content width of the element, and `0` where it cannot be measured (the page then lists the topics). */
function useWidth(): readonly [(node: HTMLDivElement | null) => void, number | undefined] {
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  const [width, setWidth] = useState<number | undefined>(undefined)
  useLayoutEffect(() => {
    if (node === null) return
    const read = () => { setWidth(Math.round(node.getBoundingClientRect().width)) }
    read()
    if (typeof ResizeObserver !== "function") return
    const observer = new ResizeObserver(read)
    observer.observe(node)
    return () => { observer.disconnect() }
  }, [node])
  return [setNode, width]
}

type Drawn = {
  readonly topic: Topic
  readonly cx: number
  readonly cy: number
  readonly radius: number
  readonly reach: number
  readonly shape: BlobShape
  /** The rings, outermost first. */
  readonly rings: readonly string[]
  /** The summit: where the label, or the registration mark, sits. */
  readonly sx: number
  readonly sy: number
  readonly files: string
  readonly label: LabelFit
  /** The label's box on the summit: no line is drawn through it. */
  readonly knockout: Box | undefined
  /** The label beside the island, when the island is too small to hold one and there is room. */
  readonly beside: { readonly box: Box; readonly name: string } | undefined
}

const BESIDE_FONT = 10

/** A `+` registration mark of `arm` pixels. */
function Cross({ x, y, arm = 4, className }: { readonly x: number; readonly y: number; readonly arm?: number; readonly className: string }) {
  const [px, py] = [Math.round(x) + 0.5, Math.round(y) + 0.5]
  return <path className={className} d={`M${String(px - arm)} ${String(py)}h${String(arm * 2)}M${String(px)} ${String(py - arm)}v${String(arm * 2)}`} />
}

function TopicCloud({ topics, selected, onSelect, width }: {
  readonly topics: readonly Topic[]
  readonly selected: string | undefined
  readonly onSelect: (id: string | undefined) => void
  readonly width: number
}) {
  const { t, language } = useI18n()
  const uid = useId().replace(/[^a-zA-Z0-9_-]/gu, "")
  const height = canvasHeight(width)
  const aspect = quantizeCloudAspect(width / height)
  // The count under a name: facts for a topic of facts, files for a topic from an engine that grouped files.
  const filesText = useCallback((topic: Topic) => {
    const { basis, size } = topicMeasure(topic)
    if (basis === "facts") return size === 1 ? t("kn.topics.fact") : t("kn.topics.facts", { n: countText(size, language) })
    return size === 1 ? t("kn.topics.file") : t("kn.topics.files", { n: countText(size, language) })
  }, [t, language])
  const cloud = useMemo(() => topics.map(cloudTopic), [topics])
  const links = useMemo(() => linksOf(cloud), [cloud])
  const layout = useMemo(() => packCloud(cloud, links, aspect), [cloud, links, aspect])
  const drawn = useMemo((): readonly Drawn[] => {
    const view = fitCloud(layout.bounds, width, height, 36)
    const byId = new Map(topics.map((topic) => [topic.id, topic]))
    const inside = layout.nodes.map((node) => {
      const topic = byId.get(node.id)!
      const [cx, cy, radius] = [node.x * view.k + view.x, node.y * view.k + view.y, node.r * view.k]
      const rings = ringsOf(node.id, node.shape, roomForRings(ringCount(topicMeasure(topic).depth), radius))
      const summit = rings[rings.length - 1]!
      const [sx, sy] = [cx + summit.dx * radius, cy + summit.dy * radius]
      const files = filesText(topic)
      // The label is centred on the summit, so the room it has is the inscribed circle less the summit's drift.
      const label = fitLabel(topic.label, files, radius * node.shape.inner - Math.hypot(summit.dx, summit.dy) * radius - 4)
      const box = labelBox(label, files, 5)
      return {
        topic, cx, cy, radius, reach: radius * node.shape.outer, shape: node.shape, sx, sy, files, label,
        rings: rings.map((ring) => ringPath(node.shape, cx, cy, radius, ring)),
        knockout: box === undefined ? undefined : { x0: sx + box.x0, y0: sy + box.y0, x1: sx + box.x1, y1: sy + box.y1 },
      }
    })
    // Islands too small for a name get it beside them where the paper is free, largest first.
    const taken: Box[] = []
    return inside.map((item): Drawn => {
      // A name cut down to a stub on the summit ("SECURI…") reads better whole beside the island, when there is room.
      const stub = item.label.mode === "cut" && item.label.lines.join("").length < 14
      if (item.label.mode !== "none" && !stub) return { ...item, beside: undefined }
      const name = shortName(item.topic.label)
      const wide = Math.max(textWidth(name, BESIDE_FONT), textWidth(item.files, BESIDE_FONT, 0.02)) + 4
      const box = placeBeside(item, wide, BESIDE_FONT * 2.7, inside, taken, { width, height })
      if (box === undefined) return { ...item, beside: undefined }
      taken.push(box)
      return { ...item, label: fitLabel("", "", 0), knockout: undefined, beside: { box, name } }
    })
  }, [layout, topics, width, height, filesText])
  const [hovered, setHovered] = useState<string | undefined>(undefined)
  const [focused, setFocused] = useState<string | undefined>(undefined)
  const active = hovered ?? focused
  const lit = active ?? selected
  const at = useMemo(() => new Map(drawn.map((item) => [item.topic.id, item])), [drawn])
  const routes = useMemo(() => links.flatMap((link) => {
    const [a, b] = [at.get(link.source), at.get(link.target)]
    if (a === undefined || b === undefined) return []
    return [{ key: `${link.source} ${link.target}`, source: link.source, target: link.target, d: routePath(a, b, drawn.filter((item) => item !== a && item !== b), `${link.source} ${link.target}`) }]
  }), [links, at, drawn])
  const islands = useRef(new Map<string, SVGGElement>())
  const onKey = (event: KeyboardEvent<SVGGElement>, index: number, id: string) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      onSelect(selected === id ? undefined : id)
      return
    }
    if (event.key === "Escape") {
      onSelect(undefined)
      return
    }
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0
    const to = event.key === "Home" ? 0 : event.key === "End" ? drawn.length - 1 : step === 0 ? undefined : (index + step + drawn.length) % drawn.length
    if (to === undefined) return
    event.preventDefault()
    islands.current.get(drawn[to]!.topic.id)?.focus()
  }
  const tip = active === undefined ? undefined : at.get(active)
  const tipTop = tip === undefined ? 0 : tip.cy - tip.reach
  const showTip = tip !== undefined && (tip.label.mode === "cut" || (tip.label.mode === "none" && (tip.beside === undefined || tip.beside.name.endsWith("…"))))
  return (
    <div className="kc-canvas" style={{ height }}>
      <svg
        className={active === undefined ? "kc-map" : "kc-map has-active"} viewBox={`0 0 ${String(width)} ${String(height)}`} width={width} height={height}
        role="group" aria-label={t("kn.topics.map")}
        onClick={(event) => { if (event.target === event.currentTarget) onSelect(undefined) }}
      >
        <defs>
          {drawn.map((item) => item.knockout !== undefined && (
            <mask key={item.topic.id} id={`${uid}-m-${item.topic.id}`} maskUnits="userSpaceOnUse" x={item.cx - item.reach - 4} y={item.cy - item.reach - 4} width={item.reach * 2 + 8} height={item.reach * 2 + 8}>
              <rect x={item.cx - item.reach - 4} y={item.cy - item.reach - 4} width={item.reach * 2 + 8} height={item.reach * 2 + 8} fill="#fff" />
              <rect x={item.knockout.x0} y={item.knockout.y0} width={item.knockout.x1 - item.knockout.x0} height={item.knockout.y1 - item.knockout.y0} fill="#000" />
            </mask>
          ))}
        </defs>
        <g className="kc-corners" aria-hidden="true">
          {[[10, 10], [width - 11, 10], [10, height - 11], [width - 11, height - 11]].map(([x, y]) => <Cross key={`${String(x)} ${String(y)}`} x={x!} y={y!} arm={5} className="kc-cross" />)}
        </g>
        <g className="kc-routes" aria-hidden="true">
          {routes.map((route) => <path key={route.key} className={lit !== undefined && (route.source === lit || route.target === lit) ? "kc-route is-on" : "kc-route"} d={route.d} />)}
        </g>
        {drawn.map((item, index) => {
          const id = item.topic.id
          const state = `${selected === id ? " is-selected" : ""}${active === id ? " is-active" : ""}`
          const count = item.rings.length
          return (
            <g
              key={id} ref={(node) => { if (node === null) islands.current.delete(id); else islands.current.set(id, node) }}
              className={`kc-island${state}`} role="button" tabIndex={0} aria-pressed={selected === id}
              aria-label={t("kn.topics.blob", { name: item.topic.label, count: item.files })}
              onClick={() => { onSelect(selected === id ? undefined : id) }}
              onKeyDown={(event) => { onKey(event, index, id) }}
              onPointerEnter={() => { setHovered(id) }} onPointerLeave={() => { setHovered((current) => (current === id ? undefined : current)) }}
              onFocus={() => { setFocused(id) }} onBlur={() => { setFocused((current) => (current === id ? undefined : current)) }}
            >
              {/* The full name, also where the label on the map is cut; no bare number without its unit. */}
              <title>{item.topic.label}</title>
              {item.rings.map((d, ring) => <path key={ring} className={ring === 0 ? "kc-band kc-hit" : ring === count - 1 ? "kc-band kc-band-summit" : "kc-band"} d={d} />)}
              <g mask={item.knockout === undefined ? undefined : `url(#${uid}-m-${id})`}>
                {item.rings.map((d, ring) => <path key={ring} className={ringClass(ring, count)} style={{ ["--kc-i" as string]: ring, ["--kc-n" as string]: count }} d={d} />)}
              </g>
              {item.label.mode === "none" && item.radius >= 16 && <Cross x={item.sx} y={item.sy} arm={3} className="kc-cross kc-peak" />}
              <path className="kc-focus" d={item.rings[0]} />
            </g>
          )
        })}
        <g className="kc-labels" aria-hidden="true">
          {drawn.map((item) => {
            const { label, beside } = item
            const state = `${selected === item.topic.id ? " is-selected" : ""}${active === item.topic.id ? " is-active" : ""}`
            if (label.mode === "none") {
              if (beside === undefined) return null
              const x = Math.round((beside.box.x0 + beside.box.x1) / 2)
              return (
                <g key={item.topic.id} className={`kc-label kc-beside${state}`}>
                  <text className="kc-name" fontSize={BESIDE_FONT} x={x} y={Math.round(beside.box.y0 + BESIDE_FONT * 1.05)}>{beside.name}</text>
                  <text className="kc-count" fontSize={BESIDE_FONT} x={x} y={Math.round(beside.box.y0 + BESIDE_FONT * 2.4)}>{item.files}</text>
                </g>
              )
            }
            const [x, y] = [Math.round(item.sx * 10) / 10, Math.round(item.sy * 10) / 10]
            return (
              <g key={item.topic.id} className={`kc-label${state}`}>
                <text className="kc-name" fontSize={label.fontSize}>
                  {label.lines.map((line, row) => <tspan key={row} x={x} y={Math.round((y + label.baselines[row]!) * 10) / 10}>{line}</tspan>)}
                </text>
                {label.count && <text className="kc-count" fontSize={COUNT_FONT} x={x} y={Math.round((y + label.countBaseline) * 10) / 10}>{item.files}</text>}
              </g>
            )
          })}
        </g>
      </svg>
      {showTip && (
        <div
          className={tipTop < 64 ? "kc-tip is-below" : "kc-tip"} aria-hidden="true"
          style={{ left: Math.min(width - 12, Math.max(12, tip.cx)), top: tipTop < 64 ? tip.cy + tip.reach + 8 : tipTop - 8, ["--kc-shift" as string]: `${String(Math.round((Math.min(Math.max(tip.cx / width, 0), 1)) * -100))}%` }}
        >
          <b>{tip.topic.label}</b>
          <span>{tip.files}</span>
        </div>
      )}
    </div>
  )
}

/** The options of the page's topic list: of every topic or of one, with a swatch, and selectable by name. */
export type TopicListOptions = {
  readonly only?: KnowledgeTopic
  readonly swatch?: (topic: KnowledgeTopic) => ReactNode
  readonly selected?: string | undefined
  readonly onSelect?: (id: string | undefined) => void
}

/**
 * The body of the Topics section: the map with its Map / List switch, the selected topic's card and its facts under the
 * map, and the list. `list` renders the page's own topic list: of every topic (with a swatch leading each row, and each
 * name a button that selects the topic), or of one topic. `facts` renders the facts of the selected topic; without it,
 * or for a topic without a fact count (an engine that grouped files), there is no fact list.
 */
export function TopicCloudSection({ topics, more, note, list, facts }: {
  readonly topics: readonly KnowledgeTopic[]
  /** One line said once for every topic (that names are generated), next to the legend. */
  readonly note?: string | undefined
  /** The line that says the map holds more topics than it lists, when it does. */
  readonly more?: string | undefined
  readonly list: (options: TopicListOptions) => ReactNode
  readonly facts?: ((topic: KnowledgeTopic) => ReactNode) | undefined
}) {
  const { t } = useI18n()
  const [measure, width] = useWidth()
  const [view, setView] = useState<View>(storedView)
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const choose = (next: View) => {
    setView(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      // The choice lasts for this visit only.
    }
  }
  const swatch = useCallback((topic: KnowledgeTopic) => <TopicSwatch id={topic.id} />, [])
  const chosen = topics.find((topic) => topic.id === selected)
  useEffect(() => { if (selected !== undefined && chosen === undefined) setSelected(undefined) }, [selected, chosen])
  // Unmeasured (0): somewhere without layout, where a drawing has no size to fit. The list says the same.
  const narrow = width !== undefined && width <= LIST_ONLY_WIDTH
  const showMap = !narrow && view === "map"
  const legend = t(topicLegendKey(topics))
  const chosenFacts = chosen !== undefined && chosen.facts !== undefined && facts !== undefined ? facts(chosen) : undefined
  const clear = <button type="button" className="button button-small button-quiet" onClick={() => { setSelected(undefined) }}>{t("kn.topics.clear")}</button>
  return (
    <div className={narrow ? "kc is-narrow" : "kc"} ref={measure}>
      {width !== undefined && !narrow && (
        <div className="kc-bar">
          <span className="small muted kc-legend">{[showMap ? legend : undefined, note].filter((part) => part !== undefined).join(" · ")}</span>
          <div className="segments" role="radiogroup" aria-label={t("kn.topics.view")}>
            <button type="button" role="radio" aria-checked={view === "map"} onClick={() => { choose("map") }}>{t("kn.topics.view.map")}</button>
            <button type="button" role="radio" aria-checked={view === "list"} onClick={() => { choose("list") }}>{t("kn.topics.view.list")}</button>
          </div>
        </div>
      )}
      {narrow && note !== undefined && <p className="small muted kc-legend">{note}</p>}
      {width === undefined && <TopicCloudSkeleton />}
      {width !== undefined && showMap && (
        <>
          <TopicCloud topics={topics} selected={chosen?.id} onSelect={setSelected} width={width} />
          {more !== undefined && <p className="small muted">{more}</p>}
          <div className="kc-detail" role="region" aria-live="polite" aria-label={t("kn.topics.selected")}>
            {chosen !== undefined && (
              <>
                {list({ only: chosen, swatch })}
                {chosenFacts}
                {clear}
              </>
            )}
          </div>
        </>
      )}
      {width !== undefined && !showMap && (
        <>
          {list({ swatch, selected: chosen?.id, onSelect: setSelected })}
          {chosenFacts !== undefined && (
            <div className="kc-detail kc-detail-list" role="region" aria-live="polite" aria-label={t("kn.topics.selected")}>
              {chosenFacts}
              {clear}
            </div>
          )}
        </>
      )}
    </div>
  )
}

/**
 * The map alone, for the Knowledge page's Map view: no switch, no list and no card of its own. Pressing a region tells
 * the page (`onSelect`), which keeps the choice in the address (`topic=`) and lists the topic's facts itself. Where the
 * element has no width to draw in (no layout), nothing is drawn: the page's topic list says the same.
 */
export function TopicMap({ topics, selected, onSelect }: {
  readonly topics: readonly KnowledgeTopic[]
  readonly selected: string | undefined
  readonly onSelect: (id: string | undefined) => void
}) {
  const [measure, width] = useWidth()
  return (
    <div className="kc kc-alone" ref={measure}>
      {width === undefined && <TopicCloudSkeleton />}
      {width !== undefined && width > 0 && <TopicCloud topics={topics} selected={topics.some((topic) => topic.id === selected) ? selected : undefined} onSelect={onSelect} width={width} />}
    </div>
  )
}
