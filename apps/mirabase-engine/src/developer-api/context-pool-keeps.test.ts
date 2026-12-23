import { afterAll, beforeAll, expect, test, vi } from "vitest"

import { DeveloperContextResponseSchema } from "../cloud-api/resources/developer-retrieval-contract.js"
import { processUntilIdle } from "../ingest.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture } from "./api-key-test-support.js"
import { FILE_ENV, fileClient, FILES } from "./file-test-support.js"
import { TREE_SPACE } from "./tree-test-support.js"

// What a `fast` request with several questions must keep. Neither the lookup for a missing question nor the second
// packing may cost a named file, the best hit, a recent change, another question's answer or the text of a long document.

type LexicalRead = Parameters<typeof import("../recall/recall-candidates.js")["ftsBranch"]>
const lexical = vi.hoisted(() => ({ reads: [] as LexicalRead[], failLookups: false, stallLookups: false, afterWhole: undefined as (() => void) | undefined }))
vi.mock("../recall/recall-candidates.js", async (original) => {
  const real = await original<typeof import("../recall/recall-candidates.js")>()
  return { ...real, ftsBranch: async (...read: LexicalRead) => {
    lexical.reads.push(read)
    if (lexical.failLookups && lexical.reads.length > 1) throw new Error("statement timeout")
    if (lexical.stallLookups && lexical.reads.length > 1) await read[0].db.query("SELECT pg_sleep(8)")
    const refs = await real.ftsBranch(...read)
    if (lexical.reads.length === 1) lexical.afterWhole?.()
    return refs
  } }
})

const SPACES = ["named", "best", "recent", "four", "small", "chinese", "notes", "plan", "shared", "private"] as const
type Space = (typeof SPACES)[number]
const id = (space: Space): string => `col-keeps-${space}`

const DATE = "What is the Quokka regional deployment launch date?"
const THREE_QUESTIONS = `${DATE} Who owns rollback approval? What is the paging threshold?`
const OWNER = "Rina owns rollback approval for the release."
const ALERT = "The paging threshold is 840 errors per hour."
/** The best score for the launch question, with fewer of its words than a report: the last place of a full window. */
const LOG = "Who runs the Quokka launch and what is the news: launch is Thursday. Quokka launch crew: Quokka launch pad, Quokka launch calls, Quokka launch, launch, launch."
const desk = "The local coordinator schedules dry runs, reviews the service dashboard, confirms the signed checklist and prepares a customer notice. "
const minutes = "A summary of open questions is kept with the minutes, and the owner of each point answers it before the next call. "
const steps = (topic: string, count: number): string => Array.from({ length: count }, (_, index) =>
  `For the ${topic} the desk records step ${String(index + 1)}, the coordinator checks the entry and the result goes into the weekly note.`).join(" ")
const REGIONS = [["Aveiro", "3 March"], ["Bergen", "17 April"], ["Cadiz", "22 May"], ["Dover", "9 June"], ["Evora", "30 July"], ["Faro", "4 August"], ["Ghent", "15 August"],
  ["Hamar", "2 September"], ["Imola", "11 September"], ["Jena", "26 September"], ["Kiruna", "8 October"], ["Lugano", "19 October"], ["Malaga", "5 November"], ["Nantes", "28 November"]] as const
const reports = (count: number): Record<string, string> => Object.fromEntries(Array.from({ length: count }, (_, index) =>
  [`/region/${String(index + 1)}.md`, `The Quokka regional deployment launch date is Monday for zone ${String(index + 1)} at ${String(index + 1)} UTC. ${desk.repeat(4)}`]))

const ENV = { ...FILE_ENV, MIRABASE_RETRIEVAL_PROFILES: JSON.stringify({ profiles: { narrow: { tier: "fast", candidates_per_branch: 4 } } }) }

let fixture: ApiKeyFixture
let app: ApiKeyFixture["app"]
let token: string
/** Reads the Space `private`, but not the memories another agent keeps there for itself. */
let reader: string

beforeAll(async () => {
  fixture = await createApiKeyFixture({ engineEnv: ENV, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex() })
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['agent'] WHERE id = 'principal-editor'")
  for (const space of SPACES) {
    await fixture.admin.query("INSERT INTO collections (id, tenant, name, owner_principal_id) VALUES ($1, 'tenant-acme', $1, 'principal-alice')", [id(space)])
  }
  token = (await fixture.seedKey({ principalId: "principal-alice" })).token
  app = fixture.appWithEnv(ENV)
  const send = async (method: string, path: string, body: unknown, key = token): Promise<void> => {
    const response = await app.request(path, { method, headers: keyHeaders(key), body: JSON.stringify(body) })
    expect(response.status, await response.clone().text()).toBeLessThan(300)
  }
  const write = async (space: Space, files: Readonly<Record<string, string>>): Promise<void> => {
    const client = fileClient(app, () => token, FILES.replace(TREE_SPACE, id(space)))
    for (const [path, text] of Object.entries(files)) await client.write(path, text)
  }
  await write("named", { ...reports(11), "/handoff/brief.md": "Quokka handoff brief: customers in Lisbon get a phone call first, then the mail. Ask Paula for the call list.", "/oncall.md": OWNER })
  await write("best", { ...reports(11), "/launch-log.md": LOG, "/oncall.md": OWNER })
  await write("recent", { ...reports(11), "/oncall.md": OWNER })
  await write("four", {
    ...reports(11), "/oncall.md": OWNER, "/paging.md": ALERT,
    "/cooling.md": "Cooling vendor: Borealis supplies cooling units. Cooling units: Borealis. Cooling vendor contract: Borealis, cooling units, cooling vendor, cooling units vendor, cooling.",
  })
  await write("small", {
    "/launch.md": `The regional deployment launch date is Monday. ${desk.repeat(5)}`,
    "/archive/launch.md": `The regional deployment launch date is Monday. ${desk.repeat(5)}`,
    "/licence.md": `${minutes.repeat(3)}The database licence of the archive runs out on 4 June. ${minutes.repeat(2)}`,
    "/export.md": `${minutes.repeat(3)}Omar is the auditor of the invoice export. ${minutes.repeat(2)}`,
    "/quota.md": `${desk.repeat(3)}The storage quota is 40 gigabytes for each team. ${desk.repeat(2)}`,
  })
  await write("chinese", {
    "/上线.md": "华东区域的上线日期是 3 月 9 日。",
    "/回滚.md": "回滚审批由林悦负责。",
    "/告警.md": "接口告警的阈值是每小时 840 次错误。",
    "/例会.md": "例会每周二举行，纪要由助理整理后发给大家。",
    "/cooling.md": "Borealis supplies the cooling units.",
  })
  // By score: the two news files, the note, the licence, the export. The news holds words of both questions, but no answer.
  await write("notes", {
    "/news/1.md": `${"Database export. ".repeat(8)}${desk}`,
    "/news/2.md": `${"Export database. ".repeat(8)}${desk}`,
    "/notes/brief.md": "When does the database licence expire? When does the database licence expire? Ask the desk.",
    "/licence.md": `The database licence will expire on 4 June. ${minutes.repeat(3)}`,
    "/export.md": "Omar audits the invoice export every quarter.",
  })
  await write("plan", {
    "/plan.md": ["# Quokka regional deployment launch\n", `The Quokka regional deployment launch has one date per region. The launch date depends on the regional deployment review. ${steps("review", 5)}\n`,
      ...REGIONS.map(([region, date]) => `## ${region}\n\nThe launch date of the regional deployment in ${region} is ${date}. ${steps(region, 6)}\n`)].join("\n"),
    ...Object.fromEntries(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((day, index) =>
      [`/minutes/${day}.md`, `Minutes of ${day}. The team went through the launch date of the Quokka regional deployment and the list of open points. ${steps("minutes", index + 1)}`])),
    "/oncall.md": `Rina owns rollback approval for the release. ${steps("handover", 3)}`,
    "/paging.md": `The paging threshold is 840 errors per hour. ${steps("alert", 3)}`,
  })
  await write("shared", { ...reports(14), "/oncall.md": OWNER, "/paging.md": ALERT })
  await write("private", reports(14))
  await send("PUT", `/v2/spaces/${id("private")}/members/principal-carol`, { role: "viewer" })
  await send("PUT", `/v2/spaces/${id("private")}/members/principal-editor`, { role: "editor", write_mode: "direct" })
  const agent = (await fixture.seedKey({ principalId: "principal-editor" })).token
  for (const text of [OWNER, ALERT]) await send("POST", "/v2/memories", { scope: "agent", space_id: id("private"), kind: "decision", text }, agent)
  reader = (await fixture.seedKey({ principalId: "principal-carol" })).token
  while (await processUntilIdle(fixture.engine) > 0) { /* until nothing is left */ }
  await fixture.admin.query("UPDATE space_change_events SET created_at = created_at - interval '30 days'")
  await write("recent", { "/launch-log.md": LOG })
  while (await processUntilIdle(fixture.engine) > 0) { /* until nothing is left */ }
}, 240_000)

afterAll(async () => { await fixture.close() })

async function context(space: Space, task: string, budget: number, key = token) {
  lexical.reads.length = 0
  const response = await app.request("/v2/retrieval/context", {
    method: "POST", headers: keyHeaders(key),
    body: JSON.stringify({ task, space_ids: [id(space)], budget_tokens: budget, render: "compact", tier: "fast", explain: true }),
  })
  const body = await response.text()
  expect(response.status, body).toBe(200)
  const result = DeveloperContextResponseSchema.parse(JSON.parse(body))
  expect(result.tokens_used).toBeLessThanOrEqual(budget)
  return { result, text: result.rendered?.text ?? "" }
}

test.each([
  ["the file the task names", "named", 500, `${DATE} Who owns rollback approval? Follow the calling order written down in brief.md for customers.`, ["Paula", "Rina"]],
  ["the best hit", "best", 500, `${DATE} Who owns rollback approval?`, ["Thursday", "Rina"]],
  ["a recent change that matches the task", "recent", 500, `${DATE} Who owns rollback approval?`, ["Thursday", "Rina"]],
  ["the answer to a fourth question", "four", 500, `${THREE_QUESTIONS} Which vendor supplies the cooling units?`, ["Borealis", "Rina", "840"]],
  ["an answer that shares only half of the question's words", "small", 500,
    "What is the regional deployment launch date? What is the expiry date of the database licence? What is the storage quota? Who is the auditor of the invoice export?", ["Monday", "4 June", "40 gigabytes", "Omar"]],
  ["the answer to a sentence that ends with a period", "shared", 1000, `${DATE} Who owns rollback approval? Tell me the paging threshold.`, ["Monday", "Rina", "840"]],
  // The first read searches 32 pairs of Chinese characters, here up to the end of the third question.
  ["the answer to a question at the end of a long task", "chinese", 500, "华东区域的正式上线日期是哪一天？回滚审批由哪一位同事负责？接口告警的阈值是多少？每周例会在周几举行？", ["3 月 9 日", "林悦", "840", "周二"]],
  ["the answer to an English question after a long Chinese part", "chinese", 500, "华东区域的正式上线日期是哪一天？回滚审批由哪一位同事负责？接口告警的阈值是多少？Which vendor supplies the cooling units?", ["3 月 9 日", "林悦", "840", "Borealis"]],
] as const)("fast keeps %s", async (_name, space, budget, task, facts) => {
  const { text } = await context(space, task, budget)
  for (const fact of facts) expect(text).toContain(fact)
})

test("an answer below a note that only repeats its question keeps its full passage while the news can give way", async () => {
  const { result } = await context("notes", "Who audits the invoice export? When does the database licence expire?", 500)
  const full = result.items.filter((item) => item.detail === "full").map((item) => item.path)
  expect(full).toEqual(expect.arrayContaining(["/notes/brief.md", "/licence.md", "/export.md"]))
})

test("the second packing does not cut a long document that fits the budget", async () => {
  const { text } = await context("plan", "What are the launch dates of the Quokka regional deployment in every region? Who owns rollback approval? What is the paging threshold?", 2500)
  for (const fact of ["Rina", "840"]) expect(text).toContain(fact)
  // Without the second packing the pack holds nine of the fourteen dates.
  expect(REGIONS.filter(([, date]) => text.includes(date)).length).toBeGreaterThanOrEqual(9)
})

test.each([`${DATE} Leave out the paging threshold.`, `${DATE} Skip the paging threshold`])("a subject the task leaves out gets no passage of its own: %s", async (task) => {
  const { result, text } = await context("shared", task, 500)
  expect(text).toContain("Monday")
  expect(result.items.some((item) => item.path === "/paging.md" && item.detail === "full")).toBe(false)
})

test("a lookup reads under the caller's own authority and shows no trace of another agent's private memories", async () => {
  const { result, text } = await context("private", THREE_QUESTIONS, 500, reader)
  expect(text).not.toMatch(/Rina|840/u)
  expect(result.explain?.candidates).toEqual([{ branch: "lexical", count: 12 }])
  const [whole, ...lookups] = lexical.reads.map(([, query, filter, limit, , selection, contentTermsOnly, , , authority]) =>
    ({ query, limit, contentTermsOnly, scope: { filter, selection, authority } }))
  expect(whole).toMatchObject({ limit: 12, contentTermsOnly: false, scope: { authority: { principalId: "principal-carol" } } })
  expect(lookups.map(({ query, limit, contentTermsOnly }) => [query, limit, contentTermsOnly])).toEqual([["Who owns rollback approval", 4, true], ["What is the paging threshold", 4, true]])
  for (const lookup of lookups) expect(lookup.scope).toEqual(whole?.scope)
})

test("a lookup that fails costs its own answer, not the request, and the response says partial", async () => {
  expect((await context("shared", THREE_QUESTIONS, 500)).result.partial).toBe(false)
  lexical.failLookups = true
  const { result, text } = await context("shared", THREE_QUESTIONS, 500).finally(() => { lexical.failLookups = false })
  expect(lexical.reads).toHaveLength(3)
  expect(text).toContain("Monday")
  expect(result.partial).toBe(true)
})

test("a lookup that hangs is ended in the database at half of the tier's time, and the response says partial", async () => {
  lexical.stallLookups = true
  const { result, text } = await context("shared", THREE_QUESTIONS, 500).finally(() => { lexical.stallLookups = false })
  expect(lexical.reads).toHaveLength(3)
  expect(text).toContain("Monday")
  expect(result.partial).toBe(true)
  const left = await fixture.admin.query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND state = 'active' AND query = 'SELECT pg_sleep(8)'")
  expect(left.rows).toEqual([])
})

test("the time limit of a lookup ends with it and does not stay on the connection", async () => {
  const limit = async (): Promise<unknown> => (await fixture.engine.db.query("SHOW statement_timeout")).rows
  const before = await limit()
  expect((await context("shared", THREE_QUESTIONS, 500)).result.partial).toBe(false)
  expect(lexical.reads).toHaveLength(3)
  expect(await limit()).toEqual(before)
})

test("a profile that keeps fewer candidates than the tier reads starts no lookup", async () => {
  lexical.reads.length = 0
  const response = await app.request("/v2/retrieval/context", {
    method: "POST", headers: keyHeaders(token),
    body: JSON.stringify({ task: THREE_QUESTIONS, space_ids: [id("shared")], budget_tokens: 500, profile: "narrow" }),
  })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(lexical.reads).toHaveLength(1)
})

test("a first read that takes half of the tier's time leaves none for lookups, and the response says partial", async () => {
  const now = Date.now
  lexical.afterWhole = () => { vi.spyOn(Date, "now").mockImplementation(() => now() + 3_000) }
  const { result, text } = await context("shared", THREE_QUESTIONS, 500).finally(() => {
    lexical.afterWhole = undefined
    vi.restoreAllMocks()
  })
  expect(lexical.reads).toHaveLength(1)
  expect(text).toContain("Monday")
  expect(result.partial).toBe(true)
})
