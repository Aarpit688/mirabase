import type { Field, RecordFields, Span } from "./extract-records.js"
import { nameKey } from "./local-key.js"

// The core accepts free text as some identity keys. Automatic extraction requires explicit, bounded shapes.
export const NUMBER = /^(?=[A-Za-z0-9._/-]*[0-9])[A-Za-z0-9]+(?:[._/-][A-Za-z0-9]+)*$/u
const UNKNOWN = /不|没|并非|暂|未|原来|过去|之前|是否|假如|待定|待确认|拟|将|曾经|曾任|曾$|^若|假设|预计|可能|也许|示例|例如|据说|应该|或|取消|无人|无需|谁|待分配|尚无|待安排/u
export const UNCERTAIN = /\b(?:or|and|not|no|none|never|unknown|unassigned|vacant|tbd|pending|if|maybe|formerly|example|possibly|proposed|will|would|should|could)\b/iu
const ROLE = /(?:部|组|中心|部门|公司|团队|办公室|科|处|科长|处长|部长|主任|组长|经理|主管|总监|负责人|全体|同事|成员|员工|下属|上级|下级|领导|人员)$|\b(?:He|She|We|They|You|Owner|Manager|Nobody|Everyone|Someone|Anyone|Department|Team|Company|Lead|Director|Division|Group|Unit|Office|Supervisor|Employee|Employees|Contact|Desk|Section|Staff|Members?|Chief|Contract|Project|System)\b/u

// These words can survive title casing in an English heading. Likewise, Han particles and clause
// connectors attach to the adjacent word without a space. Reject the whole capture, never guess a substring.
const EN_GLUE = /^(?:a|an|the|this|that|these|those|in|on|at|by|for|from|to|of|as|with|without|under|among|amongst|between|beside|alongside|within|inside|outside|behind|into|through|during|over|about|according|regarding|each|both|all|any|either|neither|some|but|so|then|is|are|does|did|do|it|he|she|we|you|they|his|her|our|their|your|my|its|whose|which|today|tomorrow|yesterday|last|next|now|currently|please|only)\b|\b(?:is|are|has|have|reports?|owns?|works?|by|for|to|with|in|at|of|under)$/iu
const ZH_GLUE = /^(?:请|据|由|让|也|均|且|原由|了|的|本次|关于|对于|按照|根据|查看|确认|核实|通知|现任|现由|原任|若是|这里|正是|就是|负责|来自|位于|部门的|该部门|所有|各位)|[吗呢吧啊呀嘛么了的着过曾仍均也都被将应是由在已正则所才又]$|仍然|正在|以及|但是|并且|的话|可能|应该|目前|现在|当前|刚刚|今天|明天|昨天/u
const fragment = (text: string): boolean => EN_GLUE.test(text) || ZH_GLUE.test(text) || HISTORICAL.test(text) || QUALIFIED.test(text)

export function person(field: Field): boolean {
  const text = field.value.text
  if (text.length < 2 || fragment(text) || UNKNOWN.test(text) || UNCERTAIN.test(text) || ROLE.test(text) || /的|汇报|负责|隶属|归属|属于|合同|部门|^(?:他们|我们|你们|本人|对方|双方|他人|此人|某人|某某|大家|对接人|联系人|经办人|实习生|管理层|负责人|所有人|某员工)$/u.test(text)) return false
  // A single embedded 和 is also a common given-name character in labeled personnel records.
  if (/[和与及]./u.test(text) && (field.prose || !/^\p{Script=Han}和\p{Script=Han}$/u.test(text))) return false
  // In prose a trailing 现 may be the first word of the predicate ("currently"). Do not guess at
  // the boundary if removing it would also leave a possible name. A labeled name is unambiguous.
  if (field.prose && /^\p{Script=Han}{2,3}现$/u.test(text)) return false
  return /^(?:\p{Script=Han}{2,4}|(?:\p{Lu}['’])?\p{Lu}\p{Ll}+(?:[-'’ ](?:\p{Lu}['’])?\p{Lu}\p{Ll}+){0,3})$/u.test(text)
}

export function named(field: Field | undefined): field is Field {
  return field !== undefined && !UNKNOWN.test(field.value.text) && !UNCERTAIN.test(field.value.text)
    && /^[\p{L}][\p{L}\p{N} &().（）-]{1,79}$/u.test(field.value.text)
}

// A rule names the two captured roles in source order, including for inverse statements. Only the employee,
// subordinate unit or contract number may be a list. Never align two lists by position or form a cross product.
type Slot = "person" | "manager" | "department" | "parent" | "owner" | "renewal" | "contact" | "execution" | "contract_no"
// "includes" needs an organizational marker on both names. In "parent department of", the
// relationship itself identifies two units, so bare unit names are sufficient.
type UnitCue = "bothUnits" | "explicitUnits"
type Frame = { readonly prefix?: RegExp; readonly suffix?: RegExp; readonly cue?: UnitCue }
type Rule = readonly [separator: RegExp, left: Slot, right: Slot, frame?: Frame]
const REPORTING: readonly Rule[] = [
  [/ (?:(?:now|currently|both|all)\s+)?reports? (?:directly )?to /iu, "person", "manager"],
  [/['’]s (?:direct |line |immediate )?(?:manager|supervisor) is /iu, "person", "manager"],
  [/ is (?:the )?(?:direct |line |immediate )?(?:manager|supervisor) (?:of|for) /iu, "manager", "person"],
  [/ is /iu, "manager", "person", { suffix: /['’]s (?:direct |line |immediate )?(?:manager|supervisor)$/iu }],
  [/ is /iu, "person", "manager", { prefix: /^(?:the )?(?:direct |line |immediate )?(?:manager|supervisor) of /iu }],
  [/(?:['’]s direct reports (?:are|include)| directly supervises) /iu, "manager", "person"],
  [/['’]s direct reports (?:are|include) /iu, "manager", "person", { prefix: /^among /iu }],
  [/ (?:is|are) (?:directly )?supervised by /iu, "person", "manager"],
  [/ (?:is a direct report|are direct reports) of /iu, "person", "manager"],
  [/(?:均|都)?(?:直接)?汇报给/u, "person", "manager"],
  [/(?:均|都)?(?:直接)?向/u, "person", "manager", { suffix: /(?:直接)?汇报(?:工作)?$/u }],
  [/的(?:直属|直接|直线)(?:经理|上级|主管|领导)(?:均|都)?(?:是|为)/u, "person", "manager"],
  [/是/u, "manager", "person", { suffix: /的(?:直属|直接|直线)(?:经理|上级|主管|领导)$/u }],
  [/的(?:直属|直接)下属(?:包括|有|是|为)/u, "manager", "person"],
]

const ORGANIZATIONS: readonly Rule[] = [
  [/ (?:is|are) (?:both |all )?part of (?:the )?/iu, "department", "parent", { prefix: /^(?:the )?/iu }],
  [/ (?:is a|are) (?:subunits?|subdepartments?|units?) of (?:the )?/iu, "department", "parent", { prefix: /^(?:the )?/iu, cue: "explicitUnits" }],
  [/ (?:falls? under|is under|are under) (?:the )?/iu, "department", "parent", { prefix: /^(?:the )?/iu, cue: "bothUnits" }],
  [/ is the parent department of (?:the )?/iu, "parent", "department", { prefix: /^(?:the )?/iu, cue: "explicitUnits" }],
  [/ (?:comprises|includes|oversees) (?:the )?/iu, "parent", "department", { prefix: /^(?:the )?/iu, cue: "bothUnits" }],
  [/['’]s (?:subdepartments|subunits|divisions) (?:are|include) /iu, "parent", "department", { prefix: /^(?:the )?/iu, cue: "explicitUnits" }],
  [/ (?:has|includes) (?:the )?(?:subdepartments|subunits) /iu, "parent", "department", { prefix: /^(?:the )?/iu, cue: "explicitUnits" }],
  [/ (?:is a member of|are (?:both |all )?members of) (?:the )?/iu, "person", "department", { cue: "explicitUnits" }],
  [/ (?:belongs? to|works? in|is in|are in) (?:the )?/iu, "person", "department"],
  [/['’]s members (?:are|include) /iu, "department", "person", { prefix: /^(?:the )?/iu }],
  [/ (?:are|include) /iu, "department", "person", { prefix: /^(?:the )?members of (?:the )?/iu }],
  [/(?:均|都|目前|现在)?(?:隶属于?|归属于?|属于|直属于?)/u, "department", "parent"],
  [/的上级部门(?:均|都)?(?:是|为)/u, "department", "parent"],
  [/是/u, "parent", "department", { suffix: /的上级部门$/u }],
  [/(?:下辖|下设|设有)/u, "parent", "department"],
  [/(?:均|都|目前|现在)?(?:隶属于?|归属于?|属于|任职于|就职于)/u, "person", "department"],
  [/(?:均|都)?是/u, "person", "department", { suffix: /的(?:成员|一员|员工)$/u }],
  [/(?:均|都)?在/u, "person", "department", { suffix: /(?:工作|任职)$/u }],
  [/的(?:所属|所在)部门(?:均|都)?(?:是|为)/u, "person", "department"],
  [/的?下属(?:部门|单位)(?:包括|有|是|为)/u, "parent", "department"],
  [/的?成员(?:包括|有|是|为)/u, "department", "person"],
]

const RESPONSIBILITIES: readonly Rule[] = [
  [/ (?:is (?:responsible for|in charge of)|handles|manages|oversees) (?:the )?(?:execution of|executing) contracts? /iu, "execution", "contract_no"],
  [/ is (?:(?:handled|managed|overseen) by|the responsibility of) /iu, "contract_no", "execution", { prefix: /^(?:the )?execution of contracts? /iu }],
  [/ (?:is (?:responsible for|in charge of)|handles|manages|owns) (?:the )?(?:renewal of|renewing) contracts? /iu, "renewal", "contract_no"],
  [/ is (?:handled|managed|owned) by /iu, "contract_no", "renewal", { prefix: /^(?:the )?renewal of contracts?\s+/iu }],
  [/ is (?:the )?(?:point of contact|contact person) for contracts? /iu, "contact", "contract_no"],
  [/ (?:is (?:responsible for|in charge of|(?:the )?owner of)|owns|manages|handles|oversees) contracts? /iu, "owner", "contract_no"],
  [/ is /iu, "contract_no", "contact", { prefix: /^(?:the )?(?:point of contact|contact person) for contracts?\s+/iu }],
  [/ (?:is|are) (?:owned by|managed by|handled by|assigned to|overseen by|the responsibility of) /iu, "contract_no", "owner", { prefix: /^(?:the )?contracts?\s+/iu }],
  [/ is /iu, "contract_no", "owner", { prefix: /^(?:the )?owner of contracts?\s+/iu }],
  [/['’]s owner is /iu, "contract_no", "owner", { prefix: /^(?:the )?contract\s+/iu }],
  [/(?:负责|牵头|经办)续(?:签|约)合同/u, "renewal", "contract_no"],
  [/负责合同/u, "renewal", "contract_no", { suffix: /的?续(?:签|约)(?:工作)?$/u }],
  [/的?续(?:签|约)负责人(?:为|是)/u, "contract_no", "renewal", { prefix: /^合同/u }],
  [/的?续(?:签|约)(?:工作)?由/u, "contract_no", "renewal", { prefix: /^合同/u, suffix: /负责$/u }],
  [/由/u, "contract_no", "renewal", { prefix: /^合同/u, suffix: /负责续(?:签|约)$/u }],
  [/(?:负责|管理|跟进|牵头)合同/u, "owner", "contract_no"],
  [/是合同/u, "owner", "contract_no", { suffix: /的?负责人$/u }],
  [/的?负责人(?:为|是)/u, "contract_no", "owner", { prefix: /^合同/u }],
  [/(?:均|都)?(?:由|归)/u, "contract_no", "owner", { prefix: /^合同/u, suffix: /(?:统一)?(?:负责|管理|跟进|牵头)$/u }],
  [/经办合同/u, "execution", "contract_no"],
  [/由/u, "contract_no", "execution", { prefix: /^合同/u, suffix: /经办$/u }],
  [/对接合同/u, "contact", "contract_no"],
  [/的?(?:联系人|对接人)(?:为|是)/u, "contract_no", "contact", { prefix: /^合同/u }],
  [/由/u, "contract_no", "contact", { prefix: /^合同/u, suffix: /对接$/u }],
]

const RULES = [...REPORTING, ...ORGANIZATIONS, ...RESPONSIBILITIES]
const ORGANIZATION = /(?:部|组|中心|部门|团队|科|处|办公室)$|\b(?:Department|Division|Office|Group|Desk|Unit|Section|Team)$/iu
const HISTORICAL = /\b(?:used to|until|previously|formerly|former|before|prior|future|after|previous|past|historical|was|were)\b|原先|原本|从前|当时|历史|前任|前期|先前|原属|此前|原由|调整前|昔日|曾(?:在|向|是|由|负责|隶属|属于|管理|跟进|下辖|下设)/iu
const QUALIFIED = /\b(?:possible|potential|apparently|alleged(?:ly)?|expected|presumably|whether|unless|might|must|perhaps|planned|draft|rumou?red|who|what|when)\b|如果|倘若|一旦|有望|计划(?!部门?|组|科|处|办公室|中心|团队)|好像|据称|传闻|待核实|尚待|分别|疑似|准备|打算/iu

function field(source: Span, text: string, offset: number): Field {
  return { source, value: { text: text.trim(), start: offset + text.length - text.trimStart().length }, prose: true }
}

// Every item is a contiguous span. A repeated noun before a contract number or article before a department
// belongs to the syntax, not its name. Keep one quotation for the entire assertion, shared by all its rows.
function series(slot: Slot, capture: Field): Field[] {
  const { source, value } = capture
  const pair = slot === "person" && /^both /iu.test(value.text)
  if (pair && !/ and /iu.test(value.text)) return []
  // 和 and 及 can be part of a short name. Only treat them as separators between complete items.
  if (slot === "person" && /^\p{Script=Han}{2,4}$/u.test(value.text)) return [capture]
  // A comma can separate an introductory phrase ("Last Friday, ...") from an employee. A comma
  // alone is not enough to make a list of people. Contract ids have their own unambiguous syntax.
  if (slot === "person" && /[,，]/u.test(value.text) && !/\band\b/iu.test(value.text)) return []
  const result: Field[] = []
  let start = pair ? "both ".length : 0
  for (const marker of value.text.matchAll(/[,，、](?:\s+and\b)?|\band\b|以及|和|与|及|$/giu)) {
    const item = value.text.slice(start, marker.index)
    const prefix = slot === "contract_no" ? /^(?:\s*(?:合同|contract\s+))/iu : /^(?:\s*the\s+)/iu
    const skip = start === 0 || slot === "person" ? 0 : prefix.exec(item)?.[0].length ?? 0
    result.push(field(source, item.slice(skip), value.start + start + skip))
    start = marker.index + marker[0].length
  }
  return pair && result.length !== 2 ? [] : result
}

// Explicit labels can name a unit without a suffix (e.g. "Department: Finance"). A clause fragment
// or a generic type word does not constitute a department's name, even in a labeled record.
export function unitName(input: Field | undefined): input is Field {
  if (!named(input)) return false
  const text = input.value.text
  return !fragment(text) && !/^(?:the )?(?:department|division|team|group|office|unit|section|desk|manager|director|staff|employee|owner|supervisor)$|^(?:本|该|各|此|某|相关|所属|上级|下属)?(?:部门|团队|中心|小组|办公室)$|的|隶属|归属|属于|下设|下辖|包括|汇报|负责|成员|员工|主任|经理|主管/iu.test(text)
}

function organization(input: Field, marked: boolean): Field | undefined {
  const text = input.value.text
  if (!unitName(input) || (marked && !ORGANIZATION.test(text))) return undefined
  if (/\p{Script=Han}/u.test(text)) return ORGANIZATION.test(text) && !/[与和及]/u.test(text) ? input : undefined
  if (!/^\p{Lu}[\p{L}\p{N}-]*(?: (?:\p{Lu}[\p{L}\p{N}-]*|&|of))*?(?: department)?$/u.test(text)) return undefined
  // A lowercase "department" is a descriptor. Capitalized "Department" can be part of the proper name.
  const name = text.replace(/ department$/u, "")
  return field(input.source, name, input.value.start)
}

function itemField(slot: Slot, item: Field, marked: boolean): Field | undefined {
  if (slot === "department" || slot === "parent") return organization(item, marked)
  if (slot === "contract_no") return NUMBER.test(item.value.text) && item.value.text.length <= 96 ? item : undefined
  return person(item) ? item : undefined
}

// Each frame consumes its edges once, then finds the first complete connective. Two free-form
// captures around an optional suffix can otherwise retry every split of a long near-match.
function rows(source: Span, text: string, start: number, [separator, left, right, frame]: Rule): RecordFields[] {
  const prefix = frame?.prefix?.exec(text)
  const suffix = frame?.suffix?.exec(text)
  if (prefix === null || suffix === null) return []
  const offset = prefix?.[0].length ?? 0
  const body = text.slice(offset, suffix?.index)
  const split = separator.exec(body)
  if (split === null) return []
  const end = split.index + split[0].length
  const leftText = body.slice(0, split.index).replace(/(?:目前|现在|当前| currently| now)\s*$/iu, "")
  const leftField = field(source, leftText, start + offset)
  const rightField = field(source, body.slice(end), start + offset + end)
  const cue = frame?.cue
  const plural = left === "contract_no" || right === "contract_no" ? "contract_no"
    : left === "person" || right === "person" ? "person" : "department"
  const other = left === plural ? right : left
  const shared = left === plural ? rightField : leftField
  const items = series(plural, left === plural ? leftField : rightField)
  if (items.length === 0) return []
  const needsSharedMarker = cue === "bothUnits" || other === "department" || !items.every((item) => ORGANIZATION.test(item.value.text))
  const needsItemMarker = cue === "bothUnits" || items.length > 1 || !ORGANIZATION.test(shared.value.text)
  const target = itemField(other, shared, cue !== "explicitUnits" && needsSharedMarker)
  if (target === undefined) return []
  const records: RecordFields[] = []
  const names = new Set([nameKey(target.value.text)])
  for (const item of items) {
    const subject = itemField(plural, item, cue !== "explicitUnits" && needsItemMarker)
    if (subject === undefined || names.has(nameKey(subject.value.text))) return []
    names.add(nameKey(subject.value.text))
    records.push(new Map<Slot, Field>([[plural, subject], [other, target]]))
  }
  return records
}

export function relationRecords(source: Span, sentence: Span): readonly RecordFields[] {
  const text = sentence.text.replace(/[。.]$/u, "")
  if (HISTORICAL.test(text) || QUALIFIED.test(text) || UNKNOWN.test(text) || /[?!！？]$/u.test(text)) return []
  const prefix = /^(?:as of (?:today|now|this morning),\s*|(?:现在|目前|当前)[，,]?\s*|[-*]\s+)/iu.exec(text)?.[0] ?? ""
  for (const rule of RULES) {
    const records = rows(source, text.slice(prefix.length), sentence.start + prefix.length, rule)
    if (records.length > 0) return records
  }
  return []
}
