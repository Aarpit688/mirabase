import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import type { ComponentType } from "react"

import { click, control, dossierOf, fileOf, has, json, PAGE_PROPS, pause, SPACE, startKit, text, until, type EngineOptions, type Kit, type Props } from "./pages/files/test-kit.ts"

// A file opened beside the list: its four tabs, what each one reads, the refusal of a content read to a console
// session, the verbs a person may run, and documents drawn as extracted text where frames are not allowed.

let kit: Kit
let Files: ComponentType<Props>
let ContentTab: ComponentType<Props>
let preview: typeof import("./file-preview.ts")

before(async () => {
  kit = await startKit("file-inspector-dom")
  ;({ Files } = await kit.load<{ Files: ComponentType<Props> }>("/src/pages/Files.tsx"))
  ;({ ContentTab } = await kit.load<{ ContentTab: ComponentType<Props> }>("/src/pages/files/ContentTab.tsx"))
  preview = await kit.load<typeof import("./file-preview.ts")>("/src/file-preview.ts")
})
after(async () => { await kit.close() })
beforeEach(async () => {
  kit.reset()
  ;(await kit.load<typeof import("./pages/files/FileInspector.tsx")>("/src/pages/files/FileInspector.tsx")).forgetRefusal()
})

const A = fileOf("ent_a", "/specs/a.md", { summary: "Plans and prices." })
const PDF = fileOf("ent_p", "/specs/guide.pdf")
const DOCX = fileOf("ent_w", "/specs/policy.docx")
const BROKEN = fileOf("ent_x", "/specs/broken.pdf", { knowledge: { state: "failed", error: { code: "parse_failed", message: "x" } } })
const FILES = [A, PDF, DOCX, BROKEN]

const VERSIONS = { data: [
  { id: "ver_3", created_at: "2026-12-20T10:00:00.000Z", updated_from: "ver_2", written_by: { kind: "api_key", name: "Claude Code" } },
  { id: "ver_2", created_at: "2026-12-10T10:00:00.000Z", updated_from: "ver_1", written_by: null },
  { id: "ver_1", created_at: "2026-12-01T10:00:00.000Z", written_by: null },
] }

const BODY = "# Pricing\n\nPro plan costs 29 USD per seat per month.\n"
const content = (url: URL): Response => (url.searchParams.get("view") === "text"
  ? json({ text: "Extracted words of the document.", content_window: { returned_chars: 32, total_chars: 32, truncated: false } })
  : new Response(BODY, { status: 200, headers: { "content-type": "text/markdown" } }))

function engine(options: EngineOptions = {}) {
  return kit.engine({
    entries: FILES, dossiers: { ent_a: dossierOf(A), ent_x: dossierOf(BROKEN) },
    memories: { ent_a: [
      { id: "mem_1", entry_id: "ent_a", kind: "fact", status: "confirmed", text: "Pro plan costs 29 USD per seat per month.", pinned: false, created_at: "2026-12-20T10:00:00.000Z", updated_at: "2026-12-20T10:00:00.000Z" },
      { id: "mem_2", entry_id: "ent_a", kind: "decision", status: "candidate", text: "Price changes need two weeks of notice.", pinned: false, created_at: "2026-12-20T10:00:00.000Z", updated_at: "2026-12-20T10:00:00.000Z" },
    ] as never },
    ...options,
    routes: {
      "GET /v2/entries/ent_a/content": content, "GET /v2/entries/ent_p/content": content, "GET /v2/entries/ent_w/content": content,
      "GET /v2/entries/ent_a/versions": () => json(VERSIONS),
      ...options.routes,
    },
  })
}

const inspector = (): HTMLElement => {
  const found = document.querySelector(".x-inspector")
  assert.ok(found, `no inspector in: ${text().slice(0, 400)}`)
  return found as unknown as HTMLElement
}
const tabs = (): string[] => [...inspector().querySelectorAll('[role="tab"]')].map((tab) => text(tab as unknown as HTMLElement).replace(/\s*[\d,+–]+$/u, ""))
const selected = (): string => text(inspector().querySelector('[role="tab"][aria-selected="true"]') as unknown as HTMLElement).replace(/\s*[\d,+–]+$/u, "")
const footVerbs = (): string[] => [...inspector().querySelectorAll(".x-inspector-foot button")].map((button) => text(button as unknown as HTMLElement)).filter((label) => label !== "")

test("a file opens on Content with its text, its state and who changed it, and the verbs of a file that is ready", async () => {
  kit.reset("/files?open=file:ent_a")
  const { api } = engine()
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the text", () => /Pro plan costs 29 USD/u.test(text(inspector())))
  assert.deepEqual(tabs(), ["Content", "Learned", "Used by", "History"])
  assert.equal(selected(), "Content")
  await until("the writer", () => /v3 · changed .* by Claude Code/u.test(text(inspector())))
  assert.match(text(inspector()), /Ready/u)
  // A file that did not fail cannot be reprocessed: the engine would answer 409, so the verb is not drawn.
  await until("the foot", () => footVerbs().length > 0)
  // The foot holds what changes the record, the same in every language; the copies are in its menu.
  assert.deepEqual(footVerbs(), ["Download", "Move to trash"])
  assert.equal(footVerbs().includes("Reprocess"), false)
})

test("a content read refused to a console session shows Learned first, without an error", async () => {
  kit.reset("/files?open=file:ent_a")
  const { api } = engine({ routes: { "GET /v2/entries/ent_a/content": { status: 403, code: "api_key_required" } } })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("Learned", () => document.querySelector(".x-inspector") !== null && selected() === "Learned")
  assert.deepEqual(tabs(), ["Learned", "Used by", "History"])
  await until("the rows", () => /Price changes need two weeks of notice\./u.test(text(inspector())))
  assert.equal(inspector().querySelector('[role="alert"]'), null)
  assert.doesNotMatch(text(inspector()), /api_key_required|403|could not/iu)
  // What the tab says in its place; no link leads to a page that would not know the file.
  assert.match(text(inspector()), /The text of this file is not shown here\./u)
  assert.equal(inspector().querySelector('a[href^="/context"]'), null)
  // A memory waiting for review says so as text on its row.
  assert.match(text(inspector()), /To review/u)
})

test("Used by lists the readers the dossier counted, and asks for no trace", async () => {
  kit.reset("/files?open=file:ent_a&tab=usedBy")
  const { api, requests } = engine()
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the readers", () => /support-widget/u.test(text(inspector())))
  assert.equal(selected(), "Used by")
  assert.match(text(inspector()), /support-widget\s*22/u)
  assert.match(text(inspector()), /Claude Code/u)
  assert.equal(requests.filter((request) => /\/v2\/(traces|audit|requests|usage)/u.test(request)).length, 0, requests.join("\n"))
  assert.equal(requests.filter((request) => request.startsWith("GET /v2/entries/ent_a/dossier")).length, 1)
})

test("History lists the versions newest first and restores one", async () => {
  kit.reset("/files?open=file:ent_a&tab=history")
  const { api, bodies } = engine({ routes: { "POST /v2/entries/ent_a/revert": () => json({ ...A, updated_at: "2026-12-23T00:00:00.000Z" }) } })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the versions", () => inspector().querySelectorAll(".x-f-version").length === 3)
  const rows = [...inspector().querySelectorAll(".x-f-version")].map((row) => text(row as unknown as HTMLElement))
  assert.match(rows[0] ?? "", /^v3/u)
  assert.match(rows[2] ?? "", /^v1/u)
  assert.match(rows[0] ?? "", /Claude Code/u)
  // The current version has nothing to restore; an older one has.
  const older = inspector().querySelectorAll(".x-f-version")[1] as unknown as HTMLElement
  assert.equal(has("Restore this version", inspector().querySelectorAll(".x-f-version")[0] as unknown as HTMLElement), false)
  await click(control("Restore this version", older))
  await until("the request", () => bodies.some((sent) => sent.route === "POST /v2/entries/ent_a/revert"))
  assert.deepEqual(bodies.find((sent) => sent.route === "POST /v2/entries/ent_a/revert")?.body, { version_id: "ver_2" })
})

/**
 * The version list of `A` whose newest version is a proposal in `status`. The dossier names the same versions and does
 * not mark any (`dossierOf`), as the engine answers.
 */
const proposed = (status: string) => ({
  "GET /v2/entries/ent_a/versions": () => json({ data: VERSIONS.data.map((version, index) => (index === 0 ? { ...version, proposal: { id: "prop_1", status } } : version)) }),
})

test("a version written as a proposal says its state, is never the current one and is never restored", async () => {
  for (const [status, word] of [["open", "Proposed"], ["approved", "Approved"], ["rejected", "Rejected"], ["withdrawn", "Withdrawn"]] as const) {
    kit.reset("/files?open=file:ent_a&tab=history")
    // The newest version is the proposal: the one below it is the file as it stands.
    const { api } = engine({ routes: proposed(status) })
    await kit.mount("en", Files, { api, ...PAGE_PROPS })
    await until(`${status}: the versions`, () => inspector().querySelectorAll(".x-f-version").length === 3)
    const [proposal, standing, oldest] = [...inspector().querySelectorAll(".x-f-version")] as unknown as HTMLElement[]
    assert.equal(proposal?.querySelector("[data-proposal]")?.textContent, word, status)
    assert.equal(proposal?.querySelector("[data-proposal]")?.getAttribute("data-proposal"), status)
    assert.doesNotMatch(text(proposal), /current/iu, `${status}: a proposal is not the current version`)
    assert.equal(has("Restore this version", proposal as HTMLElement), false, `${status}: a proposal is not restored`)
    assert.match(text(standing), /current/iu, `${status}: the newest version that is no proposal is the current one`)
    assert.equal(has("Restore this version", standing as HTMLElement), false)
    assert.equal(has("Restore this version", oldest as HTMLElement), true)
    assert.equal(standing?.querySelector("[data-proposal]") ?? null, null)
    kit.unmount()
  }
})

test("the version picker of Content marks a proposal and calls the standing version the current one", async () => {
  kit.reset("/files?open=file:ent_a")
  const { api } = engine({ routes: proposed("open") })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the version picker", () => inspector().querySelector(".x-f-contentbar .x-menu button") !== null && /v\d/u.test(text(inspector().querySelector(".x-f-contentbar") as unknown as HTMLElement)))
  await click(inspector().querySelector(".x-f-contentbar .x-menu button") as unknown as Element)
  await until("the menu", () => document.querySelector('[role="menu"]') !== null)
  const items = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')].map((item) => text(item as unknown as HTMLElement))
  assert.equal(items.length, 3, items.join(" | "))
  assert.match(items[0] ?? "", /v3.*Proposed/u)
  assert.doesNotMatch(items[0] ?? "", /current/iu)
  assert.match(items[1] ?? "", /v2.*current/iu)
})

test("the meta line and Changes speak of the versions the file had, not of a proposal", async () => {
  // v2 in the middle is a rejected proposal, v3 is the file.
  const routes = { "GET /v2/entries/ent_a/versions": () => json({ data: VERSIONS.data.map((version, index) => (index === 1 ? { ...version, proposal: { id: "prop_1", status: "rejected" } } : version)) }) }
  kit.reset("/files?open=file:ent_a")
  const { api } = engine({ routes })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("Changes", () => /Changes v1/u.test(text(inspector())))
  assert.match(text(inspector()), /Changes v1 . v3/u)
  kit.unmount()

  // The newest is an open proposal: what changed the file last is v2.
  kit.reset("/files?open=file:ent_a")
  const second = engine({ routes: proposed("open") })
  await kit.mount("en", Files, { api: second.api, ...PAGE_PROPS })
  await until("the current version", () => /v2 · changed/u.test(text(inspector())))
  assert.doesNotMatch(text(inspector()), /v3 · changed/u)
})

test("where the version list cannot be read, no version is offered for Restore", async () => {
  // The file was last changed by v2; v3 came later, which the dossier names without saying that it is a proposal.
  const file = { ...A, file: { ...A.file, modified_at: "2026-12-10T10:00:00.000Z" } } as typeof A
  for (const [name, route] of [["refused", { status: 403, code: "forbidden" }], ["failed", { status: 500, code: "internal" }]] as const) {
    kit.reset("/files?open=file:ent_a&tab=history")
    const { api } = engine({ entries: [file], routes: { "GET /v2/entries/ent_a/versions": route } })
    await kit.mount("en", Files, { api, ...PAGE_PROPS })
    await until(`${name}: History`, () => (name === "refused" ? inspector().querySelectorAll(".x-f-version").length === 3 : /The versions could not be read\./u.test(text(inspector()))))
    assert.equal(has("Restore this version", inspector()), false, name)
    const rows = [...inspector().querySelectorAll(".x-f-version")].map((row) => text(row as unknown as HTMLElement))
    assert.deepEqual(rows.map((row) => /current/iu.test(row)), name === "refused" ? [false, true, false] : [], name)
    kit.unmount()
  }
})

test("an entry without a file path, where the console may not read those: no Content tab, and no content, version or diff request", async () => {
  const { edition } = await kit.load<{ edition: { pathlessReads?: boolean } }>("/src/edition/local.tsx")
  const NOTE = { ...fileOf("ent_n", "/x"), file: null, title: "Saved from chat" } as unknown as ReturnType<typeof fileOf>
  edition.pathlessReads = false
  try {
    kit.reset("/files?open=file:ent_n&view=flat")
    const { api, requests } = engine({ entries: [...FILES, NOTE], dossiers: { ent_a: dossierOf(A), ent_n: dossierOf(NOTE) } })
    await kit.mount("en", Files, { api, ...PAGE_PROPS })
    await until("the inspector", () => document.querySelector(".x-inspector [role=tablist]") !== null)
    await until("the dossier", () => requests.some((request) => request.includes("/v2/entries/ent_n/dossier")))
    const tabs = [...inspector().querySelectorAll("[role=tab]")].map((tab) => text(tab as unknown as HTMLElement))
    assert.ok(!tabs.some((tab) => tab.startsWith("Content")), tabs.join(" | "))
    assert.ok(tabs.some((tab) => tab.startsWith("Learned")), tabs.join(" | "))
    await click([...inspector().querySelectorAll("[role=tab]")].find((tab) => /^History/u.test(text(tab as unknown as HTMLElement))) as unknown as Element)
    await until("History", () => inspector().querySelector(".x-f-history") !== null)
    await pause(100)
    const asked = requests.filter((request) => /\/v2\/entries\/ent_n\/(content|versions|diff)/u.test(request))
    assert.deepEqual(asked, [])
    for (const link of ["View", "Compare"]) assert.equal(has(link, inspector()), false, link)
  } finally {
    delete edition.pathlessReads
  }
})

test("a person who may only read gets no write verb on the file, and the reason as text", async () => {
  kit.reset("/files?open=file:ent_a")
  const { api } = engine({ capabilities: ["knowledge:read"] })
  await kit.mount("en", Files, { api, ...PAGE_PROPS, session: { role: "member" }, space: { ...SPACE, access_role: "viewer" } })
  await until("the reason", () => /Read-only · ask the Space owner for access/u.test(text(inspector())))
  // A reader's foot holds what a reader may do, and nothing that leads away from the file.
  await until("the foot", () => footVerbs().length > 0)
  assert.deepEqual(footVerbs(), ["Download"])
  assert.equal(inspector().querySelector('a[href^="/context"]'), null)
  await click(control("More actions", inspector()))
  await until("the menu", () => document.querySelector('[role="menu"]') !== null)
  const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => text(item as unknown as HTMLElement))
  assert.ok(items.some((item) => item.startsWith("Copy path")), items.join(" | "))
  for (const verb of ["Move to trash", "Rename", "Move", "Edit", "Reprocess"]) assert.equal(items.some((item) => item.startsWith(verb)), false, `${verb} is offered: ${items.join(" | ")}`)
})

test("a failed file says why above its tabs and offers Reprocess first", async () => {
  kit.reset("/files?open=file:ent_x")
  const { api } = engine()
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the banner", () => inspector().querySelector(".x-f-failed") !== null)
  assert.match(text(inspector().querySelector(".x-f-failed") as unknown as HTMLElement), /^Failed/u)
  assert.equal(footVerbs()[0], "Reprocess")
  // No frame for a document that could not be read: the browser would draw its own error in it.
  assert.equal(inspector().querySelector("iframe"), null)
})

test("a file whose indexing failed says whether search still finds it, and reads the status only for such a file", async () => {
  const banner = () => text(inspector().querySelector(".x-f-failed") as unknown as HTMLElement)
  const unindexed = fileOf("ent_i", "/specs/notes.md", { knowledge: { state: "failed", error: { code: "embedding_unavailable", message: "x" } } })
  const status = (searchable: boolean, state = "failed") => () => json({ entry_id: "ent_i", version_id: "v", status: "failed", knowledge_state: "failed", write_status: { version_id: "v", state, searchable, degraded: false, attempt: 1 } })
  const open = async (routes: EngineOptions["routes"]) => {
    kit.reset("/files?open=file:ent_i")
    const { api, requests } = engine({ entries: [...FILES, unindexed], ...(routes === undefined ? {} : { routes }) })
    await kit.mount("en", Files, { api, ...PAGE_PROPS })
    await until("the banner", () => inspector().querySelector(".x-f-failed") !== null)
    await until("the status", () => requests.includes("GET /v2/entries/ent_i/processing"))
  }
  await open({ "GET /v2/entries/ent_i/processing": status(true) })
  await until("found by its words", () => /search finds it by its words only/u.test(banner()))
  assert.match(banner(), /The embedding service did not answer or refused the request\./u)
  assert.equal(footVerbs()[0], "Reprocess")
  // Not found at all, processed by another client since, or a status that could not be read: the sentence that claims less.
  for (const routes of [{ "GET /v2/entries/ent_i/processing": status(false) }, { "GET /v2/entries/ent_i/processing": status(true, "processed") }, undefined]) {
    await open(routes)
    await pause(50)
    assert.match(banner(), /stored but not fully searchable/u)
  }

  kit.reset("/files?open=file:ent_x")
  const { api, requests } = engine()
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the banner", () => inspector().querySelector(".x-f-failed") !== null)
  assert.equal(requests.includes("GET /v2/entries/ent_x/processing"), false)
})

test("Reprocess on a failed file the list does not hold reads the file again: the note goes", async () => {
  const lost = fileOf("ent_far", "/specs/far.md", { knowledge: { state: "failed", error: { code: "embedding_unavailable", message: "x" } } })
  let queued = false
  kit.reset("/files?open=file:ent_far")
  const { api, requests } = engine({ routes: {
    "GET /v2/entries/ent_far": () => json(queued ? { ...lost, knowledge: { state: "queued" } } : lost),
    "GET /v2/entries/ent_far/dossier": () => json(dossierOf(lost)),
    "POST /v2/entries/ent_far/reprocess": () => { queued = true; return json({ job_id: "job_1" }, 202) },
  } })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the note", () => inspector().querySelector(".x-f-failed") !== null)
  await click(control("Reprocess", inspector()))
  await until("the request", () => requests.includes("POST /v2/entries/ent_far/reprocess"))
  await until("the note to go", () => inspector().querySelector(".x-f-failed") === null)
  assert.equal(footVerbs().includes("Reprocess"), false)
})

const contentProps = (api: unknown, entry: unknown, embeds: boolean): Props => ({
  api, entry, versions: [], version: undefined, diff: false, onVersion: () => undefined, onDiff: () => undefined, at: undefined,
  mapped: false, embeds, download: undefined, keep: new URLSearchParams(), onRefused: () => undefined,
})

test("where documents may not be framed, a PDF and an Office file are their extracted text: no frame, no viewer", async () => {
  const loads: string[] = []
  const load = preview.officeViewLoader.load
  preview.officeViewLoader.load = () => { loads.push("viewer"); return load() }
  try {
    const pdf = engine()
    const host = await kit.mount("en", ContentTab, contentProps(pdf.api, PDF, false))
    await until("the text", () => /Extracted words of the document\./u.test(text(host)))
    assert.equal(host.querySelector("iframe, embed, object"), null)
    assert.equal(pdf.requests.filter((request) => request.includes("view=raw")).length, 0, "the bytes are not fetched")

    kit.reset()
    const word = engine()
    const second = await kit.mount("en", ContentTab, contentProps(word.api, DOCX, false))
    await until("the text", () => /Extracted words of the document\./u.test(text(second)))
    assert.equal(second.querySelector("iframe, embed, object"), null)
    assert.equal(word.requests.filter((request) => request.includes("view=raw")).length, 0)
    assert.deepEqual(loads, [], "the Office viewer is not loaded")

    // With frames allowed (the default) the same PDF is read as its bytes, not as text.
    kit.reset()
    const framed = engine()
    await kit.mount("en", ContentTab, contentProps(framed.api, PDF, true))
    await until("the bytes", () => framed.requests.some((request) => request.startsWith("GET /v2/entries/ent_p/content") && request.includes("view=raw")))
    assert.equal(framed.requests.filter((request) => request.includes("view=text")).length, 0)
  } finally {
    preview.officeViewLoader.load = load
  }
})

test("the inspector asks the edition whether documents may be framed: unset means yes", async () => {
  const { embedsFiles } = await kit.load<typeof import("./edition/types.ts")>("/src/edition/types.ts")
  assert.equal(embedsFiles({}), true)
  assert.equal(embedsFiles({ fileEmbeds: true }), true)
  assert.equal(embedsFiles({ fileEmbeds: false }), false)
})

test("stepping through the files reads one dossier per file opened, and no trace or request log", async () => {
  kit.reset("/files?view=flat&sort=name&open=file:ent_a")
  const many = Array.from({ length: 6 }, (_unused, index) => fileOf(`ent_s${String(index)}`, `/specs/s${String(index)}.md`))
  const { api, requests } = kit.engine({ entries: [A, ...many], dossiers: Object.fromEntries([A, ...many].map((entry) => [entry.id, dossierOf(entry)])) })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the first file", () => /open=file(:|%3A)ent_a/u.test(location.search) && document.querySelector(".x-inspector") !== null)
  for (let index = 0; index < 6; index += 1) {
    await click(control("Next", inspector()))
    await until(`file ${String(index)}`, () => new RegExp(`open=file(:|%3A)ent_s${String(index)}`, "u").test(location.search))
  }
  await until("the last dossier", () => requests.filter((request) => /\/dossier/u.test(request)).length === 7)
  const dossiers = requests.filter((request) => /\/dossier/u.test(request)).map((request) => /entries\/([^/]+)\//u.exec(request)?.[1])
  assert.deepEqual([...new Set(dossiers)].length, 7, "each file's dossier is read once")
  assert.equal(requests.filter((request) => /\/v2\/(traces|audit|requests|usage)/u.test(request)).length, 0)
})
