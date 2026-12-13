import type { Labels, Ontology, OntologyPredicate, OntologyProperty, OntologyRelation, OntologyType, Qualifier } from "./model.js"

/**
 * The core starter ontology, `core@1` (ontology design P0b, section 5; proposal 设计 2).
 *
 * The whole core module is declared so that later phases do not rename anything; P0b extracts the subset whose
 * `coverage` is `extracted` (contracts and organisation roles). Modelling rule (OntoKG): a value that has its own identity
 * and is referred to by other things (a person, a department, a company, a contract) is a relation; otherwise a property.
 * Roles are not types: a company's role in a contract is the `role` qualifier of `party_to`, so one company can be both
 * a supplier and a customer without being split into two entities.
 *
 * Changing a name, a datatype, a cardinality or a declared enum value is a new ontology version (`CORE_ONTOLOGY_VERSION`),
 * and claim ids hash the ontology version's names, so it changes the ids of the claims it touches.
 */
export const CORE_ONTOLOGY_MODULE = "core"
export const CORE_ONTOLOGY_VERSION = 1

const labels = (zh: readonly string[], en: readonly string[]): Labels => ({ zh, en })

const TYPES: readonly OntologyType[] = [
  { name: "Person", identityKeys: ["employee_id", "email"], labels: labels(["人员", "员工"], ["person", "employee"]), coverage: "extracted" },
  { name: "Organization", identityKeys: [], labels: labels(["组织"], ["organization"]), coverage: "abstract" },
  {
    name: "Company", parent: "Organization", identityKeys: ["credit_code"],
    labels: labels(["公司", "企业", "供应商", "客户"], ["company", "supplier", "customer", "vendor"]), coverage: "extracted",
  },
  {
    name: "Department", parent: "Organization", identityKeys: ["department_code"],
    labels: labels(["部门", "中心", "事业部"], ["department", "division"]), coverage: "extracted",
  },
  { name: "Team", parent: "Organization", identityKeys: [], labels: labels(["小组", "团队"], ["team"]), coverage: "extracted" },
  { name: "Role", identityKeys: [], labels: labels(["角色", "岗位"], ["role"]), coverage: "extracted" },
  {
    name: "Contract", identityKeys: ["contract_no"],
    labels: labels(["合同", "协议", "补充协议"], ["contract", "agreement", "amendment"]), coverage: "extracted",
  },
  { name: "Document", identityKeys: [], labels: labels(["文件"], ["document"]), coverage: "evidence" },
  {
    name: "Policy", identityKeys: ["policy_no"],
    labels: labels(["制度", "政策", "办法", "细则", "规定"], ["policy", "rules", "regulation"]), coverage: "extracted",
  },
  { name: "Project", identityKeys: [], labels: labels(["项目"], ["project"]), coverage: "declared" },
  { name: "Product", identityKeys: [], labels: labels(["产品"], ["product"]), coverage: "declared" },
  { name: "System", identityKeys: [], labels: labels(["系统"], ["system"]), coverage: "declared" },
  { name: "Meeting", identityKeys: [], labels: labels(["会议"], ["meeting"]), coverage: "declared" },
  { name: "Decision", identityKeys: [], labels: labels(["决定", "决策"], ["decision"]), coverage: "declared" },
  { name: "Task", identityKeys: [], labels: labels(["任务"], ["task"]), coverage: "declared" },
  { name: "Location", identityKeys: [], labels: labels(["地点"], ["location"]), coverage: "declared" },
  // Untyped entities stay on today's fact path (`canonical_entities`); the ontology layer never writes a Term.
  { name: "Term", identityKeys: [], labels: labels(["术语"], ["term"]), coverage: "not_written" },
]

const CONTRACT_STATUS = ["draft", "active", "expired", "terminated", "suspended"] as const
const AMOUNT_KIND: Qualifier = {
  datatype: "enum", values: ["total", "annual", "monthly"],
  aliases: { 总价: "total", 总额: "total", 合同总价: "total", 年: "annual", 每年: "annual", 年度: "annual", 月: "monthly", 每月: "monthly" },
}
const PARTY_ROLES = [
  "party_a", "party_b", "party_c", "buyer", "seller", "supplier", "customer", "licensor", "licensee", "lessor", "lessee",
  "service_provider", "client", "guarantor", "other",
] as const
const PARTY_ROLE: Qualifier = {
  datatype: "enum", values: PARTY_ROLES,
  aliases: {
    甲方: "party_a", "party a": "party_a", 乙方: "party_b", "party b": "party_b", 丙方: "party_c", "party c": "party_c",
    买方: "buyer", 采购方: "buyer", 需方: "buyer", 卖方: "seller", 供方: "supplier", 供应方: "supplier", 供应商: "supplier",
    客户: "customer", 许可方: "licensor", 被许可方: "licensee", 出租方: "lessor", 承租方: "lessee", 服务方: "service_provider",
    服务提供方: "service_provider", 委托方: "client", 担保方: "guarantor", 保证人: "guarantor",
  },
}
const RESPONSIBILITY_CATEGORIES = [
  "renewal", "execution", "approval", "contact", "project_lead", "technical_lead", "due_diligence", "other",
] as const
const RESPONSIBILITY_CATEGORY: Qualifier = {
  datatype: "enum", values: RESPONSIBILITY_CATEGORIES,
  aliases: {
    续签: "renewal", 续签负责人: "renewal", 续约: "renewal", 执行: "execution", 经办: "execution", 经办人: "execution",
    审批: "approval", 联系人: "contact", 对接: "contact", 对接人: "contact", "point of contact": "contact",
    项目负责人: "project_lead", 技术负责人: "technical_lead", 尽调: "due_diligence", 尽职调查: "due_diligence",
  },
}
const ORG: Qualifier = { datatype: "string" }
/**
 * The rule a policy value belongs to, in canonical form (`knowledge/ontology/policy-rules.ts`, `ruleKey`): what it
 * limits or who approves what, under which conditions (`limit|住宿|一线`, `approval|合同签署|(500000,3000000]`). One
 * current value per rule; versions of one policy (one `policy_no`) replace each other's rules by effective date.
 */
const RULE: Qualifier = { datatype: "string" }

const property = (
  name: string, domain: readonly string[], datatype: OntologyProperty["datatype"], rest: Partial<Omit<OntologyProperty, "kind" | "name" | "domain" | "datatype">> & Pick<OntologyProperty, "labels">,
): OntologyProperty => ({
  kind: "property", name, domain, datatype, cardinality: "single", timeVarying: false, qualifiers: {}, coverage: "extracted", ...rest,
})

const relation = (
  name: string, domain: readonly string[], range: readonly string[], rest: Partial<Omit<OntologyRelation, "kind" | "name" | "domain" | "range">> & Pick<OntologyRelation, "labels">,
): OntologyRelation => ({
  kind: "relation", name, domain, range, cardinality: "multi", timeVarying: false, qualifiers: {}, coverage: "extracted", ...rest,
})

const PREDICATES: readonly OntologyPredicate[] = [
  // ---- Person ----------------------------------------------------------------------------------------------------
  property("name", ["Person", "Department", "Team", "Role"], "string", { cardinality: "multi", nameKind: "name", labels: labels(["姓名", "名称"], ["name"]) }),
  property("employee_id", ["Person"], "string", { identityKey: "employee_id", labels: labels(["工号"], ["employee id"]) }),
  property("email", ["Person"], "string", { identityKey: "email", labels: labels(["邮箱"], ["email"]) }),
  // `org` is free text (the organisation the title is held in): one current title per organisation.
  property("title", ["Person"], "string", { singlePer: "org", timeVarying: true, qualifiers: { org: ORG }, labels: labels(["职务", "职位"], ["title"]) }),
  property("join_date", ["Person"], "date", { labels: labels(["入职日期"], ["join date"]) }),
  property("leave_date", ["Person"], "date", { labels: labels(["离职日期"], ["leave date"]) }),
  // A nickname or other informal name (大明, Vincent): found by name lookup, never the person's display name.
  property("alias", ["Person"], "string", { cardinality: "multi", nameKind: "short", labels: labels(["昵称", "别名"], ["nickname", "alias"]) }),
  // A grade or level (经理, 总监, P7): one at a time, over the period of a tenure.
  property("grade", ["Person"], "string", { timeVarying: true, labels: labels(["职级", "级别"], ["grade", "level"]) }),
  // ---- Company ---------------------------------------------------------------------------------------------------
  property("legal_name", ["Company"], "string", { cardinality: "multi", nameKind: "legal", labels: labels(["公司名称", "全称"], ["legal name"]) }),
  property("short_name", ["Company"], "string", { cardinality: "multi", nameKind: "short", labels: labels(["简称"], ["short name"]) }),
  property("credit_code", ["Company"], "string", {
    identityKey: "credit_code", format: /^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/u,
    labels: labels(["统一社会信用代码"], ["credit code"]),
  }),
  // ---- Contract --------------------------------------------------------------------------------------------------
  property("contract_no", ["Contract"], "string", { identityKey: "contract_no", labels: labels(["合同编号"], ["contract number"]) }),
  property("title", ["Contract"], "string", { labels: labels(["合同名称"], ["contract title"]) }),
  property("signed_date", ["Contract"], "date", { labels: labels(["签订日期"], ["signed date"]) }),
  property("effective_date", ["Contract", "Policy"], "date", { labels: labels(["生效日期", "施行日期"], ["effective date"]) }),
  property("expiry_date", ["Contract"], "date", { timeVarying: true, labels: labels(["到期日"], ["expiry date"]) }),
  property("amount", ["Contract"], "money", { singlePer: "kind", timeVarying: true, qualifiers: { kind: AMOUNT_KIND }, labels: labels(["金额"], ["amount"]) }),
  property("status", ["Contract"], "enum", {
    timeVarying: true, enumValues: CONTRACT_STATUS,
    enumAliases: {
      草稿: "draft", 生效: "active", 生效中: "active", 执行中: "active", 有效: "active", 已到期: "expired", 到期: "expired",
      过期: "expired", 终止: "terminated", 已终止: "terminated", 解除: "terminated", 暂停: "suspended", 中止: "suspended",
    },
    labels: labels(["状态"], ["status"]),
  }),
  property("renewal_terms", ["Contract"], "string", { labels: labels(["续约条款"], ["renewal terms"]) }),
  // ---- Policy ----------------------------------------------------------------------------------------------------
  property("policy_no", ["Policy"], "string", { identityKey: "policy_no", labels: labels(["制度编号", "文件编号"], ["policy number"]) }),
  property("version", ["Policy"], "string", { timeVarying: true, labels: labels(["版本"], ["version"]) }),
  // A cap or allowance: the amount a rule allows (住宿上限 600 元/晚 for 一线城市).
  property("limit_rule", ["Policy"], "money", { singlePer: "rule", timeVarying: true, qualifiers: { rule: RULE }, labels: labels(["上限", "标准", "限额"], ["limit", "cap"]) }),
  // An approval authority: who approves within an amount range (单次差旅预算超过 30,000 元由运营副总裁审批).
  property("approval_rule", ["Policy"], "string", { singlePer: "rule", timeVarying: true, qualifiers: { rule: RULE }, labels: labels(["审批权限", "签署权限"], ["approval authority"]) }),
  // ---- Department ------------------------------------------------------------------------------------------------
  property("department_code", ["Department"], "string", { identityKey: "department_code", labels: labels(["部门编码"], ["department code"]) }),
  // ---- Relations -------------------------------------------------------------------------------------------------
  relation("member_of", ["Person"], ["Department", "Team"], {
    timeVarying: true, qualifiers: { primary: { datatype: "boolean" } }, labels: labels(["隶属", "所属部门", "归属"], ["member of", "belongs to"]),
  }),
  relation("employed_by", ["Person"], ["Company"], { timeVarying: true, labels: labels(["所属公司", "任职公司"], ["employed by", "works for"]) }),
  relation("reports_to", ["Person"], ["Person"], { cardinality: "single", timeVarying: true, labels: labels(["直属上级", "汇报给"], ["reports to", "manager"]) }),
  relation("holds_role", ["Person"], ["Role"], { timeVarying: true, qualifiers: { org: ORG }, labels: labels(["担任", "任"], ["serves as"]) }),
  relation("responsible_for", ["Person", "Department", "Team"], ["Contract", "Company", "Project", "System", "Product", "Policy"], {
    cardinality: "inverse_single", singlePer: "category", timeVarying: true, qualifiers: { category: RESPONSIBILITY_CATEGORY },
    labels: labels(["负责", "牵头", "经办", "对接", "联系人", "续签负责人"], ["responsible for", "owner", "point of contact"]),
  }),
  relation("party_to", ["Company", "Person"], ["Contract"], {
    qualifiers: { role: PARTY_ROLE }, labels: labels(["甲方", "乙方", "丙方", "买方", "卖方", "供方", "需方"], ["party", "buyer", "seller", "licensor"]),
  }),
  relation("supplier_of", ["Company"], ["Company"], { timeVarying: true, labels: labels(["供应商"], ["supplier of"]) }),
  relation("customer_of", ["Company"], ["Company"], { timeVarying: true, labels: labels(["客户"], ["customer of"]) }),
  relation("amends", ["Contract"], ["Contract"], { cardinality: "single", labels: labels(["补充", "修改", "变更"], ["amends", "supplements"]) }),
  relation("part_of", ["Department", "Team"], ["Department", "Company"], { cardinality: "single", timeVarying: true, labels: labels(["下属", "隶属于"], ["part of"]) }),
  relation("supersedes", ["Document", "Policy"], ["Document", "Policy"], { cardinality: "single", coverage: "declared", labels: labels(["取代", "废止"], ["supersedes"]) }),
  // A supplement or local rule issued under a company policy (依据《差旅与费用报销制度》（POL-FIN-003））: where it states
  // a rule the parent also states, the parent's current value decides (`current.ts`, `policyOverrides`).
  relation("based_on", ["Policy"], ["Policy"], { labels: labels(["依据", "根据"], ["based on", "pursuant to"]) }),
  relation("owned_by", ["Policy"], ["Person", "Team", "Department"], { timeVarying: true, coverage: "declared", labels: labels(["归口"], ["owned by"]) }),
  relation("applies_to", ["Policy"], ["Team", "Department", "Role", "Location"], { coverage: "declared", labels: labels(["适用于"], ["applies to"]) }),
  relation("decided_in", ["Decision"], ["Meeting"], { coverage: "declared", labels: labels(["决定于"], ["decided in"]) }),
  relation("mentions", ["Document"], TYPES.map((type) => type.name).filter((name) => name !== "Term"), { coverage: "declared", labels: labels(["提及"], ["mentions"]) }),
]

export const CORE_ONTOLOGY: Ontology = {
  module: CORE_ONTOLOGY_MODULE,
  version: CORE_ONTOLOGY_VERSION,
  types: TYPES,
  predicates: PREDICATES,
}

/** `Person` → its type; undefined for a name outside the ontology. */
export function ontologyType(name: string, ontology: Ontology = CORE_ONTOLOGY): OntologyType | undefined {
  return ontology.types.find((type) => type.name === name)
}

/** The type and its ancestors, nearest first. */
export function typeLineage(name: string, ontology: Ontology = CORE_ONTOLOGY): readonly string[] {
  const out: string[] = []
  let current = ontologyType(name, ontology)
  while (current !== undefined && !out.includes(current.name)) {
    out.push(current.name)
    current = current.parent === undefined ? undefined : ontologyType(current.parent, ontology)
  }
  return out
}

/** Whether `type` is `expected` or one of its subtypes. */
export function isSubtypeOf(type: string, expected: string, ontology: Ontology = CORE_ONTOLOGY): boolean {
  return typeLineage(type, ontology).includes(expected)
}

/**
 * The predicate a claim names, for a subject type. A name can be declared on several types with different meanings
 * (`title` of a Person is a job title, of a Contract its name), so properties are looked up by name and subject type.
 */
export function predicateFor(name: string, subjectType: string, ontology: Ontology = CORE_ONTOLOGY): OntologyPredicate | undefined {
  const named = ontology.predicates.filter((predicate) => predicate.name === name)
  return named.find((predicate) => predicate.domain.some((domain) => isSubtypeOf(subjectType, domain, ontology))) ?? named[0]
}

/** Every predicate name the ontology declares. */
export function predicateNames(ontology: Ontology = CORE_ONTOLOGY): readonly string[] {
  return [...new Set(ontology.predicates.map((predicate) => predicate.name))]
}

/**
 * Structural checks of a declaration, run by the tests and at module load of an ontology that is not the core one:
 * every parent, domain and range type exists, enum values are unique, aliases map to declared values, a `singlePer`
 * names a declared qualifier, identity keys of properties are declared on their domain type, no inheritance cycle.
 * Returns the problems; an empty list is a valid declaration.
 */
export function ontologyProblems(ontology: Ontology): readonly string[] {
  const problems: string[] = []
  const names = new Set<string>()
  for (const type of ontology.types) {
    if (names.has(type.name)) problems.push(`type ${type.name} declared twice`)
    names.add(type.name)
  }
  for (const type of ontology.types) {
    if (type.parent !== undefined && !names.has(type.parent)) problems.push(`type ${type.name}: unknown parent ${type.parent}`)
    const seen = new Set<string>()
    let current: OntologyType | undefined = type
    while (current?.parent !== undefined) {
      if (seen.has(current.name)) { problems.push(`type ${type.name}: inheritance cycle`); break }
      seen.add(current.name)
      current = ontologyType(current.parent, ontology)
    }
  }
  const qualifierProblems = (owner: string, qualifiers: Readonly<Record<string, Qualifier>>): void => {
    for (const [key, qualifier] of Object.entries(qualifiers)) {
      const values = qualifier.values ?? []
      if (new Set(values).size !== values.length) problems.push(`${owner}: qualifier ${key} repeats a value`)
      for (const [alias, value] of Object.entries(qualifier.aliases ?? {})) {
        if (!values.includes(value)) problems.push(`${owner}: alias ${alias} of qualifier ${key} maps to undeclared ${value}`)
      }
    }
  }
  const keyed = new Set<string>()
  for (const predicate of ontology.predicates) {
    const owner = `${predicate.kind} ${predicate.name}`
    for (const type of predicate.domain) if (!names.has(type)) problems.push(`${owner}: unknown domain ${type}`)
    for (const type of predicate.domain) {
      const signature = `${predicate.name}@${type}`
      if (keyed.has(signature)) problems.push(`${owner}: declared twice on ${type}`)
      keyed.add(signature)
    }
    if (predicate.singlePer !== undefined && predicate.qualifiers[predicate.singlePer] === undefined) {
      problems.push(`${owner}: singlePer ${predicate.singlePer} is not a qualifier`)
    }
    qualifierProblems(owner, predicate.qualifiers)
    if (predicate.kind === "relation") {
      for (const type of predicate.range) if (!names.has(type)) problems.push(`${owner}: unknown range ${type}`)
      if (predicate.cardinality === "inverse_single" && predicate.singlePer === undefined) problems.push(`${owner}: inverse_single needs singlePer`)
    } else {
      if (predicate.datatype === "enum") {
        const values = predicate.enumValues ?? []
        if (values.length === 0) problems.push(`${owner}: enum without values`)
        if (new Set(values).size !== values.length) problems.push(`${owner}: enum repeats a value`)
        for (const [alias, value] of Object.entries(predicate.enumAliases ?? {})) {
          if (!values.includes(value)) problems.push(`${owner}: alias ${alias} maps to undeclared ${value}`)
        }
      } else if (predicate.enumValues !== undefined) problems.push(`${owner}: enum values on a ${predicate.datatype} property`)
      if (predicate.identityKey !== undefined) {
        for (const type of predicate.domain) {
          if (!(ontologyType(type, ontology)?.identityKeys ?? []).includes(predicate.identityKey)) {
            problems.push(`${owner}: identity key ${predicate.identityKey} is not declared on ${type}`)
          }
        }
      }
      if (predicate.cardinality === "multi" && predicate.singlePer !== undefined) problems.push(`${owner}: singlePer on a multi property`)
    }
  }
  return problems
}
