import assert from "node:assert/strict"
import { test } from "node:test"

import { agentMcpUrl, agentPrompt, FIRST_USE_EN, FIRST_USE_ZH, INSTALL_COMMAND, INSTALLER_VERSION } from "./agent-prompt.ts"

const API = "https://api.mirabase.io"
const TOKEN = "mb_live_TESTONLY_not_a_real_key"
/** The installer as the prompts run it: pinned to one version (`INSTALLER_VERSION`). */
const NPX = `npx -y @mirabase/mcp@${INSTALLER_VERSION} install`

/** Whether a list holds this exact item: a whole-element comparison, never a substring check. */
function hasItem(items: readonly string[], item: string): boolean {
  return items.some((each) => each === item)
}

/** A prompt's words: split on whitespace and commas (ASCII and full-width), so an address is one whole word. */
function wordsOf(prompt: string): readonly string[] {
  return prompt.split(/[\s,，]+/u).filter((word) => word !== "")
}

test("MCP 地址是接口地址加 /mcp，末尾的斜杠不重复", () => {
  assert.equal(agentMcpUrl(API), "https://api.mirabase.io/mcp")
  assert.equal(agentMcpUrl(`${API}/`), "https://api.mirabase.io/mcp")
})

test("登录的那份：只有地址和传输方式，不带 Key、不带请求头，说明登录和确认的工具", () => {
  for (const language of ["en", "zh"] as const) {
    const prompt = agentPrompt("oauth", { apiUrl: API, language })
    assert.ok(hasItem(wordsOf(prompt), "https://api.mirabase.io/mcp"), language)
    assert.ok(prompt.includes("Streamable HTTP"), language)
    assert.ok(prompt.includes("mira.whoami"), language)
    assert.ok(prompt.includes("mira_list_spaces"), language)
    assert.ok(!prompt.includes("Bearer"), language)
    assert.ok(!prompt.includes("mb_live_"), language)
    assert.ok(!prompt.includes("mirabase.dev"), language)
  }
})

test("带 Key 的那份：Key 只出现在请求头里一次，并叫 Agent 不要回显", () => {
  for (const language of ["en", "zh"] as const) {
    const prompt = agentPrompt("key", { apiUrl: API, language, token: TOKEN })
    assert.equal(prompt.split(TOKEN).length - 1, 1, language)
    assert.ok(prompt.includes(`Authorization: Bearer ${TOKEN}`), language)
    assert.ok(hasItem(wordsOf(prompt), "https://api.mirabase.io/mcp"), language)
    assert.match(prompt, language === "en" ? /Never print, echo or repeat it/u : /不要在回复、日志或其他文件里打印、回显或复述它/u)
  }
})

test("带 Key 的那份没有 Key 就不出", () => {
  assert.throws(() => agentPrompt("key", { apiUrl: API, language: "en" }))
  assert.throws(() => agentPrompt("key", { apiUrl: API, language: "en", token: "" }))
})

test("登录的那份：说明重启和 /mcp → Authenticate，并以一次可以重复的试用结尾", () => {
  const oauth = { en: agentPrompt("oauth", { apiUrl: API, language: "en" }), zh: agentPrompt("oauth", { apiUrl: API, language: "zh" }) }
  assert.match(oauth.en, /restart/iu)
  assert.match(oauth.en, /\/mcp/u)
  assert.match(oauth.en, /Authenticate/u)
  assert.match(oauth.zh, /重启/u)
  assert.match(oauth.zh, /\/mcp/u)
  assert.match(oauth.zh, /Authenticate/u)
})

test("两份提示都以“告诉我三件现在就能对你说的话，并和我做第一件”结尾", () => {
  for (const kind of ["oauth", "key"] as const) {
    const en = agentPrompt(kind, { apiUrl: API, language: "en", token: TOKEN })
    const zh = agentPrompt(kind, { apiUrl: API, language: "zh", token: TOKEN })
    assert.ok(en.trimEnd().endsWith(FIRST_USE_EN), kind)
    assert.ok(zh.trimEnd().endsWith(FIRST_USE_ZH), kind)
  }
})

test("the restart steps are said before the restart, because the new session no longer has the prompt", () => {
  for (const kind of ["oauth", "key"] as const) {
    const en = agentPrompt(kind, { apiUrl: API, language: "en", token: TOKEN })
    const zh = agentPrompt(kind, { apiUrl: API, language: "zh", token: TOKEN })
    assert.match(en, /before you ask me to restart, tell me/iu, kind)
    assert.match(en, /claude --continue/u, kind)
    assert.match(zh, /请求我重启之前，先告诉我/u, kind)
    assert.match(zh, /claude --continue/u, kind)
    assert.doesNotMatch(en, /after the restart ask me/iu, kind)
  }
  const oauth = agentPrompt("oauth", { apiUrl: API, language: "en" })
  assert.match(oauth, /type \/mcp, choose mirabase, choose Authenticate/u)
})

test("the installer prompt: the interactive command, the choice of OAuth or an API key, and no key in it", async () => {
  const { installCommand } = await import("./agent-prompt.ts")
  for (const language of ["en", "zh"] as const) {
    const prompt = agentPrompt("install", { apiUrl: API, language })
    assert.ok(prompt.includes(NPX), language)
    assert.ok(prompt.includes("OAuth"), language)
    assert.ok(prompt.includes("API Key") || prompt.includes("API key"), language)
    assert.ok(!prompt.includes("mb_live_"), language)
    assert.ok(!prompt.includes("--api-url"), "the default address needs no flag")
    assert.ok(prompt.endsWith(language === "en" ? FIRST_USE_EN : FIRST_USE_ZH), language)
  }
  assert.match(agentPrompt("install", { apiUrl: API, language: "en" }), /Ask me how you should sign in/u)
  const chosen = agentPrompt("install", { apiUrl: API, language: "en", client: "cursor", method: "oauth" })
  assert.doesNotMatch(chosen, /Ask me how you should sign in/u)
  assert.ok(chosen.includes(`${NPX} --auth oauth --host cursor`))
  assert.equal(installCommand("http://127.0.0.1:4010/", "claude"), `${NPX} --api-url http://127.0.0.1:4010`, "a client the installer does not know is left out")
  assert.equal(installCommand(API, "codex", "key"), `${NPX} --auth key --host codex`)
})

test("the installer prompt passes the choice as --auth, adds --yes only for OAuth, and hands the key command to the person", () => {
  for (const language of ["en", "zh"] as const) {
    const asks = agentPrompt("install", { apiUrl: API, language })
    assert.ok(asks.includes(`${NPX} --auth oauth`), language)
    assert.ok(asks.includes(`${NPX} --auth key`), language)
    assert.ok(asks.includes("--yes"), language)
    const keyLine = asks.split("\n").find((line) => line.includes("--auth key")) ?? ""
    assert.ok(!keyLine.includes("--yes"), `${language}: the key line does not tell the agent to write on its own`)
    const chosen = agentPrompt("install", { apiUrl: API, language, method: "oauth" })
    assert.ok(chosen.includes(`${NPX} --auth oauth`), language)
    assert.ok(chosen.includes("--yes"), language)
    assert.ok(!chosen.includes("--auth key"), language)
  }
})

test("the installer prompt after OAuth was chosen says nothing about keys or headers, and its restart step points at the check", () => {
  for (const language of ["en", "zh"] as const) {
    const prompt = agentPrompt("install", { apiUrl: API, language, client: "claude-code", method: "oauth" })
    assert.doesNotMatch(prompt, /Bearer|Authorization/u, language)
    const lines = prompt.split("\n").filter((line) => /^\d+\. /u.test(line))
    const last = lines.at(-1) ?? ""
    assert.match(last, /mira\.whoami/u, language)
    const number = last.split(".")[0]
    assert.ok(prompt.includes(language === "en" ? `pick up at step ${number}` : `从第 ${number} 步接着做`), language)
  }
})

test("the prompts run one pinned installer, an exact final version (CI checks that npm has it and that it takes --auth)", () => {
  assert.match(INSTALLER_VERSION, /^\d+\.\d+\.\d+$/u, "an exact final version, never a range, a tag or a release candidate")
  assert.equal(INSTALL_COMMAND, NPX)
  for (const language of ["en", "zh"] as const) {
    for (const prompt of [agentPrompt("install", { apiUrl: API, language }), agentPrompt("install", { apiUrl: API, language, client: "codex", method: "oauth" })]) {
      const runs = prompt.match(/@mirabase\/mcp(@[^\s`]*)?/gu) ?? []
      assert.ok(runs.length > 0, language)
      assert.ok(runs.every((each) => each === `@mirabase/mcp@${INSTALLER_VERSION}`), `${language}: ${runs.join(", ")}`)
    }
  }
})
