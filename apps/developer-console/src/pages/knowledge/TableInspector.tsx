/**
 * The inspector of a table (`open=table:<entry id>:<sheet index>`): one read of the table item (its columns and their
 * types), and for the first sheet one read of its first rows (`readTable`: at most 200, drawn 50 at a time). Other
 * sheets have no row read: they show their columns. Where the file's contents cannot be read (the deployment, the
 * person, an item without a path) no rows are asked for and nothing is said. `Build request` opens the form of an aggregate request (`do=buildRequest`); the request is
 * copied, not run: it needs an API key.
 */
import { useEffect, useId, useMemo, useState } from "react"

import { ApiError } from "../../api.ts"
import { readTable, type EngineTable } from "../../file-read.ts"
import { localeOf, useI18n, useStrings } from "../../i18n.ts"
import { aggregateRequestText, AGGREGATE_OPS, isKeyOnly, knowledgeApi, type AggregateOp, type AggregateRequest, type TableDetail } from "../../knowledge-api.ts"
import { notify } from "../../shell/notice-store.ts"
import { Skeleton, StateBlock, useErrorText } from "../../ui.tsx"
import { CameFrom } from "../../x/CameFrom.tsx"
import { copyText } from "../../x/copy.ts"
import { Inspector } from "../../x/Inspector.tsx"
import { useOpen } from "../../x/open.ts"
import { offerVerbs, useVerbs, type VerbScope } from "../../x/registry.ts"
import type { RecordInspectorProps } from "../../x/types.ts"
import { useCaps } from "../../x/use-caps.ts"
import { KNOWLEDGE_STRINGS, type KnowledgeKey } from "./strings.ts"
import { opensFile, tableName } from "./wall-model.ts"
import "./knowledge.css"

type Read =
  | { readonly state: "loading" }
  | { readonly state: "ready"; readonly table: TableDetail }
  | { readonly state: "failed"; readonly error: unknown }

/** The rows of the first sheet: not asked for (`none`), being read, read, or not readable here (`hidden`: nothing is said). */
type Rows = { readonly state: "none" | "loading" | "hidden" | "failed" } | { readonly state: "ready"; readonly table: EngineTable }

export const ROWS_PAGE = 50

export const tableItemId = (id: string): string => (id.startsWith("table:") ? id : `table:${id}`)
/** The sheet index of a table id (`table:<entry id>:<index>`); 0 when the id names none. */
export function sheetIndexOf(itemId: string): number {
  const index = Number(itemId.slice(itemId.lastIndexOf(":") + 1))
  return Number.isInteger(index) && index >= 0 ? index : 0
}

const TYPE_KEYS: Readonly<Record<string, KnowledgeKey>> = {
  number: "kn.type.number", date: "kn.type.date", text: "kn.type.text", empty: "kn.type.empty",
  number_malformed: "kn.type.number_malformed", date_malformed: "kn.type.date_malformed",
}
const OP_KEYS: Readonly<Record<AggregateOp, KnowledgeKey>> = { sum: "kn.agg.sum", count: "kn.agg.count", average: "kn.agg.average", max: "kn.agg.max", min: "kn.agg.min" }

/** The aggregate request a form describes. `count` needs no column; a filter needs a column and at least one value. */
export function aggregateOf(table: Pick<TableDetail, "version_id">, sheet: number, form: { readonly op: AggregateOp; readonly column: string; readonly where: string; readonly values: string }): AggregateRequest {
  const values = form.values.split(",").map((value) => value.trim()).filter((value) => value !== "")
  return {
    version_id: table.version_id, ...(sheet === 0 ? {} : { sheet }), op: form.op,
    ...(form.op === "count" || form.column === "" ? {} : { column: form.column }),
    ...(form.where === "" || values.length === 0 ? {} : { filter: [{ column: form.where, equals: values }] }),
  }
}

function RequestForm({ table, sheet, baseUrl, spaceId, onClose }: { readonly table: TableDetail; readonly sheet: number; readonly baseUrl: string; readonly spaceId: string; readonly onClose: () => void }) {
  const { t, language } = useI18n()
  const s = useStrings(KNOWLEDGE_STRINGS)
  const uid = useId()
  const numeric = (table.column_types ?? []).filter((column) => column.type === "number").map((column) => column.name)
  const columns = numeric.length > 0 ? numeric : table.column_names
  const [op, setOp] = useState<AggregateOp>("sum")
  const [column, setColumn] = useState(columns[0] ?? "")
  const [where, setWhere] = useState("")
  const [values, setValues] = useState("")
  const text = aggregateRequestText(baseUrl, spaceId, table.entry_id, aggregateOf(table, sheet, { op, column, where, values }))
  return (
    <form className="x-kn-request" aria-label={s("kn.agg.title")} onSubmit={(event) => { event.preventDefault(); void copyText(text, "request", { notify, language }) }}>
      <h3 className="x-kn-label">{s("kn.agg.title")}</h3>
      <div className="x-kn-fields">
        <label htmlFor={`${uid}-op`}>{s("kn.agg.op")}</label>
        <select id={`${uid}-op`} value={op} autoFocus onChange={(event) => { setOp(event.target.value as AggregateOp) }}>
          {AGGREGATE_OPS.map((item) => <option key={item} value={item}>{s(OP_KEYS[item])}</option>)}
        </select>
        <label htmlFor={`${uid}-column`}>{s("kn.agg.column")}</label>
        <select id={`${uid}-column`} value={op === "count" ? "" : column} disabled={op === "count"} onChange={(event) => { setColumn(event.target.value) }}>
          {op === "count" && <option value="">–</option>}
          {columns.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <label htmlFor={`${uid}-where`}>{s("kn.agg.where")}</label>
        <select id={`${uid}-where`} value={where} onChange={(event) => { setWhere(event.target.value) }}>
          <option value="">{s("kn.agg.noFilter")}</option>
          {table.column_names.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <label htmlFor={`${uid}-values`}>{s("kn.agg.equals")}</label>
        <input id={`${uid}-values`} type="text" value={values} disabled={where === ""} placeholder={s("kn.agg.values")} autoComplete="off" spellCheck={false} onChange={(event) => { setValues(event.target.value) }} />
      </div>
      <pre className="x-kn-code" tabIndex={0} aria-label={t("x.kind.request")}>{text}</pre>
      <p className="x-kn-note">{s("kn.agg.note")}</p>
      <div className="x-kn-request-foot">
        <button type="submit" className="x-button" data-primary="true">{t("verb.copyRequest")}</button>
        <button type="button" className="x-button" onClick={onClose}>{t("common.close")}</button>
      </div>
    </form>
  )
}

/** `offers`: the page leaves it to the open table to offer its verbs to the palette. */
export function TableInspector({ api, session, space, id, parent, onStep, onChanged, offers = false }: RecordInspectorProps & { readonly offers?: boolean }) {
  const { t, language } = useI18n()
  const s = useStrings(KNOWLEDGE_STRINGS)
  const errorText = useErrorText()
  const locale = localeOf(language)
  const { ref, step } = useOpen()
  const client = useMemo(() => knowledgeApi(api), [api])
  const itemId = tableItemId(id)
  const sheet = sheetIndexOf(itemId)
  const caps = useCaps(api, session, space)
  const [read, setRead] = useState<{ readonly for: string; readonly value: Read }>({ for: itemId, value: { state: "loading" } })
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    let live = true
    setRead({ for: itemId, value: { state: "loading" } })
    client.table(itemId).then(
      (table) => { if (live) setRead({ for: itemId, value: { state: "ready", table } }) },
      (error: unknown) => { if (live) setRead({ for: itemId, value: { state: "failed", error } }) },
    )
    return () => { live = false }
  }, [client, itemId, turn])
  const now: Read = read.for === itemId ? read.value : { state: "loading" }
  const table = now.state === "ready" ? now.table : undefined

  // Rows: the content read knows the first sheet only, and an item without a path only where the edition can open one.
  const opens = table !== undefined && opensFile(caps, table.path)
  const [rows, setRows] = useState<{ readonly for: string; readonly value: Rows }>({ for: "", value: { state: "none" } })
  const [shown, setShown] = useState(ROWS_PAGE)
  const rowsFor = table === undefined || !opens || sheet !== 0 ? "" : `${table.entry_id}@${table.version_id}`
  useEffect(() => {
    if (table === undefined || rowsFor === "") return
    const stop = new AbortController()
    setRows({ for: rowsFor, value: { state: "loading" } })
    setShown(ROWS_PAGE)
    readTable(api, table.entry_id, table.version_id, stop.signal).then(
      (found) => { if (!stop.signal.aborted) setRows({ for: rowsFor, value: { state: "ready", table: found } }) },
      (error: unknown) => {
        if (stop.signal.aborted) return
        // Contents this person may not read: no rows and no error, the columns say what the table holds.
        setRows({ for: rowsFor, value: { state: error instanceof ApiError && (error.status === 403 || error.status === 404) ? "hidden" : "failed" } })
      },
    )
    return () => { stop.abort() }
    // The table object changes with every read of the same version: the version is the key.
  }, [api, rowsFor])
  const rowsNow: Rows = rowsFor !== "" && rows.for === rowsFor ? rows.value : { state: rowsFor === "" ? "none" : "loading" }

  const scope = useMemo<VerbScope>(() => ({ api, spaceId: space?.id, caps, ...(onChanged === undefined ? {} : { done: onChanged }) }), [api, space?.id, caps, onChanged])
  const building = ref?.do === "buildRequest"
  const items = useMemo(() => (table === undefined || building ? [] : [table]), [table, building])
  const verbs = useVerbs("table", items, scope)
  useEffect(() => {
    if (!offers) return
    offerVerbs(items.length === 0 ? undefined : verbs)
    return () => { offerVerbs(undefined) }
  }, [offers, items, verbs])
  const closeForm = () => { if (ref !== undefined) { const { do: _do, ...rest } = ref; step(rest) } }

  const gone = now.state === "failed" && now.error instanceof ApiError && now.error.status === 404
  const types = table?.column_types
  // How many data rows the table has is the item's count; the content read may count its header row too.
  const loaded = rowsNow.state === "ready" ? rowsNow.table.rows.length : 0
  const total = Math.max(table?.rows ?? 0, loaded)
  return (
    <Inspector icon="table" title={table === undefined ? t("x.kind.table") : tableName(table)} crumb={t("x.kind.table")} parent={parent} verbs={verbs} onStep={onStep}>
      {now.state === "loading" && (
        <div className="x-kn-pending" aria-busy="true"><Skeleton height={16} width="50%" /><Skeleton height={10} width="34%" /><Skeleton height={120} width="100%" /></div>
      )}
      {now.state === "failed" && (
        gone
          ? <StateBlock title={s("kn.gone")} />
          : isKeyOnly(now.error)
            ? <StateBlock tone="limited" title={s("kn.session")} />
            : (
              <StateBlock tone="error" title={s("kn.failedRead")} action={<button type="button" className="x-button" onClick={() => { setTurn((value) => value + 1) }}>{t("common.retry")}</button>}>
                {errorText(now.error)}
              </StateBlock>
            )
      )}
      {table !== undefined && (
        <>
          <p className="x-kn-fact-state">
            {s("kn.shape", { rows: table.rows.toLocaleString(locale), columns: table.columns.toLocaleString(locale) })}
            {table.sheet !== undefined && table.sheet !== "" && tableName(table) !== table.sheet && <> · {s("kn.sheet", { name: table.sheet })}</>}
          </p>
          <CameFrom fileId={table.entry_id} spaceId={space?.id} path={table.path ?? s("kn.noPath")} opens={opens} />
          {building && space !== undefined && <RequestForm table={table} sheet={sheet} baseUrl={api.baseUrl} spaceId={space.id} onClose={closeForm} />}
          {rowsNow.state === "loading" && <div className="x-kn-pending" aria-busy="true"><Skeleton height={120} width="100%" /></div>}
          {rowsNow.state === "ready" && rowsNow.table.rows.length > 0 && (
            <>
              <h3 className="x-kn-label">
                {s("kn.rows")}
                {Math.min(shown, loaded) < total && <span className="x-kn-count">{s("kn.rowsShown", { n: Math.min(shown, loaded).toLocaleString(locale), m: total.toLocaleString(locale) })}</span>}
              </h3>
              <div className="x-kn-rows" tabIndex={0} role="region" aria-label={s("kn.rows")}>
                <table>
                  <thead><tr>{rowsNow.table.columns.map((name, index) => <th key={`${name}-${String(index)}`} scope="col">{name}</th>)}</tr></thead>
                  <tbody>
                    {rowsNow.table.rows.slice(0, shown).map((row, at) => (
                      <tr key={at}>{rowsNow.table.columns.map((_name, index) => <td key={index}>{row[index] ?? ""}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {shown < rowsNow.table.rows.length
                ? <p className="x-kn-note"><button type="button" className="x-link" onClick={() => { setShown(shown + ROWS_PAGE) }}>{t("common.more")}</button></p>
                : loaded < total && <p className="x-kn-note">{s("kn.rowsCapped", { n: loaded.toLocaleString(locale) })}</p>}
            </>
          )}
          {(rowsNow.state === "failed" || (sheet !== 0 && opens)) && <p className="x-kn-note">{s("kn.rowsHidden")}</p>}
          <h3 className="x-kn-label">{s("kn.columns")}</h3>
          <ul className="x-kn-columns">
            {types !== undefined && types.length > 0
              ? types.map((column) => (
                <li key={column.letter}>
                  <span>{column.name}</span>
                  <span className="x-kn-count">{[TYPE_KEYS[column.type] === undefined ? column.type : s(TYPE_KEYS[column.type] ?? "kn.type.text"), column.unit, column.currency].filter((part) => part !== undefined && part !== "").join(" · ")}</span>
                </li>
              ))
              : table.column_names.map((name, index) => <li key={`${name}-${String(index)}`}><span>{name}</span></li>)}
          </ul>
        </>
      )}
    </Inspector>
  )
}
