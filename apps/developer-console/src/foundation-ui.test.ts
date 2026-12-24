// The shared page parts, rendered to HTML: the page header, error sentences, the armed destructive button and the page
// for an address the session cannot open. Components are `.tsx`, so they are loaded through Vite like `key-screens.test.ts`.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { after, before, test } from "node:test"
import { Window } from "happy-dom"
import { createElement, type ComponentType, type Context, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { createServer, type ViteDevServer } from "vite"

type I18n = typeof import("./i18n.ts")
type Ui = typeof import("./ui.tsx")
type AppModule = typeof import("./App.tsx")
type Api = typeof import("./api.ts")
type Language = import("./i18n.ts").Language

let server: ViteDevServer
let i18n: I18n
let ui: Ui
let app: AppModule
let api: Api

before(async () => {
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-foundation-ui" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ui = await server.ssrLoadModule("/src/ui.tsx") as Ui
  app = await server.ssrLoadModule("/src/App.tsx") as AppModule
  api = await server.ssrLoadModule("/src/api.ts") as Api
})

after(async () => { await server.close() })

function render(language: Language, node: ReactNode): string {
  const context = i18n.LanguageContext as Context<{ language: Language; t: ReturnType<I18n["translator"]>; setLanguage: (language: Language) => void }>
  return renderToStaticMarkup(createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, node))
}

test("the page header: title and purpose from routes.ts, a docs link at the end of the line, an action slot that is always drawn", () => {
  const PageHeader = ui.PageHeader as ComponentType<Record<string, unknown>>
  const html = render("en", createElement(PageHeader, { route: "/agents" }))
  assert.match(html, /<h1>Agents<\/h1>/u)
  assert.match(html, /<p class="lead">Review the agents and API keys that can use this account, and connect another agent\. <a class="text-link" href="https:\/\/mirabase\.io\/developers\/agents" target="_blank" rel="noopener noreferrer">Read the docs<span aria-hidden="true"> ↗<\/span>/u)
  assert.match(html, /<div class="page-actions"><\/div><\/header>$/u)
  const zh = render("zh", createElement(PageHeader, { route: "/files", space: createElement("span", null, "S"), action: createElement("button", null, "Go") }))
  assert.match(zh, /<h1>文件<\/h1><div class="page-meta-row"><span>S<\/span><\/div><p class="lead">/u)
  assert.match(zh, /href="https:\/\/mirabase\.io\/zh\/developers\/files"/u)
  // In Chinese the docs link follows the full stop with no ASCII space.
  assert.match(zh, /。<a class="text-link"/u)
  assert.match(zh, /<div class="page-actions"><button>Go<\/button><\/div>/u)
  // Billing's docs page is not published: the line has no link.
  assert.doesNotMatch(render("en", createElement(PageHeader, { route: "/billing" })), /Read the docs/u)
})

test("on a phone the page's action stands beside the title, and the Space and the line take the whole width under both", async () => {
  const PageHeader = ui.PageHeader as ComponentType<Record<string, unknown>>
  const html = render("en", createElement(PageHeader, { route: "/files", space: createElement("span", null, "S"), action: createElement("button", null, "Go") }))
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8")
  for (const [width, phone] of [[390, true], [1280, false]] as const) {
    const window = new Window({ url: "https://console.test/", width, height: 844 })
    try {
      window.document.head.innerHTML = `<style>${css}</style>`
      window.document.body.innerHTML = html
      const style = (selector: string) => {
        const part = window.document.querySelector(selector)
        assert.ok(part, selector)
        return window.getComputedStyle(part)
      }
      // The heading's own box steps aside, so the title, the action and the rest are laid out together, in rows.
      assert.equal(style(".page-heading").display, phone ? "contents" : "flex", `${width} px`)
      assert.equal(style(".page-header").flexWrap, phone ? "wrap" : "", `${width} px`)
      for (const first of ["h1", ".page-actions"]) assert.equal(style(first).order, "", `${width} px: ${first}`)
      for (const under of [".page-meta-row", ".lead"]) assert.deepEqual([style(under).order, style(under).width], phone ? ["1", "100%"] : ["", ""], `${width} px: ${under}`)
    } finally {
      await window.happyDOM.close()
    }
  }
})

test("error sentences: the code's own sentence, a capability by its name, else the status; never the server's text", () => {
  const { ApiError } = api
  const error = (status: number, code: string, message = "raw server text", capability?: string) => new ApiError(status, code, message, undefined, capability)
  const original = console.debug
  console.debug = () => undefined
  try {
    assert.equal(ui.errorText(error(429, "rate_limited"), "en"), i18n.translator("en")("error.rate_limited"))
    // A list read the engine stopped at its time limit (504) says what to do about it, not "Something went wrong".
    assert.equal(ui.errorText(error(504, "deadline_exceeded"), "en"), "This took too long. Narrow the search or try again.")
    assert.equal(ui.errorText(error(504, "deadline_exceeded"), "zh"), "读取超时。请缩小搜索范围，或稍后重试。")
    assert.equal(ui.errorText(error(403, "forbidden", "key lacks knowledge:write"), "en"), "This action requires the Write files capability. Ask an administrator to grant it.")
    assert.equal(ui.errorText(error(403, "forbidden", "nope", "memory:confirm"), "en"), "This action requires the Confirm memories capability. Ask an administrator to grant it.")
    for (const [status, key] of [[400, "error.status.400"], [401, "error.status.401"], [404, "error.status.404"], [409, "error.status.409"], [413, "error.status.413"], [503, "error.status.5xx"]] as const) {
      const text = ui.errorText(error(status, "some_new_code"), "en")
      assert.equal(text, i18n.translator("en")(key), String(status))
      assert.doesNotMatch(text, /raw server text/u)
    }
    assert.equal(ui.errorCodeOf(error(409, "some_new_code")), "some_new_code")
    assert.equal(ui.errorCodeOf(error(429, "rate_limited")), undefined)
    const note = render("en", createElement(ui.ErrorNote, { error: error(409, "some_new_code") }))
    assert.match(note, /<span class="error-code">Error code: some_new_code<\/span>/u)
    assert.match(ui.errorText(new TypeError("Cannot read properties of undefined"), "en"), /^Something went wrong/u)
    // Only a failed fetch reads as a network failure; a failed job or upload with status 0 does not.
    assert.equal(ui.errorText(error(0, "network_error"), "en"), i18n.translator("en")("error.network_error"))
    assert.equal(ui.errorText(error(0, "job_failed"), "en"), "The operation did not finish. Try again.")
    assert.equal(ui.errorText(error(0, "upload_incomplete"), "zh"), "文件有部分内容未上传，请重新上传。")
    assert.equal(ui.errorText(error(0, "some_new_code"), "en"), i18n.translator("en")("error.unexpected"))
    // A delete job that failed on the server keeps its code, so the reader can quote it.
    assert.equal(ui.errorCodeOf(error(500, "entry_locked")), "entry_locked")
  } finally {
    console.debug = original
  }
})

test("an armed destructive button names the action and says what confirming does", () => {
  const ConfirmButton = ui.ConfirmButton as ComponentType<Record<string, unknown>>
  const idle = render("en", createElement(ConfirmButton, { label: "Revoke", confirmLabel: "Revoke key", danger: true, consequence: "Requests with it stop working.", onConfirm: () => undefined }))
  assert.match(idle, /class="button button-danger-quiet button-small"[^>]*>Revoke<\/button>/u)
})

test("an address the session cannot open says why, on its own address, with a way back", () => {
  const { blockedState, BlockedPage } = app
  const features = new Set<string>()
  assert.equal(blockedState("/agents", true, features, () => true), undefined)
  assert.deepEqual(blockedState(undefined, false, features, () => true), { kind: "notFound", title: "route.notFound.title" })
  assert.deepEqual(blockedState("/agents", false, features, () => true), { kind: "limited", title: "route.limited.title" })
  assert.deepEqual(blockedState("/billing", false, features, (path) => path !== "/billing"), { kind: "unavailable", title: "route.billing.title" })
  assert.deepEqual(blockedState("/reviews", false, features, (path) => path !== "/reviews"), { kind: "unavailable", title: "route.reviews.title" })
  assert.deepEqual(blockedState("/activity", false, features, (path) => path !== "/activity"), { kind: "unavailable", title: "route.unavailable.title" })
  const limited = render("en", createElement(BlockedPage, { state: { kind: "limited", title: "route.limited.title" }, label: "Agents", route: "/agents", team: "Acme" }))
  assert.match(limited, /<h1>Agents<\/h1>/u)
  // The page's own header: the same purpose line and docs link as when the page opens.
  assert.match(limited, /<p class="lead">Review the agents and API keys that can use this account, and connect another agent\. <a [^>]*>Read the docs/u)
  if (/administrator key/u.test(limited)) {
    // The local edition (the upstream run): the reason is the key `mirabase web` holds, not a team role.
    assert.match(limited, /This page needs an administrator key\./u)
    assert.doesNotMatch(limited, /Owner|Admins|Acme/u)
  } else {
    assert.match(limited, /This page is available to team Owners and Admins\./u)
    assert.match(limited, /Ask an Owner or Admin of Acme for access\./u)
  }
  assert.match(limited, /href="\/"[^>]*>Go to Home<span aria-hidden="true"> →<\/span><\/a>/u)
  const missing = render("en", createElement(BlockedPage, { state: { kind: "notFound", title: "route.notFound.title" } }))
  assert.match(missing, /<h1>Page not found<\/h1>/u)
  assert.match(missing, /This address does not match a console page\./u)
})

test("a notice closes with a text button, Close: only Refresh may be an icon", async () => {
  const actions = await server.ssrLoadModule("/src/actions.tsx") as typeof import("./actions.tsx")
  const html = render("zh", createElement(actions.NoticeBar, { notice: { text: "已创建 Space“工单”。" }, onClose: () => undefined }))
  assert.match(html, /<button type="button" class="button-link notice-close">关闭<\/button>/u)
  assert.doesNotMatch(html, />×</u)
})
