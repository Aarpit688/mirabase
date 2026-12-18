import { edition } from "#edition"
import { useI18n, type MessageKey } from "../../i18n.ts"
import { NextLink } from "../kit/AppLink.tsx"
import { ModuleFrame } from "../kit/ModuleFrame.tsx"

/**
 * The empty Space: what happens to files once they are written, drawn rather than described, one short line per layer
 * (Files, Knowledge, Memory, Context). It has no solid button: where there is a get-started guide, the checklist above
 * holds the page's one primary action (the first unfinished step). Once a key exists it offers the next step by name ("Write a file →"), and Quickstart as a
 * named link. Where the console uploads files itself (the local edition) it links to the Files page instead.
 */
export function EmptySpaceModule({ manages, keyReady, onWrite }: {
  readonly manages: boolean
  /** An API key exists, so a file can be written. */
  readonly keyReady: boolean
  /** Opens the setup step that writes a file; `undefined` where there is no setup dialog. */
  readonly onWrite: (() => void) | undefined
}) {
  const { t } = useI18n()
  const layers: readonly (readonly [MessageKey, MessageKey])[] = [
    ["chain.files", "overview.empty.files"],
    ["chain.knowledge", "overview.empty.knowledge"],
    ["chain.memory", "overview.empty.memory"],
    ["chain.context", "overview.empty.context"],
  ]
  const write = edition.fileWrites
    ? <NextLink href="/files">{t("empty.uploadFiles")}</NextLink>
    : manages && keyReady && onWrite !== undefined
      ? <button type="button" className="overview-next" onClick={onWrite}>{t("onboard.write")}<span aria-hidden="true"> →</span></button>
      : null
  const quickstart = manages && edition.hasRoute("/quickstart") ? <NextLink href="/quickstart">{t("empty.openQuickstart")}</NextLink> : null
  return (
    <ModuleFrame id="empty-space" title={t("overview.empty.title")} className="overview-empty">
      <div className="overview-empty-body">
        <PreviewGraph />
        <ol className="overview-layers">
          {layers.map(([name, line], index) => (
            <li key={name}>
              <span className="overview-layer-name">{String(index + 1).padStart(2, "0")} / {t(name)}</span>
              <span className="overview-layer-line">{t(line)}</span>
            </li>
          ))}
        </ol>
        {(write !== null || quickstart !== null) && <div className="overview-empty-actions">{write}{quickstart}</div>}
      </div>
    </ModuleFrame>
  )
}

/** A still picture of the graph an import builds: sources (squares) cite into memories (dots). Decorative. */
const PREVIEW_FILES: readonly (readonly [number, number])[] = [[40, 36], [40, 84], [40, 132]]
const PREVIEW_FACTS: readonly (readonly [number, number])[] = [[150, 28], [150, 64], [150, 100], [150, 136]]
const PREVIEW_MEMORIES: readonly (readonly [number, number])[] = [[262, 46], [262, 92], [262, 126]]
const PREVIEW_LINKS: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 0, 0], [0, 1, 1, 0], [1, 1, 1, 1], [1, 2, 2, 1], [2, 2, 2, 2], [2, 3, 3, 2],
]
function PreviewGraph() {
  return (
    <svg className="overview-preview" viewBox="0 0 300 164" role="presentation" aria-hidden="true">
      {PREVIEW_LINKS.map(([file, fact, factFrom, memory]) => (
        <g key={`${file}-${fact}-${memory}`} className="overview-preview-link">
          <line x1={PREVIEW_FILES[file]![0] + 7} y1={PREVIEW_FILES[file]![1]} x2={PREVIEW_FACTS[fact]![0] - 14} y2={PREVIEW_FACTS[fact]![1]} />
          <line x1={PREVIEW_FACTS[factFrom]![0] + 14} y1={PREVIEW_FACTS[factFrom]![1]} x2={PREVIEW_MEMORIES[memory]![0] - 6} y2={PREVIEW_MEMORIES[memory]![1]} />
        </g>
      ))}
      {PREVIEW_FILES.map(([x, y]) => <rect key={`f${y}`} className="overview-preview-file" x={x - 7} y={y - 7} width={14} height={14} />)}
      {PREVIEW_FACTS.map(([x, y]) => <rect key={`k${y}`} className="overview-preview-fact" x={x - 14} y={y - 3} width={28} height={6} />)}
      {PREVIEW_MEMORIES.map(([x, y]) => <circle key={`m${y}`} className="overview-preview-memory" cx={x} cy={y} r={6} />)}
    </svg>
  )
}
