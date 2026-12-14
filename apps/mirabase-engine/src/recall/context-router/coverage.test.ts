import { expect, test } from "vitest"

import { needTerms, uncoveredNeeds } from "./coverage.js"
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
