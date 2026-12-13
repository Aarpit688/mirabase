import { SINGLE_VALUED_KEY_KINDS, type IdentityKeyKind } from "./model.js"

/**
 * Identity across entries, evaluated per viewer at read time (ontology design P0b, section 3.3, method
 * `rules@1`). Pure: the caller hands in the local entities it can see and the manual decisions whose two ends it can
 * see, and gets back groups. Nothing here is stored.
 *
 * Rules (edges between two visible local entities of the same type):
 *
 * | rule             | same_as                                                       | veto                                       |
 * |------------------|---------------------------------------------------------------|--------------------------------------------|
 * | `manual`         | an active manual `same_as`                                    | an active manual `different_from`          |
 * | `key@1`          | the same (key kind, key value)                                | different values of a single-valued kind   |
 * | `defined-name@1` | Company/Contract: a `defined` name s for f; the other is named f or s |                                    |
 * | `legal-name@1`   | Company: the same `legal` name                                |                                            |
 *
 * Edges are pairwise equalities over the two entities' own attributes, so a hidden entity can neither add, remove nor
 * block an edge between two visible ones. Union-find takes the edges in a fixed order (manual, key, defined-name,
 * legal-name; within a rule by the lower then the higher `seq` of the pair) and skips an edge that would put a vetoed
 * over a key veto. Each group is named by its lowest-`seq` member.
 */

export const IDENTITY_METHOD = "rules@1"

export type IdentityName = {
  readonly kind: "name" | "legal" | "short" | "defined"
  readonly nameKey: string
  /** For `defined`: the name key of the full name it stands for. */
  readonly definedFor?: string
}

export type IdentityCandidate = {
  readonly id: string
  readonly type: string
  /** Creation order; the lowest `seq` of a group is its id for this viewer. */
  readonly seq: number
  readonly names: readonly IdentityName[]
  readonly keys: readonly { readonly kind: IdentityKeyKind; readonly value: string }[]
}

export type ManualDecision = {
  readonly kind: "same_as" | "different_from"
  readonly subject: string
  readonly object: string
}

export type IdentityRule = "manual" | "key@1" | "defined-name@1" | "legal-name@1"

export type IdentityEdge = { readonly a: string; readonly b: string; readonly rule: IdentityRule }

export type IdentityGroup = {
  /** The group's id for this viewer: its lowest-`seq` member. */
  readonly id: string
  /** Members in `seq` order, the representative first. */
  readonly members: readonly string[]
}

export type IdentityResult = {
  readonly groups: readonly IdentityGroup[]
  /** Member id → group id. */
  readonly groupOf: ReadonlyMap<string, string>
  /** The edges that joined two groups, in the order they were applied (the basis of each merge). */
  readonly applied: readonly IdentityEdge[]
  /** Edges skipped because they would have joined a vetoed pair. */
  readonly vetoed: readonly IdentityEdge[]
}

const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`)

function definedNameEdge(left: IdentityCandidate, right: IdentityCandidate): boolean {
  if (left.type !== "Company" && left.type !== "Contract") return false
  const plain = (candidate: IdentityCandidate): ReadonlySet<string> =>
    new Set(candidate.names.filter((name) => name.kind !== "defined").map((name) => name.nameKey))
  const joins = (definer: IdentityCandidate, other: IdentityCandidate): boolean => {
    const names = plain(other)
    return definer.names.some((name) => name.kind === "defined" && (names.has(name.nameKey) || (name.definedFor !== undefined && names.has(name.definedFor))))
  }
  return joins(left, right) || joins(right, left)
}

function legalNameEdge(left: IdentityCandidate, right: IdentityCandidate): boolean {
  if (left.type !== "Company") return false
  const legal = new Set(left.names.filter((name) => name.kind === "legal").map((name) => name.nameKey))
  return right.names.some((name) => name.kind === "legal" && legal.has(name.nameKey))
}

function keyEdge(left: IdentityCandidate, right: IdentityCandidate): boolean {
  const keys = new Set(left.keys.map((key) => `${key.kind}|${key.value}`))
  return right.keys.some((key) => keys.has(`${key.kind}|${key.value}`))
}

function keyVeto(left: IdentityCandidate, right: IdentityCandidate): boolean {
  for (const kind of SINGLE_VALUED_KEY_KINDS) {
    const mine = new Set(left.keys.filter((key) => key.kind === kind).map((key) => key.value))
    const theirs = right.keys.filter((key) => key.kind === kind).map((key) => key.value)
    if (mine.size > 0 && theirs.length > 0 && !theirs.some((value) => mine.has(value))) return true
  }
  return false
}

/** Groups the visible candidates. Manual decisions naming an entity outside `candidates` are ignored. */
export function resolveIdentity(candidates: readonly IdentityCandidate[], manual: readonly ManualDecision[] = []): IdentityResult {
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]))
  if (byId.size !== candidates.length) throw new Error("resolveIdentity: a candidate is given twice")
  const ordered = candidates.toSorted((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1))
  const rank = new Map(ordered.map((candidate, index) => [candidate.id, index]))
  const byRank = (edge: IdentityEdge): readonly [number, number] => {
    const x = rank.get(edge.a) ?? 0, y = rank.get(edge.b) ?? 0
    return x < y ? [x, y] : [y, x]
  }
  const sortEdges = (edges: IdentityEdge[]): IdentityEdge[] => edges.toSorted((p, q) => {
    const [p1, p2] = byRank(p), [q1, q2] = byRank(q)
    return p1 - q1 || p2 - q2
  })

  const visible = (decision: ManualDecision): boolean => {
    const a = byId.get(decision.subject), b = byId.get(decision.object)
    return a !== undefined && b !== undefined && a.type === b.type && a.id !== b.id
  }
  const manualVetoes = new Set(manual.filter((d) => d.kind === "different_from" && visible(d)).map((d) => pairKey(d.subject, d.object)))
  const manualEdges = sortEdges(manual.filter((d) => d.kind === "same_as" && visible(d)).map((d) => ({ a: d.subject, b: d.object, rule: "manual" as const })))

  const ruleEdges: Record<"key@1" | "defined-name@1" | "legal-name@1", IdentityEdge[]> = { "key@1": [], "defined-name@1": [], "legal-name@1": [] }
  const keyVetoes = new Set<string>()
  for (let i = 0; i < ordered.length; i += 1) {
    for (let j = i + 1; j < ordered.length; j += 1) {
      const left = ordered[i], right = ordered[j]
      if (left === undefined || right === undefined || left.type !== right.type) continue
      if (keyVeto(left, right)) keyVetoes.add(pairKey(left.id, right.id))
      if (keyEdge(left, right)) ruleEdges["key@1"].push({ a: left.id, b: right.id, rule: "key@1" })
      if (definedNameEdge(left, right)) ruleEdges["defined-name@1"].push({ a: left.id, b: right.id, rule: "defined-name@1" })
      if (legalNameEdge(left, right)) ruleEdges["legal-name@1"].push({ a: left.id, b: right.id, rule: "legal-name@1" })
    }
  }

  const parent = new Map(ordered.map((candidate) => [candidate.id, candidate.id]))
  const members = new Map(ordered.map((candidate) => [candidate.id, [candidate.id]]))
  const find = (id: string): string => {
    let root = id
    while (parent.get(root) !== root) root = parent.get(root) ?? root
    let node = id
    while (node !== root) { const next = parent.get(node) ?? root; parent.set(node, root); node = next }
    return root
  }
  const applied: IdentityEdge[] = []
  const vetoed: IdentityEdge[] = []
  const join = (edge: IdentityEdge, vetoes: ReadonlySet<string>): void => {
    const ra = find(edge.a), rb = find(edge.b)
    if (ra === rb) return
    const left = members.get(ra) ?? [], right = members.get(rb) ?? []
    if (left.some((x) => right.some((y) => vetoes.has(pairKey(x, y))))) { vetoed.push(edge); return }
    const [root, child] = (rank.get(ra) ?? 0) <= (rank.get(rb) ?? 0) ? [ra, rb] : [rb, ra]
    parent.set(child, root)
    members.set(root, [...(members.get(root) ?? []), ...(members.get(child) ?? [])])
    members.delete(child)
    applied.push(edge)
  }
  const allVetoes = new Set([...manualVetoes, ...keyVetoes])
  for (const edge of manualEdges) join(edge, manualVetoes)
  for (const rule of ["key@1", "defined-name@1", "legal-name@1"] as const) for (const edge of ruleEdges[rule]) join(edge, allVetoes)

  const groups: IdentityGroup[] = []
  const groupOf = new Map<string, string>()
  for (const [root, ids] of members) {
    const sorted = ids.toSorted((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0))
    const id = sorted[0] ?? root
    groups.push({ id, members: sorted })
    for (const member of sorted) groupOf.set(member, id)
  }
  groups.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
  return { groups, groupOf, applied, vetoed }
}
