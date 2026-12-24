// Sign-out (shell/sign-out.ts) and the upload queue (shell/upload-store.ts): nothing a person did is lost on the way out,
// and nothing of theirs is left for whoever signs in next in the same tab.
import assert from "node:assert/strict"
import { beforeEach, mock, test } from "node:test"

const asked: string[] = []
let answer = true
Object.defineProperty(globalThis, "window", { value: { confirm: (text: string) => { asked.push(text); return answer } }, configurable: true, writable: true })

mock.timers.enable({ apis: ["setTimeout"] })
const held = await import("./shell/held.ts")
const uploads = await import("./shell/upload-store.ts")
const store = await import("./shell/store.ts")
const { SIGN_OUT_WAIT_MS, signOutWith } = await import("./shell/sign-out.ts")
const { answerLeave, guardLeave, leaveAsked, watchLeaveQuestion } = await import("./unsaved.ts")

const file = (name: string) => new File(["text"], name)
const turns = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve() }
const steps: string[] = []
const out = () => { steps.push("out") }
const never = (): boolean => { throw new Error("nothing was uploading") }

beforeEach(() => {
  held.resetHeld()
  uploads.resetUploads()
  uploads.viewUploads(undefined)
  store.bindStore("t1:alice")
  asked.length = 0
  steps.length = 0
  answer = true
})

test("the held decision is sent with the session that made it, before the session ends", async () => {
  held.hold({ id: "memory:m1", label: "Confirm", verb: "confirm", send: async () => { steps.push("sent") } })
  store.stored("keys", true)[1](false)
  await signOutWith(out, never)
  assert.deepEqual(steps, ["sent", "out"])
  assert.equal(held.settledNow().size, 0, "no mark is left for the next person")
  assert.equal(store.stored("keys", true)[0](), true)
})

test("a server that does not answer keeps nobody: after a few seconds the session ends all the same", async () => {
  held.hold({ id: "memory:m1", label: "Confirm", send: () => new Promise(() => undefined) })
  const done = signOutWith(out, never)
  await turns()
  assert.deepEqual(steps, [])
  mock.timers.tick(SIGN_OUT_WAIT_MS)
  await done
  assert.deepEqual(steps, ["out"])
  assert.ok(SIGN_OUT_WAIT_MS <= 5000)
})

test("files on their way are asked about; no keeps everything, yes empties the list", async () => {
  uploads.queueUpload([file("a.md"), file("b.md"), file("c.md")], { spaceId: "s1", folder: "/" })
  const [first] = uploads.uploadQueue().items
  uploads.updateUpload(first?.id ?? "", { state: "done", entryId: "ent_1" })
  const counts: number[] = []
  await signOutWith(out, (files) => { counts.push(files); return false })
  assert.deepEqual([counts, steps], [[2], []])
  assert.equal(uploads.uploadQueue().items.length, 3)
  await signOutWith(out, () => true)
  assert.deepEqual(steps, ["out"])
  assert.deepEqual(uploads.uploadQueue().items, [])
})

test("text typed in a form is asked about in the page; Discard goes on with the sign-out, Keep editing stays", async () => {
  const stopQuestion = watchLeaveQuestion(() => undefined)
  const free = guardLeave(() => true)
  await signOutWith(out, never)
  assert.equal(leaveAsked(), true)
  answerLeave(false)
  await turns()
  assert.deepEqual(steps, [])
  await signOutWith(out, never)
  answerLeave(true)
  await turns()
  assert.deepEqual(steps, ["out"])
  free()
  stopQuestion()
})

test("the question before an upload closes when another Space comes into view; chosen files keep theirs", () => {
  uploads.viewUploads("s1")
  uploads.askUpload({ spaceId: "s1", folder: "/specs" })
  uploads.viewUploads("s1")
  assert.deepEqual(uploads.uploadQueue().asking, { spaceId: "s1", folder: "/specs" }, "the same Space: it stays")
  uploads.viewUploads("s2")
  assert.equal(uploads.uploadQueue().asking, undefined, "files chosen now would go to a Space that is not on the screen")
  assert.equal(uploads.uploadQueue().viewed, "s2")

  uploads.queueUpload([file("a.md")], { spaceId: "s2", folder: "/" })
  uploads.viewUploads("s1")
  const { items, viewed } = uploads.uploadQueue()
  assert.deepEqual([items[0]?.target.spaceId, viewed], ["s2", "s1"], "the dock can say that the file goes to another Space")
})

test("closing the dock takes away what is finished, never a file that is still to be sent", () => {
  uploads.queueUpload([file("a.md"), file("b.md"), file("c.md"), file("d.md")], { spaceId: "s1", folder: "/" })
  const ids = uploads.uploadQueue().items.map((item) => item.id)
  uploads.updateUpload(ids[0] ?? "", { state: "done" })
  uploads.updateUpload(ids[1] ?? "", { state: "failed", error: new Error("too large") })
  uploads.updateUpload(ids[2] ?? "", { state: "sending" })
  uploads.clearUploads()
  assert.deepEqual(uploads.uploadQueue().items.map((item) => [item.file.name, item.state]), [["c.md", "sending"], ["d.md", "waiting"]])
})
