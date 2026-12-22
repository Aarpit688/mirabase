import assert from "node:assert/strict"
import { test } from "node:test"

import { firstRunSnippets, LAUNCH_NOTE_PATH, quickstartSteps } from "./snippets.ts"

const INPUT = { apiUrl: "https://api.mirabase.io", spaceId: "spc_1", token: "mb_live_TESTONLY_not_a_real_key" } as const

test("the Claude Code command is added for the user, not for the current project", () => {
  const { claude } = firstRunSnippets(INPUT).agent
  assert.match(claude, /claude mcp add --transport http --scope user mirabase /u)
})

test("the key goes into the export line only; the client commands read the variable", () => {
  const { agent } = firstRunSnippets(INPUT)
  for (const key of ["claude", "codex"] as const) {
    assert.equal(agent[key].split(INPUT.token).length - 1, 1, key)
    assert.ok(agent[key].replace(INPUT.token, "").includes("MIRABASE_API_KEY"), key)
  }
})

test("Codex says the export must be in the shell profile so new terminals have the key", () => {
  const { codex } = firstRunSnippets(INPUT).agent
  assert.match(codex, /~\/\.zshrc/u)
  assert.match(codex, /~\/\.bashrc/u)
})

test("the first-run write is the fact-rich launch note at /notes/launch.md in curl, TypeScript and Python", () => {
  assert.equal(LAUNCH_NOTE_PATH, "/notes/launch.md")
  const { write } = firstRunSnippets(INPUT)
  assert.ok(write.curl.includes("path=%2Fnotes%2Flaunch.md"))
  assert.ok(write.typescript.includes('"/notes/launch.md"'))
  assert.ok(write.python.includes('"/notes/launch.md"'))
  for (const language of ["curl", "typescript", "python"] as const) {
    assert.ok(write[language].includes("Quokka"), language)
    assert.ok(write[language].includes("Tina"), language)
    assert.ok(!write[language].includes("Hello from Mirabase"), language)
  }
})

test("the question asked after the write is about the note that was written", () => {
  const { answer, search } = firstRunSnippets(INPUT)
  for (const language of ["curl", "typescript", "python"] as const) {
    assert.ok(answer[language].includes("Quokka"), language)
    assert.ok(search[language].includes("Quokka"), language)
  }
})

test("the quickstart page writes the same note", () => {
  const steps = quickstartSteps({ apiUrl: INPUT.apiUrl, spaceId: INPUT.spaceId })
  assert.ok(steps.write.includes("%2Fnotes%2Flaunch.md"))
  assert.ok(steps.read.includes("%2Fnotes%2Flaunch.md"))
  assert.ok(steps.write.includes("Quokka"))
  assert.ok(steps.search.includes("Quokka"))
})

test("the OAuth variants carry the address alone: no key, no header, no variable", async () => {
  const { agentSetup } = await import("./snippets.ts")
  const { agent } = firstRunSnippets({ apiUrl: INPUT.apiUrl, spaceId: "spc_1", auth: "oauth" })
  for (const [client, text] of Object.entries(agent)) {
    assert.doesNotMatch(text, /Bearer|Authorization|MIRABASE_API_KEY|--header/u, client)
    // Every address in the snippet, parsed whole: the MCP endpoint and nothing else.
    const urls = (text.match(/https?:\/\/[^\s"'`\\)]+/gu) ?? []).map((url) => new URL(url))
    assert.ok(urls.length > 0, client)
    for (const url of urls) assert.deepEqual([url.origin, url.pathname], ["https://api.mirabase.io", "/mcp"], client)
  }
  for (const client of ["claude-code", "codex", "cursor", "vscode", "windsurf", "other"]) {
    const oauth = agentSetup(client, { url: "https://api.mirabase.io/mcp" })
    assert.ok(oauth !== undefined, client)
    assert.doesNotMatch(oauth.code, /Bearer|Authorization/u, client)
    const key = agentSetup(client, { url: "https://api.mirabase.io/mcp", token: INPUT.token })
    assert.ok(key?.code.includes(INPUT.token), client)
    assert.equal((key?.code ?? "").split(INPUT.token).length - 1, 1, `${client}: the key once`)
  }
  assert.equal(agentSetup("claude", { url: "https://api.mirabase.io/mcp" }), undefined, "set up in Claude's own settings")
  assert.deepEqual(JSON.parse(agentSetup("windsurf", { url: "https://x.test/mcp" })?.code ?? ""), { mcpServers: { mirabase: { url: "https://x.test/mcp" } } })
  assert.deepEqual(JSON.parse(agentSetup("vscode", { url: "https://x.test/mcp", token: "t" })?.code ?? ""), { mcpServers: { mirabase: { type: "http", url: "https://x.test/mcp", headers: { Authorization: "Bearer t" } } } })
  // `codex mcp add` opens the sign-in page itself: a second command would ask the person to sign in twice.
  assert.equal(agentSetup("codex", { url: "https://x.test/mcp" })?.code, "codex mcp add mirabase --url https://x.test/mcp")
  assert.equal(agent.codex, "codex mcp add mirabase --url https://api.mirabase.io/mcp")
})

test("a Codex key lives in a variable named after its agent, so a second agent does not replace the first one's export", async () => {
  const { agentKeyVariable, agentSetup } = await import("./snippets.ts")
  assert.equal(agentKeyVariable("codex-2026-12-18"), "MIRABASE_KEY_CODEX_2026_12_18")
  assert.equal(agentKeyVariable("  laptop agent #2 "), "MIRABASE_KEY_LAPTOP_AGENT_2")
  assert.equal(agentKeyVariable("代理"), "MIRABASE_AGENT_KEY", "nothing of the name is left")
  assert.equal(agentKeyVariable(undefined), "MIRABASE_AGENT_KEY")
  assert.ok(agentKeyVariable("x".repeat(300)).length <= "MIRABASE_KEY_".length + 48)
  const first = agentSetup("codex", { url: "https://x.test/mcp", token: "t1", name: "codex-2026-12-18" })?.code ?? ""
  const second = agentSetup("codex", { url: "https://x.test/mcp", token: "t2", name: "codex-2026-12-18-2" })?.code ?? ""
  assert.match(first, /^export MIRABASE_KEY_CODEX_2026_12_18='t1'$/mu)
  assert.match(first, /--bearer-token-env-var MIRABASE_KEY_CODEX_2026_12_18$/mu)
  assert.match(second, /--bearer-token-env-var MIRABASE_KEY_CODEX_2026_12_18_2$/mu)
})
