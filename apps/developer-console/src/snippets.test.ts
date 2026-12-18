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
