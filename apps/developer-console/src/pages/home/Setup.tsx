/**
 * Get started: the three steps of a new Space, in Home's main column. Add content (upload files, write a note, or let
 * an agent write), ask a question, connect an agent. Where this console adds no content the agent is what adds it, so
 * connecting one comes first, then its first file, then the question. A step that is done collapses to one line with
 * a check; at three of three Home changes to its returning layout (`onDone`).
 *
 * The ticks are derived from the Space: a file exists; a question was answered here (kept in this browser); an agent
 * is connected or an API key has been used. An edition that knows better (the account's milestones) wraps this
 * component and passes `done` (files, question, agent: in this order whichever step comes first).
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react"

import { edition } from "#edition"
import { readAllKeys, type Api } from "../../api.ts"
import type { HomeSetupProps } from "../../edition/types.ts"
import { formatNumber, useI18n, useStrings } from "../../i18n.ts"
import { browserStorage } from "../../mcp-toolsets.ts"
import { FILE_STATE_LABEL, fileStateOf, nextDelay, POLL_START_MS } from "../../processing.ts"
import { placeHref } from "../../routes.ts"
import { useDropZone, writeReason } from "../../shell/drop.ts"
import { queueUpload, useUploadQueue } from "../../shell/upload-store.ts"
import type { Entry } from "../../space-data.ts"
import { useSpaces } from "../../space-store.ts"
import { saveText } from "../../text-edit.ts"
import { useErrorText } from "../../ui.tsx"
import { useMayLeave } from "../../unsaved.ts"
import { isExists } from "../../upload.ts"
import { isComposing } from "../../x/composing.ts"
import { LeaveQuestion } from "../../x/LeaveQuestion.tsx"
import { onLinkClick, recordHref } from "../../x/open.ts"
import { shownPath } from "../../x/paths.ts"
import { RadioGroup } from "../../x/RadioGroup.tsx"
import { StageMeter } from "../../x/StageMeter.tsx"
import { useCaps } from "../../x/use-caps.ts"
import { Ask } from "./Ask.tsx"
import { HOME_STRINGS } from "./strings.ts"

export type SetupDone = readonly [boolean, boolean, boolean]
type Way = "upload" | "note" | "agent"
type Store = Pick<Storage, "getItem" | "setItem">

const askedKey = (principalId: string, spaceId: string): string => `mirabase-console-home-asked:${principalId}:${spaceId}`

/** Whether a question was answered in this Space from this browser (the second step's tick). */
export function readAsked(storage: Store | undefined, principalId: string, spaceId: string): boolean {
  try { return storage?.getItem(askedKey(principalId, spaceId)) === "1" } catch { return false }
}

export function rememberAsked(storage: Store | undefined, principalId: string, spaceId: string): void {
  try { storage?.setItem(askedKey(principalId, spaceId), "1") } catch { /* Not kept: the step is asked again on the next visit. */ }
}

/**
 * The name of a note written on Home: `/notes/note-2026-12-23-1042.md`, by the person's clock; under `root`, the
 * folder their writes are limited to in this Space, when there is one.
 */
export function notePath(now: Date, again = false, root = "/"): string {
  const two = (value: number): string => String(value).padStart(2, "0")
  const stamp = `${String(now.getFullYear())}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${again ? two(now.getSeconds()) : ""}`
  return `${root.replace(/\/+$/u, "")}/notes/note-${stamp}.md`
}

const STEP_OF: Readonly<Record<Entry["knowledge"]["state"], 0 | 1 | 2 | 3>> = { readable: 1, searchable: 2, indexed: 3, failed: 0 }

/** Whether search finds a file already: a question can be asked. */
const findable = (entry: Entry): boolean => entry.knowledge.state === "searchable" || entry.knowledge.state === "indexed"

type Files = { readonly state: "loading" } | { readonly state: "failed"; readonly error: string } | { readonly state: "ready"; readonly entries: readonly Entry[]; readonly more: boolean }

/** The files of the Space, read again while one of them is still being processed or an upload is on its way. */
function useFiles(api: Pick<Api, "more">, spaceId: string | undefined, uploading: boolean, tick: number): Files {
  const errorText = useErrorText()
  const [files, setFiles] = useState<{ readonly for: string | undefined; readonly files: Files }>({ for: spaceId, files: { state: "loading" } })
  if (files.for !== spaceId) setFiles({ for: spaceId, files: { state: "loading" } })
  useEffect(() => {
    if (spaceId === undefined) return undefined
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let delay = POLL_START_MS
    let seen = ""
    const read = () => {
      api.more("entries", spaceId, undefined, 1).then((batch) => {
        if (stopped) return
        setFiles({ for: spaceId, files: { state: "ready", entries: batch.items, more: batch.next !== undefined } })
        const now = batch.items.map((entry) => `${entry.id}:${entry.knowledge.state}`).join(",")
        const busy = uploading || batch.items.some((entry) => entry.knowledge.state === "readable" || entry.knowledge.state === "searchable")
        delay = nextDelay(delay, now !== seen)
        seen = now
        // A Space that waits for its first file is read slowly, so a file an agent writes shows without a reload.
        timer = setTimeout(read, busy ? delay : 15_000)
      }, (caught: unknown) => {
        if (!stopped) setFiles((before) => (before.for === spaceId && before.files.state === "ready" ? before : { for: spaceId, files: { state: "failed", error: errorText(caught) } }))
      })
    }
    read()
    const visible = () => { if (!document.hidden) { clearTimeout(timer); read() } }
    document.addEventListener("visibilitychange", visible)
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", visible) }
  }, [api, spaceId, uploading, tick, errorText])
  return files.for === spaceId ? files.files : { state: "loading" }
}

/** An agent is connected (an active MCP connection) or an API key has made a request. Unknown and unreadable count as no. */
function useConnected(api: Pick<Api, "mcpConnections" | "listKeys">, enabled: boolean): boolean | undefined {
  const [found, setFound] = useState<boolean | undefined>(undefined)
  useEffect(() => {
    if (!enabled) return undefined
    let stopped = false
    const read = () => {
      void Promise.all([
        api.mcpConnections().then((page) => page.data.some((connection) => connection.status === "active"), () => false),
        readAllKeys(api).then((keys) => keys.some((key) => key.revoked_at === undefined && key.last_used_at !== undefined), () => false),
      ]).then(([connection, key]) => { if (!stopped) setFound(connection || key) })
    }
    read()
    const visible = () => { if (!document.hidden) read() }
    document.addEventListener("visibilitychange", visible)
    return () => { stopped = true; document.removeEventListener("visibilitychange", visible) }
  }, [api, enabled])
  return enabled ? found : undefined
}

function Step({ n, title, done, open = !done, waiting, side, children }: {
  readonly n: number
  readonly title: string
  readonly done: boolean
  /** Whether the step's body is drawn; a done step is one line unless something in it is still going on. */
  readonly open?: boolean
  /** A later step whose turn has not come: its number is quiet. */
  readonly waiting: boolean
  /** What stands at the right of the title: the ways of step 1, the link of step 3, the result of a done step. */
  readonly side?: ReactNode
  readonly children?: ReactNode
}) {
  const s = useStrings(HOME_STRINGS)
  const id = useId()
  return (
    <li className="x-home-step" data-done={done ? "true" : undefined} data-waiting={waiting ? "true" : undefined} data-step={n} aria-labelledby={id}>
      <span className="x-home-step-n" aria-hidden="true">{done ? <i className="x-icon" data-icon="check" data-size="10" /> : n}</span>
      <div className="x-home-step-body">
        <div className="x-home-step-head">
          <h3 id={id}>{title}{done && <span className="visually-hidden"> · {s("home.setup.stepDone")}</span>}</h3>
          {side}
        </div>
        {open && children}
      </div>
    </li>
  )
}

export function Setup({ api, session, spaceId, start, onProgress, onDone, done: given }: HomeSetupProps & { readonly done?: SetupDone | undefined }) {
  const { t, language } = useI18n()
  const s = useStrings(HOME_STRINGS)
  const errorText = useErrorText()
  const space = useSpaces(api).spaces?.find((item) => item.id === spaceId)
  const caps = useCaps(api, session, space)
  // Where the person's files land: the top of the Space, or the folder their writes are limited to.
  const folder = space?.write_root ?? "/"
  const refusal = writeReason(caps.fileAdds, caps.known ? [...caps.granted] : undefined, space, folder)
  const local = edition.name === "local"
  const queue = useUploadQueue()
  const sending = queue.items.filter((item) => item.target.spaceId === spaceId && (item.state === "waiting" || item.state === "sending"))
  const [tick, setTick] = useState(0)
  const files = useFiles(api, spaceId, sending.length > 0, tick + queue.items.filter((item) => item.state === "done").length)
  const connected = useConnected(api, given === undefined)
  const storage = browserStorage()
  const [asked, setAsked] = useState(() => spaceId !== undefined && readAsked(storage, session.principal_id, spaceId))
  // An answer that came back on this visit stays on screen after its step is ticked.
  const [answered, setAnswered] = useState(false)
  useEffect(() => { setAsked(spaceId !== undefined && readAsked(browserStorage(), session.principal_id, spaceId)) }, [session.principal_id, spaceId])

  const entries = files.state === "ready" ? files.entries : []
  const known = given !== undefined || (files.state !== "loading" && connected !== undefined)
  const ticks: SetupDone = given ?? [entries.length > 0, asked, connected === true]
  const count = ticks.filter(Boolean).length as 0 | 1 | 2 | 3

  // Home's bar and its change of layout: told once the ticks are known, and on every change after that.
  const told = useRef<number | undefined>(undefined)
  const report = useRef({ onProgress, onDone })
  report.current = { onProgress, onDone }
  useEffect(() => {
    if (!known || told.current === count) return
    told.current = count
    report.current.onProgress(count)
    if (count === 3) report.current.onDone()
  }, [known, count])

  // ---- Step 1: the three ways to add content ----
  const [way, setWay] = useState<Way>("upload")
  const picker = useRef<HTMLInputElement>(null)
  const uploadButton = useRef<HTMLButtonElement>(null)
  const askField = useRef<HTMLInputElement>(null)
  const connectLink = useRef<HTMLAnchorElement>(null)
  const [dropNote, setDropNote] = useState<string | undefined>(undefined)
  const mayAdd = refusal === undefined && spaceId !== undefined
  const add = useCallback((chosen: readonly File[], folders = 0) => {
    setDropNote(folders > 0 ? "folders" : undefined)
    if (spaceId !== undefined && chosen.length > 0) queueUpload(chosen, { spaceId, folder })
  }, [spaceId, folder])
  const drop = useDropZone(mayAdd, folder, (dropped, _folder, folders) => { add(dropped, folders) }, () => { setDropNote("refused") })

  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [noteError, setNoteError] = useState<string | undefined>(undefined)
  useMayLeave(() => note.trim() !== "")
  const saveNote = async () => {
    if (spaceId === undefined || saving || note.trim() === "") return
    setSaving(true)
    setNoteError(undefined)
    try {
      const now = new Date()
      try {
        await saveText(api, spaceId, notePath(now, false, folder), note, undefined)
      } catch (caught) {
        // A note saved in the same minute holds the name: the seconds make this one's.
        if (!isExists(caught)) throw caught
        await saveText(api, spaceId, notePath(now, true, folder), note, undefined)
      }
      setNote("")
      setTick((n) => n + 1)
    } catch (caught) {
      setNoteError(errorText(caught))
    } finally {
      setSaving(false)
    }
  }

  // `?start=`: the step's own control takes the focus, once it is drawn.
  const started = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (start === undefined || !known || started.current === start) return
    started.current = start
    // Where the console adds nothing, content comes through an agent: that is the step.
    const target = start === "add" ? uploadButton.current ?? connectLink.current : start === "ask" ? askField.current : connectLink.current
    target?.scrollIntoView?.({ block: "center" })
    target?.focus()
  }, [start, known])

  if (spaceId === undefined) return null
  const number = (n: number): string => formatNumber(n, language)
  const firstReady = entries.some(findable)
  const newest = [...entries].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 3)
  const busy = sending.length > 0 || entries.some((entry) => entry.knowledge.state === "readable" || entry.knowledge.state === "searchable")
  const connectHref = placeHref("agents.connect")
  // An edition that adds no content here never offers to: its files come through an agent, so that is where it starts.
  const agentsOnly = !caps.fileAdds
  const order: readonly (keyof typeof done)[] = agentsOnly ? ["connect", "content", "ask"] : ["content", "ask", "connect"]
  const done = { content: ticks[0], ask: ticks[1], connect: ticks[2] }
  const next = order.find((step) => !done[step])
  const place = (step: keyof typeof done) => ({ n: order.indexOf(step) + 1, done: done[step], waiting: !done[step] && step !== next })
  const connectLinkOf = (className: string) => (
    <a ref={connectLink} className={className} data-primary={className === "x-button" ? "true" : undefined} href={connectHref} onClick={onLinkClick}>{s("home.setup.connectLink")}</a>
  )

  const content = (
    <Step
      key="content" {...place("content")} waiting={agentsOnly && place("content").waiting} title={s(agentsOnly ? "home.setup.agent" : "home.setup.add")} open={!ticks[0] || busy}
      side={ticks[0]
        ? <span className="x-home-step-result">{s("home.setup.files", { n: files.state === "ready" && files.more ? `${number(entries.length)}+` : number(entries.length) })}</span>
        : agentsOnly
          ? ticks[2] && <span className="x-home-step-result" role="status">{s("home.setup.agentWait")}</span>
          : (
            <RadioGroup<Way>
              label={s("home.setup.how")} value={way} onChange={setWay}
              options={[
                { id: "upload", label: t("x.uploadFiles") }, { id: "note", label: s("home.setup.note") },
                ...(local ? [{ id: "agent" as const, label: s("home.setup.agent") }] : []),
              ]}
            />
          )}
    >
      {files.state === "failed" && (
        <p className="x-home-state" role="alert">
          <span>{s("home.error")} {files.error}</span>
          <button type="button" className="x-button" data-size="small" onClick={() => { setTick((n) => n + 1) }}>{t("common.retry")}</button>
        </p>
      )}
      {!ticks[0] && agentsOnly && <p className="x-home-step-text">{s("home.setup.agentBody")}</p>}
      {!ticks[0] && !agentsOnly && way === "upload" && (
        <div className="x-home-drop" data-over={drop.over !== undefined ? "true" : undefined} {...drop.handlers}>
          <p className="x-home-drop-title">{t("x.dropFiles")}</p>
          <input
            ref={picker} type="file" multiple hidden tabIndex={-1} aria-hidden="true"
            onChange={(event) => { add(Array.from(event.target.files ?? [])); event.target.value = "" }}
          />
          <button ref={uploadButton} type="button" className="x-button" data-primary="true" disabled={!mayAdd} onClick={() => { picker.current?.click() }}>
            <i className="x-icon" data-icon="upload" data-size="12" aria-hidden="true" />{t("x.uploadFiles")}
          </button>
          <p className="x-home-drop-note" role={dropNote === undefined ? undefined : "status"}>
            {refusal !== undefined ? t(refusal) : dropNote === "folders" ? s("home.setup.folders") : s("home.setup.formats")}
          </p>
        </div>
      )}
      {!ticks[0] && !agentsOnly && way === "note" && (
        <form className="x-home-note" onSubmit={(event) => { event.preventDefault(); void saveNote() }}>
          <label className="visually-hidden" htmlFor="x-home-note">{s("home.setup.noteLabel")}</label>
          <textarea
            id="x-home-note" rows={6} value={note} disabled={!mayAdd || saving} maxLength={200_000}
            onChange={(event) => { setNote(event.target.value) }}
            onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !isComposing(event)) { event.preventDefault(); void saveNote() } }}
          />
          <div className="x-home-note-foot">
            <LeaveQuestion />
            {refusal !== undefined ? <span className="x-home-drop-note">{t(refusal)}</span> : (
              <span className="x-home-note-error" role={noteError === undefined ? undefined : "alert"}>
                {noteError === undefined ? "" : `${s("home.setup.noteFailed")} ${noteError}`}
              </span>
            )}
            <button type="submit" className="x-button" data-primary="true" disabled={!mayAdd || saving || note.trim() === ""} aria-busy={saving}>{s("home.setup.saveNote")}</button>
          </div>
        </form>
      )}
      {!ticks[0] && !agentsOnly && way === "agent" && (
        <p className="x-home-step-text">
          <span>{s("home.setup.agentBody")}</span>
          <a className="x-link" href={connectHref} onClick={onLinkClick}>{s("home.setup.connectLink")}</a>
        </p>
      )}
      {(sending.length > 0 || newest.length > 0) && (
        <ul className="x-home-setup-files">
          {sending.slice(0, 3).map((item) => (
            <li key={item.id}>
              <i className="x-icon" data-icon="file" aria-hidden="true" />
              <span className="x-mono">{item.file.name}</span>
              <StageMeter step={0} label={t("proc.queued")} />
            </li>
          ))}
          {newest.map((entry) => (
            <li key={entry.id}>
              <i className="x-icon" data-icon="file" aria-hidden="true" />
              <a className="x-mono" href={recordHref({ kind: "file", id: entry.id }, spaceId)} onClick={onLinkClick}>{shownPath(entry.file?.path ?? entry.title)}</a>
              <StageMeter step={STEP_OF[entry.knowledge.state]} failed={entry.knowledge.state === "failed"} label={t(FILE_STATE_LABEL[fileStateOf({ entry: entry.knowledge.state })])} />
            </li>
          ))}
        </ul>
      )}
    </Step>
  )
  const question = (
    <Step key="ask" {...place("ask")} title={s("home.setup.ask")} open={!ticks[1] || answered}>
      <Ask
        api={api} spaceId={spaceId} step inputRef={askField}
        waiting={firstReady ? undefined : s("home.setup.askWait")}
        onAsked={() => { rememberAsked(browserStorage(), session.principal_id, spaceId); setAnswered(true); setAsked(true) }}
      />
    </Step>
  )
  const agent = (
    <Step key="connect" {...place("connect")} title={s("home.setup.connect")} side={ticks[2] || agentsOnly ? undefined : connectLinkOf("x-link")}>
      <p className="x-home-step-text">{s("home.setup.connectBody")}</p>
      {agentsOnly && <p className="x-home-step-go">{connectLinkOf("x-button")}</p>}
    </Step>
  )
  const steps = { content, ask: question, connect: agent }

  return (
    <section className="x-home-block x-home-setup" aria-labelledby="x-home-setup" aria-busy={!known} data-testid="setup">
      <div className="x-home-head"><h2 id="x-home-setup" className="x-lab">{s("home.setup")}</h2></div>
      {count < 3 && <p className="x-home-lead">{s(agentsOnly ? "home.setup.leadAgents" : "home.setup.lead")}</p>}
      <ol className="x-home-steps">{order.map((step) => steps[step])}</ol>
    </section>
  )
}
