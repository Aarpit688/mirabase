// Held decisions: undo cancels the call, the next decision sends the one before it, the timer, a move and pagehide send.
import assert from "node:assert/strict"
import { beforeEach, mock, test } from "node:test"

const listeners = new Map<string, (() => void)[]>()
const location = { pathname: "/memory", search: "?space=s1" }
Object.defineProperty(globalThis, "location", { value: location, configurable: true, writable: true })
Object.defineProperty(globalThis, "addEventListener", {
  value: (name: string, listener: () => void) => { listeners.set(name, [...(listeners.get(name) ?? []), listener]) }, configurable: true, writable: true,
})
const fire = (name: string) => { for (const listener of listeners.get(name) ?? []) listener() }

mock.timers.enable({ apis: ["setTimeout"] })
const { flushHeld, HELD_MS, heldNow, hold, onDecision, onSettled, resetHeld, settledNow, undoHeld } = await import("./shell/held.ts")
const notices = await import("./shell/notice-store.ts")

type Sent = { readonly id: string; readonly keepalive: boolean }
let sent: Sent[] = []
// A function, so an assertion on `sent` does not narrow it for the lines after.
const sentIds = (): string[] => sent.map((item) => item.id)
const call = (id: string, extra: { readonly ids?: readonly string[]; readonly fail?: boolean } = {}) => ({
  id, label: `Confirmed ${id}`, ...(extra.ids === undefined ? {} : { ids: extra.ids }),
  send: async (how?: { readonly keepalive: boolean }) => {
    sent.push({ id, keepalive: how?.keepalive === true })
    if (extra.fail === true) throw new Error("conflict")
  },
})
const settle = async () => { await flushHeld() }
/** Lets answers arrive without sending what is held. */
const arrived = async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve() }

beforeEach(async () => {
  await flushHeld()
  sent = []
  location.pathname = "/memory"
  location.search = "?space=s1"
  fire("popstate")
  notices.dismissNotice()
})

test("undo within the time cancels the call: nothing is sent, then or later", async () => {
  hold(call("memory:m1"))
  assert.equal(heldNow()?.id, "memory:m1")
  mock.timers.tick(HELD_MS - 1)
  assert.equal(undoHeld("memory:m1"), true)
  mock.timers.tick(HELD_MS)
  await settle()
  assert.deepEqual(sent, [])
  assert.equal(undoHeld("memory:m1"), false, "nothing is held any more")
})

test("a row knows its decision: held, then sent or failed; undone or on another page it is gone", async () => {
  hold({ ...call("memory:m1"), verb: "reject" })
  assert.deepEqual(settledNow().get("m1"), { verb: "reject", state: "held" })
  undoHeld("m1")
  assert.equal(settledNow().has("m1"), false, "an undone decision leaves no mark")
  hold({ ...call("memory:confirm:m2,m3", { ids: ["m2", "m3"] }), verb: "confirm" })
  hold({ ...call("memory:m4", { fail: true }), failed: () => undefined, verb: "confirm" })
  await settle()
  assert.deepEqual([...settledNow()], [["m2", { verb: "confirm", state: "sent" }], ["m3", { verb: "confirm", state: "sent" }], ["m4", { verb: "confirm", state: "failed" }]])
  hold({ ...call("memory:m5"), verb: "reject" })
  location.pathname = "/files"
  fire("popstate")
  await settle()
  assert.deepEqual(sentIds().includes("memory:m5"), true, "the move sent it")
  assert.equal(settledNow().size, 0, "and the other page shows no mark of it")
})

test("the call is sent after 8 s; undo after that reports that it was sent", async () => {
  hold(call("memory:m1"))
  mock.timers.tick(HELD_MS)
  await settle()
  assert.deepEqual(sent, [{ id: "memory:m1", keepalive: false }])
  assert.equal(undoHeld("memory:m1"), false)
})

test("the next decision sends the one before it and is held itself", async () => {
  hold(call("memory:m1"))
  hold(call("memory:m2"))
  await Promise.resolve()
  assert.deepEqual(sentIds(), ["memory:m1"])
  assert.equal(heldNow()?.id, "memory:m2")
  assert.equal(undoHeld("memory:m1"), false)
  assert.equal(undoHeld("memory:m2"), true)
  await settle()
  assert.deepEqual(sentIds(), ["memory:m1"])
})

test("a batch is one call: undo by any of its records cancels the whole batch", async () => {
  hold(call("memory:bulk", { ids: ["m1", "m2", "m3"] }))
  assert.equal(undoHeld("m2"), true)
  mock.timers.tick(HELD_MS)
  await settle()
  assert.deepEqual(sent, [])
})

test("the record id of a single call undoes it too", () => {
  hold(call("memory:m9"))
  assert.equal(undoHeld("m9"), true)
})

test("a decision is held for eight seconds: the time a row shows its Undo", () => {
  assert.equal(HELD_MS, 8000)
})

test("the move itself sends the call: nothing else has to ask for it", async () => {
  hold(call("memory:m1"))
  location.pathname = "/files"
  fire("popstate")
  // No flush and no clock here: the call is on its way before the next page draws.
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(sentIds(), ["memory:m1"])
})

test("a move to another page or Space sends the call; a change of parameters on the same page does not", async () => {
  hold(call("memory:m1"))
  location.search = "?space=s1&open=memory:m2"
  fire("popstate")
  await Promise.resolve()
  assert.deepEqual(sent, [])
  location.search = "?space=s2"
  fire("popstate")
  await settle()
  assert.deepEqual(sentIds(), ["memory:m1"])

  hold(call("memory:m2"))
  location.pathname = "/files"
  fire("popstate")
  await settle()
  assert.deepEqual(sentIds(), ["memory:m1", "memory:m2"])
})

test("pagehide sends the call with keepalive, once", async () => {
  hold(call("memory:m1"))
  fire("pagehide")
  fire("pagehide")
  await settle()
  mock.timers.tick(HELD_MS)
  assert.deepEqual(sent, [{ id: "memory:m1", keepalive: true }])
})

test("flushHeld sends what is held and waits for it", async () => {
  hold(call("memory:m1"))
  await flushHeld()
  assert.deepEqual(sentIds(), ["memory:m1"])
  assert.equal(heldNow(), undefined)
})

test("a call that fails says so: the caller's handler, or a notice that stays", async () => {
  let told: unknown
  hold({ ...call("memory:m1", { fail: true }), failed: (error) => { told = error } })
  await flushHeld()
  assert.equal((told as Error).message, "conflict")
  assert.equal(notices.currentNotice(), undefined)

  hold(call("memory:m2", { fail: true }))
  await flushHeld()
  assert.equal(notices.currentNotice()?.tone, "bad")
  assert.match(notices.currentNotice()?.text ?? "", /Confirmed memory:m2/u)
  mock.timers.tick(60_000)
  assert.notEqual(notices.currentNotice(), undefined, "a failure stays until closed")
})

test("when nothing is held or on its way any more, the lists are told once, with every decision and how it ended", async () => {
  const heard: unknown[] = []
  const stop = onSettled((calls) => { heard.push(calls) })
  hold({ ...call("memory:m1"), verb: "confirm" })
  hold({ ...call("memory:m2,m3", { ids: ["m2", "m3"], fail: true }), verb: "reject", failed: () => undefined })
  hold({ ...call("memory:m4"), verb: "confirm" })
  await arrived()
  assert.deepEqual(sentIds(), ["memory:m1", "memory:m2,m3"])
  assert.deepEqual(heard, [], "the third is still held: reading now would bring its row back as it was")
  mock.timers.tick(HELD_MS)
  await settle()
  assert.deepEqual(heard, [[
    { ids: ["m1"], verb: "confirm", state: "sent" }, { ids: ["m2", "m3"], verb: "reject", state: "failed" }, { ids: ["m4"], verb: "confirm", state: "sent" },
  ]])

  hold({ ...call("memory:m5"), verb: "confirm" })
  hold({ ...call("memory:m6"), verb: "confirm" })
  await arrived()
  undoHeld("m6")
  assert.deepEqual(heard[1], [{ ids: ["m5"], verb: "confirm", state: "sent" }], "taking back the last one ends the run")
  undoHeld("m6")
  stop()
  hold(call("memory:m7"))
  await settle()
  assert.equal(heard.length, 2)
})

test("a decision and its undo are told as they are made, for a screen reader", () => {
  const heard: string[] = []
  const stop = onDecision((held, state) => { heard.push(`${held.id} ${state}`) })
  hold(call("memory:m1"))
  undoHeld("m1")
  undoHeld("m1")
  stop()
  hold(call("memory:m2"))
  undoHeld("m2")
  assert.deepEqual(heard, ["memory:m1 held", "memory:m1 undone"])
})

test("after a sign-out nothing is held, no row is marked and no late answer is told", async () => {
  const heard: unknown[] = []
  const stop = onSettled((calls) => { heard.push(calls) })
  hold({ ...call("memory:m1"), verb: "confirm" })
  await flushHeld()
  assert.equal(settledNow().get("m1")?.state, "sent")
  hold({ ...call("memory:m2"), verb: "confirm" })
  resetHeld()
  assert.equal(heldNow(), undefined)
  assert.equal(settledNow().size, 0)
  mock.timers.tick(HELD_MS)
  await settle()
  assert.deepEqual(sentIds(), ["memory:m1"], "what was still held is not sent with the next session")
  assert.equal(heard.length, 1)

  // A call on its way at the sign-out answers nobody: no notice for the next person, and not in what they are told.
  let refuse: (error: Error) => void = () => undefined
  const failures: unknown[] = []
  hold({ id: "memory:m3", label: "Confirm", verb: "confirm", send: () => new Promise((_done, fail) => { refuse = fail }), failed: (error) => { failures.push(error) } })
  mock.timers.tick(HELD_MS)
  await arrived()
  resetHeld()
  hold({ ...call("memory:m4"), verb: "confirm" })
  mock.timers.tick(HELD_MS)
  await arrived()
  assert.deepEqual(heard[1], [{ ids: ["m4"], verb: "confirm", state: "sent" }], "the next person does not wait for it")
  refuse(new Error("revoked"))
  await arrived()
  assert.deepEqual(failures, [])
  assert.equal(heard.length, 2)
  stop()
})
