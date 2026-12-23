import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"

import { many, memoryKit, row, type Kit, type Language } from "./memory-dom-kit.ts"

// The Memory page's filters and counts. No read returns a total: the bar says `100+ in effect` and the foot
// `100 loaded` until the list is read to its end, then the exact count and no foot count. A text filter asks the server
// while the list is not read to its end and narrows the loaded rows when it is; `+ Source` narrows the loaded rows by
// their origin and is not offered where the engine reports none.

let kit: Kit
before(async () => { kit = await memoryKit("memory-search-foot-dom") })
after(async () => { await kit.close() })
beforeEach(async () => { await kit.reset() })

const FEW = [
  row("mem_1", "confirmed", "Prefers tabs over spaces", 3),
  row("mem_2", "confirmed", "Lives in Lisbon", 2),
  row("mem_3", "confirmed", "Dinner is at seven", 1),
]
const count = (host: HTMLElement): string => (host.querySelector(".x-pagebar-count")?.textContent ?? "").trim()
const loaded = (host: HTMLElement): string => (host.querySelector('.x-mem-foot [data-testid="loaded"]')?.textContent ?? "").trim()
const field = (host: HTMLElement): HTMLElement => host.querySelector('.x-filterbar input') as unknown as HTMLElement
const asked = (calls: ReturnType<Kit["engine"]>["calls"]) => calls.filter((call) => call.method === "GET" && call.path === "/v2/memories" && call.search.includes("space_id")).map((call) => new URLSearchParams(call.search))

async function page(rows: Parameters<Kit["engine"]>[0], address = "/memory?view=list", language: Language = "en") {
  const backend = kit.engine(rows)
  const host = await kit.mount(backend.api, address, { language })
  await kit.until("the page", () => count(host) !== "–" && host.querySelector('[aria-busy="true"]') === null)
  return { host, ...backend }
}

test("a Space read to its end: the exact count, no foot count, and the filter narrows the rows without asking the server", async () => {
  const { host, calls } = await page(FEW)
  assert.equal(count(host), "3 in effect")
  assert.equal(loaded(host), "")
  assert.equal([...host.querySelectorAll(".x-mem-foot button")].length, 0, "no Load more")
  const before = asked(calls).length
  await kit.type(field(host), "tabs")
  await kit.until("the narrowed rows", () => kit.texts(host).length === 1)
  assert.deepEqual(kit.texts(host), ["Prefers tabs over spaces"])
  assert.equal(new URLSearchParams(location.search).get("q"), "tabs")
  await kit.pause(400)
  assert.equal(asked(calls).length, before, "nothing was asked of the server")
  assert.equal(count(host), "3 in effect", "the count of the Space does not follow the filter")
})

test("a filter that matches nothing says so and offers to clear it", async () => {
  const { host } = await page(FEW, "/memory?view=list&q=zebra")
  await kit.until("the note", () => /No memories match\./u.test(host.textContent ?? ""))
  assert.equal(kit.rows(host).length, 0)
  await kit.click(kit.button(host, "Clear filters"))
  await kit.until("the rows", () => kit.rows(host).length === 3)
  assert.equal(location.search.includes("q="), false)
})

test("above 100 memories the count is a lower bound until Load more reads the end", async () => {
  const { host } = await page(many(150, "m", "confirmed"))
  assert.equal(count(host), "100+ in effect")
  assert.equal(loaded(host), "100 loaded")
  assert.equal(kit.rows(host).length, 100)
  await kit.click(kit.button(host.querySelector(".x-mem-foot") as unknown as HTMLElement, "Load more"))
  // A long list draws only the rows near the window: the count says that the end was read.
  await kit.until("the rest", () => count(host) === "150 in effect")
  assert.ok(kit.rows(host).length > 100)
  assert.equal(count(host), "150 in effect")
  assert.equal(loaded(host), "")
  assert.equal([...host.querySelectorAll(".x-mem-foot button")].length, 0)
})

test("a text filter over a list not read to its end asks the server, and finds what is not loaded", async () => {
  // The oldest memory is beyond the first page of 100.
  const { host, calls } = await page([...many(120, "m", "confirmed", 10), row("mem_old", "confirmed", "The zebra crossing is closed", 1)])
  assert.equal(kit.texts(host).includes("The zebra crossing is closed"), false)
  await kit.type(field(host), "zebra")
  await kit.until("the found row", () => kit.texts(host).length === 1 && kit.texts(host)[0] === "The zebra crossing is closed")
  assert.ok(asked(calls).some((query) => query.get("q") === "zebra" && query.get("space_id") === "spc_1"), "the server was asked for the word")
})

test("Source is a group of the one picker only where memories say where they came from, and narrows the loaded rows by origin", async () => {
  const plain = await page(FEW)
  const groups = () => [...document.querySelectorAll('[role="menu"] [role="group"]')].map((group) => group.getAttribute("aria-label"))
  await kit.openPicker(plain.host)
  assert.deepEqual(groups(), ["State", "Kind"])
  assert.equal([...plain.host.querySelectorAll(".x-filterbar .x-picker")].length, 1, "one control however many filters")
  await kit.reset()
  const mixed = await page([
    row("mem_a", "confirmed", "Said in a conversation", 3, { origin: "conversation" }),
    row("mem_b", "confirmed", "Added by hand", 2, { origin: "direct" }),
    row("distill:ent_a:c", "confirmed", "Read in a file", 1, { origin: "document", source_ids: ["ent_a"] }),
  ])
  await kit.openPicker(mixed.host)
  assert.deepEqual(groups(), ["State", "Kind", "Source"])
  await kit.press("Escape", document.activeElement as unknown as Element)
  await kit.pick(mixed.host, "From conversations")
  await kit.until("the narrowed rows", () => kit.texts(mixed.host).length === 1)
  assert.deepEqual(kit.texts(mixed.host), ["Said in a conversation"])
  assert.equal(new URLSearchParams(location.search).get("source"), "conversations")
  assert.equal(asked(mixed.calls).some((query) => query.has("source") || query.has("origin")), false, "the origin is not a server filter")
  // The filter in force is a chip that removes it.
  const chip = [...mixed.host.querySelectorAll(".x-filterbar .x-picker .x-chip")].find((item) => item.textContent?.includes("From conversations"))
  assert.ok(chip, "no chip for the source in force")
  await kit.click(chip)
  await kit.until("every row again", () => kit.texts(mixed.host).length === 3)
})

test("the default list is the memories in effect: the ones to review are counted and listed under their chip", async () => {
  const { host } = await page([...FEW, row("mem_4", "candidate", "May move to Porto", 4), row("mem_5", "candidate", "Likes the night train", 5)])
  assert.equal(count(host), "3 in effect")
  assert.deepEqual(kit.texts(host), ["Prefers tabs over spaces", "Lives in Lisbon", "Dinner is at seven"])
  await kit.go("/memory")
  // The graph draws the same rows: its list beside it holds no memory to review.
  await kit.until("the list beside the graph", () => host.querySelector(".x-mem-rail") !== null && kit.rows(host).length === 3)
  assert.equal(host.querySelector('.x-mem-rail [data-state="candidate"]'), null)
  await kit.go("/memory?status=candidate")
  await kit.until("the rows to review", () => kit.texts(host).length === 2)
  assert.equal(count(host), "2 to review")
})

test("a phone opens the list, and the graph when it is asked for", async () => {
  const narrow = { matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }
  const wide = globalThis.matchMedia
  Object.defineProperty(globalThis, "matchMedia", { value: (query: string) => (query.includes("767") ? narrow : wide(query)), configurable: true, writable: true })
  try {
    const { host } = await page(FEW, "/memory")
    assert.equal(host.querySelector(".x-mem-graph"), null)
    assert.deepEqual(kit.texts(host), ["Prefers tabs over spaces", "Lives in Lisbon", "Dinner is at seven"])
    assert.equal(host.querySelector('.x-mem-seg [data-option="list"]')?.getAttribute("aria-checked"), "true")
    await kit.click(host.querySelector('.x-mem-seg [data-option="graph"]') as unknown as Element)
    assert.equal(new URLSearchParams(location.search).get("view"), "graph")
    await kit.until("the graph alone", () => host.querySelector('.x-mem-body[data-only="graph"] .x-mem-graph') !== null)
    assert.equal(host.querySelector(".x-mem-rail"), null)
  } finally {
    Object.defineProperty(globalThis, "matchMedia", { value: wide, configurable: true, writable: true })
  }
})

test("the count is written in Chinese and Spanish too", async () => {
  const zh = await page(FEW, "/memory?view=list", "zh")
  assert.equal(count(zh.host), "3 条生效中")
  await kit.reset()
  const es = await page([FEW[0]!], "/memory?view=list", "es")
  assert.equal(count(es.host), "1 vigente")
  await kit.reset()
  const review = await page([row("mem_4", "candidate", "May move to Porto", 4), row("mem_5", "candidate", "Likes the night train", 5)], "/memory?status=candidate", "zh")
  assert.equal(count(review.host), "2 条待审核")
  await kit.reset()
  const revisar = await page([row("mem_4", "candidate", "May move to Porto", 4)], "/memory?status=candidate", "es")
  assert.equal(count(revisar.host), "1 por revisar")
})

test("the Kind group offers the kinds of the memories in hand too, so that every row can be filtered by its own", async () => {
  const { host } = await page([...FEW, row("mem_o", "confirmed", "39 of 41 parcels left on the first day", 9, { kind: "outcome" })])
  const options = await kit.openPicker(host)
  assert.ok(options.some((item) => item.textContent?.trim() === "Outcome"), "no option for a kind that a row shows")
  await kit.click(options.find((item) => item.textContent?.trim() === "Outcome") as unknown as Element)
  await kit.until("the one outcome", () => kit.texts(host).join() === "39 of 41 parcels left on the first day")
  assert.equal(new URLSearchParams(location.search).get("kind"), "outcome")
})
