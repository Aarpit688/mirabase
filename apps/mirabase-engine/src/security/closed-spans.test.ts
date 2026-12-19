import { describe, expect, test } from "vitest"

import { replaceClosed, throughLast } from "./closed-spans.js"

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const PIECES = ["<", ">", "a", "</b>", "<br/>", "\n"]
const sample = (seed: number): string => {
  const next = random(seed)
  let text = ""
  for (let index = 0; index < 30; index += 1) text += PIECES[Math.floor(next() * PIECES.length)] ?? ""
  return text
}

const PATTERNS: readonly RegExp[] = [/<[^>]*>/g, /<[^>]+>/g, /<link\b[^>]*>/gi]

test("throughLast returns the text through the last closer, or nothing without one", () => {
  expect(throughLast("a<b>c<br/>d", ">")).toBe("a<b>c<br/>")
  expect(throughLast("</b>", "</b>")).toBe("</b>")
  expect(throughLast("no closer <b", ">")).toBe("")
  expect(throughLast("", ">")).toBe("")
})

test("replaceClosed leaves text without a closer and text after the last closer unchanged", () => {
  expect(replaceClosed("a<b>tail", ">", /<[^>]*>/g, "X")).toBe("aXtail")
  expect(replaceClosed("no closer <b", ">", /<[^>]*>/g, "X")).toBe("no closer <b")
})

describe("matches a direct regex replace exactly", () => {
  PATTERNS.forEach((pattern, index) => {
    test(`pattern ${String(index + 1)}`, () => {
      for (let seed = 1; seed <= 5_000; seed += 1) {
        const text = sample(seed)
        const mark = (match: string): string => `<${match}>`
        expect(replaceClosed(text, ">", pattern, "X"), `seed ${String(seed)}: ${JSON.stringify(text)}`).toBe(text.replace(pattern, "X"))
        expect(replaceClosed(text, ">", pattern, mark), `seed ${String(seed)}: ${JSON.stringify(text)}`).toBe(text.replace(pattern, mark))
      }
    })
  })
})

describe("runs in linear time on adversarial input", () => {
  for (const pump of ["<", "<a"]) {
    test(`${JSON.stringify(pump)} repeated to 1 MiB with one closer`, () => {
      const text = `${pump.repeat(Math.ceil((1024 * 1024) / pump.length))}>`
      for (const pattern of PATTERNS) {
        const started = performance.now()
        const actual = replaceClosed(text, ">", pattern, (match) => match)
        expect(performance.now() - started, String(pattern)).toBeLessThan(1500)
        expect(actual).toBe(text)
      }
    })
  }

  test("1 MiB with no closer returns unchanged", () => {
    const text = "<a".repeat(512 * 1024)
    for (const pattern of PATTERNS) {
      expect(replaceClosed(text, ">", pattern, (match) => match)).toBe(text)
    }
  })
})
