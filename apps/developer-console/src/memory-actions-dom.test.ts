import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"

import { memoryKit, row, type Call, type Kit } from "./memory-dom-kit.ts"

// Deciding on memories on the Memory page: real keys and clicks, real requests to a fake engine. Confirm, Reject and
// Correct are held (nothing is sent until the hold ends, the row stays and says what was decided, the focus moves on);
// once sent or refused the lists are read again and say it themselves; Forget asks first; Add memory sends the chosen
// kind; a session that may not decide is offered no decision; a key acts only on what the person chose.

let kit: Kit
before(async () => { kit = await memoryKit("memory-actions-dom") })
after(async () => { await kit.close() })
beforeEach(async () => { await kit.reset() })

const ROWS = [
  row("distill:ent_a:one", "candidate", "The venue may move", 30, { source_ids: ["ent_a"] }),
  row("distill:ent_a:two", "candidate", "The launch is on Friday", 20, { source_ids: ["ent_a"] }),
  row("distill:ent_a:three", "candidate", "Six people are on the team", 10, { source_ids: ["ent_a"] }),
  row("distill:ent_a:kept", "confirmed", "The budget is 40,000", 5, { source_ids: ["ent_a"] }),
]
const reviews = (calls: readonly Call[]) => calls.filter((call) => call.method === "POST" && call.path.endsWith("/review"))
/** The reads of the memory lists from their start, as a refresh after a decision makes them. */
const listReads = (calls: readonly Call[]) => calls.filter((call) => call.method === "GET" && call.path === "/v2/memories" && call.search.includes("space_id") && !new URLSearchParams(call.search).has("cursor")).length
const hints = (host: HTMLElement): string => (host.querySelector(".x-mem-hints")?.textContent ?? "").replace(/\s+/gu, " ").trim()

async function listed(address: string, options?: Parameters<Kit["engine"]>[1]) {
  const backend = kit.engine(ROWS, options)
  const host = await kit.mount(backend.api, address)
  await kit.until("the rows", () => kit.rows(host).length > 0)
  // The behaviour of the verbs is read with the page: a key pressed before it has arrived does nothing.
  await kit.until("the verbs", () => host.querySelector("tbody tr[data-row]") !== null)
  await kit.pause(120)
  return { host, ...backend }
}
const focusRow = async (host: HTMLElement, at: number): Promise<HTMLElement> => {
  const line = kit.rows(host)[at]
  assert.ok(line, `no row ${String(at)}`)
  await kit.click(line)
  line.focus()
  return line
}

test("To review is always the list, whatever view the address asks for", async () => {
  const { host } = await listed("/memory?status=candidate&view=graph")
  assert.notEqual(host.querySelector(".x-mem-table"), null)
  assert.equal(host.querySelector(".x-mem-graph"), null)
  assert.deepEqual(kit.texts(host), ["The venue may move", "The launch is on Friday", "Six people are on the team"])
  // The view is one choice of three, as a radio group; the other two do not apply to the rows to review.
  const group = host.querySelector('.x-mem-seg[role="radiogroup"]') as unknown as HTMLElement
  assert.equal(group.getAttribute("aria-disabled"), "true")
  const views = [...group.querySelectorAll('[role="radio"]')] as unknown as HTMLButtonElement[]
  assert.deepEqual(views.map((item) => [item.dataset["option"], item.getAttribute("aria-checked")]), [["graph", "false"], ["list", "true"], ["timeline", "false"]])
  await kit.click(views[2] as unknown as Element)
  assert.equal(new URLSearchParams(location.search).get("view"), "graph", "a view that does not apply is not chosen")
})

test("a letter acts only on a row the person moved to, on ticked rows, or on the open record", async () => {
  const { host, calls } = await listed("/memory?status=candidate")
  // The first row holds the list's tab stop, and nobody chose it.
  await kit.press("y")
  await kit.press("n")
  await kit.pause(150)
  assert.equal(kit.rows(host).some((line) => line.dataset["mark"] !== undefined), false)
  // The foot names the keys that work now: none decides while no row is in hand.
  assert.match(hints(host), /move/u)
  assert.match(hints(host), /open/u)
  assert.doesNotMatch(hints(host), /confirm|reject|correct/u)
  const first = await focusRow(host, 0)
  await kit.until("the hints of a row to review", () => /Y confirm.*N reject.*E correct/u.test(hints(host)))
  await kit.press("y", first)
  await kit.until("the settled row", () => first.dataset["mark"] === "settled")
  await kit.held.flushHeld()
  assert.equal(reviews(calls).length, 1)
})

test("Y holds a confirmation: nothing is sent, the row stays struck through, the focus moves to the next row", async () => {
  const { host, calls } = await listed("/memory?status=candidate")
  const first = await focusRow(host, 0)
  await kit.press("y", first)
  await kit.until("the settled row", () => first.dataset["mark"] === "settled")
  assert.equal(reviews(calls).length, 0, "the call is held, not sent")
  assert.match(first.textContent ?? "", /Confirmed/u)
  assert.match(first.textContent ?? "", /Undo/u)
  await kit.until("the focus on the next row", () => document.activeElement === (kit.rows(host)[1] as unknown as Element))
  await kit.held.flushHeld()
  await kit.until("the request", () => reviews(calls).length === 1)
  assert.deepEqual(reviews(calls).map((call) => [call.path, call.body]), [["/v2/memories/distill%3Aent_a%3Aone/review", { decision: "confirm" }]])
  // Sent, and nothing else is held: the lists are read again, once, and say it themselves.
  await kit.until("the row gone from To review", () => kit.texts(host).length === 2)
  assert.deepEqual(kit.texts(host), ["The launch is on Friday", "Six people are on the team"])
  assert.equal(kit.rows(host).some((line) => line.dataset["mark"] !== undefined), false)
  await kit.go("/memory?view=list")
  await kit.until("the confirmed memory in effect", () => kit.texts(host).includes("The venue may move"))
  assert.equal(kit.count(host), "2 in effect")
})

test("a row whose decision was made offers no further one, by key or by tick, until it is read again", async () => {
  const { host, calls } = await listed("/memory?status=candidate")
  const first = await focusRow(host, 0)
  await kit.press("y", first)
  await kit.until("the settled row", () => first.dataset["mark"] === "settled")
  // Back on the decided row: N would send a second, contradicting decision.
  await focusRow(host, 0)
  await kit.press("n", kit.rows(host)[0] as unknown as Element)
  await kit.pause(150)
  assert.match(kit.rows(host)[0]?.textContent ?? "", /Confirmed/u)
  assert.doesNotMatch(hints(host), /confirm|reject/u)
  const tick = kit.rows(host)[0]?.querySelector('input[type="checkbox"]') as unknown as Element
  await kit.click(tick)
  assert.equal(host.querySelector(".x-selectionbar"), null, "a decided row is not one the verbs act on")
  await kit.held.flushHeld()
  await kit.until("the request", () => reviews(calls).length === 1)
  assert.deepEqual(reviews(calls).map((call) => call.body), [{ decision: "confirm" }])
})

test("a batch that fails halfway is read again: what was decided is decided, the rest is to review, and the failure is said", async () => {
  const { host, calls, failing } = await listed("/memory?status=candidate")
  failing.add("review:distill:ent_a:two")
  for (const tick of [...host.querySelectorAll('tbody input[type="checkbox"]')]) await kit.click(tick)
  const before = listReads(calls)
  await kit.click(host.querySelector('.x-selectionbar button[data-verb="confirm"]') as unknown as Element)
  await kit.until("three settled rows", () => kit.rows(host).filter((line) => line.dataset["mark"] === "settled").length === 3)
  await kit.held.flushHeld()
  // The first was confirmed on the server, the second was refused, the third was never sent.
  await kit.until("the two that are still to review", () => kit.texts(host).join("|") === "The launch is on Friday|Six people are on the team")
  assert.deepEqual(reviews(calls).map((call) => call.path), ["/v2/memories/distill%3Aent_a%3Aone/review", "/v2/memories/distill%3Aent_a%3Atwo/review"])
  assert.equal(kit.rows(host).some((line) => line.dataset["mark"] !== undefined), false)
  assert.ok(listReads(calls) > before, "the lists were read again")
  assert.match(kit.notices.currentNotice()?.text ?? "", /^Could not confirm\. /iu)
})

test("a run of decisions is one reading again, when the last of them is sent", async () => {
  const { host, calls } = await listed("/memory?status=candidate")
  const before = listReads(calls)
  await kit.press("y", await focusRow(host, 0))
  await kit.until("the first settled", () => kit.rows(host)[0]?.dataset["mark"] === "settled")
  // The next decision sends the one before; the list is not read under the person who is still deciding.
  await kit.press("n", await focusRow(host, 1))
  await kit.until("the first request", () => reviews(calls).length === 1)
  await kit.pause(200)
  assert.equal(listReads(calls), before, "nothing is read while a decision is held")
  assert.equal(kit.texts(host).length, 3)
  await kit.held.flushHeld()
  await kit.until("the one row left", () => kit.texts(host).join() === "Six people are on the team")
  // The default list and the two history lists, each once.
  assert.equal(listReads(calls) - before, 3)
})

test("Undo in the row takes the decision back before it is sent", async () => {
  const { host, calls } = await listed("/memory?status=candidate")
  const first = await focusRow(host, 0)
  await kit.press("n", first)
  await kit.until("the settled row", () => first.dataset["mark"] === "settled")
  assert.match(first.textContent ?? "", /Rejected/u)
  await kit.click(kit.button(first, "Undo"))
  await kit.until("the row as before", () => kit.rows(host)[0]?.dataset["mark"] === undefined)
  await kit.held.flushHeld()
  assert.equal(reviews(calls).length, 0)
})

test("Confirm and Reject of several ticked rows are one held call", async () => {
  const { host, calls } = await listed("/memory?status=candidate")
  const ticks = [...host.querySelectorAll('tbody input[type="checkbox"]')] as unknown as HTMLInputElement[]
  await kit.click(ticks[0] as unknown as Element)
  await kit.click(ticks[2] as unknown as Element)
  const bar = host.querySelector(".x-selectionbar") as unknown as HTMLElement
  assert.ok(bar, "no selection bar")
  await kit.click(bar.querySelector('button[data-verb="reject"]') as unknown as Element)
  await kit.until("two settled rows", () => kit.rows(host).filter((line) => line.dataset["mark"] === "settled").length === 2)
  assert.equal(reviews(calls).length, 0, "the calls are held")
  assert.equal(host.querySelector(".x-selectionbar"), null, "the ticks are gone with the decision")
  await kit.held.flushHeld()
  await kit.until("the requests", () => reviews(calls).length === 2)
  assert.deepEqual(reviews(calls).map((call) => call.body), [{ decision: "reject" }, { decision: "reject" }])
  assert.deepEqual(reviews(calls).map((call) => call.path).sort(), ["/v2/memories/distill%3Aent_a%3Aone/review", "/v2/memories/distill%3Aent_a%3Athree/review"])
})

test("Add memory sends the text with the chosen kind and opens what was added", async () => {
  const { host, calls } = await listed("/memory?view=list")
  await kit.click(kit.button(host, "Add memory"))
  assert.equal(new URLSearchParams(location.search).get("open"), "memory:new")
  const field = host.querySelector("#x-mem-new") as unknown as HTMLElement
  assert.ok(field, "no text field")
  await kit.type(field, "Reports go out on Mondays")
  const kinds = [...host.querySelectorAll('.x-mem-kinds [role="radio"]')] as unknown as HTMLElement[]
  assert.deepEqual(kinds.map((item) => item.getAttribute("aria-checked")), ["false", "true", "false"], "Decision is the default")
  await kit.click(kinds[0] as unknown as Element)
  await kit.click(host.querySelector('.x-mem-form-foot button[data-primary="true"]') as unknown as Element)
  await kit.until("the request", () => calls.some((call) => call.method === "POST" && call.path === "/v2/memories"))
  assert.deepEqual(calls.find((call) => call.method === "POST" && call.path === "/v2/memories")?.body, { space_id: "spc_1", scope: "project", text: "Reports go out on Mondays", kind: "preference" })
  await kit.until("the new memory open", () => /^memory:mem_new/u.test(new URLSearchParams(location.search).get("open") ?? ""))
  await kit.until("the new row", () => kit.texts(host).includes("Reports go out on Mondays"))
})

test("Forget asks first and removes the row only after the answer", async () => {
  const { host, calls } = await listed("/memory?view=list")
  const last = await focusRow(host, 0)
  await kit.press("Delete", last)
  await kit.until("the question", () => /Forget this memory\?/u.test(host.textContent ?? ""))
  assert.equal(calls.filter((call) => call.method === "DELETE").length, 0)
  const ask = host.querySelector(".x-mem-ask") as unknown as HTMLElement
  // The confirming button is armed a moment after it appears, against a double press.
  await kit.pause(450)
  await kit.click(kit.button(ask, "Forget"))
  await kit.until("the request", () => calls.some((call) => call.method === "DELETE"))
  assert.equal(calls.find((call) => call.method === "DELETE")?.path, "/v2/memories/distill%3Aent_a%3Akept")
  await kit.until("the row gone", () => !kit.texts(host).includes("The budget is 40,000"))
})

const KEPT = ["one", "two", "three", "four"].map((name, at) => row(`distill:ent_a:${name}`, "confirmed", `Memory ${name}`, 40 - at * 10, { source_ids: ["ent_a"] }))
const deletes = (calls: readonly Call[]) => calls.filter((call) => call.method === "DELETE").map((call) => decodeURIComponent(call.path.split("/").at(-1) ?? "").split(":").at(-1))
const restores = (calls: readonly Call[]) => calls.filter((call) => call.path.endsWith("/restore")).map((call) => decodeURIComponent(call.path.split("/").at(-2) ?? "").split(":").at(-1))
const ticked = (host: HTMLElement) => kit.rows(host).filter((line) => line.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked === true).map((line) => line.querySelector(".x-row-link")?.textContent)
/** Ticks every row, runs a verb of the selection bar and answers its question, if it asks one. */
async function runOnAll(host: HTMLElement, verb: string, answer?: string) {
  for (const tick of [...host.querySelectorAll('tbody input[type="checkbox"]')]) await kit.click(tick)
  await kit.click(host.querySelector(`.x-selectionbar button[data-verb="${verb}"]`) as unknown as Element)
  if (answer === undefined) return
  await kit.pause(450)
  await kit.click(kit.button(host.querySelector('[data-testid="confirm"]') as unknown as HTMLElement, answer))
}

test("a Forget that fails part-way says how many were forgotten and why it stopped, keeps the rest ticked, and Undo brings them back", async () => {
  const backend = kit.engine(KEPT)
  const { calls, failing } = backend
  const host = await kit.mount(backend.api, "/memory?view=list")
  await kit.until("the rows", () => kit.rows(host).length === 4)
  await kit.pause(120)
  failing.add("forget:distill:ent_a:three")
  await runOnAll(host, "forget", "Forget")
  await kit.until("the notice", () => kit.notices.currentNotice() !== undefined)
  const notice = kit.notices.currentNotice()
  assert.match(notice?.text ?? "", /^2 of 4 memories forgotten\. \S/u)
  assert.equal(notice?.tone, "bad", "it stays until it is closed")
  assert.deepEqual(deletes(calls), ["one", "two", "three"], "the fourth was never sent")
  await kit.until("the forgotten rows gone", () => kit.rows(host).length === 2)
  assert.deepEqual(kit.texts(host), ["Memory three", "Memory four"])
  assert.deepEqual(ticked(host), ["Memory three", "Memory four"], "what was not forgotten is still selected")
  // Command-Z and the notice's button run the same undo.
  kit.notices.undoNotice()
  await kit.until("the undone rows", () => kit.rows(host).length === 4)
  assert.deepEqual([...restores(calls)].sort(), ["one", "two"])
})

test("an Undo that brings back only some says so, and a Forget whose first call fails is simply refused", async () => {
  const backend = kit.engine(KEPT)
  const { calls, failing } = backend
  const host = await kit.mount(backend.api, "/memory?view=list")
  await kit.until("the rows", () => kit.rows(host).length === 4)
  await kit.pause(120)
  failing.add("forget:distill:ent_a:one")
  await runOnAll(host, "forget", "Forget")
  await kit.until("the refusal", () => /^Could not forget\. /u.test(kit.notices.currentNotice()?.text ?? ""))
  assert.equal(kit.notices.currentNotice()?.undo, undefined, "nothing was forgotten")
  assert.equal(kit.rows(host).length, 4)
  assert.equal(ticked(host).length, 4)

  failing.clear()
  failing.add("restore:distill:ent_a:two")
  await kit.click(host.querySelector('.x-selectionbar button[data-verb="forget"]') as unknown as Element)
  await kit.pause(450)
  await kit.click(kit.button(host.querySelector('[data-testid="confirm"]') as unknown as HTMLElement, "Forget"))
  await kit.until("all forgotten", () => kit.notices.currentNotice()?.text === "4 memories forgotten")
  kit.notices.undoNotice()
  await kit.until("the partial undo", () => /^3 of 4 memories restored\. \S/u.test(kit.notices.currentNotice()?.text ?? ""))
  await kit.until("the three back", () => kit.rows(host).length === 3)
  assert.equal(restores(calls).length, 4, "every one was asked for")
})

/** The question of the bar, and the two ways to take it back. */
const question = (host: HTMLElement) => host.querySelector('[data-testid="confirm"]') as unknown as HTMLElement | null
const BACK = [
  ["Escape", () => kit.press("Escape", document.activeElement as unknown as Element)],
  ["Cancel", () => kit.click(kit.button(document.querySelector('[data-testid="confirm"]') as unknown as HTMLElement, "Cancel"))],
] as const

for (const [way, take] of BACK) {
  test(`${way} on the question of Forget gives the focus back to the row, or to the button that asked`, async () => {
    const backend = kit.engine(KEPT)
    const host = await kit.mount(backend.api, "/memory?view=list")
    await kit.until("the rows", () => kit.rows(host).length === 4)
    await kit.pause(120)
    const focused = () => document.activeElement as unknown as HTMLElement
    // By key on a row.
    await kit.press("Delete", await focusRow(host, 2))
    await kit.until("the question", () => question(host) !== null)
    await take()
    await kit.until("the question gone", () => question(host) === null)
    assert.equal(focused().dataset["row"], "distill:ent_a:three")
    await kit.press("j", focused())
    assert.equal(focused().dataset["row"], "distill:ent_a:four", "J goes on from there")
    // By the button of the selection bar: the bar is drawn anew when its question closes.
    await kit.click(host.querySelector('tbody input[type="checkbox"]') as unknown as Element)
    await kit.click(host.querySelector('.x-selectionbar button[data-verb="forget"]') as unknown as Element)
    await kit.until("the question", () => question(host) !== null)
    await take()
    await kit.until("the question gone", () => question(host) === null)
    assert.equal(focused().dataset["verb"], "forget")
    assert.ok(focused().closest(".x-selectionbar"))
    assert.deepEqual(deletes(backend.calls), [])
  })
}

test("a Forget that is refused leaves the focus on its row", async () => {
  const backend = kit.engine(KEPT)
  backend.failing.add("forget")
  const host = await kit.mount(backend.api, "/memory?view=list")
  await kit.until("the rows", () => kit.rows(host).length === 4)
  await kit.pause(120)
  await kit.press("Delete", await focusRow(host, 2))
  await kit.until("the question", () => question(host) !== null)
  await kit.pause(450)
  await kit.click(kit.button(question(host) as HTMLElement, "Forget"))
  await kit.until("the refusal", () => /^Could not forget\. /u.test(kit.notices.currentNotice()?.text ?? ""))
  assert.equal((document.activeElement as unknown as HTMLElement).dataset["row"], "distill:ent_a:three")
})

test("the selection is the rows in view: a filter that takes ticked rows away ends it, and Escape clears the filter last", async () => {
  const { host } = await listed("/memory?status=candidate")
  const ticks = [...host.querySelectorAll('tbody input[type="checkbox"]')] as unknown as Element[]
  await kit.click(ticks[0] as Element)
  await kit.click(ticks[1] as Element)
  assert.match(host.querySelector('[data-testid="selection-bar"]')?.textContent ?? "", /2 selected/u)
  await kit.go("/memory?status=candidate&q=venue")
  await kit.until("the one row of the filter", () => kit.texts(host).join() === "The venue may move")
  assert.equal(host.querySelector('[data-testid="selection-bar"]'), null, "no count of rows that are not in view")
  // Escape: the selection first, then the filter.
  await kit.click(host.querySelector('tbody input[type="checkbox"]') as unknown as Element)
  assert.match(host.querySelector('[data-testid="selection-bar"]')?.textContent ?? "", /1 selected/u)
  await kit.press("Escape")
  assert.equal(host.querySelector('[data-testid="selection-bar"]'), null)
  assert.equal(new URLSearchParams(location.search).get("q"), "venue")
  await kit.press("Escape")
  assert.equal(new URLSearchParams(location.search).get("q"), null)
  await kit.until("every row again", () => kit.texts(host).length === 3)
})

test("Correct holds the new text; Cancel with typed text asks first; a sent correction shows the new text", async () => {
  // The address names its Space, as the frame writes it: the form opens over the same rows.
  const { host, calls } = await listed("/memory?space=spc_1&status=candidate")
  await kit.press("e", await focusRow(host, 1))
  await kit.until("the form", () => host.querySelector("#x-mem-correct") !== null)
  const field = () => host.querySelector("#x-mem-correct") as unknown as HTMLElement | null
  await kit.type(field() as HTMLElement, "The launch is on Saturday")
  await kit.click(kit.button(host.querySelector(".x-mem-form-foot") as unknown as HTMLElement, "Cancel"))
  // The typed text is still there: the inspector asks before it is lost.
  assert.notEqual(field(), null)
  await kit.click(kit.button(host, "Keep editing"))
  assert.equal((field() as unknown as HTMLTextAreaElement).value, "The launch is on Saturday")
  await kit.click(host.querySelector('.x-mem-form-foot button[data-primary="true"]') as unknown as Element)
  await kit.until("the form gone", () => field() === null)
  assert.equal(calls.some((call) => call.path.endsWith("/correct")), false, "held, not sent")
  assert.match(kit.rows(host)[1]?.textContent ?? "", /Corrected/u)
  const panel = host.querySelector('[data-testid="inspector"]') as unknown as HTMLElement
  // While it can be undone the row and the inspector show the new sentence: a typing mistake is seen in time.
  assert.equal(kit.texts(host)[1], "The launch is on Saturday")
  assert.equal(kit.rows(host)[1]?.dataset["mark"], undefined, "the new text is not struck through")
  assert.equal(panel.querySelector(".x-mem-text")?.textContent, "The launch is on Saturday")
  assert.equal(panel.querySelector(".x-mem-text")?.getAttribute("data-mark"), null)
  assert.equal(panel.querySelector('button[data-verb]'), null, "no further decision while this one is held")
  await kit.held.flushHeld()
  await kit.until("the request", () => calls.some((call) => call.path.endsWith("/correct")))
  assert.deepEqual(calls.find((call) => call.path.endsWith("/correct"))?.body, { text: "The launch is on Saturday" })
  await kit.until("the new text in the inspector", () => panel.querySelector(".x-mem-text")?.textContent === "The launch is on Saturday")
  assert.equal(panel.querySelector(".x-mem-text")?.getAttribute("data-mark"), null)
})

test("Undo of a held correction shows the sentence as it was, and nothing is sent", async () => {
  const { host, calls } = await listed("/memory?space=spc_1&status=candidate&open=memory:distill:ent_a:two&do=correct")
  await kit.until("the form", () => host.querySelector("#x-mem-correct") !== null)
  await kit.type(host.querySelector("#x-mem-correct") as unknown as Element, "The launch is on Sutarday")
  await kit.click(host.querySelector('.x-mem-form-foot button[data-primary="true"]') as unknown as Element)
  await kit.until("the new text", () => host.querySelector(".x-mem-text")?.textContent === "The launch is on Sutarday")
  await kit.click(kit.button(host.querySelector(".x-mem-state") as unknown as HTMLElement, "Undo"))
  assert.equal(host.querySelector(".x-mem-text")?.textContent, "The launch is on Friday")
  assert.equal(kit.texts(host)[1], "The launch is on Friday")
  await kit.held.flushHeld()
  assert.equal(calls.some((call) => call.path.endsWith("/correct")), false)
})

test("a correction that is refused says so, and the memory is shown as it still is", async () => {
  const { host, failing } = await listed("/memory?view=list&open=memory:distill:ent_a:kept&do=correct")
  failing.add("correct")
  await kit.until("the form", () => host.querySelector("#x-mem-correct") !== null)
  await kit.type(host.querySelector("#x-mem-correct") as unknown as Element, "The budget is 50,000")
  await kit.click(host.querySelector('.x-mem-form-foot button[data-primary="true"]') as unknown as Element)
  await kit.held.flushHeld()
  await kit.until("the notice", () => /^Could not correct\. /iu.test(kit.notices.currentNotice()?.text ?? ""))
  const panel = host.querySelector('[data-testid="inspector"]') as unknown as HTMLElement
  await kit.until("the memory as before", () => panel.querySelector(".x-mem-text")?.textContent === "The budget is 40,000" && panel.querySelector(".x-mem-text")?.getAttribute("data-mark") === null)
  assert.deepEqual(kit.texts(host), ["The budget is 40,000"])
  assert.equal(kit.rows(host)[0]?.dataset["mark"], undefined)
})

test("a session that may not decide is offered no decision and cannot add", async () => {
  const { host, calls } = await listed("/memory?status=candidate", { capabilities: ["knowledge:read"] })
  const first = await focusRow(host, 0)
  await kit.press("y", first)
  await kit.pause(150)
  assert.equal(first.dataset["mark"], undefined)
  await kit.held.flushHeld()
  assert.equal(reviews(calls).length, 0)
  assert.equal(kit.button(host, "Add memory").disabled, true)
  assert.doesNotMatch(hints(host), /confirm|reject|correct/u, "no hint for a key that does nothing for this person")
  // Forgotten memories need both write and confirm: the status is not offered without them.
  const options = await kit.openPicker(host)
  assert.ok(options.some((item) => item.textContent?.trim() === "Rejected"))
  assert.equal(options.some((item) => item.textContent?.trim() === "Forgotten"), false)
})

/** Runs with an edition whose console adds no content (`fileAdds: false`): agents and keys do. */
async function withoutAdds(run: () => Promise<void>): Promise<void> {
  const { edition } = await kit.server.ssrLoadModule("/src/edition/local.tsx") as { edition: { fileAdds?: boolean } }
  edition.fileAdds = false
  try { await run() } finally { delete edition.fileAdds }
}

test("where the console adds no content, Add memory does not work and says how memories are added; the form is not drawn", async () => {
  await withoutAdds(async () => {
    const { host } = await listed("/memory?open=memory:new")
    const add = kit.button(host, "Add memory")
    assert.equal(add.disabled, true)
    // Said as text beside the button, which names it as its description.
    assert.match(host.querySelector(`#${add.getAttribute("aria-describedby") ?? "none"}`)?.textContent ?? "", /API key/u)
    assert.equal(add.getAttribute("title"), null)
    assert.equal(host.querySelector("textarea"), null, "no form for a memory this console cannot add")
  })
})
