import { useEffect, useState, type ReactNode } from "react"

import type { ApiKey, Space } from "../api.ts"
import { lookup, useI18n } from "../i18n.ts"
import {
  draftProblems, SCOPE_MAX_KEYS, SCOPE_MAX_VALUES, scopeLines, scopeOfDraft,
  type KeyProblem, type MetadataScope, type ScopeDraftRow, type ValueProblem,
} from "../metadata-scope.ts"
import { CopyButton, formatDate, Rich, Time } from "../ui.tsx"

/** 表单里的一行。每一格有自己的编号：增删之后“哪一格被碰过”不会错位。 */
export type ScopeRow = {
  readonly id: number
  readonly key: string
  readonly values: readonly { readonly id: number; readonly text: string }[]
}

let nextFieldId = 0
const fieldId = (): number => { nextFieldId += 1; return nextFieldId }

export function emptyScopeRow(): ScopeRow {
  return { id: fieldId(), key: "", values: [{ id: fieldId(), text: "" }] }
}

export function scopeDraft(rows: readonly ScopeRow[]): readonly ScopeDraftRow[] {
  return rows.map((row) => ({ key: row.key, values: row.values.map((value) => value.text) }))
}

export function scopeOfRows(rows: readonly ScopeRow[]): MetadataScope {
  return scopeOfDraft(scopeDraft(rows))
}

/** The mark `named` puts where a translated sentence names something the user typed. */
export const NAME_MARK = "\u0000"

/**
 * A translated sentence with a user-typed name in it, for headings that are set in upper case: the name keeps the case
 * it was typed in (`.as-typed`). `text` is the translation with `NAME_MARK` as the name: `t(key, { name: NAME_MARK })`.
 */
export function Named({ text, name }: { readonly text: string; readonly name: string }): ReactNode {
  const [before = "", ...rest] = text.split(NAME_MARK)
  if (rest.length === 0) return text
  return <>{before}<span className="as-typed">{name}</span>{rest.join(name)}</>
}

/** 一个键一行 `customer: acme, shared`。列表里挤在一格，详情和表单里各占一行。 */
export function ScopeSummary({ scope }: { readonly scope: MetadataScope }) {
  return (
    <ul className="scope-summary">
      {scopeLines(scope).map((line) => <li key={line}><code>{line}</code></li>)}
    </ul>
  )
}

/**
 * 元数据范围的输入：一行一个键，后面是它的值。问题写在出问题的那一格下面。
 * “没填”只在离开过那一格之后才提示，其余的问题一出现就提示；有任何问题时由表单把提交按钮停用。
 * 到了上限，添加按钮停用并在旁边说明上限是多少。
 */
export function ScopeFields({ rows, onChange, showAll = false }: {
  readonly rows: readonly ScopeRow[]
  readonly onChange: (rows: readonly ScopeRow[]) => void
  /** 表单提交过一次：没碰过的空格子也提示“请填写”。 */
  readonly showAll?: boolean
}) {
  const { t } = useI18n()
  const [touched, setTouched] = useState<ReadonlySet<number>>(new Set())
  // 刚加出来的那一格直接接着输入。
  const [focus, setFocus] = useState<number | undefined>(rows[0]?.id)
  const problems = draftProblems(scopeDraft(rows))

  const touch = (id: number) => { setTouched((current) => (current.has(id) ? current : new Set(current).add(id))) }
  const shown = <P extends KeyProblem | ValueProblem>(id: number, problem: P | undefined): P | undefined =>
    problem !== undefined && (showAll || !problem.endsWith("_required") || touched.has(id)) ? problem : undefined
  const update = (id: number, change: (row: ScopeRow) => ScopeRow) => {
    onChange(rows.map((row) => (row.id === id ? change(row) : row)))
  }
  const addKey = () => {
    const row = emptyScopeRow()
    setFocus(row.id)
    onChange([...rows, row])
  }
  const addValue = (row: ScopeRow) => {
    const value = { id: fieldId(), text: "" }
    setFocus(value.id)
    update(row.id, (current) => ({ ...current, values: [...current.values, value] }))
  }

  return (
    <div className="scope">
      <p className="muted small">{t("keys.scopeHint")}</p>
      <p className="muted small">{t("keys.scopeExample")}</p>
      <div className="scope-head" aria-hidden="true">
        <span>{t("keys.scopeKey")}</span>
        <span>{t("keys.scopeValues")}</span>
      </div>
      {rows.map((row, index) => {
        const keyIssue = shown(row.id, problems[index]?.key)
        const keyName = row.key.trim()
        return (
          <div className="scope-row" key={row.id}>
            <div className="scope-cell">
              <span className="scope-label" aria-hidden="true">{t("keys.scopeKey")}</span>
              <input
                aria-label={t("keys.scopeKey")}
                aria-invalid={keyIssue !== undefined}
                aria-describedby={keyIssue === undefined ? undefined : `scope-error-${String(row.id)}`}
                autoFocus={focus === row.id}
                autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false}
                value={row.key}
                onChange={(event) => { update(row.id, (current) => ({ ...current, key: event.target.value })) }}
                onBlur={() => { touch(row.id) }}
              />
            </div>
            <div className="scope-cell">
              <span className="scope-label" aria-hidden="true">{t("keys.scopeValues")}</span>
              <div className="scope-values">
                {row.values.map((value, at) => {
                  const issue = shown(value.id, problems[index]?.values[at])
                  return (
                    <div className="scope-value" key={value.id}>
                      <div className="scope-input">
                        <input
                          aria-label={t("keys.scopeValue", { key: keyName === "" ? t("keys.scopeKey") : keyName, n: at + 1 })}
                          aria-invalid={issue !== undefined}
                          aria-describedby={issue === undefined ? undefined : `scope-error-${String(value.id)}`}
                          autoFocus={focus === value.id}
                          autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false}
                          value={value.text}
                          onChange={(event) => {
                            update(row.id, (current) => ({
                              ...current,
                              values: current.values.map((item) => (item.id === value.id ? { ...item, text: event.target.value } : item)),
                            }))
                          }}
                          onBlur={() => { touch(value.id) }}
                        />
                        {row.values.length > 1 && (
                          <button
                            type="button" className="scope-remove" title={t("keys.scopeRemoveValue")}
                            aria-label={t("keys.scopeRemoveValueOf", { key: keyName === "" ? t("keys.scopeKey") : keyName, n: at + 1 })}
                            onClick={() => { update(row.id, (current) => ({ ...current, values: current.values.filter((item) => item.id !== value.id) })) }}
                          >
                            ×
                          </button>
                        )}
                      </div>
                      {issue !== undefined && <p className="field-error" role="alert" id={`scope-error-${String(value.id)}`}>{t(`scope.${issue}`)}</p>}
                    </div>
                  )
                })}
                <button
                  type="button" className="button button-quiet" disabled={row.values.length >= SCOPE_MAX_VALUES}
                  onClick={() => { addValue(row) }}
                >
                  {t("keys.scopeAddValue")}
                </button>
              </div>
              {row.values.length >= SCOPE_MAX_VALUES && <p className="muted small scope-limit">{t("keys.scopeMaxValues")}</p>}
            </div>
            {rows.length > 1 && (
              <button
                type="button" className="button button-quiet scope-remove-key"
                aria-label={keyName === "" ? undefined : t("keys.scopeRemoveKeyNamed", { name: keyName })}
                onClick={() => { onChange(rows.filter((item) => item.id !== row.id)) }}
              >
                {t("keys.scopeRemoveKey")}
              </button>
            )}
            {/* 键的问题占满整行：挤在 200 像素的键那一列里，一句话要折五行。 */}
            {keyIssue !== undefined && (
              <p className="field-error scope-key-error" role="alert" id={`scope-error-${String(row.id)}`}>{t(`scope.${keyIssue}`, { name: keyName })}</p>
            )}
          </div>
        )
      })}
      <div className="row">
        <button type="button" className="button button-quiet" disabled={rows.length >= SCOPE_MAX_KEYS} onClick={addKey}>{t("keys.scopeAddKey")}</button>
        {rows.length >= SCOPE_MAX_KEYS && <span className="muted small">{t("keys.scopeMaxKeys")}</span>}
      </div>
    </div>
  )
}

export type KeyStatus = "revoked" | "expired" | "active"

export function statusOf(key: ApiKey): KeyStatus {
  if (key.revoked_at !== undefined) return "revoked"
  if (key.expires_at !== undefined && new Date(key.expires_at).getTime() <= Date.now()) return "expired"
  return "active"
}

/**
 * 一把 Key 的全部设置。在列表里就地展开，跟在那一行下面：不盖住别的列，手机上也是同一个位置。
 * 焦点留在打开它的名称上（那个按钮带 `aria-expanded`）；Esc 或关闭按钮收起。
 */
export function KeyDetail({ apiKey, spaces, onClose }: {
  readonly apiKey: ApiKey
  readonly spaces: readonly Space[]
  readonly onClose: () => void
}) {
  const { t, language } = useI18n()
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => { window.removeEventListener("keydown", onKey) }
  }, [onClose])
  const status = statusOf(apiKey)
  const spaceName = (id: string): string => spaces.find((space) => space.id === id)?.name ?? id
  return (
    <section className="key-detail" id={`key-detail-${apiKey.id}`} aria-label={`${t("keys.detail")} ${apiKey.name}`}>
      <dl>
        <dt>{t("detail.state")}</dt><dd><span className={`badge badge-${status}`}>{t(`keys.${status}`)}</span></dd>
        <dt>{t("keys.capabilities")}</dt>
        <dd>{apiKey.capabilities.map((capability) => <div key={capability}>{lookup(language, `cap.${capability}`, capability)}</div>)}</dd>
        <dt>{t("nav.spaces")}</dt>
        <dd>
          {apiKey.allowed_space_ids === undefined
            ? t("keys.allSpaces")
            : apiKey.allowed_space_ids.map((id) => <div key={id}>{spaceName(id)}</div>)}
        </dd>
        {apiKey.metadata_scope !== undefined && (
          <><dt>{t("keys.metadataScope")}</dt><dd><ScopeSummary scope={apiKey.metadata_scope} /></dd></>
        )}
        <dt>{t("common.created")}</dt><dd>{formatDate(apiKey.created_at, language)}</dd>
        <dt>{t("keys.lastUsed")}</dt>
        <dd>{apiKey.last_used_at === undefined ? t("keys.neverUsed") : <Time value={apiKey.last_used_at} seconds />}</dd>
        {apiKey.expires_at !== undefined && <><dt>{t("keys.expiresOn")}</dt><dd><Time value={apiKey.expires_at} seconds /></dd></>}
        {apiKey.revoked_at !== undefined && <><dt>{t("keys.revoked")}</dt><dd><Time value={apiKey.revoked_at} seconds /></dd></>}
        {(apiKey.revealable === true || apiKey.reveal_unavailable !== undefined) && (
          <>
            <dt>{t("keys.reveal")}</dt>
            <dd>{apiKey.revealable === true ? t("keys.revealAvailable") : t(`keys.reveal.${apiKey.reveal_unavailable ?? "not_configured"}`)}</dd>
          </>
        )}
      </dl>
      {apiKey.metadata_scope !== undefined && <p className="note small"><Rich text={t("keys.scopeLimits")} /></p>}
      <div className="row">
        {/* The id is never primary text: a copy button labelled with its name. */}
        <CopyButton value={apiKey.id} label={t("keys.copyId")} />
        <button type="button" className="button button-quiet button-small" onClick={onClose}>{t("detail.close")}</button>
      </div>
    </section>
  )
}
