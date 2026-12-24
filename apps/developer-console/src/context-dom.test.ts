import { click, control, has, json, key, menuItem, PAGE_PROPS, pause, SPACE, startKit, text, type, until, view, type EngineOptions, type Kit, type Language } from "./pages/files/test-kit.ts"

import assert from "node:assert/strict"
import { act } from "react"
import { after, before, beforeEach, test } from "node:test"

import { packOf } from "./pages/context/test-pack.ts"

// The Context page against a fake engine: an address fills the form and sends nothing, one run is one request, Compare
// is three and never more than two at once, and what is on screen is what the response says.

let kit: Kit
let Context: unknown
let runs: typeof import("./pages/context/runs.ts")
let edition: { readonly name: string }
let playground: typeof import("./observe/playground-api.ts")
before(async () => {
  kit = await startKit("context-dom")
  ;({ Context } = await kit.load<{ Context: unknown }>("/src/pages/Context.tsx"))
  runs = await kit.load("/src/pages/context/runs.ts")
  ;({ edition } = await kit.load<{ edition: { readonly name: string } }>("/src/edition/local.tsx"))
  playground = await kit.load("/src/observe/playground-api.ts")
})
after(async () => { await kit.close() })
beforeEach(() => { kit.reset("/context?space=col_1"); runs.forgetRuns(); playground.holdPlaygroundKey(undefined); view.width = 1440 })

const CONTEXT = "POST /v2/retrieval/context"
const SPACES = [SPACE, { ...SPACE, id: "col_2", name: "Support", is_default: false }]
type Sent = Readonly<Record<string, unknown>>

function setup(options: EngineOptions = {}) {
  const engine = kit.engine({
    total: 3, capabilities: ["knowledge:read", "knowledge:answer"], ...options,
    routes: { "GET /v2/spaces": () => json({ data: SPACES }), [CONTEXT]: (_, init) => json(packOf({ budget: (JSON.parse(String(init?.body)) as { budget_tokens: number }).budget_tokens }), 200, { "x-request-id": "req_1" }), ...options.routes },
  })
  const sent = () => engine.requests.filter((request) => request.startsWith("POST "))
  const bodies = () => engine.bodies.map((item) => item.body as Sent)
  const open = async (url?: string, props: Record<string, unknown> = {}, language: Language = "en") => {
    if (url !== undefined) kit.reset(url)
    await kit.mount(language, Context, { ...PAGE_PROPS, api: engine.api, ...props })
    await until("the page", () => document.querySelector(".x-ctx-ask input") !== null)
  }
  return { ...engine, sent, bodies, open }
}
/** The edition whose requests reach the API with the page's own headers, for one test. */
function sendingKeys(t: { after(fn: () => void): void }): void {
  const before = edition.name
  Object.defineProperty(edition, "name", { value: "hosted", configurable: true })
  t.after(() => { Object.defineProperty(edition, "name", { value: before, configurable: true }) })
}
const field = () => document.querySelector<HTMLInputElement>(".x-ctx-ask input") as HTMLInputElement
const rows = () => [...document.querySelectorAll<HTMLElement>(".x-ctx-list tr[data-row]")]
async function ask(question: string): Promise<void> {
  await type(field(), question)
  await key(field(), "Enter")
}

test("a copied link fills the form and sends nothing", async () => {
  const { sent, open } = setup()
  await open("/context?space=col_1&q=price%3F&budget=4000&tier=deep&compare=1000&spaces=col_2&labels=%7B%22a%22%3A%22b%22%7D")
  await until("the added Space", () => text().includes("Support"))
  assert.equal(field().value, "price?")
  assert.ok(text().includes("4,000 tokens"))
  assert.ok(text().includes("Deep"))
  assert.ok(text().includes("Compared with 1,000"))
  assert.ok(has("Run 2 requests"))
  assert.deepEqual(sent(), [])
})

test("Enter runs once; the result says what was sent, and the prompt text is the response's own", async () => {
  const { sent, open, bodies } = setup()
  await open()
  assert.ok(text().includes("Ask a question to see what an agent would receive."))
  await ask("What does Enterprise cost?")
  await until("the rows", () => rows().length === 4)
  assert.deepEqual(sent(), [CONTEXT])
  assert.equal(bodies()[0]?.["render"], "compact")
  assert.ok(text().includes("98 of 2,000 tokens · 4 items from 2 files"))
  assert.ok(text().includes("req_1"))
  assert.equal(document.querySelector('[data-testid="prompt-text"]')?.textContent, packOf().rendered?.text)
  assert.match(rows()[1]?.querySelector(".x-ctx-tokens")?.textContent ?? "", /^≈\d+$/u)
  assert.equal(new URLSearchParams(location.search).get("q"), "What does Enterprise cost?")
  assert.equal(has("Why items are missing1 did not fit · best score 0.61"), false)
})

test("the Enter that ends an input method's word runs nothing", async () => {
  const { sent, open } = setup()
  await open()
  await type(field(), "价格")
  await key(field(), "Enter", { isComposing: true })
  assert.deepEqual(sent(), [])
})

test("a click marks the row's lines; Enter opens its details, Escape goes back to the row", async () => {
  const { open } = setup()
  await open()
  await ask("price")
  await until("the rows", () => rows().length === 4)
  await click(rows()[2] as HTMLElement)
  assert.equal(document.querySelector('[data-testid="prompt-text"] mark')?.textContent, "[c2] /pricing.md\nThe Enterprise plan costs 900 a month and includes support.")
  ;(rows()[2] as HTMLElement).focus()
  await key(document.activeElement as Element, "ArrowDown")
  assert.equal(document.activeElement?.getAttribute("data-row"), "c3")
  await key(document.activeElement as Element, "Enter")
  assert.ok(text(document.querySelector('[data-testid="item-detail"]') as Element).includes("Refunds take five days."))
  await key(document.activeElement as Element, "Escape")
  await until("the row again", () => document.activeElement?.getAttribute("data-row") === "c3")
  assert.equal(document.querySelector('[data-testid="item-detail"]') === null, true)
})

test("Compare sends three requests, the main one first and never more than two at once", async () => {
  let open_ = 0
  let most = 0
  const order: number[] = []
  const { api } = setup()
  const fetchImpl: typeof fetch = async (input, init) => {
    if (!String(input).endsWith("/v2/retrieval/context")) return api.fetch(input, init)
    const budget = (JSON.parse(String(init?.body)) as { budget_tokens: number }).budget_tokens
    order.push(budget)
    open_ += 1
    most = Math.max(most, open_)
    await pause(20)
    open_ -= 1
    return json(packOf({ budget, short: budget <= 2000, packId: `trc_${String(budget)}` }))
  }
  await kit.mount("en", Context, { ...PAGE_PROPS, api: { ...api, fetch: fetchImpl } })
  await until("the page", () => document.querySelector(".x-ctx-ask input") !== null)
  await click(control("Compare budgets"))
  assert.ok(has("Run 3 requests"))
  await ask("price")
  await until("the largest budget", () => text().includes("In 4,000, not in 2,000"))
  assert.deepEqual(order, [2000, 1000, 4000])
  assert.ok(most <= 2)
  assert.ok(text().includes("1 did not fit · best score 0.61"))
  const out = [...document.querySelectorAll("tr[data-out]")]
  assert.equal(out.length, 1)
  assert.deepEqual([...(out[0] as Element).querySelectorAll("[data-mark]")].map((mark) => mark.getAttribute("data-mark")), ["out", "out", "full"])
})

test("a budget that fails keeps the others and can be run again alone", async () => {
  let refuse = true
  const { open, bodies } = setup({ routes: { [CONTEXT]: (_, init) => {
    const budget = (JSON.parse(String(init?.body)) as { budget_tokens: number }).budget_tokens
    return budget === 4000 && refuse ? json({ error: { code: "internal", message: "x" } }, 500) : json(packOf({ budget }))
  } } })
  await open("/context?space=col_1&compare=1000%2C4000")
  await ask("price")
  await until("the failure", () => text().includes("4,000 tokens:"))
  assert.equal(rows().length, 4)
  refuse = false
  await click(control("Retry"))
  await until("the second try", () => !text().includes("4,000 tokens:"))
  assert.deepEqual(bodies().map((body) => body["budget_tokens"]), [2000, 1000, 4000, 4000])
})

test("a failed request shows its reason, its id and Retry; nothing found and files in process are said", async () => {
  let answer: () => Response = () => json({ error: { code: "internal", message: "x" } }, 500, { "x-request-id": "req_bad" })
  const { open } = setup({ routes: { [CONTEXT]: () => answer() } })
  await open()
  await ask("price")
  await until("the error", () => text().includes("The request failed"))
  assert.ok(text().includes("req_bad"))
  answer = () => json({ ...packOf({ pending: 3 }), items: [], memory_view: { sections: [] }, tokens_used: 5 })
  await click(control("Retry"))
  await until("the empty result", () => text().includes("Nothing matched this question."))
  assert.ok(text().includes("3 files are still processing and are not included."))
})

test("a changed form marks the result as old", async () => {
  const { open, sent } = setup()
  await open()
  await ask("price")
  await until("the rows", () => rows().length === 4)
  await type(field(), "price of support")
  assert.ok(text().includes("The form has changed. Run again to update."))
  assert.equal(sent().length, 1)
})

test("the answer is a request of its own, asked for by hand; its marks lead to the rows", async () => {
  const { open, sent, bodies } = setup({ routes: { "POST /v2/retrieval/answer": () => json({ status: "answered", answer: "It costs 900 a month [c1].", citations: [{ citation_id: "c1", entry_id: "ent_faq", version_id: "ver_1", title: "faq.md", path: "/help/faq.md", text: "Refunds take five days." }] }) } })
  await open()
  await ask("price")
  await until("the rows", () => rows().length === 4)
  await click(control("Answer"))
  assert.equal(sent().length, 1)
  await click(control("Get answer (1 request)"))
  await until("the answer", () => text().includes("It costs 900 a month"))
  assert.equal(sent().length, 2)
  assert.equal(bodies()[1]?.["budget_tokens"], 2000)
  await click(control("Source c3"))
  assert.equal(document.querySelector('tr[aria-current="true"]')?.getAttribute("data-row"), "c3")
})

test("without the right to answer the button is absent and the reason is text; without reading so is Run", async () => {
  const first = setup({ capabilities: ["knowledge:read"] })
  await first.open()
  await ask("price")
  await until("the rows", () => rows().length === 4)
  await click(control("Answer"))
  assert.ok(text().includes("Your access does not include generating answers."))
  assert.equal(has("Get answer (1 request)"), false)
  const second = setup({ capabilities: ["knowledge:write"] })
  await second.open("/context?space=col_1&q=price")
  await until("the reason", () => text().includes("Your access does not include reading and search."))
  assert.equal(has("Run"), false)
})

test("a passage that is not indexed yet, or whose indexing failed, says so in both modes", async () => {
  const pack = packOf()
  const items = pack.items.map((item, index) => (index === 1 ? { ...item, freshness: "pending_index" } : index === 2 ? { ...item, freshness: "pending_index", index_failed: true } : item))
  const hit = (id: string, change: Record<string, unknown>) => ({ entry_id: id, version_id: "v", citation_id: id, title: id, path: `/${id}.md`, text: "words", source: "files", score: 0.5, ...change })
  const { open } = setup({ routes: {
    [CONTEXT]: () => json({ ...pack, items }),
    "POST /v2/retrieval/search": () => json({ data: [hit("a", {}), hit("b", { freshness: "pending_index" }), hit("c", { freshness: "pending_index", index_failed: true })], partial: false }),
  } })
  await open()
  await ask("price?")
  await until("the rows", () => rows().length === 4)
  const marks = (found: readonly Element[]) => found.map((row) => [...row.querySelectorAll(".x-ctx-form")].map((mark) => mark.textContent).join())
  assert.deepEqual(marks(rows()), ["", "", "Not yet indexed", "Indexing failed"])
  await open("/context?space=col_1&mode=search")
  await ask("price?")
  await until("the hits", () => document.querySelectorAll("a.x-ctx-hit").length === 3)
  assert.deepEqual(marks([...document.querySelectorAll("a.x-ctx-hit")]), ["", "Not yet indexed", "Indexing failed"])
})

test("Search shows hits and offers a folder; the budget is not a search's", async () => {
  const { open, sent } = setup({ routes: { "POST /v2/retrieval/search": () => json({ trace_id: "trc_s", data: [{ citation_id: "c1", entry_id: "ent_faq", version_id: "ver_1", title: "faq.md", path: "/help/faq.md", text: "Refunds take five days.", score: 0.73, space_id: "col_1" }] }) } })
  await open()
  await click([...document.querySelectorAll('[role="radio"]')].find((item) => item.textContent === "Search") as Element)
  assert.equal(text().includes("2,000 tokens"), false)
  await click(control("Filter"))
  assert.ok(menuItem("Folder or file"))
  await key(document.activeElement as Element, "Escape")
  await ask("refund")
  await until("the hit", () => text().includes("Refunds take five days."))
  assert.deepEqual(sent(), ["POST /v2/retrieval/search"])
  assert.ok(text().includes("1 hit in 1 file"))
  assert.ok(text().includes("0.73"))
})

test("an added Space is kept in the address and sent", async () => {
  const { open, bodies } = setup()
  await open()
  await until("the Spaces", () => has("Space"))
  await click(control("Space"))
  await click(menuItem("Support"))
  assert.equal(new URLSearchParams(location.search).get("spaces"), "col_2")
  await ask("price")
  await until("the rows", () => rows().length === 4)
  assert.deepEqual(bodies()[0]?.["space_ids"], ["col_1", "col_2"])
})

test("a Member is told who creates a test key", async (t) => {
  sendingKeys(t)
  const { open } = setup()
  await open(undefined, { session: { role: "member" } })
  await click(control("Filter"))
  await click(menuItem("Run as key"))
  assert.equal(has("Create test key"), false)
  assert.ok(text().includes("Only Owners and Admins can create a test key."))
})

test("Stop before the result says so; the page takes no late response", async () => {
  let release: (() => void) | undefined
  const engine = kit.engine({ total: 3, routes: { "GET /v2/spaces": () => json({ data: SPACES }) } })
  const fetchImpl: typeof fetch = async (input, init) => {
    if (!String(input).endsWith("/v2/retrieval/context")) return engine.api.fetch(input, init)
    await new Promise<void>((resolve) => { release = resolve })
    return json(packOf())
  }
  await kit.mount("en", Context, { ...PAGE_PROPS, api: { ...engine.api, fetch: fetchImpl } })
  await until("the page", () => document.querySelector(".x-ctx-ask input") !== null)
  await ask("price")
  await until("Stop", () => has("Stop"))
  await click(control("Stop"))
  release?.()
  await until("the words", () => text().includes("Stopped. Nothing was received."))
  await pause(30)
  assert.equal(rows().length, 0)
})

test("Stop is a button of its own: Run is not the same element with another type", async () => {
  const waits: (() => void)[] = []
  const { open, sent } = setup({ routes: { [CONTEXT]: () => new Promise<Response>((resolve) => { waits.push(() => { resolve(json(packOf())) }) }) as unknown as Response } })
  await open()
  await type(field(), "price")
  const run = control("Run")
  await click(run)
  await until("Stop", () => has("Stop"))
  const stop = control("Stop")
  assert.notEqual(stop as unknown, run as unknown)
  let kept: Event | undefined
  document.addEventListener("click", (event) => { kept = event as unknown as Event }, { once: true })
  await click(stop)
  assert.equal(stop.isConnected, false, "a browser that reads the type of the clicked button finds no submit button")
  assert.equal(kept?.defaultPrevented, true)
  assert.equal(has("Run"), true)
  for (const go of waits) go()
  await pause(30)
  assert.deepEqual(sent(), [CONTEXT], "one request, not two")
})

test("Get answer stays where it is when it takes the focus from a row", async () => {
  const { open } = setup({ routes: { "POST /v2/retrieval/answer": () => json({ status: "answered", answer: "900 a month [c1].", citations: [] }) } })
  await open()
  await ask("price")
  await until("the rows", () => rows().length === 4)
  await click(control("Answer"))
  await act(async () => { (rows()[1] as HTMLElement).focus() })
  assert.equal(has("Get answer (1 request)"), true, "a row that takes the focus changes no tab")
  await click(control("Get answer (1 request)"))
  await until("the answer", () => text().includes("900 a month"))
})

test("Stop ends an answer that is being written", async () => {
  const { open } = setup({ routes: { "POST /v2/retrieval/answer": () => new Promise<Response>(() => undefined) as unknown as Response } })
  await open()
  await ask("price")
  await until("the rows", () => rows().length === 4)
  await click(control("Answer"))
  await click(control("Get answer (1 request)"))
  await until("the wait", () => text().includes("Writing the answer…"))
  const stop = [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Stop")
  assert.ok(stop)
  await click(stop as unknown as HTMLElement)
  assert.equal(text().includes("Writing the answer…"), false)
  assert.equal(rows().length, 4)
})

test("/ goes to the question and marks its text", async () => {
  const { open } = setup()
  await open("/context?space=col_1&q=price")
  ;(document.activeElement as HTMLElement | null)?.blur()
  await key(document.body, "/")
  assert.equal(document.activeElement === (field() as unknown as Element), true)
  assert.equal(field().value, "price")
})

test("another account finds no run and no held key of the one before it", async () => {
  const store = await kit.load<typeof import("./space-store.ts")>("/src/space-store.ts")
  await kit.load("/src/pages/context/RunAsKey.tsx")
  const { open } = setup()
  await open()
  await ask("price")
  await until("the rows", () => rows().length === 4)
  kit.unmount()
  playground.holdPlaygroundKey("mb_live_abcdefghijkl")
  store.resetSpaceStore()
  assert.equal(playground.playgroundKey(), undefined)
  await open("/context?space=col_1")
  assert.equal(rows().length, 0)
})

test("a budget outside the limits is refused in the line it was typed in", async () => {
  const { open } = setup()
  await open()
  await click(document.querySelector('.x-ctx-options button[aria-haspopup]') as Element)
  await click([...document.querySelectorAll('[role^="menuitem"]')].find((item) => item.textContent?.startsWith("Other budget")) as Element)
  const input = document.querySelector(".x-ctx-edit input") as Element
  await type(input, "100")
  await click(control("Apply"))
  assert.ok(text().includes("Enter a whole number from 500 to 16,000."))
  await type(input, "3,000")
  await click(control("Apply"))
  assert.equal(new URLSearchParams(location.search).get("budget"), "3000")
})

test("no Space, and a phone's own menu", async () => {
  const { api, open } = setup()
  await kit.mount("en", Context, { ...PAGE_PROPS, api, space: undefined, spaces: "none" })
  assert.ok(text().includes("This account has no Space."))
  view.width = 390
  await open("/context?space=col_1&q=price")
  await click(control("More actions"))
  assert.ok(menuItem("curl"))
  assert.ok(menuItem("Copy link"))
})

test("a run of this tab is shown again without a request", async () => {
  const { open, sent, api } = setup()
  await open()
  await ask("price")
  await until("the rows", () => rows().length === 4)
  kit.unmount()
  await kit.mount("en", Context, { ...PAGE_PROPS, api })
  await until("the rows again", () => rows().length === 4)
  assert.equal(sent().length, 1)
})

test("Run as key: the key is sent, shown by its first characters, and is in no address and no storage", async (t) => {
  sendingKeys(t)
  const auth: (string | null)[] = []
  const { open } = setup({ routes: { [CONTEXT]: (_, init) => { auth.push(new Headers(init?.headers).get("authorization")); return json(packOf()) } } })
  await open()
  await click(control("Filter"))
  await click(menuItem("Run as key"))
  assert.ok(has("Create test key"))
  await type(document.querySelector('.x-ctx-edit input[type="password"]') as Element, "mb_live_abcdefghijkl")
  await click(control("Use key"))
  assert.ok(text().includes("As key mb_live_abcd…"))
  await ask("price")
  await until("the rows", () => rows().length === 4)
  assert.deepEqual(auth, ["Bearer mb_live_abcdefghijkl"])
  assert.ok(text().includes("as key mb_live_abcd…"))
  assert.equal(location.href.includes("mb_live"), false)
  assert.equal(JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes("mb_live"), false)
})

test("the local console cannot send another key: it says so and never names one", async () => {
  playground.holdPlaygroundKey("mb_live_abcdefghijkl")
  const { open } = setup()
  await open()
  await click(control("Filter"))
  const item = menuItem("Run as key")
  assert.ok(text(item).includes("this console sends every request with the key of mirabase web"))
  await click(item)
  assert.equal(document.querySelector(".x-ctx-edit") === null, true)
  assert.equal(text().includes("mb_live"), false)
})

test("a test key is made for a week, with reading and answering only, and the one before it is revoked", async (t) => {
  sendingKeys(t)
  let made = 0
  const { open, requests, bodies } = setup({ routes: { "POST /v2/api-keys": () => { made += 1; return json({ id: `key_${String(made)}`, token: `mb_live_test${String(made)}xxxxxxxx` }, 201) } } })
  await open()
  for (const round of [1, 2]) {
    await click(control("Filter"))
    await click(menuItem("Run as key"))
    await click(control("Create test key"))
    await until("the key", () => text().includes(`As key mb_live_test`) && made === round && document.querySelector(".x-ctx-edit") === null)
  }
  assert.deepEqual(bodies()[0]?.["grant_capabilities"], ["knowledge:read", "knowledge:answer"])
  const days = (Date.parse(String(bodies()[0]?.["expires_at"])) - Date.now()) / 86_400_000
  assert.ok(days > 6.9 && days <= 7)
  assert.equal(requests.some((request) => request.includes("key_1")), true)
})
