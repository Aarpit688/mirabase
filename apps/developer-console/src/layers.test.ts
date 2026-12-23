import assert from "node:assert/strict"
import { test } from "node:test"

import { estimateTokens, KIND_MARK, kindOf, kindOfSource, LAYER_OF_KIND, layerTotals, packShares, ruleParts, type Pack } from "./layers/context-layers.ts"
import { historyOfDossier, historyOfListedVersions, historySteps, recentChanges, recordsWriteKind, withWriters, writerOf } from "./layers/file-history.ts"
import { RELATION_ROW, relationCounts, relationGraph, relationRow } from "./layers/knowledge-relations.ts"
import {
  axisTicks, DECAY_STYLE, decayOf, endedAt, extentOf, hasServing, laneOrder, LIFE_GLYPH, LIFE_STATES, LIFE_SWATCH, lifeColor, lifeCounts, lifeEvents,
  laneEnd, lifeStateOf, listsRead, maskSecrets, positionOf, STATE_LISTS, stateTally, ticksOf, valueChains,
} from "./layers/memory-life.ts"
import { LAYER_STRINGS } from "./layers/strings.ts"
import { EMPTY_SNAPSHOT, linkReplacements, withHistory, type Entry, type Memory } from "./space-data.ts"

const NOW = Date.parse("2026-12-04T00:00:00Z")
const daysAgo = (days: number): string => new Date(NOW - days * 86_400_000).toISOString()
const memory = (id: string, extra: Partial<Memory> = {}): Memory => ({
  id, kind: "fact", status: "confirmed", text: id, pinned: false, created_at: daysAgo(30), updated_at: daysAgo(30), ...extra,
})

// ---- memory lifecycle ----

test("a memory's state follows what the service recorded, forgotten and closed first", () => {
  assert.equal(lifeStateOf(memory("a"), NOW), "in_effect")
  assert.equal(lifeStateOf(memory("a", { status: "candidate" }), NOW), "candidate")
  assert.equal(lifeStateOf(memory("a", { dormant: { reason: "quote_missing", dream_id: "d" } }), NOW), "dormant")
  assert.equal(lifeStateOf(memory("a", { valid_to: daysAgo(2), dormant: { reason: "unused", dream_id: "d" } }), NOW), "replaced")
  // A replacement that takes effect later is not yet a replacement.
  assert.equal(lifeStateOf(memory("a", { valid_to: new Date(NOW + 86_400_000).toISOString() }), NOW), "in_effect")
  assert.equal(lifeStateOf(memory("a", { status: "superseded" }), NOW), "superseded")
  // Closed by an edit of its source: the service names the memory that took over, so it is a replaced value.
  assert.equal(lifeStateOf(memory("a", { status: "superseded", valid_to: daysAgo(2), replaced_by: { id: "b", text: "b" } }), NOW), "replaced")
  assert.equal(lifeStateOf(memory("a", { status: "rejected" }), NOW), "rejected")
  assert.equal(lifeStateOf(memory("a", { forgotten_at: daysAgo(1) }), NOW), "forgotten")
  assert.equal(lifeStateOf(memory("a", { status: "forgotten" as Memory["status"] }), NOW), "forgotten")
  const counts = lifeCounts([memory("a"), memory("b", { status: "candidate" }), memory("c", { forgotten_at: daysAgo(1) })], NOW)
  assert.equal(counts.in_effect + counts.candidate + counts.forgotten, 3)
  assert.equal(counts.dormant, 0)
})

test("decay maps the last serving to five bands, and to nothing when the deployment does not report it", () => {
  assert.equal(decayOf(memory("a"), NOW), undefined)
  assert.equal(decayOf(memory("a", { served: { count: 0 } }), NOW), "never")
  assert.equal(decayOf(memory("a", { served: { count: 3, last_served_at: daysAgo(7) } }), NOW), "week")
  assert.equal(decayOf(memory("a", { served: { count: 3, last_served_at: daysAgo(7.5) } }), NOW), "month")
  assert.equal(decayOf(memory("a", { served: { count: 3, last_served_at: daysAgo(30) } }), NOW), "month")
  assert.equal(decayOf(memory("a", { served: { count: 3, last_served_at: daysAgo(90) } }), NOW), "quarter")
  assert.equal(decayOf(memory("a", { served: { count: 3, last_served_at: daysAgo(91) } }), NOW), "idle")
  assert.equal(decayOf(memory("a", { served: { count: 3, last_served_at: "not a date" } }), NOW), undefined)
  assert.equal(hasServing([memory("a")]), false)
  assert.equal(hasServing([memory("a"), memory("b", { served: { count: 0 } })]), true)
  // Fainter with age, and each band has its own ring so the meaning does not rest on grey levels.
  assert.ok(DECAY_STYLE.week.opacity > DECAY_STYLE.month.opacity && DECAY_STYLE.month.opacity > DECAY_STYLE.quarter.opacity && DECAY_STYLE.quarter.opacity > DECAY_STYLE.idle.opacity)
  assert.equal(new Set(Object.values(DECAY_STYLE).map((style) => style.ring)).size, 4)
})

test("each state has one swatch, glyph and colour, the same the graph, the list and the lifecycle draw", () => {
  for (const state of LIFE_STATES) {
    assert.equal(LIFE_SWATCH[state].glyph, LIFE_GLYPH[state])
    assert.match(lifeColor(state), /^rgb\(\d+, \d+, \d+\)$/u)
  }
  assert.notEqual(lifeColor("candidate"), lifeColor("in_effect"))
  assert.notEqual(LIFE_SWATCH.dormant.glyph, LIFE_SWATCH.in_effect.glyph)
})

test("an ended memory has an end date and no serving band; an active one has a band and no end", () => {
  const served = { count: 3, last_served_at: daysAgo(2) }
  assert.equal(decayOf(memory("a", { served }), NOW, "in_effect"), "week")
  for (const state of ["replaced", "superseded", "rejected", "forgotten"] as const) assert.equal(decayOf(memory("a", { served }), NOW, state), undefined)
  assert.equal(endedAt(memory("a", { valid_to: daysAgo(3) }), "replaced"), daysAgo(3))
  assert.equal(endedAt(memory("a", { forgotten_at: daysAgo(1) }), "forgotten"), daysAgo(1))
  assert.equal(endedAt(memory("a", { updated_at: daysAgo(4) }), "superseded"), daysAgo(4))
  // Closing a memory sets `valid_to`; a distilled memory's `updated_at` stays the time it was written.
  assert.equal(endedAt(memory("a", { valid_to: daysAgo(3), updated_at: daysAgo(30) }), "superseded"), daysAgo(3))
  assert.equal(endedAt(memory("a", { valid_to: daysAgo(3), updated_at: daysAgo(30) }), "rejected"), daysAgo(3))
  assert.equal(endedAt(memory("a"), "in_effect"), undefined)
  assert.equal(endedAt(memory("a"), "dormant"), undefined)
})

test("axis ticks keep a minimum gap at the measured width and stay clear of Now", () => {
  const extent = { start: NOW - 400 * 86_400_000, end: NOW + 10 * 86_400_000 }
  const at = (tick: number, width: number): number => positionOf(tick, extent) * width
  for (const width of [240, 480, 960]) {
    const ticks = axisTicks(extent, width, NOW)
    assert.ok(ticks.length > 0)
    for (let index = 1; index < ticks.length; index += 1) assert.ok(at(ticks[index]!, width) - at(ticks[index - 1]!, width) >= 56)
    assert.ok(ticks.every((tick) => Math.abs(at(tick, width) - at(NOW, width)) >= 56))
  }
  assert.ok(axisTicks(extent, 240, NOW).length < axisTicks(extent, 960, NOW).length)
})

test("forgotten text is shown with credential-like spans masked", () => {
  assert.equal(maskSecrets("My password: hunter2 for the VPN"), "My password: •••••• for the VPN")
  assert.equal(maskSecrets("我的密码是 abc123"), "我的密码是 ••••••")
  assert.equal(maskSecrets("use sk-live_0123456789abcdefXYZ now"), "use •••••• now")
  assert.equal(maskSecrets("Forget that I moved to Berlin"), "Forget that I moved to Berlin")
})

test("value chains run oldest to newest from replaced_by and supersedes, without cycles", () => {
  const old = memory("old", { valid_from: daysAgo(20), valid_to: daysAgo(10), replaced_by: { id: "mid", text: "mid" } })
  const mid = memory("mid", { valid_from: daysAgo(10), supersedes: "old" })
  const newest = memory("new", { valid_from: daysAgo(2), supersedes: "mid" })
  const chains = valueChains([newest, mid, old], NOW)
  assert.equal(chains.length, 1)
  assert.deepEqual(chains[0]?.steps.map((step) => step.id), ["old", "mid", "new"])
  assert.equal(chains[0]?.steps[0]?.state, "replaced")
  assert.equal(chains[0]?.steps[1]?.to, daysAgo(2))
  // A replacement outside the loaded list is still a step, named by its text.
  const outside = valueChains([memory("x", { valid_to: daysAgo(1), replaced_by: { id: "y", text: "the new value" } })], NOW)
  assert.deepEqual(outside[0]?.steps.map((step) => step.text), ["x", "the new value"])
  const loop = valueChains([memory("p", { supersedes: "q" }), memory("q", { supersedes: "p" })], NOW)
  assert.equal(loop.length, 0)
  assert.deepEqual(valueChains([memory("lonely")], NOW), [])
  // A closed value ends on the date its lane label names, not on its successor's start.
  const closed = memory("closed", { status: "superseded", valid_from: daysAgo(20), updated_at: daysAgo(7) })
  const after = memory("after", { valid_from: daysAgo(3), supersedes: "closed" })
  assert.equal(valueChains([after, closed], NOW)[0]?.steps[0]?.to, daysAgo(7))
})

test("a closed memory is linked to the value that holds now when only its successor names it", () => {
  const closed = (id: string, extra: Partial<Memory> = {}) => memory(id, { status: "superseded", ...extra })
  const first = closed("first")
  const second = closed("second", { supersedes: "first" })
  const now = memory("now", { supersedes: "second" })
  const linked = linkReplacements([first, second, now])
  assert.deepEqual(linked.map((item) => item.replaced_by?.id), ["now", "now", undefined])
  assert.deepEqual(linked.map((item) => lifeStateOf(item, NOW)), ["replaced", "replaced", "in_effect"])
  // The engine's own answer is kept, here and further along the chain.
  assert.equal(linkReplacements([closed("a", { replaced_by: { id: "x", text: "x" } }), memory("b", { supersedes: "a" })])[0]?.replaced_by?.id, "x")
  assert.equal(linkReplacements([first, closed("second", { supersedes: "first", replaced_by: { id: "y", text: "y" } })])[0]?.replaced_by?.id, "y")
  // No successor, one no longer in effect, and a loop name nothing.
  assert.equal(linkReplacements([first])[0]?.replaced_by, undefined)
  assert.equal(linkReplacements([first, memory("no", { status: "rejected", supersedes: "first" })])[0]?.replaced_by, undefined)
  assert.equal(linkReplacements([closed("p", { supersedes: "q" }), closed("q", { supersedes: "p" })])[0]?.replaced_by, undefined)
})

test("history joins the memories once each, and a memory in two lists is in the one it moved to", () => {
  const base = { ...EMPTY_SNAPSHOT, memories: [memory("a"), memory("b", { status: "candidate" })] }
  assert.equal(withHistory(base), base.memories, "nothing read, nothing changed")
  const full = withHistory({ ...base, superseded: [memory("c", { status: "superseded" })], rejected: [memory("b", { status: "rejected" })] })
  assert.deepEqual(full.map((item) => [item.id, item.status]), [["a", "confirmed"], ["c", "superseded"], ["b", "rejected"]])
  // A history list whose last read failed may hold a memory that is in effect again: the default list, read since, says so.
  const older = { ...base, superseded: [memory("a", { status: "superseded" }), memory("c", { status: "superseded" })] }
  assert.deepEqual(withHistory({ ...older, unread: ["superseded"] }).map((item) => [item.id, item.status]), [["a", "confirmed"], ["b", "candidate"], ["c", "superseded"]])
  assert.deepEqual(withHistory({ ...older, unread: ["memories", "superseded"] }).map((item) => [item.id, item.status]), [["b", "candidate"], ["a", "superseded"], ["c", "superseded"]])
})

test("a lane ends where its memory ended, and runs to now only while the memory is in effect", () => {
  assert.equal(laneEnd(memory("live"), NOW), NOW)
  assert.equal(laneEnd(memory("closed", { status: "superseded", updated_at: daysAgo(7) }), NOW), Date.parse(daysAgo(7)))
  assert.equal(laneEnd(memory("rejected", { status: "rejected", updated_at: daysAgo(5) }), NOW), Date.parse(daysAgo(5)))
  assert.equal(laneEnd(memory("replaced", { valid_to: daysAgo(4) }), NOW), Date.parse(daysAgo(4)))
  assert.equal(laneEnd(memory("forgotten", { forgotten_at: daysAgo(1) }), NOW), Date.parse(daysAgo(1)))
  // A replacement still ahead does not end the lane.
  assert.equal(laneEnd(memory("later", { valid_to: new Date(NOW + 86_400_000).toISOString() }), NOW), NOW)
})

test("lanes put memories with a life event first and share one clamped time axis", () => {
  const forgotten = memory("f", { forgotten_at: daysAgo(3) })
  const live = memory("l", { updated_at: daysAgo(1), served: { count: 1, last_served_at: daysAgo(4) } })
  const replaced = memory("r", { valid_to: daysAgo(5) })
  assert.deepEqual(laneOrder([live, replaced, forgotten], 2, NOW).map((item) => item.id), ["f", "r"])
  assert.deepEqual(lifeEvents(live).map((event) => event.kind), ["recorded", "served"])
  assert.deepEqual(lifeEvents(forgotten).map((event) => event.kind), ["recorded", "forgotten"])
  const extent = extentOf([live, replaced, forgotten], NOW)
  assert.ok(extent.start < Date.parse(daysAgo(30)) && extent.end > NOW)
  assert.equal(positionOf(-1e15, extent), 0)
  assert.equal(positionOf(1e15, extent), 1)
  assert.ok(positionOf(daysAgo(3), extent) > positionOf(daysAgo(30), extent))
  assert.ok(ticksOf(extent).every((tick) => tick > extent.start && tick < extent.end))
  assert.ok(ticksOf({ start: NOW - 400 * 86_400_000, end: NOW }).every((tick) => new Date(tick).getUTCDate() === 1))
})

// ---- context compiler ----

const pack = (items: Pack["items"], route: Partial<Pack["route"]> = {}, used = 1000, budget = 4000): Pack =>
  ({ items, tokens_used: used, budget_tokens: budget, route: { rules_fired: [], ...route } })
const item = (citation_id: string, source: string, selected_by: string, text: string, detail = "full") => ({ citation_id, source, selected_by, text, detail })

test("each item is attributed to one layer by selected_by first, then source", () => {
  assert.equal(kindOf({ source: "knowledge", selected_by: "task" }), "file")
  assert.equal(kindOf({ source: "knowledge", selected_by: "knowledge" }), "fact")
  assert.equal(kindOf({ source: "knowledge", selected_by: "computed_table" }), "table")
  assert.equal(kindOf({ source: "files", selected_by: "whole_table" }), "table")
  assert.equal(kindOf({ source: "memory", selected_by: "standing" }), "memory")
  assert.equal(kindOf({ source: "agent_profile", selected_by: "agent_profile" }), "profile")
  assert.equal(kindOf({ source: "changes", selected_by: "recent_change" }), "change")
  assert.equal(kindOf({ source: "skills", selected_by: "skill_index" }), "skill")
  assert.equal(LAYER_OF_KIND.fact, "knowledge")
  assert.equal(LAYER_OF_KIND.profile, "memory")
  assert.equal(LAYER_OF_KIND.table, "files")
})

test("a trace's knowledge source is drawn as knowledge facts, not files", () => {
  assert.equal(kindOfSource("knowledge"), "fact")
  assert.equal(KIND_MARK[kindOfSource("knowledge")], KIND_MARK.fact)
  assert.equal(kindOfSource("files"), "file")
  assert.equal(kindOfSource("memory"), "memory")
  assert.equal(kindOfSource("agent_profile"), "profile")
})

test("token shares split each source's exact total by length and never exceed what the pack used", () => {
  const shares = packShares(pack([
    item("c1", "knowledge", "task", "a".repeat(400)),
    item("c2", "knowledge", "knowledge", "a".repeat(100)),
    item("c3", "memory", "standing", "short"),
  ], { sources: [
    { source: "knowledge", budget: 3000, used: 500, picked: 2, omitted: 0, why: "filled" },
    { source: "memory", budget: 500, used: 40, picked: 1, omitted: 0, why: "filled" },
  ], unused_tokens: 3000 }, 600))
  assert.deepEqual(shares.items.map((share) => share.tokens), [400, 100, 40])
  assert.equal(shares.other, 60)
  assert.equal(shares.unused, 3000)
  assert.equal(shares.items[0]?.share, 0.1)
  assert.deepEqual(layerTotals(shares), { files: 400, knowledge: 100, memory: 40 })
  // Without route sources: own estimates, scaled down to tokens_used when they would exceed it.
  const bare = packShares(pack([item("c1", "knowledge", "task", "a".repeat(4000))], {}, 100, 4000))
  assert.equal(bare.items[0]?.tokens, 100)
  assert.equal(bare.other, 0)
  assert.equal(bare.unused, 3900)
  assert.equal(packShares(pack([], {}, 0, 0)).budget, 1)
})

test("token estimates count CJK characters one each and the rest by four", () => {
  assert.equal(estimateTokens("abcd"), 1)
  assert.equal(estimateTokens("abcde"), 2)
  assert.equal(estimateTokens("上线日期"), 4)
  assert.equal(estimateTokens(""), 1)
})

test("every rule the service names has plain words, and unknown rules keep their code", () => {
  const rules = [
    "purpose:explicit", "purpose:inferred:task", "purpose:planned:coding", "budget:table:task", "budget:table:kind:bugfix", "tier:fast:lexical_only",
    "weights:caller", "weights:feedback", "scope:no_visible_space", "files:named_in_task", "files:named_by_plan", "source:off:skills:not_agent_caller",
    "source:off:memory:weight_zero", "source:off:changes:answer_default", "planner:planned", "planner:cache_hit", "planner:fallback:timeout",
    "planner:skipped:rerank_off", "plan:weights:model", "plan:weights:needs", "plan:weights_ignored:caller", "coverage:gaps:2", "coverage:filled:3",
    "table_aggregate:computed", "table_aggregate:not_computed:ambiguous_column", "budget:entry_share_lifted:knowledge", "detail:full_items:budget",
    "knowledge:skipped:as_of", "time:current", "rerank:budget_exceeded", "coverage:rerank:budget_exceeded",
  ]
  for (const rule of rules) {
    const { key } = ruleParts(rule)
    for (const language of ["en", "zh"] as const) assert.ok(key in LAYER_STRINGS[language], `${rule} → ${key} (${language})`)
  }
  assert.deepEqual(ruleParts("source:off:skills:not_agent_caller").values, { source: "skills" })
  assert.deepEqual(ruleParts("coverage:gaps:2").values, { n: "2" })
  assert.equal(ruleParts("something:new").key in LAYER_STRINGS.en, false)
})

// ---- file history ----

test("versions read oldest first; the write kind and the changed share appear only when the version says", () => {
  const steps = historySteps([
    { version_id: "v2", written_at: "2026-11-05T00:00:00Z", operation: "update", key_name: "Agent", client: "mcp", edit: { kind: "patch", edits: 2, bytes_changed: 50, size_bytes: 1000 } },
    { version_id: "v1", written_at: "2026-11-01T00:00:00Z", operation: "create" },
    { version_id: "v3", written_at: "2026-11-06T00:00:00Z", operation: "update", edit: { kind: "rewrite", bytes_changed: 5000, size_bytes: 1000 } },
  ])
  assert.deepEqual(steps.map((step) => step.version.version_id), ["v1", "v2", "v3"])
  assert.equal(steps[0]?.write, undefined)
  assert.equal(steps[0]?.changed, undefined)
  assert.equal(steps[1]?.write, "patch")
  assert.equal(steps[1]?.changed, 0.05)
  assert.equal(steps[1]?.by, "Agent")
  assert.equal(steps[2]?.changed, 1)
  assert.equal(recordsWriteKind([{ version_id: "v1", written_at: "", operation: "create" }]), false)
})

// Seen on the starter: it has no knowledge map, so the dossier answers 404 and the Files page showed no
// history at all; the file's own version list has it.
test("without the dossier, the history comes from the version list: the first version is the creation, the others updates", () => {
  const listed = historyOfListedVersions([
    { id: "v3", created_at: "2026-11-06T00:00:00Z", updated_from: "v2", edit: { kind: "rewrite", size_bytes: 900 } },
    { id: "v2", created_at: "2026-11-05T00:00:00Z", updated_from: "v1", edit: { kind: "patch", edits: 1, bytes_changed: 10, size_bytes: 1000 } },
    { id: "v1", created_at: "2026-11-01T00:00:00Z" },
  ], false)
  assert.equal(listed.total, 3)
  assert.equal(listed.olderNotListed, false)
  const steps = historySteps(listed.versions)
  assert.deepEqual(steps.map((step) => [step.version.version_id, step.version.operation, step.write]), [
    ["v1", "create", undefined], ["v2", "update", "patch"], ["v3", "update", "rewrite"],
  ])
  assert.equal(steps[1]?.changed, 0.01)
  assert.equal(steps.some((step) => step.by !== undefined), false)
  // A page that does not reach the first version names no creation and says older versions exist.
  const page = historyOfListedVersions([{ id: "v9", created_at: "2026-11-09T00:00:00Z", updated_from: "v8" }], true)
  assert.deepEqual([page.versions[0]?.operation, page.olderNotListed], ["update", true])
  const dossier = historyOfDossier({ stored_by: { versions: 7, data: [{ version_id: "v7", written_at: "2026-11-09T00:00:00Z", operation: "update" }] } })
  assert.deepEqual([dossier.total, dossier.olderNotListed], [7, true])
})

// The owner's rule: anyone who reads the Space sees the writer's connection name (`written_by.writer_name`, from
// `GET /v2/entries/{id}/versions`); the key and the client with its version only an admin. No model is shown: the
// engine does not record one.
test("the writer: the connection name first, then the key name; the client with its version; nothing invented", () => {
  const [byName, byKey, unknown, session] = historySteps([
    { version_id: "v1", written_at: "2026-11-01T00:00:00Z", operation: "create", key_name: "old key name", written_by: { writer_name: "Claude", client_name: "claude-code", client_version: "2.3.1" } },
    { version_id: "v2", written_at: "2026-11-02T00:00:00Z", operation: "update", key_name: "Agent", client_name: "codex" },
    { version_id: "v3", written_at: "2026-11-03T00:00:00Z", operation: "update", written_by: null },
    { version_id: "v4", written_at: "2026-11-04T00:00:00Z", operation: "update", written_by: { writer_name: null } },
  ])
  assert.deepEqual([byName?.by, byName?.client], ["Claude", "claude-code 2.3.1"])
  assert.deepEqual([byKey?.by, byKey?.client], ["Agent", "codex"])
  assert.deepEqual([unknown?.by, unknown?.client], [undefined, undefined])
  assert.deepEqual([session?.by, session?.client], [undefined, undefined])
  assert.equal(writerOf(byName as never), "Claude · claude-code 2.3.1")
  assert.equal(writerOf(byKey as never), "Agent · codex")
  assert.equal(writerOf(unknown as never), undefined)
})

test("the version list's writers join the dossier's versions by id; versions the list does not name keep what they had", () => {
  const dossier = historyOfDossier({ stored_by: { versions: 3, data: [
    { version_id: "v3", written_at: "2026-11-03T00:00:00Z", operation: "update" },
    { version_id: "v2", written_at: "2026-11-02T00:00:00Z", operation: "update", key_name: "Mine" },
    { version_id: "v1", written_at: "2026-11-01T00:00:00Z", operation: "create" },
  ] } })
  const joined = withWriters(dossier, [
    { id: "v3", created_at: "2026-11-03T00:00:00Z", updated_from: "v2", written_by: { writer_name: "Cursor" } },
    { id: "v2", created_at: "2026-11-02T00:00:00Z", updated_from: "v1", written_by: null },
  ])
  assert.deepEqual(joined.versions.map((version) => [version.version_id, version.written_by, version.key_name]), [
    ["v3", { writer_name: "Cursor" }, undefined], ["v2", null, "Mine"], ["v1", undefined, undefined],
  ])
  assert.deepEqual(historySteps(joined.versions).map((step) => step.by), [undefined, "Mine", "Cursor"])
  assert.equal(joined.total, 3)
  assert.notEqual(joined, dossier, "a new object; the dossier's history is not changed")
  assert.equal(dossier.versions[0]?.written_by, undefined)
  const listed = historyOfListedVersions([{ id: "v1", created_at: "2026-11-01T00:00:00Z", written_by: { writer_name: "Grok" } }], false)
  assert.equal(historySteps(listed.versions)[0]?.by, "Grok")
})

test("recent changes list files newest first and tell an added file from a changed one", () => {
  const entry = (id: string, created: string, modified: string | undefined, file = true): Entry => ({
    id, space_id: "s", title: id, created_at: created, updated_at: modified ?? created,
    file: file ? { path: `/${id}.md`, size: 1, media_type: "text/markdown", ...(modified === undefined ? {} : { modified_at: modified }) } : null,
    knowledge: { state: "indexed" },
  })
  const changes = recentChanges([
    entry("a", "2026-11-01T00:00:00Z", "2026-11-03T00:00:00Z"),
    entry("b", "2026-11-04T00:00:00Z", undefined),
    entry("c", "2026-11-09T00:00:00Z", undefined, false),
  ], 5)
  assert.deepEqual(changes.map((change) => [change.entry.id, change.created]), [["b", true], ["a", false]])
  // A task record under .mirabase/ is a system file: it never heads the list, however recent.
  const system: Entry = { ...entry("t", "2026-11-10T00:00:00Z", undefined), file: { path: "/.mirabase/tasks/t.md", size: 1, media_type: "text/markdown" } }
  assert.deepEqual(recentChanges([system, entry("b", "2026-11-04T00:00:00Z", undefined)], 5).map((change) => change.entry.id), ["b"])
  // Also below a member's root.
  const nested: Entry = { ...entry("n", "2026-11-11T00:00:00Z", undefined), file: { path: "/team/.mirabase/tasks/2026-11/task_5e6f7a8b9c0d1e2f3a4b5c6d.md", size: 1, media_type: "text/markdown" } }
  assert.deepEqual(recentChanges([nested, entry("b", "2026-11-04T00:00:00Z", undefined)], 5).map((change) => change.entry.id), ["b"])
})

// ---- knowledge relations ----

test("the relation graph lists each source and relation once and keeps facts outside the list apart", () => {
  const fact = (id: string, text: string) => ({ id: `fact:${id}`, type: "fact" as const, memory_id: id, text, kind: "fact", status: "confirmed" as const, sources: { files: 1, independent: 1 }, dates: {} })
  const other = (id: string, text: string) => ({ id, kind: "fact", status: "confirmed" as const, text, pinned: false, created_at: "", updated_at: "" })
  const graph = relationGraph([
    { fact: fact("m1", "launch 28 Nov"), sources: [{ entry_id: "e1", path: "/plan.md", quote: "q" }], related: [
      { relation: "updates", direction: "out", origin: "rule", depth: 1, memory: other("m0", "launch 21 Nov") },
      { relation: "supports", direction: "out", origin: "rule", depth: 1, memory: other("m2", "on call") },
      { relation: "supports", direction: "out", origin: "rule", depth: 2, memory: other("m9", "two hops") },
    ] },
    { fact: fact("m2", "on call"), sources: [{ entry_id: "e1", path: "/plan.md" }, { entry_id: "e2" }], related: [
      { relation: "supports", direction: "in", origin: "rule", depth: 1, memory: other("m1", "launch 28 Nov") },
    ] },
  ])
  assert.deepEqual(graph.sources.map((node) => node.label), ["/plan.md", "e2"])
  assert.deepEqual(graph.facts.map((node) => [node.id, node.kind === "fact" && node.loaded]), [["mem:m1", true], ["mem:m2", true], ["mem:m0", false]])
  assert.equal(graph.edges.filter((edge) => edge.kind === "states").length, 3)
  const relations = graph.edges.filter((edge) => edge.kind === "relation")
  assert.equal(relations.length, 2)
  assert.deepEqual(relations.find((edge) => edge.relation === "updates") && [relations[0]?.from, relations[0]?.to], ["mem:m1", "mem:m0"])
  assert.deepEqual([...relationCounts(graph)], [["updates", 1], ["supports", 1]])
  assert.ok(graph.facts.every((node) => node.y >= 0 && node.y <= 1))
})

test("the layer strings have the same keys in English and Chinese", () => {
  assert.deepEqual(Object.keys(LAYER_STRINGS.zh).sort(), Object.keys(LAYER_STRINGS.en).sort())
  for (const [key, text] of Object.entries(LAYER_STRINGS.en)) assert.ok(!/qdrant|supabase|postgres|s3\b/iu.test(text), key)
})

test("the relation graph's rows: as drawn for a mouse; under a finger each fact's band is at least 44 px at the scale it is drawn", () => {
  assert.equal(relationRow(false, 0.5), RELATION_ROW)
  assert.equal(relationRow(true, 0), RELATION_ROW, "not measured yet")
  for (const scale of [0.75, 0.91, 0.94, 1, 1.12, 1.4]) {
    const row = relationRow(true, scale)
    assert.ok((row - 4) * scale >= 44, `band at ${String(scale)}`)
    assert.ok(row >= RELATION_ROW)
  }
  // At 1.4 the mouse's 30-unit band would be 42 px: two more units make 44.
  assert.equal(relationRow(true, 1.4), 36)
})

test("memory-life: a state's count is exact, a lower bound or unknown, by how far its lists are read", () => {
  const all = { more: {}, pending: [], failed: [], stale: [] }
  assert.deepEqual(STATE_LISTS.superseded, ["superseded", "memories"], "a closed memory's successor can be in either list")
  assert.deepEqual(stateTally("replaced", 3, all), { n: 3, exact: true })
  assert.deepEqual(stateTally(undefined, 9, all), { n: 9, exact: true })
  // More to read: a lower bound, except for Closed, whose memories become replaced ones when a successor is read.
  const open = { ...all, more: { memories: "c" } }
  assert.deepEqual(stateTally("in_effect", 100, open), { n: 100, exact: false })
  assert.deepEqual(stateTally("replaced", 0, open), { n: 0, exact: false })
  assert.equal(stateTally("superseded", 2, open), undefined)
  assert.deepEqual(stateTally("rejected", 1, open), { n: 1, exact: true }, "its own list is read")
  assert.deepEqual(stateTally(undefined, 103, open), { n: 103, exact: false })
  // A list on its way: nothing is said of the states that need it, nor of every state together.
  const pending = { ...all, pending: ["rejected" as const] }
  assert.deepEqual([stateTally("rejected", 0, pending), stateTally(undefined, 4, pending), stateTally("in_effect", 4, pending)], [undefined, undefined, { n: 4, exact: true }])
  // A list that failed and was never read: its states are unknown, and every state together is a lower bound.
  const failed = { ...all, failed: ["superseded" as const] }
  assert.deepEqual([stateTally("replaced", 0, failed), stateTally("superseded", 0, failed), stateTally(undefined, 5, failed)], [undefined, undefined, { n: 5, exact: false }])
  // One that failed after it was read holds older rows, of which some may be gone: not even a lower bound.
  assert.equal(stateTally(undefined, 5, { ...failed, stale: ["superseded"] }), undefined)

  // An absent history list is on its way only where the board asks for it, and not once its read failed.
  const held = { ...EMPTY_SNAPSHOT, rejected: [] }
  assert.deepEqual(listsRead(held, true).pending, ["superseded"])
  assert.deepEqual(listsRead(held, false).pending, [])
  assert.deepEqual(listsRead({ ...held, unread: ["superseded"] }, true), { more: {}, pending: [], failed: ["superseded"], stale: [] })
  const older = { ...held, memories: [memory("m1")], unread: ["memories" as const, "rejected" as const] }
  assert.deepEqual(listsRead(older, true).stale, ["memories"], "a failed list that holds nothing has no row that could be gone")
})
