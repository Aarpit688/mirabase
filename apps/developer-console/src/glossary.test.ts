// One word per concept: the console's glossary, pinned on the message
// tables. A term in "never use" fails here wherever it appears; the few places where the word means something else
// are listed with the reason.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import { MESSAGES, translator, type MessageKey } from "./i18n.ts"
import { LAYER_STRINGS } from "./layers/strings.ts"
import { OBSERVE_STRINGS } from "./observe/strings.ts"
import { FILE_STATE_LABEL, FILE_STATES } from "./processing.ts"

const source = readFileSync(new URL("./i18n.ts", import.meta.url), "utf8")
const entry = /^ {2}"([^"]+)": "((?:[^"\\]|\\.)*)",?$/gmu
function table(start: string, end: string): ReadonlyMap<string, string> {
  const from = source.indexOf(start)
  const block = source.slice(from, source.indexOf(end, from))
  return new Map([...block.matchAll(entry)].map((match) => [match[1] ?? "", match[2] ?? ""]))
}
const en = table("const en = {", "} as const")
// Chinese is `locales/zh.json` (`locales/README.md`).
const zh: ReadonlyMap<string, string> = new Map(Object.entries(MESSAGES.zh))
const t = { en: translator("en"), zh: translator("zh") }

/** Keys whose value may contain a "never use" term because there it means something else. */
const NEVER: readonly { readonly lang: "en" | "zh"; readonly term: RegExp; readonly allow?: readonly string[]; readonly why: string }[] = [
  { lang: "zh", term: /Spaces/u, why: "Space has no plural in Chinese" },
  { lang: "zh", term: /密钥/u, allow: ["billing.webhook.help", "billing.webhook.secret", "billing.webhook.secretTitle", "billing.webhook.secretLabel", "billing.webhook.error.secret_unreadable"], why: "密钥 is the webhook signing secret only; an API key is API Key" },
  { lang: "zh", term: /已撤销|撤销访问|已断开|断开连接/u, why: "revoke is 吊销; 撤销 means undo" },
  { lang: "zh", term: /审阅/u, why: "reviewing proposals is 审核; reading memories is 查看" },
  { lang: "zh", term: /[「」]/u, why: "names are quoted with “”" },
  { lang: "zh", term: /把 ?API Key|成员资格/u, why: "API Keys are counted with 个; a Space membership is 成员身份" },
  { lang: "zh", term: /忘掉|拿到|用到那天|付上之前/u, why: "standard written Chinese, not colloquial" },
  { lang: "en", term: /\bdossier\b/iu, why: "the source drawer is Source details" },
  { lang: "zh", term: /排队或提取中|已索引/u, why: "processing states are 排队中, 解析中, 可搜索, 已就绪, 失败" },
  { lang: "en", term: /\bDisconnect/u, why: "an agent's access is revoked: Revoke access" },
  { lang: "en", term: /\bquick start\b|\bQuick start\b/u, why: "the page is Quickstart" },
  { lang: "en", term: /\bWrite with review\b|\bPropose changes\b/u, why: "file write modes are Writes need review and Writes apply directly" },
  { lang: "en", term: /\bpropose changes\b/iu, why: "the write mode is Writes need review" },
  { lang: "zh", term: /提议更改/u, why: "the write mode is 写入需审核" },
  { lang: "en", term: /\bRead only\b/u, why: "Read-only, hyphenated" },
  { lang: "en", term: /\b\d+(?:\.\d+)? ?(?:KB|MB|GB|TB)\b/u, why: "storage is binary: KiB, MiB, GiB, TiB" },
]

test("the tables are read whole: every key in both languages", () => {
  assert.ok(en.size > 1000)
  assert.equal(en.size, zh.size)
})

for (const rule of NEVER) {
  test(`${rule.lang}: never ${String(rule.term)} (${rule.why})`, () => {
    const values = rule.lang === "en" ? en : zh
    const hits = [...values].filter(([key, value]) => rule.term.test(value) && !(rule.allow ?? []).includes(key)).map(([key]) => key)
    assert.deepEqual(hits, [])
  })
}

test("one name per processing state, in every place that names one", () => {
  const names = { en: ["Queued", "Parsing", "Searchable", "Ready", "Failed"], zh: ["排队中", "解析中", "可搜索", "已就绪", "失败"] }
  for (const language of ["en", "zh"] as const) {
    assert.deepEqual(FILE_STATES.map((state) => t[language](FILE_STATE_LABEL[state])), names[language])
    const [, parsing, searchable, ready, failed] = names[language]
    const same: readonly (readonly [string, readonly MessageKey[]])[] = [
      [parsing ?? "", ["state.readable", "proc.parsing"]],
      [searchable ?? "", ["state.searchable", "proc.searchable", "stat.searchable", "kn.stat.searchable", "kn.state.searchable", "processing.col.searchable"]],
      [ready ?? "", ["state.indexed", "proc.ready", "kn.state.indexed", "processing.col.ready", "stat.indexed"]],
      [failed ?? "", ["state.failed", "proc.failed"]],
    ]
    for (const [name, keys] of same) {
      for (const key of keys) assert.equal(t[language](key), name, `${language} ${key}`)
    }
  }
  assert.equal(t.en("proc.sub.memories"), "Searchable · extracting memories")
  assert.equal(t.zh("proc.sub.memories"), "可搜索 · 正在提炼记忆")
})

test("access, keys and agents: one word each", () => {
  for (const key of ["keys.access", "connections.access", "module.access.title", "local.agent.access"] as const) assert.equal(t.zh(key), "访问范围", key)
  assert.equal(t.en("access.writeMode.proposal"), "Writes need review")
  assert.equal(t.zh("access.writeMode.proposal"), "写入需审核")
  assert.equal(t.en("access.writeMode.direct"), "Writes apply directly")
  assert.equal(t.zh("access.writeMode.direct"), "写入直接生效")
  assert.equal(t.zh("connections.revoked"), "已吊销")
  assert.equal(t.zh("connections.revokedAt"), "吊销时间")
  assert.equal(t.zh("connections.permissions"), t.zh("keys.capabilities"))
  assert.equal(t.zh("nav.spaces"), "Space")
  assert.equal(t.zh("nav.reviews"), "审核")
  assert.equal(t.en("agentKeys.disconnect"), "Revoke access")
  assert.equal(t.zh("agentKeys.disconnect"), "吊销访问权限")
})

test("one English word for 已被取代, and Agent 画像 for the agent profile", () => {
  const replaced = [...zh].filter(([, value]) => value === "已被取代").map(([key]) => key)
  assert.ok(replaced.length >= 3)
  for (const key of replaced) assert.equal(en.get(key), "Replaced", key)
  assert.equal(t.en("kn.d.replacedFacts"), "Replaced facts")
  assert.equal(t.zh("kn.by.agent_profile"), "Agent 画像")
  assert.deepEqual([...zh].filter(([, value]) => /档案/u.test(value)).map(([key]) => key), [])
})

test("the setup page is Quickstart, and the four layers keep their names", () => {
  assert.equal(t.en("nav.quickstart"), "Quickstart")
  assert.equal(t.en("kn.empty.quickstart"), "Open Quickstart")
  assert.deepEqual(["layer.files", "layer.knowledge", "layer.memory", "layer.context"].map((key) => t.en(key as MessageKey)), ["Files", "Knowledge", "Memory", "Context"])
  assert.deepEqual(["layer.files", "layer.knowledge", "layer.memory", "layer.context"].map((key) => t.zh(key as MessageKey)), ["文件", "知识", "记忆", "上下文"])
})

test("zh: the stylesheet keeps the glossary casing: no uppercasing of Key, Agent, Space or token", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8")
  assert.match(css, /:lang\(zh\) \*[^{]*\{\s*text-transform:\s*none !important;\s*\}/u)
})

test("purpose lines say how to use each page, one short line each", () => {
  const purposes = {
    "page.overview.purpose": ["View the current Space from files to context; select a layer to open its page.", "查看当前 Space 从文件到上下文的状态，选择某一层可打开对应页面。"],
    "page.files.purpose": ["Browse the files in this Space and their processing state; select a file for its details.", "浏览此 Space 中的文件及其处理状态，选择文件可查看详情。"],
    "page.knowledge.purpose": ["Browse the facts, tables and topics extracted from files; select a topic to filter its facts.", "浏览从文件中提取的事实、表格和主题，选择主题可筛选其事实。"],
    "page.memory.purpose": ["Review the memories extracted from files and conversations; select one to see its sources.", "查看从文件和对话中提炼的记忆，选择一条可查看其来源。"],
    "page.context.purpose": ["Enter a question to preview the context an agent receives, or test API requests.", "输入问题，预览 Agent 收到的上下文，或测试 API 请求。"],
    "page.logs.purpose": ["Inspect recent API requests and select one for its details; bodies are not stored.", "查看最近的 API 请求，选择一条可查看详情；不保存请求和响应内容。"],
  } as const
  for (const [key, [english, chinese]] of Object.entries(purposes) as [MessageKey, readonly [string, string]][]) {
    assert.equal(t.en(key), english, key)
    assert.equal(t.zh(key), chinese, key)
    assert.ok(english.length <= 95, key)
  }
})

test("agents are never apps, capabilities are never raw codes, and the two languages agree", () => {
  assert.equal(t.en("connections.notMirabase"), "Name mentions Mirabase; not an official Mirabase agent")
  assert.equal(t.zh("connections.unverifiedHint"), "未验证：名称由 Agent 自行提供，Mirabase 无法确认发布方。")
  assert.equal(t.zh("page.connections.purpose"), "查看可访问本账号的 Agent 及各自可修改的内容。")
  assert.doesNotMatch(t.en("route.limited.keyBody"), /knowledge:manage/u)
  assert.match(t.zh("route.limited.keyBody"), /“管理 Space”能力/u)
  assert.equal(t.en("agentKeys.keyScoped", { tags: "a" }), "Metadata scope: a")
  assert.equal(t.zh("agentKeys.keyScoped", { tags: "a" }), "元数据范围：a")
  assert.doesNotMatch(t.zh("quickstart.step1.body") + t.zh("detail.olderServed"), /检索|权限/u)
  assert.equal(t.en("tasks.empty.setup"), "Install the Claude Code plugin")
  assert.equal(t.en("billing.plan.confirm"), "Confirm plan change")
  assert.deepEqual(["billing.plan.state.on_hold", "billing.plan.state.expired", "billing.plan.state.failed"].map((key) => t.en(key as MessageKey)), ["Payment failed", "Expired", "Activation failed"])
  assert.deepEqual(["billing.plan.state.on_hold", "billing.plan.state.expired", "billing.plan.state.failed"].map((key) => t.zh(key as MessageKey)), ["扣款失败", "已过期", "开通失败"])
  assert.match(t.en("billing.plan.validity", { grantDays: 30, days: 120 }), /before Dec 15, 2026/u)
  assert.match(t.zh("billing.plan.validity", { grantDays: 30, days: 120 }), /2026年12月15日前/u)
  assert.equal(t.zh("consent.title", { name: "Claude" }), "将 Claude 连接到 Mirabase")
  assert.equal(t.zh("kn.dossier.title"), "来源详情")
  assert.equal(t.en("activity.memory.candidate"), "Candidate")
  assert.equal(t.en("kn.skip.other"), "reason not recorded")
  // Team roles are Owner, Admin and Member; "the owner" of a Space or key stays lower case elsewhere.
  for (const key of ["usage.totalsHidden", "billing.denied", "team.stepDown", "team.managedByOwner", "team.removeConsequence", "team.removed"] as const) {
    assert.doesNotMatch(t.en(key, { name: "a", keys: 1, spaces: 1 }), /\b(?:owners?|admins?|member)\b/u, key)
  }
  assert.equal(t.zh("kn.skip.other"), "原因未记录")
})

test("wording in the layer and request-log tables", () => {
  const layer = LAYER_STRINGS
  const observe = OBSERVE_STRINGS
  assert.equal(layer.en["ml.forgotten.restricted"], "Forgotten memories are visible to team Owners.")
  assert.equal(layer.en["ml.proposals.docs"], "Read about memory proposals")
  assert.equal(layer.zh["cx.src.agent_profile"], "Agent 画像")
  assert.equal(layer.zh["cx.val.coding"], "编程")
  assert.equal(observe.zh["pg.purpose.coding"], "编程")
  for (const key of ["ml.ended.replaced", "ml.ended.superseded", "ml.ended.rejected", "ml.ended.forgotten"] as const) assert.match(layer.zh[key], /^\{date\} \S/u, key)
  assert.deepEqual([observe.en["pg.run.search"], observe.en["pg.run.context"], observe.en["pg.run.answer"]], ["Run search", "Retrieve context", "Generate answer"])
  assert.deepEqual([observe.zh["pg.run.search"], observe.zh["pg.run.context"], observe.zh["pg.run.answer"]], ["执行搜索", "检索上下文", "生成回答"])
  assert.equal(observe.en["logs.source.token"], "MCP connections")
  assert.equal(observe.zh["logs.source.token"], "MCP 连接")
  // The Credential cell and the request detail name MCP requests the way the filter does.
  assert.equal(observe.en["logs.auth.token"], "MCP connection")
  assert.equal(observe.zh["logs.auth.token"], "MCP 连接")
})

test("context retrievals are never called context requests; the local limited note names the capability in one line", () => {
  assert.deepEqual([...en].filter(([, value]) => /\bcontext requests?\b/iu.test(value)).map(([key]) => key), [])
  assert.deepEqual([...zh].filter(([, value]) => /上下文请求/u.test(value)).map(([key]) => key), [])
  assert.equal(t.en("onboard.context.wait"), "Waiting for the first context retrieval")
  assert.equal(t.zh("onboard.context.wait"), "等待第一次上下文检索")
  for (const language of ["en", "zh"] as const) {
    const note = t[language]("local.limited.body")
    assert.doesNotMatch(note, /knowledge:manage|`/u)
    assert.ok(note.split(/[.。]\s*/u).filter((part) => part !== "").length <= 2, `${language}: ${note}`)
  }
  assert.match(t.en("local.limited.body"), /Manage Spaces/u)
  assert.match(t.zh("local.limited.body"), /“管理 Space”/u)
  // The local API keys note names the capability, not its code.
  for (const language of ["en", "zh"] as const) assert.doesNotMatch(t[language]("keys.adminOnly.local"), /knowledge:manage/u)
  assert.match(t.en("keys.adminOnly.local"), /the Manage Spaces capability/u)
  assert.match(t.zh("keys.adminOnly.local"), /“管理 Space”能力/u)
})
