import { relationRecords } from "./extract-prose.js"
import { nameKey } from "./local-key.js"

/** A slice of the parsed document. Offsets are in the original string, before trimming or normalizing names. */
export type Span = { readonly text: string; readonly start: number }

const LABELS = {
  contract_no: ["合同编号", "合同号", "contract number", "contract no", "contract no.", "contract id"],
  title: ["合同名称", "contract title", "contract name"],
  signed_date: ["签订日期", "signed date"],
  effective_date: ["生效日期", "effective date"],
  expiry_date: ["到期日", "到期日期", "合同到期日", "expiry date", "expiration date"],
  amount: ["合同总价", "合同总额", "total amount", "contract total"],
  owner: ["合同负责人", "负责人", "contract owner", "owner", "person responsible", "responsible person"],
  renewal: ["续签负责人", "续约负责人", "renewal owner"],
  execution: ["经办人", "execution owner"],
  contact: ["对接人", "联系人", "point of contact", "contract contact"],
  party_a: ["甲方", "party a"],
  party_b: ["乙方", "party b"],
  person: ["员工姓名", "姓名", "员工", "employee", "employee name", "name"],
  employee_id: ["工号", "员工编号", "employee id"],
  email: ["邮箱", "电子邮箱", "email"],
  manager: [
    "直线经理", "直线上级", "直属上级", "直属主管", "直属经理", "直属领导", "直接上级", "直接主管", "汇报给",
    "manager", "direct manager", "line manager", "supervisor", "direct supervisor", "reports to",
  ],
  department: ["所属部门", "所在部门", "部门", "部门名称", "department", "department name", "unit", "organizational unit"],
  department_code: ["部门编码", "部门编号", "department code"],
  parent: ["上级部门", "上级单位", "parent department", "parent unit"],
} as const
type Tag = keyof typeof LABELS
const tags = new Map<string, Tag>()
for (const tag of Object.keys(LABELS) as Tag[]) for (const word of LABELS[tag]) tags.set(word, tag)

export type Field = { readonly source: Span; readonly value: Span; readonly prose?: true }
export type RecordFields = ReadonlyMap<Tag, Field>

/** Anchored clauses only. A capture is a complete field, never a search for a name or date inside an assertion. */
const CLAUSES: readonly (readonly [RegExp, readonly Tag[]])[] = [
  [/^contract\s+([\w./-]+)\s+expires on\s+(.+)$/diu, ["contract_no", "expiry_date"]],
  [/^(?:((?:采购|销售|服务|租赁)合同)|合同)\s*([\w./-]+)\s*于(.+)到期$/du, ["title", "contract_no", "expiry_date"]],
  [/^(?:((?:采购|销售|服务|租赁)合同)|合同)\s*([\w./-]+)\s*到期日(?:期)?为\s*(.+)$/du, ["title", "contract_no", "expiry_date"]],
]

function trim(text: string, start: number): Span {
  return { text: text.trim(), start: start + text.length - text.trimStart().length }
}

function prose(source: Span): readonly RecordFields[] {
  const text = source.text.replace(/[。.]$/u, "")
  for (const [pattern, fields] of CLAUSES) {
    const match = pattern.exec(text)
    if (match === null) continue
    const row = new Map<Tag, Field>()
    fields.forEach((tag, index) => {
      const pos = match.indices?.[index + 1]
      if (pos !== undefined) row.set(tag, { source, value: trim(text.slice(...pos), source.start + pos[0]), prose: true })
    })
    return [row]
  }
  return relationRecords(source, source)
}

// Keep quotations and examples opaque. Only split at sentence boundaries between statements.
// Never drop a conditional prefix at an ordinary comma.
function sentences(line: Span): readonly RecordFields[] {
  if (/(?:^|\s)\x27|["“”「」‘«»\x60]|’(?!\p{L})|^>/u.test(line.text)) return []
  const out: RecordFields[] = []
  let start = 0
  const take = (end: number): void => {
    const source = trim(line.text.slice(start, end), line.start + start)
    // Keep current attributions in evidence, including the names' original offsets.
    const prefix = /^(?:根据最新(?:分工|组织架构|名册)|最新(?:员工名册|组织架构)显示)，/u.exec(source.text)?.[0]
    const records = prefix === undefined ? prose(source) : relationRecords(source, trim(source.text.slice(prefix.length), source.start + prefix.length))
    if (records.length > 0) out.push(...records)
    else if (/[,，;；]/u.test(source.text)) {
      // Only break a compound sentence when every clause states its own relationship, never an "if" prefix.
      const clauses = [...source.text.matchAll(/[^，,;；]+/gu)].map((match) => prose(trim(match[0], source.start + match.index)))
      if (clauses.length > 1 && clauses.every((clause) => clause.length > 0)) out.push(...clauses.flat())
    }
    start = end
  }
  for (const boundary of line.text.matchAll(/[。！？]|[.!?](?=\s)/gu)) take(boundary.index + 1)
  if (start < line.text.length) take(line.text.length)
  return out
}

function labeledFields(line: Span): [Tag, Field][] {
  const fields: [Tag, Field][] = []
  // Tabs and list delimiters separate fields. A comma only does so before another label, never inside a
  // date or money value. Split the original text, retaining UTF-16 offsets for repeated strings and CRLF.
  let start = 0
  for (const marker of line.text.matchAll(/[;；|｜\t\u3000]|[,，](?=\s*\p{L}[\p{L} .]{0,29}[:：])|$/gu)) {
    const source = trim(line.text.slice(start, marker.index), line.start + start)
    start = marker.index + marker[0].length
    if (!source.text) continue
    const separator = source.text.search(/[:：]/u)
    const tag = separator > 0 ? tags.get(nameKey(source.text.slice(0, separator).replace(/^[-*]\s+/u, ""))) : undefined
    if (tag === undefined) {
      const number = /^contract (?:no\.?|number|id)\s+([\w./-]+)$/diu.exec(source.text)
      const at = number?.indices?.[1]?.[0]
      if (at === undefined) return []
      fields.push(["contract_no", { source, value: trim(source.text.slice(at), source.start + at) }])
    } else {
      const value = trim(source.text.slice(separator + 1), source.start + separator + 1)
      fields.push([tag, { source, value }])
    }
  }
  return fields
}

// Bound both parsing and downstream work (including pairwise checks and evidence inserts). Never publish a prefix
// of an over-budget document: the missing records could contradict the ones read so far.
export const EXPLICIT_MAX_CONTENT = 128 * 1024
const MAX_LINE = 512
const MAX_FIELDS = 256

/** A run of labeled fields is one record. Independent blocks need a blank line between them. */
export function explicitRecords(content: string): readonly RecordFields[] {
  if (content.length > EXPLICIT_MAX_CONTENT || content.includes("\0")) return []
  const out: RecordFields[] = []
  let block = new Map<Tag, Field>()
  let duplicate = false, standalone = false, illustrative = false
  const flush = (): void => {
    if (block.size > 0 && !duplicate) out.push(block)
    block = new Map()
    duplicate = false
    standalone = false
  }
  let offset = 0, count = 0
  let fence: string | undefined
  let sampleHeading: number | undefined
  for (const raw of content.split("\n")) {
    const line = trim(raw, offset)
    offset += raw.length + 1
    if (fence !== undefined) {
      if (line.text.startsWith(fence) && line.text.replace(/^`+|^~+/u, "") === "") fence = undefined
      continue
    }
    const marker = /^(?:`{3,}|~{3,})/u.exec(line.text)
    if (marker !== null) { flush(); fence = marker[0]; continue }
    if (line.text.length === 0) { flush(); illustrative = false; continue }
    if (/^(?: {4}|\t)/u.test(raw)) { flush(); continue }
    if (line.text.length > MAX_LINE) return []
    // In Markdown a heading covers blank lines and nested sections up to its next peer.
    const level = /^(#{1,6})\s/u.exec(line.text)?.[1]?.length
    if (sampleHeading !== undefined) {
      if (level === undefined || level > sampleHeading) continue
      sampleHeading = undefined
      illustrative = false
    }
    // A sample label on the preceding line applies to the same block of fields. Do not turn the
    // contents of forms, placeholders or exercises into relationships.
    if (/(?:^|[\s#(])(?:hypothetical|example|sample|fictitious|suppose|scenario|imagine|placeholder|template)\b|示例|举例|假设|假如|例句|占位符|虚构|模板/iu.test(line.text)) {
      illustrative = true
      sampleHeading = level
      flush()
    }
    if (illustrative) continue
    const fields = labeledFields(line)
    if (fields.length === 0) {
      flush()
      for (const sentence of sentences(line)) {
        out.push(sentence)
        count += sentence.size
      }
    } else {
      // Adjacent rows with matching columns are independent. A duplicated key in a multi-line record
      // remains ambiguous and invalidates the block.
      if (standalone && fields.length === block.size && fields.every(([key]) => block.has(key))) flush()
      standalone = block.size === 0 && fields.length > 1
      for (const [tag, field] of fields) {
        if (block.has(tag)) duplicate = true
        block.set(tag, field)
        count += 1
      }
    }
    if (count > MAX_FIELDS) return []
  }
  flush()
  return out
}
