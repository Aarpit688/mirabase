import assert from "node:assert/strict"
import { test } from "node:test"

import {
  DEFAULT_MCP_TOOL_CHOICE, MCP_TOOL_CHOICES, MCP_TOOL_TOKENS_K, mcpPath, mcpToolChoiceKey, mcpToolChoices, mcpUrl,
  readMcpToolChoice, rememberMcpToolChoice,
} from "./mcp-toolsets.ts"
import { firstRunSnippets } from "./snippets.ts"

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> & { readonly items: Map<string, string> } {
  const items = new Map<string, string>()
  return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value) } }
}

test("工具选项：从小到大；知识读取只在部署有 knowledge_map 时给，功能表没读到时也不给", () => {
  assert.deepEqual(MCP_TOOL_CHOICES, ["minimal", "recommended", "knowledge", "full"])
  assert.equal(DEFAULT_MCP_TOOL_CHOICE, "recommended")
  assert.deepEqual(mcpToolChoices(new Set(["knowledge_map", "memory_profile"])), ["minimal", "recommended", "knowledge", "full"])
  assert.deepEqual(mcpToolChoices(new Set(["knowledge_topics"])), ["minimal", "recommended", "full"])
  assert.deepEqual(mcpToolChoices(new Set()), ["minimal", "recommended", "full"])
  assert.deepEqual(mcpToolChoices(undefined), ["minimal", "recommended", "full"])
  // 约数从小到大，和次序一致。
  const sizes = MCP_TOOL_CHOICES.map((choice) => MCP_TOOL_TOKENS_K[choice])
  assert.deepEqual(sizes, [...sizes].sort((a, b) => a - b))
})

test("工具选项：地址。全部工具就是 /mcp 本身（服务端缺省），精简是 /mcp/lean，逗号不转义", () => {
  assert.equal(mcpPath("full"), "/mcp")
  assert.equal(mcpPath("recommended"), "/mcp?toolsets=core,memory")
  assert.equal(mcpPath("knowledge"), "/mcp?toolsets=core,memory,knowledge")
  assert.equal(mcpPath("minimal"), "/mcp/lean")
  assert.equal(mcpUrl("https://api.mirabase.io", "recommended"), "https://api.mirabase.io/mcp?toolsets=core,memory")
  assert.equal(new URL(mcpUrl("https://api.test", "knowledge")).searchParams.get("toolsets"), "core,memory,knowledge")
})

test("工具选项：按人记在本机；没记过、记的值不认识、或这个部署给不了时回到推荐的那个", () => {
  const storage = memoryStorage()
  const all = mcpToolChoices(new Set(["knowledge_map"]))
  const withoutKnowledge = mcpToolChoices(new Set())
  assert.equal(readMcpToolChoice(storage, "prn_a", all), "recommended")
  rememberMcpToolChoice(storage, "prn_a", "knowledge")
  assert.equal(storage.items.get(mcpToolChoiceKey("prn_a")), "knowledge")
  assert.equal(readMcpToolChoice(storage, "prn_a", all), "knowledge")
  // 功能关着（或还没读到）时不给知识读取，但记下的值留着，功能打开后回来。
  assert.equal(readMcpToolChoice(storage, "prn_a", withoutKnowledge), "recommended")
  assert.equal(storage.items.get(mcpToolChoiceKey("prn_a")), "knowledge")
  // 另一个人不受影响。
  assert.equal(readMcpToolChoice(storage, "prn_b", all), "recommended")
  storage.setItem(mcpToolChoiceKey("prn_b"), "everything")
  assert.equal(readMcpToolChoice(storage, "prn_b", all), "recommended")
})

test("工具选项：本机存储读写抛错或没有时，照样给推荐的那个，不抛", () => {
  const broken = {
    getItem: (): string | null => { throw new Error("blocked") },
    setItem: (): void => { throw new Error("blocked") },
  }
  assert.equal(readMcpToolChoice(broken, "prn_a", MCP_TOOL_CHOICES), "recommended")
  assert.doesNotThrow(() => { rememberMcpToolChoice(broken, "prn_a", "full") })
  assert.equal(readMcpToolChoice(undefined, "prn_a", MCP_TOOL_CHOICES), "recommended")
})

test("命令：四种客户端都用选中的地址；带问号的地址在 shell 里加单引号，JSON 里原样", () => {
  const recommended = firstRunSnippets({ apiUrl: "https://api.test", spaceId: "col_1", tools: "recommended" })
  assert.match(recommended.agent.claude, /claude mcp add --transport http --scope user mirabase 'https:\/\/api\.test\/mcp\?toolsets=core,memory' \\/u)
  assert.match(recommended.agent.codex, /codex mcp add mirabase --url 'https:\/\/api\.test\/mcp\?toolsets=core,memory' \\/u)
  const cursor = JSON.parse(recommended.agent.cursor) as { mcpServers: { mirabase: { url: string } } }
  assert.equal(cursor.mcpServers.mirabase.url, "https://api.test/mcp?toolsets=core,memory")
  const generic = JSON.parse(recommended.agent.generic) as { mcpServers: { mirabase: { url: string } } }
  assert.equal(generic.mcpServers.mirabase.url, "https://api.test/mcp?toolsets=core,memory")

  const minimal = firstRunSnippets({ apiUrl: "https://api.test", spaceId: "col_1", tools: "minimal" })
  assert.match(minimal.agent.claude, /--scope user mirabase https:\/\/api\.test\/mcp\/lean \\/u)
  assert.match(minimal.agent.codex, /--url https:\/\/api\.test\/mcp\/lean \\/u)

  const knowledge = firstRunSnippets({ apiUrl: "https://api.test", spaceId: "col_1", tools: "knowledge" })
  assert.match(knowledge.agent.claude, /'https:\/\/api\.test\/mcp\?toolsets=core,memory,knowledge'/u)

  // 不选时是 /mcp 本身，和原来一样。
  const plain = firstRunSnippets({ apiUrl: "https://api.test", spaceId: "col_1" })
  assert.match(plain.agent.claude, /--scope user mirabase https:\/\/api\.test\/mcp \\/u)
  assert.equal((JSON.parse(plain.agent.cursor) as { mcpServers: { mirabase: { url: string } } }).mcpServers.mirabase.url, "https://api.test/mcp")
})
