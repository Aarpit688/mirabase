import { storedClaimOf, type EntryKnowledgeInput, type EvidenceInput, type LocalEntityInput, type StoredClaimInput } from "./claims-store.js"
import { explicitRecords, type Field, type RecordFields } from "./extract-records.js"
import { named, NUMBER, person, UNCERTAIN, unitName } from "./extract-prose.js"
import { localKey, nameKey } from "./local-key.js"
import type { IdentityKeyKind } from "./model.js"
import { identityKeyOf, normalizeIdentityKey, validateEntry, type ClaimDraft, type EntityRef } from "./validate.js"
import { parseDate } from "./values.js"

export { EXPLICIT_MAX_CONTENT } from "./extract-records.js"

/**
 * Explicit facts from parsed text. No cross-line pronoun resolution, nearby-name guesses, table mappings or model
 * calls. Every dependent field cites the record's anchor too, so "Manager: Bob Li" alone never says who reports to him.
 * Only the entry validator's accepted claims and their participating entities are returned. They remain unverified.
 */
type Input = Pick<EntryKnowledgeInput, "tenant" | "spaceId" | "entryId" | "versionId"> & {
  readonly content: string
  readonly createdBy?: string
}

type Node = { readonly ref: EntityRef; readonly label: Field; readonly id?: Field }
type Fact = { readonly draft: ClaimDraft; readonly nodes: readonly Node[]; readonly field: Field }

const plain = (type: string, label: Field): Node => ({ ref: { type, ref: localKey({ name: label.value.text }) }, label })

function keyed(type: string, label: Field, id: Field, kind: IdentityKeyKind): Node | undefined {
  const value = normalizeIdentityKey(kind, id.value.text)
  if (value === undefined || value.length > 96) return undefined
  return { ref: { type, ref: localKey({ identityKey: { kind, value } }) }, label, id }
}

function property(subject: Node, predicate: string, field: Field): Fact {
  const qualifiers = predicate === "amount" ? { qualifiers: { kind: "total" } } : {}
  return { draft: { subject: subject.ref, predicate, value: field.value.text, ...qualifiers }, nodes: [subject], field }
}

function relation(subject: Node, predicate: string, object: Node, qualifiers: Record<string, string> = {}): Fact {
  return {
    draft: { subject: subject.ref, predicate, object: object.ref, qualifiers },
    nodes: [subject, object], field: object.label,
  }
}

function contract(row: RecordFields, number: Field): Fact[] {
  if (!NUMBER.test(number.value.text)) return []
  const title = row.get("title")
  const subject = keyed("Contract", named(title) ? title : number, number, "contract_no")
  if (subject === undefined) return []
  const facts = [property(subject, "contract_no", number)]
  if (named(title)) facts.push(property(subject, "title", title))
  for (const predicate of ["expiry_date", "signed_date", "effective_date", "amount"] as const) {
    const field = row.get(predicate)
    if (field === undefined) continue
    // A malformed sentence supports no fact. In a labeled record other fields have independent evidence.
    if (field.prose === true && parseDate(field.value.text) === undefined) return []
    facts.push(property(subject, predicate, field))
  }
  for (const category of ["renewal", "execution", "contact", "owner"] as const) {
    const field = row.get(category)
    if (field === undefined) continue
    if (person(field)) facts.push(relation(plain("Person", field), "responsible_for", subject, { category: category === "owner" ? "other" : category }))
    else if (field.prose === true) return []
  }
  for (const role of ["party_a", "party_b"] as const) {
    const field = row.get(role)
    if (named(field) && /(?:公司|\s(?:Ltd|Inc|LLC|Corp)\.?)$/iu.test(field.value.text)) {
      facts.push(relation(plain("Company", field), "party_to", subject, { role }))
    }
  }
  return facts
}

const EMAIL = /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@(?:[a-z0-9]+(?:-[a-z0-9]+)*\.)+[a-z]{2,}$/iu

function employee(row: RecordFields, name: Field): Fact[] {
  if (!person(name)) return []
  const id = row.get("employee_id"), email = row.get("email")
  if (id !== undefined && !NUMBER.test(id.value.text)) return []
  const hasEmail = email !== undefined && EMAIL.test(email.value.text) && email.value.text.length <= 96
  const subject = id !== undefined ? keyed("Person", name, id, "employee_id")
    : hasEmail ? keyed("Person", name, email, "email") : plain("Person", name)
  if (subject === undefined) return []
  const facts: Fact[] = []
  if (id !== undefined) facts.push(property(subject, "employee_id", id))
  if (hasEmail) facts.push(property(subject, "email", email))
  const manager = row.get("manager"), department = row.get("department")
  if (manager !== undefined && person(manager) && nameKey(name.value.text) !== nameKey(manager.value.text)) {
    facts.push(relation(subject, "reports_to", plain("Person", manager)))
  }
  if (unitName(department)) facts.push(relation(subject, "member_of", plain("Department", department)))
  if (facts.length > 0 && name.prose !== true) facts.unshift(property(subject, "name", name))
  return facts
}

function department(row: RecordFields, name: Field): Fact[] {
  if (!unitName(name)) return []
  const code = row.get("department_code"), parent = row.get("parent")
  if (code !== undefined && (UNCERTAIN.test(code.value.text) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/u.test(code.value.text))) return []
  const subject = code === undefined ? plain("Department", name) : keyed("Department", name, code, "department_code")
  if (subject === undefined) return []
  const facts: Fact[] = []
  if (code !== undefined) facts.push(property(subject, "department_code", code))
  if (unitName(parent) && nameKey(parent.value.text) !== nameKey(name.value.text)) {
    facts.push(relation(subject, "part_of", plain("Department", parent)))
  }
  if (facts.length > 0) facts.unshift(property(subject, "name", name))
  return facts
}

function factsOf(row: RecordFields): Fact[] {
  const number = row.get("contract_no"), name = row.get("person"), dept = row.get("department")
  if (number !== undefined) return name !== undefined || dept !== undefined ? [] : contract(row, number)
  if (name !== undefined) return employee(row, name)
  return dept === undefined ? [] : department(row, dept)
}

const token = (entity: EntityRef): string => `${entity.type}:${entity.ref}`

/** Two employees with the same name and different ids stay separate. A bare reference to them is ambiguous. */
function unambiguous(facts: readonly Fact[]): Fact[] {
  const names = new Map<string, Set<string>>(), keys = new Map<string, Set<string>>()
  const blocked = new Set<string>()
  for (const node of facts.flatMap((fact) => fact.nodes)) {
    if (node.id === undefined || node.label === node.id) continue
    const id = token(node.ref), name = token(plain(node.ref.type, node.label).ref)
    const labels = names.get(id) ?? new Set<string>()
    labels.add(name)
    names.set(id, labels)
    if (labels.size > 1) blocked.add(id)
    const ids = keys.get(name) ?? new Set<string>()
    ids.add(id)
    keys.set(name, ids)
    if (ids.size > 1) blocked.add(name)
  }
  return facts.filter((fact) => fact.nodes.every((node) => !blocked.has(token(node.ref))))
}

function evidence(input: Input, fact: Fact): EvidenceInput[] {
  const fields = [...fact.nodes.flatMap((node) => node.id === undefined ? [node.label] : [node.label, node.id]), fact.field]
  return [...new Set(fields.map((field) => field.source))].toSorted((a, b) => a.start - b.start).map((span) => ({
    entryId: input.entryId, versionId: input.versionId, quote: span.text, charStart: span.start, charEnd: span.start + span.text.length,
  }))
}

/** Keep the anchors in the evidence. Repeating them on every property line crowds out other facts on a card. */
function statementOf(fact: Fact, spans: readonly EvidenceInput[]): string {
  if (fact.draft.object !== undefined) return spans.map((span) => span.quote).join(" · ")
  if (fact.field.prose === true && (fact.draft.predicate === "contract_no" || fact.draft.predicate === "title")) {
    return fact.field.value.text
  }
  return fact.field.source.text
}

export function extractEntryKnowledge(input: Input): EntryKnowledgeInput {
  const facts = unambiguous(explicitRecords(input.content).flatMap(factsOf))
  // validateEntry calls validateClaim on each draft, then checks cardinality and key uniqueness across the entry.
  const { accepted } = validateEntry(facts.map((fact) => fact.draft))
  const entities = new Map<string, LocalEntityInput>()
  const claims = new Map<string, StoredClaimInput>()
  for (const { claim, index } of accepted) {
    const fact = facts[index]
    if (fact === undefined) continue
    for (const node of fact.nodes) {
      const id = token(node.ref), previous = entities.get(id)
      const field = node.label.value
      const mentions = [...(previous?.mentions ?? [])]
      if (!mentions.some((mention) => mention.charStart === field.start)) {
        mentions.push({ surface: field.text, charStart: field.start, charEnd: field.start + field.text.length })
      }
      const key = identityKeyOf(claim)
      const keys = [...(previous?.keys ?? [])]
      if (key !== undefined && !keys.some((item) => item.kind === key.kind && item.value === key.value)) {
        keys.push({ kind: key.kind, value: key.value })
      }
      entities.set(id, {
        type: node.ref.type, localKey: node.ref.ref, mentions, keys,
        displayName: previous === undefined || node.label !== node.id ? field.text : previous.displayName,
      })
    }
    const id = JSON.stringify([claim.subject, claim.predicate.name, claim.object, claim.valueKey, claim.qualifierKey])
    const known = claims.get(id), spans = evidence(input, fact)
    const statement = known?.statement ?? statementOf(fact, spans)
    claims.set(id, storedClaimOf(claim, { statement, evidence: [...(known?.evidence ?? []), spans] }))
  }
  return {
    tenant: input.tenant, spaceId: input.spaceId, entryId: input.entryId, versionId: input.versionId,
    createdBy: input.createdBy ?? "extractor:explicit", extractorKind: "explicit", extractorVersion: "explicit@1",
    extractionActivity: "ontology-explicit@1", entities: [...entities.values()], claims: [...claims.values()],
  }
}
