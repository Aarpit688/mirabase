import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"

import { many, memoryKit, row, SPACE, type Kit, type Row } from "./memory-dom-kit.ts"

// The Memory page and the memories no longer in effect. The engine lists candidates and confirmed memories unless a
// `status` is asked for, so the page reads the replaced and rejected ones in lists of their own and shows them under
// their status; a read that fails is an error with Retry, never an empty list; and the page says what it cannot show.
// The list, the count in the bar and the words are of the same rows in every view.

let kit: Kit
before(async () => { kit = await memoryKit("memory-history-dom") })
after(async () => { await kit.close() })
beforeEach(async () => { await kit.reset() })

/** An edit of the source closed two values (the engine names what took over); one candidate was rejected. */
const HISTORY: readonly Row[] = [
  row("distill:ent_a:new", "confirmed", "The launch is on Friday", 50, { supersedes: "distill:ent_a:mid" }),
  row("distill:ent_a:plain", "confirmed", "The team has six people", 10),
  row("distill:ent_a:maybe", "candidate", "The venue may move", 11),
  row("distill:ent_a:old", "superseded", "The launch is on Monday", 1, { valid_to: "2026-11-03T00:00:00Z", replaced_by: { id: "distill:ent_a:new", text: "The launch is on Friday" } }),
  row("distill:ent_a:mid", "superseded", "The launch is on Wednesday", 2, { valid_to: "2026-11-04T00:00:00Z", replaced_by: { id: "distill:ent_a:new", text: "The launch is on Friday" }, supersedes: "distill:ent_a:old" }),
  row("distill:ent_a:wrong", "rejected", "The venue is a boat", 5),
]
const settled = (host: HTMLElement): boolean => host.querySelector('[aria-busy="true"]') === null

async function page(rows: readonly Row[], address: string, more?: Parameters<Kit["mount"]>[2], prepare?: (backend: ReturnType<Kit["engine"]>) => void) {
  const backend = kit.engine(rows)
  prepare?.(backend)
  const host = await kit.mount(backend.api, address, more)
  return { host, ...backend }
}

test("each status shows its own rows: in effect by default, then To review, Confirmed, Replaced and Rejected", async () => {
  const expected: readonly (readonly [string, readonly string[]])[] = [
    // In effect is what holds now: the memory to review is under To review alone.
    ["/memory?view=list", ["The launch is on Friday", "The team has six people"]],
    ["/memory?status=candidate", ["The venue may move"]],
    ["/memory?view=list&status=confirmed", ["The launch is on Friday", "The team has six people"]],
    ["/memory?view=list&status=replaced", ["The launch is on Wednesday", "The launch is on Monday"]],
    ["/memory?view=list&status=rejected", ["The venue is a boat"]],
  ]
  for (const [address, texts] of expected) {
    const { host } = await page(HISTORY, address)
    await kit.until(`the rows of ${address}`, () => settled(host) && kit.rows(host).length === texts.length)
    assert.deepEqual(kit.texts(host), texts, address)
    await kit.reset()
  }
})

test("the count in the bar is the count of the rows below it, in every view", async () => {
  const expected: readonly (readonly [string, string])[] = [
    ["/memory?view=list", "2 in effect"],
    ["/memory", "2 in effect"],
    ["/memory?status=candidate", "1 to review"],
    ["/memory?view=list&status=confirmed", "2 confirmed"],
    ["/memory?view=list&status=replaced", "2 replaced"],
    ["/memory?view=list&status=rejected", "1 rejected"],
    // The timeline without a status is every state side by side.
    ["/memory?view=timeline", "6 memories"],
    ["/memory?view=timeline&status=rejected", "1 rejected"],
  ]
  for (const [address, count] of expected) {
    const { host } = await page(HISTORY, address)
    await kit.until(`the count of ${address}`, () => kit.count(host) === count)
    await kit.reset()
  }
})

test("the picker chooses a state and writes it to the address; To review is the chip, not an option", async () => {
  const { host } = await page(HISTORY, "/memory?view=list")
  await kit.until("the rows", () => kit.rows(host).length === 2)
  const options = await kit.openPicker(host)
  assert.deepEqual(options.map((item) => item.textContent?.trim()).slice(0, 4), ["Confirmed", "Replaced", "Rejected", "Forgotten"], "no dormant memory in this Space, so no Dormant")
  assert.equal(options.some((item) => item.textContent?.trim() === "To review"), false)
  const rejected = options.find((item) => item.textContent?.trim() === "Rejected")
  assert.ok(rejected)
  await kit.click(rejected as unknown as Element)
  assert.equal(new URLSearchParams(location.search).get("status"), "rejected")
  await kit.until("the rejected row", () => kit.texts(host).join() === "The venue is a boat")
  // The state in force is a chip beside the picker; removing it is back to In effect.
  const chip = [...host.querySelectorAll(".x-filterbar .x-picker .x-chip")].find((item) => item.textContent?.includes("Rejected"))
  assert.ok(chip, "no chip for the state in force")
  await kit.click(chip)
  assert.equal(new URLSearchParams(location.search).get("status"), null)
  // The chip with the count is the filter To review, once.
  const review = [...host.querySelectorAll(".x-filterbar button")].filter((item) => item.textContent?.includes("To review"))
  assert.equal(review.length, 1)
  await kit.click(review[0] as unknown as Element)
  assert.equal(new URLSearchParams(location.search).get("status"), "candidate")
  await kit.until("the row to review", () => kit.texts(host).join() === "The venue may move")
  assert.equal(host.querySelector(".x-filterbar .x-picker .x-chip"), null, "no second control says To review")
})

test("a status with nothing in it says so, without offering to clear filters that are not set", async () => {
  const { host } = await page(HISTORY.filter((item) => item.status !== "rejected"), "/memory?view=list&status=rejected")
  await kit.until("the note", () => /No memories in this status\./u.test(host.textContent ?? ""))
  assert.equal([...host.querySelectorAll("button")].some((item) => item.textContent?.trim() === "Clear filters"), false)
})

test("a replaced memory opens with what took over, and the newer one with what it replaces", async () => {
  const { host } = await page(HISTORY, "/memory?view=list&status=replaced&open=memory:distill:ent_a:old")
  const panel = () => host.querySelector('[data-testid="inspector"]') as unknown as HTMLElement | null
  await kit.until("the open memory", () => /The launch is on Monday/u.test(panel()?.textContent ?? "") && /Replaced by/iu.test(panel()?.textContent ?? ""))
  const link = [...(panel()?.querySelectorAll("a.x-mem-link") ?? [])].find((item) => item.textContent?.includes("The launch is on Friday"))
  assert.ok(link, "no link to the memory that took over")
  assert.match(link.getAttribute("href") ?? "", /open=memory%3Adistill%3Aent_a%3Anew|open=memory:distill:ent_a:new/u)
  await kit.click(link)
  await kit.until("the newer memory", () => /Replaces/iu.test(panel()?.textContent ?? "") && /The launch is on Wednesday/u.test(panel()?.textContent ?? ""))
})

test("above 100 replaced memories the list pages on its own", async () => {
  const { host } = await page([...HISTORY, ...many(130, "s", "superseded", 100)], "/memory?view=list&status=replaced")
  await kit.until("the first page", () => settled(host) && kit.rows(host).length === 100)
  const foot = host.querySelector(".x-mem-foot") as unknown as HTMLElement
  assert.equal((foot.querySelector('[data-testid="loaded"]')?.textContent ?? "").length > 0, true)
  await kit.click(kit.button(foot, "Load more"))
  // A long list draws only the rows near the window: the foot says that the end was read.
  await kit.until("the rest", () => [...foot.querySelectorAll("button")].length === 0 && (foot.querySelector('[data-testid="loaded"]')?.textContent ?? "") === "")
  assert.ok(kit.rows(host).length > 100)
})

test("a failed read is an error with Retry, not an empty Space", async () => {
  const { host, failing } = await page(HISTORY, "/memory?view=list", undefined, (backend) => { backend.failing.add("default") })
  await kit.until("the error", () => /Memories could not be loaded/u.test(host.textContent ?? ""))
  assert.doesNotMatch(host.textContent ?? "", /No memories yet/u)
  assert.equal(kit.rows(host).length, 0)
  failing.delete("default")
  await kit.click(kit.button(host, "Retry"))
  await kit.until("the rows", () => kit.rows(host).length === 2)
  assert.doesNotMatch(host.textContent ?? "", /could not be loaded/u)
})

test("a history list that cannot be read is an error with Retry under its status, a dash in the bar, and nothing elsewhere", async () => {
  const { host, failing } = await page(HISTORY, "/memory?view=list&status=rejected", undefined, (backend) => { backend.failing.add("rejected") })
  await kit.until("the error", () => /Memories could not be loaded/u.test(host.textContent ?? ""))
  assert.equal(host.querySelector('[aria-busy="true"]'), null, "not a skeleton for ever")
  assert.doesNotMatch(host.textContent ?? "", /No memories in this status/u)
  assert.equal(kit.count(host), "–")
  // The lists that were read stay: In effect is whole and says nothing about the other list.
  await kit.go("/memory?view=list")
  await kit.until("the rows in effect", () => kit.rows(host).length === 2)
  assert.equal(kit.count(host), "2 in effect")
  assert.equal(host.querySelector(".x-mem-unread"), null)
  await kit.go("/memory?view=list&status=rejected")
  await kit.until("the error again", () => /Memories could not be loaded/u.test(host.textContent ?? ""))
  failing.delete("rejected")
  await kit.click(kit.button(host, "Retry"))
  await kit.until("the rejected row", () => kit.texts(host).join() === "The venue is a boat")
  assert.equal(kit.count(host), "1 rejected")
})

test("where part of a status could be read, its rows stay under one line that says so, with Retry", async () => {
  // A replaced value is in the default list (confirmed, with an end date) or among the closed ones.
  const ended = row("distill:ent_a:ended", "confirmed", "The launch is on Tuesday", 3, { valid_to: "2026-11-02T00:00:00Z" })
  const { host, failing } = await page([...HISTORY, ended], "/memory?view=list&status=replaced", undefined, (backend) => { backend.failing.add("superseded") })
  await kit.until("the row that was read", () => kit.texts(host).join() === "The launch is on Tuesday")
  const line = () => host.querySelector(".x-mem-unread") as unknown as HTMLElement | null
  assert.match(line()?.textContent ?? "", /Some memories could not be loaded\./u)
  assert.equal(line()?.getAttribute("role"), "alert")
  assert.equal(kit.count(host), "–", "not a count of what happened to be read")
  failing.delete("superseded")
  await kit.click(kit.button(line() as HTMLElement, "Retry"))
  await kit.until("every replaced row", () => kit.rows(host).length === 3)
  assert.equal(line(), null)
  assert.equal(kit.count(host), "3 replaced")
})

test("a session that may not read forgotten memories is told so, not that there are none", async () => {
  const backend = kit.engine(HISTORY, { capabilities: ["knowledge:read"] })
  const host = await kit.mount(backend.api, "/memory?status=forgotten")
  await kit.until("the note", () => /This session cannot read forgotten memories/u.test(host.textContent ?? ""))
  assert.doesNotMatch(host.textContent ?? "", /No memories in this status/u)
  assert.equal(kit.count(host), "–")
  assert.equal(backend.calls.some((call) => call.search.includes("status=forgotten")), false, "a request the session is known not to be allowed is not sent")
})

test("the forgotten memories are counted in the bar, hidden until shown, and named by how they were forgotten", async () => {
  const gone = [
    row("distill:ent_a:g1", "confirmed", "The door code is 4412", 7, { forgotten_at: "2026-11-05T00:00:00Z" }),
    row("mem_g2", "confirmed", "Prefers the night train", 8, { forgotten_at: "2026-11-06T00:00:00Z" }),
  ]
  const { host } = await page([...HISTORY, ...gone], "/memory?status=forgotten")
  await kit.until("the forgotten rows", () => host.querySelectorAll(".x-mem-fg-table tbody tr").length === 2)
  assert.equal(kit.count(host), "2 forgotten")
  assert.doesNotMatch(host.textContent ?? "", /door code|night train/u)
  assert.match(host.textContent ?? "", /Forgotten directly/u)
  assert.doesNotMatch(host.textContent ?? "", /in the console/u, "the API forgets too")
  assert.deepEqual([...host.querySelectorAll(".x-mem-fg-table th")].map((head) => head.textContent?.trim()).slice(0, 3), ["Memory", "How", "Forgotten"])
  // The keys of the other views do nothing here, so the foot names none.
  assert.equal(host.querySelector(".x-mem-hints"), null)
  // The field narrows the rows by their text; the count stays the count of what is forgotten.
  await kit.type(host.querySelector(".x-filterbar input") as unknown as Element, "train")
  await kit.until("the narrowed rows", () => host.querySelectorAll(".x-mem-fg-table tbody tr").length === 1)
  assert.equal(kit.count(host), "2 forgotten")
})

test("an empty Space says how memories come to be; an account with no Space says that; a reading list shows neither", async () => {
  const empty = await page([], "/memory")
  await kit.until("the empty note", () => /No memories yet\./u.test(empty.host.textContent ?? ""))
  assert.equal((empty.host.querySelector(".x-pagebar-count")?.textContent ?? "").trim(), "0 in effect")
  await kit.reset()
  const none = await page([], "/memory", { space: undefined, spaces: "none" })
  await kit.until("the no-Space note", () => /No Space yet/u.test(none.host.textContent ?? ""))
  assert.equal(kit.button(none.host, "Add memory").disabled, true)
  assert.equal((none.host.querySelector(".x-pagebar-count")?.textContent ?? "").trim(), "–")
  await kit.reset()
  const reading = await page(HISTORY, "/memory?view=list", { space: undefined, spaces: "reading" })
  assert.doesNotMatch(reading.host.textContent ?? "", /No memories|No Space/u)
  assert.equal((reading.host.querySelector(".x-pagebar-count")?.textContent ?? "").trim(), "–", "unknown is a dash, never 0")
  // The primary action holds its place from the first frame.
  assert.equal(kit.button(reading.host, "Add memory").disabled, true)
})

test("a viewer of the Space reads the memories and is told why nothing can be added", async () => {
  const { host, calls } = await page(HISTORY, "/memory?view=list&open=memory:new", { space: { ...SPACE, access_role: "viewer" } })
  await kit.until("the rows", () => kit.rows(host).length === 2)
  const add = kit.button(host, "Add memory")
  assert.equal(add.disabled, true)
  // The reason is text beside the button, named as its description: a title is not shown to touch or to the keyboard.
  const reason = host.querySelector(`#${add.getAttribute("aria-describedby") ?? "none"}`)
  assert.match(reason?.textContent ?? "", /Read-only/u)
  assert.equal(add.getAttribute("title"), null)
  // The form is not drawn by any route to it, so nothing can be sent that would be refused.
  assert.equal(host.querySelector("textarea"), null)
  assert.equal(calls.some((call) => call.method === "POST"), false)
})

test("the timeline opens a memory in the inspector instead of unfolding it in place", async () => {
  const { host } = await page(HISTORY, "/memory?view=timeline")
  await kit.until("the lanes", () => host.querySelector("a.ml-lane-head") !== null)
  const head = host.querySelector("a.ml-lane-head") as unknown as HTMLAnchorElement
  assert.match(head.getAttribute("href") ?? "", /open=memory/u)
  await kit.click(head)
  assert.match(new URLSearchParams(location.search).get("open") ?? "", /^memory:/u)
  assert.equal(new URLSearchParams(location.search).get("view"), "timeline")
})

test("the timeline has no filter and no count of its own: the page's status drives it, in the page's words", async () => {
  const { host } = await page(HISTORY, "/memory?view=timeline")
  await kit.until("the lanes", () => host.querySelectorAll(".ml-lane").length === 6)
  const timeline = host.querySelector(".x-mem-timeline") as unknown as HTMLElement
  assert.equal(timeline.querySelector(".ml-state"), null, "no second set of state chips")
  assert.equal(timeline.querySelector('[aria-pressed], [aria-expanded="false"].help, .lx-title-row'), null, "no legend switch")
  // One name for the state: To review, as on the chip above.
  assert.match(timeline.querySelector('.ml-lane[data-state="candidate"]')?.textContent ?? "", /To review/u)
  assert.doesNotMatch(timeline.textContent ?? "", /Candidate/u)
  // The numbers of the view stand once, in the bar.
  assert.equal(kit.count(host), "6 memories")
  assert.doesNotMatch(timeline.textContent ?? "", /\b6\b/u)
  // No key of the list acts on a lane, so the foot names none.
  assert.equal(host.querySelector(".x-mem-hints"), null)
  await kit.pick(host, "Rejected")
  await kit.until("the rejected lane alone", () => host.querySelectorAll(".ml-lane").length === 1)
  assert.equal(host.querySelector(".ml-lane")?.getAttribute("data-state"), "rejected")
  assert.equal(kit.count(host), "1 rejected")
})

test("the timeline counts what is not read to its end as a lower bound, and Load more reads on through every list", async () => {
  const { host, calls } = await page([...many(120, "m", "confirmed", 500), ...many(130, "s", "superseded", 100)], "/memory?view=timeline")
  await kit.until("the count", () => kit.count(host) === "200+ memories")
  const foot = host.querySelector(".x-mem-foot") as unknown as HTMLElement
  const lists = () => calls.filter((call) => call.path === "/v2/memories" && new URLSearchParams(call.search).has("cursor")).map((call) => new URLSearchParams(call.search).get("status") ?? "default")
  await kit.click(kit.button(foot, "Load more"))
  await kit.until("the default list read on", () => kit.count(host) === "220+ memories")
  await kit.click(kit.button(foot, "Load more"))
  await kit.until("the closed ones read on", () => kit.count(host) === "250 memories")
  assert.deepEqual(lists(), ["default", "superseded"])
  assert.equal([...foot.querySelectorAll("button")].length, 0)
})

test("the inspector names the memory by its kind and dates it once", async () => {
  const { host } = await page(HISTORY, "/memory?view=list&open=memory:distill:ent_a:plain")
  const panel = () => host.querySelector('[data-testid="inspector"]') as unknown as HTMLElement | null
  await kit.until("the open memory", () => /The team has six people/u.test(panel()?.textContent ?? ""))
  assert.equal(panel()?.querySelector("h2")?.textContent, "Fact")
  assert.equal(panel()?.querySelector(".x-crumb"), null, "the kind is the name, not a crumb beside the word Memory")
  const state = panel()?.querySelector(".x-mem-state") as unknown as HTMLElement
  assert.match(state.textContent ?? "", /^In effect/u)
  // A date and a time, not an age: the minute is the same in every time zone.
  assert.match(state.querySelector("time")?.textContent ?? "", /^Nov \d{1,2},(?: 2026,)? \d\d:10$/u)
  assert.doesNotMatch(panel()?.textContent ?? "", /Since|ago/u)
  // One event is that date: no History section repeats it.
  assert.doesNotMatch(panel()?.textContent ?? "", /History/iu)
})

test("Next keeps the inspector and the focus on the button, so it can be pressed again", async () => {
  const { host } = await page([...HISTORY, row("distill:ent_a:third", "confirmed", "The office is in Porto", 4)], "/memory?view=list&open=memory:distill:ent_a:new")
  const panel = () => host.querySelector('[data-testid="inspector"]') as unknown as HTMLElement | null
  await kit.until("the first memory", () => /The launch is on Friday/u.test(panel()?.querySelector(".x-mem-text")?.textContent ?? ""))
  const before = panel()
  const next = before?.querySelector('button[aria-label="Next"]') as unknown as HTMLButtonElement
  next.focus()
  await kit.click(next)
  await kit.until("the second memory", () => /The team has six people/u.test(panel()?.querySelector(".x-mem-text")?.textContent ?? ""))
  assert.equal(panel(), before, "the same inspector, not a new one")
  assert.equal(document.activeElement, next as unknown as Element)
  await kit.click(next)
  await kit.until("the third memory", () => /The office is in Porto/u.test(panel()?.querySelector(".x-mem-text")?.textContent ?? ""))
  assert.equal(document.activeElement, next as unknown as Element)
})

test("a lane of the timeline says when the memory was last served once, among its events", async () => {
  const { host } = await page([row("distill:ent_a:served", "confirmed", "The team has six people", 10, { served: { last_served_at: "2026-11-20T10:00:00Z" } })], "/memory?view=timeline")
  await kit.until("the lane", () => host.querySelectorAll(".ml-lane").length === 1)
  const said = (host.querySelector(".ml-lane-detail")?.textContent ?? "").match(/Last served/giu) ?? []
  assert.equal(said.length, 1)
})

test("a link to a memory past the first page opens it, read once by its id", async () => {
  const { host, calls } = await page(many(340, "fact", "confirmed"), "/memory?view=list&open=memory:fact3")
  const panel = () => host.querySelector('[data-testid="inspector"]')
  await kit.until("the linked memory", () => /fact number 3(?!\d)/u.test(panel()?.textContent ?? ""))
  assert.equal(calls.filter((call) => call.path === "/v2/memories/fact3").length, 1)
})

test("a link to a memory that cannot be read says so and offers no decision", async () => {
  const { host } = await page(HISTORY, "/memory?view=list&open=memory:gone")
  const panel = () => host.querySelector('[data-testid="inspector"]')
  await kit.until("the answer", () => /This memory does not exist or was forgotten/u.test(panel()?.textContent ?? ""))
  const offered = [...(panel()?.querySelectorAll("button") ?? [])].map((item) => item.textContent?.trim())
  for (const label of ["Confirm", "Reject", "Correct", "Forget"]) assert.equal(offered.includes(label), false, label)
})
