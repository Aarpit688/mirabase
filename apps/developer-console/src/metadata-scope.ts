/**
 * Key 的元数据范围（`POST /v2/api-keys` 的 `metadata_scope`）在界面这一侧的规则。
 *
 * 判据照服务端的抄，不是另想的一套：键和值的规则是 engine `entries/entry-metadata.ts` 的 `MetadataScopeSchema`，
 * 身份字段名是 `access/auth/context.ts` 的 `SERVER_CONTROLLED_FIELDS`。那边改了这里跟着改，
 * engine 的 `developer-api/console-client.test.ts` 拿这里的每一类问题去打真实路由，对不上会红。
 * 只有“同一个键里值重复”是界面自己多查的：服务端会悄悄去重，这里说出来，多半是手误。
 */
export type MetadataScope = Readonly<Record<string, string | readonly string[]>>

export const SCOPE_MAX_KEYS = 8
export const SCOPE_MAX_VALUES = 8
export const SCOPE_KEY_MAX_LENGTH = 64
export const SCOPE_VALUE_MAX_BYTES = 256

const KEY_PATTERN = /^[a-z0-9_.-]{1,64}$/u
const RESERVED_KEY_PREFIX = "mirabase."

/** 出现在请求体任何一层都是 403 `identity_override`：这些名字的值只由服务端按凭据定。 */
export const IDENTITY_FIELDS: readonly string[] = [
  "tenant_id", "tenantId", "user_id", "userId", "principal_id", "principalId", "roles", "entitlements", "capabilities",
]

/** 表单里的一行：一个键和它的值，次序就是用户填的次序（第一个值是写入时落的值）。 */
export type ScopeDraftRow = { readonly key: string; readonly values: readonly string[] }

export type KeyProblem = "key_required" | "key_identity" | "key_format" | "key_reserved" | "key_duplicate"
export type ValueProblem = "value_required" | "value_too_long" | "value_duplicate"

export type RowProblems = { readonly key?: KeyProblem; readonly values: readonly (ValueProblem | undefined)[] }

/** 身份字段排在格式之前：服务端也是先拦它（403），`userId` 这种写法不该被说成“只能用小写字母”。 */
export function keyProblem(raw: string, earlier: readonly string[] = []): KeyProblem | undefined {
  const key = raw.trim()
  if (key === "") return "key_required"
  if (IDENTITY_FIELDS.includes(key)) return "key_identity"
  if (!KEY_PATTERN.test(key)) return "key_format"
  if (key.startsWith(RESERVED_KEY_PREFIX)) return "key_reserved"
  return earlier.some((other) => other.trim() === key) ? "key_duplicate" : undefined
}

export function valueProblem(raw: string, earlier: readonly string[] = []): ValueProblem | undefined {
  const value = raw.trim()
  if (value === "") return "value_required"
  if (new TextEncoder().encode(value).length > SCOPE_VALUE_MAX_BYTES) return "value_too_long"
  return earlier.some((other) => other.trim() === value) ? "value_duplicate" : undefined
}

/** 每一行、每一格的问题，下标对着传进来的行。重复只标后出现的那一个。 */
export function draftProblems(rows: readonly ScopeDraftRow[]): readonly RowProblems[] {
  return rows.map((row, index) => {
    const key = keyProblem(row.key, rows.slice(0, index).map((other) => other.key))
    return {
      ...(key === undefined ? {} : { key }),
      values: row.values.map((value, at) => valueProblem(value, row.values.slice(0, at))),
    }
  })
}

/** 能不能提交：1 到 8 个键，每个键 1 到 8 个值，没有任何一格有问题。 */
export function draftIsValid(rows: readonly ScopeDraftRow[]): boolean {
  return rows.length >= 1 && rows.length <= SCOPE_MAX_KEYS
    && rows.every((row) => row.values.length >= 1 && row.values.length <= SCOPE_MAX_VALUES)
    && draftProblems(rows).every((row) => row.key === undefined && row.values.every((value) => value === undefined))
}

/** 请求体里的形状，和服务端读回来的一样：一个值是字符串，几个值是数组。 */
export function scopeOfDraft(rows: readonly ScopeDraftRow[]): MetadataScope {
  return Object.fromEntries(rows.map((row) => {
    const values = row.values.map((value) => value.trim())
    return [row.key.trim(), values.length === 1 ? values[0] as string : values] as const
  }))
}

export function draftOfScope(scope: MetadataScope): readonly ScopeDraftRow[] {
  return Object.entries(scope).map(([key, value]) => ({ key, values: typeof value === "string" ? [value] : [...value] }))
}

/** One line per key, `customer = acme, shared`, in the order the API gives (the same form as `scopeText`). */
export function scopeLines(scope: MetadataScope): readonly string[] {
  return draftOfScope(scope).map((row) => `${row.key} = ${row.values.join(", ")}`)
}

/** The scope in one line, as the key list writes it after its label: `customer = acme, shared; tier = gold`. */
export function scopeText(scope: MetadataScope): string {
  return draftOfScope(scope).map((row) => `${row.key} = ${row.values.join(", ")}`).join("; ")
}
