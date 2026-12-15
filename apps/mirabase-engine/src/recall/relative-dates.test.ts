import { describe, expect, test } from "vitest"

import { annotateRelativeDates, firstTurnTime } from "./relative-dates.js"

describe("annotateRelativeDates", () => {
  test("resolves against the stamp of the message the expression is in, not the first one", () => {
    const text = [
      "[2025-03-03 (Mon) 09:00] user: Booked the tickets today.",
      "",
      "[2025-03-05 (Wed) 10:00] user: Yesterday I submitted the form.",
      "a second line of the same message, the day before yesterday too",
    ].join("\n")
    const out = annotateRelativeDates(text)
    expect(out).toContain("today (= 2025-03-03 Mon)")
    expect(out).toContain("Yesterday (= 2025-03-04 Tue)")
    expect(out).toContain("the day before yesterday (= 2025-03-03 Mon)")
  })

  test("an unknown message time clears the date until the next stamped message", () => {
    const undated = "[message time unknown] assistant: The orchid arrived yesterday.\n明天复核。"
    const before = "[2025-03-03 (Mon) 09:00] user: Ordered today"
    const after = "[2025-03-09 (Sun) 11:00] user: Paid yesterday"
    const text = [before, undated, after].join("\n\n")
    expect(annotateRelativeDates(text)).toBe([
      `${before} (= 2025-03-03 Mon)`, undated, `${after} (= 2025-03-08 Sat)`,
    ].join("\n\n"))
  })

  test("a time marker inside a log leaves the surrounding message's date intact", () => {
    const text = [
      "[2025-03-03 (Mon) 09:00] agent:planner: ~~~log",
      "[message time unknown] service: yesterday",
      "~~~",
      "I returned yesterday",
    ].join("\n")
    expect(annotateRelativeDates(text)).toBe(`${text} (= 2025-03-02 Sun)`)
  })

  test.each([
    ["a fence that is never closed", "[2025-03-03 (Mon) 09:00] user: Try this:\n```js\nrun()"],
    ["a closing fence cut from its opening", "```\n[2025-03-03 (Mon) 09:00] user: Ordered"],
  ])("%s does not hide the messages after it", (_, before) => {
    const after = "[2025-03-09 (Sun) 11:00] user: Paid yesterday"
    expect(annotateRelativeDates(`${before}\n\n${after}`)).toBe(`${before}\n\n${after} (= 2025-03-08 Sat)`)
  })

  test("Chinese day words, calendar-week weekdays and counts", () => {
    const text = "[2025-03-15 (Sat) 08:00] user: 前天拿到驾照，昨晚吃了饭，上周三去了医院，3天前下了雨，上个月搬家，去年去了成都。"
    const out = annotateRelativeDates(text)
    expect(out).toContain("前天 (= 2025-03-13 Thu)")
    expect(out).toContain("昨晚 (= 2025-03-14 Fri)")
    expect(out).toContain("上周三 (= 2025-03-05 Wed)")
    expect(out).toContain("3天前 (= 2025-03-12 Wed)")
    expect(out).toContain("上个月 (= 2025-02)")
    expect(out).toContain("去年 (= 2024)")
  })

  test("last <weekday> is the most recent one strictly before the message day", () => {
    const out = annotateRelativeDates("[2023-08-11 (Fri) 10:00] user: last Monday and last Friday")
    expect(out).toContain("last Monday (= 2023-08-07 Mon)")
    expect(out).toContain("last Friday (= 2023-08-04 Fri)")
  })

  test("leaves ambiguous or guarded expressions and unstamped text alone, and is idempotent", () => {
    expect(annotateRelativeDates("Yesterday was fine.")).toBe("Yesterday was fine.")
    const ambiguous = "[2025-03-15 (Sat) 08:00] user: 周五开会，目前天气不错，马上周报要交"
    expect(annotateRelativeDates(ambiguous)).toBe(ambiguous)
    const once = annotateRelativeDates("[2025-03-15 (Sat) 08:00] user: yesterday")
    expect(annotateRelativeDates(once)).toBe(once)
  })

  test("a log in an undated message cannot supply the answer's event time", () => {
    const log = "[message time unknown] agent:planner: ~~~log\n[2000-01-01 (Sat) 12:30] service: sample.\n~~~"
    const message = "[2024-04-02 (Tue) 09:10] assistant: Open today."
    expect(firstTurnTime(log)).toBeUndefined()
    expect(firstTurnTime(`${log}\n\n${message}`)).toBe("2024-04-02T09:10:00.000Z")
    expect(firstTurnTime(log.replace("[message time unknown]", "[2025-03-03 (Mon) 11:00]"))).toBe("2025-03-03T11:00:00.000Z")
    expect(firstTurnTime(`[message time unknown] a: \`\`\`\nx\n\n${message}`)).toBe("2024-04-02T09:10:00.000Z")
  })

  test("firstTurnTime reads the first stamp", () => {
    expect(firstTurnTime("x\n[2025-03-05 (Wed) 10:00] user: hi")).toBe("2025-03-05T10:00:00.000Z")
    expect(firstTurnTime("no stamp")).toBeUndefined()
  })
})
