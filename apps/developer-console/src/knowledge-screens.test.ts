// The rules of the Knowledge page that need no DOM: what an address asks for, which groups the wall draws and in what
// order, what a card says, how the arrow keys move over groups of card grids, and what the verbs of a fact do.
import assert from "node:assert/strict"
import { test } from "node:test"

import type { FactItem, KnowledgeTopic, TableItem } from "./knowledge-api.ts"
import { KNOWLEDGE_STRINGS } from "./pages/knowledge/strings.ts"
import { FACT_VERBS, factRequestText, sourcesOf, TABLE_VERBS } from "./pages/knowledge/verbs.ts"
import {
  cardsOfEntity, cardsOfMemories, cardState, decisionOf, defaultGroup, figureParts, filterCards, groupSpecs, hasRest, kindsShown, moveCard, opensFile, restOf, queryPatch,
  quoteShown, readKey, readQuery, sourcesShown, tableName, topicsOf, topicTitle,
} from "./pages/knowledge/wall-model.ts"
import type { Memory } from "./space-data.ts"
import { stringsProblems } from "./x/strings-check.ts"
import { VERBS, verbSetOf, type VerbInfo } from "./x/registry.ts"
import type { Capabilities, Held, VerbContext } from "./x/types.ts"

const query = (search: string, hasTopics = true) => readQuery(new URLSearchParams(search), hasTopics)
const topic = (id: string, facts: number | undefined = 3): KnowledgeTopic => ({ id, label: id, label_source: "owner", sources: 1, files: 1, ...(facts === undefined ? {} : { facts }) })
const fact = (id: string, more: Partial<FactItem> = {}): FactItem => ({ id: `fact:${id}`, type: "fact", memory_id: id, text: `Fact ${id}`, kind: "fact", status: "confirmed", sources: { files: 1, independent: 1 }, dates: {}, ...more })
const table = (more: Partial<TableItem> = {}): TableItem => ({ id: "table:ent_1:0", type: "table", entry_id: "ent_1", version_id: "ver_1", rows: 3, columns: 2, column_names: ["Plan", "Price"], header_detected: true, ...more })

test("the strings exist in every language with the same variables", () => {
  assert.deepEqual(stringsProblems(KNOWLEDGE_STRINGS), [])
})

test("the default group is Topic where the deployment has topics, else None; defaults are not written to the address", () => {
  assert.equal(defaultGroup(true), "topic")
  assert.equal(defaultGroup(false), "none")
  assert.equal(query("").group, "topic")
  assert.equal(query("", false).group, "none")
  assert.equal(query("").view, "cards")
  // A group or a view the deployment cannot draw falls back.
  assert.equal(query("group=topic", false).group, "none")
  assert.equal(query("view=map", false).view, "cards")
  assert.equal(query("group=nonsense").group, "topic")
  assert.deepEqual(queryPatch({ group: "topic", view: "cards", q: "", figures: false }, true), { group: undefined, view: undefined, q: undefined, figures: undefined })
  assert.deepEqual(queryPatch({ group: "none" }, true), { group: "none" })
  assert.deepEqual(queryPatch({ group: "none" }, false), { group: undefined })
  assert.deepEqual(queryPatch({ view: "table", figures: true, kind: "decision" }, true), { view: "table", figures: "true", kind: "decision" })
})

test("a topic is read only where facts are grouped by topic; an entity is its own list", () => {
  assert.equal(query("topic=kt_1").topic, "kt_1")
  assert.equal(query("topic=kt_1&group=none").topic, undefined)
  assert.equal(query("topic=kt_1&group=none&view=map").topic, "kt_1")
  assert.equal(query("topic=kt_1&entity=ke_1").topic, undefined)
  assert.equal(query("topic=kt_1", false).topic, undefined)
  // The map lists the facts of a topic, not of an entity.
  assert.equal(query("view=map&entity=ke_1").entity, undefined)
  assert.equal(query("q=%20price%20").q, "price")
})

test("the groups of the wall: every topic then the tables; one list then the tables; a file per group; an entity alone", () => {
  const topics = [topic("kt_a"), topic("kt_b")]
  const ids = (search: string, hasTables = true, hasTopics = true) =>
    groupSpecs(query(search, hasTopics), topics, [{ id: "ent_1", path: "/a.md" }, { id: "ent_2", path: "/b.md" }], hasTables).map((spec) => spec.id)
  assert.deepEqual(ids(""), ["topic:kt_a", "topic:kt_b", "tables"])
  assert.deepEqual(ids("", false), ["topic:kt_a", "topic:kt_b"])
  assert.deepEqual(ids("topic=kt_b"), ["topic:kt_b"])
  assert.deepEqual(ids("group=none"), ["facts", "tables"])
  assert.deepEqual(ids("", true, false), ["facts", "tables"])
  assert.deepEqual(ids("group=source"), ["source:ent_1", "source:ent_2"])
  assert.deepEqual(ids("entity=ke_1"), ["entity:ke_1"])
  // A filter only the fact list knows leaves the tables out: they have no kind and carry no figure filter.
  assert.deepEqual(ids("group=none&kind=decision"), ["facts"])
  assert.deepEqual(ids("figures=true"), ["topic:kt_a", "topic:kt_b"])
  // A text filter keeps them: tables are found by name.
  assert.deepEqual(ids("q=plan"), ["topic:kt_a", "topic:kt_b", "tables"])
  // The Table view lists the same groups as rows.
  assert.deepEqual(ids("view=table"), ["topic:kt_a", "topic:kt_b", "tables"])
  assert.deepEqual(ids("view=table&topic=kt_a"), ["topic:kt_a"])
  // The map lists nothing until a region is chosen.
  assert.deepEqual(ids("view=map"), [])
  assert.deepEqual(ids("view=map&topic=kt_b"), ["topic:kt_b"])
})

test("a change of filter starts the reads over; a change of view or topic does not", () => {
  assert.notEqual(readKey(query("q=a")), readKey(query("q=b")))
  assert.notEqual(readKey(query("")), readKey(query("figures=true")))
  assert.notEqual(readKey(query("")), readKey(query("kind=decision")))
  assert.equal(readKey(query("")), readKey(query("topic=kt_a")))
  assert.equal(readKey(query("")), readKey(query("view=table")))
})

test("topics: only those with facts are listed, and a stand-in name reads as untitled", () => {
  const map = { topics: { count: 3, items: [topic("kt_a", 4), topic("kt_b", 0), topic("kt_c", undefined)] } }
  assert.deepEqual(topicsOf(map).map((item) => item.id), ["kt_a", "kt_c"])
  assert.deepEqual(topicsOf(undefined), [])
  const untitled = (keyword: string) => `untitled(${keyword})`
  assert.equal(topicTitle({ label: "Pricing", label_source: "model" }, untitled), "Pricing")
  assert.equal(topicTitle({ label: "Topic · billing", label_source: "neutral" }, untitled), "untitled(billing)")
  assert.equal(topicTitle({ label: "Topic", label_source: "neutral" }, untitled), "untitled()")
})

test("a card shows the quote only when it says more than the sentence", () => {
  assert.equal(quoteShown("The Pro plan costs 29 USD.", undefined), undefined)
  assert.equal(quoteShown("The Pro plan costs 29 USD.", "the pro plan costs 29 USD"), undefined)
  assert.equal(quoteShown("The Pro plan costs 29 USD per seat.", "Pro plan costs 29 USD"), undefined)
  assert.equal(quoteShown("Version 3.0 launches on 2027-02-10.", " General availability moves to 10 February 2027. "), "General availability moves to 10 February 2027.")
  assert.equal(quoteShown("Anything", "  "), undefined)
})

test("the figures of a sentence are marked: numbers, dates, percents, amounts with their currency", () => {
  const figures = (text: string) => figureParts(text).filter((part) => part.figure).map((part) => part.text)
  assert.deepEqual(figures("The Pro plan costs 29 USD per seat per month."), ["29 USD"])
  assert.deepEqual(figures("Annual billing gives a 15% discount on Pro."), ["15%"])
  assert.deepEqual(figures("Version 3.0 launches on 2027-02-10."), ["3.0", "2027-02-10"])
  assert.deepEqual(figures("It costs $1,200.50 a year."), ["$1,200.50"])
  assert.deepEqual(figures("Dana owns the release checklist."), [])
  // The parts put together are the sentence.
  const text = "After 30 days a refund becomes credit, 5 % of it."
  assert.equal(figureParts(text).map((part) => part.text).join(""), text)
})

test("a card names at most two source files, then how many more; nothing when the read gave no files", () => {
  assert.equal(sourcesShown(fact("m1")), undefined)
  assert.deepEqual(sourcesShown(fact("m1", { files: [{ entry_id: "e1", path: "/a.md" }], sources: { files: 1, independent: 1 } })), { files: [{ entry_id: "e1", path: "/a.md" }], more: 0 })
  const many = fact("m1", { files: [{ entry_id: "e1", path: "/a.md" }, { entry_id: "e2", path: "/b.md" }, { entry_id: "e3", path: "/c.md" }], sources: { files: 7, independent: 7 } })
  assert.deepEqual(sourcesShown(many), { files: [{ entry_id: "e1", path: "/a.md" }, { entry_id: "e2", path: "/b.md" }], more: 5 })
  // A file this person cannot name is not drawn as an empty path.
  assert.equal(sourcesShown(fact("m1", { files: [{ entry_id: "e1" }] })), undefined)
})

test("a card says its state only when it is to review or replaced", () => {
  assert.equal(cardState(fact("m1")), undefined)
  assert.equal(cardState(fact("m1", { status: "candidate" })), "review")
  assert.equal(cardState({ ...fact("m1", { status: "candidate" }), replaced: true }), "replaced")
})

test("a decision stands until the fact is read again; one that failed was not made", () => {
  const open = fact("m1", { status: "candidate" })
  assert.equal(decisionOf(open, undefined), undefined)
  assert.equal(decisionOf(open, { verb: "reject", state: "held" }), "reject")
  assert.equal(decisionOf(open, { verb: "confirm", state: "sent" }), "confirm")
  assert.equal(decisionOf(open, { verb: "reject", state: "failed" }), undefined)
  // Read again as confirmed it is in effect: nothing is left to say, and its verbs are back.
  assert.equal(decisionOf(fact("m1"), { verb: "confirm", state: "sent" }), undefined)
  assert.equal(decisionOf(open, { verb: "forget", state: "sent" }), undefined)
})

test("the file behind a fact or a table is opened only where its contents can be read", () => {
  const caps = (fileReads: boolean, pathlessReads: boolean) => ({ fileReads, pathlessReads })
  assert.equal(opensFile(caps(true, false), "/a.csv"), true)
  // An item without a path has no contents to open on a deployment that reads files by path only.
  assert.equal(opensFile(caps(true, false), undefined), false)
  assert.equal(opensFile(caps(true, true), undefined), true)
  assert.equal(opensFile(caps(false, true), "/a.csv"), false)
})

test("the Kind picker lists the known kinds, then those the facts in hand carry, then the one chosen", () => {
  assert.deepEqual(kindsShown(["decision", "fact"], [fact("a", { kind: "task" }), fact("b", { kind: "fact" })], "risk"), ["decision", "fact", "task", "risk"])
  assert.deepEqual(kindsShown(["decision"], [], undefined), ["decision"])
})

test("the memories of a file become fact cards: only candidates and confirmed ones, replaced ones marked", () => {
  const memory = (id: string, more: Partial<Memory>): Memory => ({ id, space_id: "s1", text: `Memory ${id}`, kind: "decision", status: "confirmed", created_at: "2026-12-01T00:00:00Z", ...more } as Memory)
  const cards = cardsOfMemories([
    memory("m1", {}), memory("m2", { status: "candidate" }), memory("m3", { status: "rejected" }), memory("m4", { status: "superseded" }),
    memory("m5", { valid_to: "2026-12-02T00:00:00Z" }),
  ], "ent_1", "/a.md")
  assert.deepEqual(cards.map((card) => card.id), ["fact:m1", "fact:m2", "fact:m5"])
  assert.deepEqual(cards.map(cardState), [undefined, "review", "replaced"])
  assert.deepEqual(cards[0]?.files, [{ entry_id: "ent_1", path: "/a.md" }])
  assert.equal(cards[0]?.kind, "decision")
  const named = cardsOfEntity([{ memory_id: "m9", space_id: "s1", text: "Dana owns it.", kind: "fact", status: "candidate", quote: "Dana", source: { entry_id: "ent_2", path: "/b.md" } }])
  assert.deepEqual(named.map((card) => [card.id, card.status, card.quote, card.files?.[0]?.path]), [["fact:m9", "candidate", "Dana", "/b.md"]])
})

test("loaded cards are filtered by text, figures and kind where the read cannot filter", () => {
  const cards = [fact("a", { text: "Costs 29 USD", kind: "fact" }), fact("b", { text: "Dana owns pricing", kind: "decision" }), fact("c", { text: "PRICING moves in 2027", kind: "decision" })]
  const ids = (q: string, figures: boolean, kind: string | undefined) => filterCards(cards, { q, figures, kind }).map((card) => card.memory_id)
  assert.deepEqual(ids("", false, undefined), ["a", "b", "c"])
  assert.deepEqual(ids("pricing", false, undefined), ["b", "c"])
  assert.deepEqual(ids("", true, undefined), ["a", "c"])
  assert.deepEqual(ids("pricing", true, "decision"), ["c"])
})

test("a table is named by its sheet, else by its file", () => {
  assert.equal(tableName(table({ sheet: "Plans", path: "/product/pricing.xlsx" })), "Plans")
  assert.equal(tableName(table({ path: "/support/macros.csv" })), "macros")
  assert.equal(tableName(table({})), "ent_1")
})

test("arrow keys move by card and by column, across groups, and stop at the wall's edge", () => {
  // Two groups of three columns: 5 cards (rows 0 1 2 / 3 4), then 4 cards (5 6 7 / 8).
  const sizes = [5, 4]
  const move = (at: number, key: "left" | "right" | "up" | "down") => moveCard(sizes, 3, at, key)
  assert.equal(move(0, "right"), 1)
  assert.equal(move(4, "right"), 5)
  assert.equal(move(8, "right"), 8)
  assert.equal(move(0, "left"), 0)
  assert.equal(move(5, "left"), 4)
  assert.equal(move(0, "down"), 3)
  assert.equal(move(1, "down"), 4)
  // No card below in the short last row: the row's last card.
  assert.equal(move(2, "down"), 4)
  // From the last row into the next group, keeping the column.
  assert.equal(move(3, "down"), 5)
  assert.equal(move(4, "down"), 6)
  assert.equal(move(6, "down"), 8)
  assert.equal(move(8, "down"), 8)
  assert.equal(move(3, "up"), 0)
  assert.equal(move(0, "up"), 0)
  // Up from the second group lands on the first group's last row, same column or its last card.
  assert.equal(move(5, "up"), 3)
  assert.equal(move(7, "up"), 4)
  assert.equal(move(8, "up"), 5)
  // An empty group between two is stepped over; one column is a plain list.
  assert.equal(moveCard([2, 0, 2], 2, 1, "down"), 3)
  assert.equal(moveCard([3], 1, 1, "down"), 2)
  assert.equal(moveCard([3], 1, 1, "up"), 0)
  assert.equal(moveCard([], 3, 0, "down"), 0)
})

// ---- verbs ----

const caps = (more: Partial<Capabilities> = {}): Capabilities => ({
  role: "admin", granted: new Set(["knowledge:read", "knowledge:write", "memory:confirm"]), known: true, spaceRole: "owner", writeRoot: undefined,
  fileWrites: true, fileAdds: true, fileReads: true, fileDownload: true, fileRestore: true, pathlessReads: true, ...more,
} as Capabilities)

function context(calls: string[]): VerbContext {
  const api = {
    baseUrl: "https://api.test",
    reviewMemory: async (id: string, decision: string, how: { readonly keepalive?: boolean }) => { calls.push(`review ${id} ${decision}${how.keepalive === true ? " keepalive" : ""}`) },
    reprocess: async (id: string) => { calls.push(`reprocess ${id}`) },
    forgetMemory: async (id: string) => { calls.push(`forget ${id}`); return { restorable: true } },
    restoreMemory: async (id: string) => { calls.push(`restore ${id}`) },
  }
  return {
    api: api as unknown as VerbContext["api"], spaceId: "s1", caps: caps(), language: "en", t: ((key: string) => key) as VerbContext["t"],
    notify: (notice) => { calls.push(`notice ${notice.tone ?? "ok"} ${notice.text}`) }, hold: () => undefined,
    go: (href) => { calls.push(`go ${href}`) }, done: (change) => { calls.push(`done ${JSON.stringify(change)}`) },
  }
}

const allowed = (item: FactItem, who: Capabilities = caps()) => FACT_VERBS.filter((verb) => verb.allowed(who, item) === true).map((verb) => verb.id)

test("the verbs of a fact and of a table are the registry's, in its order, with its keys", () => {
  // Forget is the memory's own verb: it is last, wherever the registry lists it.
  const keyed = (verbs: readonly VerbInfo[]) => verbs.filter((verb) => verb.id !== "forget").map((verb) => [verb.id, verb.label, verb.key])
  assert.deepEqual(keyed(FACT_VERBS), keyed(VERBS.fact))
  assert.deepEqual(TABLE_VERBS.map((verb) => [verb.id, verb.label, verb.key]), (VERBS.table as readonly VerbInfo[]).map((verb) => [verb.id, verb.label, verb.key]))
  const forget = FACT_VERBS.at(-1)
  assert.deepEqual([forget?.id, forget?.label, forget?.key, forget?.danger], ["forget", "verb.forget", "Delete", true])
})

test("a fact to review is decided; one in effect is corrected or forgotten, opened in Memory, reprocessed or copied", () => {
  const sourced = { files: [{ entry_id: "e1", path: "/a.md" }] }
  assert.deepEqual(allowed(fact("m1", { status: "candidate", ...sourced })), ["confirm", "reject", "correct"])
  assert.deepEqual(allowed(fact("m1", sourced)), ["correct", "openMemory", "reprocessSource", "copyRequest", "forget"])
  // Without a known source there is nothing to reprocess.
  assert.deepEqual(allowed(fact("m1")), ["correct", "openMemory", "copyRequest", "forget"])
  // One a newer value took over is history.
  const replaced: FactItem & { readonly replaced: true } = { ...fact("m1", { status: "candidate", ...sourced }), replaced: true }
  assert.deepEqual(allowed(replaced), ["openMemory", "reprocessSource", "copyRequest"])
})

test("a viewer of the Space and a session without the right decide, forget and reprocess nothing", () => {
  const sourced = { files: [{ entry_id: "e1", path: "/a.md" }] }
  for (const who of [caps({ spaceRole: "viewer" }), caps({ granted: new Set(["knowledge:read"]) })]) {
    assert.deepEqual(allowed(fact("m1", { status: "candidate", ...sourced }), who), [])
    assert.deepEqual(allowed(fact("m1", sourced), who), ["openMemory", "copyRequest"])
  }
  for (const spaceRole of ["owner", "editor"]) assert.deepEqual(allowed(fact("m1", { status: "candidate" }), caps({ spaceRole })), ["confirm", "reject", "correct"])
})

test("the buttons of a fact's foot: its three decisions to review, else Correct and Forget; a table's is Build request", () => {
  const foot = (item: FactItem) => verbSetOf("fact", FACT_VERBS, [item], context([])).foot.map((verb) => verb.id)
  assert.deepEqual(foot(fact("m1", { status: "candidate" })), ["confirm", "reject", "correct"])
  assert.deepEqual(foot(fact("m1")), ["correct", "forget"])
  assert.deepEqual(verbSetOf("table", TABLE_VERBS, [table()], context([])).foot.map((verb) => verb.id), ["buildRequest"])
})

test("each decision sends itself and no other: Confirm confirms, Reject rejects, Correct sends no review", async () => {
  const sent: Readonly<Record<string, readonly string[]>> = {
    confirm: ["review mem_7 confirm"], reject: ["review mem_7 reject"], correct: [],
  }
  for (const [id, wanted] of Object.entries(sent)) {
    const calls: string[] = []
    const held: Held[] = []
    // The way every page takes: the verb of the set by its id, held, then sent.
    const set = verbSetOf("fact", FACT_VERBS, [fact("mem_7", { status: "candidate" })], { ...context(calls), hold: (one) => { held.push(one) } })
    const verb = set.menu.find((item) => item.id === id) ?? assert.fail(id)
    await set.run(verb)
    assert.deepEqual(held.map((one) => [one.verb, one.ids]), id === "correct" ? [] : [[id, ["fact:mem_7"]]])
    assert.deepEqual(calls.filter((call) => call.startsWith("review")), [], "nothing is sent while it is held")
    for (const one of held) await one.send()
    assert.deepEqual(calls.filter((call) => call.startsWith("review")), wanted)
    assert.equal(calls.some((call) => call.startsWith("go ")), id === "correct")
  }
})

test("a page that goes away sends every decision of a batch at once, not one after the other", async () => {
  const calls: string[] = []
  const base = context(calls)
  // Answers never come: the tab is closing.
  const api = { ...base.api, reviewMemory: (id: string, decision: string) => { calls.push(`review ${id} ${decision}`); return new Promise(() => undefined) } }
  const verb = FACT_VERBS.find((item) => item.id === "reject") ?? assert.fail()
  void verb.run([fact("m1", { status: "candidate" }), fact("m2", { status: "candidate" }), fact("m3", { status: "candidate" })], { ...base, api: api as unknown as VerbContext["api"], keepalive: true })
  await new Promise((resolve) => { setTimeout(resolve, 0) })
  assert.deepEqual(calls, ["review m1 reject", "review m2 reject", "review m3 reject"])
})

test("Forget asks first, forgets the fact's memory and names the fact to the page; its undo restores it", async () => {
  const calls: string[] = []
  let undo: (() => void) | undefined
  const ctx: VerbContext = { ...context(calls), notify: (notice) => { undo = notice.undo; calls.push(`notice ${notice.text}`) } }
  const forget = FACT_VERBS.find((item) => item.id === "forget") ?? assert.fail()
  assert.equal(forget.confirm?.([fact("mem_7")], ctx)?.confirm, "verb.forget")
  await forget.run([fact("mem_7")], ctx)
  assert.equal(calls[0], "forget mem_7")
  assert.equal(calls.at(-1), 'done {"removed":["fact:mem_7"]}')
  calls.length = 0
  undo?.()
  await new Promise((resolve) => { setTimeout(resolve, 0) })
  assert.deepEqual(calls, ["restore mem_7", 'done {"reload":true}'])
})

test("Confirm and Reject are held and act on the fact's memory; Correct opens the memory's form", async () => {
  const verb = (id: string) => FACT_VERBS.find((item) => item.id === id) ?? assert.fail(id)
  assert.equal(verb("confirm").hold, true)
  assert.equal(verb("reject").hold, true)
  const calls: string[] = []
  const item = fact("mem_7", { status: "candidate" })
  await verb("confirm").run([item], context(calls))
  await verb("reject").run([item], { ...context(calls), keepalive: true })
  assert.deepEqual(calls, ["review mem_7 confirm", 'done {"changed":["fact:mem_7"]}', "review mem_7 reject keepalive", 'done {"changed":["fact:mem_7"]}'])
  calls.length = 0
  await verb("correct").run([item], context(calls))
  assert.equal(calls.length, 1)
  const href = calls[0] ?? ""
  assert.ok(href.startsWith("go /memory?"), href)
  assert.ok(href.includes("mem_7") && href.includes("s1"), href)
})

test("Reprocess source asks for each source file once and says which, or how many", async () => {
  const calls: string[] = []
  const item = { ...fact("m1", { files: [{ entry_id: "e1", path: "/a.md" }] }), evidence: [{ evidence_id: "ev1", entry_id: "e1", version_id: "v1", path: "/a.md", stale: false }, { evidence_id: "ev2", entry_id: "e2", version_id: "v2", stale: false }] }
  assert.deepEqual(sourcesOf(item).map((file) => file.entry_id), ["e1", "e2"])
  await (FACT_VERBS.find((verb) => verb.id === "reprocessSource") ?? assert.fail()).run([item], context(calls))
  assert.deepEqual(calls, ["reprocess e1", "reprocess e2", "notice ok Reprocessing 2 files", 'done {"changed":["fact:m1"]}'])
})

test("Reprocess source of one file names it", async () => {
  const calls: string[] = []
  await (FACT_VERBS.find((verb) => verb.id === "reprocessSource") ?? assert.fail()).run([fact("m1", { files: [{ entry_id: "e1", path: "/a.md" }] })], context(calls))
  assert.equal(calls[1], "notice ok Reprocessing a.md")
})

test("the copied request reads the fact with its evidence and carries no key", () => {
  const text = factRequestText("https://api.test", "fact:mem_1")
  assert.ok(text.includes('curl "https://api.test/v2/knowledge/items/fact%3Amem_1?view=evidence"'), text)
  assert.ok(text.includes("$MIRABASE_API_KEY"))
  assert.ok(text.includes("mira.knowledge.get"))
})

test("Build request opens the table's form on its own address", async () => {
  const calls: string[] = []
  await (TABLE_VERBS.find((verb) => verb.id === "buildRequest") ?? assert.fail()).run([table()], context(calls))
  assert.equal(calls.length, 1)
  const url = new URL((calls[0] ?? "").slice(3), "http://console.test")
  assert.equal(url.pathname, "/knowledge")
  assert.equal(url.searchParams.get("open"), "table:ent_1:0")
  assert.equal(url.searchParams.get("do"), "buildRequest")
})

test("a kind the interface has no word for keeps the service's name, made readable", async () => {
  const { kindFallback } = await import("./pages/knowledge/wall-model.ts")
  assert.equal(kindFallback("open_question"), "Open question")
  assert.equal(kindFallback("outcome"), "Outcome")
  assert.equal(kindFallback(""), "")
})

test("facts in no topic are a last group of facts, drawn only where the map counts more facts than its topics hold", () => {
  const topics = [{ ...topic("kt_a"), facts: 3 }, { ...topic("kt_b"), facts: 2 }]
  assert.equal(hasRest(5, topics), false)
  assert.equal(hasRest(7, topics), true)
  // Unknown is no: the count is not read yet, or a topic has no fact count.
  assert.equal(hasRest(undefined, topics), false)
  assert.equal(hasRest(7, [topic("kt_a")].map(({ facts: _facts, ...rest }) => rest)), false)
  const ids = (search: string) => groupSpecs(query(search, true), topics, [], true, true).map((spec) => spec.id)
  assert.deepEqual(ids(""), ["topic:kt_a", "topic:kt_b", "facts", "tables"])
  assert.deepEqual(ids("topic=kt_a"), ["topic:kt_a"])
  assert.deepEqual(ids("view=map&topic=kt_a"), ["topic:kt_a"])
  assert.deepEqual(ids("group=none"), ["facts", "tables"])
  assert.deepEqual(restOf([fact("m1"), fact("m2"), fact("m3")], [fact("m2")]).map((card) => card.id), ["fact:m1", "fact:m3"])
})
