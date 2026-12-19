import { useCallback, useEffect, useRef, useState } from "react"

import { edition } from "#edition"
import type { Api, Limit, UsageFigure, UsageHistoryGroup, UsageHistoryRow } from "../api.ts"
import { readBilling } from "../billing-gate.ts"
import { saveFile } from "../download.ts"
import { localeOf, lookup, useI18n } from "../i18n.ts"
import { keptRead, keptWrite } from "../kept.ts"
import { formatLimit, limitLabel } from "../limits.ts"
import { loadSpaces, useSpaces } from "../space-store.ts"
import { ErrorNote, ErrorState, formatUtcDay, ListFooter, PageHeader, PagePending, Skeleton, StateBlock, useErrorText, useOverflowMark, usePagedList } from "../ui.tsx"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { Disclosure } from "../layers/Disclosure.tsx"
import { limitOf, Meter } from "../modules/usage/Meter.tsx"

const HISTORY_GROUPS: readonly UsageHistoryGroup[] = ["day", "key", "operation"]

/** 一行有没有任何用量。按 Key、按操作分组时全零的行不显示；按天的每天都显示（全零的那天淡显），日期不跳。 */
export function hasUsage(row: UsageHistoryRow): boolean {
  return (row.requests ?? 0) > 0 || row.model_calls > 0 || row.total_tokens > 0 || row.audio_seconds > 0 || row.images > 0 || row.pages > 0
}

/** The sum of every row, for the table's Total line. */
export function historyTotal(rows: readonly UsageHistoryRow[]): Required<Pick<UsageHistoryRow, "requests" | "client_errors" | "server_errors">> & Omit<UsageHistoryRow, "day" | "api_key_id" | "operation"> {
  const total = { requests: 0, client_errors: 0, server_errors: 0, model_calls: 0, model_errors: 0, input_tokens: 0, output_tokens: 0, total_tokens: 0, audio_seconds: 0, images: 0, pages: 0 }
  for (const row of rows) {
    total.requests += row.requests ?? 0
    total.client_errors += row.client_errors ?? 0
    total.server_errors += row.server_errors ?? 0
    total.model_calls += row.model_calls
    total.model_errors += row.model_errors
    total.input_tokens += row.input_tokens
    total.output_tokens += row.output_tokens
    total.total_tokens += row.total_tokens
    total.audio_seconds += row.audio_seconds
    total.images += row.images
    total.pages += row.pages
  }
  return total
}

/**
 * 近 30 天的用量：按天、按 API Key、按操作。只给团队的 Owner 和 Admin（接口对普通成员是 403，页面就不放这一块）。
 * 数字是数量，没有金额。图片和文档页合成一列（都是识别的量），分开的数在导出的 CSV 里。音频、图片与页数两列
 * 在每一行都是零时不显示（CSV 里照样有）。
 */
function History({ api, onReady }: { readonly api: Api; readonly onReady: () => void }) {
  const { t, language } = useI18n()
  const scroll = useOverflowMark()
  const errorText = useErrorText()
  const [group, setGroup] = useState<UsageHistoryGroup>("day")
  const [rows, setRows] = useState<readonly UsageHistoryRow[] | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [keyNames, setKeyNames] = useState<ReadonlyMap<string, string>>(new Map())
  const [error, setError] = useState("")
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    let current = true
    // A new grouping keeps the old table, dimmed, until the new one is read.
    setLoading(true)
    setError("")
    const read = async () => {
      const all: UsageHistoryRow[] = []
      let cursor: string | undefined
      do {
        const page = await api.usageHistory(group, cursor)
        all.push(...page.data)
        cursor = page.next_cursor
      } while (cursor !== undefined)
      return all
    }
    read().then((all) => { if (current) setRows(all) }, (caught: unknown) => { if (current) { setRows([]); setError(errorText(caught)) } })
      .finally(() => { if (current) setLoading(false); onReady() })
    return () => { current = false }
  }, [api, group, errorText, onReady])

  // Key 的名称只用来把 id 换成认得出的字：读不到就显示 id。
  useEffect(() => {
    api.listKeys().then((page) => { setKeyNames(new Map(page.data.map((key) => [key.id, key.name]))) }, () => undefined)
  }, [api])

  const exportCsv = () => {
    setExporting(true)
    setError("")
    api.usageHistoryCsv(group)
      .then((text) => { saveFile(`mirabase-usage-by-${group}.csv`, text) }, (caught: unknown) => { setError(errorText(caught)) })
      .finally(() => { setExporting(false) })
  }

  const byDay = rows !== undefined && rows.some((row) => row.day !== undefined)
  // By day: every day of the window, the most recent first; days without usage stay in, muted.
  const shown = byDay ? [...(rows ?? [])].reverse() : (rows ?? []).filter(hasUsage)
  const audio = shown.some((row) => row.audio_seconds > 0)
  const recognised = shown.some((row) => row.images + row.pages > 0)
  const withRequests = shown.some((row) => row.requests !== undefined)
  const label = (row: UsageHistoryRow): string => {
    if (row.day !== undefined) return formatUtcDay(row.day, language)
    if (row.operation !== undefined) return lookup(language, `usage.operation.${row.operation}`, row.operation)
    if (row.api_key_id === null || row.api_key_id === undefined) return t("usage.history.noKey")
    return keyNames.get(row.api_key_id) ?? row.api_key_id
  }
  const number = (value: number | undefined): string => (value ?? 0).toLocaleString(localeOf(language))
  const total = historyTotal(shown)
  const firstColumn = byDay ? t("usage.history.column.day") : t(`usage.history.column.${group}`)
  const cells = (row: Omit<UsageHistoryRow, "day" | "api_key_id" | "operation">) => (
    <>
      {withRequests && <td className="num" data-label={t("usage.history.requests")}>{number(row.requests)}</td>}
      {withRequests && <td className="num" data-label={t("usage.history.errors")}>{number((row.client_errors ?? 0) + (row.server_errors ?? 0))}</td>}
      <td className="num" data-label={t("usage.history.modelCalls")}>{number(row.model_calls)}</td>
      <td className="num" data-label={t("usage.history.inputTokens")}>{number(row.input_tokens)}</td>
      <td className="num" data-label={t("usage.history.outputTokens")}>{number(row.output_tokens)}</td>
      {audio && <td className="num" data-label={t("usage.history.audioSeconds")}>{number(row.audio_seconds)}</td>}
      {recognised && <td className="num" data-label={t("usage.history.pages")}>{number(row.images + row.pages)}</td>}
    </>
  )

  return (
    <section className="panel stack" aria-labelledby="usage-history">
      {/* The section's own header: title, "?" and Export; the grouping segments stay alone in the toolbar below. */}
      <div className="section-head">
        <h2 id="usage-history" className="section-title">{t("usage.history.title")}</h2>
        <Disclosure help label={t("usage.history.help")} className="help-pop">
          <p>{t("usage.history.help.requests")}</p>
          <p>{t("usage.history.help.model")}</p>
          <p>{t("usage.history.help.days")}</p>
        </Disclosure>
        <button type="button" className="button button-quiet button-small section-head-end" disabled={exporting} aria-busy={exporting || undefined} onClick={exportCsv}>{t("usage.history.export")}</button>
      </div>
      <div className="row usage-toolbar">
        <div className="segments" role="radiogroup" aria-label={t("usage.history.group")}>
          {HISTORY_GROUPS.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={group === id} onClick={() => { setGroup(id) }}>{t(`usage.history.by.${id}`)}</button>
          ))}
        </div>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {rows === undefined && <Skeleton height={200} />}
      {rows !== undefined && shown.length === 0 && error === "" && <p className="muted">{t("usage.history.empty")}</p>}
      {shown.length > 0 && (
        <div ref={scroll} className="table-wrap table-scroll usage-history" aria-busy={loading || undefined}>
          <table>
            <thead>
              <tr>
                <th scope="col">{firstColumn}</th>
                {withRequests && <th scope="col" className="num">{t("usage.history.requests")}</th>}
                {withRequests && <th scope="col" className="num">{t("usage.history.errors")}</th>}
                <th scope="col" className="num">{t("usage.history.modelCalls")}</th>
                <th scope="col" className="num">{t("usage.history.inputTokens")}</th>
                <th scope="col" className="num">{t("usage.history.outputTokens")}</th>
                {audio && <th scope="col" className="num">{t("usage.history.audioSeconds")}</th>}
                {recognised && <th scope="col" className="num">{t("usage.history.pages")}</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.day ?? row.operation ?? row.api_key_id ?? ""} className={hasUsage(row) ? undefined : "row-faded"}>
                  <td className="cell-title nowrap" title={row.day}>{label(row)}</td>
                  {cells(row)}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="usage-total">
                <td className="cell-title">{t("usage.history.total")}</td>
                {cells(total)}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  )
}

type UsageHead = {
  readonly plan: "free" | "standard" | "legacy" | undefined
  readonly prepaid: boolean
  /** The deployment sells tokens and this reader may see Billing: the sidebar lists it. */
  readonly billing?: boolean
}
const HEAD_KEY = "usage:head"

/** Figures of one Space, in the order the API sent them. */
function bySpace(figures: readonly (UsageFigure & { readonly space_id: string })[]): readonly { readonly spaceId: string; readonly figures: readonly UsageFigure[] }[] {
  const groups = new Map<string, UsageFigure[]>()
  for (const figure of figures) {
    const id = figure.space_id
    groups.set(id, [...(groups.get(id) ?? []), figure])
  }
  return [...groups].map(([spaceId, list]) => ({ spaceId, figures: list }))
}

/**
 * Usage against the limits in effect. Both editions read `/v2/usage`, `/v2/limits` and, for an administrator,
 * `/v2/usage/history` (with its CSV export). The plan and the prepaid-token section are Mirabase Cloud's: the local
 * edition has no billing section (`edition.UsageBilling`), and a self-hosted engine has no plan to name
 * (`/v2/onboarding` and `/v2/billing/balance` are not served there). The page's lead line says only what the page is
 * for; the plan, the reset rule and the way to Billing are facts at the top of the first section.
 */
export function Usage({ api, manages }: {
  readonly api: Api
  /** 团队的 Owner 或 Admin（本地：未收窄的管理员 Key）：只有他们读得到整个账号近 30 天的用量。 */
  readonly manages: boolean
}) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const [totals, setTotals] = useState<readonly UsageFigure[] | undefined>(undefined)
  const load = useCallback(async (cursor?: string) => {
    const page = await api.usage(cursor)
    if (page.tenant_totals !== undefined) setTotals(page.tenant_totals)
    return page
  }, [api])
  const list = usePagedList(load)
  const [limits, setLimits] = useState<readonly Limit[] | undefined>(undefined)
  // Space names from the shared store (every page). A failed read is shown inside the By Space section with Retry,
  // not at the top of the page.
  const { spaces, error: spacesError } = useSpaces(api)
  const spacesSettled = spaces !== undefined || spacesError !== undefined
  const [error, setError] = useState("")
  // 套餐读不到（普通成员、旧部署）就不写。卖 token 的部署：自助注册的账号按 token 计费，写“预付费 token”，
  // 不写“免费版”（免费档的每月额度这时不适用）。上次读到的先画，读完不会换一句。
  const local = edition.name === "local"
  const Billing = edition.UsageBilling
  const [head, setHead] = useState<UsageHead | undefined>(() => (local ? undefined : keptRead<UsageHead>(HEAD_KEY)))
  const [headKnown, setHeadKnown] = useState(local)
  useEffect(() => {
    // A self-hosted engine has neither milestones nor a balance: nothing to ask, and no plan to write.
    if (local) return
    let current = true
    void Promise.all([api.onboarding().catch(() => undefined), readBilling(api)]).then(([onboarding, billing]) => {
      if (!current) return
      const next: UsageHead = {
        plan: onboarding?.plan,
        prepaid: billing.state === "ok" && billing.balance.billing === "prepaid",
        billing: billing.state === "ok",
      }
      keptWrite(HEAD_KEY, next)
      setHead(next)
      setHeadKnown(true)
    })
    return () => { current = false }
  }, [api, local])

  useEffect(() => {
    api.limits().then((page) => { setLimits(page.data) }, (caught: unknown) => { setLimits([]); setError(errorText(caught)) })
  }, [api, errorText])

  // 一次画出整页：各段的第一次读取都落定之前只有一块占位，之后一起出现。
  // 计费段在没开计费的部署上读到 404 就不画；它和历史段先在隐藏的容器里读，所以不会先出现再消失。
  const [tokensReady, setTokensReady] = useState(false)
  const [historyReady, setHistoryReady] = useState(false)
  const onTokensReady = useCallback(() => { setTokensReady(true) }, [])
  const onHistoryReady = useCallback(() => { setHistoryReady(true) }, [])
  const ready = !list.loading && limits !== undefined && spacesSettled && headKnown && (!manages || ((tokensReady || Billing === undefined) && historyReady))
  // 之后再翻页、换范围只在各段里显示读取中，不把整页收回占位。
  const revealed = useRef(false)
  if (ready) revealed.current = true
  const shown = revealed.current
  const plan = head?.plan
  const prepaid = head?.prepaid === true
  const planName = prepaid ? t("usage.plan.prepaid")
    : plan === undefined ? undefined
    : t(plan === "free" ? "usage.plan.free" : plan === "legacy" ? "usage.plan.legacy" : "usage.plan.standard")
  const shownLimits = (limits ?? []).flatMap((limit) => {
    const name = limitLabel(limit.name, language)
    return name === undefined ? [] : [{ limit, name }]
  })

  // The first section: the whole team (Mirabase Cloud) or all Spaces (a self-hosted engine's administrator key). The
  // engine sends the totals only to an Owner or Admin (locally: a key that is not narrowed); a Member of a team sees
  // one line saying so instead of "nothing used".
  const facts = (
    <dl className="usage-facts">
      {planName !== undefined && <div><dt>{t("usage.facts.plan")}</dt><dd>{planName}</dd></div>}
      <div><dt>{t("usage.facts.reset")}</dt><dd>{t("usage.facts.resetValue")}</dd></div>
      {head?.billing === true && <div className="usage-facts-link"><NextLink href="/billing">{t("usage.openBilling")}</NextLink></div>}
    </dl>
  )

  return (
    <>
      <PageHeader route="/usage" />
      {!shown && <PagePending />}
      <div hidden={!shown}>
        <ErrorNote>{error}</ErrorNote>
        {(!local || totals !== undefined) && (
          <section className="panel stack" aria-labelledby="usage-totals">
            <h2 id="usage-totals">{t(local ? "usage.allSpaces" : "usage.wholeTeam")}</h2>
            {facts}
            {totals === undefined
              ? !list.loading && <p className="muted">{t("usage.totalsHidden")}</p>
              : totals.length === 0
                ? <StateBlock title={t("empty.usage.title")}>{t("empty.usage.body")}</StateBlock>
                : totals.map((figure) => <Meter key={figure.metric} figure={figure} />)}
          </section>
        )}
        {list.items.length > 0 && (
          <section className="panel stack" aria-labelledby="usage-spaces">
            <h2 id="usage-spaces">{t("usage.bySpace")}</h2>
            {spaces === undefined && spacesError !== undefined && (
              <ErrorState error={spacesError} onRetry={() => { loadSpaces(api, { force: true }).catch(() => undefined) }} />
            )}
            {bySpace(list.items).map((group) => {
              // A Space's name is shown as typed, not in the section label's capitals; so is "Unknown".
              const name = spaces?.find((space) => space.id === group.spaceId)?.name
              return (
                <div key={group.spaceId} className="meter-group">
                  <h3 className="section-title is-sub"><span className="as-typed">{name ?? t("common.unknown")}</span></h3>
                  {group.figures.map((figure) => <Meter key={figure.metric} figure={figure} />)}
                </div>
              )
            })}
          </section>
        )}
        <ListFooter list={list} />
        {manages && Billing !== undefined && <Billing api={api} onReady={onTokensReady} />}
        {manages && <History api={api} onReady={onHistoryReady} />}
        {shownLimits.length > 0 && (
          <section className="panel" aria-labelledby="usage-limits">
            <h2 id="usage-limits">{t("usage.limits")}</h2>
            <dl className="limits">
              {shownLimits.map(({ limit, name }) => (
                <div key={limit.name}>
                  <dt>{name}</dt>
                  <dd>{limitOf(limit.value) === undefined ? t("usage.noLimit") : formatLimit(limit.name, limit.value, language, t)}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </div>
    </>
  )
}
