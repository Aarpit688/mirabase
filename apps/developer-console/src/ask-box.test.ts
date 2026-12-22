import assert from "node:assert/strict"
import { test } from "node:test"

import { ApiError } from "./api.ts"
import { askSettling, askSpace, SETTLE_TRIES, sourceCount, sourceHref, type AskOutcome } from "./modules/ask/ask-model.ts"

type Handler = (path: string, body: Record<string, unknown>) => { status?: number; body: unknown }

function transport(handler: Handler) {
  const seen: string[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    seen.push(path)
    const reply = handler(path, JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>)
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "content-type": "application/json" } })
  }
  return { api: { baseUrl: "https://api.test", fetch: fetchImpl }, seen }
}
const CITATION = { citation_id: "c1", entry_id: "ent_1", version_id: "v1", title: "launch.md", path: "/notes/launch.md" }

test("an answer comes with the sources it cites, asked in the chosen Space", async () => {
  let sent: Record<string, unknown> = {}
  const { api } = transport((_path, body) => { sent = body; return { body: { status: "answered", answer: "On Friday [c1].", citations: [CITATION] } } })
  const outcome = await askSpace(api, { spaceId: "spc_1", question: "When do we ship?" })
  assert.deepEqual(sent, { question: "When do we ship?", space_ids: ["spc_1"] })
  assert.equal(outcome.kind, "answer")
  if (outcome.kind === "answer") {
    assert.equal(outcome.text, "On Friday [c1].")
    assert.equal(sourceCount(outcome.citations), 1)
  }
})

test("an abstention is not an answer", async () => {
  const { api } = transport(() => ({ body: { status: "abstained", reason: "no_evidence", answer: "", citations: [] } }))
  assert.deepEqual(await askSpace(api, { spaceId: "spc_1", question: "?" }), { kind: "abstained", reason: "no_evidence" })
})

test("without an answer model the question falls back to a search and returns the top passages", async () => {
  const { api, seen } = transport((path) => path.endsWith("/answer")
    ? { status: 503, body: { error: { code: "answer_not_configured", message: "no model" } } }
    : { body: { data: [CITATION, CITATION, CITATION, CITATION] } })
  const outcome = await askSpace(api, { spaceId: "spc_1", question: "launch" })
  assert.deepEqual(seen, ["/v2/retrieval/answer", "/v2/retrieval/search"])
  assert.equal(outcome.kind, "passages")
  if (outcome.kind === "passages") assert.equal(outcome.hits.length, 3)
})

test("any other failure is raised, not turned into a search", async () => {
  const { api, seen } = transport(() => ({ status: 402, body: { error: { code: "balance_insufficient", message: "no balance" } } }))
  await assert.rejects(askSpace(api, { spaceId: "spc_1", question: "?" }), (error: unknown) => error instanceof ApiError && error.code === "balance_insufficient")
  assert.deepEqual(seen, ["/v2/retrieval/answer"])
})

test("sources are counted by file, not by passage", () => {
  assert.equal(sourceCount([{ entry_id: "a" }, { entry_id: "a" }, { entry_id: "b" }]), 2)
})

test("right after a write, nothing found is asked again; the first other outcome is the answer", async () => {
  const outcomes: AskOutcome[] = [
    { kind: "abstained", reason: "no_evidence" }, { kind: "passages", hits: [] }, { kind: "answer", text: "Tina [c1]", citations: [] },
  ]
  let waits = 0
  let asked = 0
  const outcome = await askSettling(async () => outcomes[asked++] ?? { kind: "abstained", reason: "no_evidence" }, { wait: async () => undefined, onWait: () => { waits += 1 } })
  assert.equal(outcome.kind, "answer")
  assert.deepEqual([asked, waits], [3, 2])
})

test("a model that saw the content and could not answer is not asked again, nor is a question left behind", async () => {
  for (const reason of ["model_abstained", "insufficient_evidence", "deadline_exceeded", undefined]) {
    let asked = 0
    await askSettling(async () => { asked += 1; return { kind: "abstained", reason } }, { wait: async () => undefined })
    assert.equal(asked, 1, String(reason))
  }
  let asked = 0
  const never = async (): Promise<AskOutcome> => { asked += 1; return { kind: "abstained", reason: "no_evidence" } }
  await askSettling(never, { wait: async () => undefined, stopped: () => true })
  assert.equal(asked, 1, "the box was closed while it waited")
  asked = 0
  assert.equal((await askSettling(never, { wait: async () => undefined })).kind, "abstained")
  assert.equal(asked, SETTLE_TRIES, "it gives up")
})

test("a memory opens on the Memory page, anything else as its file", () => {
  assert.equal(sourceHref({ entry_id: "ent_1", source: "memory" }), "/memory?select=memory%3Aent_1")
  assert.equal(sourceHref({ entry_id: "ent_1", source: "knowledge" }), "/files?select=file%3Aent_1")
  assert.equal(sourceHref({ entry_id: "ent_1" }), "/files?select=file%3Aent_1")
})
