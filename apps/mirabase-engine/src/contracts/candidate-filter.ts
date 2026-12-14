// A provider-neutral descriptor shared by metadata validation and the retrieval backends.
// Renderers consume this same shape when narrowing candidates and rechecking access.
export type LabelRangeBounds<T> = { readonly gt?: T; readonly gte?: T; readonly lt?: T; readonly lte?: T }

export type LabelExpression =
  | { readonly kind: "and"; readonly items: readonly LabelExpression[] }
  | { readonly kind: "or"; readonly items: readonly LabelExpression[] }
  | { readonly kind: "not"; readonly item: LabelExpression }
  /** Matches any of the `key=value` pairs. `eq` is an `in` with one value. */
  | { readonly kind: "in"; readonly key: string; readonly values: readonly string[] }
  | { readonly kind: "exists"; readonly key: string }
  | { readonly kind: "number_range"; readonly key: string; readonly bounds: LabelRangeBounds<number> }
  /** Bounds are already normalized to UTC ISO instants. */
  | { readonly kind: "date_range"; readonly key: string; readonly bounds: LabelRangeBounds<string> }

export const LABEL_EXPRESSION_LIMITS = { depth: 3, conditions: 16, values: 32 } as const

/**
 * Library scope. `includeUncollected` corresponds to the `__default__` sentinel of the `/v1` compatibility routes: it
 * matches entries in the legacy default Space (`legacyDefaultReferencePredicate` in SQL) and can be combined with
 * specific libraries.
 *
 * The external index payload stores the real id of that default Space, not the sentinel or NULL. Resolve the sentinel
 * with `resolveLegacyDefaultSpaceIds` and put the id in `ids` when building the descriptor: SQL matches the ids or the
 * predicate, the vector index matches ids only.
 */
export type LibraryScope = {
  readonly ids: readonly string[]
  readonly includeUncollected: boolean
}

/**
 * The candidate scope of one recall, provider neutral.
 *
 * Every field is declared explicitly, with no open dictionary: the descriptor must compile to SQL and to an external
 * index filter, and open keys cannot be translated to the latter.
 *
 * An omitted field means unrestricted, but `libraries: { ids: [], includeUncollected: false }` means no library is
 * visible. Callers pass the empty set to say exactly that, so it must not degrade to a whole-tenant search.
 */
export type CandidateFilter = {
  /** Outermost scope. No implementation may omit it. */
  readonly tenant: string
  /** Tiers to search. The durable surface only matches knowledge and confirmed memory; see `compileCandidateFilter`. */
  readonly tiers: readonly string[]
  readonly libraries?: LibraryScope
  /** Intersected with the Space scope. Omitted means unrestricted; an empty array means the empty set. */
  readonly entryIds?: readonly string[]
  readonly sourceTypes?: readonly string[]
  /** `documents.meta->>'language'`. */
  readonly languages?: readonly string[]
  /** Category assigned by the organizing layer (`event_tags.collection`); not the same as `libraries`. */
  readonly tagCollections?: readonly string[]
  /** Topics assigned by the organizing layer (`event_tags.topics`, a JSONB array; matches any one of them). */
  readonly topics?: readonly string[]
  /** Inclusive lower bound of the entry time. */
  readonly entryTimeFrom?: string
  /** Inclusive upper bound of the entry time. */
  readonly entryTimeTo?: string
  /**
   * Path subtree: any of these nodes is among the ancestor directories. Node ids are used instead of paths, so a rename
   * needs no payload refresh. Omitted means unrestricted; an empty array means the empty set, as with `entryIds`. A
   * file directly under the root has no ancestors and matches no node.
   */
  readonly pathAncestors?: readonly string[]
  /**
   * Pushdown of member read roots, for requests where the caller has a read root in some Spaces but not in others.
   * Spaces in `openSpaces` (no read root for the caller) are unrestricted; entries in other Spaces must be under one of
   * `roots` (an ancestor of the file node). Node ids are unique across Spaces, so one combined check equals a per-Space
   * check. When every Space has a root, use `pathAncestors` instead.
   */
  readonly readRootScope?: { readonly roots: readonly string[]; readonly openSpaces: readonly string[] }
  /**
   * `entries.labels` (`key=value`). Groups are ANDed and values within a group are ORed; maps to `filter.metadata`. An
   * empty group is the empty set, not unrestricted.
   */
  readonly labels?: readonly (readonly string[])[]
  /**
   * `filter.where` of the developer API: `in`, `not`, `exists`, ranges and `and` / `or` (`label-expression.ts`). ANDed
   * with the fields above.
   */
  readonly labelExpression?: LabelExpression
}
