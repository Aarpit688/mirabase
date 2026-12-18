import assert from "node:assert/strict"
import { test } from "node:test"

import {
  draftIsValid, draftOfScope, draftProblems, IDENTITY_FIELDS, keyProblem, SCOPE_MAX_KEYS, SCOPE_MAX_VALUES, scopeLines, scopeOfDraft,
  valueProblem, type ScopeDraftRow,
} from "./metadata-scope.ts"

const row = (key: string, ...values: string[]): ScopeDraftRow => ({ key, values })

test("键：合规的写法都放行", () => {
  for (const key of ["customer", "tenant", "a", "team.name", "tier-1", "user_group", "0", "a".repeat(64)]) {
    assert.equal(keyProblem(key), undefined, key)
  }
  // 首尾空格不算数：提交时也去掉。
  assert.equal(keyProblem("  customer "), undefined)
})

test("键：没填、格式不对、超长", () => {
  assert.equal(keyProblem(""), "key_required")
  assert.equal(keyProblem("   "), "key_required")
  for (const key of ["Customer", "客户", "a b", "a=b", "a/b", "a:b", "a".repeat(65)]) {
    assert.equal(keyProblem(key), "key_format", key)
  }
})

test("键：mirabase. 开头的由服务保留，只是含有它的不算", () => {
  assert.equal(keyProblem("mirabase.mode"), "key_reserved")
  assert.equal(keyProblem("mirabase."), "key_reserved")
  assert.equal(keyProblem("mirabase"), undefined)
  assert.equal(keyProblem("x.mirabase.mode"), undefined)
})

test("键：身份字段一律拒绝，排在格式之前", () => {
  assert.deepEqual([...IDENTITY_FIELDS].sort(), [
    "capabilities", "entitlements", "principalId", "principal_id", "roles", "tenantId", "tenant_id", "userId", "user_id",
  ])
  for (const key of IDENTITY_FIELDS) assert.equal(keyProblem(key), "key_identity", key)
  // 大写本来过不了格式那一关，但服务端先回的是 403，界面也说成身份字段。
  assert.equal(keyProblem("userId"), "key_identity")
  // 只是长得像的不拦：服务端按整个字段名比。
  assert.equal(keyProblem("user_ids"), undefined)
  assert.equal(keyProblem("role"), undefined)
})

test("键：重复只标后出现的那一个，比较前去掉首尾空格", () => {
  assert.equal(keyProblem("customer", ["tier"]), undefined)
  assert.equal(keyProblem("customer", ["tier", " customer "]), "key_duplicate")
  const problems = draftProblems([row("customer", "acme"), row("tier", "gold"), row("customer", "globex")])
  assert.deepEqual(problems.map((item) => item.key), [undefined, undefined, "key_duplicate"])
})

test("值：没填、超过 256 字节、同一个键里重复", () => {
  assert.equal(valueProblem("acme"), undefined)
  assert.equal(valueProblem("ACME Inc. / 华东"), undefined)
  assert.equal(valueProblem(""), "value_required")
  assert.equal(valueProblem("  "), "value_required")
  assert.equal(valueProblem("a".repeat(256)), undefined)
  assert.equal(valueProblem("a".repeat(257)), "value_too_long")
  // 按字节算：一个汉字三个字节，85 个是 255，86 个是 258。
  assert.equal(valueProblem("客".repeat(85)), undefined)
  assert.equal(valueProblem("客".repeat(86)), "value_too_long")
  assert.equal(valueProblem("acme", ["shared", "acme "]), "value_duplicate")
  // 不同的键可以有相同的值。
  assert.deepEqual(draftProblems([row("customer", "acme", "shared", "acme"), row("owner", "acme")]), [
    { values: [undefined, undefined, "value_duplicate"] }, { values: [undefined] },
  ])
})

test("能不能提交：1 到 8 个键，每个键 1 到 8 个值，没有任何一格有问题", () => {
  const values = (count: number) => Array.from({ length: count }, (_, index) => `v${String(index)}`)
  const keys = (count: number) => Array.from({ length: count }, (_, index) => row(`k${String(index)}`, "v"))
  assert.equal(draftIsValid([row("customer", "acme")]), true)
  assert.equal(draftIsValid(keys(SCOPE_MAX_KEYS)), true)
  assert.equal(draftIsValid([row("customer", ...values(SCOPE_MAX_VALUES))]), true)
  assert.equal(draftIsValid([]), false)
  assert.equal(draftIsValid(keys(SCOPE_MAX_KEYS + 1)), false)
  assert.equal(draftIsValid([row("customer", ...values(SCOPE_MAX_VALUES + 1))]), false)
  assert.equal(draftIsValid([row("customer")]), false)
  assert.equal(draftIsValid([row("", "acme")]), false)
  assert.equal(draftIsValid([row("customer", "")]), false)
  assert.equal(draftIsValid([row("customer", "acme"), row("user_id", "u1")]), false)
  assert.equal(draftIsValid([row("customer", "acme"), row("customer", "globex")]), false)
})

test("请求体的形状：一个值是字符串，几个值是数组且保持次序，首尾空格去掉", () => {
  assert.deepEqual(scopeOfDraft([row(" customer ", " acme", "shared "), row("tier", "gold")]), { customer: ["acme", "shared"], tier: "gold" })
  // 第一个值是写入时落的值，次序不能被排序。
  assert.deepEqual(scopeOfDraft([row("customer", "shared", "acme")]), { customer: ["shared", "acme"] })
})

test("读回：接口给的范围变成表单的行和列表里的那一句", () => {
  const scope = { customer: ["acme", "shared"], tier: "gold" }
  assert.deepEqual(draftOfScope(scope), [row("customer", "acme", "shared"), row("tier", "gold")])
  assert.deepEqual(scopeLines(scope), ["customer = acme, shared", "tier = gold"])
  assert.deepEqual(scopeOfDraft(draftOfScope(scope)), scope)
})
