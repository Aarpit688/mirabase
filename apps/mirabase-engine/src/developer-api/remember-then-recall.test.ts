import { afterEach, expect, test } from "vitest"

import { DeveloperContextResponseSchema } from "../cloud-api/resources/developer-retrieval-contract.js"
import { processOneJob } from "../ingest.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture, type SeededApiKey } from "./api-key-test-support.js"
import { FILE_ENV } from "./file-test-support.js"
import { TREE_SPACE } from "./tree-test-support.js"

// The SDKs' quick start is `remember(sentence, { waitSeconds })` then `recall(question)`. `waitSeconds` polls
// `GET /v2/entries/{entry_id}/processing` of the new memory until `stage` is `enriching` or `ready` (or `failed`), the
// same condition as `entries.waitUntil`. This pins the contract that wait relies on: from the first status the SDK
// stops at, `POST /v2/retrieval/context` with the layout `recall` asks for returns the memory.

const SENTENCE = "Ada prefers short answers and ships on Fridays."
const QUESTION = "How should I answer Ada?"

let fixture: ApiKeyFixture | undefined
let admin: SeededApiKey

afterEach(async () => {
  await fixture?.close()
  fixture = undefined
})

function request(opened: ApiKeyFixture, path: string, body?: unknown): Promise<Response> {
  return Promise.resolve(opened.appWithEnv(FILE_ENV).request(path, {
    method: body === undefined ? "GET" : "POST", headers: keyHeaders(admin.token), ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }))
}

/** What `mb.recall(QUESTION)` sends: the compact layout and its default budget. */
async function recallText(opened: ApiKeyFixture): Promise<string> {
  const response = await request(opened, "/v2/retrieval/context", { task: QUESTION, render: "compact", budget_tokens: 2500, space_ids: [TREE_SPACE] })
  expect(response.status, await response.clone().text()).toBe(200)
  return DeveloperContextResponseSchema.parse(await response.json()).rendered?.text ?? ""
}

async function stageOf(opened: ApiKeyFixture, entryId: string): Promise<string> {
  const response = await request(opened, `/v2/entries/${entryId}/processing`)
  expect(response.status, await response.clone().text()).toBe(200)
  return (await response.json() as { stage: string }).stage
}

test("a memory is in recall from the first processing status remember's waitSeconds stops at", async () => {
  const opened = await createApiKeyFixture({ engineEnv: FILE_ENV, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex() })
  fixture = opened
  admin = await opened.seedKey({ principalId: "principal-alice" })

  const created = await request(opened, "/v2/memories", { scope: "project", space_id: TREE_SPACE, kind: "decision", text: SENTENCE })
  expect(created.status, await created.clone().text()).toBe(201)
  const { entry_id: entryId } = await created.json() as { entry_id?: string }
  if (entryId === undefined) throw new Error("a project memory is written as an Entry and names it")

  // Step the worker one job at a time, as the SDK's polls would see it.
  const stages: string[] = []
  for (let step = 0; step < 20; step += 1) {
    const stage = await stageOf(opened, entryId)
    stages.push(stage)
    if (stage === "enriching" || stage === "ready") {
      expect(await recallText(opened)).toContain(SENTENCE)
      break
    }
    expect(stage).not.toBe("failed")
    expect(await processOneJob(opened.engine), `no job left at stage ${stage}`).toBe(true)
  }
  expect(stages.at(-1)).toMatch(/^(enriching|ready)$/u)
})
