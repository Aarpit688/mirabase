import { expect, test } from "vitest"

import { EXPLICIT_MAX_CONTENT, extractEntryKnowledge } from "./extract.js"
import { valueKey } from "./values.js"

const base = { tenant: "tenant", entryId: "entry", spaceId: "space", versionId: "v1" }
const extract = (content: string) => extractEntryKnowledge({ ...base, content })

// Compare exact directed triples including qualifiers. Extra predictions fail just like missing or reversed ones.
const positives: readonly [string, readonly string[]][] = [
  ["合同编号：cy-001\n合同名称：采购合同\n到期日：2028年2月29日\n续签负责人：张伟", [
    "Contract 采购合同 contract_no s:cy-001", "Contract 采购合同 title s:采购合同",
    "Contract 采购合同 expiry_date d:2028-02-29", "Person 张伟 responsible_for[category=renewal] Contract 采购合同",
  ]],
  ["Contract number: CY-001; Contract title: Purchase Agreement; Expiry date: June 30, 2026; Renewal owner: Alice Chen", [
    "Contract Purchase Agreement contract_no s:cy-001", "Contract Purchase Agreement title s:purchase agreement",
    "Contract Purchase Agreement expiry_date d:2026-06-30", "Person Alice Chen responsible_for[category=renewal] Contract Purchase Agreement",
  ]],
  ["合同编号：HY-2026-10\n合同总价：人民币20万元\n甲方：星辰科技有限公司\n乙方：远方物流有限公司\n经办人：李娜", [
    "Contract HY-2026-10 contract_no s:hy-2026-10", "Contract HY-2026-10 amount[kind=total] m:CNY:200000.00",
    "Company 星辰科技有限公司 party_to[role=party_a] Contract HY-2026-10",
    "Company 远方物流有限公司 party_to[role=party_b] Contract HY-2026-10",
    "Person 李娜 responsible_for[category=execution] Contract HY-2026-10",
  ]],
  ["姓名：张伟；工号：E001；所属部门：财务部；直属上级：李娜", [
    "Person 张伟 name s:张伟", "Person 张伟 employee_id s:e001", "Person 张伟 member_of Department 财务部", "Person 张伟 reports_to Person 李娜",
  ]],
  ["Employee: Alice Chen\nEmployee ID: E001\nEmail: ALICE@example.org\nDepartment: Finance\nManager: Bob Li", [
    "Person Alice Chen name s:alice chen", "Person Alice Chen employee_id s:e001", "Person Alice Chen email s:alice@example.org",
    "Person Alice Chen member_of Department Finance", "Person Alice Chen reports_to Person Bob Li",
  ]],
  ["部门：采购部\n部门编码：PR-10\n上级部门：运营部", [
    "Department 采购部 name s:采购部", "Department 采购部 department_code s:pr-10", "Department 采购部 part_of Department 运营部",
  ]],
  ["Department: Payroll\nParent department: Finance", ["Department Payroll name s:payroll", "Department Payroll part_of Department Finance"]],
  ["采购合同 CY-001 到期日为 2026-06-30。\n张伟负责续签合同 CY-001。", [
    "Contract 采购合同 contract_no s:cy-001", "Contract 采购合同 title s:采购合同", "Contract 采购合同 expiry_date d:2026-06-30",
    "Person 张伟 responsible_for[category=renewal] Contract 采购合同",
  ]],
  ["Contract CY-001 expires on 2026-06-30.\nAlice Chen is responsible for renewal of contract CY-001.", [
    "Contract CY-001 contract_no s:cy-001", "Contract CY-001 expiry_date d:2026-06-30",
    "Person Alice Chen responsible_for[category=renewal] Contract CY-001",
  ]],
  ["Alice Chen reports to Bob Li.", ["Person Alice Chen reports_to Person Bob Li"]],
  ["张伟汇报给李娜。", ["Person 张伟 reports_to Person 李娜"]],
  ["曾雨晴汇报给李若涵。", ["Person 曾雨晴 reports_to Person 李若涵"]],
  ["张伟隶属于财务部。", ["Person 张伟 member_of Department 财务部"]],
  ["Alice Chen is a member of the Finance department.", ["Person Alice Chen member_of Department Finance"]],
]

test.each(positives)("explicit claims in %s", (content, expected) => {
  const { entities, claims } = extract(content)
  const display = (ref: { type: string; ref: string } | undefined) => entities.find((node) => node.localKey === ref?.ref && node.type === ref.type)?.displayName
  const triples = claims.map((claim) => {
    const subject = `${claim.subject.type} ${display(claim.subject)}`
    const predicate = claim.predicate + (claim.qualifierKey === "" ? "" : `[${claim.qualifierKey}]`)
    const target = claim.value === undefined ? `${claim.object?.type} ${display(claim.object)}` : valueKey(claim.value)
    return `${subject} ${predicate} ${target}`
  })
  expect(triples.toSorted()).toEqual(expected.toSorted())
  for (const claim of claims) {
    expect(claim).toMatchObject({ validationStatus: "accepted", explicitness: "explicit", polarity: "positive", modality: "stated" })
    expect(claim.reviewState).toBeUndefined()
  }
})

const negatives = [
  "Alice Chen does not report to Bob Li.", "Alice Chen no longer reports to Bob Li.", "Alice Chen reports to Bob Li?",
  "Alice Chen reports to Bob Li or Eve Wang.", "Alice Chen reports to Alice Chen.", "张伟不负责续签合同 CY-001。",
  "张伟将负责续签合同 CY-001。", "张伟或李娜负责续签合同 CY-001。", "张伟不再汇报给李娜。", "张伟负责续签。",
  "张伟无需负责续签合同 CY-001。", "张伟没负责续签合同 CY-001。", "他们负责续签合同 CY-001。", "姓名：张伟\n所属部门：财务部或运营部",
  "Team Lead reports to Bob Li.", "Department: Finance\nDepartment code: TBD", "Employee: Alice Chen\nEmail: alice..chen@example.org",
  "Contract CY-001 might expire on 2026-06-30.", "Contract CY-001 expires on 03/04/2026.", "合同 CY-001 于2026年2月29日到期。",
  "合同编号：待确认\n到期日：2026-06-30", "Employee: Alice Chen\nManager: TBD", "Manager: Alice Chen\nDepartment: Finance",
  "合同编号：CY-001\n合同编号：CY-002\n到期日：2026-06-30", "合同编号：CY-001\n姓名：王强\n续签负责人：张伟",
  "员工：张伟\n工号：E001\n\n员工：王强\n工号：E001", "If Alice Chen reports to Bob Li.", "Alice Chen works near Bob Li.",
  "# Example\n\n```text\nAlice Chen reports to Bob Li.\n```", "> Alice Chen reports to Bob Li.", "    Alice Chen reports to Bob Li.",
]

test.each(negatives)("abstains on %s", (content) => {
  expect(extract(content)).toMatchObject({ claims: [], entities: [] })
})

test("mentions and every evidence item round-trip through the original UTF-16 document including CRLF and repeated text", () => {
  const content = "# 📃 Contract\r\n\r\n  - 合同编号：cy-001\r\n  - 合同名称：采购合同\r\n  - 到期日：2026-06-30\r\n\r\n合同 CY-001 于2026年6月30日到期。"
  const result = extract(content)
  expect(extract(content)).toEqual(result)
  expect(result).toMatchObject({ ...base, extractorKind: "explicit", extractorVersion: "explicit@1" })
  expect(result.entities).toHaveLength(1)
  expect(result.claims.map((claim) => claim.statement)).toEqual(["- 合同编号：cy-001", "- 合同名称：采购合同", "- 到期日：2026-06-30"])
  expect(result.entities[0]).toMatchObject({
    localKey: "k:contract_no:CY-001", displayName: "采购合同", keys: [{ kind: "contract_no", value: "CY-001" }],
  })
  const dates = result.claims.filter((claim) => claim.predicate === "expiry_date")
  expect(dates).toHaveLength(1)
  expect(dates[0]?.evidence.map((set) => set.map((item) => item.quote))).toEqual([
    ["- 合同编号：cy-001", "- 合同名称：采购合同", "- 到期日：2026-06-30"], ["合同 CY-001 于2026年6月30日到期。"],
  ])
  for (const item of result.claims.flatMap((claim) => claim.evidence.flat())) {
    expect(item).toMatchObject({ versionId: "v1", entryId: "entry" })
    expect(content.slice(item.charStart, item.charEnd)).toBe(item.quote)
  }
  for (const entity of result.entities) {
    expect(entity.mentions?.length).toBeGreaterThan(0)
    for (const item of entity.mentions ?? []) expect(content.slice(item.charStart, item.charEnd)).toBe(item.surface)
  }
  const edited = extractEntryKnowledge({ ...base, versionId: "v2", content: content.replaceAll("2026", "2027") })
  expect(edited.entities).toEqual(result.entities)
  expect(edited.claims.flatMap((claim) => claim.evidence.flat()).every((item) => item.versionId === "v2")).toBe(true)
})

test("rejects both competing values for one key or owner slot and prunes orphaned people", () => {
  const first = "合同编号：CY-001\n到期日：2026-06-30\n续签负责人：张伟"
  const other = "合同编号：CY-001\n到期日：2027-06-30\n续签负责人：李娜"
  for (const content of [`${first}\n\n${other}`, `${other}\n\n${first}`]) {
    const result = extract(content)
    expect(result.claims.map((claim) => claim.predicate)).toEqual(["contract_no"])
    expect(result.entities.map((entity) => entity.type)).toEqual(["Contract"])
  }
})

test("homonyms stay separate, a reference by name alone selects neither", () => {
  const result = extract("姓名：张伟\n工号：E001\n\n姓名：张伟\n工号：E002\n\n张伟负责续签合同 CY-001。")
  expect(result.entities.filter((entity) => entity.type === "Person").map((entity) => entity.localKey))
    .toEqual(["k:employee_id:E001", "k:employee_id:E002"])
  expect(result.claims.some((claim) => claim.predicate === "responsible_for")).toBe(false)
})

test("malformed properties never acquire a default date, currency or responsible person", () => {
  const result = extract("合同编号：CY-001\n到期日：2026-02-30\n合同总价：10000\n续签负责人：待定")
  expect(result.claims.map((claim) => claim.predicate)).toEqual(["contract_no"])
})

test("rejects oversized inputs whole, including one too many claims after valid records", () => {
  for (const tail of [" ".repeat(EXPLICIT_MAX_CONTENT), "x".repeat(513), "Alice Chen reports to Bob Li.\n".repeat(128), "\0"]) {
    expect(extract(`合同编号：CY-001\n\n${tail}`)).toMatchObject({ entities: [], claims: [] })
  }
})
