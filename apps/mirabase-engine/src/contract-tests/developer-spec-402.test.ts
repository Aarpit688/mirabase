import { readFileSync } from "node:fs"

import { describe, expect, test } from "vitest"

// On a deployment that sells prepaid tokens, a call that needs tokens answers 402 when there are none left. Nothing
// derives from the code which operations of the API document list that answer: a write gets it from the error list it
// names (`DevWriteErrors`, or `DevUnchargedWriteErrors` without it), a read names it itself. A wrong list breaks no
// other test, so this one checks samples in both directions.

/**
 * Refused when the account has no tokens left: the knowledge items only with `query`, the tree operations unless all of
 * them delete.
 */
const NEED_TOKENS = [
  "GET /v2/spaces/{space_id}/knowledge/items",
  "POST /v2/retrieval/answer",
  "POST /v2/retrieval/context",
  "POST /v2/retrieval/context/{pack_id}/feedback",
  "POST /v2/retrieval/search",
  "POST /v2/spaces/{space_id}/knowledge/tables/{entry_id}/aggregate",
  "POST /v2/memories",
  "POST /v2/spaces/{space_id}/imports",
  "POST /v2/spaces/{space_id}/ingest",
  "POST /v2/spaces/{space_id}/tree/operations",
  "PUT /v2/spaces/{space_id}/files",
]

/** Cost no tokens and also work when none are left. */
const WORK_WITHOUT_TOKENS = [
  "GET /v2/entries/{entry_id}",
  "DELETE /v2/entries/{entry_id}",
  "DELETE /v2/memories/{memory_id}",
  "DELETE /v2/spaces/{space_id}/files",
  "POST /v2/api-keys",
  "POST /v2/entries/{entry_id}/purge",
  "POST /v2/jobs/{job_id}/cancel",
  "POST /v2/principals",
  "POST /v2/spaces/{space_id}/exports",
  "POST /v2/spaces/{space_id}/webhooks",
  "PUT /v2/spaces/{space_id}/members/{principal_id}",
]

/**
 * Every operation of the document, and whether it lists a 402. A line scan over the generator's fixed layout (paths at
 * 2, methods at 4, status codes at 8), so the engine needs no YAML dependency here.
 */
function operationsOf(source: string): ReadonlyMap<string, boolean> {
  const lists402 = new Map<string, boolean>()
  let path = ""
  let operation = ""
  for (const line of source.split("\n")) {
    path = /^ {2}(\/\S*):$/u.exec(line)?.[1] ?? path
    const method = /^ {4}(get|put|post|delete|patch|head):$/u.exec(line)?.[1]
    if (method !== undefined) {
      operation = `${method.toUpperCase()} ${path}`
      lists402.set(operation, false)
    }
    if (line === '        "402":') lists402.set(operation, true)
  }
  return lists402
}

describe.each(["openapi.yaml", "openapi.public.yaml"])("%s", (file) => {
  const document = new URL(`../../../../schema/tsp-output/developer/${file}`, import.meta.url)
  const lists402 = operationsOf(readFileSync(document, "utf8"))

  // An operation the document no longer has is neither true nor false, so it fails here instead of passing unseen.
  test("operations that need tokens list a 402", () => {
    expect(NEED_TOKENS.filter((operation) => lists402.get(operation) !== true)).toEqual([])
  })

  test("operations that work without tokens list none", () => {
    expect(WORK_WITHOUT_TOKENS.filter((operation) => lists402.get(operation) !== false)).toEqual([])
  })
})
