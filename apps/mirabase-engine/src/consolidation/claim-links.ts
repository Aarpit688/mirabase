import type { Transaction } from "@mirabase/database"

import type { Db } from "../db/db.js"
import type { ClaimLinkKind } from "../memory/claim-links.js"

export {
  ATTRIBUTE_REVISION_RULE, CLAIM_LINK_KINDS, CLAIM_LINK_RULES, publishClaimLink, revisionPathExists,
  stableClaimLinkId, type ClaimLinkInput, type ClaimLinkKind,
} from "../memory/claim-links.js"

export type ClaimLinkRow = {
  readonly id: string
  readonly kind: ClaimLinkKind
  readonly subject_claim_id: string
  readonly object_claim_id: string
  readonly rule: string
  readonly rule_version: string
}

// Bounded graph expansion: hop and candidate budgets apply before retrieval fusion. The budget also applies to seeds
// (excess seeds are truncated in lexicographic order), and seeds are filtered by existence first, so every returned
// claim id is a real row. Edges are capped at a fixed multiple of the node budget so that a high-fan-out node cannot
// inflate the result in one hop.
const EDGE_BUDGET_FACTOR = 4

export async function expandClaimLinks(
  db: Db | Transaction,
  tenant: string,
  seedClaimIds: readonly string[],
  options: { readonly maxHops?: number; readonly budget?: number } = {},
): Promise<{ readonly claimIds: readonly string[]; readonly links: readonly ClaimLinkRow[] }> {
  const maxHops = options.maxHops ?? 2
  const budget = options.budget ?? 64
  const edgeBudget = budget * EDGE_BUDGET_FACTOR
  const requested = [...new Set(seedClaimIds)].sort()
  const existing = requested.length === 0
    ? { rows: [] as { readonly id: string }[] }
    : await db.query<{ readonly id: string }>(
      "SELECT id FROM claims WHERE tenant = $1 AND id = ANY($2::text[])",
      [tenant, requested],
    )
  const seeds = existing.rows.map((row) => row.id).sort().slice(0, budget)
  const visited = new Set(seeds)
  const collectedById = new Map<string, ClaimLinkRow>()
  let frontier = seeds
  for (let hop = 0; hop < maxHops && frontier.length > 0 && visited.size < budget; hop += 1) {
    const rows = await db.query<ClaimLinkRow & { readonly recorded_at: string }>(
      `SELECT id, kind, subject_claim_id, object_claim_id, rule, rule_version, recorded_at
         FROM claim_links
        WHERE tenant = $1 AND (subject_claim_id = ANY($2::text[]) OR object_claim_id = ANY($2::text[]))
        ORDER BY recorded_at, id`,
      [tenant, frontier],
    )
    const next: string[] = []
    for (const row of rows.rows) {
      if (collectedById.size >= edgeBudget) break
      if (collectedById.has(row.id)) continue
      collectedById.set(row.id, row)
      for (const endpoint of [row.subject_claim_id, row.object_claim_id]) {
        if (visited.has(endpoint) || visited.size >= budget) continue
        visited.add(endpoint)
        next.push(endpoint)
      }
    }
    frontier = next
  }
  return { claimIds: [...visited].sort(), links: [...collectedById.values()] }
}

export const MEMORY_VIEW_POLICY = "memory-view@1"
export const KNOWLEDGE_VIEW_POLICY = "knowledge-view@1"

export type CurrentViewDecision = {
  readonly claimId: string
  readonly rationale: string
}

export type CurrentViewExclusion = {
  readonly claimId: string
  readonly reason: "stale_or_superseded" | "contradicted"
}

export type CurrentView = {
  readonly policy: string
  readonly selected: readonly CurrentViewDecision[]
  readonly excluded: readonly CurrentViewExclusion[]
  readonly materializedAt: string
}

type ViewClaimRow = {
  readonly id: string
  readonly recorded_from: string
  readonly recorded_to: string | null
}

export type CurrentViewScope = {
  // Restricts the view to a set of claims (the recall candidates). Direct link endpoints of these claims are loaded as
  // well, so supersession and refutation within one hop are decided correctly; deeper context is not loaded, because
  // boundedness comes before whole-graph accuracy. Omit for the whole tenant.
  readonly claimIds?: readonly string[]
}

async function loadViewInputs(
  db: Db | Transaction,
  tenant: string,
  scope: CurrentViewScope,
): Promise<{ readonly claims: readonly ViewClaimRow[]; readonly links: readonly ClaimLinkRow[] }> {
  if (scope.claimIds === undefined) {
    const claims = await db.query<ViewClaimRow>(
      "SELECT id, recorded_from, recorded_to FROM claims WHERE tenant = $1 ORDER BY recorded_from, id",
      [tenant],
    )
    const links = await db.query<ClaimLinkRow>(
      `SELECT id, kind, subject_claim_id, object_claim_id, rule, rule_version
         FROM claim_links WHERE tenant = $1 ORDER BY recorded_at, id`,
      [tenant],
    )
    return { claims: claims.rows, links: links.rows }
  }
  const scoped = [...new Set(scope.claimIds)].sort()
  const links = scoped.length === 0
    ? { rows: [] as ClaimLinkRow[] }
    : await db.query<ClaimLinkRow>(
      `SELECT id, kind, subject_claim_id, object_claim_id, rule, rule_version
         FROM claim_links
        WHERE tenant = $1 AND (subject_claim_id = ANY($2::text[]) OR object_claim_id = ANY($2::text[]))
        ORDER BY recorded_at, id`,
      [tenant, scoped],
    )
  const withEndpoints = [...new Set([
    ...scoped,
    ...links.rows.flatMap((row) => [row.subject_claim_id, row.object_claim_id]),
  ])].sort()
  const claims = withEndpoints.length === 0
    ? { rows: [] as ViewClaimRow[] }
    : await db.query<ViewClaimRow>(
      `SELECT id, recorded_from, recorded_to FROM claims
        WHERE tenant = $1 AND id = ANY($2::text[])
        ORDER BY recorded_from, id`,
      [tenant, withEndpoints],
    )
  return { claims: claims.rows, links: links.rows }
}

// Shared by both planes: closed claims (revised or logically deleted) are no longer served, and objects of
// `updates`/`supersedes` are excluded as `stale_or_superseded`. The planes differ in how they treat contradiction.
// Memory is contradiction-sensitive: a claim refuted by a surviving claim is marked `contradicted`. Knowledge changes
// only through authorized revision: `refutes` edges stay available for audit but do not change selection. History is
// kept: excluded claims stay in `excluded[]` with a reason, and the reducer changes no row.
export function reduceCurrentView(
  policy: string,
  claims: readonly ViewClaimRow[],
  links: readonly ClaimLinkRow[],
  options: { readonly refutesExclude: boolean },
): CurrentView {
  const excludedReasons = new Map<string, CurrentViewExclusion["reason"]>()
  for (const claim of claims) {
    if (claim.recorded_to !== null) excludedReasons.set(claim.id, "stale_or_superseded")
  }
  for (const link of links) {
    if (link.kind === "updates" || link.kind === "supersedes") {
      excludedReasons.set(link.object_claim_id, "stale_or_superseded")
    }
  }
  if (options.refutesExclude) {
    // The refutation chain is evaluated to a fixed point (grounded semantics), not in one forward pass: when X refutes
    // Y and Y refutes Z, Y is excluded and Z survives, regardless of the order in which links were recorded. Claims in
    // a cycle of mutual refutation are all kept, since the conflict is undecided.
    const attackers = new Map<string, string[]>()
    for (const link of links) {
      if (link.kind !== "refutes") continue
      if (excludedReasons.has(link.subject_claim_id)) continue
      if (excludedReasons.has(link.object_claim_id)) continue
      const list = attackers.get(link.object_claim_id) ?? []
      list.push(link.subject_claim_id)
      attackers.set(link.object_claim_id, list)
    }
    const live = claims.filter((claim) => !excludedReasons.has(claim.id)).map((claim) => claim.id)
    const label = new Map<string, "in" | "out">()
    let changed = true
    while (changed) {
      changed = false
      for (const id of live) {
        if (label.has(id)) continue
        const attackedBy = attackers.get(id) ?? []
        if (attackedBy.every((attacker) => label.get(attacker) === "out")) {
          label.set(id, "in")
          changed = true
          continue
        }
        if (attackedBy.some((attacker) => label.get(attacker) === "in")) {
          label.set(id, "out")
          changed = true
        }
      }
    }
    for (const id of live) {
      if (label.get(id) === "out") excludedReasons.set(id, "contradicted")
    }
  }

  const selected: CurrentViewDecision[] = []
  const excluded: CurrentViewExclusion[] = []
  for (const claim of claims) {
    const reason = excludedReasons.get(claim.id)
    if (reason === undefined) {
      selected.push({ claimId: claim.id, rationale: `${policy}: no superseding or refuting support` })
    } else {
      excluded.push({ claimId: claim.id, reason })
    }
  }
  return { policy, selected, excluded, materializedAt: new Date().toISOString() }
}

// Memory plane: contradiction-sensitive. Revised or superseded claims are excluded, and claims refuted by a surviving
// claim are marked `contradicted`.
export async function memoryCurrentView(
  db: Db | Transaction,
  tenant: string,
  scope: CurrentViewScope = {},
): Promise<CurrentView> {
  const { claims, links } = await loadViewInputs(db, tenant, scope)
  return reduceCurrentView(MEMORY_VIEW_POLICY, claims, links, { refutesExclude: true })
}

// Knowledge plane: revision-driven. Supersession happens only through `supersedes`/`updates` edges; `refutes` edges
// stay available for audit and do not change selection.
export async function knowledgeCurrentView(
  db: Db | Transaction,
  tenant: string,
  scope: CurrentViewScope = {},
): Promise<CurrentView> {
  const { claims, links } = await loadViewInputs(db, tenant, scope)
  return reduceCurrentView(KNOWLEDGE_VIEW_POLICY, claims, links, { refutesExclude: false })
}
