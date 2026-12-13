/**
 * Current values per viewer (ontology design P0b, sections 4.4, 9.5 and 10). Pure: the input is the
 * caller's usable claims already mapped to the caller's viewer entity ids (`identity-store.ts`); hidden claims are not
 * inputs, so the result is what the caller would get from what they can read. Nothing is stored.
 *
 * Usable means served at all: `validation_status = 'accepted'`, not rejected by the owner, not closed (`recorded_to`).
 * `pending` (the review queue) and `unbound` (outside the ontology) are never served. A served claim is verified when
 * the owner confirmed it or it came from a table mapping the owner confirmed; everything else is served unverified.
 */

export type CurrentClaim = {
  readonly id: string
  readonly entryId: string
  /** The viewer entity id of the subject (and object) for this caller. */
  readonly subject: string
  readonly predicate: string
  readonly object?: string
  readonly valueKey?: string
  readonly qualifierKey: string
  readonly polarity: "positive" | "negative"
  readonly modality: "stated" | "planned" | "conditional"
  readonly statedStatus: "current" | "superseded_in_source"
  readonly validFrom?: string
  readonly validTo?: string
  readonly docIssuedAt?: string
  readonly validationStatus: "accepted" | "pending" | "unbound"
  readonly reviewState?: "confirmed" | "rejected"
  /** `table`, `contract`, `responsibility`. */
  readonly extractorKind: string
  /** For table claims: the mapping the cells were read through is confirmed (carried mappings included). */
  readonly mappingConfirmed?: boolean
  readonly recordedTo?: string
}

export type Verification = "verified" | "unverified" | "not_served"

/** Section 10: whether and how a claim is served. */
export function claimVerification(claim: CurrentClaim): Verification {
  if (claim.recordedTo !== undefined || claim.validationStatus !== "accepted" || claim.reviewState === "rejected") return "not_served"
  if (claim.reviewState === "confirmed" || (claim.extractorKind === "table" && claim.mappingConfirmed === true)) return "verified"
  return "unverified"
}

/** Predicates with one value per subject (and qualifier key): a second distinct value is a conflict. */
const SINGLE_VALUED = new Set([
  "effective_date", "expiry_date", "signed_date", "amount", "status", "title", "reports_to", "renewal_terms", "employee_id", "email",
  "version", "limit_rule", "approval_rule", "grade",
])

/**
 * The rules of a policy (`limit_rule`, `approval_rule`): every version of one policy (one `policy_no`, so one viewer
 * entity) states its rules with `valid_from` = the version's effective date. The version in force replaces every rule
 * of the earlier versions, restated or not (`supersededPolicyVersions`); a supplement issued under the policy
 * (`based_on`) that states a rule the policy also states is overridden by it or conflicts with it (`policyOverrides`).
 */
export const RULE_PREDICATES: ReadonlySet<string> = new Set(["limit_rule", "approval_rule"])

export type CurrentGroup = {
  readonly subject: string
  readonly predicate: string
  readonly qualifierKey: string
  /**
   * `overridden`: a rule of a supplement (`based_on`) that the policy it is based on states differently, the policy's
   * version being the later one; the supplement's claims are kept and `overriddenBy` holds the policy's current ones.
   */
  readonly status: "current" | "conflict" | "overridden"
  /** The current claims: one for `current` unless several agree on the same value; all contenders for `conflict`. */
  readonly claims: readonly CurrentClaim[]
  /** For a rule of a supplement: the differing current claims of the policy it is based on. */
  readonly overriddenBy?: readonly CurrentClaim[]
  /** Claims left out, with why: for history (`include_history`). */
  readonly history: readonly { readonly claim: CurrentClaim; readonly status: "superseded" | "ended" | "not_current" }[]
}

export type CurrentOptions = {
  /** ISO time or date; default now. */
  readonly validAt?: string
  /** Leave out unverified claims (`include_unverified=false`). */
  readonly verifiedOnly?: boolean
}

const time = (value: string): number => Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value)

/** What a claim says, for comparing two claims of one group. */
const saysKey = (claim: CurrentClaim): string => (claim.object !== undefined ? `o:${claim.object}` : `v:${claim.valueKey ?? ""}`)

/** The entity a claim's value is decided for: its object for `responsible_for` (one responsible per object), else its subject. */
const keyEntityOf = (claim: CurrentClaim): string =>
  (claim.predicate === "responsible_for" && claim.object !== undefined ? claim.object : claim.subject)

/** Steps 1 and 2 of section 9.5: stated, positive, current in the source, and within business time at `at`. */
function liveAt(claim: CurrentClaim, at: number): boolean {
  if (claim.modality !== "stated" || claim.polarity !== "positive" || claim.statedStatus !== "current") return false
  if (claim.validTo !== undefined && time(claim.validTo) <= at) return false
  return !(claim.validFrom !== undefined && time(claim.validFrom) > at)
}

/**
 * `responsible_for` claims replaced by another, decided per (object, qualifier key) across subjects: the claims are
 * grouped by subject below, so a person's own group never sees the person who replaced them.
 */
function supersededResponsibilities(served: readonly CurrentClaim[], at: number, amendments: ReadonlyMap<string, ReadonlyMap<string, string | undefined>>): ReadonlySet<CurrentClaim> {
  const byObject = new Map<string, CurrentClaim[]>()
  for (const claim of served) {
    if (claim.predicate !== "responsible_for" || claim.object === undefined || !liveAt(claim, at)) continue
    const key = JSON.stringify([claim.object, claim.qualifierKey])
    byObject.set(key, [...(byObject.get(key) ?? []), claim])
  }
  const out = new Set<CurrentClaim>()
  for (const contenders of byObject.values()) {
    for (const claim of contenders) if (contenders.some((other) => other !== claim && supersededBy(claim, other, amendments))) out.add(claim)
  }
  return out
}

/** For each viewer entity, the entries that amend it through a usable `amends` claim, with their document date. */
function amendmentsOf(claims: readonly CurrentClaim[]): ReadonlyMap<string, ReadonlyMap<string, string | undefined>> {
  const out = new Map<string, Map<string, string | undefined>>()
  for (const claim of claims) {
    if (claim.predicate !== "amends" || claim.object === undefined || claim.polarity !== "positive" || claim.modality !== "stated") continue
    const byEntry = out.get(claim.object) ?? new Map<string, string | undefined>()
    byEntry.set(claim.entryId, claim.docIssuedAt)
    out.set(claim.object, byEntry)
  }
  return out
}

/**
 * Section 4.4: c₁ is superseded by c₂ (same key entity C, predicate and qualifier key) when c₂'s entry amends C and
 * c₁'s entry either does not amend C or amends it with an earlier document date. Undated amendments are not ordered:
 * two of them that disagree stay a conflict. C is the subject, except for `responsible_for`, which is decided per object
 * (`keyEntityOf`): an amendment of a contract that names a new responsible person replaces the old one.
 */
function supersededBy(c1: CurrentClaim, c2: CurrentClaim, amendments: ReadonlyMap<string, ReadonlyMap<string, string | undefined>>): boolean {
  if (c1.entryId === c2.entryId) return false
  const amending = amendments.get(keyEntityOf(c1))
  if (amending === undefined || !amending.has(c2.entryId)) return false
  if (!amending.has(c1.entryId)) return true
  const d1 = amending.get(c1.entryId), d2 = amending.get(c2.entryId)
  return d1 !== undefined && d2 !== undefined && time(d1) < time(d2)
}

/**
 * Rules of earlier versions of one policy: per subject, the entry whose rules took effect last on or before `at`
 * governs, and every rule claim of an entry with an earlier effective date is replaced, whether or not the newer version
 * restates that rule (a tier dropped from the new table is no longer in force). Undated rules are not ordered.
 */
function supersededPolicyVersions(served: readonly CurrentClaim[], at: number): ReadonlySet<CurrentClaim> {
  const effective = new Map<string, Map<string, number>>()
  for (const claim of served) {
    if (!RULE_PREDICATES.has(claim.predicate) || claim.validFrom === undefined || !liveAt(claim, at)) continue
    const byEntry = effective.get(claim.subject) ?? new Map<string, number>()
    const from = time(claim.validFrom)
    byEntry.set(claim.entryId, Math.min(byEntry.get(claim.entryId) ?? from, from))
    effective.set(claim.subject, byEntry)
  }
  const out = new Set<CurrentClaim>()
  for (const claim of served) {
    if (!RULE_PREDICATES.has(claim.predicate) || claim.validFrom === undefined) continue
    const byEntry = effective.get(claim.subject)
    if (byEntry === undefined) continue
    const governing = Math.max(...byEntry.values())
    const own = byEntry.get(claim.entryId) ?? time(claim.validFrom)
    if (own < governing) out.add(claim)
  }
  return out
}

/** When a claim's rules took effect: its `valid_from`, else the document's own date. */
const ruleTime = (claim: CurrentClaim): number | undefined => {
  const at = claim.validFrom ?? claim.docIssuedAt
  return at === undefined ? undefined : time(at)
}

/**
 * Rules of a supplement against the policy it is based on (`based_on`, read by the caller): where both state a rule
 * (same predicate and rule) with different values, the supplement's rule is `overridden` when the policy's current
 * rule took effect later, otherwise both are a `conflict` (a later local rule may be deliberate; it is not chosen).
 * When the policy's own rule is a conflict (two values), the supplement's differing rule is a conflict too: nothing
 * decides it. A supplement's rule that is a conflict within the supplement stays one; it is never `overridden`.
 */
function policyOverrides(groups: readonly CurrentGroup[], served: readonly CurrentClaim[]): readonly CurrentGroup[] {
  const parents = new Map<string, Set<string>>()
  for (const claim of served) {
    if (claim.predicate !== "based_on" || claim.object === undefined || claim.polarity !== "positive" || claim.modality !== "stated") continue
    parents.set(claim.subject, new Set([...(parents.get(claim.subject) ?? []), claim.object]))
  }
  if (parents.size === 0) return groups
  return groups.map((group) => {
    const over = parents.get(group.subject)
    if (over === undefined || !RULE_PREDICATES.has(group.predicate) || group.claims.length === 0) return group
    const parentGroups = groups.filter((other) => over.has(other.subject) && other.predicate === group.predicate
      && other.qualifierKey === group.qualifierKey && (other.status === "current" || other.status === "conflict"))
    const parentClaims = parentGroups.flatMap((other) => other.claims)
    const own = new Set(group.claims.map(saysKey))
    const differing = parentClaims.filter((claim) => !own.has(saysKey(claim)))
    if (differing.length === 0) return group
    const parentAt = Math.max(...differing.map((claim) => ruleTime(claim) ?? Number.NEGATIVE_INFINITY))
    const childAt = Math.max(...group.claims.map((claim) => ruleTime(claim) ?? Number.NEGATIVE_INFINITY))
    const undecided = group.status === "conflict" || parentGroups.some((other) => other.status === "conflict")
    const status = !undecided && parentAt > childAt ? "overridden" as const : "conflict" as const
    return { ...group, status, overriddenBy: differing }
  })
}

/** Section 9.5, steps 1 to 6, per (subject, predicate, qualifier key). */
export function currentValues(claims: readonly CurrentClaim[], options: CurrentOptions = {}): readonly CurrentGroup[] {
  const at = time(options.validAt ?? new Date().toISOString())
  const served = claims.filter((claim) => {
    const verification = claimVerification(claim)
    return verification !== "not_served" && !(options.verifiedOnly === true && verification !== "verified")
  })
  const amendments = amendmentsOf(served)
  const replacedResponsibility = supersededResponsibilities(served, at, amendments)
  const replacedVersion = supersededPolicyVersions(served, at)
  const groups = new Map<string, CurrentClaim[]>()
  for (const claim of served) {
    if (claim.predicate === "amends") continue
    const key = JSON.stringify([claim.subject, claim.predicate, claim.qualifierKey])
    groups.set(key, [...(groups.get(key) ?? []), claim])
  }
  const out: CurrentGroup[] = []
  for (const members of groups.values()) {
    const first = members[0]
    if (first === undefined) continue
    const history: { claim: CurrentClaim; status: "superseded" | "ended" | "not_current" }[] = []
    // 1. Only stated, positive, current-in-source claims can be current.
    let live = members.filter((claim) => {
      const ok = claim.modality === "stated" && claim.polarity === "positive" && claim.statedStatus === "current"
      if (!ok) history.push({ claim, status: "not_current" })
      return ok
    })
    // 2. Business time.
    live = live.filter((claim) => {
      const ended = claim.validTo !== undefined && time(claim.validTo) <= at
      const notYet = claim.validFrom !== undefined && time(claim.validFrom) > at
      if (ended || notYet) history.push({ claim, status: ended ? "ended" : "not_current" })
      return !ended && !notYet
    })
    // 3. Superseded by an amendment the caller can read.
    const beforeSupersession = live
    live = live.filter((claim) => {
      const replaced = replacedResponsibility.has(claim) || replacedVersion.has(claim)
        || beforeSupersession.some((other) => other !== claim && supersededBy(claim, other, amendments))
      if (replaced) history.push({ claim, status: "superseded" })
      return !replaced
    })
    // 4. A confirmed table mapping beats a document extraction.
    if (live.some((claim) => claim.extractorKind === "table" && claim.mappingConfirmed === true)) {
      live = live.filter((claim) => {
        const keep = claim.extractorKind === "table" && claim.mappingConfirmed === true
        if (!keep) history.push({ claim, status: "superseded" })
        return keep
      })
    }
    // 5. Same authority: the later stated `valid_from` wins, only when every contender states one.
    const distinct = new Set(live.map(saysKey))
    if (distinct.size > 1 && live.every((claim) => claim.validFrom !== undefined)) {
      const latest = Math.max(...live.map((claim) => time(claim.validFrom ?? "")))
      live = live.filter((claim) => {
        const keep = time(claim.validFrom ?? "") === latest
        if (!keep) history.push({ claim, status: "superseded" })
        return keep
      })
    }
    if (live.length === 0) {
      out.push({ subject: first.subject, predicate: first.predicate, qualifierKey: first.qualifierKey, status: "current", claims: [], history })
      continue
    }
    // 6. More than one distinct value of a single-valued property, or more than one subject responsible for one object
    //    and category: a conflict, neither chosen.
    const conflict = SINGLE_VALUED.has(first.predicate) && new Set(live.map(saysKey)).size > 1
    out.push({ subject: first.subject, predicate: first.predicate, qualifierKey: first.qualifierKey, status: conflict ? "conflict" : "current", claims: live, history })
  }
  // `responsible_for`: per object and category, two different subjects are a conflict for both groups.
  const responsible = new Map<string, Set<string>>()
  for (const group of out) {
    if (group.predicate !== "responsible_for") continue
    for (const claim of group.claims) {
      const key = JSON.stringify([claim.object ?? "", claim.qualifierKey])
      responsible.set(key, new Set([...(responsible.get(key) ?? []), claim.subject]))
    }
  }
  return policyOverrides(out, served).map((group) => {
    if (group.predicate !== "responsible_for" || group.status === "conflict") return group
    const clash = group.claims.some((claim) => (responsible.get(JSON.stringify([claim.object ?? "", claim.qualifierKey]))?.size ?? 0) > 1)
    return clash ? { ...group, status: "conflict" as const } : group
  })
}
