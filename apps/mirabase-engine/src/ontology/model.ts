/**
 * The shape of an ontology declaration (ontology design P0b, section 5; proposal 设计 1).
 *
 * An ontology is a versioned declaration of four kinds of things: entity types (single inheritance, identity keys,
 * labels in Chinese and English), properties (a datatype, single or multi, time-varying or not), relations (domain and
 * range types, cardinality, qualifiers, alias verbs) and qualifiers. Constraints are five deterministic rules written in
 * TypeScript (`validate.ts`), not SHACL and not OWL reasoning.
 *
 * Declared in code, not in a table: P0b has no proposal flow. `ontologyVersion` goes into every knowledge claim.
 */

/** Datatypes of property values and qualifiers. */
export type Datatype = "string" | "date" | "money" | "enum" | "duration" | "boolean"

/** Identity keys: values that identify an entity of a type within an entry, and across entries at read time. */
export const IDENTITY_KEY_KINDS = ["employee_id", "email", "credit_code", "contract_no", "department_code", "policy_no"] as const
export type IdentityKeyKind = (typeof IDENTITY_KEY_KINDS)[number]

/** Key kinds that hold one value per real-world thing: two different values veto a merge. `email` is not one. */
export const SINGLE_VALUED_KEY_KINDS: ReadonlySet<IdentityKeyKind> = new Set(["employee_id", "credit_code", "contract_no", "department_code", "policy_no"])

/** How far the starter ontology is used in P0b: extracted, kept as evidence only, or declared for later phases. */
export type Coverage = "extracted" | "abstract" | "evidence" | "declared" | "not_written"

export type Labels = { readonly zh: readonly string[]; readonly en: readonly string[] }

export type OntologyType = {
  readonly name: string
  readonly parent?: string
  readonly identityKeys: readonly IdentityKeyKind[]
  readonly labels: Labels
  readonly coverage: Coverage
}

export type Qualifier = {
  /** `string` is free text (the organisation a title is held in), normalized like a string value. */
  readonly datatype: "enum" | "boolean" | "string"
  /** Declared values of an enum qualifier. */
  readonly values?: readonly string[]
  /** Surface forms (NFKC, lowercase) mapped to a declared value. */
  readonly aliases?: Readonly<Record<string, string>>
}

/**
 * `single`: one current value per (subject, predicate, qualifier key); `singlePer` names the qualifier that splits the
 * timeline (a title per organisation, an amount per kind). `multi`: any number. `inverse_single` (relations only): at
 * most one subject per (object, value of `singlePer`), the shape of "who is responsible for the renewal of a contract".
 */
export type Cardinality = "single" | "multi" | "inverse_single"

export type OntologyProperty = {
  readonly kind: "property"
  readonly name: string
  readonly domain: readonly string[]
  readonly datatype: Datatype
  readonly cardinality: "single" | "multi"
  readonly singlePer?: string
  readonly timeVarying: boolean
  readonly enumValues?: readonly string[]
  /** Surface forms (NFKC, lowercase) mapped to a declared enum value. */
  readonly enumAliases?: Readonly<Record<string, string>>
  /** A format a string value must match, after normalization (the credit code). */
  readonly format?: RegExp
  /** The identity key this property writes (`employee_id`, `contract_no`, ...). */
  readonly identityKey?: IdentityKeyKind
  /** The name kind this property writes to `knowledge_entity_names`. */
  readonly nameKind?: "name" | "legal" | "short"
  readonly qualifiers: Readonly<Record<string, Qualifier>>
  readonly labels: Labels
  readonly coverage: Coverage
}

export type OntologyRelation = {
  readonly kind: "relation"
  readonly name: string
  readonly domain: readonly string[]
  readonly range: readonly string[]
  readonly cardinality: Cardinality
  readonly singlePer?: string
  readonly timeVarying: boolean
  readonly qualifiers: Readonly<Record<string, Qualifier>>
  readonly labels: Labels
  readonly coverage: Coverage
}

export type OntologyPredicate = OntologyProperty | OntologyRelation

export type Ontology = {
  readonly module: string
  readonly version: number
  readonly types: readonly OntologyType[]
  readonly predicates: readonly OntologyPredicate[]
}
