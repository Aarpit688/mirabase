import assert from "node:assert/strict"
import { test } from "node:test"

import {
  createStepLog, GUIDE_STEPS, guideOpenOf, guideProgressOf, quickstartKey, QUICKSTART_KEY_DAYS, nextGuideStep, nextStep, progressOf, startStepOf, STEPS,
  type Milestone, type OnboardingState,
} from "./onboarding.ts"

const NOW = "2026-12-17T08:00:00Z"
function state(milestones: readonly Milestone[], over: Partial<OnboardingState> = {}): OnboardingState {
  return {
    plan: "free", signup_mode: "instant", answer_available: true,
    milestones: Object.fromEntries(milestones.map((name) => [name, NOW])), ...over,
  }
}

test("the guide has three outcome steps, in order", () => {
  assert.deepEqual([...GUIDE_STEPS], ["connect", "add", "ask"])
})

test("nothing done: nothing ticked, connect is next", () => {
  const progress = guideProgressOf({ state: state([]) })
  assert.deepEqual(progress, { connect: false, add: false, ask: false })
  assert.equal(nextGuideStep(progress), "connect")
})

test("connect is the first MCP connection; add is the first write", () => {
  assert.deepEqual(guideProgressOf({ state: state(["first_mcp_connection"]) }), { connect: true, add: false, ask: false })
  assert.deepEqual(guideProgressOf({ state: state(["first_write"]) }), { connect: false, add: true, ask: false })
})

test("ask is a cited answer, or an AI tool finding something, or a search where there is no answer model", () => {
  assert.equal(guideProgressOf({ state: state(["first_answer"]) }).ask, true)
  assert.equal(guideProgressOf({ state: state(["first_mcp_recall"]) }).ask, true)
  assert.equal(guideProgressOf({ state: state(["first_search"]) }).ask, false, "a search is not an answer where a model exists")
  assert.equal(guideProgressOf({ state: state(["first_search"], { answer_available: false }) }).ask, true)
  assert.equal(guideProgressOf({ state: state(["first_answer"], { answer_available: false }) }).ask, true)
})

test("steps can be done in any order; the next one is the first not done", () => {
  const progress = guideProgressOf({ state: state(["first_answer", "first_write"]) })
  assert.deepEqual(progress, { connect: false, add: true, ask: true })
  assert.equal(nextGuideStep(progress), "connect")
  assert.equal(nextGuideStep(guideProgressOf({ state: state(["first_mcp_connection", "first_write", "first_mcp_recall"]) })), undefined)
})

test("no milestones can be read (a Member, an old deployment): nothing is ticked from them", () => {
  assert.deepEqual(guideProgressOf({ state: undefined }), { connect: false, add: false, ask: false })
})

test("?start names a step, a tile or nothing: nothing and unknown values lead to the first step not done", () => {
  assert.equal(startStepOf("ask", "connect"), "ask")
  assert.equal(startStepOf("add", undefined), "add")
  assert.equal(startStepOf("", "add"), "add", "a bare ?start")
  assert.equal(startStepOf("", undefined), "connect", "everything done: the connect panel is the one place left to look at")
  assert.equal(startStepOf("bogus", "ask"), "ask")
  assert.equal(startStepOf("pick", "add"), "connect", "the host picker is the connect step")
  assert.equal(startStepOf("claude", "ask"), "connect", "a tile is the connect step")
})

test("adding content and connecting an agent open the first-run block; asking goes to the question once there is content", () => {
  const both = { adds: true, dialogWrite: true }
  for (const holdsContent of [false, true]) {
    assert.deepEqual(guideOpenOf("connect", { ...both, holdsContent }), { kind: "start", path: "agent" }, "one prompt, also for a second agent")
    assert.deepEqual(guideOpenOf("add", { ...both, holdsContent }), { kind: "start", path: "console" }, "never the setup dialog where the console adds content itself")
  }
  assert.deepEqual(guideOpenOf("ask", { ...both, holdsContent: true }), { kind: "ask" })
  assert.deepEqual(guideOpenOf("ask", { ...both, holdsContent: false }), { kind: "start", path: "console" }, "nothing to ask about yet")
})

test("a console that cannot add content writes the first file in its dialog, or leaves it to an agent", () => {
  assert.deepEqual(guideOpenOf("add", { adds: false, dialogWrite: true, holdsContent: false }), { kind: "dialog", step: "write" })
  assert.deepEqual(guideOpenOf("add", { adds: false, dialogWrite: false, holdsContent: false }), { kind: "start", path: "agent" })
})

test("the first run reports each step once per page load, and a report that fails is dropped", async () => {
  const sent: string[] = []
  const report = createStepLog(async (step) => { sent.push(step); throw new Error("offline") })
  for (const step of ["first_screen", "path_console", "first_screen", "path_agent", "path_console"] as const) report(step)
  await new Promise((resolve) => { setTimeout(resolve, 0) })
  assert.deepEqual(sent, ["first_screen", "path_console", "path_agent"])
})

test("the Quickstart key reads, answers and writes, never manages Spaces or confirms memories, and expires in 90 days", () => {
  const now = new Date("2026-12-19T10:00:00Z")
  const key = quickstartKey("prn_1", now)
  assert.deepEqual(key.grant_capabilities, ["knowledge:read", "knowledge:answer", "knowledge:write"])
  assert.equal(QUICKSTART_KEY_DAYS, 90)
  assert.equal(key.expires_at, "2027-03-19T10:00:00.000Z")
})

test("an account that connected through OAuth and never made a key completes connect and is not told to create a key", () => {
  const oauthOnly = state(["first_mcp_connection"])
  assert.equal(guideProgressOf({ state: oauthOnly }).connect, true)
  const legacy = progressOf({ state: oauthOnly, liveKeys: 0 })
  assert.equal(legacy.key, true)
  assert.equal(legacy.agent, true)
  assert.notEqual(nextStep(legacy), "key")
})

test("the four-step checklist still works for an edition that draws it", () => {
  assert.deepEqual([...STEPS], ["key", "write", "context", "agent"])
  const progress = progressOf({ state: state(["key_created", "first_request"]), liveKeys: 1 })
  assert.deepEqual(progress, { key: true, write: false, context: false, agent: false })
  assert.equal(nextStep(progress), "write")
  assert.equal(progressOf({ state: undefined, liveKeys: 1 }).key, true)
})
