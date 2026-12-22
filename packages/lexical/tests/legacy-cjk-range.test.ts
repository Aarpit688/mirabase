import { expect, test } from "vitest"

import { LEGACY_CJK_RANGE } from "../src/domain/tokenize.js"

// The ranges as they were first released, U+8C48 included.
const RELEASED = [[0x3400, 0x4dbf], [0x4e00, 0x9fff], [0x8c48, 0xfaff], [0x3040, 0x30ff], [0xac00, 0xd7af]] as const

test("the legacy CJK range matches exactly the released characters, U+0000 to U+FFFF", () => {
  const released = new RegExp(`[${RELEASED.map((range) => range.map((code) => String.fromCharCode(code)).join("-")).join("")}]`)
  const differing: string[] = []
  for (let code = 0; code <= 0xffff; code += 1) {
    const character = String.fromCharCode(code)
    if (LEGACY_CJK_RANGE.test(character) !== released.test(character)) differing.push(`U+${code.toString(16)}`)
  }
  expect(differing).toEqual([])
})
