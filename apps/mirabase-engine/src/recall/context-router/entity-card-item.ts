import { maskByDirectives, type Directive } from "../directive-masking.js"

/**
 * What an entity card item of the Context Compiler (`entity-route.ts`) is made of. In-process only, never serialized:
 * the response carries the card's `text` and `selected_by: "knowledge_entity"`, not the typed entity id. Typed ids are
 * not given out by any public interface before the publication step (ontology design P0b, sections 1
 * and 12.2), so turning the ontology switch back to `shadow` or `off` breaks nothing a client holds.
 */
export const ENTITY_CARD: unique symbol = Symbol("entityCard")

/** One line of a card, with the entry it comes from: directives are applied per line, by the line's own Space. */
export type EntityCardLine = {
  readonly text: string
  readonly entry_id: string
  readonly space_id?: string
}

export type EntityCardParts = {
  readonly id: string
  readonly kind: string
  readonly name: string
  /** Every value on the card is verified (confirmed by the owner, or read from a confirmed table mapping). */
  readonly verified: boolean
  /** The head (`<name> (<kind>)`), read from the entry of the group's representative. */
  readonly head: EntityCardLine
  readonly lines: readonly EntityCardLine[]
}

type CardItem = { readonly text: string; readonly title?: string; readonly [ENTITY_CARD]?: EntityCardParts }

/** The directives that apply to text from `entry_id` in `space_id`: those of that Space that reach the entry. */
function directivesFor(directives: readonly Directive[], line: EntityCardLine): readonly Directive[] {
  if (line.space_id === undefined) return []
  return directives.filter((directive) => directive.spaceId === line.space_id && directive.outside?.has(line.entry_id) !== true)
}

/**
 * Applies user directives to an entity card line by line: each line with the directives of its own source's Space and
 * reach, so a card that joins entries of several Spaces is masked exactly as the same sentences would be as passages.
 * Lines carry no time of their own and count as older than every directive (the conservative side). When the head is
 * covered (the entity's own name is to be forgotten), the whole card is left out: `undefined`.
 */
export function maskEntityCard<T extends CardItem>(item: T, directives: readonly Directive[]): T | undefined {
  const parts = item[ENTITY_CARD]
  if (parts === undefined || directives.length === 0) return item
  if (maskByDirectives(parts.head.text, directivesFor(directives, parts.head), undefined) !== parts.head.text) return undefined
  let changed = false
  const lines = parts.lines.map((line) => {
    const text = maskByDirectives(line.text, directivesFor(directives, line), undefined)
    if (text === line.text) return line
    changed = true
    return { ...line, text }
  })
  if (!changed) return item
  return { ...item, text: [parts.head.text, ...lines.map((line) => line.text)].join("\n"), [ENTITY_CARD]: { ...parts, lines } }
}
