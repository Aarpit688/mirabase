// One table of verbs for every place (x/registry.ts): the inspector's foot, a row's menu, the selection bar and the
// palette read the same list in the same order, filtered by what the session may do and by how many rows are chosen.
import assert from "node:assert/strict"
import { test } from "node:test"

import { ApiError } from "./api.ts"
import { LANGUAGES, MESSAGES, translator, type MessageKey } from "./i18n.ts"
import { OPEN_KINDS } from "./x/open.ts"
import { FOOT_MAX, forEachItem, inReach, mayDecide, mayWrite, reasonOf, reasonText, VERBS, verbLists, verbSetOf, type Verb } from "./x/registry.ts"
import type { Capabilities, VerbContext } from "./x/types.ts"
type Notice = { readonly tone?: string; readonly text: string }

type Item = { readonly id: string; readonly state: "ready" | "parsing" | "trashed" }
const run = async () => undefined
const caps = (write: boolean): Capabilities => ({ fileWrites: write } as unknown as Capabilities)
const writes = (c: Capabilities): boolean => (c as unknown as { fileWrites: boolean }).fileWrites

const FILE: readonly Verb<Item>[] = [
  { id: "reprocess", label: "verb.reprocess", foot: true, allowed: (c, item) => (!writes(c) || item.state === "trashed" ? false : item.state === "parsing" ? { reason: "x.inLoadedFiles" } : true), run },
  { id: "download", label: "verb.download", allowed: (_c, item) => item.state !== "trashed", run },
  { id: "restore", label: "verb.restore", foot: true, allowed: (c, item) => writes(c) && item.state === "trashed", run },
  { id: "rename", label: "verb.rename", many: false, foot: true, allowed: (c, item) => writes(c) && item.state !== "trashed", run },
  { id: "trash", label: "verb.trash", key: "Delete", danger: true, foot: true, allowed: (c, item) => writes(c) && item.state !== "trashed", run },
]
const ids = (verbs: readonly Verb<Item>[]): string[] => verbs.map((verb) => verb.id)
const ready: Item = { id: "1", state: "ready" }
const parsing: Item = { id: "2", state: "parsing" }
const trashed: Item = { id: "3", state: "trashed" }

test("the row menu and the palette of one record hold every verb in the table's order; the foot those marked for it", () => {
  const lists = verbLists(FILE, caps(true), [ready])
  assert.deepEqual(ids(lists.menu), ["reprocess", "download", "rename", "trash"])
  assert.deepEqual(ids(lists.palette), ids(lists.menu))
  assert.deepEqual(ids(lists.foot), ["reprocess", "rename", "trash"], "Download is not marked: it is in the menu only")
  // The foot never grows past three, whatever a page marks.
  const many: readonly Verb<Item>[] = ["a", "b", "c", "d", "e"].map((id) => ({ id, label: "verb.rename", foot: true, allowed: () => true, run }))
  assert.equal(FOOT_MAX, 3)
  assert.deepEqual(ids(verbLists(many, caps(true), [ready]).foot), ["a", "b", "c"])
  assert.deepEqual(ids(lists.bulk), ["reprocess", "download", "trash"], "the bar of one ticked row: the same, less what takes one record only")
})

test("several ticked rows: the bar holds what every row allows; the single-record lists are empty", () => {
  const lists = verbLists(FILE, caps(true), [ready, parsing])
  assert.deepEqual(ids(lists.bulk), ["reprocess", "download", "trash"])
  assert.deepEqual([lists.foot, lists.menu, lists.palette], [[], [], []])
  assert.deepEqual(ids(verbLists(FILE, caps(true), [ready, trashed]).bulk), [], "nothing is allowed on both a file and a trashed one")
  assert.deepEqual(ids(verbLists(FILE, caps(true), [trashed]).foot), ["restore"])
})

test("a verb the session may not use is absent everywhere, not disabled", () => {
  const lists = verbLists(FILE, caps(false), [ready])
  assert.deepEqual(ids(lists.foot), [])
  assert.deepEqual(ids(lists.menu), ["download"])
  assert.deepEqual(ids(lists.bulk), ["download"])
  assert.deepEqual(ids(lists.palette), ["download"])
})

test("nothing chosen offers nothing", () => {
  const lists = verbLists(FILE, caps(true), [])
  assert.deepEqual([lists.foot, lists.menu, lists.bulk, lists.palette], [[], [], [], []])
})

test("a verb that cannot run now stays in every list with its reason as text", () => {
  const lists = verbLists(FILE, caps(true), [parsing])
  assert.ok(ids(lists.foot).includes("reprocess") && ids(lists.menu).includes("reprocess") && ids(lists.bulk).includes("reprocess"))
  const reprocess = FILE[0] as Verb<Item>
  const reason = reasonOf(reprocess, caps(true), [ready, parsing])
  assert.ok(reason !== undefined, "one row that cannot is enough")
  assert.equal(reasonText(reason, translator("en"), "en"), "in loaded files")
  assert.equal(reasonText(() => "Disponible cuando termine", translator("es"), "es"), "Disponible cuando termine")
  assert.equal(reasonOf(reprocess, caps(true), [ready]), undefined)
})

test("the table: every kind has a list, ids are unique within a kind, labels exist in every language, keys do not collide", () => {
  assert.deepEqual(Object.keys(VERBS).sort(), [...OPEN_KINDS].sort())
  for (const kind of OPEN_KINDS) {
    const verbs: readonly { readonly id: string; readonly label: string; readonly key?: string }[] = VERBS[kind]
    assert.equal(new Set(verbs.map((verb) => verb.id)).size, verbs.length, `${kind}: ids`)
    const keys = verbs.flatMap((verb) => (verb.key === undefined ? [] : [verb.key]))
    assert.equal(new Set(keys).size, keys.length, `${kind}: one verb per key`)
    for (const verb of verbs) {
      for (const language of LANGUAGES) {
        const text = MESSAGES[language][verb.label as MessageKey]
        assert.ok(typeof text === "string" && text.length > 0, `${kind}.${verb.id} in ${language}`)
      }
      // A label is a verb and its object, never a sentence.
      assert.ok(translator("en")(verb.label as MessageKey).length <= 20, `${kind}.${verb.id}: ${translator("en")(verb.label as MessageKey)}`)
    }
  }
  // The same deed has the same key wherever it exists.
  assert.equal(VERBS.memory.find((verb) => verb.id === "confirm")?.key, VERBS.fact.find((verb) => verb.id === "confirm")?.key)
  assert.equal(VERBS.memory.find((verb) => verb.id === "reject")?.key, VERBS.fact.find((verb) => verb.id === "reject")?.key)
  assert.equal(VERBS.file.find((verb) => verb.id === "trash")?.key, VERBS.memory.find((verb) => verb.id === "forget")?.key, "Delete removes, whatever the kind")
})

test("what cannot be taken back is marked, and is the last of its list", () => {
  for (const kind of OPEN_KINDS) {
    const verbs: readonly { readonly id: string; readonly danger?: boolean }[] = VERBS[kind]
    const first = verbs.findIndex((verb) => verb.danger === true)
    if (first < 0) continue
    assert.equal(verbs.slice(first).every((verb) => verb.danger === true), true, `${kind}: destructive verbs close the list`)
  }
})

// ---- A set of verbs as a page runs it ----
type Rec = { readonly id: string; readonly space_id?: string }
function context(extra: Partial<VerbContext> = {}): { readonly ctx: VerbContext; readonly notices: Notice[]; readonly held: { send: (how?: { keepalive?: boolean }) => Promise<void>; failed?: (error: unknown) => void }[]; readonly done: unknown[] } {
  const notices: Notice[] = []
  const held: { send: (how?: { keepalive?: boolean }) => Promise<void>; failed?: (error: unknown) => void }[] = []
  const done: unknown[] = []
  const ctx = {
    api: {}, spaceId: "sp_view", caps: caps(true), language: "es", t: translator("es"),
    notify: (notice: Notice) => { notices.push(notice) }, hold: (item: never) => { held.push(item) }, done: (change: unknown) => { done.push(change) },
    ...extra,
  } as unknown as VerbContext
  return { ctx, notices, held, done }
}

test("a verb that throws ends in one notice that says what could not be done and why; run never rejects", async () => {
  const { ctx, notices } = context()
  const broken: Verb<Rec> = { id: "rename", label: "verb.rename", allowed: () => true, run: async () => { throw new ApiError(409, "path_conflict", "boom") } }
  const set = verbSetOf<Rec>("file", [broken], [{ id: "1" }], ctx)
  await assert.doesNotReject(set.run(broken))
  assert.equal(notices.length, 1)
  assert.equal(notices[0]?.tone, "bad")
  const text = notices[0]?.text ?? ""
  assert.ok(text.startsWith(`No se pudo ${translator("es")("verb.rename").toLowerCase()}. `), text)
  assert.ok(!text.includes("boom") && !text.includes("path_conflict"), "the server's English and its code are not shown")
})

test("a held verb that fails says so in the person's language and has the rows read again", async () => {
  const { ctx, notices, held, done } = context()
  const reject: Verb<Rec> = { id: "reject", label: "verb.reject", hold: true, allowed: () => true, run: async () => undefined }
  await verbSetOf<Rec>("memory", [reject], [{ id: "m1" }], ctx).run(reject)
  assert.equal(held.length, 1)
  held[0]?.failed?.(new ApiError(429, "slow_down", "Too many requests"))
  assert.equal(notices.length, 1)
  assert.equal(notices[0]?.text.startsWith("No se pudo "), true)
  assert.equal(notices[0]?.text.includes("Too many requests"), false)
  assert.deepEqual(done, [{ changed: ["m1"] }])
})

test("the record's own Space is the Space its verbs run in, not the one in view", async () => {
  const seen: (string | undefined)[] = []
  const verb: Verb<Rec> = { id: "trash", label: "verb.trash", allowed: () => true, run: async (_items, ctx) => { seen.push(ctx.spaceId) }, confirm: (_items, ctx) => ({ title: ctx.spaceId ?? "", confirm: "x" }) }
  const { ctx } = context()
  const other = verbSetOf<Rec>("file", [verb], [{ id: "1", space_id: "sp_other" }], ctx)
  await other.run(verb)
  assert.equal(other.confirmOf(verb)?.title, "sp_other", "the question names the same Space the call goes to")
  await verbSetOf<Rec>("file", [verb], [{ id: "1" }], ctx).run(verb)
  await verbSetOf<Rec>("file", [verb], [{ id: "1", space_id: "sp_a" }, { id: "2", space_id: "sp_b" }], ctx).run(verb)
  assert.deepEqual(seen, ["sp_other", "sp_view", "sp_view"])
})

test("forEachItem: one call at a time, but all started at once when the page is going away", async () => {
  const started: number[] = []
  let release: (() => void)[] = []
  const call = (item: number) => { started.push(item); return new Promise<void>((resolve) => { release.push(resolve) }) }
  const slow = forEachItem([1, 2, 3], {}, call)
  await Promise.resolve()
  assert.deepEqual(started, [1], "the second waits for the first")
  for (let turn = 0; turn < 3; turn += 1) { release.shift()?.(); await new Promise((resolve) => { setTimeout(resolve, 0) }) }
  await slow
  assert.deepEqual(started, [1, 2, 3])

  started.length = 0
  release = []
  const leaving = forEachItem([1, 2, 3], { keepalive: true }, call)
  assert.deepEqual(started, [1, 2, 3], "nothing after an await runs on a page that is unloading")
  for (const go of release) go()
  await leaving
  await assert.rejects(forEachItem([1, 2], { keepalive: true }, async (item) => { if (item === 2) throw new Error("second") }), /second/)
})

test("who may decide, who may write, and what a directory limit reaches", () => {
  const of = (granted: string[], spaceRole: string, writeRoot?: string): Capabilities => ({ granted: new Set(granted), spaceRole, writeRoot } as unknown as Capabilities)
  assert.equal(mayDecide(of(["memory:confirm"], "editor")), true)
  assert.equal(mayDecide(of(["memory:confirm"], "viewer")), false)
  assert.equal(mayDecide(of(["knowledge:write"], "editor")), false)
  assert.equal(mayWrite(of(["knowledge:write"], "owner")), true)
  assert.equal(mayWrite(of(["knowledge:write"], "viewer")), false)
  assert.equal(inReach(of([], "editor", "/team"), { file: { path: "/team/a.md" } } as never), true)
  assert.equal(inReach(of([], "editor", "/team"), { file: { path: "/other/a.md" } } as never), false)
  assert.equal(inReach(of([], "editor", "/team"), { file: null } as never), true)
})
