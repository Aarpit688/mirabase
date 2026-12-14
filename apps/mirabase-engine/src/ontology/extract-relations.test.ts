import { expect, test } from "vitest"

import { extractEntryKnowledge } from "./extract.js"

// Synthetic development fixtures, composed separately from extract.test.ts before extending the grammar.
// Each row lists all gold directed relationships, including ones the conservative parser may miss.
const fixtures: readonly [string, readonly string[]][] = [
  ["Employee: Nina Vale\nDirect manager: Simon Merrick", ["Nina Vale | reports_to | Simon Merrick"]],
  ["Employee: Owen Blake | Department: Customer Support", ["Owen Blake | member_of | Customer Support"]],
  ["Department: Payroll\nParent department: Finance", ["Payroll | part_of | Finance"]],
  ["Contract ID: KP-307\nPerson responsible: Elaine Ward", ["Elaine Ward | responsible_for | KP-307"]],
  ["Cora Ellison reports directly to Martin Hale.", ["Cora Ellison | reports_to | Martin Hale"]],
  ["Devon Hart is a member of the Risk Management Department.", ["Devon Hart | member_of | Risk Management Department"]],
  ["The Service Desk is part of Information Technology.", ["Service Desk | part_of | Information Technology"]],
  ["Joanna Reid is responsible for contract LT-45.", ["Joanna Reid | responsible_for | LT-45"]],
  ["Employee: Max Conley\nDepartment: Purchasing\nReports to: Beth Alden", ["Max Conley | member_of | Purchasing", "Max Conley | reports_to | Beth Alden"]],
  ["Asha Bell works in Product Design. Product Design is part of the Engineering Division.", ["Asha Bell | member_of | Product Design", "Product Design | part_of | Engineering Division"]],
  ["Department: Recruiting; Parent department: Human Resources\nDepartment: Quality Assurance; Parent department: Operations", ["Recruiting | part_of | Human Resources", "Quality Assurance | part_of | Operations"]],
  ["Neil Fraser is responsible for contract AB-164. Lila Warren is responsible for contract DC-62.", ["Neil Fraser | responsible_for | AB-164", "Lila Warren | responsible_for | DC-62"]],
  ["Employee: Tessa Marsh | Manager: Peter Doran\nEmployee: Jonah Ellis | Manager: Nia Rowan", ["Tessa Marsh | reports_to | Peter Doran", "Jonah Ellis | reports_to | Nia Rowan"]],
  ["Felix Lane belongs to the Contracts Department. Felix Lane is responsible for contract V7-201.", ["Felix Lane | member_of | Contracts Department", "Felix Lane | responsible_for | V7-201"]],
  ["Iris Payne used to report to Ellis Dunley. Iris Payne now reports to Anne Mercer.", ["Iris Payne | reports_to | Anne Mercer"]],
  ["Is Dana Moss responsible for contract J-83? The current register lists the following.\nContract number: J-83\nPerson responsible: Ross Palmer", ["Ross Palmer | responsible_for | J-83"]],
  ["Before the reorganization, Jon Larkin reported to Mona Kemp.", []],
  ["Maya Grant used to work in the Logistics Department.", []],
  ["The Billing Department was formerly part of Customer Operations.", []],
  ["Alice Benton is not responsible for contract FE-407.", []],
  ["Adam Field does not report to Julia Parks.", []],
  ["Rita Wade might be a member of the Compliance Department.", []],
  ["It is unclear whether Internal Audit is part of Finance.", []],
  ["If the bid is accepted, Ezra Mann will be responsible for contract RP-59.", []],
  ["If we merge the two offices, Leah Wells will report to Conrad Shaw.", []],
  ["The training exercise asks you to translate “Evan Bellmont is a member of the Sales Department.”", []],
  ["The draft uses “Payroll is part of Operations” as a placeholder, pending review.", []],
  ["Is Paige Dunn responsible for contract T-750?", []],
  ["Does Omar Vance report directly to Greta Winsley?", []],
  ["Anita Foley sent the signed copy of contract Q-510 to Jacob Nash.", []],
  ["员工姓名：周若宁\n直属上级：陆明远", ["周若宁 | reports_to | 陆明远"]],
  ["姓名：陈安澜；所属部门：市场部", ["陈安澜 | member_of | 市场部"]],
  ["部门：结算组\n上级部门：财务部", ["结算组 | part_of | 财务部"]],
  ["合同编号：HZ-681\n负责人：林知夏", ["林知夏 | responsible_for | HZ-681"]],
  ["许嘉禾直接向罗文清汇报。", ["许嘉禾 | reports_to | 罗文清"]],
  ["姜子涵是客户服务部的成员。", ["姜子涵 | member_of | 客户服务部"]],
  ["质量管理部隶属于生产中心。", ["质量管理部 | part_of | 生产中心"]],
  ["合同 QX-96 由王晴川负责。", ["王晴川 | responsible_for | QX-96"]],
  ["员工：方雨薇｜部门：采购部｜直属主管：郭景和", ["方雨薇 | member_of | 采购部", "方雨薇 | reports_to | 郭景和"]],
  ["唐思齐在产品部工作。产品部隶属于研发中心。", ["唐思齐 | member_of | 产品部", "产品部 | part_of | 研发中心"]],
  ["招聘组归属人力资源部，客服组归属运营部。", ["招聘组 | part_of | 人力资源部", "客服组 | part_of | 运营部"]],
  ["合同编号：BA-317；合同负责人：赵宁安\n合同编号：PC-702；合同负责人：魏明舒", ["赵宁安 | responsible_for | BA-317", "魏明舒 | responsible_for | PC-702"]],
  ["韩秋月向徐以恒汇报。何书源向钱静怡汇报。", ["韩秋月 | reports_to | 徐以恒", "何书源 | reports_to | 钱静怡"]],
  ["彭予欣属于法务部。彭予欣负责合同 R8-42。", ["彭予欣 | member_of | 法务部", "彭予欣 | responsible_for | R8-42"]],
  ["数据分析组原来隶属于运营部。现在数据分析组隶属于技术部。", ["数据分析组 | part_of | 技术部"]],
  ["张景初是财务部的成员吗？最新员工名册显示，张景初是审计部的成员。", ["张景初 | member_of | 审计部"]],
  ["岗位调整前，杜若琳向夏承宇汇报。", []],
  ["叶知晗曾经在供应链管理部工作。", []],
  ["行政组过去隶属于综合管理部。", []],
  ["合同 NF-35 并非由秦念初负责。", []],
  ["曹思远不向范逸辰汇报。", []],
  ["沈安琪可能属于品牌部。", []],
  ["还不能确定测试组是否隶属于开发部。", []],
  ["如果客户同意续签，就由贺明轩负责合同 ZD-708。", []],
  ["假如分公司成立，冯清和将向朱启航汇报。", []],
  ["请把例句“谢子墨是销售部的成员。”翻译成英文。", []],
  ["模板里的“研究部隶属于战略中心”仅为占位文字。", []],
  ["合同 SF-203 是由郑云舒负责的吗？", []],
  ["宋诗涵的直属上级是梁和煦吗？", []],
  ["孟亦凡将合同 XT-701 的扫描件发给了孙晨雨。", []],
]

test("directed claims must have literal source evidence and keep their subject and object", () => {
  const counts = { en: { hits: 0, gold: 0 }, zh: { hits: 0, gold: 0 } }
  const relations = new Set(["reports_to", "member_of", "part_of", "responsible_for"])
  for (const [content, gold] of fixtures) {
    const result = extractEntryKnowledge({ tenant: "test", entryId: "e", versionId: "v1", spaceId: "s", content })
    const display = (ref: { type: string; ref: string }) =>
      result.entities.find((entity) => entity.type === ref.type && entity.localKey === ref.ref)?.displayName
    const predictions = new Set<string>()
    for (const claim of result.claims) {
      if (claim.object === undefined || !relations.has(claim.predicate)) continue
      const subject = display(claim.subject), object = display(claim.object)
      const triple = [subject, claim.predicate, object].join(" | ")
      expect(gold, content).toContain(triple)
      expect(predictions.has(triple), content).toBe(false)
      predictions.add(triple)
      expect(claim.evidence.length, content).toBeGreaterThan(0)
      for (const set of claim.evidence) {
        const text = set.map((span) => {
          expect(span.versionId).toBe("v1")
          expect(content.slice(span.charStart, span.charEnd)).toBe(span.quote)
          return span.quote
        }).join(" ")
        expect(text).toContain(subject)
        expect(text).toContain(object)
      }
    }
    const scores = counts[/\p{Script=Han}/u.test(content) ? "zh" : "en"]
    scores.hits += predictions.size
    scores.gold += gold.length
  }
  // The two currently unsupported memberships use an untyped workplace and a reported attribution.
  for (const score of Object.values(counts)) {
    expect(score.gold).toBe(22)
    expect(score.hits).toBeGreaterThanOrEqual(21)
  }
})

test("separate examples from current directory records and preserve exact names", () => {
  const content = "For the sample form, use a fictitious entry.\nName: Sara Dewitt\nDepartment: Legal\n\n"
    + "Name: Maeve O'Dell\nDepartment: Sales Operations\nLine manager: Tomás Vidal"
  const result = extractEntryKnowledge({ tenant: "test", entryId: "e", versionId: "v1", spaceId: "s", content })
  expect(result.entities.map((node) => node.displayName).toSorted()).toEqual(["Maeve O'Dell", "Sales Operations", "Tomás Vidal"])
  expect(result.claims.map((claim) => claim.predicate).toSorted()).toEqual(["member_of", "name", "reports_to"])
})

test("an execution contact, an unqualified owner and a renewal owner keep distinct categories", () => {
  const content = "合同编号：XY-019，负责人：张伟\n经办人：季如心\n续签负责人：林宁"
  const result = extractEntryKnowledge({ tenant: "test", entryId: "e", versionId: "v1", spaceId: "s", content })
  const roles = result.claims.filter((claim) => claim.predicate === "responsible_for")
  expect(roles.map((claim) => claim.qualifierKey).toSorted()).toEqual(["category=execution", "category=other", "category=renewal"])
})
