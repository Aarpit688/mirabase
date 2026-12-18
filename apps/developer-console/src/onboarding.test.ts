import assert from "node:assert/strict"
import { test } from "node:test"

import {
  GUIDE_STEPS, guideOpenOf, guideProgressOf, guideTargetOf, quickstartKey, QUICKSTART_KEY_DAYS, nextGuideStep, nextStep, progressOf, startStepOf, STEPS,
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

test("a step leads to the place that does it: the host picker, the lines to say to the AI tool, the question box", () => {
  assert.equal(guideTargetOf("connect", { connected: false, holdsContent: false }), '[data-module="connect"]')
  assert.equal(guideTargetOf("add", { connected: true, holdsContent: false }), ".try-saying")
  assert.equal(guideTargetOf("add", { connected: false, holdsContent: false }), '[data-module="connect"]')
  assert.equal(guideTargetOf("ask", { connected: true, holdsContent: true }), '[data-module="ask"] input')
  assert.equal(guideTargetOf("ask", { connected: true, holdsContent: false }), ".try-saying")
})

test("the checklist's connect step brings the connect panel into view, never the setup dialog's key steps", () => {
  const where = { connected: false, holdsContent: false }
  for (const fromEmptyPage of [false, true]) {
    for (const dialogWrite of [false, true]) {
      assert.deepEqual(guideOpenOf("connect", { ...where, fromEmptyPage, dialogWrite }), { kind: "scroll", selector: '[data-module="connect"]' })
    }
  }
  // Once connected, the same step still lands on the connect panel (a second tool).
  assert.deepEqual(guideOpenOf("connect", { connected: true, holdsContent: true, fromEmptyPage: false, dialogWrite: true }), { kind: "scroll", selector: '[data-module="connect"]' })
  // Adding content from an empty page, where the console cannot upload, is the dialog's write step.
  assert.deepEqual(guideOpenOf("add", { ...where, fromEmptyPage: true, dialogWrite: true }), { kind: "dialog", step: "write" })
  assert.deepEqual(guideOpenOf("add", { connected: true, holdsContent: false, fromEmptyPage: false, dialogWrite: true }), { kind: "scroll", selector: ".try-saying" })
  assert.deepEqual(guideOpenOf("ask", { connected: true, holdsContent: true, fromEmptyPage: false, dialogWrite: true }), { kind: "scroll", selector: '[data-module="ask"] input' })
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
