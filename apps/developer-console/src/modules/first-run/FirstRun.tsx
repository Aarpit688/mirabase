import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react"

import { edition } from "#edition"
import { agentPrompt } from "../../agent-prompt.ts"
import type { Api, Session, Space } from "../../api.ts"
import { StateMeter } from "../../board.tsx"
import { TrySaying } from "../../components/TrySaying.tsx"
import { issueAgentKey, keyNames, suggestKeyName, type IssuedForAgent } from "../../connect-agent.ts"
import { UploadList, useDropZone, useUploads } from "../../file-writes.tsx"
import { useI18n } from "../../i18n.ts"
import { keptRead, keptWrite } from "../../kept.ts"
import { navigateTo } from "../../nav.ts"
import { recordHref } from "../../overview-model.ts"
import type { Counts } from "../../processing.ts"
import type { KnowledgeState } from "../../space-data.ts"
import { ErrorNote, StatusLabel, useErrorText } from "../../ui.tsx"
import { useUnsavedWork } from "../../unsaved.ts"
import { PUT_MAX_BYTES, type Transport } from "../../upload.ts"
import { AskForm } from "../ask/AskBox.tsx"
import { ProcessingSummaryLine } from "../checklist/Checklist.tsx"
import { NextLink } from "../kit/AppLink.tsx"
import { ModuleFrame } from "../kit/ModuleFrame.tsx"
import {
  fileName, keyUsed, MEMORY_MAX_CHARS, questionFor, searchable, settled, START_PATHS, stateDelay, topicOf, type Added, type StartPath,
} from "./first-run.ts"

/** The agent's key expires after this many days where it is a key of the person (the engine has no agent-keys route). */
const PERSON_KEY_DAYS = 90
/** The question about what was just added is in the box: nothing else is offered beside it. */
const NO_SUGGESTIONS: readonly string[] = []
/** How often to look whether the agent used its key. */
const AGENT_POLL_MS = 4_000

export type FirstRunProps = {
  readonly api: Api
  readonly session: Session
  readonly space: Space
  /** Whether this console adds content itself (`addsContent`). Without it the block offers the agent only. */
  readonly adds: boolean
  readonly path: StartPath
  readonly onPath: (path: StartPath) => void
  /** The Space holds content that was not added in this block: an agent or the API wrote it. */
  readonly arrived: boolean
  /** The Space holds nothing yet. */
  readonly empty: boolean
  /** An agent connected to this account before. */
  readonly connected: boolean
  /** What the Space holds, by processing state. */
  readonly counts: Counts
  /** Something was added here: the page reads the Space again. */
  readonly onAdded: () => void
  /** A question was answered here. */
  readonly onAsked: () => void
  /** The first action in a path (not only opening its tab). */
  readonly onUse: (path: StartPath) => void
  /** Puts the block away; absent while the Space is empty, when it is the page's one next step. */
  readonly onClose: (() => void) | undefined
}

/**
 * How a person starts, in one block and with one solid button at a time. Two ways, one tab each: add content here (write
 * a memory or upload a file, then ask about it and get an answer with its source), or connect an agent (one prompt to
 * paste, with a key made for that agent in it). It is the first block of the Overview while the Space is empty, stays
 * for the visit once content arrives, so writing, waiting and asking happen in one place, and is where every empty page
 * points (`/?start=add`). Both paths stay mounted: changing the tab loses neither typed text nor an issued key.
 */
export function FirstRunModule(props: FirstRunProps) {
  const { adds, path, onPath, onClose } = props
  const { t } = useI18n()
  const id = useId()
  const shown = adds ? path : "agent"
  return (
    <ModuleFrame
      id="first-run" title={t("onboard.title")} className="first-run"
      action={onClose === undefined ? undefined : <button type="button" className="button button-link" onClick={onClose}>{t("common.close")}</button>}
    >
      {adds && (
        <div className="tabs first-run-paths" role="tablist" aria-label={t("start.paths")}>
          {START_PATHS.map((item) => (
            <button
              key={item} type="button" role="tab" id={`${id}-tab-${item}`} aria-controls={`${id}-${item}`} aria-selected={shown === item}
              onClick={() => { onPath(item) }}
            >
              {t(item === "console" ? "guide.add.title" : "guide.connect.title")}
            </button>
          ))}
        </div>
      )}
      {adds && (
        <div id={`${id}-console`} role="tabpanel" aria-labelledby={`${id}-tab-console`} hidden={shown !== "console"} data-path="console">
          <ConsolePath {...props} />
        </div>
      )}
      <div id={`${id}-agent`} {...(adds ? { role: "tabpanel", "aria-labelledby": `${id}-tab-agent` } : {})} hidden={shown !== "agent"} data-path="agent">
        <AgentPath {...props} />
      </div>
    </ModuleFrame>
  )
}

function Step({ title, state, children }: { readonly title: string; readonly state?: ReactNode; readonly children: ReactNode }) {
  return (
    <li>
      <div className="step">
        <div className="first-run-step-head"><h3>{title}</h3>{state}</div>
        {children}
      </div>
    </li>
  )
}

/** The processing state of what was just added, read until it is ready or failed. */
function useAddedState(api: Api, added: Added | undefined): KnowledgeState | undefined {
  const [found, setFound] = useState<{ readonly id: string; readonly state: KnowledgeState } | undefined>(undefined)
  const id = added?.id
  useEffect(() => {
    if (id === undefined) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let reads = 0
    const read = async () => {
      // Nothing is read while the tab is in the background; the next turn looks again.
      const state = document.hidden ? undefined : await api.processing(id).then((processing) => processing.knowledge_state, () => undefined)
      if (stopped) return
      if (state !== undefined) setFound({ id, state })
      if (settled(state)) return
      reads += 1
      timer = setTimeout(() => { void read() }, stateDelay(reads))
    }
    void read()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [api, id])
  return found !== undefined && found.id === id ? found.state : undefined
}

/** Write a memory or upload a file, then ask about it. */
function ConsolePath({ api, space, path, onPath, arrived, connected, counts, onAdded, onAsked, onUse }: FirstRunProps) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const id = useId()
  const [text, setText] = useState("")
  const [example, setExample] = useState(false)
  const [hint, setHint] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [added, setAdded] = useState<Added | undefined>(undefined)
  const [open, setOpen] = useState(true)
  const field = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const ask = useRef<HTMLDivElement>(null)
  const transport = useMemo((): Transport => ({ baseUrl: api.baseUrl, fetch: api.fetch }), [api])
  // Several files at once: the question is about the first one that was written.
  const awaited = useRef(false)
  const uploads = useUploads(transport, (item) => {
    const entryId = item.receipt?.entryId
    if (awaited.current && entryId !== undefined && entryId !== "") {
      awaited.current = false
      setAdded({ kind: "file", id: entryId, path: item.path })
      setOpen(false)
    }
    onAdded()
  }, edition.fileWrites ? undefined : PUT_MAX_BYTES)
  const send = (files: readonly File[]) => {
    if (files.length === 0) return
    awaited.current = true
    onUse("console")
    uploads.add(files, space.id, "/")
  }
  const drop = useDropZone(open, "/", send)
  const state = useAddedState(api, added)
  useUnsavedWork(text.trim() !== "" && !example, t("unsaved.leave"))

  const length = [...text.trim()].length
  const tooLong = length > MEMORY_MAX_CHARS
  const save = async () => {
    if (busy || tooLong) return
    if (text.trim() === "") {
      setHint(true)
      field.current?.focus()
      return
    }
    onUse("console")
    setBusy(true)
    setError("")
    try {
      const memory = await api.createMemory(space.id, text.trim())
      setAdded({ kind: "memory", id: memory.id, text: memory.text, example })
      setText("")
      setExample(false)
      setOpen(false)
      onAdded()
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setBusy(false)
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void save()
  }
  // Content came from an agent or the API while this waited: nothing has to be added here any more to ask.
  useEffect(() => {
    if (arrived && added === undefined && text.trim() === "" && !uploads.busy) setOpen(false)
    // Only when it arrives: the person may open the composer again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrived])
  // Once something is in, the next step is the question: the box takes focus, so Enter asks the one already in it.
  const askable = added?.id
  useEffect(() => {
    if (askable !== undefined && path === "console") ask.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true })
    // Only when something new was added, not when the tab changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askable])

  const troubled = uploads.items.some((item) => item.state === "failed" || item.state === "exists")
  const question = useMemo(() => (added === undefined ? undefined : questionFor(t, added)), [added, t])
  const ready = added === undefined ? arrived : added.kind === "memory" || searchable(state)
  return (
    <ol className="steps first-run-steps">
      <Step title={t("start.add.title")} state={open ? undefined : <StatusLabel tone="ok">{t("onboard.state.done")}</StatusLabel>}>
        {open && (
          <div className={drop.over === undefined ? "first-run-drop" : "first-run-drop is-dropping"} {...drop.handlers}>
            {drop.over !== undefined && <p className="drop-hint" aria-hidden="true">{t("files.drop", { folder: drop.over })}</p>}
            <form className="first-run-add" onSubmit={submit}>
              <label className="visually-hidden" htmlFor={`${id}-text`}>{t("start.memory.label")}</label>
              <textarea
                ref={field} id={`${id}-text`} className="first-run-text" rows={3} value={text} placeholder={t("start.memory.placeholder")} disabled={busy}
                aria-invalid={tooLong} aria-describedby={tooLong || hint ? `${id}-hint` : undefined}
                onChange={(event) => { setText(event.target.value); setExample(false); setHint(false); setError("") }}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                    event.preventDefault()
                    void save()
                  }
                }}
              />
              {tooLong && <p id={`${id}-hint`} className="field-error" role="alert">{t("start.memory.tooLong", { n: length, max: MEMORY_MAX_CHARS })}</p>}
              {hint && !tooLong && <p id={`${id}-hint`} className="muted small" role="status">{t("start.memory.empty")}</p>}
              <div className="row">
                <button type="submit" className="button button-primary" disabled={busy || tooLong} aria-busy={busy}>{t(busy ? "start.memory.saving" : "start.memory.save")}</button>
                <button type="button" className="button button-quiet" disabled={busy || uploads.busy} onClick={() => { picker.current?.click() }}>{t("files.upload")}</button>
                <button
                  type="button" className="button button-link" disabled={busy}
                  onClick={() => {
                    setText(t("start.example.text"))
                    setExample(true)
                    setHint(false)
                    field.current?.focus()
                  }}
                >
                  {t("start.example")}
                </button>
                <input
                  ref={picker} type="file" multiple hidden tabIndex={-1} aria-hidden="true"
                  onChange={(event) => {
                    const files = [...(event.target.files ?? [])]
                    event.target.value = ""
                    send(files)
                  }}
                />
              </div>
              <ErrorNote>{error}</ErrorNote>
            </form>
          </div>
        )}
        {(uploads.busy || troubled) && (
          <UploadList
            uploads={uploads} replaces={edition.fileWrites} next={false}
            onOpen={(item) => { if (item.receipt !== undefined) navigateTo(recordHref({ kind: "file", id: item.receipt.entryId })) }}
          />
        )}
        {!open && added !== undefined && <AddedLine added={added} state={state} counts={counts} onMore={() => { setOpen(true) }} />}
        {!open && added === undefined && (
          <div className="first-run-added">
            <p role="status">{t("start.arrived")}</p>
            <p className="first-run-added-links"><button type="button" className="button button-link" onClick={() => { setOpen(true) }}>{t("start.more")}</button></p>
          </div>
        )}
      </Step>
      <Step title={t("guide.ask.title")}>
        {added === undefined && !arrived
          ? <p className="muted">{t("start.ask.body")}</p>
          : (
            <div ref={ask}>
              <AskForm
                key={added?.id ?? "arrived"} api={api} spaceId={space.id} initial={question} {...(added === undefined ? {} : { suggestions: NO_SUGGESTIONS })}
                settling={added !== undefined} ready={ready} onAsked={onAsked} quiet={open}
                note={ready ? undefined : state === "failed" ? t("start.ask.failed") : t("start.ask.wait")}
                next={connected ? undefined : (
                  <p className="first-run-next small">
                    <span className="muted">{t("start.next.agent")}</span>{" "}
                    <button type="button" className="overview-next" onClick={() => { onPath("agent") }}>{t("guide.connect.title")}<span aria-hidden="true"> →</span></button>
                  </p>
                )}
              />
            </div>
          )}
      </Step>
    </ol>
  )
}

/** What was added, how far processing is, and the page that shows it. */
function AddedLine({ added, state, counts, onMore }: { readonly added: Added; readonly state: KnowledgeState | undefined; readonly counts: Counts; readonly onMore: () => void }) {
  const { t } = useI18n()
  const files = counts.queued + counts.processing + counts.searchable + counts.ready + counts.failed
  return (
    <div className="first-run-added">
      <p className="first-run-added-name" title={added.kind === "file" ? added.path : added.text}>{added.kind === "file" ? fileName(added.path) : topicOf(added.text)}</p>
      <StateMeter state={state ?? "readable"} />
      <p className="first-run-added-links">
        <NextLink href={recordHref({ kind: added.kind, id: added.id })}>{t(added.kind === "file" ? "start.link.file" : "start.link.memory")}</NextLink>
        <button type="button" className="button button-link" onClick={onMore}>{t("start.more")}</button>
      </p>
      {files > 1 && <p className="muted small"><ProcessingSummaryLine counts={counts} /></p>}
    </div>
  )
}

const issuedKey = (spaceId: string): string => `first-run-agent:${spaceId}`

/**
 * Connect an agent with one prompt. The first click makes a key for this agent alone, limited to the Space on the page,
 * and copies a prompt that carries it; then the block waits for the agent's first request. The key is kept in this tab's
 * memory only, so opening another page and coming back does not make a second one.
 */
function AgentPath({ api, session, space, empty, connected, onUse }: FirstRunProps) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const [issued, setIssued] = useState<IssuedForAgent | undefined>(() => keptRead<IssuedForAgent>(issuedKey(space.id)))
  const [copied, setCopied] = useState<"yes" | "no" | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [used, setUsed] = useState(false)
  // The prompt holds the key, so it is shown only when asked for, or when it could not be copied.
  const [open, setOpen] = useState(false)
  const id = useId()
  const promptOf = (key: IssuedForAgent) => agentPrompt("key", { apiUrl: edition.apiUrl, language, token: key.token })

  const issue = useCallback(async (): Promise<IssuedForAgent> => {
    const request = { name: suggestKeyName(undefined, new Date(), await keyNames(api)), space_ids: [space.id], role: "editor" as const }
    return edition.issueAgentKey === undefined
      ? issueAgentKey(api, { principalId: session.principal_id, request, expiresInDays: PERSON_KEY_DAYS })
      : edition.issueAgentKey(request)
  }, [api, session.principal_id, space.id])
  const copy = async () => {
    if (busy) return
    onUse("agent")
    setBusy(true)
    setError("")
    try {
      const key = issued ?? await issue()
      if (issued === undefined) {
        setIssued(key)
        keptWrite(issuedKey(space.id), key)
      }
      // A browser may refuse the clipboard after the wait for the key: the prompt is on the page and the button copies it again.
      const done = await navigator.clipboard.writeText(promptOf(key)).then(() => true, () => false)
      setCopied(done ? "yes" : "no")
      if (!done) setOpen(true)
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setBusy(false)
    }
  }
  const keyId = issued?.keyId
  useEffect(() => {
    if (keyId === undefined || used) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = async () => {
      const found = document.hidden ? false : await keyUsed(api, keyId).catch(() => false)
      if (stopped) return
      if (found) setUsed(true)
      else timer = setTimeout(() => { void look() }, AGENT_POLL_MS)
    }
    timer = setTimeout(() => { void look() }, AGENT_POLL_MS)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [api, keyId, used])

  const live = used || (connected && issued === undefined)
  return (
    <ol className="steps first-run-steps">
      <Step title={t("start.agent.copy")} state={issued === undefined ? undefined : <StatusLabel tone="ok">{t("onboard.state.done")}</StatusLabel>}>
        <p className="muted">{t("start.agent.body", { space: space.name })}</p>
        <div className="row">
          <button type="button" className={issued === undefined || copied === "no" ? "button button-primary" : "button button-quiet"} disabled={busy} aria-busy={busy} onClick={() => { void copy() }}>
            {t(busy && issued === undefined ? "start.agent.creating" : "connectAgent.copyPrompt")}
          </button>
          {issued !== undefined && (
            <button type="button" className="button button-link" aria-expanded={open} aria-controls={`${id}-prompt`} onClick={() => { setOpen((now) => !now) }}>
              {t(open ? "agentPrompt.hide" : "agentPrompt.show")}
            </button>
          )}
          <NextLink href="/connections">{t("start.agent.other")}</NextLink>
        </div>
        {copied !== undefined && <p className="small" role="status">{t(copied === "yes" ? "start.agent.copied" : "start.agent.notCopied")}</p>}
        {issued !== undefined && <pre id={`${id}-prompt`} className="agent-prompt first-run-prompt" hidden={!open} tabIndex={0} role="region" aria-label={t("connectAgent.prompt")}>{promptOf(issued)}</pre>}
        <ErrorNote>{error}</ErrorNote>
      </Step>
      <Step
        title={t("start.agent.paste")}
        state={live
          ? <StatusLabel tone="ok">{t("start.agent.connected")}</StatusLabel>
          : issued === undefined ? undefined : <StatusLabel tone="active">{t("start.agent.waiting")}</StatusLabel>}
      >
        {live ? <TrySaying empty={empty} /> : <p className="muted">{t("start.agent.pasteBody")}</p>}
      </Step>
    </ol>
  )
}
