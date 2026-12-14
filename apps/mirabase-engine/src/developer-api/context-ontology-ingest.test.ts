import { afterEach, assert, expect, test } from "vitest"

import { DeveloperContextResponseSchema, type DeveloperContextResponse } from "../cloud-api/resources/developer-retrieval-contract.js"
import { processUntilIdle } from "../ingest.js"
import { readEntryKnowledgeRows } from "../ontology/claims-store.js"
import { quoteHash } from "../ontology/ids.js"
import { keyHeaders, type ApiKeyFixture } from "./api-key-test-support.js"
import { FILES, fileClient, fileUrl, type FileWriteBody } from "./file-test-support.js"
import type { KnowledgeOntologyMode } from "./knowledge-ontology-config.js"
import { openReadWorld } from "./read-root-test-support.js"
import { TREE_SPACE, TREE_TENANT } from "./tree-test-support.js"

// All typed rows come from the ordinary write and worker path. No planner supplies the names or the answers.
const PATH = "/contracts/purchase.md"
const CONTRACT = "合同编号：CY-001\n合同名称：采购合同\n到期日：2026-06-30\n续签负责人：张伟"
const TASK = "采购合同 CY-001 什么时候到期？谁负责续签？"
const cards = (pack: DeveloperContextResponse) => pack.items.filter((item) => item.selected_by === "knowledge_entity")

let opened: ApiKeyFixture | undefined
afterEach(async () => {
  await opened?.close()
  opened = undefined
})

async function open(mode: KnowledgeOntologyMode) {
  const { fixture, app, files, admin: owner, carol } = await openReadWorld({
    env: { MIRABASE_KNOWLEDGE_MAP: "on", MIRABASE_KNOWLEDGE_ONTOLOGY: mode, MIRABASE_CONTEXT_ENTITY_BUDGET_MS: "2000" },
  })
  opened = fixture
  const write = async (path: string, text: string) => {
    const receipt = await files.write(path, text)
    await processUntilIdle(fixture.engine)
    return receipt
  }
  const context = async (task: string, token = owner.token) => {
    const response = await app.request("/v2/retrieval/context", {
      method: "POST", headers: keyHeaders(token), body: JSON.stringify({ task, tier: "standard", render: "compact" }),
    })
    expect(response.status, await response.clone().text()).toBe(200)
    return DeveloperContextResponseSchema.parse(await response.json())
  }
  return { app, fixture, owner, carol, files, write, context }
}

test.each(["off", "shadow"] as const)("%s never serves entity cards and only shadow stores the extracted claims", async (mode) => {
  const { fixture, write, context } = await open(mode)
  const file = await write(PATH, CONTRACT)
  const rows = await readEntryKnowledgeRows(fixture.admin, TREE_TENANT, file.entry.id)
  if (mode === "off") {
    expect(rows).toEqual({ entities: [], claims: [] })
  } else {
    expect(rows.claims.map((claim) => claim.predicate)).toEqual(expect.arrayContaining(["contract_no", "expiry_date", "responsible_for"]))
  }
  const pack = await context(TASK)
  expect(cards(pack)).toEqual([])
  expect(pack.route.rules_fired.some((rule) => rule.startsWith("entity:"))).toBe(false)
})

test("a contract card cites the file version and its evidence resolves to the quoted source text", async () => {
  const { fixture, files, write, context } = await open("on")
  const file = await write(PATH, CONTRACT)
  const pack = await context(TASK)
  const [card] = cards(pack)
  assert.isDefined(card, pack.route.rules_fired.join(", "))
  expect(card).toMatchObject({
    title: "采购合同 (contract)", entry_id: file.entry.id, version_id: file.version_id, space_id: TREE_SPACE, source: "knowledge",
  })
  for (const part of ["2026-06-30", "张伟", "[unverified]", PATH]) expect(card.text).toContain(part)
  const lines = card.text.split("\n")
  expect(new Set(lines).size).toBe(lines.length)
  expect(pack.rendered?.text).toContain(`[${card.citation_id}] ${card.title}`)
  expect(pack.rendered?.text).toContain(card.text)
  const source = await files.get(PATH, `&version=${card.version_id}`)
  expect(source.status).toBe(200)
  const text = await source.text()
  const evidence = await fixture.admin.query<{ char_start: number; char_end: number; quote_hash: string }>(
    `SELECT ev.char_start, ev.char_end, ev.quote_hash FROM knowledge_claim_evidence ev
       JOIN knowledge_claims c ON c.tenant = ev.tenant AND c.id = ev.claim_id
      WHERE ev.tenant = $1 AND ev.entry_id = $2 AND ev.version_id = $3
        AND c.predicate = 'expiry_date' AND c.recorded_to IS NULL`,
    [TREE_TENANT, card.entry_id, card.version_id],
  )
  const quotes = evidence.rows.map((row) => {
    const quote = text.slice(row.char_start, row.char_end)
    expect(quoteHash(quote)).toBe(row.quote_hash)
    return quote
  })
  expect(quotes).toEqual(expect.arrayContaining(["合同编号：CY-001", "到期日：2026-06-30"]))
})

test("editing replaces the expiry and owner, then removing the statements closes the claims", async () => {
  const { fixture, write, context } = await open("on")
  const first = await write(PATH, CONTRACT)
  expect(cards(await context(TASK))[0]?.text).toContain("2026-06-30")
  const second = await write(PATH, CONTRACT.replace("2026-06-30", "2028-05-10").replace("张伟", "李娜"))
  expect(second.entry.id).toBe(first.entry.id)
  expect(second.version_id).not.toBe(first.version_id)
  const [updated] = cards(await context(TASK))
  expect(updated?.version_id).toBe(second.version_id)
  expect(updated?.text).toContain("2028-05-10")
  expect(updated?.text).toContain("李娜")
  expect(updated?.text).not.toMatch(/2026-06-30|张伟/u)
  await write(PATH, "此处仅保留会议议程。")
  const rows = await readEntryKnowledgeRows(fixture.admin, TREE_TENANT, first.entry.id)
  expect(rows.claims.filter((claim) => claim.recorded_to === null)).toEqual([])
  expect(cards(await context(TASK))).toEqual([])
})

test("memory_exclude immediately hides an existing card and re-enabling extracts the current version", async () => {
  const { fixture, app, owner, write, context } = await open("on")
  async function setExcluded(file: FileWriteBody, body: string, exclude: boolean) {
    const update = await app.request(fileUrl(PATH, `&memory_exclude=${String(exclude)}`), {
      method: "PUT", headers: keyHeaders(owner.token, { "content-type": "text/markdown" }), body,
    })
    expect(update.status, await update.clone().text()).toBe(200)
    expect(await update.json()).toMatchObject({
      entry: { id: file.entry.id, memory_exclude: exclude }, version_created: false, version_id: file.version_id,
    })
  }
  const file = await write(PATH, CONTRACT)
  expect(cards(await context(TASK))[0]?.version_id).toBe(file.version_id)
  await setExcluded(file, CONTRACT, true)
  // No worker pass. Ordinary document passages can still be read, but the typed card must be gone.
  const pack = await context(TASK)
  expect(cards(pack)).toEqual([])
  expect(pack.route.rules_fired).toContain("entity:skipped:no_cards")
  const changed = CONTRACT.replace("2026-06-30", "2028-05-10")
  const next = await write(PATH, changed)
  expect(next.entry.memory_exclude).toBe(true)
  expect(cards(await context(TASK))).toEqual([])
  await setExcluded(next, changed, false)
  await processUntilIdle(fixture.engine)
  const [restored] = cards(await context(TASK))
  expect(restored?.version_id).toBe(next.version_id)
  expect(restored?.text).toContain("2028-05-10")
  expect(restored?.text).not.toContain("2026-06-30")
})

test("a private document with the same contract number contributes no claim or conflict to a narrowed key", async () => {
  const { fixture, app, owner, carol, write, context } = await open("on")
  await write(PATH, CONTRACT)
  const response = await app.request("/v2/spaces", { method: "POST", headers: keyHeaders(owner.token), body: JSON.stringify({ name: "private" }) })
  expect(response.status, await response.clone().text()).toBe(201)
  const space = (await response.json() as { id: string }).id
  const privateFiles = fileClient(app, () => owner.token, FILES.replace(TREE_SPACE, space))
  const secret = await privateFiles.write("/private.md", CONTRACT.replace("2026-06-30", "2029-09-01").replace("张伟", "王强"))
  await processUntilIdle(fixture.engine)
  const key = async (id: string) => (await fixture.seedKey({ principalId: "principal-alice", allowedSpaceIds: [id] })).token
  const narrowed = await context(TASK, await key(TREE_SPACE))
  expect(cards(narrowed)[0]?.text).toContain("2026-06-30")
  expect(JSON.stringify(narrowed)).not.toMatch(/2029-09-01|王强|private\.md|\[conflict\]/u)
  const [visible] = cards(await context(TASK, await key(space)))
  expect(visible?.entry_id).toBe(secret.entry.id)
  expect(visible?.text).toContain("2029-09-01")
  const [both] = cards(await context(TASK))
  for (const part of ["2026-06-30", "2029-09-01", "[conflict]"]) expect(both?.text).toContain(part)
  // The editor belongs to the first Space but can only read /team, outside both contract paths.
  const editor = await context(TASK, carol.token)
  expect(cards(editor)).toEqual([])
  expect(JSON.stringify(editor)).not.toMatch(/2026-06-30|2029-09-01|王强|张伟|private\.md|purchase\.md/u)
})

test("an English reporting relationship is grounded in the directory and disappears on trash", async () => {
  const { files, write, context } = await open("on")
  const file = await write("/directory.md", "Employee: Alice Chen\nEmployee ID: E001\nDepartment: Finance\nManager: Bob Li")
  const task = 'Who does "Alice Chen" report to?'
  const [employee] = cards(await context(task))
  expect(employee?.entry_id).toBe(file.entry.id)
  expect(employee?.text).toContain("Bob Li")
  expect(employee?.text).toContain("Finance")
  expect((await files.remove("/directory.md")).status).toBe(200)
  expect(cards(await context(task))).toEqual([])
})

test("uncertain dates and negated responsibilities never become typed claims", async () => {
  const { fixture, write, context } = await open("on")
  const file = await write(PATH, "Contract CY-001 might expire on 2026-06-30.\n张伟不负责续签合同 CY-001。")
  expect((await readEntryKnowledgeRows(fixture.admin, TREE_TENANT, file.entry.id)).claims).toEqual([])
  expect(cards(await context(TASK))).toEqual([])
})
