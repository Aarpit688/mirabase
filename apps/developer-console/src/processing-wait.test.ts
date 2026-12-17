import assert from "node:assert/strict"
import { test } from "node:test"

import { translator } from "./i18n.ts"
import { waitText } from "./processing.ts"

// The queue's waits, said as a person would: 5,360 s is 1 h 29 min, not a number of seconds to divide.

const en = translator("en")
const zh = translator("zh")

test("a wait is said in seconds, minutes, or hours and minutes", () => {
  assert.equal(waitText(en, 0), "0 s")
  assert.equal(waitText(en, 45), "45 s")
  assert.equal(waitText(en, 60), "1 min")
  assert.equal(waitText(en, 95), "1 min 35 s")
  assert.equal(waitText(en, 3600), "1 h")
  assert.equal(waitText(en, 5360), "1 h 29 min")
  assert.equal(waitText(en, 90_000), "25 h")
  assert.equal(waitText(zh, 5360), "1 小时 29 分钟")
  assert.equal(waitText(zh, 95), "1 分 35 秒")
})

test("nothing reported is a dash, and a fraction or a negative reading is not drawn", () => {
  assert.equal(waitText(en, undefined), "–")
  assert.equal(waitText(en, -3), "0 s")
  assert.equal(waitText(en, 59.6), "1 min")
})
