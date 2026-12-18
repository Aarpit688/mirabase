import { ApiError } from "../../api.ts"
import { runRetrieval } from "../../observe/playground-api.ts"
import type { ResultHit } from "../../observe/types.ts"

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

export async function askSpace(api: Transport, input: { readonly spaceId: string; readonly question: string; readonly signal?: AbortSignal }): Promise<AskOutcome> {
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

/** How many distinct files an answer rests on. */
export function sourceCount(citations: readonly Pick<ResultHit, "entry_id">[]): number {
  return new Set(citations.map((citation) => citation.entry_id)).size
}
