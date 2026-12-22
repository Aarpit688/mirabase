import type { StarterCredentials } from "./starter-state.js"
import { withoutTrailingSlashes } from "../requests/developer-public-url.js"
import { STAND_IN_NOTICE } from "./stand-in-notice.js"

/**
 * The starter's demo: the core loop over the public REST API, against the engine in the same container.
 *
 * Write, edit, diff and search a file in a dedicated Space. With no chat model, finish with a real context pack
 * for the caller's own agent. With a model, show extracted memories and a cited answer. Label the stand-in both
 * before the first step and on each result it simulates.
 */

export type DemoOptions = {
  readonly credentials: StarterCredentials
  /** Where the engine listens from inside its container; the public URL may be a host port mapping. */
  readonly localUrl: string
  readonly write: (line: string) => void
  /** Whether this engine has a chat model (`LLM_BASE_URL`): without one nothing extracts memories or answers. */
  readonly modelConfigured: boolean
  readonly form?: "compose" | "all-in-one"
  /**
   * Whether that model is the starter's stand-in (`LLM_MODEL=stub-answer`). The demo is where users judge the answers,
   * so it says before the first step (`STAND_IN_NOTICE`), on the two steps and under the answer that these came from
   * no language model, and how to connect one.
   */
  readonly standIn?: boolean
  readonly memoryTimeoutMs?: number
  /** How long steps 4 and 5 each wait for the edited file to be in the results (default 30 s). */
  readonly searchTimeoutMs?: number
  readonly fetch?: typeof fetch
}

type Json = Record<string, unknown>

const DEMO_SPACE_EXTERNAL_ID = "starter-demo"
const PATH = "/demo/launch.md"
const FIRST = "# Launch plan\n\nWe ship the Quokka release on Friday.\nTina owns the launch checklist.\n"
const OLD_TEXT = "on Friday"
const NEW_TEXT = "on Monday"
const QUESTION = "When do we ship the Quokka release?"

/** How many times a request that meets `409 space_busy` is sent in all, about one second apart. */
const BUSY_ATTEMPTS = 8
const MAX_RETRY_AFTER_MS = 5_000

function retryAfterMs(headers: Headers): number {
  const seconds = Number(headers.get("retry-after") ?? "1")
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, MAX_RETRY_AFTER_MS) : 1000
}

class DemoHttpError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string) {
    super(message)
  }
}

export async function runStarterDemo(options: DemoOptions): Promise<void> {
  const http = options.fetch ?? fetch
  const base = withoutTrailingSlashes(options.localUrl)
  const auth = { authorization: `Bearer ${options.credentials.api_key}` }
  const out = options.write

  const call = async (method: string, path: string, init: { body?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; body: Json; headers: Headers }> => {
    for (let attempt = 1; ; attempt += 1) {
      const response = await http(`${base}${path}`, { method, headers: { ...auth, ...init.headers }, ...(init.body === undefined ? {} : { body: init.body }) })
      const text = await response.text()
      const body = text === "" ? {} : (JSON.parse(text) as Json)
      // An edit right after a write can meet the file still held by background processing: nothing was written, and
      // the API asks for the same request again after Retry-After (docs/api.md).
      if (response.status === 409 && (body["error"] as Json | undefined)?.["code"] === "space_busy" && attempt < BUSY_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, retryAfterMs(response.headers)))
        continue
      }
      if (response.status >= 400) {
        const error = body["error"] as Json | undefined
        throw new DemoHttpError(response.status, error?.["code"] as string | undefined, `${method} ${path} answered ${response.status} ${String(error?.["code"] ?? "")}: ${String(error?.["message"] ?? text)}`)
      }
      return { status: response.status, body, headers: response.headers }
    }
  }
  const json = (value: unknown) => ({ body: JSON.stringify(value), headers: { "content-type": "application/json" } })

  out("Mirabase demo: the core loop over the REST API, in a Space named \"Starter demo\".")
  out("")
  const standIn = options.standIn === true
  if (standIn) {
    for (const [index, line] of STAND_IN_NOTICE.entries()) out(index === 0 ? `Note: ${line}` : `      ${line}`)
    out("")
  }

  // A Space of its own, found again on a rerun by its external id.
  const found = await call("GET", `/v2/spaces?external_id=${DEMO_SPACE_EXTERNAL_ID}`)
  const existing = (found.body["data"] as Json[] | undefined)?.[0]
  const spaceId = existing !== undefined
    ? String(existing["id"])
    : String((await call("POST", "/v2/spaces", json({ name: "Starter demo", external_id: DEMO_SPACE_EXTERNAL_ID }))).body["id"])
  const files = `/v2/spaces/${spaceId}/files`
  const q = `?path=${encodeURIComponent(PATH)}`

  // 1. Write. A rerun writes the same bytes again, which makes no new version; start from the first text each time.
  const written = await call("PUT", `${files}${q}`, { body: FIRST, headers: { "content-type": "text/markdown" } })
  const v1 = String(written.body["version_id"])
  const entryId = String(written.body["entry_id"] ?? (written.body["entry"] as Json | undefined)?.["id"] ?? "")
  out(`1. Write ${PATH}`)
  out(`   version ${v1}`)

  // 2. Edit with a precondition: the edit applies only to the version we read.
  const edited = await call("PATCH", `${files}${q}`, {
    ...json({ edits: [{ old_text: OLD_TEXT, new_text: NEW_TEXT }] }),
    headers: { "content-type": "application/json", "if-match": `"${v1}"` },
  })
  const v2 = String(edited.body["version_id"])
  out(`2. Edit "${OLD_TEXT}" to "${NEW_TEXT}" with If-Match: "${v1}"`)
  out(`   version ${v2}`)

  // 3. History and diff.
  const versions = (await call("GET", `${files}/versions${q}`)).body["data"] as Json[]
  out(`3. History of ${PATH}: ${versions.length} versions in total, newest first: ${versions.slice(0, 2).map((version) => String(version["id"])).join(", ")}`)
  const diff = await call("GET", `${files}/diff${q}&from=${encodeURIComponent(v1)}`)
  const changed = String(diff.body["unified_diff"] ?? "").split("\n").filter((line) => /^[+-][^+-]/u.test(line))
  for (const line of changed) out(`   ${line}`)

  // 4. Search. No language model takes part: the embedding model and the word index find the passage.
  out(`4. Search: ${QUESTION}`)
  const hit = await waitForHit(call, json, spaceId, v2, options.searchTimeoutMs ?? 30_000)
  if (hit === undefined) {
    out("   nothing yet; the file may still be indexing. Run the demo again in a few seconds.")
  } else {
    out(`   ${hit.path} @ ${hit.versionId}${hit.versionId === v2 ? " (the edited version)" : ""}`)
    out(`   "${hit.text}"`)
  }

  const connect = options.form === "all-in-one"
    ? "Recreate the container with the same data volume and LLM_BASE_URL, LLM_MODEL and LLM_API_KEY set on docker run."
    : "./scripts/setup-models.sh"
  // A context pack works with the default starter, even before the user connects a chat model.
  if (!options.modelConfigured) {
    out("5. Context for your agent (POST /v2/retrieval/context)")
    const pack = await waitForPack(call, json, spaceId, v2, options.searchTimeoutMs ?? 30_000)
    if (pack === undefined) {
      out("   The edited version is not in the pack yet. Run the demo again in a few seconds.")
    } else {
      const { body, citationId, rendered } = pack
      out(rendered)
      out(`   [${citationId}] ${PATH} @ ${v2}`)
      out(`   ${String(body["tokens_used"])} of ${String(body["budget_tokens"])} tokens used. Pass rendered.text to your agent.`)
    }
    // The Compose steps use self-host.sh, which cannot reach the all-in-one container.
    const handoff = options.form === "all-in-one" ? "pick-up-the-demo-from-the-all-in-one-image" : "pick-up-the-starter-demo"
    out(`   Ask a new agent in the same Space with a read-only key (docs/mcp.md#${handoff}).`)
    out("")
    out(`Done. The file and its versions stay in the Space "Starter demo" (${spaceId}).`)
    out("To extract memories and generate cited answers, connect a model and run the demo again.")
    out(`   ${connect}`)
    return
  }

  // 5. Memories extracted from the file, each pointing at the version it came from.
  out(standIn
    ? "5. Memories extracted from the file (by the stand-in: sentences copied from it; processing runs in the background)"
    : "5. Memories extracted from the file (processing runs in the background)")
  const memories = await waitForMemories(call, spaceId, v2, options.memoryTimeoutMs ?? 60_000)
  if (memories.length === 0) {
    out("   none yet; the worker may still be busy. Run the demo again in a few seconds.")
  } else {
    for (const memory of memories) {
      out(`   "${memory.text}"`)
      const where = memory.path ?? (memory.entryId === entryId ? PATH : memory.entryId)
      out(`     from ${where} @ ${memory.versionId}${memory.versionId === v2 ? " (the edited version)" : ""}`)
    }
  }

  // 6. A cited answer.
  out(standIn ? `6. Answer (by the stand-in: the best-matching sentence, quoted): ${QUESTION}` : `6. Answer: ${QUESTION}`)
  try {
    const answer = await call("POST", "/v2/retrieval/answer", json({ question: QUESTION, space_ids: [spaceId] }))
    out(`   ${String(answer.body["answer"] ?? "").trim()}`)
    for (const citation of (answer.body["citations"] as Json[] | undefined) ?? []) {
      out(`   [${String(citation["citation_id"])}] ${String(citation["path"] ?? citation["entry_id"])} @ ${String(citation["version_id"])}`)
    }
    if (standIn) {
      out("   This answer and the memories in step 5 came from the stand-in model: it quotes a sentence and keeps every")
      out("   sentence as a memory. For a real model: set a provider key (OPENAI_API_KEY, ...) or run Ollama, then")
      // The demo also runs from PowerShell, where `export` and the Bash script do not; the docs give the container command.
      out("   ./scripts/setup-models.sh (Windows without WSL: docs/configuration.md#windows-without-wsl)")
    }
  } catch (error) {
    if (error instanceof DemoHttpError && error.code === "answer_not_configured") {
      out("   skipped: no language model is connected (the API answers 503 answer_not_configured).")
    } else {
      throw error
    }
  }
  out("")
  out(`Done. The file, its versions and its memories stay in the Space "Starter demo" (${spaceId}).`)
}

type DemoHit = { readonly path: string; readonly versionId: string; readonly text: string }

/** The first hit in the demo file, at the edited version: an edit is searchable as soon as it is indexed. */
async function waitForHit(
  call: (method: string, path: string, init?: { body?: string; headers?: Record<string, string> }) => Promise<{ body: Json }>,
  json: (value: unknown) => { body: string; headers: Record<string, string> },
  spaceId: string,
  versionId: string,
  timeoutMs: number,
): Promise<DemoHit | undefined> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const found = (await call("POST", "/v2/retrieval/search", json({ query: QUESTION, space_ids: [spaceId], limit: 5 }))).body["data"] as Json[] | undefined
    const hit = (found ?? []).find((item) => item["path"] === PATH && item["version_id"] === versionId)
    if (hit !== undefined) {
      // The hit's text is a passage with its line breaks folded into spaces; show the line that answers the question.
      const passage = String(hit["text"] ?? "").replace(/…$/u, "").trim()
      const line = passage.split(/\n+|\s{2,}/u).map((part) => part.trim()).find((part) => part.includes("Quokka")) ?? passage
      return { path: PATH, versionId, text: line.length > 160 ? `${line.slice(0, 157)}...` : line }
    }
    if (Date.now() >= deadline) return undefined
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

type DemoPack = { readonly body: Json; readonly citationId: string; readonly rendered: string }

/** The first pack that cites the edited version. A pack asked for while the edit is being indexed can miss it. */
async function waitForPack(
  call: (method: string, path: string, init?: { body?: string; headers?: Record<string, string> }) => Promise<{ body: Json }>,
  json: (value: unknown) => { body: string; headers: Record<string, string> },
  spaceId: string,
  versionId: string,
  timeoutMs: number,
): Promise<DemoPack | undefined> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const { body } = await call("POST", "/v2/retrieval/context", json({
      task: QUESTION, space_ids: [spaceId], tier: "fast", render: "compact", budget_tokens: 2000,
    }))
    const source = (body["items"] as Json[]).find((item) => item["version_id"] === versionId && item["path"] === PATH)
    const rendered = String((body["rendered"] as Json | undefined)?.["text"] ?? "")
    if (source !== undefined) {
      const citationId = String(source["citation_id"])
      if (rendered.includes(`[${citationId}]`) && rendered.includes(NEW_TEXT)) return { body, citationId, rendered }
    }
    if (Date.now() >= deadline) return undefined
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

type DemoMemory = { readonly text: string; readonly entryId: string; readonly versionId: string; readonly path: string | undefined }

async function waitForMemories(
  call: (method: string, path: string) => Promise<{ body: Json }>,
  spaceId: string,
  versionId: string,
  timeoutMs: number,
): Promise<readonly DemoMemory[]> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const listed = (await call("GET", `/v2/memories?space_id=${encodeURIComponent(spaceId)}&limit=20`)).body["data"] as Json[] | undefined
    const found: DemoMemory[] = []
    for (const memory of listed ?? []) {
      const provenance = (await call("GET", `/v2/memories/${encodeURIComponent(String(memory["id"]))}/provenance`)).body
      for (const source of (provenance["sources"] as Json[] | undefined) ?? []) {
        if (source["version_id"] !== versionId) continue
        found.push({
          text: String(memory["text"] ?? memory["statement"] ?? ""),
          entryId: String(source["entry_id"]),
          versionId: String(source["version_id"]),
          path: typeof source["path"] === "string" ? source["path"] : undefined,
        })
      }
    }
    if (found.length > 0) return found
    if (Date.now() >= deadline) return []
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}
