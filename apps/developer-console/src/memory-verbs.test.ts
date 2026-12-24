import assert from "node:assert/strict"
import { test } from "node:test"

import type { Api } from "./api.ts"
import { translator } from "./i18n.ts"
import { MEMORY_VERBS, mayForget, mayRestore } from "./pages/memory/verbs.ts"
import type { Memory } from "./space-data.ts"
import { FOOT_MAX, VERBS, verbLists, verbSetOf } from "./x/registry.ts"
import type { Capabilities, Held, VerbChange, VerbContext } from "./x/types.ts"

// The verbs of a memory without a browser: who is offered which, what the inspector's foot holds, what Forget asks,
// and how a batch is sent when the page is going away.

const memory = (id: string, status: string, extra: Partial<Memory> = {}): Memory =>
  ({ id, kind: "fact", status, text: `text of ${id}`, pinned: false, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", ...extra }) as Memory
const caps = (spaceRole: string | undefined, granted: readonly string[] = ["knowledge:read", "knowledge:write", "memory:confirm"]): Capabilities =>
  ({ role: "member", granted: new Set(granted), known: true, spaceRole, writeRoot: undefined, fileWrites: true, fileAdds: true, fileReads: true, fileDownload: true, fileRestore: true, pathlessReads: true }) as unknown as Capabilities
const shown = (who: Capabilities, item: Memory): readonly string[] => verbLists(MEMORY_VERBS, who, [item]).menu.map((verb) => verb.id)

type Ctx = VerbContext & { readonly done: (change: VerbChange) => void }
function context(api: Partial<Api>, more: Partial<VerbContext> = {}): { readonly ctx: Ctx; readonly changes: VerbChange[]; readonly held: Held[] } {
  const changes: VerbChange[] = []
  const held: Held[] = []
  const ctx = {
    api: api as Api, spaceId: "spc_1", caps: caps("owner"), language: "en", t: translator("en"), notify: () => undefined,
    hold: (call: Held) => { held.push(call) }, go: () => undefined, done: (change: VerbChange) => { changes.push(change) }, ...more,
  } as Ctx
  return { ctx, changes, held }
}

test("the registry names the verbs of a memory in the order the code has them, without a second Copy link", () => {
  assert.deepEqual(MEMORY_VERBS.map((verb) => verb.id), VERBS.memory.map((verb) => verb.id))
  assert.equal(MEMORY_VERBS.some((verb) => verb.id === "copyLink"), false, "the inspector's head has the link")
})

test("a viewer of the Space is offered no decision and no Forget, whatever the session may do; an editor and an owner are", () => {
  const candidate = memory("distill:ent_a:1", "candidate")
  const kept = memory("distill:ent_a:2", "confirmed")
  const account = memory("mem_1", "confirmed")
  for (const role of ["viewer"]) {
    assert.deepEqual(shown(caps(role), candidate), ["copyId"], role)
    assert.deepEqual(shown(caps(role), kept), ["copyId"], role)
    assert.deepEqual(shown(caps(role), account), ["copyId"], role)
  }
  for (const role of ["editor", "owner", undefined]) {
    assert.deepEqual(shown(caps(role), candidate), ["confirm", "reject", "correct", "copyId", "forget"], String(role))
    assert.deepEqual(shown(caps(role), kept), ["correct", "copyId", "forget"], String(role))
  }
  // The capability decides beside the role: no `memory:confirm`, no decision; an account memory is forgotten with it.
  const reader = caps("owner", ["knowledge:read"])
  assert.deepEqual(shown(reader, candidate), ["copyId"])
  const writer = caps("owner", ["knowledge:read", "knowledge:write"])
  assert.deepEqual(shown(writer, candidate), ["copyId", "forget"])
  assert.deepEqual(shown(writer, account), ["copyId"])
  assert.equal(mayForget(caps("viewer"), account), false)
  assert.equal(mayRestore(caps("viewer")), false)
  assert.equal(mayRestore(writer), false, "restoring needs write and confirm")
  assert.equal(mayRestore(caps("editor")), true)
})

test("a memory that is closed, rejected or forgotten offers no decision; a forgotten one offers Restore", () => {
  assert.deepEqual(shown(caps("owner"), memory("a", "superseded")), ["copyId"])
  assert.deepEqual(shown(caps("owner"), memory("a", "rejected")), ["copyId"])
  assert.deepEqual(shown(caps("owner"), memory("a", "confirmed", { forgotten_at: "2026-12-02T00:00:00Z" } as Partial<Memory>)), ["restore", "copyId"])
})

test("the foot holds the verbs that change the memory, three at most: the decisions to review, Correct and Forget in effect", () => {
  const foot = (item: Memory) => verbLists(MEMORY_VERBS, caps("owner"), [item]).foot.map((verb) => verb.id)
  assert.deepEqual(foot(memory("a", "candidate")), ["confirm", "reject", "correct"])
  assert.deepEqual(foot(memory("a", "confirmed")), ["correct", "forget"])
  assert.deepEqual(foot(memory("a", "rejected")), [], "Copy ID is in the menu")
  assert.ok(foot(memory("a", "candidate")).length <= FOOT_MAX)
})

test("Forget says how many of the selection are erased for good, in the singular and the plural", () => {
  const forget = MEMORY_VERBS.find((verb) => verb.id === "forget")
  assert.ok(forget?.confirm)
  const ask = (items: readonly Memory[], language: "en" | "zh" | "es" = "en") => forget.confirm?.(items, context({}, { language, t: translator(language) }).ctx)
  const file = (id: string) => memory(`distill:ent_a:${id}`, "confirmed")
  const account = (id: string) => memory(`mem_${id}`, "confirmed")
  assert.deepEqual(ask([file("1")]), { title: "Forget this memory?", body: "It is hidden from search and context at once and can be restored for a limited time.", confirm: "Forget" })
  assert.equal(ask([file("1"), file("2")])?.body, "They are hidden from search and context at once and can be restored for a limited time.")
  assert.equal(ask([account("1")])?.body, "It is erased. This cannot be undone.")
  assert.equal(ask([account("1"), account("2")])?.body, "They are erased. This cannot be undone.")
  // Mixed: the sentence does not promise a restore for the ones that are erased.
  const mixed = ask([file("1"), account("1"), file("2")])
  assert.equal(mixed?.title, "Forget 3 memories?")
  assert.equal(mixed?.body, "1 of them is erased and cannot be restored. The others are hidden at once and can be restored for a limited time.")
  assert.match(ask([file("1"), account("1"), account("2")])?.body ?? "", /^2 of them are erased/u)
  assert.match(ask([file("1"), account("1")], "zh")?.body ?? "", /其中 1 条将被彻底删除/u)
  assert.match(ask([file("1"), account("1"), account("2")], "es")?.body ?? "", /^2 de ellas se eliminan de forma permanente y no se pueden restaurar/u)
})

test("a Restore that stops part-way says how many came back and takes only those off the list; one that never started is refused", async () => {
  const restore = MEMORY_VERBS.find((verb) => verb.id === "restore")
  assert.ok(restore)
  const items = ["a", "b", "c"].map((id) => memory(id, "confirmed", { forgotten_at: "2026-12-02T00:00:00Z" } as Partial<Memory>))
  const refusing = (refused: string): Partial<Api> => ({ restoreMemory: (id: string) => (id === refused ? Promise.reject(new Error("no answer")) : Promise.resolve(memory(id, "confirmed"))) }) as unknown as Partial<Api>
  for (const [language, said] of [["en", /^2 of 3 memories restored\. \S/u], ["zh", /^已恢复 2 \/ 3 条记忆。\S/u], ["es", /^2 de 3 memorias restauradas\. \S/u]] as const) {
    const notices: { readonly text: string; readonly tone?: string }[] = []
    const part = context(refusing("c"), { language, t: translator(language), notify: (notice: { readonly text: string }) => { notices.push(notice) } } as Partial<VerbContext>)
    await restore.run(items, part.ctx)
    assert.deepEqual(part.changes, [{ removed: ["a", "b"], reload: true }])
    assert.equal(notices.length, 1, "one notice for the whole run")
    assert.match(notices[0]?.text ?? "", said)
    assert.equal(notices[0]?.tone, "bad")
  }
  const none = context(refusing("a"))
  await assert.rejects(async () => { await restore.run(items, none.ctx) }, /no answer/u)
  assert.deepEqual(none.changes, [])
})

test("a held batch sends one call after the other, and all of them at once when the page is going away", async () => {
  const confirm = MEMORY_VERBS.find((verb) => verb.id === "confirm")
  assert.ok(confirm)
  const items = [memory("a", "candidate"), memory("b", "candidate"), memory("c", "candidate")]
  const started: string[] = []
  const release: (() => void)[] = []
  const options: unknown[] = []
  const api = {
    reviewMemory: (id: string, _decision: string, how?: unknown) => {
      started.push(id)
      options.push(how)
      return new Promise<Memory>((resolve) => { release.push(() => { resolve(memory(id, "confirmed")) }) })
    },
  } as unknown as Partial<Api>
  const tick = () => new Promise((resolve) => { setTimeout(resolve, 0) })

  const calm = context(api)
  const run = confirm.run(items, calm.ctx)
  await tick()
  assert.deepEqual(started, ["a"], "the second waits for the first answer")
  for (let at = 0; at < 3; at += 1) { release[at]?.(); await tick() }
  await run
  assert.deepEqual(started, ["a", "b", "c"])
  assert.deepEqual(calm.changes, [{ changed: ["a", "b", "c"] }])

  started.length = 0
  release.length = 0
  options.length = 0
  const leaving = context(api, { keepalive: true })
  const last = confirm.run(items, leaving.ctx)
  await tick()
  // Nothing after an `await` runs on a page that is closing: every request has left in the first turn.
  assert.deepEqual(started, ["a", "b", "c"])
  assert.deepEqual(options, [{ keepalive: true }, { keepalive: true }, { keepalive: true }])
  for (const open of release) open()
  await last
})

test("a decision is held by the registry, with the ids it settles; a refused one says why and has its rows read again", async () => {
  const notices: string[] = []
  const { ctx, changes, held } = context({ reviewMemory: () => Promise.reject(new Error("no longer pending")) } as unknown as Partial<Api>)
  const set = verbSetOf("memory", MEMORY_VERBS, [memory("a", "candidate"), memory("b", "candidate")], { ...ctx, notify: (notice) => { notices.push(notice.text) } })
  const reject = set.bulk.find((verb) => verb.id === "reject")
  assert.ok(reject)
  await set.run(reject)
  assert.equal(held.length, 1, "one held call for the batch")
  assert.deepEqual(held[0]?.ids, ["a", "b"])
  assert.equal(held[0]?.verb, "reject")
  const error = await held[0]?.send().then(() => undefined, (caught: unknown) => caught)
  assert.ok(error instanceof Error)
  held[0]?.failed?.(error)
  assert.match(notices.join("\n"), /^Could not reject\. /iu)
  assert.deepEqual(changes, [{ changed: ["a", "b"] }])
})
