import { z } from "zod"

import { CORE_ONTOLOGY, isSubtypeOf, ontologyType, predicateFor } from "./core-ontology.js"
import type { IdentityKeyKind, Ontology, OntologyPredicate, OntologyProperty, Qualifier } from "./model.js"
import {
  isNormalizedValue, normalizeText, parseBoolean, parseDate, parseDuration, parseEnum, parseMoney, parseString, valueKey,
  type NormalizedValue,
} from "./values.js"

/**
 * The five deterministic constraints of the ontology (ontology design P0b, section 5.4; proposal 设计 1),
 * run on the write path before anything is stored:
 *
 * - `domain_range`: the subject and object types fit the predicate (subtypes allowed);
 * - `datatype`: a property value parses as the property's datatype (and its format), a property has a value and a
 *   relation an object;
 * - `enum`: enum properties and enum qualifiers take declared values only (aliases are mapped first); an undeclared
 *   qualifier key is refused under this rule;
 * - `cardinality`: within one source entry, at most one current value per (subject, predicate, qualifier key) for single
 *   predicates, and at most one subject per (object, value of `singlePer`) for `inverse_single` relations;
 * - `unique`: an identity key value belongs to one entity within one entry.
 *
 * A claim whose type or predicate is outside the ontology is not a violation: it is `unbound` (`validateClaim`'s
 * `unbound` result). Cross-source disagreement is not a write-time violation either: it is a conflict, computed per
 * viewer at read time. Validation never calls a model; the repair step (a later slice) sends violations back once.
 */

export const CONSTRAINT_RULES = ["domain_range", "datatype", "enum", "cardinality", "unique"] as const
export type ConstraintRule = (typeof CONSTRAINT_RULES)[number]

export type Modality = "stated" | "planned" | "conditional"
export type Polarity = "positive" | "negative"
export type StatedStatus = "current" | "superseded_in_source"

/** A local entity of the entry, by its reference within the batch (its local key) and its type. */
export type EntityRef = { readonly ref: string; readonly type: string }

/** A claim before validation: raw text or an already normalized value, raw qualifiers. */
export type ClaimDraft = {
  readonly subject: EntityRef
  readonly predicate: string
  readonly object?: EntityRef
  readonly value?: string | NormalizedValue
  readonly qualifiers?: Readonly<Record<string, string | boolean>>
  /** For money values without a currency in the text (a table's currency column, the owner's choice). */
  readonly defaultCurrency?: string
  readonly modality?: Modality
  readonly polarity?: Polarity
  readonly statedStatus?: StatedStatus
  /** Business time (ISO dates or timestamps); claims whose windows do not overlap are not a cardinality violation. */
  readonly validFrom?: string
  readonly validTo?: string
}

export type NormalizedQualifiers = Readonly<Record<string, string | boolean>>

/** A claim that passed the per-claim rules: canonical predicate, value, qualifiers and keys. */
export type ValidClaim = {
  readonly subject: EntityRef
  readonly predicate: OntologyPredicate
  readonly object?: EntityRef
  readonly value?: NormalizedValue
  readonly valueKey?: string
  readonly qualifiers: NormalizedQualifiers
  readonly qualifierKey: string
  readonly modality: Modality
  readonly polarity: Polarity
  readonly statedStatus: StatedStatus
  readonly validFrom?: string
  readonly validTo?: string
}

export type Violation = {
  readonly rule: ConstraintRule
  /** Indexes of the claims (in the batch handed to `validateEntry`) or of the keys (`uniqueKeyViolations`). */
  readonly items: readonly number[]
  readonly detail: string
}

export type ClaimCheck =
  | { readonly status: "valid"; readonly claim: ValidClaim }
  | { readonly status: "unbound"; readonly reason: string }
  | { readonly status: "invalid"; readonly violations: readonly Violation[] }

function qualifierValue(name: string, qualifier: Qualifier, raw: string | boolean): string | boolean | undefined {
  if (qualifier.datatype === "boolean") return typeof raw === "boolean" ? raw : parseBoolean(raw)?.value
  if (typeof raw !== "string") return undefined
  if (qualifier.datatype === "string") return parseString(raw)?.text
  void name
  return parseEnum(raw, qualifier.values ?? [], qualifier.aliases)?.value
}

/** Keys sorted, values canonical: `category=renewal`, `kind=total;org=采购部`. `''` when there are none. */
export function qualifierKey(qualifiers: NormalizedQualifiers): string {
  return Object.keys(qualifiers).toSorted().map((key) => {
    const value = qualifiers[key]
    return `${key}=${typeof value === "boolean" ? String(value) : normalizeText(String(value)).toLowerCase()}`
  }).join(";")
}

function parsePropertyValue(property: OntologyProperty, raw: string | NormalizedValue, defaultCurrency?: string): NormalizedValue | undefined {
  if (typeof raw !== "string") {
    if (!isNormalizedValue(raw)) return undefined
    if (raw.type !== property.datatype) return undefined
    if (raw.type === "enum") return parseEnum(raw.value, property.enumValues ?? [], property.enumAliases)
    // A typed string still needs the property's identity rules, just like text from a document.
    if (raw.type === "string") return parsePropertyValue(property, raw.text)
    return raw
  }
  switch (property.datatype) {
    case "date": return parseDate(raw)
    case "money": return parseMoney(raw, defaultCurrency)
    case "duration": return parseDuration(raw)
    case "boolean": return parseBoolean(raw)
    case "enum": return parseEnum(raw, property.enumValues ?? [], property.enumAliases)
    case "string": {
      const value = parseString(raw)
      if (value === undefined) return undefined
      if (property.identityKey !== undefined) {
        const key = normalizeIdentityKey(property.identityKey, value.text)
        return key === undefined ? undefined : { type: "string", text: key }
      }
      return value
    }
  }
}

/**
 * The canonical form of an identity key value: credit codes and contract numbers upper case without spaces, e-mail
 * addresses lower case, employee ids and department codes without surrounding space (case kept: `E001` and `e001`
 * may be different employees in a table that distinguishes them). Undefined when the value does not have the key's
 * shape (a credit code is 18 characters of its alphabet).
 */
export function normalizeIdentityKey(kind: IdentityKeyKind, raw: string): string | undefined {
  const text = normalizeText(raw)
  if (text === "") return undefined
  switch (kind) {
    case "credit_code": {
      const code = text.replace(/\s+/gu, "").toUpperCase()
      return /^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/u.test(code) ? code : undefined
    }
    case "contract_no":
    case "policy_no": return text.replace(/\s+/gu, "").toUpperCase()
    case "email": {
      const email = text.toLowerCase()
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) ? email : undefined
    }
    case "employee_id":
    case "department_code": return text
  }
}

// PostgreSQL accepts offsets through 15:59 and has no year zero. The card renders four UTC year digits,
// and both cardinality and current-value selection compare milliseconds. Never silently truncate a bound.
const businessTime = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).refine((text) => {
  if (text.startsWith("0000-") || /[+-](?:1[6-9]|2\d):\d{2}$/u.test(text)) return false
  if (/\.\d{3}\d*[1-9]/u.test(text)) return false
  const year = new Date(text).getUTCFullYear()
  return year >= 1 && year <= 9999
})

/** The per-claim rules: domain/range, datatype, enum. */
export function validateClaim(draft: ClaimDraft, ontology: Ontology = CORE_ONTOLOGY): ClaimCheck {
  const subjectType = ontologyType(draft.subject.type, ontology)
  if (subjectType === undefined || subjectType.coverage === "not_written" || subjectType.coverage === "abstract") {
    return { status: "unbound", reason: `type ${draft.subject.type} is not an extractable type of ${ontology.module}@${String(ontology.version)}` }
  }
  const predicate = predicateFor(draft.predicate, draft.subject.type, ontology)
  if (predicate === undefined) return { status: "unbound", reason: `predicate ${draft.predicate} is not in ${ontology.module}@${String(ontology.version)}` }
  if (draft.object !== undefined) {
    const objectType = ontologyType(draft.object.type, ontology)
    if (objectType === undefined || objectType.coverage === "not_written" || objectType.coverage === "abstract") {
      return { status: "unbound", reason: `type ${draft.object.type} is not an extractable type of ${ontology.module}@${String(ontology.version)}` }
    }
  }
  const violations: Violation[] = []
  const fail = (rule: ConstraintRule, detail: string): void => { violations.push({ rule, items: [0], detail }) }

  if (!predicate.domain.some((type) => isSubtypeOf(draft.subject.type, type, ontology))) {
    fail("domain_range", `${draft.subject.type} is not in the domain of ${predicate.name}`)
  }
  let value: NormalizedValue | undefined
  if (predicate.kind === "relation") {
    if (draft.object === undefined || draft.value !== undefined) fail("datatype", `${predicate.name} is a relation: it takes an object and no value`)
    else if (!predicate.range.some((type) => isSubtypeOf(draft.object?.type ?? "", type, ontology))) {
      fail("domain_range", `${draft.object.type} is not in the range of ${predicate.name}`)
    }
  } else if (draft.object !== undefined || draft.value === undefined) {
    fail("datatype", `${predicate.name} is a property: it takes a value and no object`)
  } else {
    value = parsePropertyValue(predicate, draft.value, draft.defaultCurrency)
    if (value === undefined) {
      if (predicate.datatype === "enum") fail("enum", `value is not a declared ${predicate.name} value`)
      else fail("datatype", `value does not parse as ${predicate.datatype}${predicate.identityKey === undefined ? "" : ` (${predicate.identityKey})`}`)
    } else if (predicate.format !== undefined && value.type === "string" && !predicate.format.test(value.text)) {
      fail("datatype", `value does not have the format of ${predicate.name}`)
    }
  }
  const qualifiers: Record<string, string | boolean> = {}
  for (const [name, raw] of Object.entries(draft.qualifiers ?? {})) {
    const declared = predicate.qualifiers[name]
    if (declared === undefined) { fail("enum", `qualifier ${name} is not declared on ${predicate.name}`); continue }
    const normalized = qualifierValue(name, declared, raw)
    if (normalized === undefined) fail(declared.datatype === "enum" ? "enum" : "datatype", `qualifier ${name} has an undeclared value`)
    else qualifiers[name] = normalized
  }
  if (predicate.kind === "relation" && predicate.cardinality === "inverse_single" && predicate.singlePer !== undefined && qualifiers[predicate.singlePer] === undefined) {
    fail("enum", `${predicate.name} needs the qualifier ${predicate.singlePer}`)
  }
  if (draft.validFrom !== undefined && !businessTime.safeParse(draft.validFrom).success) {
    fail("datatype", "valid_from must be an ISO date or zoned timestamp representable in UTC years 0001–9999 at millisecond precision")
  } else if (draft.validTo !== undefined && !businessTime.safeParse(draft.validTo).success) {
    fail("datatype", "valid_to must be an ISO date or zoned timestamp representable in UTC years 0001–9999 at millisecond precision")
  } else if (draft.validFrom !== undefined && draft.validTo !== undefined && Date.parse(draft.validTo) < Date.parse(draft.validFrom)) {
    fail("datatype", "valid_to is before valid_from")
  }
  if (violations.length > 0) return { status: "invalid", violations }
  return {
    status: "valid",
    claim: {
      subject: draft.subject, predicate, qualifiers, qualifierKey: qualifierKey(qualifiers),
      ...(draft.object === undefined ? {} : { object: draft.object }),
      ...(value === undefined ? {} : { value, valueKey: valueKey(value) }),
      modality: draft.modality ?? "stated", polarity: draft.polarity ?? "positive", statedStatus: draft.statedStatus ?? "current",
      ...(draft.validFrom === undefined ? {} : { validFrom: draft.validFrom }),
      ...(draft.validTo === undefined ? {} : { validTo: draft.validTo }),
    },
  }
}

/** Whether a claim counts as a current value for the cardinality rule. */
function asserted(claim: ValidClaim): boolean {
  return claim.modality === "stated" && claim.polarity === "positive" && claim.statedStatus === "current"
}

function windowsOverlap(left: ValidClaim, right: ValidClaim): boolean {
  const start = (claim: ValidClaim): number => claim.validFrom === undefined ? Number.NEGATIVE_INFINITY : Date.parse(claim.validFrom)
  const end = (claim: ValidClaim): number => claim.validTo === undefined ? Number.POSITIVE_INFINITY : Date.parse(claim.validTo)
  return start(left) < end(right) && start(right) < end(left)
}

const target = (claim: ValidClaim): string => claim.object === undefined ? `v:${claim.valueKey ?? ""}` : `o:${claim.object.type}:${claim.object.ref}`

/**
 * The per-entry cardinality rule over claims that passed `validateClaim`. Planned, conditional, negative and
 * superseded-in-source claims are not current values and never violate it; claims whose stated validity windows do not
 * overlap (an earlier and a later title) do not either. Every claim of a violating group is reported.
 */
export function cardinalityViolations(claims: readonly ValidClaim[]): readonly Violation[] {
  const groups = new Map<string, number[]>()
  const add = (key: string, index: number): void => { groups.set(key, [...(groups.get(key) ?? []), index]) }
  claims.forEach((claim, index) => {
    if (!asserted(claim)) return
    const predicate = claim.predicate
    if (predicate.cardinality === "single") {
      add(`single|${claim.subject.type}:${claim.subject.ref}|${predicate.name}|${claim.qualifierKey}`, index)
    } else if (predicate.cardinality === "inverse_single" && claim.object !== undefined && predicate.singlePer !== undefined) {
      add(`inverse|${claim.object.type}:${claim.object.ref}|${predicate.name}|${String(claim.qualifiers[predicate.singlePer])}`, index)
    }
  })
  const out: Violation[] = []
  for (const [key, indexes] of groups) {
    const inverse = key.startsWith("inverse|")
    const distinct = (a: ValidClaim, b: ValidClaim): boolean => inverse
      ? `${a.subject.type}:${a.subject.ref}` !== `${b.subject.type}:${b.subject.ref}`
      : target(a) !== target(b)
    const clashing = new Set<number>()
    for (let i = 0; i < indexes.length; i += 1) {
      for (let j = i + 1; j < indexes.length; j += 1) {
        const a = claims[indexes[i] ?? -1], b = claims[indexes[j] ?? -1]
        if (a === undefined || b === undefined) continue
        if (distinct(a, b) && windowsOverlap(a, b)) { clashing.add(indexes[i] ?? -1); clashing.add(indexes[j] ?? -1) }
      }
    }
    if (clashing.size > 0) {
      const [, , predicate] = key.split("|")
      out.push({
        rule: "cardinality", items: [...clashing].toSorted((a, b) => a - b),
        detail: inverse ? `more than one subject ${predicate ?? ""} the same object` : `more than one current value of ${predicate ?? ""}`,
      })
    }
  }
  return out
}

export type IdentityKeyUse = { readonly entity: EntityRef; readonly kind: IdentityKeyKind; readonly value: string }

/** The `unique` rule: one identity key value names one entity of a type within an entry. */
export function uniqueKeyViolations(keys: readonly IdentityKeyUse[]): readonly Violation[] {
  const owners = new Map<string, Map<string, number[]>>()
  keys.forEach((key, index) => {
    const slot = `${key.entity.type}|${key.kind}|${key.value}`
    const byEntity = owners.get(slot) ?? new Map<string, number[]>()
    const entity = key.entity.ref
    byEntity.set(entity, [...(byEntity.get(entity) ?? []), index])
    owners.set(slot, byEntity)
  })
  const out: Violation[] = []
  for (const [slot, byEntity] of owners) {
    if (byEntity.size < 2) continue
    const [type, kind] = slot.split("|")
    out.push({ rule: "unique", items: [...byEntity.values()].flat().toSorted((a, b) => a - b), detail: `${kind ?? ""} of ${type ?? ""} names more than one entity in this entry` })
  }
  return out
}

/** The identity keys a valid claim writes (a property declared with `identityKey`). */
export function identityKeyOf(claim: ValidClaim): IdentityKeyUse | undefined {
  if (claim.predicate.kind !== "property" || claim.predicate.identityKey === undefined || claim.value?.type !== "string") return undefined
  return { entity: claim.subject, kind: claim.predicate.identityKey, value: claim.value.text }
}

export type EntryValidation = {
  /** Valid claims, in input order, with the index each had in the input. */
  readonly accepted: readonly { readonly index: number; readonly claim: ValidClaim }[]
  /** Claims outside the ontology. */
  readonly unbound: readonly { readonly index: number; readonly reason: string }[]
  /** Claims that broke a rule, with every rule they broke. Indexes are input indexes. */
  readonly rejected: readonly { readonly index: number; readonly violations: readonly Violation[] }[]
}

/**
 * All five rules over the claims of one entry: per-claim rules first, then cardinality and identity-key uniqueness over
 * the claims that passed. A claim in a cardinality or uniqueness group is rejected with the group (none of the
 * contradicting values is chosen: the repair step or the owner decides). Violation item indexes are input indexes.
 */
export function validateEntry(drafts: readonly ClaimDraft[], ontology: Ontology = CORE_ONTOLOGY): EntryValidation {
  const valid: { index: number; claim: ValidClaim }[] = []
  const unbound: { index: number; reason: string }[] = []
  const failures = new Map<number, Violation[]>()
  const reject = (index: number, violation: Violation): void => { failures.set(index, [...(failures.get(index) ?? []), violation]) }
  drafts.forEach((draft, index) => {
    const check = validateClaim(draft, ontology)
    if (check.status === "valid") valid.push({ index, claim: check.claim })
    else if (check.status === "unbound") unbound.push({ index, reason: check.reason })
    else for (const violation of check.violations) reject(index, { ...violation, items: [index] })
  })
  const toInput = (violation: Violation, map: readonly number[]): Violation => ({ ...violation, items: violation.items.map((item) => map[item] ?? -1) })
  const claimIndexes = valid.map((item) => item.index)
  for (const violation of cardinalityViolations(valid.map((item) => item.claim))) {
    const mapped = toInput(violation, claimIndexes)
    for (const index of mapped.items) reject(index, mapped)
  }
  const keyed = valid.flatMap((item) => {
    const key = identityKeyOf(item.claim)
    return key === undefined ? [] : [{ index: item.index, key }]
  })
  for (const violation of uniqueKeyViolations(keyed.map((item) => item.key))) {
    const mapped = toInput(violation, keyed.map((item) => item.index))
    for (const index of mapped.items) reject(index, mapped)
  }
  return {
    accepted: valid.filter((item) => !failures.has(item.index)),
    unbound,
    rejected: [...failures.entries()].toSorted(([a], [b]) => a - b).map(([index, violations]) => ({ index, violations })),
  }
}
