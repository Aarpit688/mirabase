/**
 * 删除和处理进度在界面上共用的几样东西：这个人能做什么、两步确认的面板、结果播报区、详情里的文件操作。
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"

import type { Api, Capability } from "./api.ts"
import { useI18n } from "./i18n.ts"
import { CONFIRM_GUARD_MS, useErrorText } from "./ui.tsx"
import { isComposing } from "./x/composing.ts"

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
export function ConfirmPanel({ title, children, confirmLabel, danger = false, onConfirm, onCancel, returnTo, typeToConfirm, typeLabel, focusCancel = false }: {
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
  /** The focus starts on Cancel: for a step that cannot be undone, Enter must not be the destructive answer. */
  readonly focusCancel?: boolean
}) {
  const { t } = useI18n()
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const confirm = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const openedAt = useRef(Date.now())
  const id = useId()
  useLayoutEffect(() => {
    if (typeToConfirm !== undefined) input.current?.focus()
    else if (focusCancel) cancel.current?.focus()
    else confirm.current?.focus()
  }, [typeToConfirm, focusCancel])
  const back = useRef(returnTo)
  back.current = returnTo
  // 关掉时把焦点还回去；那个按钮已经不在了（比如选中的行删掉了）就交给正文。
  // What the panel stood in place of (a bar and its buttons) is drawn in this same commit, after this clean-up: a
  // function is asked once more when that is done, unless something took the focus meanwhile.
  useLayoutEffect(() => () => {
    const targetNow = () => (typeof back.current === "function" ? back.current() : back.current)
    const target = targetNow()
    if (target?.isConnected === true) { target.focus(); return }
    const main = document.getElementById("main")
    main?.focus()
    if (typeof back.current !== "function") return
    queueMicrotask(() => {
      const at = document.activeElement
      if (at !== null && at !== document.body && at !== main) return
      const late = targetNow()
      if (late?.isConnected === true) late.focus()
    })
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
      onKeyDown={(event) => { if (event.key === "Escape" && !busy && !isComposing(event)) { event.stopPropagation(); onCancel() } }}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      <div id={`${id}-body`} className="confirm-panel-body">{children}</div>
      {typeToConfirm !== undefined && (
        <label className="field">
          <span>{typeLabel}</span>
          <input
            ref={input} value={typed} autoComplete="off" spellCheck={false} disabled={busy}
            onChange={(event) => { setTyped(event.target.value) }}
            onKeyDown={(event) => { if (event.key === "Enter" && !isComposing(event)) { event.preventDefault(); void run() } }}
          />
        </label>
      )}
      <div className="row">
        <button ref={confirm} type="button" className={`button ${danger ? "button-danger" : "button-primary"}`} disabled={busy || !matches} onClick={() => { void run() }}>
          {confirmLabel}
        </button>
        <button ref={cancel} type="button" className="button button-quiet" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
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
