/**
 * The first-run block without its drawing: the two ways to start, what was just added, and the question that what was
 * added can answer. `FirstRun.tsx` draws it.
 */
import type { Api, ApiKey } from "../../api.ts"
import type { Translate } from "../../i18n.ts"
import type { KnowledgeState } from "../../space-data.ts"

/** Add content here (write a memory or upload a file, then ask about it), or connect an agent with one prompt. */
export type StartPath = "console" | "agent"
export const START_PATHS: readonly StartPath[] = ["console", "agent"]

/** The longest text one memory holds (`POST /v2/memories`). Longer text is a file. */
export const MEMORY_MAX_CHARS = 2_000

/** What this block added to the Space last. */
export type Added =
  | { readonly kind: "memory"; readonly id: string; readonly text: string; readonly example: boolean }
  | { readonly kind: "file"; readonly id: string; readonly path: string }

/** The most of a text that is quoted in a question, in characters. */
const TOPIC_CHARS = 48
/** A quoted topic is cut at a word where the script has spaces between words, so not within the first few characters. */
const TOPIC_MIN_CUT = 16

/** Spaces and punctuation that a quoted topic does not end with. */
const TAIL = " \t.,:;!?，、："

/** The text without them. Walked from the end: a pattern anchored there retries from every one of a long run. */
function withoutTail(text: string): string {
  let end = text.length
  while (end > 0 && TAIL.includes(text[end - 1] ?? "")) end -= 1
  return text.slice(0, end)
}

/**
 * What a text is about, as the question quotes it: its first sentence or line, cut at a word when it is long. The words
 * are the text's own, so a search for them finds it.
 */
export function topicOf(text: string): string {
  const lines = text.split(/[\n\r]+/u).map((line) => line.replace(/^[\s#>*\-•\d.)]+/u, "").trim()).filter((line) => line !== "")
  const sentence = withoutTail((lines[0] ?? "").split(/(?<=[.!?;])\s|[。！？；]/u)[0] ?? "")
  if ([...sentence].length <= TOPIC_CHARS) return sentence
  const cut = [...sentence].slice(0, TOPIC_CHARS).join("")
  const space = cut.lastIndexOf(" ")
  return withoutTail(space >= TOPIC_MIN_CUT ? cut.slice(0, space) : cut)
}

/** A file's own name, without its folders. */
export function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1)
}

/** The question put in the box after something was added: one that it can answer. The person may change it. */
export function questionFor(t: Translate, added: Added): string {
  if (added.kind === "file") return t("start.ask.file", { name: fileName(added.path) })
  if (added.example) return t("start.example.question")
  const topic = topicOf(added.text)
  return topic === "" ? "" : t("start.ask.about", { topic })
}

/** Whether search has this content yet. A stored file is not searchable until its text is extracted. */
export function searchable(state: KnowledgeState | undefined): boolean {
  return state === "searchable" || state === "indexed"
}

/** Nothing more will happen to this content without someone. */
export function settled(state: KnowledgeState | undefined): boolean {
  return state === "indexed" || state === "failed"
}

/** The pause before the next read of what was added: quick at first, since small text is ready in a second or two. */
export function stateDelay(reads: number): number {
  return reads < 4 ? 800 : reads < 10 ? 2_000 : 5_000
}

/** Whether the agent a key was made for has used it: any request with the key counts. */
export async function keyUsed(api: Pick<Api, "listKeys">, keyId: string): Promise<boolean> {
  let cursor: string | undefined
  // The key was made a moment ago; it is on the first page, or the list is long and it is on one of the next.
  for (let page = 0; page < 5; page += 1) {
    const result = await api.listKeys(cursor)
    const key: ApiKey | undefined = result.data.find((item) => item.id === keyId)
    if (key !== undefined) return key.last_used_at !== undefined
    cursor = result.next_cursor
    if (cursor === undefined) return false
  }
  return false
}
