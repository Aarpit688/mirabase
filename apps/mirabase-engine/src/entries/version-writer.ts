import type { Queryable } from "@mirabase/database"
import { z } from "zod"

import type { AuthContext } from "../access/auth/index.js"
import { EngineError } from "../engine-error.js"

/**
 * Who wrote a version, and on what base (migration `version-writer`). Set once, when the version is written
 * (`writePreparedVersion`), from the request's attribution slot (`observability/provider-calls.ts`):
 *
 * - `principal_id`: the principal of the credential. An MCP OAuth connection or a delegation acts as its owner, so this
 *   is the owner; the connection tells the writers apart.
 * - `connection_id`: what the write came through: the MCP OAuth grant, else the delegation grant, else the key. A
 *   person in a session has none. A tree job keeps the connection of the request that started it.
 * - `writer_name`: the display name frozen at write time: the name of the key (an OAuth connection is a key with its
 *   own name). Renaming the key later does not change history. Nothing the caller sends becomes the name: a delegation
 *   or a person in a session has no key and so no name (the MCP client's name, from the caller's own `Mcp-Session-Id`,
 *   stays in `client_name` for admins). An accepted proposal keeps the proposer's writer (`cloud-api/proposals.ts`).
 * - `base_version_id`: the version the writer said it read: `If-Match` when it names a version, else
 *   `base_version_id`, which must be a version of the file. It is recorded, not enforced (`If-Match` is the
 *   precondition that refuses).
 *
 * All four are NULL on versions written before the migration, and on versions with no request behind them; such a
 * version reads as "writer not recorded" (`written_by: null`). Nothing is backfilled or inferred.
 */
export const VERSION_MESSAGE_MAX_CHARS = 120

/** The connection a request writes through; see above. Undefined for a session without a key. */
export function writerConnectionId(auth: AuthContext): string | undefined {
  return auth.api_key?.oauth?.grant_id ?? auth.delegation?.grant_id ?? auth.api_key?.key_id
}

/**
 * What a version message may carry. The rule: a message cannot hold text or instructions that a person reading it does
 * not see but a model reads. A message is first normalized (`normalizeVersionMessage`), then checked
 * (`versionMessageProblem`), and the normalized text is what is stored, so every choice a reader cannot see is either
 * taken away (which space stood in a gap, composed or decomposed letters) or refused (invisible characters out of place,
 * stacks of marks, code points with no visible form).
 *
 * Accepted, and not chased: a low-bandwidth channel of about one bit per word gap or per letter that remains in any
 * text, such as the choice of words, a non-joiner a script uses between two of its letters, one presentation selector
 * after an emoji, a soft hyphen (two at most), up to four combining marks on a letter, or two direction marks. A message
 * is at most 120 characters, so what fits there is a few dozen bits, not a hidden sentence.
 */

/** Control characters and line and paragraph separators: a message is one line of text. */
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u

/**
 * Space characters (`\p{Zs}`: the space, no-break, thin, hair, em, ideographic and Ogham spaces, and the others) and the
 * blank Braille cell U+2800, which shows as a space: each run of them is stored as one U+0020.
 */
const SPACE_RUN = /[\p{Zs}\u2800]+/gu

/**
 * Code points with no text of their own to show: private use, unassigned, noncharacters, lone surrogates, and the
 * object and replacement characters (U+FFFC, U+FFFD), which stand in for something that is not there.
 */
const NO_TEXT = /[\p{Co}\p{Cn}\p{Cs}\p{Noncharacter_Code_Point}\uFFFC\uFFFD]/u

/**
 * Characters that show nothing by themselves, or only change the one before them: default-ignorable and format
 * characters (joiners, direction marks, variation selectors, tag characters, fillers, the soft hyphen, bidirectional
 * overrides and isolates), the keycap mark and the skin-tone modifiers. Each is refused unless it stands where text
 * needs it (`placedAsText`, the subdivision flags, at most two direction marks and two soft hyphens): anywhere else a
 * run of them shows as nothing, or as one emoji, while carrying words a reader cannot see.
 */
const HIDDEN = /[\p{Default_Ignorable_Code_Point}\p{Cf}\u20E3\u{1F3FB}-\u{1F3FF}]/u

/** LRM, RLM and ALM set the direction of neutral characters; a message needs at most two of them in all. */
const DIRECTION_MARK = /[\u061C\u200E\u200F]/u
const MAX_DIRECTION_MARKS = 2
const SOFT_HYPHEN = "\u00AD"
const MAX_SOFT_HYPHENS = 2
/** Combining marks on one character: Vietnamese, Indic and Tibetan stacks need at most four. */
const MAX_MARKS = 4

/**
 * The three subdivision flags emoji has (England, Scotland, Wales): the black flag, the tag letters of gbeng, gbsct or
 * gbwls, the cancel tag. The only tag characters a message keeps, and only as these whole sequences: any other tag run
 * would show as a plain black flag.
 */
const SUBDIVISION_FLAGS: readonly string[] = [
  "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
  "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}",
  "\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}",
]
const FLAG_LENGTH = 7

const PICTOGRAPH = /^\p{Extended_Pictographic}$/u
/** What a presentation selector (VS15, VS16) may follow: an emoji pictograph, not a regional indicator or skin tone. */
const PRESENTABLE = /^(?![\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}])\p{Extended_Pictographic}$/u
const MODIFIER_BASE = /^\p{Emoji_Modifier_Base}$/u
const SKIN_TONE = /^[\u{1F3FB}-\u{1F3FF}]$/u
const KEYCAP_BASE = /^[0-9#*]$/u
const KEYCAP = "\u20E3"
const LETTER = /^\p{L}$/u
const MARK = /^\p{M}$/u
const LEADING_MARK = /^\p{M}/u

/**
 * Scripts whose spelling uses the zero-width non-joiner between two letters: Arabic (Persian, Urdu and the others),
 * Syriac, Thaana, N'Ko, Hebrew, and the Indic and other Brahmic scripts.
 */
const NON_JOINER_SCRIPT = new RegExp(`^[${[
  "Arabic", "Syriac", "Thaana", "Nko", "Hebrew", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu",
  "Kannada", "Malayalam", "Sinhala", "Thai", "Lao", "Tibetan", "Myanmar", "Khmer", "Tai_Tham", "Balinese", "Javanese",
  "Sundanese", "Batak", "Buginese", "Lepcha", "Limbu", "Meetei_Mayek", "Saurashtra", "Syloti_Nagri", "Chakma", "Brahmi",
  "Kharoshthi", "Grantha", "Sharada", "Newa", "Tirhuta", "Siddham", "Modi", "Takri", "Kaithi", "Dogra", "Tagalog", "Rejang", "Cham",
].map((script) => `\\p{Script=${script}}`).join("")}]$`, "u")

/**
 * The viramas of the Brahmic scripts (canonical combining class 9), after which a zero-width joiner asks for a half
 * form, a conjunct or a chillu.
 */
const VIRAMAS: ReadonlySet<number> = new Set([
  0x094d, 0x09cd, 0x0a4d, 0x0acd, 0x0b4d, 0x0bcd, 0x0c4d, 0x0ccd, 0x0d3b, 0x0d3c, 0x0d4d, 0x0dca, 0x0e3a, 0x0eba, 0x0f84,
  0x1039, 0x103a, 0x1714, 0x1715, 0x1734, 0x17d2, 0x1a60, 0x1b44, 0x1baa, 0x1bab, 0x1bf2, 0x1bf3, 0xa806, 0xa82c, 0xa8c4,
  0xa953, 0xa9c0, 0xaaf6, 0xabed, 0x10a3f, 0x11046, 0x11070, 0x1107f, 0x110b9, 0x11133, 0x11134, 0x111c0, 0x11235, 0x112ea,
  0x1134d, 0x113ce, 0x113cf, 0x113d0, 0x11442, 0x114c2, 0x115bf, 0x1163f, 0x116b6, 0x1172b, 0x11839, 0x1193d, 0x1193e,
  0x119e0, 0x11a34, 0x11a47, 0x11a99, 0x11c3f, 0x11d44, 0x11d45, 0x11d97, 0x11f41, 0x11f42, 0x1612f,
])

const is = (pattern: RegExp, char: string | undefined): boolean => char !== undefined && pattern.test(char)
const isVirama = (char: string | undefined): boolean => char !== undefined && VIRAMAS.has(char.codePointAt(0) ?? 0)

/**
 * The letter right before `index`, with the combining marks on it (a virama, a vowel sign, an accent), or undefined
 * when there is none.
 */
function letterBefore(chars: readonly string[], index: number): string | undefined {
  let at = index - 1
  while (is(MARK, chars[at])) at -= 1
  const char = chars[at]
  return is(LETTER, char) ? char : undefined
}

const usesNonJoiner = (char: string | undefined): boolean => is(LETTER, char) && is(NON_JOINER_SCRIPT, char)

/** An emoji right before `index`, with its presentation selector or skin tone. */
function pictographBefore(chars: readonly string[], index: number): boolean {
  const before = chars[index - 1]
  return is(PICTOGRAPH, before) || ((before === "\uFE0F" || is(SKIN_TONE, before)) && is(PICTOGRAPH, chars[index - 2]))
}

/**
 * Whether the hidden character at `index` stands where text needs it:
 * - a zero-width joiner between two emoji, or right after a virama on a letter;
 * - a zero-width non-joiner between two letters of a script that uses it (marks on the first allowed);
 * - a soft hyphen between two letters;
 * - one presentation selector (VS15, VS16) right after an emoji pictograph; after a digit, `#` or `*` only VS16 that
 *   the keycap mark follows;
 * - a skin tone right after an emoji that takes one, the keycap mark after a digit, `#` or `*` and VS16.
 */
function placedAsText(chars: readonly string[], index: number): boolean {
  const char = chars[index]
  const before = chars[index - 1]
  const after = chars[index + 1]
  switch (char) {
    case "\u200D":
      return (pictographBefore(chars, index) && is(PICTOGRAPH, after)) || (isVirama(before) && letterBefore(chars, index) !== undefined)
    case "\u200C": return usesNonJoiner(letterBefore(chars, index)) && usesNonJoiner(after)
    case SOFT_HYPHEN: return letterBefore(chars, index) !== undefined && is(LETTER, after)
    case "\uFE0E": return is(PRESENTABLE, before)
    case "\uFE0F": return is(PRESENTABLE, before) || (is(KEYCAP_BASE, before) && after === KEYCAP)
    case KEYCAP: return before === "\uFE0F" && is(KEYCAP_BASE, chars[index - 2])
    default: return is(SKIN_TONE, char) && is(MODIFIER_BASE, before)
  }
}

/** Whether `message` has a control character, or a hidden character anywhere text does not need one. */
function hidesText(message: string): boolean {
  const chars = [...message]
  let directionMarks = 0
  let softHyphens = 0
  let index = 0
  while (index < chars.length) {
    const char = chars[index] ?? ""
    if (char === "\u{1F3F4}" && SUBDIVISION_FLAGS.includes(chars.slice(index, index + FLAG_LENGTH).join(""))) {
      index += FLAG_LENGTH
      continue
    }
    if (CONTROL.test(char)) return true
    if (DIRECTION_MARK.test(char)) directionMarks += 1
    else if (HIDDEN.test(char) && !placedAsText(chars, index)) return true
    if (char === SOFT_HYPHEN) softHyphens += 1
    if (directionMarks > MAX_DIRECTION_MARKS || softHyphens > MAX_SOFT_HYPHENS) return true
    index += 1
  }
  return false
}

/** Whether `message` starts with a combining mark, or stacks more than `MAX_MARKS` of them on one character. */
function stacksMarks(message: string): boolean {
  if (LEADING_MARK.test(message)) return true
  let run = 0
  for (const char of message) {
    run = MARK.test(char) ? run + 1 : 0
    if (run > MAX_MARKS) return true
  }
  return false
}

/** Text that renders as nothing: white space and default-ignorable characters (those `hidesText` lets through). */
const BLANK = /^[\p{White_Space}\p{Default_Ignorable_Code_Point}]*$/u

/**
 * A version message as it is checked and stored: NFC, each run of space characters (`SPACE_RUN`) one U+0020, trimmed.
 * Normalizing twice changes nothing.
 */
export function normalizeVersionMessage(raw: string): string {
  return raw.normalize("NFC").replace(SPACE_RUN, " ").trim()
}

/**
 * Why a version message is refused, or undefined when it is taken; `raw` is normalized first
 * (`normalizeVersionMessage`) and the normalized text is judged. Every surface that stores a version message asks this:
 * the file writes (`parseVersionMessage`), a branch merge, a reviewer's approval and the owner's note
 * (`VersionMessageSchema`), and the MCP tools that send one (`VersionMessageArgumentSchema`), so they agree on every
 * message.
 */
export function versionMessageProblem(raw: string): string | undefined {
  const message = normalizeVersionMessage(raw)
  if (message === "") return "message is empty; leave it out to send none"
  if ([...message].length > VERSION_MESSAGE_MAX_CHARS) return `message is at most ${String(VERSION_MESSAGE_MAX_CHARS)} characters`
  if (NO_TEXT.test(message)) return "message has a private use, unassigned or noncharacter code point, or a replacement character"
  if (hidesText(message)) {
    return "message is one line of text; invisible characters only inside emoji sequences and words, and at most two direction marks"
  }
  if (stacksMarks(message)) return `message starts with a combining mark, or has more than ${String(MAX_MARKS)} on one character`
  if (BLANK.test(message)) return "message shows no text; leave it out to send none"
  return undefined
}

/**
 * A change message sent with a write (`message`): normalized (`normalizeVersionMessage`), then 1 to 120 characters
 * (code points, as the column's check counts) of one line of text that shows something (`versionMessageProblem`); the
 * normalized text is returned and stored. Stored on the version with `message_by` NULL: written by the writer with the
 * version (the writer columns say who), as opposed to a note the Space owner adds later (`user`).
 */
export function parseVersionMessage(raw: string | undefined, field: string): string | undefined {
  if (raw === undefined) return undefined
  const problem = versionMessageProblem(raw)
  if (problem !== undefined) throw new EngineError("validation_error", 422, problem, field)
  return normalizeVersionMessage(raw)
}

/**
 * A version message in a JSON request body (a branch merge, a reviewer's approval, the owner's note): refused with a 422
 * on its field by `versionMessageProblem`, else the normalized text.
 */
export const VersionMessageSchema = z.string().transform((raw, ctx) => {
  const problem = versionMessageProblem(raw)
  if (problem === undefined) return normalizeVersionMessage(raw)
  ctx.addIssue({ code: "custom", message: problem })
  return z.NEVER
})

/**
 * A version message as an MCP tool argument: checked by the same rule before any request, and sent as given (the server
 * normalizes it). `maxLength` counts code points, as the server does.
 */
export const VersionMessageArgumentSchema = z.string().min(1)
  .superRefine((value, ctx) => {
    const problem = versionMessageProblem(value)
    if (problem !== undefined) ctx.addIssue({ code: "custom", message: problem })
  })
  .meta({ maxLength: VERSION_MESSAGE_MAX_CHARS })

/**
 * `writer_name` and a grant's `connection_id` are for anyone who reads the Space; `key_id` (and a connection that is a
 * key), `client` and the client's name and version only for an admin, by the rule of the request log
 * (`cloud-api/lineage.ts`, `seesWriters`).
 */
export const VersionWrittenBySchema = z.object({
  writer_name: z.string().nullable(),
  connection_id: z.string().optional(),
  key_id: z.string().optional(),
  client: z.string().optional(),
  client_name: z.string().optional(),
  client_version: z.string().optional(),
}).strict()

export type VersionWrittenBy = Readonly<z.infer<typeof VersionWrittenBySchema>>

export type VersionWriterFacts = {
  /** Null: the version was written before writers were recorded, or with no request behind it. */
  readonly written_by: VersionWrittenBy | null
  readonly base_version_id?: string
  /** The base was not the version this one replaced: the writer overwrote a newer version than the one it read. */
  readonly stale_base?: true
}

export type VersionWriterRow = {
  readonly id: string
  readonly principal_id: string | null
  readonly connection_id: string | null
  readonly writer_name: string | null
  readonly key_id: string | null
  readonly client: string | null
  readonly client_name: string | null
  readonly client_version: string | null
  readonly base_version_id: string | null
  /** The version this one replaced (`parent_version_ids[1]`), the latest when it was written. */
  readonly parent_version_id: string | null
}

function writtenBy(row: VersionWriterRow, admin: boolean): VersionWrittenBy | null {
  if (row.principal_id === null && row.connection_id === null && row.writer_name === null) return null
  // A key's id is shown to admins only, and a static key is its own connection.
  const grant = row.connection_id !== null && row.connection_id !== row.key_id ? row.connection_id : undefined
  const connection = admin ? row.connection_id ?? undefined : grant
  return {
    writer_name: row.writer_name,
    ...(connection === undefined ? {} : { connection_id: connection }),
    ...(admin && row.key_id !== null ? { key_id: row.key_id } : {}),
    ...(admin && row.client !== null ? { client: row.client } : {}),
    ...(admin && row.client_name !== null ? { client_name: row.client_name } : {}),
    ...(admin && row.client_version !== null ? { client_version: row.client_version } : {}),
  }
}

export function versionWriterFacts(row: VersionWriterRow, options: { readonly admin: boolean }): VersionWriterFacts {
  const base = row.base_version_id
  return {
    written_by: writtenBy(row, options.admin),
    ...(base === null ? {} : { base_version_id: base }),
    ...(base !== null && row.parent_version_id !== null && base !== row.parent_version_id ? { stale_base: true as const } : {}),
  }
}

/**
 * The writer facts of some versions, read by id. The caller has already read these versions through the visibility
 * predicate (`listVisibleVersions`, `readVisibleVersion`) or just wrote them; one statement per page.
 */
export async function readVersionWriters(
  db: Queryable, versionIds: readonly string[], options: { readonly admin: boolean },
): Promise<ReadonlyMap<string, VersionWriterFacts>> {
  if (versionIds.length === 0) return new Map()
  const rows = (await db.query<VersionWriterRow>(
    `/* version-writers */ SELECT id, principal_id, connection_id, writer_name, key_id, client, client_name, client_version,
            base_version_id, parent_version_ids[1] AS parent_version_id
       FROM versions WHERE id = ANY($1::text[])`,
    [[...versionIds]],
  )).rows
  return new Map(rows.map((row) => [row.id, versionWriterFacts(row, options)]))
}
