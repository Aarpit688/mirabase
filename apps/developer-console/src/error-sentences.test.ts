import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

import { lookup, type Language } from "./i18n.ts"

// Every error code the engine returns on /v2 (its remediation table, `developer-remediation.ts`) either has a sentence
// in the console, in both languages, or is listed below as one the console cannot receive, with the reason. A new code
// in the engine fails here until it gets a sentence or a reason, so a reader never sees the engine's English text (or a
// bare status sentence) for something they can run into.

/** Codes of routes, headers or callers the console never uses, by why it cannot receive them. */
const NOT_FROM_THE_CONSOLE: Readonly<Record<string, string>> = {
  method_not_allowed: "the console calls every route with a method it has",
  table_not_computable: "the knowledge aggregate route is not called by the console",
  unsupported_contract_version: "the console sends no contract version",
  token_audience_mismatch: "only an MCP connection token sent to /v2 gets it",
  edit_no_match: "the console replaces a file whole and never sends an edit",
  edit_ambiguous: "the console replaces a file whole and never sends an edit",
  patch_base_too_large: "the console replaces a file whole and never sends a patch",
  unsupported_media_type: "the console replaces a file whole and never sends a patch",
  content_url_unavailable: "the console does not ask for content URLs",
  unknown_citation: "the console sends no citations back",
  space_external_id_taken: "the console creates Spaces without an external id",
  too_many_waiters: "the console never asks a request to wait for a change",
  cursor_expired: "the console does not read the change feed",
  spec_unavailable: "the console does not read the API description",
  branch_not_found: "branches are API only",
  checkpoint_not_found: "branches are API only",
  branch_not_active: "branches are API only",
  branch_name_taken: "branches are API only",
  branch_limit_reached: "branches are API only",
  branch_too_large: "branches are API only",
  checkpoint_limit_reached: "branches are API only",
  object_not_found: "branches are API only",
  checksum_mismatch: "branches are API only",
  merge_conflict: "branches are API only",
  merge_too_large: "branches are API only",
  merge_in_progress: "branches are API only",
  snapshot_not_found: "snapshots are API only",
  snapshot_name_taken: "snapshots are API only",
  too_many_snapshots: "snapshots are API only",
  snapshot_too_large: "snapshots are API only",
  as_of_out_of_range: "the console reads the present, never at a moment",
  as_of_unresolved: "the console reads the present, never at a moment",
  as_of_history_too_large: "the console reads the present, never at a moment",
  as_of_not_supported: "the console reads the present, never at a moment",
  webhook_not_found: "Space webhooks are API only",
  too_many_webhooks: "Space webhooks are API only",
  webhooks_unavailable: "Space webhooks are API only",
  export_too_large: "exports and imports are API only",
  artifact_not_ready: "exports and imports are API only",
  artifact_expired: "exports and imports are API only",
  export_invalidated: "exports and imports are API only",
  unsupported_archive: "exports and imports are API only",
  archive_too_large: "exports and imports are API only",
  range_not_satisfiable: "the console sends no Range header",
  signature_invalid: "only the payment provider's calls get it",
}

const REMEDIATION = new URL("../../mirabase-engine/src/cloud-api/developer-remediation.ts", import.meta.url)

/** The keys of `REMEDIATION_ACTIONS`, read from the engine's source. */
function engineCodes(): readonly string[] {
  const source = readFileSync(REMEDIATION, "utf8")
  const start = source.indexOf("export const REMEDIATION_ACTIONS")
  assert.ok(start >= 0, "REMEDIATION_ACTIONS is in developer-remediation.ts")
  const body = source.slice(start, source.indexOf("\n}\n", start))
  const codes = [...body.matchAll(/^ {2}([a-z][a-z0-9_]*): "/gmu)].map((match) => match[1] ?? "")
  assert.ok(codes.length > 100, `read ${String(codes.length)} codes`)
  return codes
}

const sentence = (language: Language, code: string) => lookup(language, `error.${code}`, "")

test("every error code the console can receive has a sentence in both languages; the rest say why they cannot arrive", () => {
  const missing = engineCodes().filter((code) => NOT_FROM_THE_CONSOLE[code] === undefined && (sentence("en", code) === "" || sentence("zh", code) === ""))
  assert.deepEqual(missing, [], "add an `error.<code>` sentence to i18n.ts, or the reason the console cannot receive it")
})

test("the list of codes the console cannot receive holds only codes the engine has, and none that has a sentence", () => {
  const codes = new Set(engineCodes())
  assert.deepEqual(Object.keys(NOT_FROM_THE_CONSOLE).filter((code) => !codes.has(code)), [], "a code the engine no longer returns")
  assert.deepEqual(Object.keys(NOT_FROM_THE_CONSOLE).filter((code) => sentence("en", code) !== ""), [], "a code with a sentence is one the console can receive")
})

test("the Chinese sentences are translated, and every sentence ends as a sentence", () => {
  for (const code of engineCodes().filter((each) => sentence("en", each) !== "")) {
    assert.match(sentence("zh", code), /[一-鿿]/u, `error.${code} in Chinese`)
    assert.match(sentence("en", code), /\.$/u, `error.${code} in English`)
    assert.match(sentence("zh", code), /[。]$/u, `error.${code} in Chinese`)
  }
})

test("a refusal names who can grant access, and the console's own limit names the way that works", () => {
  for (const language of ["en", "zh"] as const) {
    assert.match(sentence(language, "forbidden"), language === "en" ? /Ask an administrator/u : /管理员/u)
    assert.match(sentence(language, "capability"), language === "en" ? /Ask an administrator/u : /管理员/u)
    assert.match(sentence(language, "api_key_required"), language === "en" ? /create one in Agents/u : /在 Agent 页创建/u)
  }
})
