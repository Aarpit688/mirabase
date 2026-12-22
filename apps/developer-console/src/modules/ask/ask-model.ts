import { ApiError } from "../../api.ts"
import { runRetrieval } from "../../observe/playground-api.ts"
import type { ResultHit } from "../../observe/types.ts"
import { recordHref } from "../../overview-model.ts"

/**
 * One question to a Space, the way the console session may ask it: `POST /v2/retrieval/answer` (a session is allowed to
 * call it). Three outcomes: an answer with its sources; an abstention (the server found nothing that supports one); and,
 * where the deployment has no answer model (503 `answer_not_configured`), the most relevant passages from a search.
 */
export type AskOutcome =
  | { readonly kind: "answer"; readonly text: string; readonly citations: readonly ResultHit[] }
  | { readonly kind: "abstained"; readonly reason: string | undefined }
  | { readonly kind: "passages"; readonly hits: readonly ResultHit[] }

type Transport = { readonly baseUrl: string; readonly fetch: typeof fetch }

export type AskInput = { readonly spaceId: string; readonly question: string; readonly signal?: AbortSignal }

export async function askSpace(api: Transport, input: AskInput): Promise<AskOutcome> {
  const options = { fetchImpl: api.fetch, ...(input.signal === undefined ? {} : { signal: input.signal }) }
  try {
    const { body } = await runRetrieval(api.baseUrl, "/v2/retrieval/answer", { question: input.question, space_ids: [input.spaceId] }, options)
    const text = typeof body["answer"] === "string" ? body["answer"] : ""
    const citations = Array.isArray(body["citations"]) ? body["citations"] as readonly ResultHit[] : []
    if (body["status"] === "abstained" || text.trim() === "") return { kind: "abstained", reason: typeof body["reason"] === "string" ? body["reason"] : undefined }
    return { kind: "answer", text, citations }
  } catch (caught) {
    if (!(caught instanceof ApiError) || caught.code !== "answer_not_configured") throw caught
  }
  const { body } = await runRetrieval(api.baseUrl, "/v2/retrieval/search", { query: input.question, space_ids: [input.spaceId] }, options)
  return { kind: "passages", hits: Array.isArray(body["data"]) ? (body["data"] as readonly ResultHit[]).slice(0, 3) : [] }
}

/** How often a question about content saved a moment ago is asked again, and how long apart. */
export const SETTLE_TRIES = 8
export const SETTLE_WAIT_MS = 1_500

/** Nothing was found at all: no evidence reached a model, so asking again costs no model call. */
function foundNothing(outcome: AskOutcome): boolean {
  return outcome.kind === "passages" ? outcome.hits.length === 0 : outcome.kind === "abstained" && outcome.reason === "no_evidence"
}

/**
 * The same question right after something was saved. A write is stored before search has it (about a second for a
 * memory), so "nothing found" is asked again for a while instead of being shown as "there is no answer". `onWait` runs
 * once, before the first repeat. Any other outcome is returned as it is.
 */
export async function askSettling(
  ask: () => Promise<AskOutcome>,
  options: { readonly onWait?: () => void; readonly stopped?: () => boolean; readonly tries?: number; readonly wait?: () => Promise<void> } = {},
): Promise<AskOutcome> {
  const wait = options.wait ?? (() => new Promise<void>((resolve) => { setTimeout(resolve, SETTLE_WAIT_MS) }))
  let outcome = await ask()
  for (let left = (options.tries ?? SETTLE_TRIES) - 1; left > 0 && foundNothing(outcome); left -= 1) {
    options.onWait?.()
    await wait()
    if (options.stopped?.() === true) return outcome
    outcome = await ask()
  }
  return outcome
}

/** How many distinct files an answer rests on. */
export function sourceCount(citations: readonly Pick<ResultHit, "entry_id">[]): number {
  return new Set(citations.map((citation) => citation.entry_id)).size
}

/** Where a source opens: a memory that was written as one on the Memory page, anything else as its file. */
export function sourceHref(hit: Pick<ResultHit, "entry_id" | "source">): string {
  return recordHref({ kind: hit.source === "memory" ? "memory" : "file", id: hit.entry_id })
}
