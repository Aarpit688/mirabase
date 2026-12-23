import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"

import { many, memoryKit, row, type Call, type Kit } from "./memory-dom-kit.ts"

// What the lists say after a decision in a Space of more than a page: each list is read again from its start, as far
// as it was held; a read that was on its way for the old list is dropped, so no page is skipped; a list that cannot
// be read again is said, and the others are read all the same.

let kit: Kit
before(async () => { kit = await memoryKit("memory-refresh-dom") })
after(async () => { await kit.close() })
beforeEach(async () => { await kit.reset() })

const reads = (calls: readonly Call[], status: string | null) => calls
  .filter((call) => call.method === "GET" && call.path === "/v2/memories" && call.search.includes("space_id"))
  .map((call) => new URLSearchParams(call.search))
  .filter((query) => query.get("status") === status)
const foot = (host: HTMLElement) => host.querySelector(".x-mem-foot") as unknown as HTMLElement

async function page(rows: Parameters<Kit["engine"]>[0], address: string) {
  const backend = kit.engine(rows)
  const host = await kit.mount(backend.api, address)
  await kit.until("the page", () => kit.count(host) !== "–" && host.querySelector('[aria-busy="true"]') === null)
  await kit.pause(120)
  return { host, ...backend }
}
async function decide(host: HTMLElement, key: string): Promise<void> {
  const line = kit.rows(host)[0] as HTMLElement
  await kit.click(line.querySelector(".x-row-link") as unknown as Element)
  await kit.until("the open memory", () => host.querySelector('[data-testid="inspector"] button[data-verb]') !== null)
  await kit.press(key)
  await kit.until("the settled row", () => kit.rows(host)[0]?.dataset["mark"] === "settled")
  await kit.held.flushHeld()
}

test("rejecting an old memory with 150 rejected ones loaded counts 151: the list is read again from its start, as far as it was held", async () => {
  // The candidate is older than every rejected memory: one page merged into the rest would leave it out.
  const { host, calls } = await page([...many(150, "r", "rejected", 100), row("distill:ent_a:old", "candidate", "The venue may move", 1)], "/memory?view=list&status=rejected")
  assert.equal(kit.count(host), "100+ rejected")
  await kit.click(kit.button(foot(host), "Load more"))
  await kit.until("the end of the list", () => kit.count(host) === "150 rejected")
  await kit.go("/memory?status=candidate")
  await kit.until("the row to review", () => kit.texts(host).join() === "The venue may move")
  const before = reads(calls, "rejected").length
  await decide(host, "n")
  await kit.until("nothing left to review", () => kit.rows(host).length === 0)
  await kit.go("/memory?view=list&status=rejected")
  await kit.until("the count", () => kit.count(host) === "151 rejected")
  // Two pages were held, so two are read: the start and the page after it.
  assert.deepEqual(reads(calls, "rejected").slice(before).map((query) => query.get("cursor")), [null, "100"])
  assert.equal(foot(host).querySelector("button"), null, "read to its end")
})

test("a reading again drops a Load more that was on its way: no page is skipped, and the list can be read on", async () => {
  const { host, calls, gate } = await page([...many(250, "m", "confirmed", 100), row("distill:ent_a:new", "candidate", "The venue may move", 9000)], "/memory?view=list")
  // The first page of 100 holds the memory to review, which is not in effect.
  assert.equal(kit.count(host), "99+ in effect")
  let release: () => void = () => undefined
  const waiting = new Promise<void>((resolve) => { release = resolve })
  gate.wait = (call) => (new URLSearchParams(call.search).get("cursor") === "100" ? waiting : undefined)
  await kit.click(kit.button(foot(host), "Load more"))
  await kit.until("the read on its way", () => reads(calls, null).some((query) => query.get("cursor") === "100"))
  delete gate.wait
  // A decision elsewhere on the page: the default list is read again from its start while the next page waits.
  await kit.go("/memory?status=candidate")
  await kit.until("the row to review", () => kit.texts(host).join() === "The venue may move")
  await decide(host, "y")
  await kit.until("nothing left to review", () => kit.rows(host).length === 0)
  await kit.go("/memory?view=list")
  await kit.until("the confirmed memory in the list", () => kit.texts(host)[0] === "The venue may move")
  release()
  await kit.pause(200)
  // The late page belongs to the list as it was: written in, it would stand after a first page that has moved by one.
  assert.equal(kit.count(host), "100+ in effect")
  await kit.until("Load more usable again", () => kit.button(foot(host), "Load more").getAttribute("aria-disabled") !== "true")
  await kit.click(kit.button(foot(host), "Load more"))
  await kit.until("the second page", () => kit.count(host) === "200+ in effect")
  await kit.click(kit.button(foot(host), "Load more"))
  await kit.until("the end", () => kit.count(host) === "251 in effect")
})

test("after a decision, a list that cannot be read again is said under its status; the others are read and say the decision", async () => {
  const { host, failing } = await page([
    row("distill:ent_a:keep", "confirmed", "The team has six people", 10),
    row("distill:ent_a:no", "rejected", "The venue is a boat", 20),
    row("distill:ent_a:new", "candidate", "The venue may move", 30),
  ], "/memory?status=candidate")
  failing.add("rejected")
  await decide(host, "n")
  // The default list was read: the candidate has left it, although the list it moved to could not be read.
  await kit.until("nothing left to review", () => kit.rows(host).length === 0)
  assert.equal(kit.count(host), "0 to review")
  assert.equal(host.querySelector(".x-mem-unread"), null, "this status reads nothing from the list that failed")
  await kit.go("/memory?view=list&status=rejected")
  // What was held of the list stays, is not called complete, and can be asked for again.
  await kit.until("the held row", () => kit.texts(host).join() === "The venue is a boat")
  assert.match(host.querySelector(".x-mem-unread")?.textContent ?? "", /Some memories could not be loaded\./u)
  assert.equal(kit.count(host), "–")
  failing.delete("rejected")
  await kit.click(kit.button(host.querySelector(".x-mem-unread") as unknown as HTMLElement, "Retry"))
  await kit.until("both rejected rows", () => kit.rows(host).length === 2)
  assert.equal(kit.count(host), "2 rejected")
  assert.equal(host.querySelector(".x-mem-unread"), null)
})

test("a decision whose lists could not be read again stays marked as decided, and offers no second one", async () => {
  const { host, calls, failing } = await page([
    row("distill:ent_a:new", "candidate", "The venue may move", 30),
    row("distill:ent_a:keep", "confirmed", "The team has six people", 10),
  ], "/memory?status=candidate")
  failing.add("default")
  await decide(host, "y")
  await kit.until("the line that says so", () => host.querySelector(".x-mem-unread") !== null)
  // The row is what the page last read, and the page knows it was confirmed since: it does not offer it again.
  assert.equal(kit.rows(host)[0]?.dataset["mark"], "settled")
  assert.equal(host.querySelector('[data-testid="inspector"] button[data-verb="confirm"]'), null)
  await kit.press("n")
  await kit.held.flushHeld()
  assert.equal(calls.filter((call) => call.path.endsWith("/review")).length, 1)
  failing.delete("default")
  await kit.click(kit.button(host.querySelector(".x-mem-unread") as unknown as HTMLElement, "Retry"))
  await kit.until("nothing left to review", () => kit.rows(host).length === 0)
})
