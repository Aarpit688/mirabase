// One word per concept: the console's glossary, pinned on the message
// tables. A term in "never use" fails here wherever it appears; the few places where the word means something else
// are listed with the reason.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import { MESSAGES, translator, type MessageKey } from "./i18n.ts"
import { LAYER_STRINGS } from "./layers/strings.ts"
import { OBSERVE_STRINGS } from "./observe/strings.ts"
import { GRAPH_STRINGS } from "./graph-strings.ts"
import { ACTIVITY_STRINGS } from "./pages/activity/strings.ts"
import { CONNECT_STRINGS } from "./pages/agents/connect.strings.ts"
import { AGENTS_STRINGS } from "./pages/agents/strings.ts"
import { CONTEXT_STRINGS } from "./pages/context/strings.ts"
import { FILES_STRINGS } from "./pages/files/strings.ts"
import { HOME_STRINGS } from "./pages/home/strings.ts"
import { KNOWLEDGE_STRINGS } from "./pages/knowledge/strings.ts"
import { MEMORY_STRINGS } from "./pages/memory/strings.ts"
import { PALETTE_STRINGS } from "./shell/palette.strings.ts"
import { FRAME_STRINGS } from "./shell/strings.ts"
import { stringsProblems } from "./x/strings-check.ts"
import { X_STRINGS } from "./x/strings.ts"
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
  { lang: "en", term: /\bquick start\b|\bQuick start\b/u, why: "one word, in the docs and in the console" },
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
  // What an agent or a key may do is one word in the filter and in the column.
  assert.equal(AGENTS_STRINGS.zh["filter.access"], AGENTS_STRINGS.zh["col.access"])
  assert.equal(AGENTS_STRINGS.zh["col.access"], "权限")
  assert.equal(t.en("access.writeMode.proposal"), "Writes need review")
  assert.equal(t.zh("access.writeMode.proposal"), "写入需审核")
  assert.equal(t.en("access.writeMode.direct"), "Writes apply directly")
  assert.equal(t.zh("access.writeMode.direct"), "写入直接生效")
  assert.equal(AGENTS_STRINGS.zh["status.revoked"], "已吊销")
  assert.equal(AGENTS_STRINGS.en["status.revoked"], "Revoked")
  assert.equal(t.zh("nav.spaces"), "Space")
  assert.equal(t.zh("nav.reviews"), "审核")
  assert.equal(t.en("verb.revokeAccess"), "Revoke access")
  assert.equal(t.zh("verb.revokeAccess"), "吊销访问权限")
})

test("one English word for 已被取代, and Agent 画像 for the agent profile", () => {
  // In the big table and in the tables of the pages.
  const all: Readonly<Record<string, Pick<Tables, "en" | "zh">>> = { ...PAGE_TABLES, main: { en: MESSAGES.en, zh: MESSAGES.zh } }
  const replaced = Object.entries(all).flatMap(([name, table]) => Object.entries(table.zh).filter(([, value]) => value === "已被取代").map(([key]) => [`${name}.${key}`, table.en[key]] as const))
  assert.ok(replaced.length >= 4)
  for (const [key, english] of replaced) assert.equal(english, "Replaced", key)
  assert.equal(t.en("kn.d.replacedFacts"), "Replaced facts")
  assert.equal(t.zh("kn.by.agent_profile"), "Agent 画像")
  assert.deepEqual([...zh].filter(([, value]) => /档案/u.test(value)).map(([key]) => key), [])
})

test("the pages of the account and the four layers keep their names", () => {
  assert.deepEqual([t.en("nav.agents"), t.en("nav.activity")], ["Agents", "Activity"])
  assert.deepEqual([t.zh("nav.agents"), t.zh("nav.activity")], ["Agent", "活动"])
  assert.equal(t.en("kn.empty.connect"), "Connect agent")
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
    "page.agents.purpose": ["Review the agents and API keys that can use this account, and connect another agent.", "查看可使用本账号的 Agent 和 API Key，并连接新的 Agent。"],
    "page.activity.purpose": ["Inspect recent API requests and changes to the account; bodies are not stored.", "查看最近的 API 请求和账号中的变更；不保存请求和响应内容。"],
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
  assert.doesNotMatch(t.en("route.limited.keyBody"), /knowledge:manage/u)
  assert.match(t.zh("route.limited.keyBody"), /“管理 Space”能力/u)
  assert.equal(t.en("agentKeys.keyScoped", { tags: "a" }), "Metadata scope: a")
  assert.equal(t.zh("agentKeys.keyScoped", { tags: "a" }), "元数据范围：a")
  assert.equal(t.zh("consent.title", { name: "Claude" }), "将 Claude 连接到 Mirabase")
  assert.equal(t.zh("kn.dossier.title"), "来源详情")
  assert.equal(t.en("kn.skip.other"), "reason not recorded")
  // Team roles are Owner, Admin and Member; "the owner" of a Space or key stays lower case elsewhere.
  for (const key of ["usage.totalsHidden", "billing.denied", "team.stepDown", "team.managedByOwner", "team.removeConsequence", "team.removed"] as const) {
    assert.doesNotMatch(t.en(key, { name: "a", keys: 1, spaces: 1 }), /\b(?:owners?|admins?|member)\b/u, key)
  }
  assert.equal(t.zh("kn.skip.other"), "原因未记录")
})

test("wording in the tables of the layers, of Context and of Activity", () => {
  const layer = LAYER_STRINGS
  assert.equal(layer.en["ml.proposals.docs"], "Read about memory proposals")
  assert.equal(layer.zh["cx.src.agent_profile"], "Agent 画像")
  assert.equal(layer.zh["cx.val.coding"], "编程")
  for (const key of ["ml.ended.replaced", "ml.ended.superseded", "ml.ended.rejected", "ml.ended.forgotten"] as const) assert.match(layer.zh[key], /^\{date\} \S/u, key)
  assert.deepEqual([CONTEXT_STRINGS.en["mode.context"], CONTEXT_STRINGS.en["mode.search"]], ["Context", "Search"])
  assert.deepEqual([CONTEXT_STRINGS.zh["mode.context"], CONTEXT_STRINGS.zh["mode.search"]], ["上下文", "搜索"])
  // The sentence of a request names its sign-in the way the filter does.
  assert.equal(ACTIVITY_STRINGS.en["source.token"], "Agent sign-ins")
  assert.equal(ACTIVITY_STRINGS.en["r.signIn.token"], "agent sign-in")
  assert.equal(ACTIVITY_STRINGS.zh["source.token"], ACTIVITY_STRINGS.zh["r.signIn.token"])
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
  // The page that needs an administrator's key names the capability, not its code.
  for (const language of ["en", "zh"] as const) assert.doesNotMatch(t[language]("route.limited.keyBody"), /knowledge:manage/u)
  assert.match(t.en("route.limited.keyBody"), /the Manage Spaces capability/u)
  assert.match(t.zh("route.limited.keyBody"), /“管理 Space”能力/u)
})

// ---- The tables of the pages, the frame and the shared parts ----

type Tables = Readonly<Record<"en" | "zh" | "es", Readonly<Record<string, string>>>>
const PAGE_TABLES: Readonly<Record<string, Tables>> = {
  activity: ACTIVITY_STRINGS, agents: AGENTS_STRINGS, connect: CONNECT_STRINGS, context: CONTEXT_STRINGS,
  files: FILES_STRINGS, frame: FRAME_STRINGS, graph: GRAPH_STRINGS, home: HOME_STRINGS, knowledge: KNOWLEDGE_STRINGS,
  memory: MEMORY_STRINGS, palette: PALETTE_STRINGS, shared: X_STRINGS, layers: LAYER_STRINGS, observe: OBSERVE_STRINGS,
}

/** 已撤销 is what an undo says here; no access is revoked in these texts. */
const UNDONE: readonly string[] = ["frame.held.undone", "layers.ml.down.runUndone", "layers.ml.down.undone", "memory.fg.undone"]

/** Memories are 提炼 (记忆提炼); facts and what a file holds are 提取. These texts of the big table are about memories. */
const DISTILLED: readonly string[] = [
  "page.memory.purpose", "billing.op.memory_extraction", "usage.operation.distill", "status.candidate.hint", "proc.sub.memories",
  "process.enriching", "progress.enriching", "progress.memoryEta", "progress.memoryEtaSoon", "progress.help.searchable",
].map((key) => `main.${key}`)

/** One word where there were two. These hold in the big table and in the steps that connect a client as well. */
const PAIRS: readonly { readonly lang: "zh" | "es"; readonly term: RegExp; readonly allow?: readonly string[]; readonly why: string }[] = [
  { lang: "zh", term: /种类/u, why: "a kind is 类型" },
  { lang: "zh", term: /更改时间/u, why: "修改时间" },
  { lang: "zh", term: /移入废纸篓/u, why: "移到废纸篓" },
  { lang: "zh", term: /[的份个条]提议/u, why: "a proposal is 提案; 提议 is the verb" },
  { lang: "zh", term: /退役/u, why: "a memory is 取代, 否决 or 遗忘" },
  { lang: "zh", term: /提炼/u, allow: DISTILLED, why: "what comes from a file is 提取" },
  { lang: "zh", term: /(?<!已)就绪(?!后)/u, why: "the state is 已就绪" },
  { lang: "zh", term: /取代为/u, why: "取代它的记忆, 取代它的文件" },
  { lang: "zh", term: /佐证/u, why: "支持" },
  { lang: "zh", term: /确认或拒绝/u, why: "a memory is 确认 or 否决" },
  { lang: "es", term: /API keys?\b/u, why: "clave de API" },
  { lang: "es", term: /aprendizaje/iu, why: "nothing extracted is Sin extraer" },
  { lang: "es", term: /definitiv/iu, why: "de forma permanente" },
  { lang: "es", term: /persona propietaria/iu, why: "propietario" },
  { lang: "es", term: /(?<!(?:que|te|los|lo) )\b(?:Defina|Elija|Ejecute|Permita|Seleccione|Introduzca|Pulse|Haga|usted)\b/iu, why: "the console says tú" },
  { lang: "es", term: /Procedencia|Procede de/u, why: "a source is Origen" },
  { lang: "es", term: /Volver a procesar/u, why: "Reprocesar" },
  { lang: "es", term: /\b(?:Archivo|Space) nuevo\b/u, why: "Nuevo archivo, Nuevo Space" },
]

test("every table of the pages holds the same keys and variables in the three languages", () => {
  for (const [name, tables] of Object.entries(PAGE_TABLES)) assert.deepEqual(stringsProblems(tables), [], name)
})

test("the rules of the big table hold in the tables of the pages", () => {
  const hits = Object.entries(PAGE_TABLES).flatMap(([name, tables]) => NEVER.flatMap((rule) => (
    Object.entries(tables[rule.lang]).filter(([key, value]) => rule.term.test(value) && !UNDONE.includes(`${name}.${key}`)).map(([key, value]) => `${name}.${key} ${rule.lang}: ${value} (${rule.why})`)
  )))
  assert.deepEqual(hits, [])
})

test("one word for one thing, in Chinese and Spanish", () => {
  // The steps of the clients are data, not a table: their texts are read off the source, by line.
  const steps = readFileSync(new URL("./connect-clients.ts", import.meta.url), "utf8")
  const stepsIn = (lang: "zh" | "es") => Object.fromEntries([...steps.matchAll(new RegExp(`\\b${lang}: ("(?:[^"\\\\]|\\\\.)*"|\`[^\`]*\`)`, "gu"))].map((match) => [`at ${String(match.index)}`, match[1] ?? ""]))
  assert.ok(Object.keys(stepsIn("es")).length > 20)
  const tables: Readonly<Record<string, Pick<Tables, "zh" | "es">>> = { ...PAGE_TABLES, main: { zh: MESSAGES.zh, es: MESSAGES.es }, clients: { zh: stepsIn("zh"), es: stepsIn("es") } }
  const hits = Object.entries(tables).flatMap(([name, table]) => PAIRS.flatMap((rule) => (
    Object.entries(table[rule.lang]).filter(([key, value]) => rule.term.test(value) && rule.allow?.includes(`${name}.${key}`) !== true).map(([key, value]) => `${name}.${key} ${rule.lang}: ${value} (${rule.why})`)
  )))
  assert.deepEqual(hits, [])
})
