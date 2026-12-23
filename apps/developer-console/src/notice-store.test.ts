// The frame's notices (shell/notice-store.ts): how long one stays, that a notice closed under the pointer does not hold
// the next one, and that the live region changes with every text, also when the words are the same.
import assert from "node:assert/strict"
import { beforeEach, mock, test } from "node:test"

mock.timers.enable({ apis: ["setTimeout"] })
const { announce, currentNotice, dismissNotice, liveSaid, liveText, NOTICE_MS, notify, pauseNotice } = await import("./shell/notice-store.ts")

beforeEach(() => {
  pauseNotice(false)
  dismissNotice()
})

test("a notice leaves after its time; the pointer on it stops the clock", () => {
  notify({ text: "Path copied" })
  mock.timers.tick(NOTICE_MS - 1)
  assert.equal(currentNotice()?.text, "Path copied")
  pauseNotice(true)
  mock.timers.tick(NOTICE_MS * 2)
  assert.equal(currentNotice()?.text, "Path copied")
  pauseNotice(false)
  mock.timers.tick(NOTICE_MS)
  assert.equal(currentNotice(), undefined)
})

test("a notice closed or replaced under the pointer does not keep the next one on the screen for good", () => {
  notify({ text: "Moved to trash" })
  pauseNotice(true)
  // The element goes with the pointer on it: no leave event comes.
  dismissNotice()
  notify({ text: "Path copied" })
  mock.timers.tick(NOTICE_MS)
  assert.equal(currentNotice(), undefined, "closed, then another")

  notify({ text: "Moved to trash" })
  pauseNotice(true)
  notify({ text: "Link copied" })
  mock.timers.tick(NOTICE_MS)
  assert.equal(currentNotice(), undefined, "replaced by another")

  notify({ id: "copy", text: "Path copied" })
  pauseNotice(true)
  notify({ id: "copy", text: "Link copied" })
  mock.timers.tick(NOTICE_MS)
  assert.equal(currentNotice()?.text, "Link copied", "the same notice with another text is still under the pointer")
})

test("the same text twice is heard twice; an announcement shows no notice", () => {
  announce("12 files")
  const first = liveSaid()
  assert.equal(first.text, "12 files")
  assert.equal(currentNotice(), undefined)
  announce("12 files")
  assert.notEqual(liveSaid().at, first.at)
  assert.equal(liveText(), "12 files")
  const before = liveSaid().at
  notify({ id: "copy", text: "Path copied" })
  const copied = liveSaid().at
  notify({ id: "copy", text: "Path copied" })
  assert.ok(copied !== before && liveSaid().at !== copied)
})
