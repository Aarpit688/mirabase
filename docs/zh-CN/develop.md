---
site: develop
description: "修改 Mirabase 本身：一条命令从克隆的仓库启动引擎和控制台并自动重载，随后用示例添加 Skill、模型供应商、MCP 工具（改引擎或通过插件）、文件解析器和处理钩子，并打包插件。"
---

# 二次开发

本页说明如何修改 Mirabase 本身。克隆仓库后，一条命令启动数据库、引擎和控制台，修改代码后自动重启。随后是五个示例，只有 MCP 工具需要修改引擎。如需基于 API 开发应用，见[基于 Mirabase 开发](https://mirabase.io/zh/developers/build)。

## 从克隆开始

需要 Git、Docker（Compose 2.24 及以上）、Node.js 24（`.nvmrc`）、pnpm（`corepack enable pnpm`）、`openssl` 和 `curl`。控制台还需要 Go 1.27.5 及以上；没有 Go 时引擎仍可启动。

```bash
git clone https://github.com/mirabase/mirabase.git && cd mirabase
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 在前台运行，启动三部分：

<!-- table: pnpm dev 启动的内容 -->
| 部分 | 地址 | 何时重载 |
|---|---|---|
| 数据库、向量索引和对象存储（Docker） | `127.0.0.1:54379`、`63379`、`9379` | 不适用 |
| 引擎 | `http://127.0.0.1:4379` | `apps/mirabase-engine/src` 下的文件变化 |
| 控制台 | `http://127.0.0.1:4380` | `apps/developer-console/src` 下的文件变化 |

首次运行会构建引擎、迁移数据库，并创建名为 `local` 的租户和根 API Key，随后打印 Key 和几条 `curl` 命令。Ctrl-C 停止引擎和控制台，容器和数据保留。`pnpm dev:stack:down` 删除容器和数据。

默认不配置模型：检索使用离线向量（`hash`），`POST /v2/retrieval/answer` 返回 `503 answer_not_configured`。要使用真实模型，把模型变量写入仓库根目录的 `.env.dev`（见[配置](../configuration.md)），再重新运行 `pnpm dev`。

在第二个终端载入地址和 Key，写入一个文件并检索：

```bash
eval "$(scripts/dev/stack.sh env)"
curl -s -X PUT "$MIRABASE_API_URL/v2/spaces/default/files?path=/notes/hello.md" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: text/markdown" \
  --data-binary "Mirabase keeps files, knowledge and memory in one place."
curl -s -X POST "$MIRABASE_API_URL/v2/retrieval/search" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"query": "where do files and memory live"}'
```

打开 `http://127.0.0.1:4380/files`，在控制台查看同一个文件。

> [!NOTE]
> `packages/` 下的修改不会被监听。运行 `pnpm --filter "./packages/*" build` 重新构建，引擎随后重启。端口被占用时会按名称报错：设置 `MIRABASE_DEV_ENGINE_PORT` 或 `MIRABASE_DEV_CONSOLE_PORT`，其余变量见[排错](../troubleshooting.md)。

## 添加 Skill

Skill 是 Space 中的一个文件，不需要写代码。上下文包按名称和描述把它提供给 Agent。

```bash
printf -- '---\nname: release-notes\ndescription: Write release notes from the changes merged since the last tag.\n---\n\n1. Read CHANGELOG.md.\n2. Group the changes into Added, Changed and Fixed.\n' > SKILL.md
curl -s -X PUT "$MIRABASE_API_URL/v2/spaces/default/files?path=/.mirabase/skills/release-notes/SKILL.md" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: text/markdown" --data-binary @SKILL.md
curl -s -X POST "$MIRABASE_API_URL/v2/retrieval/context" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"task": "write the release notes"}'
```

响应中有一项 `"source": "skills"`，即这个 Skill。查找 Skill 的代码是 `apps/mirabase-engine/src/recall/context-router/sources.ts` 中的 `skillCandidates`。官方 Skill 在 [mirabase/skills](https://github.com/mirabase/skills)。

## 添加模型供应商

向量、重排、回答、提炼、分类、OCR、转写和网页搜索都是端口。供应商以插件形式接入：一个 ES 模块，用新名称注册一个实现，不需要修改引擎。下面的插件不调用模型，直接用第一条证据作答。把它保存为克隆目录根下的 `echo-answer.mjs`（这是你自己的文件，不要提交）：

```js
export default {
  name: "echo-answer",
  register(api) {
    api.answer.register("echo", () => ({
      async generateAnswer(question, contexts, onDelta) {
        const first = contexts[0]
        const answer = first === undefined
          ? `Nothing stored answers "${question}".`
          : `${first.text} [${first.label ?? first.index}]`
        onDelta?.(answer)
        return { kind: "generated", answer }
      },
    }))
  },
}
```

在 `.env.dev` 中选用它，然后停止并重新运行 `pnpm dev`。以下命令会覆盖该文件；文件已有配置时，请手动添加这两行：

```bash
printf 'MIRABASE_PROVIDER_PLUGINS=%s/echo-answer.mjs\nMIRABASE_LLM_ANSWER=echo\n' "$PWD" > .env.dev
```

回答请求现在返回 200 和引用，不再是 503：

```bash
curl -s -X POST "$MIRABASE_API_URL/v2/retrieval/answer" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"question": "Where do files and memory live?"}'
```

各端口的接口是 `@mirabase/plugin-api` 包（`packages/plugin-api`，见[打包插件](#package-a-plugin)），引擎从 `apps/mirabase-engine/src/adapters/registry/plugin-api.ts` 转出。完整的向量插件示例是 `apps/mirabase-engine/src/adapters/fixtures/example-embedding-plugin.mjs`。各端口的约定和一致性检查工具见[供应商与插件](../providers.md)。下面的测试按部署时的方式加载插件：

```bash
pnpm --filter @mirabase/engine exec vitest run --config vitest.unit.config.ts src/adapters/registry/plugin-api.test.ts
```

## 添加 MCP 工具

每个工具是 `apps/mirabase-engine/src/cloud-api/mcp/developer-tools.ts` 中的一个定义。它的 `run` 转发一个 `/v2` 请求，因此权限、限流和错误都与 REST 路由一致。本示例列出 Space。把名称 `"mira.spaces.list"` 加入 `DEVELOPER_MCP_TOOL_NAMES`，把定义加入 `DEVELOPER_MCP_TOOLS`：

```ts
developerTool({
  name: "mira.spaces.list", title: "List Spaces", behavior: READS, group: "core",
  description: "Lists the Spaces this key can see: id, name and external_id per Space.",
  output: { type: "object", properties: { data: ARRAY_OF_OBJECTS }, required: ["data"] },
  requiredCapability: "knowledge:read", lane: "read",
  input: z.object({}).strict(),
  run: (context) => forward(context, { method: "GET", path: "/v2/spaces" }),
}),
```

把同一个名称加入 `schema/developer/mcp.tsp` 的 `DevMcpToolName`。然后重新生成 API 描述中的工具列表。第一条命令重写生成文件，并报告编译后的描述已过期；第二条命令编译它：

```bash
pnpm --filter @mirabase/engine exec vitest run --config vitest.unit.config.ts src/contract-tests/mcp-tool-spec.test.ts -u
npm ci --prefix schema && npm --prefix schema run compile
```

引擎已经重启，可以调用这个工具：

```bash
curl -s -X POST "$MIRABASE_API_URL/mcp" -H "Authorization: Bearer $MIRABASE_API_KEY" \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"mira.spaces.list","arguments":{}}}'
```

运行工具相关的测试：

```bash
pnpm --filter @mirabase/engine exec vitest run --config vitest.unit.config.ts src/contract-tests/mcp-tool-spec.test.ts src/cloud-api/mcp/tool-recipe.test.ts src/cloud-api/mcp/token-budget.test.ts
```

> [!NOTE]
> 添加工具后 `token-budget.test.ts` 会失败，这正是它的用途：工具定义在每次连接时都要发送，所以体积有预算。缩短描述，或在同一个改动中提高预算，并在 Pull Request 中说明原因。

更完整的步骤见[架构](../architecture.md#add-an-mcp-tool)。

### 通过插件添加工具

自部署时也可以不改引擎添加工具。插件在注册供应商的同一处注册工具，工具列在 `/mcp` 的内置工具之后。把下面的文件保存为克隆目录根下的 `recent-tool.mjs`：

```js
export default {
  name: "recent-tool",
  register(api) {
    api.mcpTool.register({
      name: "acme.entries.recent",
      title: "List recent entries",
      description: "Lists the titles of the entries of a Space, newest first.",
      behavior: { readOnly: true, destructive: false, idempotent: true, openWorld: false },
      requiredCapability: "knowledge:read",
      lane: "read",
      inputSchema: {
        type: "object",
        properties: { space_id: { type: "string", description: "Space id." } },
        required: ["space_id"],
        additionalProperties: false,
      },
      async run({ forward }, input) {
        const listed = await forward({ method: "GET", path: `/v2/entries?space_id=${encodeURIComponent(input.space_id)}&limit=10` })
        if (!listed.ok) return listed
        return { ok: true, body: { titles: listed.body.data.map((entry) => entry.title) } }
      },
    })
  },
}
```

把它的绝对路径加入 `.env.dev` 的 `MIRABASE_PROVIDER_PLUGINS`。多个插件用逗号分隔，保留已有的插件和其他行：

```bash
MIRABASE_PROVIDER_PLUGINS=/absolute/path/to/echo-answer.mjs,/absolute/path/to/recent-tool.mjs
```

重新运行 `pnpm dev`，然后调用工具：

```bash
curl -s -X POST "$MIRABASE_API_URL/mcp" -H "Authorization: Bearer $MIRABASE_API_KEY" \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"acme.entries.recent","arguments":{"space_id":"default"}}}'
```

插件工具能做什么由接口限定：

- **`run` 只收到 `{ forward, signal }`。**`forward` 以工具调用方的身份向 `/v2` 发送一个请求，引擎对这个请求重新验证调用方的 Key，所以工具能读写的范围与调用方的 Key 完全相同。声明 `knowledge:read` 却转发写入的工具，遇到只读 Key 时得到路由的 403。
- **`forward` 只接受 `/v2/` 路径**，不接受点段，不设置任何身份请求头：只能设置 `if-match`、`if-none-match`、`prefer`、请求体的内容类型和幂等键。
- **调用方须持有 `requiredCapability`** 才能看到并调用工具。参数在 `run` 之前按 `inputSchema` 校验。
- **名称使用自己的前缀**（`acme.orders.list`）。`mira.` 和 `mirabase.` 为保留前缀。
- **插件工具有单独的 token 预算**：单个工具 500 token，一个部署的全部插件工具 2,500 token，最多 16 个。工具的 `outputSchema` 计入预算。超出时引擎拒绝启动并指出工具名称。`token-budget.test.ts` 的内置预算不受影响。
- **在 `register(api)` 内注册工具。**`register(api)` 返回后再调用 `api.mcpTool.register` 会抛出错误。
- **单次调用最多转发 16 个请求**，超出时 `forward` 抛出错误。转发的请求适用路由自身的限流和配额。
- **`behavior` 仅供客户端参考，引擎不强制执行。**声明 `readOnly: true` 的工具仍可转发写入，客户端可能因此跳过确认。加载插件前请先阅读其代码。
- **工具依赖开发者 API。**`MIRABASE_DEVELOPER_API` 关闭时不列出工具，引擎启动时记录一条警告。
- **不进入 API 描述**，不列在 `/mcp/lean`，不向带元数据范围的 Key 列出。无需修改规格文件或生成的列表。

插件运行在引擎进程内，以上是接口的规则，不是沙箱。Mirabase Cloud 不加载插件。带写入工具的完整示例是 `apps/mirabase-engine/src/adapters/fixtures/example-mcp-tool-plugin.mjs`。下面的测试验证工具无法越过调用方的权限：

```bash
pnpm --filter @mirabase/engine exec vitest run --config vitest.unit.config.ts src/cloud-api/mcp/plugin-tools.test.ts
pnpm test:stack:up && pnpm --filter @mirabase/engine exec vitest run src/developer-api/mcp-plugin-tools.test.ts
```

<a id="package-a-plugin"></a>
## 打包插件

`packages/plugin-api` 是独立成包的插件接口 `@mirabase/plugin-api`：包含各端口、MCP 工具、文件解析器和处理钩子的类型、一致性检查工具，以及不依赖引擎的插件检查命令。它没有依赖。插件运行时不导入它，它只用于开发。

`templates/create-mirabase-plugin` 生成一个插件项目，包含一个供应商、一个 MCP 工具、检查命令和测试。两者尚未发布到 npm，请从克隆目录使用：

```bash
pnpm --filter @mirabase/plugin-api build
node templates/create-mirabase-plugin/index.mjs ../my-plugin --plugin-api "file:$PWD/packages/plugin-api"
cd ../my-plugin && npm install
npm run check    # mirabase-plugin check plugin.mjs --conformance
npm test
```

`mirabase-plugin check <plugin.mjs>` 按引擎启动时的规则检查导出、每个供应商 id、每个工具定义、每个解析器和每个钩子，并估算每个工具的 token；引擎启动时精确计数、编译 schema，并拒绝声明内置格式的解析器，以引擎的结果为准。加 `--conformance` 时还会创建每个供应商，并对它和每个钩子点运行一致性检查（解析器的输出需要样例文件，请用 `checkFileParser` 传入）；这会调用供应商，付费服务请先指向本地服务（用 `--env NAME=VALUE` 传入配置）。OCR 和 ASR 端口的一致性检查只检查输出结构，引擎的校验更严格，请同时在运行中的引擎上测试。全部通过时退出码为 0，有失败时为 1；`--json` 输出报告。在测试中使用 `checkPlugin(plugin, { conformance: true })` 做同样的检查。

引擎自己的接口（`adapters/registry/plugin-api.ts`）转出这个包，端口、解析器或钩子的类型不一致，或者包里的解析器和钩子规则放行了引擎会拒绝的内容时，`plugin-api-parity.test.ts` 失败。

## 添加文件解析器

新增文本类文件类型只需写插件，无需修改引擎。插件为扩展名或媒体类型注册解析器，部署通过 `MIRABASE_PROVIDER_PLUGINS` 加载。本示例让日历文件（`.ics`）按事件被检索。完整插件见 `apps/mirabase-engine/src/adapters/fixtures/example-ics-parser-plugin.mjs`，注册部分如下：

```js
export default {
  name: "example-ics",
  register(api) {
    api.parser.register("ics", { extensions: [".ics"], mediaTypes: ["text/calendar"], parse: parseCalendar })
  },
}
```

`parse(file)` 接收 `{ filename, mime, bytes }`，返回 `{ content, format?, title?, meta?, noRecallableContent? }`；`format` 取 `text` 或 `markdown`。规则：

- 解析器在引擎的隔离线程中运行，时间和内存预算与内置解析器相同。不返回的解析器会让该文件以 `extraction_timeout` 失败，引擎保持响应。
- 解析器必须从文件加载。隔离线程自行加载插件文件，在内存中注册的解析器不会在主线程运行，对应文件直接失败。
- 扩展名匹配优先于媒体类型匹配。内置格式（`.pdf`、`.docx`、`.csv`、`.html`、`.md`、`.txt`、图片、音视频等）不可接管；扩展名属于内置格式的文件不按声明的媒体类型匹配，`scan.pdf` 以 `text/calendar` 上传仍按 PDF 解析。两个解析器声明同一格式时启动失败。
- 其他默认按纯文本读取的名称（`.json`、`.xml`、`.yaml`、`.py`、`.log`）可以接管，接管后由该解析器读取。
- 解析器抛错时，该版本以 `parser_plugin_failed` 失败，不会改按纯文本读取。插件需保持加载：移除插件后再处理的已接管文件按纯文本读取。
- `bytes` 是 `Uint8Array`。请用 `TextDecoder` 解码，不要依赖 Node `Buffer` 的方法（如 `toString("utf8")`）。一致性检查传入的是普通 `Uint8Array`。
- 原件保持上传时的字节。

在 `.env.dev` 中设置插件，停止 `pnpm dev` 后重新启动。在另一个终端写入日历文件并检索事件：

```bash
printf 'MIRABASE_PROVIDER_PLUGINS=%s/apps/mirabase-engine/src/adapters/fixtures/example-ics-parser-plugin.mjs\n' "$PWD" > .env.dev
printf 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20270115T090000Z\nSUMMARY:Launch review\nEND:VEVENT\nEND:VCALENDAR\n' > team.ics
curl -s -X PUT "$MIRABASE_API_URL/v2/spaces/default/files?path=/calendar/team.ics" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: text/calendar" --data-binary @team.ics
curl -s -X POST "$MIRABASE_API_URL/v2/retrieval/search" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" -d '{"query": "launch review"}'
```

结果的 `text` 以 `## Launch review` 开头。用一致性测试检查自己的解析器：不依赖引擎时用 `@mirabase/plugin-api` 的 `checkFileParser`，更严格的版本在 `apps/mirabase-engine/src/adapters/registry/plugin-api.ts`，它还会拒绝内置格式；以下测试按部署的方式加载示例：

```bash
pnpm --filter @mirabase/engine exec vitest run --config vitest.unit.config.ts \
  src/adapters/registry/plugin-extensions.test.ts src/adapters/extraction-isolation.test.ts
```

非文本格式（压缩包、图片）仍需修改引擎：在 `classifyFile`（`adapters/parsers.ts`）中增加模态，在 `EXTRACTION_TASKS`（`adapters/extraction-tasks.ts`）中增加任务，并在 `apps/mirabase-engine/src/ingest/stage-parse.ts` 中增加分支。

## 添加处理钩子

钩子是在流水线固定位置运行的自定义代码，由同一种插件注册。共两个位置：

<!-- table: 钩子位置 -->
| 位置 | 运行时机 | 可以 | 不可以 |
| --- | --- | --- | --- |
| `beforeIngest` | 每个版本解析出文本之后、生成任何派生数据之前 | 保留文本、替换文本和文档标题、拒绝该版本并给出原因 | 修改格式、原件或调用方为条目声明的标题 |
| `afterRetrieve` | 上下文包（`POST /v2/retrieval/context`）组装完成、权限复核之后 | 丢弃结果、改写结果文本 | 新增结果，修改结果的标题、路径或指向的文件 |

示例脱敏邮箱和电话号码，并拒绝含私钥的内容（`apps/mirabase-engine/src/adapters/fixtures/example-pii-redaction-plugin.mjs`）：

```js
api.hooks.register("pii-redaction", {
  beforeIngest({ text, title }) {
    if (PRIVATE_KEY.test(text)) return { action: "reject", reason: "the content contains a private key" }
    const redacted = redact(text)
    const heading = title === undefined ? undefined : redact(title)
    return redacted === text && heading === title ? undefined : { action: "replace", text: redacted, title: heading }
  },
  afterRetrieve({ results }) {
    return results.map((result) => ({ id: result.id, text: redact(result.text) }))
  },
})
```

- **失败即关闭。** 钩子抛错、超时（入库前 30 秒，检索后 2 秒）或返回不合约定的结果时，该步骤失败：版本不进索引，或请求返回错误且不带内容。
- **拒绝。** `{ action: "reject", reason }` 使该版本永久失败，错误码 `ingest_rejected`；`GET /v2/entries/{id}/processing` 显示单行原因。
- **替换。** 分块、向量、摘要和记忆均由返回的文本生成。该版本的位置信息和表格结构会被丢弃，因为它们描述的是替换前的文本；解析器从文件中抄出的元数据（邮件的发件人和收件人、电子书作者、插件解析器的 `meta`）一并丢弃。
- **标题。** 文档标题与文本一同进入索引。解析器可能从文件中取标题（邮件主题、PDF 标题），需要脱敏时随 `replace` 返回 `title`；未返回的标题保持不变。
- **不能新增结果。** `afterRetrieve` 收到编号为 `r1…rN` 的结果，返回要保留的编号。返回未收到的编号时请求失败。返回值只读取 `id` 和 `text`。
- **顺序。** 钩子按注册顺序运行，后一个处理前一个的输出。写入 Space 的文件和文本在 `beforeIngest` 处理之前不可检索。

`POST /v2/retrieval/answer` 的证据来自上下文包，同样经过钩子。暂未覆盖：

- `afterRetrieve`：`POST /v2/retrieval/search` 和读取文件内容。只改写结果文本，不改标题和路径；需要隐藏时丢弃该结果。
- `beforeIngest`：原件，以及调用方为条目声明的标题和路径。
- `beforeIngest`：通过 `POST /v2/memories` 写入的记忆（含更正）。记忆按原文立即生效，钩子稍后才看到其来源文本，无法拦截。
- `beforeIngest`：生命周期导入恢复的内容，以及安装钩子之前已处理的内容。重新处理不会再次解析版本，只有安装钩子之后解析的版本经过钩子。

托管服务不加载插件。用 `checkBeforeIngestHook` 和 `checkAfterRetrieveHook` 检查钩子（在 `@mirabase/plugin-api` 里，`mirabase-plugin check --conformance` 会运行它们）；约定见[供应商与插件](../providers.md#hooks)。

## 提交 Pull Request 前的检查

```bash
pnpm check
```

它运行代码检查和模块边界检查、所有包的类型检查，以及引擎的单元测试。不需要 Docker，约两分钟。CI 还会运行需要数据库的测试；如需在本地运行，使用 `pnpm test:stack:up` 和 `pnpm test:integration`。如果修改了 `docs/` 下的页面，运行 `node scripts/docs/check.mjs`（见[编写文档](../contributing-docs.md)）。

<a id="next"></a>
## 下一步

- [架构](../architecture.md)：分层、新代码放在哪里，以及如何添加 `/v2` 路由或迁移。
- [供应商与插件](../providers.md)：各端口的约定。
- [贡献指南](../../CONTRIBUTING.md)：如何提交改动。
