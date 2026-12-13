/**
 * The kind of a question, for entity routing (ontology design P0b, section 11.1). Deterministic: fixed
 * cue words, no model call, no task text in the result. The planner's task kind breaks ties.
 *
 * - `relation`: who is responsible, the counterparty, which party, who someone reports to, which department.
 * - `current_value`: when something expires, how much, what status or title.
 * - `list`: which, list, all.
 * - `history`: what it used to be, earlier, previously.
 * - `other`: none of these; entity routing adds nothing.
 *
 * `history` wins over the others: "原来的负责人是谁" asks for the old value, and only history questions see superseded and
 * ended values. Then `relation`, `current_value` and `list` in that order, because "列出合同的负责人" asks for a relation
 * and "哪些合同什么时候到期" for values.
 */

export type QuestionKind = "relation" | "current_value" | "list" | "history" | "other"

const HISTORY = /以前|原来|之前|曾经|过去|历史|先前|原先|\b(?:previously|used to|before|formerly|earlier|history|was the|were the)\b/iu
const RELATION = /谁负责|负责人|由谁|谁来|对方|甲方|乙方|丙方|签约方|供应商是|客户是|上级|汇报|直属|属于哪个|哪个部门|所在部门|部门是|\b(?:who is responsible|who's responsible|responsible for|counterparty|which party|reports to|report to|manager of|which department|who owns|owner of)\b/iu
const VALUE = /到期|什么时候|何时|多少钱|多少|金额|状态|职务|职位|头衔|生效|签订|签署|日期|期限|\b(?:when|expiry|expire|expires|amount|how much|status|title|effective|signed|date|term)\b/iu
const LIST = /哪些|列出|所有|全部|几个|\b(?:which|list|all|every)\b/iu

/** The planner's task kinds that settle a tie or an `other`; others leave the rules' answer. */
const PLANNED: Readonly<Record<string, QuestionKind>> = { current_state: "current_value", timeline: "history", lookup: "current_value" }

export function questionKind(task: string, plannedKind?: string): QuestionKind {
  if (HISTORY.test(task)) return "history"
  if (RELATION.test(task)) return "relation"
  if (VALUE.test(task)) return "current_value"
  if (LIST.test(task)) return "list"
  return (plannedKind === undefined ? undefined : PLANNED[plannedKind]) ?? "other"
}

/** The predicates a question of this kind asks for first, in order (`entity-route.ts` puts them first on a card). */
export function wantedPredicates(task: string): readonly string[] {
  const wanted: string[] = []
  const add = (pattern: RegExp, ...predicates: readonly string[]): void => {
    if (pattern.test(task)) for (const predicate of predicates) if (!wanted.includes(predicate)) wanted.push(predicate)
  }
  add(/负责|\bresponsib/iu, "responsible_for")
  add(/对方|甲方|乙方|丙方|签约方|\b(?:counterparty|party)\b/iu, "party_to")
  add(/上级|汇报|直属|\breports? to\b|\bmanager\b/iu, "reports_to")
  add(/部门|团队|\b(?:department|team)\b/iu, "member_of", "part_of")
  add(/职务|职位|头衔|\btitle\b/iu, "title", "holds_role")
  add(/到期|期限|\bexpir/iu, "expiry_date", "renewal_terms")
  add(/生效|\beffective\b/iu, "effective_date")
  add(/签订|签署|\bsigned\b/iu, "signed_date")
  add(/金额|多少钱|价款|\b(?:amount|how much|price|value)\b/iu, "amount")
  add(/状态|\bstatus\b/iu, "status")
  add(/客户|\bcustomer/iu, "customer_of")
  add(/供应商|\bsupplier/iu, "supplier_of")
  add(/补充|变更|修改|\bamend/iu, "amends")
  return wanted
}
