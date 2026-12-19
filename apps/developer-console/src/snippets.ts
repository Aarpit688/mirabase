import { mcpUrl, type McpToolChoice } from "./mcp-toolsets.ts"
import { formatDecimal, localeOf, type Language as UiLanguage } from "./i18n.ts"

export type QuickstartInput = {
  readonly apiUrl: string
  readonly spaceId: string
  /** 缺席时命令里留变量，用户自己填：明文只显示一次。 */
  readonly token?: string
}

export type FirstRunInput = QuickstartInput & {
  /** Agent 拿到哪些工具（`mcp-toolsets.ts`）。缺席时是 `/mcp` 本身，即全部工具。 */
  readonly tools?: McpToolChoice
  /**
   * How the agent snippets authenticate. `key` (the default): an `Authorization` header with the key. `oauth`: the
   * address alone, no header and no key; the client signs in (Mirabase Cloud only).
   */
  readonly auth?: "key" | "oauth"
}

export type QuickstartSteps = {
  readonly setup: string
  readonly write: string
  readonly read: string
  readonly search: string
  /** Step 03, "Retrieve context": the context call itself, not a search. */
  readonly context: string
}

const AUTH = `-H "Authorization: Bearer $MIRABASE_API_KEY"`

/**
 * The first note every first-run snippet writes: a few facts a question can be asked about (when a release ships, who
 * owns the checklist), so extracting memories and answering have something to show. The same note as the starter demo's.
 */
export const LAUNCH_NOTE_PATH = "/notes/launch.md"
const LAUNCH_NOTE = "# Launch plan\n\nWe ship the Quokka release on Friday.\nTina owns the launch checklist.\n"
const LAUNCH_QUESTION = "When do we ship the Quokka release?"
const LAUNCH_SEARCH = "Quokka release"

/** 单引号里只有一种字符要转义。Space id 和地址来自服务端，也不假设它们干净。 */
function quoted(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

/** 命令行里的一个词：只有安全字符时原样写，否则加单引号（`?toolsets=` 的问号在 zsh 里是通配符）。 */
function shellWord(value: string): string {
  return /^[\w./:@%+=,-]+$/u.test(value) ? value : quoted(value)
}

export function quickstartSteps({ apiUrl, spaceId, token }: QuickstartInput): QuickstartSteps {
  const file = `${apiUrl}/v2/spaces/${encodeURIComponent(spaceId)}/files?path=${encodeURIComponent(LAUNCH_NOTE_PATH)}`
  const search = JSON.stringify({ query: LAUNCH_SEARCH, space_ids: [spaceId] })
  return {
    setup: `export MIRABASE_API_KEY=${token === undefined ? "<your API key>" : quoted(token)}`,
    write: `curl -X PUT ${quoted(file)} \\\n  ${AUTH} \\\n  -H 'Content-Type: text/markdown' \\\n  --data-binary ${quoted(LAUNCH_NOTE)}`,
    read: `curl ${quoted(file)} \\\n  ${AUTH}`,
    search: `curl -X POST ${quoted(`${apiUrl}/v2/retrieval/search`)} \\\n  ${AUTH} \\\n  -H 'Content-Type: application/json' \\\n  -d ${quoted(search)}`,
    context: `curl -X POST ${quoted(`${apiUrl}/v2/retrieval/context`)} \\\n  ${AUTH} \\\n  -H 'Content-Type: application/json' \\\n  -d ${quoted(contextBody(spaceId))}`,
  }
}

/** The body of the context call that step 03 makes, in Quickstart and in the setup dialog alike. */
function contextBody(spaceId: string): string {
  return JSON.stringify({ task: LAUNCH_QUESTION, space_ids: [spaceId] })
}

/** `1023 B`, `1.5 KiB`, `12 MiB`: the decimal mark is the interface language's (`1,5 KiB` in Spanish). */
export function formatBytes(bytes: number, language: UiLanguage): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ["KiB", "MiB", "GiB", "TiB"]
  let value = bytes
  let unit = -1
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${formatDecimal(value, value >= 10 ? 0 : 1, language)} ${units[unit] ?? "TiB"}`
}

export function formatFigure(metric: string, value: number, language: UiLanguage): string {
  return metric.endsWith("bytes") ? formatBytes(value, language) : value.toLocaleString(localeOf(language))
}

export const DEFAULT_API_URL = "https://api.mirabase.io"

export type Language = "curl" | "typescript" | "python"
export const LANGUAGES: readonly Language[] = ["curl", "typescript", "python"]

export type AgentClient = "claude" | "cursor" | "codex" | "generic"
export const AGENT_CLIENTS: readonly AgentClient[] = ["claude", "cursor", "codex", "generic"]

/** 清单里每一步的命令：前四步三种写法，最后一步是四种 MCP 客户端的配置。 */
export type FirstRunSnippets = {
  readonly call: Readonly<Record<Language, string>>
  readonly write: Readonly<Record<Language, string>>
  readonly answer: Readonly<Record<Language, string>>
  readonly search: Readonly<Record<Language, string>>
  /** Step 3, "Retrieve context": the context an agent receives for a question about the file. */
  readonly context: Readonly<Record<Language, string>>
  readonly agent: Readonly<Record<AgentClient, string>>
}

/**
 * TypeScript 和 Python 里的字符串字面量。JSON 的双引号字符串在两种语言里都合法（这里只有 ASCII 和常见转义）。
 */
function literal(value: string): string {
  return JSON.stringify(value)
}

/** 建客户端的那一行：有明文就写进去，没有就读环境变量；地址是默认值时不写；要写入或提问的步骤钉住这个 Space。 */
function tsClient(apiUrl: string, token: string | undefined, spaceId?: string): string {
  const options = [
    ...(token === undefined ? [] : [`apiKey: ${literal(token)}`]),
    ...(apiUrl === DEFAULT_API_URL ? [] : [`baseUrl: ${literal(apiUrl)}`]),
    ...(spaceId === undefined ? [] : [`space: ${literal(spaceId)}`]),
  ]
  const comment = token === undefined ? " // reads MIRABASE_API_KEY" : ""
  return `import { Mirabase } from "@mirabase/sdk/developer"\n\nconst mb = new Mirabase(${options.length === 0 ? "" : `{ ${options.join(", ")} }`})${comment}`
}

function pyClient(apiUrl: string, token: string | undefined, spaceId?: string): string {
  const options = [
    ...(token === undefined ? [] : [`api_key=${literal(token)}`]),
    ...(apiUrl === DEFAULT_API_URL ? [] : [`base_url=${literal(apiUrl)}`]),
    ...(spaceId === undefined ? [] : [`space=${literal(spaceId)}`]),
  ]
  const comment = token === undefined ? "  # reads MIRABASE_API_KEY" : ""
  return `from mirabase import Mirabase\n\nmb = Mirabase(${options.join(", ")})${comment}`
}

/** curl 的第一行：明文进环境变量，后面的命令只用变量；没有明文时留给用户填。 */
function exportLine(token: string | undefined): string {
  return `export MIRABASE_API_KEY=${token === undefined ? "<your API key>" : quoted(token)}`
}

export function firstRunSnippets({ apiUrl, spaceId, token, tools = "full", auth = "key" }: FirstRunInput): FirstRunSnippets {
  const space = encodeURIComponent(spaceId)
  const file = `${apiUrl}/v2/spaces/${space}/files?path=${encodeURIComponent(LAUNCH_NOTE_PATH)}`
  const mcp = mcpUrl(apiUrl, tools)
  const bearer = `Bearer ${token ?? "<your API key>"}`
  const curl = (lines: readonly string[]): string => `${exportLine(token)}\n${lines.join(" \\\n  ")}`
  return {
    call: {
      curl: curl([`curl ${quoted(`${apiUrl}/v2/whoami`)}`, AUTH]),
      typescript: `${tsClient(apiUrl, token)}\n\nconsole.log(await mb.whoami())`,
      python: `${pyClient(apiUrl, token)}\n\nprint(mb.whoami())`,
    },
    write: {
      curl: curl([`curl -X PUT ${quoted(file)}`, AUTH, "-H 'Content-Type: text/markdown'", `--data-binary ${quoted(LAUNCH_NOTE)}`]),
      typescript: `${tsClient(apiUrl, token, spaceId)}\n\nawait mb.files.write(${literal(LAUNCH_NOTE_PATH)}, ${literal(LAUNCH_NOTE)})`,
      python: `${pyClient(apiUrl, token, spaceId)}\n\nmb.files.write(${literal(LAUNCH_NOTE_PATH)}, ${literal(LAUNCH_NOTE)})`,
    },
    answer: {
      curl: curl([
        `curl -X POST ${quoted(`${apiUrl}/v2/retrieval/answer`)}`, AUTH, "-H 'Content-Type: application/json'",
        `-d ${quoted(JSON.stringify({ question: LAUNCH_QUESTION, space_ids: [spaceId] }))}`,
      ]),
      typescript: `${tsClient(apiUrl, token, spaceId)}\n\nconst answer = await mb.answer(${literal(LAUNCH_QUESTION)})\nconsole.log(answer.status, answer.answer, answer.citations)`,
      python: `${pyClient(apiUrl, token, spaceId)}\n\nanswer = mb.answer(${literal(LAUNCH_QUESTION)})\nprint(answer["status"], answer["answer"], answer["citations"])`,
    },
    search: {
      curl: curl([
        `curl -X POST ${quoted(`${apiUrl}/v2/retrieval/search`)}`, AUTH, "-H 'Content-Type: application/json'",
        `-d ${quoted(JSON.stringify({ query: LAUNCH_SEARCH, space_ids: [spaceId] }))}`,
      ]),
      typescript: `${tsClient(apiUrl, token, spaceId)}\n\nconst hits = await mb.search(${literal(LAUNCH_SEARCH)})\nconsole.log(hits)`,
      python: `${pyClient(apiUrl, token, spaceId)}\n\nhits = mb.search(${literal(LAUNCH_SEARCH)})\nprint(hits)`,
    },
    context: {
      curl: curl([
        `curl -X POST ${quoted(`${apiUrl}/v2/retrieval/context`)}`, AUTH, "-H 'Content-Type: application/json'",
        `-d ${quoted(contextBody(spaceId))}`,
      ]),
      typescript: `${tsClient(apiUrl, token, spaceId)}\n\nconst pack = await mb.context(${literal(LAUNCH_QUESTION)})\nconsole.log(pack)`,
      python: `${pyClient(apiUrl, token, spaceId)}\n\npack = mb.context(${literal(LAUNCH_QUESTION)})\nprint(pack)`,
    },
    agent: auth === "oauth" ? {
      claude: `claude mcp add --transport http --scope user mirabase ${shellWord(mcp)}`,
      cursor: JSON.stringify({ mcpServers: { mirabase: { url: mcp } } }, null, 2),
      codex: `codex mcp add mirabase --url ${shellWord(mcp)}\ncodex mcp login mirabase`,
      generic: JSON.stringify({ mcpServers: { mirabase: { type: "http", url: mcp } } }, null, 2),
    } : {
      // `--scope user`: without it the server is added to the current project only and is missing everywhere else.
      claude: `${exportLine(token)}\nclaude mcp add --transport http --scope user mirabase ${shellWord(mcp)} \\\n  --header "Authorization: Bearer $MIRABASE_API_KEY"`,
      cursor: JSON.stringify({ mcpServers: { mirabase: { url: mcp, headers: { Authorization: bearer } } } }, null, 2),
      // The variable lives in this shell only: the export line goes into the shell profile too, or a new terminal has no key.
      codex: `${exportLine(token)}\ncodex mcp add mirabase --url ${shellWord(mcp)} \\\n  --bearer-token-env-var MIRABASE_API_KEY\n# Add the export line to ~/.zshrc (or ~/.bashrc) so new terminals have the key.`,
      generic: JSON.stringify({ mcpServers: { mirabase: { type: "http", url: mcp, headers: { Authorization: bearer } } } }, null, 2),
    },
  }
}

/** A client's setup for the connect flow: a command to run or an entry to add, and what to call it. */
export type AgentSetup = { readonly kind: "command" | "config"; readonly code: string }

/**
 * The environment variable that holds one agent's key for Codex: `MIRABASE_KEY_` and the agent's name in capitals, with
 * anything other than a letter or a digit as `_`, so a second agent's export line does not replace the first one's.
 * `MIRABASE_AGENT_KEY` when there is no name or nothing of it is left.
 */
export function agentKeyVariable(name: string | undefined): string {
  const part = (name ?? "").toUpperCase().replace(/[^A-Z0-9]+/gu, "_").replace(/^_+|_+$/gu, "").slice(0, 48).replace(/_+$/u, "")
  return part === "" ? "MIRABASE_AGENT_KEY" : `MIRABASE_KEY_${part}`
}

/**
 * The setup of one agent client for an MCP address, in the form that client reads. Without `token` it signs in
 * (OAuth): the address alone, no header. With `token` the key goes in the client's own place for a header (Codex reads
 * it from an environment variable named after the agent, `agentKeyVariable`, so the export line comes first). Claude
 * and ChatGPT are set up in their own settings pages, so they have none.
 */
export function agentSetup(
  client: string,
  { url, token, name }: { readonly url: string; readonly token?: string | undefined; readonly name?: string | undefined },
): AgentSetup | undefined {
  const header = token === undefined ? undefined : { Authorization: `Bearer ${token}` }
  const entry = (fields: Readonly<Record<string, unknown>>): string => JSON.stringify(fields, null, 2)
  switch (client) {
    case "claude-code":
      return {
        kind: "command",
        code: `claude mcp add --transport http --scope user mirabase ${shellWord(url)}${token === undefined ? "" : ` \\\n  --header ${quoted(`Authorization: Bearer ${token}`)}`}`,
      }
    case "codex":
      return {
        kind: "command",
        code: token === undefined
          ? `codex mcp add mirabase --url ${shellWord(url)}\ncodex mcp login mirabase`
          : `export ${agentKeyVariable(name)}=${quoted(token)}\ncodex mcp add mirabase --url ${shellWord(url)} \\\n  --bearer-token-env-var ${agentKeyVariable(name)}\n# Add the export line to ~/.zshrc (or ~/.bashrc) so new terminals have the key.`,
      }
    case "cursor":
      return { kind: "config", code: entry({ mcpServers: { mirabase: { url, ...(header === undefined ? {} : { headers: header }) } } }) }
    case "vscode":
      return { kind: "config", code: entry({ servers: { mirabase: { type: "http", url, ...(header === undefined ? {} : { headers: header }) } } }) }
    case "windsurf":
      return { kind: "config", code: entry({ mcpServers: { mirabase: { serverUrl: url, ...(header === undefined ? {} : { headers: header }) } } }) }
    case "other":
      return { kind: "config", code: entry({ mcpServers: { mirabase: { type: "http", url, ...(header === undefined ? {} : { headers: header }) } } }) }
    default:
      return undefined
  }
}
