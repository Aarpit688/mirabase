import { expect, test } from "vitest"

import { extractEntryKnowledge } from "./extract.js"

const read = (content: string) => extractEntryKnowledge({ tenant: "org", spaceId: "office", entryId: "memo", versionId: "v3", content })

const cases: readonly [string, ...string[]][] = [
  ["Dalia Ross, Nina Chu and Oscar Yang all report directly to Fiona Hart.",
    "Dalia Ross reports_to Fiona Hart", "Nina Chu reports_to Fiona Hart", "Oscar Yang reports_to Fiona Hart"],
  ["Mina Walsh is the line manager of Dan Xu and Peter Kwan.",
    "Dan Xu reports_to Mina Walsh", "Peter Kwan reports_to Mina Walsh"],
  ["Both Andrea Song and Rita Finch report to Paul May.", "Andrea Song reports_to Paul May", "Rita Finch reports_to Paul May"],
  ["Among Andrea Song's direct reports are Rita Finch and Paul May.", "Paul May reports_to Andrea Song", "Rita Finch reports_to Andrea Song"],
  ["吴欣的直线经理是乔青。", "吴欣 reports_to 乔青"],
  ["Kelly Cheng oversees the execution of contract RS-441.", "Kelly Cheng responsible_for RS-441"],
  ["Execution of contract RS-441 is the responsibility of Kelly Cheng.", "Kelly Cheng responsible_for RS-441"],
  ["Tomas Reed’s direct supervisor is Pablo Silva.", "Tomas Reed reports_to Pablo Silva"],
  ["林芷与吴欣均直接向蒋新汇报工作。", "林芷 reports_to 蒋新", "吴欣 reports_to 蒋新"],
  ["乔青是高飞、路宁的直属领导。", "高飞 reports_to 乔青", "路宁 reports_to 乔青"],
  ["江雪的直接下属包括陈波和方琴。", "陈波 reports_to 江雪", "方琴 reports_to 江雪"],
  ["The members of the Design Department are Irene Lau and Mary Scott.",
    "Irene Lau member_of Design Department", "Mary Scott member_of Design Department"],
  ["Brian Burke and André Curtis work in the Audit department.", "Brian Burke member_of Audit", "André Curtis member_of Audit"],
  ["法律部的成员有任玲、徐菲、杨旭。", "任玲 member_of 法律部", "徐菲 member_of 法律部", "杨旭 member_of 法律部"],
  ["吴珍和李焕都在培训部任职。", "吴珍 member_of 培训部", "李焕 member_of 培训部"],
  ["Operations has subdepartments Payroll and Recruiting.", "Payroll part_of Operations", "Recruiting part_of Operations"],
  ["The Safety Unit and the Claims Unit are part of the Operations Division.",
    "Safety Unit part_of Operations Division", "Claims Unit part_of Operations Division"],
  ["The Operations Division includes the Sales Department and the Support Department.",
    "Sales Department part_of Operations Division", "Support Department part_of Operations Division"],
  ["市场部下设调研组、宣传组及渠道组。", "调研组 part_of 市场部", "宣传组 part_of 市场部", "渠道组 part_of 市场部"],
  ["采购部和品管部均隶属于运营中心。", "采购部 part_of 运营中心", "品管部 part_of 运营中心"],
  ["Ellen West owns contracts BC-39, LT-2, and MX-07.",
    "Ellen West responsible_for BC-39", "Ellen West responsible_for LT-2", "Ellen West responsible_for MX-07"],
  ["Contract J4 and contract F8 are managed by Lisa Ryan.", "Lisa Ryan responsible_for J4", "Lisa Ryan responsible_for F8"],
  ["The owner of contract GB-88 is Alex Moore.", "Alex Moore responsible_for GB-88"],
  ["贺云管理合同 TF-43 及合同 TF-71。", "贺云 responsible_for TF-43", "贺云 responsible_for TF-71"],
  ["Contracts K4 and P5 are the responsibility of Lee Dean.", "Lee Dean responsible_for K4", "Lee Dean responsible_for P5"],
  ["赵蕾目前负责合同 R-17 和 R-18。", "赵蕾 responsible_for R-17", "赵蕾 responsible_for R-18"],
  ["合同 AS-26、AS-48 均由韦昕跟进。", "韦昕 responsible_for AS-26", "韦昕 responsible_for AS-48"],
  ["殷虹是合同 AL-50 的负责人。", "殷虹 responsible_for AL-50"],
]

test.each(cases)("source-grounded coordination and direction in %s", (sentence, ...wanted) => {
  const content = "# 📎\r\n\r\n  " + sentence
  const result = read(content)
  expect(read(content)).toEqual(result)
  const display = (ref: { type: string; ref: string }) =>
    result.entities.find((item) => item.type === ref.type && item.localKey === ref.ref)?.displayName
  const facts = result.claims.flatMap((claim) => {
    if (claim.object === undefined) return []
    for (const span of claim.evidence.flat()) {
      expect(span.quote).toBe(sentence)
      expect(content.slice(span.charStart, span.charEnd)).toBe(span.quote)
    }
    return [[display(claim.subject), claim.predicate, display(claim.object)].join(" ")]
  })
  expect(facts.toSorted()).toEqual(wanted.toSorted())
  for (const entity of result.entities) {
    for (const span of entity.mentions ?? []) expect(content.slice(span.charStart, span.charEnd)).toBe(span.surface)
  }
})

test.each([
  "Last Friday, Jo Wall reports to Paul Wu.", "近期调整，魏明和刘畅向林立汇报。", "获批后，吴倩向李天汇报。",
  "郭瑜、郭瑜向古欣汇报。", "Jo Wu and Ray Low report to Jo Wu.",
  "When approved, Mia Park and Sam Hale report to Ada Kent.", "The Audit Department includes Eric Brown.",
  "Xia Wu or Lu Cai owns contract ZZ-18.", "Eli Kent owns contracts TX-5, TX-6 or TX-7.",
  "Rose Hill managed contract T5.", "Contract AC7 is no longer handled by Pete Hill.",
  "Mary King and the Team Lead report to Jane Deng.", "Ira May and Ed Lee report to Pat Yang and Yan Luo.",
  "The Red Desk is under review.", "The book includes the Finance Department.",
  "If Lia Burns reports to Phil White, Jill Ross owns contract TF-52.", "Example:\nArthur Lee owns contract XY-7.",
  "合同 AC7 原由马芳负责。", "采购部原先下辖安全组、检查组。", "采购部计划下设安全组和检查组。",
  "周欣曾负责合同 AC-3。", "合同 Q8、合同 T7 暂由郝明管理。", "模板：合同 T6 和合同 E1 由石飞负责。",
  "高星和温瑶分别向黄宁和吴旭汇报。", "合同 P1、P2 由方涵和郭洋负责。", "陈彤、经理向孙立汇报。",
  "乔卓负责合同 BH-8 和待定。", "拟由谢平负责合同 KA8。", "传闻崔明管理合同 BH-1。", "财务部和谁隶属于总部？",
])("does not salvage part of an ambiguous or qualified assertion: %s", (content) => {
  expect(read(content)).toMatchObject({ claims: [], entities: [] })
})

test("responsibility categories survive inversion and list expansion", () => {
  const text = "合同 C1、C2 的续约由李明负责。合同 C1 由宋新经办。Ada Yu is the point of contact for contract C2."
  const roles = read(text).claims.filter((claim) => claim.predicate === "responsible_for")
  expect(roles.map((claim) => claim.qualifierKey).toSorted()).toEqual(["category=contact", "category=execution", "category=renewal", "category=renewal"])
})

test("the field limit counts expanded rows and rejects the entire document on overflow", () => {
  const statement = "Jill Ross owns contracts TF-52, TF-53, TF-54 and TF-55.\n"
  expect(read(statement.repeat(32)).claims).toHaveLength(8)
  expect(read(statement.repeat(33))).toMatchObject({ claims: [], entities: [] })
})

test.each([
  "Both Andrea Song reports to Paul May.", "Both Jo Wu and Ray Low and Kim Fox report to Mia Park.",
  "Among Kelly Cheng reports to Andrea Song.", "Within Legal Team is part of the Risk Department.",
  "For Tommy Hale reports to Ray Wise.", "In Sales Department is part of the Operations Division.",
  "The Director owns contract L-77.", "Ada Lee reports to The New Manager.", "He is part of the Support Unit.",
  "Under Legal is part of the Risk Division.", "We are members of the Engineering Department.",
  "请高山向周立汇报。", "王琳也负责合同 J-88。", "蒋方汇报给陈宁了。", "乔安在该部门工作。",
  "吴欣现就职于财务部。", "陆启明现隶属于安全组。",
  "来自财务部的团队隶属于公司总部。", "管理部下设了检查组。", "行政处向李杰汇报。",
  "Employee: Jane Ray\nManager: By Ken Wu", "员工：李婷\n所属部门：原先的办公室",
])("role names and sentence fragments cannot become entities in %s", (content) => {
  expect(read(content)).toMatchObject({ claims: [], entities: [] })
})

test("keeps supported names and current rows following a sample section", () => {
  const text = "# Template\n\nMia Bell owns contract H1.\n\n## Example\n\n姓名：齐慧\n所属部门：采购部\n"
    + "# Staff\n\n姓名：梁和煦\n所在部门：计划部\n直属领导：冯丽\n\nEmployee: Asha Wren\nDirect supervisor: Anna Soto"
  expect(read(text).entities.map((entity) => entity.displayName).toSorted()).toEqual(["梁和煦", "计划部", "冯丽", "Anna Soto", "Asha Wren"].toSorted())
})

test("a labeled name can end with a character that would be ambiguous in running prose", () => {
  const names = read("姓名：陈德现\n所属部门：财务部").entities.map((entity) => entity.displayName)
  expect(names).toEqual(expect.arrayContaining(["陈德现", "财务部"]))
})

test("near-matches with long runs of spaces or repeated connectives do not produce partial names", () => {
  const text = "夏玲" + " ".repeat(480) + "向主管汇报情况。\n" + "向".repeat(500) + "汇报情况。"
  expect(read(text)).toMatchObject({ claims: [], entities: [] })
})
