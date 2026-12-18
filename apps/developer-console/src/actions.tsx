/**
 * 删除和处理进度在界面上共用的几样东西：这个人能做什么、两步确认的面板、结果播报区、详情里的文件操作。
 */
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"

import type { Api, Capability, EntryProcessing, WriteStatus } from "./api.ts"
import type { Permissions } from "./deletion.ts"
import { lookup, useI18n, type MessageKey } from "./i18n.ts"
import { canReprocess } from "./processing.ts"
import type { Entry } from "./space-data.ts"
import { CONFIRM_GUARD_MS, useErrorText } from "./ui.tsx"

/** 会话的有效能力，进页面读一次。读不到（旧部署、网络）时是 `undefined`：界面不拦，交给服务端判。 */
export function useCapabilities(api: Api): readonly Capability[] | undefined {
  const [capabilities, setCapabilities] = useState<readonly Capability[] | undefined>(undefined)
  useEffect(() => {
    let live = true
    api.whoami().then((whoami) => { if (live) setCapabilities(whoami.effective_capabilities) }, () => undefined)
    return () => { live = false }
  }, [api])
  return capabilities
}

/**
 * 两步确认的面板：先说清楚要做什么、影响几个、能不能撤销，再点写明动作的按钮。和 `ConfirmButton` 一样管焦点：
 * 打开时落到确认按钮（要输入名称时落到输入框），取消或做完回到打开它的按钮，Esc 取消；刚打开的一小会儿里的点击
 * 不算（按住回车时键盘会连发）。
 */
export function ConfirmPanel({ title, children, confirmLabel, danger = false, onConfirm, onCancel, returnTo, typeToConfirm, typeLabel }: {
  readonly title: string
  readonly children?: ReactNode
  readonly confirmLabel: string
  readonly danger?: boolean
  readonly onConfirm: () => Promise<void> | void
  readonly onCancel: () => void
  /** 关掉之后焦点回到哪里。给函数时在关掉那一刻才问（做完之后那个按钮可能已经不该再拿焦点）。 */
  readonly returnTo?: HTMLElement | null | undefined | (() => HTMLElement | null | undefined)
  /** 要先原样输入这段文字才能确认（删 Space 时输入它的名称）。 */
  readonly typeToConfirm?: string
  readonly typeLabel?: string
}) {
  const { t } = useI18n()
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const confirm = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const openedAt = useRef(Date.now())
  const id = useId()
  useLayoutEffect(() => {
    if (typeToConfirm === undefined) confirm.current?.focus()
    else input.current?.focus()
  }, [typeToConfirm])
  const back = useRef(returnTo)
  back.current = returnTo
  // 关掉时把焦点还回去；那个按钮已经不在了（比如选中的行删掉了）就交给正文。
  useLayoutEffect(() => () => {
    const target = typeof back.current === "function" ? back.current() : back.current
    if (target?.isConnected === true) target.focus()
    else document.getElementById("main")?.focus()
  }, [])
  const matches = typeToConfirm === undefined || typed === typeToConfirm
  const run = async () => {
    if (Date.now() - openedAt.current < CONFIRM_GUARD_MS || !matches) return
    setBusy(true)
    try {
      await onConfirm()
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      className={danger ? "confirm-panel confirm-panel-danger" : "confirm-panel"} role="group" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}
      onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.stopPropagation(); onCancel() } }}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      <div id={`${id}-body`} className="confirm-panel-body">{children}</div>
      {typeToConfirm !== undefined && (
        <label className="field">
          <span>{typeLabel}</span>
          <input
            ref={input} value={typed} autoComplete="off" spellCheck={false} disabled={busy}
            onChange={(event) => { setTyped(event.target.value) }}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void run() } }}
          />
        </label>
      )}
      <div className="row">
        <button ref={confirm} type="button" className={`button ${danger ? "button-danger" : "button-primary"}`} disabled={busy || !matches} onClick={() => { void run() }}>
          {confirmLabel}
        </button>
        <button type="button" className="button button-quiet" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </section>
  )
}

/** 一条结果：说了什么，能不能撤销。 */
export type Notice = {
  readonly text: string
  readonly tone?: "info" | "error"
  readonly undo?: () => Promise<void>
  /** A named next step after the text, e.g. `<NextLink href="/files">Open files</NextLink>`. */
  readonly next?: ReactNode
}

/**
 * 页面底部的播报区：始终挂在页面上（读屏只念后来放进去的内容），带撤销按钮的那条出现时焦点落到撤销上——
 * 刚才按的按钮跟着选中的行一起没了，焦点不能掉回 `<body>`。不碰它时十二秒后自己收起。
 */
export function NoticeBar({ notice, onClose }: { readonly notice: Notice | undefined; readonly onClose: () => void }) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const [state, setState] = useState<"idle" | "undoing" | "undone" | "failed">("idle")
  const [failure, setFailure] = useState("")
  const undo = useRef<HTMLButtonElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setState("idle")
    setFailure("")
    if (notice?.undo !== undefined) undo.current?.focus()
  }, [notice])
  useEffect(() => {
    if (notice === undefined || state === "undoing") return
    const timer = setTimeout(() => { if (!(bar.current?.contains(document.activeElement) ?? false)) onClose() }, 12_000)
    return () => { clearTimeout(timer) }
  }, [notice, state, onClose])
  const runUndo = async () => {
    if (notice?.undo === undefined) return
    setState("undoing")
    try {
      await notice.undo()
      setState("undone")
    } catch (caught) {
      setFailure(errorText(caught))
      setState("failed")
    }
  }
  const text = notice === undefined ? "" : state === "undoing" ? t("notice.undoing") : state === "undone" ? t("notice.undone") : state === "failed" ? failure : notice.text
  return (
    <div className="notice-region" role="status" aria-live="polite" aria-atomic="true">
      {notice !== undefined && (
        <div ref={bar} className={notice.tone === "error" || state === "failed" ? "notice notice-error" : "notice"}>
          <span>{text}</span>
          {notice.next !== undefined && state === "idle" && notice.next}
          {notice.undo !== undefined && state === "idle" && (
            <button ref={undo} type="button" className="button button-small button-quiet" onClick={() => { void runUndo() }}>{t("notice.undo")}</button>
          )}
          {/* Close is a text button: only Refresh may be an icon. */}
          <button type="button" className="button-link notice-close" onClick={onClose}>{t("common.close")}</button>
        </div>
      )}
    </div>
  )
}

/** 一个进行中的长操作：做到第几个。 */
export function ProgressNote({ label, done, total }: { readonly label: string; readonly done: number; readonly total: number }) {
  const percent = total === 0 ? 0 : Math.round((done / total) * 100)
  return (
    <div className="op-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      <span className="small">{label}</span>
      <span className="op-progress-bar" aria-hidden="true"><i style={{ width: `${String(percent)}%` }} /></span>
    </div>
  )
}

/** 数据页给详情面板的操作：没有它（概览页）时详情只显示进度，不给删除和重试。 */
export type DataActions = {
  readonly api: Api
  readonly permissions: Permissions
  readonly deleteEntry: (entry: Entry, trigger: HTMLElement | null) => void
  /** 重新处理之后让进度条重新开始轮询。 */
  readonly onReprocessed: () => void
  /**
   * Opens a text file in the Files page's editor. Absent where the console cannot read or write file contents (a Cloud
   * session, `Edition.fileWrites`): the card then offers no Edit at all. `reason` disables it for the file at `path` (no
   * `knowledge:write`, a viewer, a file outside the caller's write root); `editable` says from the list's type and size
   * whether the file is text the editor can keep intact.
   */
  readonly edit?: {
    readonly reason: (path: string) => MessageKey | undefined
    readonly open: (entry: Entry) => void
    readonly editable: (file: { readonly media_type: string; readonly size: number }) => boolean
  }
  /** Opens a file's contents (at `version`, else the current one) read-only. Absent where the console cannot read them (`Edition.fileReads`). */
  readonly preview?: { readonly open: (entry: Entry, version?: string) => void }
}

export const DataActionsContext = createContext<DataActions | undefined>(undefined)

const ENRICHMENT_STEPS = ["relations", "classification", "summary", "memory"] as const

/** How processing of the current version ended, where the Status row alone does not say it (a failure is said in its own note). */
const RESULT_LABEL: Readonly<Partial<Record<EntryProcessing["status"], MessageKey>>> = {
  no_recallable_content: "processing.result.no_recallable_content",
  discarded: "processing.result.discarded",
}

/**
 * What the latest version's processing record adds to the card's Status row (design 01): which attempt this is, and
 * the background steps that did not finish. Nothing when there is nothing to add: the state itself is in the Status row.
 */
function WriteStatusLine({ status }: { readonly status: WriteStatus }) {
  const { t } = useI18n()
  const unfinished = ENRICHMENT_STEPS.filter((step) => {
    const value = status.enrichments?.[step]
    return value === "failed" || value === "parked" || value === "skipped"
  })
  const degraded = status.degraded && unfinished.length > 0
  if (status.attempt <= 1 && !degraded) return null
  return (
    <p className="muted small write-status" data-state={status.state}>
      {status.attempt > 1 && <span>{t("writeStatus.attempt", { n: status.attempt })}</span>}
      {status.attempt > 1 && degraded && <span> · </span>}
      {degraded && <span>{t("writeStatus.degraded", { steps: unfinished.map((step) => t(`writeStatus.step.${step}`)).join(", ") })}</span>}
    </p>
  )
}

/**
 * The processing record of one file's latest version, read when its card opens (`api.processing`), to tell queued
 * from parsing and to see whether memories are still being extracted. `undefined` until read, where it cannot be read,
 * and where there is no API to read it with (a card without file actions). `reset` forgets it after a reprocess.
 */
export function useEntryProcessing(api: Api | undefined, entry: Entry | undefined): { readonly processing: EntryProcessing | undefined; readonly reset: () => void } {
  const [processing, setProcessing] = useState<EntryProcessing | undefined>(undefined)
  const [round, setRound] = useState(0)
  const id = entry?.id
  const state = entry?.knowledge.state
  useEffect(() => {
    setProcessing(undefined)
    if (api === undefined || id === undefined) return
    let live = true
    api.processing(id).then((result) => { if (live) setProcessing(result) }, () => undefined)
    return () => { live = false }
  }, [api, id, state, round])
  const reset = useCallback(() => { setRound((value) => value + 1) }, [])
  return { processing, reset }
}

/** Whether a failed file can be helped by reprocessing: the version failed (not discarded) and the failure is not one the same bytes fail on again. */
export function reprocessable(entry: Entry, processing: EntryProcessing | undefined): boolean {
  if (!canReprocess(processing, entry.knowledge.state)) return false
  const code = processing?.error?.code ?? entry.knowledge.error?.code
  return code === undefined || canReprocess(code)
}

/**
 * The actions under a file's card: Edit (where the console can write files), Reprocess (only for a failure a second
 * try can fix), Move to trash; and what the processing record adds to the Status row: the attempt, the background steps
 * that did not finish, how processing ended and why no facts were taken. The state itself is the card's Status row
 * (`Detail`), drawn once. `inPreview`: the card is beside the preview of this file, so it offers no Preview button.
 */
export function FileActions({ entry, processing, onReprocessing, inPreview = false }: {
  readonly entry: Entry
  readonly processing: EntryProcessing | undefined
  /** Called once a reprocess was accepted: the card reads the processing record again. */
  readonly onReprocessing?: () => void
  readonly inPreview?: boolean
}) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const actions = useContext(DataActionsContext)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => { setMessage("") }, [entry.id])
  const editReason = actions?.edit === undefined || entry.file === null ? undefined : actions.edit.reason(entry.file.path)
  const retry = async () => {
    if (actions === undefined) return
    setBusy(true)
    setMessage("")
    try {
      await actions.api.reprocess(entry.id)
      onReprocessing?.()
      setMessage(t("stage.reprocessing"))
      actions.onReprocessed()
    } catch (caught) {
      setMessage(errorText(caught))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {processing !== undefined && RESULT_LABEL[processing.status] !== undefined && (
        <p className="muted small" data-result={processing.status}>{t("processing.result")}: {t(RESULT_LABEL[processing.status] as MessageKey)}</p>
      )}
      {processing?.memory?.state === "skipped" && processing.memory.reason !== undefined && (
        <p className="muted small">{t("kn.d.memorySkipped", { reason: lookup(language, `kn.skip.${processing.memory.reason}`, processing.memory.reason) })}</p>
      )}
      {processing?.write_status !== undefined && <WriteStatusLine status={processing.write_status} />}
      {actions !== undefined && (
        <div className="detail-actions">
          {actions.preview !== undefined && !inPreview && (
            <button type="button" className="button button-small button-quiet" data-preview-open="" onClick={() => { actions.preview?.open(entry) }}>
              {t("preview.open")}
            </button>
          )}
          {actions.edit !== undefined && entry.file !== null && actions.edit.editable(entry.file) && (
            <button
              type="button" className="button button-small button-quiet" disabled={editReason !== undefined}
              aria-describedby={editReason === undefined ? undefined : "detail-edit-perm"}
              onClick={() => { actions.edit?.open(entry) }}
            >
              {t("files.edit")}
            </button>
          )}
          {reprocessable(entry, processing) && (
            <button type="button" className="button button-small button-quiet" disabled={busy || actions.permissions.trash !== undefined} onClick={() => { void retry() }}>
              {t("stage.reprocess")}
            </button>
          )}
          <button
            ref={trigger} type="button" className="button button-small button-quiet" disabled={actions.permissions.trash !== undefined}
            aria-describedby={actions.permissions.trash === undefined ? undefined : "detail-perm"}
            onClick={() => { actions.deleteEntry(entry, trigger.current) }}
          >
            {t("delete.toTrash")}
          </button>
          {actions.permissions.trash !== undefined && <p id="detail-perm" className="muted small">{t(actions.permissions.trash)}</p>}
          {editReason !== undefined && editReason !== actions.permissions.trash && <p id="detail-edit-perm" className="muted small">{t(editReason)}</p>}
        </div>
      )}
      {message !== "" && <p className="small" role="status">{message}</p>}
    </>
  )
}
