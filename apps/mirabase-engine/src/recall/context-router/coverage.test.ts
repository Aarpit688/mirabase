import { expect, test } from "vitest"

import type { ChunkHit } from "../chunk-hit.js"
import { lexicalNeeds, needTerms, reserveNeedEvidence, uncoveredNeeds } from "./coverage.js"
import { ITEM_ORIGIN } from "./item-origin.js"

const item = (entry: string, text: string, title = "", path?: string) => ({ entry_id: entry, version_id: `${entry}-v`, title, text, ...(path === undefined ? {} : { path }) })

test("content terms: English without stopwords, Chinese as bigrams after removing question characters", () => {
  expect(needTerms("How do we configure the auth session?")).toEqual(["configure", "auth", "session"])
  expect(needTerms("登录的认证配置")).toEqual(["登录", "录认", "认证", "证配", "配置"])
})

test("semantic support requires the exact visible chunk, even for adjacent chunks merged into one item", () => {
  const hit = { entry_id: "e1", version_id: "e1-v", chunk_id: "tail", text: "Retention lasts seven days." }
  const needs = [{ query: "when do records expire?", hits: [hit] }]
  const passage = (text: string, ...chunkIds: string[]) => ({
    ...item("e1", text), [ITEM_ORIGIN]: { versionId: "e1-v", chunkIds, factIds: [] },
  })
  expect(uncoveredNeeds(needs, [passage(hit.text, "tail")])).toEqual([])
  expect(uncoveredNeeds(needs, [passage(`Introduction. Retention lasts\nseven days.`, "head", "tail")])).toEqual([])
  expect(uncoveredNeeds(needs, [passage(hit.text, "head")])).toEqual([0])
  expect(uncoveredNeeds(needs, [passage("Introduction.", "head", "tail")])).toEqual([0])
  expect(uncoveredNeeds(needs, [{ ...passage(hit.text, "tail"), version_id: "other" }])).toEqual([0])
  expect(uncoveredNeeds(needs, [item("e1", hit.text)])).toEqual([0])
})

test("a title or path alone cannot fill a need after masking or rewriting", () => {
  const needs = [{ query: "session cookie settings", hits: [] }]
  expect(uncoveredNeeds(needs, [item("e1", "[masked]", "Session cookie", "/settings")])).toEqual([0])
})

test("Latin terms respect word boundaries without breaking config paths or Chinese text", () => {
  const needs = [{ query: "auth port.", hits: [] }]
  expect(uncoveredNeeds(needs, [item("e1", "oauth report")])).toEqual([0])
  expect(uncoveredNeeds(needs, [item("e1", "端口 port=5432", "", "/config/auth.yaml")])).toEqual([])
})

test("a need is also supported when most of its content terms occur in one item, and unsupported needs are reported", () => {
  const needs = [
    { query: "auth session config", hits: [] },
    { query: "deploy runbook rollback", hits: [] },
    { query: "会话 超时 配置", hits: [] },
  ]
  const items = [item("e1", "session: { ttl: 30m }", "Auth config", "/config/auth.yaml")]
  expect(uncoveredNeeds(needs, items)).toEqual([1, 2])
  expect(uncoveredNeeds(needs, [...items, item("e2", "会话超时的配置在网关里")])).toEqual([1])
})

test("every need is unsupported in an empty pack", () => {
  expect(uncoveredNeeds([{ query: "a b", hits: [] }, { query: "c d", hits: [] }], [])).toEqual([0, 1])
})

test("on fast the closest hits answer a question: half of its terms are enough, and weak or memory hits never count", () => {
  const hit = (id: string, text: string, extra: Partial<ChunkHit> = {}) => ({ chunk_id: id, entry_id: id, version_id: `${id}-v`, title: "", text, score: 0.5, tier: "knowledge", ftsMatch: true, ...extra }) as ChunkHit
  const answers = (hits: readonly ChunkHit[]) => lexicalNeeds(["Tell me the paging threshold.", "What is the expiry date of the database licence?"], hits)
    .map((need) => need.hits.map((one) => one.chunk_id))
  const hits = [
    hit("plan", "Paging starts when the desk tells the crew."),
    hit("alert", "The paging threshold is 840 errors per hour."),
    hit("licence", "The database licence of the archive runs out on 4 June."),
    hit("weak", "Tell the crew about the paging threshold.", { ftsMatch: false }),
    hit("memory", "Tell the crew about the paging threshold.", { tier: "memory" }),
  ]
  expect(answers(hits)).toEqual([["alert"], ["licence"]])
  expect(answers([...hits, hit("renewal", "The expiry date of the database licence is 4 June.")])).toEqual([["alert"], ["renewal"]])
})

test("on fast a passage that covers the Chinese words of a short question answers it, as it does for the lookup", () => {
  const hit = (id: string, text: string) => ({ chunk_id: id, entry_id: id, version_id: `${id}-v`, title: "", text, score: 0.5, tier: "knowledge", ftsMatch: true }) as ChunkHit
  const [need] = lexicalNeeds(["API 阈值是多少"], [hit("report", "区域上线日期是周一。"), hit("limit", "告警的阈值为每小时840次错误。")])
  expect(need?.hits.map((one) => one.chunk_id)).toEqual(["limit"])
})

test("the lowest competitor gives up its slot, and on fast one that answers no question goes before another answer", () => {
  const hits = ["leader", "note", "news", "licence", "export"].map((id, index) =>
    ({ chunk_id: id, entry_id: id, version_id: `${id}-v`, title: "", text: id, score: 0.9 - index / 10, tier: "knowledge" }) as ChunkHit)
  const answeredBy = (...ids: string[]) => ({ query: "", hits: hits.filter((hit) => ids.includes(hit.chunk_id)) })
  const kept = (answersLast: boolean) => reserveNeedEvidence(hits, [answeredBy("note", "licence"), answeredBy("export")], 4, new Set(), answersLast).map((hit) => hit.chunk_id)
  expect(kept(false)).toEqual(["leader", "note", "news", "export"])
  expect(kept(true)).toEqual(["leader", "note", "licence", "export"])
  // The leader stays, even if there is nothing else to give up.
  const three = hits.slice(0, 3)
  expect(reserveNeedEvidence(three, [answeredBy("note"), answeredBy("news")], 2, new Set(), true)).toEqual(three)
})
