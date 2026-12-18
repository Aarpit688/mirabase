<p align="center"><img src="docs/assets/brand/mirabase-banner-dark.webp" alt="Mirabase" width="600"></p>

**Mirabase 提供让 Agent 获得更好 Context 所需的一切：一套开源引擎，融合版本化文件系统、知识库、长期记忆与 Context Compiler，为多 Agent 协作提供全局默契。** Claude Code、Codex 和其他客户端通过 MCP 或 REST API 共享同一个 Space，按各自的权限读写资料。

[本机试用](#在单个容器中运行) · [接入 Agent](#接入-agent-或代码) · [部署到服务器](#部署) · [查看评测方法](docs/benchmarks.md)

<p align="center"><img alt="Mirabase 控制台的记忆图谱：先显示整张图，然后指针移到记忆“The Tern launch is on March 18.”上，它的三个来源文件随之高亮；视图围绕它放大，卡片打开并列出这些来源，最后视图缩小回整张图。" src="docs/assets/films/console-graph.gif" width="820"></p>
<p align="center"><sub>控制台（<code>mirabase web</code>）中的交互式记忆图谱，直观展示每条记忆与其来源文件之间的溯源关联。示例数据来自一个虚构的团队。</sub></p>

<!-- badges:start -->
<p align="center">
  <a href="https://github.com/mirabase/mirabase/releases/latest"><img src="https://img.shields.io/github/v/release/mirabase/mirabase" alt="最新版本"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/ci.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL · main"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/mirabase/mirabase"><img src="https://api.scorecard.dev/projects/github.com/mirabase/mirabase/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache-2.0"></a>
  <a href="https://github.com/mirabase/mirabase"><img src="https://img.shields.io/github/stars/mirabase/mirabase" alt="GitHub stars"></a>
</p>

<details><summary>查看安装包、Agent 接入方式、构建状态和社区入口</summary>

<p align="center">
  <strong>命令行工具、SDK 和 API</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/v/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli"></a>
  <a href="https://github.com/mirabase/homebrew-tap"><img src="https://img.shields.io/badge/Homebrew-CLI-FBB040.svg" alt="Homebrew mirabase/tap/mirabase"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/v/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/v/mirabase?label=PyPI%20SDK" alt="PyPI mirabase"></a>
  <a href="https://pkg.go.dev/github.com/mirabase/mirabase/sdk-go"><img src="https://pkg.go.dev/badge/github.com/mirabase/mirabase/sdk-go.svg" alt="Go SDK · pkg.go.dev"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/schema/tsp-output/developer/openapi.public.yaml"><img src="https://img.shields.io/badge/OpenAPI-3.1-6BA539.svg" alt="OpenAPI 3.1"></a>
</p>

<p align="center">
  <strong>下载量与镜像拉取次数</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/dm/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli downloads per month"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/dm/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk downloads per month"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/dm/mirabase?label=PyPI%20SDK" alt="PyPI mirabase downloads per month"></a>
  <a href="https://github.com/mirabase/mirabase/releases"><img src="https://img.shields.io/github/downloads/mirabase/mirabase/total?label=GitHub%20releases" alt="GitHub release asset downloads"></a>
  <a href="https://hub.docker.com/r/mirabase/mirabase-engine"><img src="https://img.shields.io/docker/pulls/mirabase/mirabase-engine?label=Docker%20Hub" alt="Docker Hub pulls · mirabase/mirabase-engine"></a>
</p>

<p align="center">
  <strong>部署和发布签名验证</strong><br>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/mirabase-engine"><img src="https://img.shields.io/badge/GHCR-engine-2563EB.svg" alt="ghcr.io/mirabase/mirabase-engine"></a>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/charts%2Fmirabase"><img src="https://img.shields.io/badge/Helm-OCI%20chart-0F1689.svg" alt="oci://ghcr.io/mirabase/charts/mirabase"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/docs/self-hosting.md#verify-a-release"><img src="https://img.shields.io/badge/Sigstore-verify-246BCE.svg" alt="验证发布签名"></a>
  <a href="https://www.npmjs.com/package/@mirabase/migrate"><img src="https://img.shields.io/npm/v/@mirabase/migrate?label=npm%20migrate" alt="npm @mirabase/migrate"></a>
</p>

<p align="center">
  <strong>TypeScript 集成包（npm）</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/langchain"><img src="https://img.shields.io/npm/v/@mirabase/langchain?label=LangChain" alt="npm @mirabase/langchain"></a>
  <a href="https://www.npmjs.com/package/@mirabase/langgraph"><img src="https://img.shields.io/npm/v/@mirabase/langgraph?label=LangGraph" alt="npm @mirabase/langgraph"></a>
  <a href="https://www.npmjs.com/package/@mirabase/mastra"><img src="https://img.shields.io/npm/v/@mirabase/mastra?label=Mastra" alt="npm @mirabase/mastra"></a>
  <a href="https://www.npmjs.com/package/@mirabase/openai-agents"><img src="https://img.shields.io/npm/v/@mirabase/openai-agents?label=OpenAI%20Agents" alt="npm @mirabase/openai-agents"></a>
  <a href="https://www.npmjs.com/package/@mirabase/vercel-ai"><img src="https://img.shields.io/npm/v/@mirabase/vercel-ai?label=Vercel%20AI%20SDK" alt="npm @mirabase/vercel-ai"></a>
</p>

<p align="center">
  <strong>Python 集成包（PyPI）</strong><br>
  <a href="https://pypi.org/project/mirabase-langchain/"><img src="https://img.shields.io/pypi/v/mirabase-langchain?label=LangChain" alt="PyPI mirabase-langchain"></a>
  <a href="https://pypi.org/project/mirabase-langgraph/"><img src="https://img.shields.io/pypi/v/mirabase-langgraph?label=LangGraph" alt="PyPI mirabase-langgraph"></a>
  <a href="https://pypi.org/project/mirabase-crewai/"><img src="https://img.shields.io/pypi/v/mirabase-crewai?label=CrewAI" alt="PyPI mirabase-crewai"></a>
  <a href="https://pypi.org/project/mirabase-llamaindex/"><img src="https://img.shields.io/pypi/v/mirabase-llamaindex?label=LlamaIndex" alt="PyPI mirabase-llamaindex"></a>
  <a href="https://pypi.org/project/mirabase-openai-agents/"><img src="https://img.shields.io/pypi/v/mirabase-openai-agents?label=OpenAI%20Agents" alt="PyPI mirabase-openai-agents"></a>
</p>

<p align="center">
  <strong>MCP 服务和 Agent 工具</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/mcp"><img src="https://img.shields.io/npm/v/@mirabase/mcp?label=npm%20MCP" alt="npm @mirabase/mcp"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/server.json"><img src="https://img.shields.io/badge/MCP-server.json-30363D.svg" alt="MCP · io.github.mirabase/mirabase"></a>
  <a href="https://github.com/mirabase/skills"><img src="https://img.shields.io/badge/agent%20skills-mirabase%2Fskills-111111.svg" alt="Agent skills: mirabase/skills"></a>
  <a href="https://glama.ai/mcp/servers/mirabase/mirabase"><img src="https://glama.ai/mcp/servers/mirabase/mirabase/badges/score.svg" alt="Mirabase MCP server – quality and maintenance score on Glama"></a>
  <a href="https://mcptry.com/servers/io.github.mirabase/mirabase"><img src="https://mcptry.com/badge/io.github.mirabase/mirabase" alt="mcptry"></a>
  <a href="https://www.tensorblock.co/mcp/servers/github-mirabase-mirabase-9d96dd51"><img src="https://mcp-index.tensorblock.co/v1/servers/github-mirabase-mirabase-9d96dd51/badge.svg" alt="TensorBlock MCP Index"></a>
</p>

<p align="center">
  <strong>接入 Mirabase Cloud</strong><br>
  <a href="https://cursor.com/en/install-mcp?name=mirabase&amp;config=eyJ1cmwiOiJodHRwczovL2FwaS5taXJhYmFzZS5pby9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="将 Mirabase 添加到 Cursor"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=mirabase&amp;config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A//api.mirabase.io/mcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP_server-0098FF?logo=visualstudiocode&amp;logoColor=white" alt="在 VS Code 中安装 Mirabase"></a>
</p>

<p align="center">
  <strong>构建和贡献</strong><br>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml/badge.svg?branch=main" alt="Image cold build · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml/badge.svg?branch=main" alt="Helm chart on kind · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml/badge.svg?branch=main" alt="Homebrew · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/dco.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/dco.yml/badge.svg?event=pull_request" alt="DCO · pull requests"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/CONTRIBUTING.md#commits"><img src="https://img.shields.io/badge/DCO-git%20commit%20--s-238636.svg" alt="Developer Certificate of Origin · git commit -s"></a>
</p>

<p align="center">
  <strong>社区</strong><br>
  <a href="https://github.com/mirabase/mirabase/graphs/contributors"><img src="https://img.shields.io/github/contributors/mirabase/mirabase" alt="贡献者"></a>
  <a href="https://github.com/mirabase/mirabase/forks"><img src="https://img.shields.io/github/forks/mirabase/mirabase" alt="GitHub forks"></a>
  <a href="https://github.com/mirabase/mirabase/issues"><img src="https://img.shields.io/github/issues/mirabase/mirabase" alt="GitHub issues"></a>
  <a href="https://github.com/mirabase/mirabase/pulls"><img src="https://img.shields.io/github/issues-pr/mirabase/mirabase" alt="GitHub pull requests"></a>
  <a href="https://github.com/mirabase/mirabase/discussions"><img src="https://img.shields.io/github/discussions/mirabase/mirabase" alt="Discussions"></a>
  <a href="https://news.ycombinator.com/item?id=50849359"><img src="https://img.shields.io/badge/Hacker%20News-discuss-FF6600?logo=ycombinator&amp;logoColor=white" alt="Discuss on Hacker News"></a>
  <a href="https://deepwiki.com/mirabase/mirabase"><img src="https://deepwiki.com/badge.svg" alt="Ask DeepWiki"></a>
</p>

</details>
<!-- badges:end -->

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.es.md">Español</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a></p>

<p align="center"><a href="https://mirabase.io/zh">官网</a> · <a href="https://mirabase.io/zh/developers">文档</a> · <a href="https://mirabase.io/zh/roadmap">路线图</a> · <a href="https://mirabase.io/zh/roadmap/overview">工程总览</a></p>

例如，团队把 `launch.md` 中的发布日期从周五改到周一。另一个 Agent 接手时，可以搜索最新版、核对原文和版本差异，再通过 `POST /v2/retrieval/context` 在指定的 token 预算内获取带引用的上下文。连接语言模型后，后台还能提取记忆，并记录每条记忆对应的文件版本和原句。

[LoCoMo 评测](#基准评测)中，Claude Haiku 使用上下文编译器后，每题平均输入从 31,299 降到 5,510 个 token，准确率从 86.10% 变为 82.92%。两组都使用了 1,540 道非对抗问题。

**要解决的问题：系统割裂与记忆失步。** 文件、检索索引、记忆库与各 Agent 笔记彼此孤立；源文件更新后，派生记忆不更新，同一网络内的 Agent 按冲突事实各自行动。Mirabase 将统一的 Context 层与源头绑定：文件、知识、记忆建在同一份数据上，文件变化后，记忆会在后台更新（需接入语言模型），Claude Code、Codex 和其他 MCP 客户端读写同一个 Space。切换 Agent 或交接工作时，接手的 Agent 从同一份文件、知识和记忆开始。

- **文件系统。** Agent 通过 REST 或 MCP 写入文件和对话，每次改动都会生成一个可对比、可回滚的版本。
- **知识库。** 每个版本都会被解析并建立索引，写入后即可按语义检索。
- **长期记忆。** 从文件和对话中提炼的记忆都注明来源的文件版本和原句，文件改动后，记忆也会随之更新。你直接写入的记忆可以附带来源。
- **Context Compiler。** 单次调用即可在 token 预算内返回任务所需的段落和记忆，并逐条标注出处：在一项 LoCoMo 评测中，输入 token 比全量对话少 82%，准确率达到后者的 96%（[基准评测](#基准评测)）。

<img alt="短片：在“Memory and”和“for agents.”之间，蓝色的词依次换成 files、versions、branches、permissions、Spaces 和 knowledge，最后停在 more。随后架构图在四个标题下逐层点亮：Files first（文件系统）、Indexed history（知识库）、Cited memory（长期记忆）和 Compiled to fit（Context Compiler）。一个箭头从编译器指回“Your agent or app”，表示编译器在 token 预算内为每个任务返回一份上下文包，每一项都带引用。结尾是“Optimal context for your agents.”和 mirabase.io。" src="docs/assets/films/00-layers-compiler.gif" width="820">

## 快速开始

先在本机试用？[用 Docker 启动单容器](#在单个容器中运行)，无需模型密钥即可写入、查看历史和搜索。要连接编码助手，可以直接[让 Agent 完成配置](#让-agent-帮你完成配置)。

**已在使用 Mem0、Zep、Letta 或 Hindsight？** [一条命令把数据带过来](#migrate)。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/quickstart-flow-zh-CN-dark.svg">
  <img alt="在哪里运行 Mirabase？ 本机（Docker） → 本地入门环境: 让 Claude Code 或 Codex 帮你完成配置 / 运行安装脚本 → 配置模型，用于提取记忆和回答 （提供商密钥或 Ollama） → 通过 MCP 接入 Agent， 或使用 SDK、CLI、REST API. 无需自建服务器 → Mirabase Cloud: 登录 console.mirabase.io 并创建 API 密钥 → 通过 MCP 接入 Agent， 或使用 SDK、CLI、REST API." src="docs/assets/quickstart-flow-zh-CN-light.svg" width="560">
</picture>

| | 自托管 | Mirabase Cloud |
| --- | --- | --- |
| 怎么开始 | [让 Agent 帮你完成配置](#让-agent-帮你完成配置)，或[运行安装脚本](#运行安装脚本) | [用 GitHub 或邮箱登录](https://console.mirabase.io)，创建 API 密钥（[详情](#使用-mirabase-cloud)） |
| 需要 | 为 Docker 分配 6 GiB 内存，留出 12 GB 可用磁盘 | GitHub 账号或邮箱 |
| 模型 | 检索可直接使用。提取记忆和回答需要你自己配置模型：提供商密钥或 Ollama | 已包含 |
| API 地址 | `http://127.0.0.1:4010` | `https://api.mirabase.io` |
| 适合 | 完全掌控数据：支持从本机一键试用到单机、Kubernetes 与 AWS 生产部署（见[部署](#部署)） | 不自建服务器，直接使用 |

### 让 Agent 帮你完成配置

在空目录中打开你的编码 Agent，粘贴以下提示词。能运行 shell 命令的 Agent 都可以：Claude Code、Codex、Cursor、Gemini CLI 等。

```text
运行 git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git，
进入新建的 mirabase 目录并阅读 AGENTS.md。
按照其中 "If you were asked to set Mirabase up for someone" 一节的说明在本机配置 Mirabase：检查前置条件，使用 Docker Compose 启动入门环境，运行演示程序，并加载 API URL 和密钥。
然后询问我使用哪个 MCP 客户端，以及该 Agent 是仅允许读取还是同时允许写入。
按照 docs/mcp.md 的说明，为默认 Space 创建具有对应权限的专用 API 密钥，并用该密钥将我的客户端连接到本地 MCP 服务。除非我要求只配置工具，否则同时为该客户端安装 mirabase/skills 中的官方 skills；如果密钥是只读的，请关闭对话保存。然后检查客户端中是否已列出该服务。
切勿将根密钥写入客户端配置，也不要完整打印任何密钥。
请说明每一步的操作。如果某条命令失败，请停止并解释原因。
```

Agent 会为你的 MCP 客户端单独创建一个权限受限的密钥。客户端重启后才会显示 Mirabase：请退出后重新打开，或开始一个新会话。

<a id="migrate"></a>
### 从 Mem0、Zep、Letta 或 Hindsight 迁移

把数据一起带过来。一条命令读取你磁盘上的导出文件，并准确列出将要导入的内容；加上 `--apply` 才会写入。它不会访问原服务，不需要原服务的凭据，重复运行也不会重复写入。

```bash
npx @mirabase/migrate mem0 memories.json           # 全部记忆，按用户或 Agent 归属
npx @mirabase/migrate zep thread.json edges.json   # 对话及其时间，以及仍然成立的事实
npx @mirabase/migrate letta agent.af               # 记忆块存为文件，另有对话和归档段落
npx @mirabase/migrate hindsight bank.zip           # 每份文档的原文，按 bank 归属
```

到了 Mirabase，数据不再只是一份记忆列表：文档和对话成为带版本的文件，从中提取的每条记忆都标注所依据的文件版本和原句，文件修改后记忆随之更新。需要 Node.js 22 或更高版本；Hindsight 导入随下一个版本发布。参见[各来源保留的内容与恢复导入的方法](integrations/migrate/)，或查看[文档](https://mirabase.io/zh/developers/integrations)。

### 运行安装脚本

```bash
curl -fsSL https://raw.githubusercontent.com/mirabase/mirabase/main/scripts/install.sh | sh
```

安装脚本把最新版本下载到 `./mirabase`，拉取已发布的引擎镜像并启动入门环境：引擎、数据库和一个小型嵌入模型。它不使用 `sudo`。如果找到模型服务商的密钥或 Ollama，它会询问使用哪个模型，否则不选定任何模型。想先看脚本内容，可以打开 [`scripts/install.sh`](scripts/install.sh)。

最后它会打印接下来要运行的命令。这些命令把 API URL 和密钥加载到当前 shell，然后运行演示程序（写入、编辑、版本差异和检索）：

```bash
cd mirabase
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

首次启动会拉取引擎镜像（约 600 MB：网络快时约一分钟，网络慢时更久），同时下载一次小型嵌入模型（610 MiB），所以不配置密钥也能按语义检索。后续启动只需几秒。安装脚本在下载前先检查 Docker、端口和磁盘空间；启动失败时会运行 `./scripts/self-host.sh doctor --starter`，指出原因和修复方法。修复后重新运行安装脚本即可，已下载的内容不会重复下载。

引擎镜像在 Docker Hub 上也有一份：[`mirabase/mirabase-engine`](https://hub.docker.com/r/mirabase/mirabase-engine)，但只限发布说明里写了“Also on Docker Hub”的版本，所以可能比 ghcr.io 晚一个版本。要用那里的最新版本启动 starter，请在 `mirabase` 目录中运行：

```bash
echo 'MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4' >> .env
docker compose -f compose.quickstart.yml up -d --wait
```

随后在 `mirabase` 目录中连接 Agent 并打开控制台：

```bash
./scripts/self-host.sh agent --starter     # 为 Agent 签发仅限一个 Space 的专用密钥，并输出 MCP 客户端的配置命令
./scripts/self-host.sh console --starter   # 在浏览器中打开控制台（需要安装 CLI，见下文）
```

`agent` 将密钥保存在 `~/.config/mirabase/agent.env`（仅本人可读），不会打印出来。`--read-only` 签发只读密钥，`--space ext:<仓库名>` 为 Agent 创建独立的 Space，`--name` 用于连接更多 Agent。控制台会列出每个 Agent 及其 Space 和密钥。

> [!IMPORTANT]
> **不会替你预先选定语言模型。** 入门环境（由 Agent 配置或由安装脚本安装）保存文件并记录版本，用自带的本地小型嵌入模型按语义检索。在你导出模型服务商的密钥或启动 Ollama、再运行 `./scripts/setup-models.sh` 之前，回答请求返回 `503 answer_not_configured`，也不会提取记忆（见下方的**配置模型（提取记忆和回答需要）**）。
>
> **快速入门栈默认绑定 `127.0.0.1`，供本地快速体验。** 它的数据库密码是固定的，接口走明文 HTTP。用于生产环境时，执行 `./scripts/self-host.sh up`，即可启动带自动 TLS（在首次 `up` 之前把 `MIRABASE_DOMAIN` 写入 `.env`）、自动生成的密钥、向量索引与对象存储的完整服务栈（见[部署](#部署)）。`env` 命令给出的 `MIRABASE_API_KEY` 是根密钥：切勿交给任何 Agent，也不要在这个 shell 里启动编码 Agent。

### 在单个容器中运行

如需用一条命令试用 Mirabase，[`mirabase/mirabase`](https://hub.docker.com/r/mirabase/mirabase) 镜像可在单个容器中同时运行引擎、PostgreSQL 和一个小型嵌入模型：

```bash
docker run -d --name mirabase -p 127.0.0.1:4010:4010 -v mirabase-data:/var/lib/mirabase mirabase/mirabase:0.11.3
docker logs -f mirabase                                               # 等待出现 "Mirabase is ready" 后按 Ctrl-C
docker exec mirabase node /app/dist/starter/main.js demo
```

`0.11.3` 是 Docker Hub 上最新的 all-in-one 镜像：0.11.4 版本没有随附该镜像。发布了该镜像的版本会在发布说明（“All-in-one image”）中写明，届时这一行会改为该版本。

首次启动会把嵌入模型（610 MiB）下载到数据卷。演示会写入并修改 `/demo/launch.md`。第 4 步应显示新版本和 “We ship the Quokka release on Monday.”。未配置语言模型时，跳过记忆和回答两步属于正常现象。

用 `docker stop -t 90 mirabase` 停止容器。正常关闭可能需要约 30 秒；Docker 默认的 10 秒会强制终止容器（退出码 137），下次启动时 PostgreSQL 要从日志恢复数据库。`docker run` 加 `--stop-timeout 90` 可让每次 `docker stop` 都等这么久。数据卷会保留。

这个镜像仅供本机试用。要配置模型，请按[单容器说明](docs/self-hosting.md#the-all-in-one-image)在 `docker run` 时传入模型设置并沿用原数据卷。0.11.3 演示末尾提到的 `setup-models.sh` 仅用于 Compose。需要用 SDK 或 CLI 管理本地实例时，再在单独的管理终端加载根密钥，切勿把它交给 Agent。

```bash
eval "$(docker exec mirabase /opt/mirabase/all-in-one/start.sh env)"
```

### 使用 Mirabase Cloud

[Mirabase Cloud](https://mirabase.io/?utm_source=github&utm_medium=readme&utm_campaign=oss) 以托管服务的形式提供相同的引擎和 API。在 [console.mirabase.io](https://console.mirabase.io) 用 GitHub 或邮箱验证码登录并创建 API 密钥。MCP 客户端连接 `https://api.mirabase.io/mcp`，详见 [Mirabase Cloud](#mirabase-cloud)。

### 接入 Agent 或代码

以下客户端既可以连接自托管的引擎，也可以连接 Mirabase Cloud。未指定引擎地址时，默认连接 Mirabase Cloud：

| 客户端 | 命令 | 需要 |
| --- | --- | --- |
| 自托管 MCP | `npx @mirabase/mcp install --api-url "${MIRABASE_API_URL:?}" --key-env AGENT_KEY --dry-run` | Node.js 22+。先[签发 Agent 专用密钥](docs/mcp.md#give-the-agent-its-own-key)，确认预览中的地址后去掉 `--dry-run` |
| Mirabase Cloud MCP | `npx @mirabase/mcp install` | Node.js 22+。安装时选择要连接的 Agent，以及用 OAuth 登录还是用 API 密钥（[详情](docs/mcp.md#all-clients-on-this-machine)） |
| SDK | `npm install @mirabase/sdk` · `pip install mirabase` | `MIRABASE_API_KEY`，连接自己的引擎时加 `MIRABASE_API_URL`（[在代码中使用](#在代码中使用)） |
| CLI | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` · `npm install -g @mirabase/cli` | macOS 或 Linux、`MIRABASE_API_KEY`，连接自己的引擎时加 `MIRABASE_API_URL`（[CLI](docs/sdks.md#cli)） |

想在浏览器里查看文件、版本和记忆，请安装 CLI，然后在单机服务栈的检出目录中运行 `./scripts/self-host.sh console`（入门环境加 `--starter`），或在已加载 API 地址和密钥的 shell 中运行 `mirabase web --open`（[控制台](docs/sdks.md#the-console)）。

<details><summary>配置模型（提取记忆和回答需要）</summary>

在 shell 中导出一个模型服务商的密钥（`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`GEMINI_API_KEY` 等）或启动 Ollama，再运行 `./scripts/setup-models.sh`：它会列出找到的密钥和 Ollama、询问使用哪一个、写入 `.env`、重启引擎，并对每个模型做一次真实调用来检查（见[配置说明](docs/configuration.md#models)）。

如需在没有模型的情况下查看完整流程，可运行 `./scripts/setup-models.sh --provider stand-in` 接入一个把原句照引回来的替身。它不是语言模型：请只用于演示程序和示例，不要用于自己的文件。

接入模型之前存入的文件还没有记忆（由替身处理过的文件则保留它照抄的句子）。`./scripts/setup-models.sh` 接入真实模型时，会报告这类文件有多少，并询问是否提取它们的记忆（`docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js redistill`：每个文件调用一次模型，在后台进行）。

DashScope 预设只调用新加坡（国际）地域，中国大陆（北京）地域的密钥在那里会返回 `401`：此类密钥的配置方法见[配置说明](docs/configuration.md#dashscope-keys-from-mainland-china)。

Mirabase 使用哪些模型、哪些是可选的，以及各组件安装在何处：见[模型与安装内容](docs/models.md)。

</details>

<details><summary>运行安装脚本后接入 MCP 客户端，或手动接入</summary>

[让 Agent 帮你完成配置](#让-agent-帮你完成配置)会自动完成这一步。运行安装脚本后，请在 `mirabase` 目录中打开你的编码 Agent，粘贴以下提示词：

```text
阅读 AGENTS.md 中 "If you were asked to set Mirabase up for someone" 一节的第 4 步，以及 docs/mcp.md。
询问我使用哪个 MCP 客户端，以及该 Agent 是仅允许读取还是同时允许写入，然后创建具有对应权限的专用 API 密钥，并用该密钥将客户端连接到本地 MCP 服务。
切勿将根密钥写入客户端配置，也不要完整打印任何密钥。
```

一条命令：`./scripts/self-host.sh agent --starter`（见上文）。如需手动配置：引擎在 `$MIRABASE_API_URL/mcp` 提供 MCP 端点。切勿在长期运行的客户端中配置根密钥，因为它拥有租户的全部权限，包括签发新密钥。请为每个 Agent 分配独立的密钥，并把权限限定在它需要的 Space 和目录范围内。具体做法是：用根密钥创建一个 Agent 主体，签发一个密钥（`actor_id` 设为该主体，`allowed_space_ids` 列出它可以访问的 Space），再把该 Agent 设为每个 Space 的成员。访问权限由主体和密钥两者的 `grant_capabilities` 共同决定：只读需要 `knowledge:read` 加 `viewer` 角色，写入需要 `knowledge:write` 加 `editor` 角色，回答需要 `knowledge:answer`，插件和项目记忆需要 `memory:confirm`。具体命令见 [docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key)。在 Mirabase Cloud 上，请在控制台中创建 Agent 的密钥。将 Agent 的密钥存入 `AGENT_KEY` 后，即可将该服务添加到你的客户端：

**Claude Code**

```bash
claude mcp add --transport http --scope user mirabase "$MIRABASE_API_URL/mcp" \
  --header "Authorization: Bearer $AGENT_KEY"
```

不加 `--scope user` 时，该服务只在运行这条命令的目录中可用。

**Codex** 保存的是环境变量名而非密钥本身，因此请在启动 Codex 的 shell 中导出 `AGENT_KEY`。如需在之后的 shell 中继续使用该密钥，请按照 [docs/mcp.md](docs/mcp.md#keep-revoke-and-replace-the-key) 的说明保存，并在启动 Codex 之前运行 `. ~/.config/mirabase/agent.env`：

```bash
codex mcp add mirabase --url "$MIRABASE_API_URL/mcp" --bearer-token-env-var AGENT_KEY
```

如需在 Claude Code 中跨会话保留记忆，可以用 [mirabase/skills](https://github.com/mirabase/skills) 插件保存对话。该插件用来替代上面那条 `claude mcp add` 命令，两者不要同时使用（[配置方法](docs/mcp.md#claude-code)）。同一仓库还提供适用于 Codex 的 `AGENTS.md` 小节。

- **减少加载的工具：** `/mcp?toolsets=core,memory` 仅列出核心和记忆工具，可将 Agent 每次连接加载的工具定义缩减约 40%（[基准评测](docs/benchmarks.md#mcp-tool-definition-tokens)）。
- **其他客户端：** [docs/mcp.md](docs/mcp.md#connect-a-client) 给出了 Cursor、Claude Desktop 等其他客户端的接入步骤，以及每种客户端需要预先安装的软件。
- **登录或 API 密钥：** Mirabase Cloud 支持面向 MCP 客户端的 OAuth 登录，因此只需填写 URL 的客户端（例如 claude.ai 或 ChatGPT）也能连接，由你在控制台中批准。自托管的引擎只接受 API 密钥，放在 `Authorization` 请求头中发送（[托管聊天应用](docs/mcp.md#hosted-chat-apps)）。

</details>

<details><summary>入门环境需要准备什么</summary>

- 使用安装脚本需要 `curl` 和 `tar`，从克隆的仓库启动则需要 Git
- Docker Engine 20.10 及以上、Compose 2.24 及以上（macOS 可用 Docker Desktop、OrbStack 或 Colima，Linux 请安装 `docker-ce` 和 `docker-compose-plugin`），为 Docker 分配 6 GiB 内存，并留出 12 GB 可用磁盘
- 兼容 Bash 的 shell（Windows 请使用集成 Docker Desktop 的 WSL 2，并在 WSL 内用 WSL 自带的 `git` 克隆，见[需要准备什么](docs/self-hosting.md#what-you-need)）。不用 WSL 时，入门环境也可以在 PowerShell 中运行，但本 README 中的 `git clone`、`eval` 和 `curl` 命令是 Bash 写法，对应的 PowerShell 命令见[不用 WSL 的 Windows](docs/configuration.md#windows-without-wsl)
- 执行 [docs/mcp.md](docs/mcp.md) 中密钥命令所需的 `jq`
- 运行时无需模型 API 密钥，也无需在本地安装 Node.js：入门环境在 Docker 中运行，自带一个本地小型嵌入模型，因此文件、版本和检索立即可用。回答问题和提取记忆需要一个由你选定的语言模型（见上方提示）。[在代码中使用](#在代码中使用)一节的示例需要 Node.js 24 和 pnpm，或 Python、Go。完整清单见[需要准备什么](docs/self-hosting.md#what-you-need)，`./scripts/self-host.sh doctor --starter` 会逐项检查

</details>

<details><summary>从克隆的仓库启动，而不使用安装脚本</summary>

也可以不用安装脚本，从克隆的仓库启动：克隆正式版本，启动引擎和数据库，将 API URL 和密钥加载到当前 shell，并运行演示程序：

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
docker compose -f compose.quickstart.yml up -d --wait
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

克隆的是正式版本的标签，所以入门环境拉取的是该版本已发布的镜像。如果要修改代码，请改为克隆 `main`（不加 `--branch` 和 `--depth`）。`main` 通常也指定最新版本已发布的镜像；但在新版本发布期间，它指定的是该版本尚未发布的镜像，此时 Compose 会改为从本地源码构建引擎。要运行从本地源码构建的引擎，请设置 `MIRABASE_IMAGE=mirabase-engine:local`，并在 `up` 命令后加上 `--build`。构建约需 6 到 15 分钟，视机器和网络而定，并需要 12 GB 磁盘空间和 6 GiB 内存。要改从 Docker Hub 拉取镜像，请设置 `MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4`（做法见上文）；如果 [Docker Hub 上有更新的版本](https://hub.docker.com/r/mirabase/mirabase-engine/tags)，就用那个版本。

</details>

<details><summary>演示程序展示的内容</summary>

演示程序展示写入、编辑、版本差异和检索。接入模型后，还会继续展示提取的记忆和带引用的回答：

<img alt="终端录屏：演示程序写入文件、使用 If-Match 编辑文件、展示两个版本、列出从编辑后版本提取的记忆，并引用该版本回答问题。" src="docs/assets/demo.gif" width="820">

<sub>演示程序将文件中的“Friday”修改为“Monday”，提取出的各条记忆和回答都引用编辑后的版本。使用 <code>docs/assets/record-demo.sh</code> 在选定替身作为模型的入门环境（<code>./scripts/setup-models.sh --provider stand-in</code>）中录制，2 倍速播放。</sub>

```text
1. Write /demo/launch.md
   version ver_9b70…
2. Edit "on Friday" to "on Monday" with If-Match: "ver_9b70…"
   version ver_b1d0…
3. History of /demo/launch.md: 2 versions in total, newest first: ver_b1d0…, ver_9b70…
   -We ship the Quokka release on Friday.
   +We ship the Quokka release on Monday.
4. Search: When do we ship the Quokka release?
   /demo/launch.md @ ver_b1d0… (the edited version)
   "We ship the Quokka release on Monday."
5. Memories extracted from the file
   skipped: no language model is connected, so nothing extracts memories. Connect one (a provider key in your
   shell, or Ollama on this machine): ./scripts/setup-models.sh
6. Answer: When do we ship the Quokka release?
   skipped: no language model is connected (the API answers 503 answer_not_configured). The same command
   connects one.
```

第 4 步检索到编辑后的句子，并引用了新版本（`ver_b1d0…`）。运行 `./scripts/setup-models.sh` 之后，第 5 步会列出从该版本提取的记忆，每条都附有所依据的原句，第 6 步的回答也引用同一个版本。

</details>

<details><summary>日志、端口冲突与停止入门环境</summary>

如果命令失败，可以运行 `docker compose -f compose.quickstart.yml logs engine` 查看引擎日志。如果 `up` 报 `port is already allocated`，说明 4010 端口已被其他程序占用：在 `compose.quickstart.yml` 同目录的 `.env` 文件中加入 `MIRABASE_PORT=4020`，再运行一次 `up`。修改 `MIRABASE_PORT` 后，请重新运行 `eval` 那一行：它会输出带新端口的地址。[docs/troubleshooting.md](docs/troubleshooting.md) 列出了更多错误及其解决方法，包括首次启动看似卡住的情况。

停止入门环境可运行 `docker compose -f compose.quickstart.yml down`（加上 `-v` 会同时删除数据和密钥）。

</details>

## 效果演示

<details name="graph-layout" open>
<summary>螺旋</summary>

<img alt="Mirabase 控制台的记忆图谱：先显示整张图，然后指针移到记忆“The Tern launch is on March 18.”上，它的三个来源文件随之高亮；视图围绕它放大，卡片打开并列出这些来源，最后视图缩小回整张图。" src="docs/assets/films/console-graph.gif" width="820">

</details>
<details name="graph-layout">
<summary>粒子带</summary>

<img alt="Mirabase 控制台的记忆图谱（粒子带布局）：先显示整张图，然后指针移到记忆“The Tern launch is on March 18.”上，它的三个来源文件随之高亮；视图围绕它放大，卡片打开并列出这些来源，最后视图缩小回整张图。" src="docs/assets/films/console-graph-ribbon.gif" width="820">

</details>
<details name="graph-layout">
<summary>网格</summary>

<img alt="Mirabase 控制台的记忆图谱（网格布局）：先显示整张图，然后指针移到记忆“The Tern launch is on March 18.”上，它的三个来源文件随之高亮；视图围绕它放大，卡片打开并列出这些来源，最后视图缩小回整张图。" src="docs/assets/films/console-graph-grid.gif" width="820">

</details>

<sub>控制台（`mirabase web`）中的交互式记忆图谱，直观展示每条记忆与其来源文件之间的溯源关联。示例数据来自一个虚构的团队。</sub>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/token-chart-dark.svg">
  <img alt="LoCoMo 每个问题输入 token 数的柱状图，Claude Haiku 作答：将整个对话放入提示词，31,299 个 token，准确率 86.10%。Mirabase 上下文（深度层级，4,000 token 预算），5,510 个 token，准确率 82.92%。" src="docs/assets/token-chart-light.svg" width="820">
</picture>

<sub>LoCoMo，Claude Haiku 作答。Mirabase 上下文使用深度层级，token 预算为 4,000。输入 token 按完整的回答提示词计算。设置与注意事项见[基准评测](#基准评测)。</sub>

## 目录

- **上手**
  - [快速开始](#快速开始)
    - [让 Agent 帮你完成配置](#让-agent-帮你完成配置)
    - [运行安装脚本](#运行安装脚本)
    - [在单个容器中运行](#在单个容器中运行)
    - [使用 Mirabase Cloud](#使用-mirabase-cloud)
    - [接入 Agent 或代码](#接入-agent-或代码)
  - [效果演示](#效果演示)
  - [在代码中使用](#在代码中使用)
  - [其他起步方式](#其他起步方式)
- **了解**
  - [工作原理](#工作原理)
    - [文件系统](#1-文件系统)
    - [知识库](#2-知识库)
    - [长期记忆](#3-长期记忆)
    - [Context Compiler](#context-compiler)
    - [为什么以文件为核心](#为什么以文件为核心)
  - [多个 Agent 共用一个 Space](#多个-agent-共用一个-space)
  - [为什么选择 Mirabase](#为什么选择-mirabase)
  - [基准评测](#基准评测)
- **部署与扩展**
  - [部署](#部署)
  - [Mirabase Cloud](#mirabase-cloud)
  - [集成](#集成)
  - [扩展 Mirabase](#扩展-mirabase)
- **参与**
  - [路线图与功能请求](#路线图与功能请求)
  - [参与贡献](#参与贡献)
  - [社区](#社区)
  - [许可证](#许可证)
- **更多**
  - [文档](docs/README.md)
  - [路线图](ROADMAP.md)
  - [工程总览](https://mirabase.io/zh/roadmap/overview)

> [!NOTE]
> **致 AI Agent：** 本 README 不是 API 参考文档。如需配置 Mirabase，请按照 [AGENTS.md 中 "If you were asked to set Mirabase up for someone" 一节](AGENTS.md#if-you-were-asked-to-set-mirabase-up-for-someone)操作。如需调用 API，请先读取运行中引擎的 `GET /llms.txt`，仅在需要确切的字段结构时再读取 `GET /v2/openapi.yaml`（[完整 API](#在代码中使用)）。

## 在代码中使用

| 语言 | 安装 | 指南 |
| --- | --- | --- |
| TypeScript | `npm install @mirabase/sdk` | [TypeScript SDK](docs/sdks.md#typescript) |
| Python | `pip install mirabase` | [Python SDK](docs/sdks.md#python) |
| Go | `go get github.com/mirabase/mirabase/sdk-go@v0.11.5` | [Go SDK](docs/sdks.md#go) |
| CLI（macOS、Linux） | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` 或 `npm install -g @mirabase/cli` | [CLI](docs/sdks.md#cli) |

在 Debian、Ubuntu 或 Homebrew 的 Python 上，`pip install` 会拒绝在虚拟环境之外安装（PEP 668）。请在虚拟环境中安装：`python3 -m venv .venv && . .venv/bin/activate && pip install mirabase`。

客户端从 `MIRABASE_API_URL` 和 `MIRABASE_API_KEY` 读取地址和密钥，[快速开始](#快速开始)中的 `eval` 命令会为入门环境加载这两个变量。未设置 `MIRABASE_API_URL` 时，客户端连接 Mirabase Cloud，此时需要 Mirabase Cloud 密钥。

<details><summary>TypeScript</summary>

```ts
import { Mirabase } from "@mirabase/sdk";

const mb = new Mirabase(); // reads MIRABASE_API_URL and MIRABASE_API_KEY

await mb.files.write(
  "/notes/plan.md",
  "# Plan\n\nWe ship on Friday. Tina owns the launch.\n",
  { waitSeconds: 10 },
);
const pack = await mb.context("when do we ship, and who owns it?", {
  budget_tokens: 2000,
  render: "compact",
});
console.log(pack.rendered?.text); // passages and memories, within 2,000 tokens
```

该 SDK 仅支持 ESM，且示例代码使用了顶层 `await`：请将其保存在文件名以 `.mjs` 结尾的文件中（TypeScript 用 `.mts`），或保存在 `package.json` 含有 `"type": "module"` 的项目中，并用 Node.js 20.3 或更高版本运行。若作为 CommonJS 项目中的 `.js` 或 `.ts` 文件运行，会报错 `Cannot use import statement outside a module`。

</details>

<details><summary>Python</summary>

```python
from mirabase import Mirabase

mb = Mirabase()  # reads MIRABASE_API_URL and MIRABASE_API_KEY

mb.files.write(
    "/notes/plan.md",
    "# Plan\n\nWe ship on Friday. Tina owns the launch.\n",
    wait_seconds=10,
)
pack = mb.context(
    "when do we ship, and who owns it?",
    budget_tokens=2000,
    render="compact",
)
print(pack["rendered"]["text"])  # passages and memories, within 2,000 tokens
```

</details>

<details><summary>用 curl 调用 REST API</summary>

加载 API URL 和密钥后，写入一个文件并检索它：

```bash
curl -fsS -X PUT "$MIRABASE_API_URL/v2/spaces/default/files?path=/notes/plan.md" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: text/markdown" \
  --data-binary 'We ship on Friday. Tina owns the launch.'

curl -fsS -X POST "$MIRABASE_API_URL/v2/retrieval/search" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"query": "who owns the launch"}'

curl -fsS -X POST "$MIRABASE_API_URL/v2/retrieval/context" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"task": "when do we ship, and who owns the launch?", "budget_tokens": 2000}'
```

检索响应会返回 `/notes/plan.md` 以及写入时生成的 `version_id`。最后一条调用的是上下文编译器：它接收 `task`（检索接收 `query`），在 `budget_tokens` 之内为这个任务返回一个上下文包，其中 `rendered.text` 可以直接放进提示词，`items` 注明引用的文件和版本。

</details>

<details><summary>完整 API</summary>

上面的示例只展示了少数几个调用。其他所有操作（记忆、回答、分支、密钥）及其请求体和错误，请查阅以下来源，而不是本页：

| 来源 | 内容 |
| --- | --- |
| 运行中引擎上的 `GET /llms.txt` | 面向 Agent 的指南，请首先阅读。按用途列出每个操作，以及密钥与能力的规则、幂等、遗忘与恢复、分支，还有 MCP 工具名称和 `?toolsets=` 语法 |
| 运行中引擎上的 `GET /v2/openapi.yaml`，或 [`schema/tsp-output/developer/openapi.public.yaml`](schema/tsp-output/developer/openapi.public.yaml) | `/v2` 下开发者 API 的 OpenAPI 3.1 文档，用于查阅确切的字段结构。文件约 2 MB（51,000 行）：不要整份读取。可用 `grep -n '^  /v2/memories' schema/tsp-output/developer/openapi.public.yaml`，或在同一文件上用 `grep -n 'operationId: Branches_merge'` 找到某个操作，再阅读对应的那一段 |
| [docs/api.md](docs/api.md) | 每类资源（文件、分支、检索、记忆、密钥）对应的路径和 OpenAPI 标签，以及认证、错误、条件写入、重试和分页 |
| [docs/mcp.md](docs/mcp.md) | Agent 密钥、客户端配置、工具列表 |
| [AGENTS.md](AGENTS.md) | 面向编码 Agent 的配置流程，以及本仓库的目录结构、命令和规范 |

在入门环境中，API 位于 `http://127.0.0.1:4010`（可通过 `MIRABASE_PORT` 修改），因此前两项分别是 `$MIRABASE_API_URL/llms.txt` 和 `$MIRABASE_API_URL/v2/openapi.yaml`。

不同操作的请求体各不相同：检索接收 `query`，上下文编译器接收 `task`，回答接收 `question`。回答需要 `knowledge:answer` 能力和一个模型。合并分支需要 `Idempotency-Key` 请求头，请求体里还要有 `message`（[docs/api.md](docs/api.md#concurrency-and-retries)）。`DELETE /v2/memories/{memory_id}` 以可撤销的方式遗忘一条记忆：默认 30 天内可用 `POST /v2/memories/{memory_id}/restore` 恢复。`DELETE /v2/memories/{memory_id}?mode=erase` 则将其永久清除。字段名请以 OpenAPI 文档为准，不要根据其他操作推测。

</details>

## 其他起步方式

| 你想要 | 从这里开始 |
| --- | --- |
| 用 TypeScript、Python 或 curl 完成首次调用 | [docs/quickstart.md](docs/quickstart.md)：写入文件、通过检索找到该文件、得到引用该文件的回答、通过 MCP 接入 Agent |
| 跟随更完整的演练 | [docs/walkthrough.md](docs/walkthrough.md)：写入文件、安全地编辑、查看历史、在分支上工作、检索、提问 |
| 部署到自己的基础设施 | [自托管](docs/self-hosting.md) |
| 从 Mem0、Zep、Letta 或 Hindsight 迁移 | [每个来源一条命令](#migrate)，使用 [@mirabase/migrate](integrations/migrate/)：导入磁盘上的导出文件，保留记忆、对话和文档原文 |
| 在 Mirabase Cloud 与自己的服务器之间迁移 | 文件可以通过 Space 导出和导入迁移，记忆和版本历史不会随之迁移（[迁移范围](docs/editions.md#moving-data-between-deployments)） |

## 工作原理

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/layers-dark.svg">
  <img alt="Space 的三层结构与上下文编译器：Agent 写入文件和对话，它们先存为带版本的文件，再经解析和索引形成知识，并提炼为引用文件版本和原句的记忆。上下文编译器从这三层中取材，在 token 预算内为每个任务返回一份带引用的上下文包。" src="docs/assets/layers-light.svg" width="680">
</picture>

一个 Space 在同一份数据上构建了三层结构，每一层都建立在上一层之上。Context Compiler 读取这三层，为每个任务返回一份带引用的上下文包。

### 1. 文件系统

<img alt="短片：三个 Agent 共用一个 Space，各自持有自己的密钥和角色。编码 Agent 直接写代码，研究 Agent 对计划的修改需要等待审批，每次变更都进入变更流，并有一个文件被回退到较早的版本。" src="docs/assets/films/01-file-system.gif" width="820">

Agent 按路径写入文件。每次变更都会生成一个不可变版本，Space 还带有分支和回收站。

<details><summary>短片内容</summary>

在短片中，三个 Agent 共用一个 Space，各自持有自己的密钥和角色。编码 Agent 直接写代码，研究 Agent 对计划的修改需要等待审批，每次变更都进入变更流，还有一个文件回退到了较早的版本。

</details>

### 2. 知识库

<img alt="短片：可选的知识地图按主题归类 Space 中的事实，把提到相同人物和公司的文件关联起来，标出一份重复文件和一份已被取代的合同，不用模型就对表格的一列求和，并返回一条引用 launch.md 第 2 版的事实。" src="docs/assets/films/02-knowledge-base.gif" width="820">

对每个版本进行解析、分块，并建立全文和向量检索索引（包含表格）。

<details><summary>短片内容</summary>

在短片中，可选的知识地图（默认关闭）按主题归类 Space 中的事实，把提到相同人物和公司的文件关联起来，标出一份重复文件和一份已被取代的合同，并且不用模型就对表格的一列求和。

</details>

### 3. 长期记忆

<img alt="短片：聊天内容变成引用出处的记忆。从柏林搬到里斯本之后，关于柏林的记忆保留在历史记录中，读取时返回里斯本。要求忘记一个电话号码会将它隐藏，并且可以撤销。新会话会用上已保存的偏好。" src="docs/assets/films/03-memory.gif" width="820">

从文件和对话中提取的事实会成为记忆，每条都引用对应的文件版本和原句。

<details><summary>短片内容</summary>

在短片中，聊天内容变成引用出处的记忆。从柏林搬到里斯本之后，关于柏林的记忆保留在历史记录中，读取时返回里斯本。遗忘一个电话号码会将它隐藏，并且可以撤销。新会话会用上已保存的偏好。

</details>

### Context Compiler

<img alt="短片：一个任务的上下文超出 4,000 token 的预算，POST /v2/retrieval/context 在预算内编译出一份带引用的上下文包。在 LoCoMo 上由 Claude Haiku 作答时，每个问题输入 5,510 个 token，放入整个对话则需要 31,299 个，准确率为 82.92%（整个对话为 86.10%）。" src="docs/assets/films/04-context-compiler.gif" width="820">

单次调用即可返回一个带引用的上下文包：按任务从上述三层中汇总，对照调用方权限复核后裁剪至 token 预算内。

<details><summary>短片内容</summary>

在短片中，一个任务的上下文超出 4,000 token 的预算，`POST /v2/retrieval/context` 在预算内编译出一个上下文包。实测的 token 节省见[基准评测](#基准评测)。

</details>

### 为什么以文件为核心

<img alt="短片：launch.md 写入第 1 版后立即可被检索，从中提取的事实和记忆都引用第 1 版。把周五改成周一后，未变化的记忆迁移到第 2 版，关于周五的那条记忆被替换，因此“什么时候发布”的答案是周一，并引用 launch.md 第 2 版。" src="docs/assets/films/05-files-to-memory.gif" width="820">

Mirabase 以源文件为唯一可信来源，版本、检索段落和记忆都由它派生。

<details><summary>编辑、删除或彻底清除文件后，记忆会怎样</summary>

当 `launch.md` 中的“Friday”改为“Monday”时，引用未改动句子的记忆会立即迁移到新版本。关联到被编辑句子的记忆会重新提取，并在同一个事务中完成替换。如果一直没有新的提取结果，旧记忆会在宽限期（默认 6 小时）结束后下线。删除文件会隐藏由它派生的记忆，恢复文件后这些记忆一并恢复。彻底清除文件则会删除这些记忆，除非仍有其他来源支持它们。

</details>

<details><summary>底层实现</summary>

- **一个引擎进程，按角色分工。** 一个 Node.js 引擎（`apps/mirabase-engine`）同时提供 REST API（`/v2`）和 MCP 服务（`/mcp`），并负责运行后台任务。通过 `MIRABASE_ROLE` 可以选择 `ingest`（写入）、`retriever`（读取）和 `worker`（后台任务）的任意组合，不设置时三者都运行。
- **PostgreSQL 存储状态和任务队列。** PostgreSQL 存储文件、版本、分块、记忆和任务队列，并通过行级安全（Row-Level Security）隔离各租户的数据。系统不需要单独的消息中间件。
- **原件与向量分开存放。** 原始文件存放在对象存储或本地目录中。稠密向量存放在向量索引中，入门环境则直接存入 PostgreSQL。
- **模型以 HTTP 端点接入。** 嵌入、重排和对话模型都通过 HTTP 接入，且都不是必需的。
- **返回前复核。** 返回结果之前，引擎会对照 PostgreSQL 重新核验每一个检索候选，确认调用方有权访问，并且候选内容属于当前版本。

[docs/architecture.md](docs/architecture.md) 详细介绍了记忆从写入到遗忘的生命周期、请求处理路径、仓库目录结构和扩展方法。[AGENTS.md](AGENTS.md) 则面向编码 Agent，是这些内容的精简版。

</details>

## 多个 Agent 共用一个 Space

每个 Agent 可以有自己的密钥和 viewer 或 editor 角色，与其他 Agent 在同一份文件、知识和记忆上工作。

- **所有客户端访问同一份数据。** Claude Code、Codex、Cursor 和其他 MCP 客户端通过 `/mcp` 连接同一个 Space；SDK 和 REST API 访问的也是同一份数据。
- **覆盖前先校验。** 读取文件以获得它的 `etag`（MCP 中为 `mira.files.read`），写入时将其作为 `If-Match` 发送（MCP 中为 `if_match`）。如果在此期间已写入其他版本，写入会以 `412 precondition_failed` 失败，不覆盖任何内容。
  Space 所有者可以开启 `require_if_match_for_agents`：开启后，Agent 不带 `If-Match` 覆盖已有文件时会收到 `428 precondition_required`，并被提示重新读取后重试。
- **查看谁改了什么。** 新版本会记录写入者：它经由的连接（MCP 连接、委托或密钥），以及该连接的密钥在写入时的名称，例如“Claude”或“Cursor”。名称始终是密钥的名称，从不采用客户端对自己的声称，因此在会话中写入的人和委托都没有名称。被批准的提案保留提出它的连接的名称。能读取该 Space 的人都能在版本列表和文件写入回执（`written_by`）中看到名称，也能在 `/mcp/lean` 的 `mira_history` 和 `mira_save` 中看到；密钥和客户端的详细信息只向租户管理员显示。血缘和来源档案暂不显示名称。在开始记录写入者之前写入的版本显示 `written_by: null`，即“未记录写入者”。
  文件写入（`PUT` 或 `PATCH files`，或 `mira_save`）可以附带一行 `message` 和它所基于的版本（`If-Match`，或只记录、不强制的 `base_version_id`）；所基于的版本不是最新版本的写入会标记为 `stale_base`。这些写入还会为不超过 1 MiB 的文本文件记录新增和删除的行数；上传、回滚和条目写入不记录行数，改动过于分散而无法计数时也不记录。
  变更流列出各项变更，活动（MCP 中为 `mira.activity`）按主体而不是按连接汇总近期变更：以同一个人身份连接的 Agent 显示为这个人。两者都支持 `actor_id`、`exclude_actor` 和 `session_id` 筛选，并显示主体的显示名称（变更流中为 `actor_display_name`）。未按 `session_id` 筛选时，活动还会统计因 412 或 428 被拒绝的写入（为下限值）。
- **将上下文带入会话。** 使用 Claude Code 插件时，会话开始时会载入 Mirabase 记住的内容和最近三天的变更，会话内容会保存到 Space。
  在用插件的 `mirabase-team` 脚本配置过的检出目录中，Claude Code 和 Codex 会话在停止、压缩或结束时还会写入一份交接记录（任务、最后一条备注、编辑过的文件、未提交的改动、未完成事项），下一个会话开始时会载入上一份交接记录和其他 Agent 的近期交接记录。
  在这类目录中，每个会话会为它修改的文件取得编辑租约：默认情况下，对另一个会话正在编辑的文件的首次修改会在写入前被拦下，并提示 Agent 先询问用户。租约只约束运行钩子的 Agent，不约束人。

<details><summary>客户端差异</summary>

`npx @mirabase/mcp install` 会为 Claude Code、Codex、Cursor、Windsurf、VS Code、Claude Desktop 和 DeepSeek Harness（自 0.11.5 起） 写入配置。默认情况下，插件的钩子只在 Claude Code 中运行。没有钩子时，Codex 通过 MCP 连接并读取 `AGENTS.md` 中的一节，它的会话内容不会保存。Cursor 和其他仅支持 MCP 的客户端可以使用工具，但没有钩子，因此没有交接记录和编辑租约。

`mirabase-team init` 为每个角色（lead、worker、reviewer、reader）各创建一个 Agent，每个 Agent 有自己的密钥和显示名称；worker 通过提案修改其他 Agent 的文件，reader 只能读取。`assign --codex` 为 Codex 的检出目录配置同样的钩子：交接记录和编辑租约生效，会话内容也会像 Claude Code 一样保存到 Space。具体命令见 [mirabase/skills](https://github.com/mirabase/skills#several-agents-on-one-project)。

</details>

配置方法：[docs/mcp.md](docs/mcp.md#connect-a-client)。多个 Agent 共用一个 Space 的规则：[docs/api.md](docs/api.md#several-agents-in-one-space)。

## 为什么选择 Mirabase

有了 Mirabase，就不必再把记忆服务、文件存储和 RAG 流水线拼接在一起（[与同类产品对比](https://mirabase.io/zh/compare)）。

<details><summary>选择 Mirabase 的五个理由</summary>

- **文件保留完整的版本历史。** 每次变更都会生成一个不可变版本，可以列出、对比差异和回退，还支持分支、快照和回收站。Mirabase 能解析文本、Markdown、PDF、Office 文档和网页，配置 OCR 和转录后，还能解析图片和音频。
- **记忆可以核对和修正。** 从文件和对话中提取的记忆都会记录来源的版本和对应的原句，并随文件更新；你直接写入的记忆可以附带来源。Agent 通过 MCP 工具写入的文件、文本或网页，从中提炼出的记忆先作为候选，不参与检索；拥有 `memory:confirm` 权限的人可以确认它们进入检索，也可以拒绝。当事实发生变化时（先是“住在柏林”，后来“搬到了里斯本”），旧记忆会保留在历史记录中并附带 `replaced_by`，读取时优先返回当前值。你可以修正一条记忆，可以遗忘它（默认 30 天内可以恢复），也可以将其彻底清除。
- **人和 Agent 各有一种视图。** 在控制台（Mirabase Cloud，或本机运行的 `mirabase web`）中，人可以浏览文件和版本、带出处的记忆，以及 Agent 针对某个问题会收到的内容。Agent 在 token 预算内获得一份上下文包，其中每一项都引用文件版本，并按调用方的权限重新校验。File Card 让 Agent 在读取文件之前了解文件的内容。`POST /v2/retrieval/answer` 的回答会引用文件版本；如果已存储的内容不足以支撑回答，会返回 `status: "abstained"`。
- **可自托管，支持备份和导出。** 引擎采用 Apache-2.0 许可，不发送使用遥测数据。同一个镜像既可以在单机上运行，也可以在自己的集群上运行。在入门环境与单机部署中，`./scripts/self-host.sh backup` 和 `restore` 会复制所有数据卷（入门环境需加 `--starter`），记忆和版本历史也包含在内。Space 导出会将每个文件的最新版本（最多 10,000 个文件）打包为 tar；记忆、版本历史以及通过 `ingest` 添加的文本和对话不包含在内。
- **开放、模块化。** 模型、嵌入、重排、OCR 和转录都通过类型化接口接入：可以使用任何 OpenAI 兼容端点或 Ollama，也可以自己写插件。稠密检索在向量索引中运行，小规模部署也可以直接在主数据库内完成。文件可以存放在对象存储或本地磁盘上。SDK、CLI 和框架集成都在本仓库中，见[扩展 Mirabase](docs/architecture.md#extending-mirabase)。

</details>

## 基准评测

Mirabase 用更少的 token 给 Agent 提供任务所需的内容。在 LoCoMo 上，它的上下文比整个对话少用 82% 的输入 token，并保留 96% 的准确率。在一个留出的项目问题集上，每题调用一次上下文包即答对全部 22 题，所用 token 不到默认检索的一半。每项结果的设置与方法说明见 [docs/benchmarks.md](docs/benchmarks.md)。

### LoCoMo 上的输入 token

| 配置（LoCoMo，1,540 题，Claude Haiku 作答） | 准确率 | 每个问题的输入 token 数 |
| --- | --- | --- |
| 将整个对话放入提示词 | 86.10% | 31,299 |
| Mirabase 上下文（深度层级，4,000 token 预算） | 82.92% | 5,510 |

自测：Mirabase 一组在本仓库的 `/v2` API 上运行（2026-12-02），整段对话一组于 2026-11-13 运行，两组使用相同的问题、回答提示词、回答模型和评判模型（Claude Haiku 5.5，评判 3 次取平均）。输入 token 统计的是完整的回答提示词：指令、问题和上下文。LoCoMo 没有留出集划分；按 EverOS 框架的做法去掉了 446 道对抗题。图表见[效果演示](#效果演示)。

### 留出项目问题集上的上下文包

| 方法（合成项目语料上的 22 道留出题） | 答对 | token 总数 |
| --- | --- | --- |
| Mirabase 上下文包，每题一次调用 | 22 / 22 | 8,829 |
| 默认检索（前 20 个段落） | 18 / 22 | 18,856 |

打开知识层后，上下文包的 token 再减少 18%，且没有少答对任何一题。自测于 2026-12-02，使用当天本仓库的构建；由 Claude Haiku 5.5 负责提取、回答和评判；嵌入和重排序使用基于词的替代实现；评测代码尚未放入本仓库。直接读取相关文件全文也答对了 22 题、token 更少，但需要事先知道要读哪些文件，且调用了 52 次而不是 22 次（[详情](docs/benchmarks.md#layered-evaluation-files-knowledge-memory-context-and-handoff)）。

### LoCoMo 上与 MemOS、Mem0 的准确率对比

| 系统（LoCoMo，1,540 题） | 准确率 | 运行方 |
| --- | --- | --- |
| Mirabase（旧版 v1 API，自测） | 82.21% | Mirabase，2026-09 |
| MemOS | 80.76% | EverMemOS 论文（arXiv 2601.02163，表 1） |
| Mem0 | 64.20% | EverMemOS 论文（arXiv 2601.02163，表 1） |

三个系统均在 EverOS 评测框架中运行，使用相同的回答模型 gpt-4.1-mini，并由 gpt-4o-mini 评判（MemOS 和 Mem0 按论文所述，与另外两个评判模型取平均）。Mirabase 运行在旧版 v1 API 上，而不是本仓库的 `/v2` API。LoCoMo 没有留出集划分（[方法说明](docs/benchmarks.md#locomo-everos-framework)）。

## 部署

**自托管要单独安装 PostgreSQL 和 Qdrant 吗？** 选择 Docker 方案时，所需服务会随部署启动。AWS 模板用于你自己的 AWS 账号，Mirabase Cloud 的存储由服务方管理。

| 部署方式 | PostgreSQL | 向量检索 | 文件原件 |
| --- | --- | --- | --- |
| [单容器](#在单个容器中运行)或 [Compose 入门环境](compose.quickstart.yml) | 本机自带 | 引擎读取 PostgreSQL 中的向量做精确检索，无需 Qdrant | 本地数据卷 |
| [完整单机 Compose](docker-compose.yml) | 本机容器 | 同机 Qdrant 容器 | 同机 SeaweedFS |
| [AWS 自托管](docs/self-hosting.md#aws) | 模板创建 RDS | 默认使用 PostgreSQL 中的向量，也可通过 `VectorIndexUrl` 接入已有 Qdrant | S3 |
| [Kubernetes](docs/self-hosting.md#kubernetes) | 自备 | 默认自备 Qdrant，精简配置使用 PostgreSQL | S3 兼容存储或持久卷 |

用于生产环境时，请使用单机服务栈：引擎及其数据库、向量索引和对象存储，由一个脚本完成配置。请先释放 4010 端口。单容器用 `docker stop -t 90 mirabase`，Compose 入门环境用 `docker compose -f compose.quickstart.yml down`。两种方式都会保留数据卷。从克隆的仓库开始；如果已经有 `mirabase` 目录，跳过第一行，在该目录中运行其余命令：

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
./scripts/self-host.sh up
./scripts/self-host.sh models
eval "$(./scripts/self-host.sh client-env)"
mirabase web --open
```

1. `./scripts/self-host.sh up` 生成机密配置、启动服务栈并保存根密钥。首次启动会下载引擎镜像和 610 MiB 的嵌入模型。如需带自动 HTTPS 的域名，请在首次运行 `up` 之前把 `MIRABASE_DOMAIN` 写入 `.env`（见下方“生产环境”）。
2. `./scripts/self-host.sh models` 配置用于提取记忆和回答的模型：请先导出一个提供商密钥（`OPENAI_API_KEY`、`ANTHROPIC_API_KEY` 等）或启动 Ollama。脚本在改动任何配置前都会先询问；不配置模型也能按语义检索。
3. `eval "$(./scripts/self-host.sh client-env)"` 把 API 地址和根密钥加载到当前 shell，供 CLI 和 SDK 使用。根密钥拥有全部权限：只在这个 shell 中管理 Mirabase，并为每个 Agent 签发单独的密钥（见下方“生产环境”）。
4. `mirabase web --open` 在运行它的机器上启动控制台（`http://127.0.0.1:4011`）并在浏览器中打开：查看文件及其版本、记忆及其来源、Agent 针对某个问题会收到什么、已连接的 Agent 及其 Space、密钥、成员和处理队列。请先安装 CLI：`brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` 或 `npm install -g @mirabase/cli`。如果引擎部署在服务器上，请在自己的电脑上用服务器的 API 地址和一把密钥运行它。

只是试用？[快速开始](#快速开始)中的入门环境一条命令即可启动。`./scripts/self-host.sh doctor` 可随时检查前置条件、容器和模型（[自托管](docs/self-hosting.md#docker-compose-one-machine)）。

<details><summary>生产环境：域名与 TLS、密钥、备份和升级</summary>

- **带自动证书的域名**：把域名解析到这台机器并开放 80 和 443 端口，在首次运行 `up` 之前把 `MIRABASE_DOMAIN` 写入 `.env`，内置代理会自动申请证书（[方法](docs/self-hosting.md#docker-compose-one-machine)）。
- **每个 Agent 一把密钥**：不要把根密钥交给 Agent，为每个 Agent 签发只能访问其 Space 的密钥（[docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key)、[密钥](docs/self-hosting.md#keys)）。
- **备份与升级**：`./scripts/self-host.sh backup` 和 `restore`（适用于入门环境和单机部署；Kubernetes 和 AWS 请用云服务商的快照）；升级时先备份，再更新代码并运行 `docker compose up -d --wait`（[备份](docs/self-hosting.md#backups)、[升级](docs/self-hosting.md#upgrading)）。
- **容量与扩展**：[容量规划](docs/self-hosting.md#sizing)、[扩展](docs/self-hosting.md#scaling)。

</details>

<details><summary>Kubernetes 与 AWS：对比四种部署方式</summary>

以下四种方案使用相同的镜像和数据库迁移脚本，区别仅在于驱动和副本数量。在单机上，执行 `./scripts/self-host.sh up` 一条命令即可完成配置并启动完整的 Docker Compose 服务栈。Compose 文件、Helm chart 和 AWS 模板默认启动已发布的引擎镜像，也可以运行[从本地源码构建的镜像](docs/self-hosting.md#build-the-image)。

| | 入门环境 | 单机部署 | Kubernetes | AWS |
|---|---|---|---|---|
| 适用场景 | 试用和开发 | 小团队、内部工具 | 有平台团队的企业 | 希望部署在自有云账号的团队 |
| 运行组件 | 引擎、数据库和一个小型嵌入模型，原件存本地卷，检索在库内完成 | 引擎、数据库、向量索引、对象存储、可选 TLS 代理 | API 和 worker 副本，接入自有的托管数据库和存储 | Fargate 服务、托管数据库、对象存储、负载均衡器 |
| 启动方式 | [一条命令，或从克隆的仓库执行三条命令](#快速开始) | [`./scripts/self-host.sh up`](docs/self-hosting.md#docker-compose-one-machine)（或依次执行 `init`、`docker compose up -d --wait`、`docker compose run --rm -T bootstrap`） | [创建两个 Secret，再执行 `helm install`](docs/self-hosting.md#kubernetes) | [部署堆栈，再运行三项一次性任务](docs/self-hosting.md#aws) |
| 模型 | 本地小型嵌入模型，回答模型用 `./scripts/setup-models.sh` 选定 | 本地小型嵌入模型，对话模型用 `./scripts/self-host.sh models` 添加 | 在 `config` 中填写的端点，填写前仅支持按词检索 | 以堆栈参数填写的端点，填写前仅支持按词检索 |
| 规模上限 | 单进程，稠密检索上限为单个检索范围约 50,000 个分块，超出后仅支持文本检索 | 单机，可增加 worker 进程 | API 与 worker 独立扩缩容 | 配置 `VectorIndexUrl` 时与 Kubernetes 相同，未配置时同入门环境的稠密检索上限（单个范围约 50,000 个分块） |
| 指南 | [入门环境](docs/self-hosting.md#starter) | [Docker Compose](docs/self-hosting.md#docker-compose-one-machine) | [Kubernetes](docs/self-hosting.md#kubernetes) | [AWS](docs/self-hosting.md#aws) |

</details>

<details><summary>平台支持</summary>

| 平台 | 入门环境与 Compose | 说明 |
|---|---|---|
| macOS（Apple Silicon 与 Intel） | 支持 | Docker Desktop、OrbStack 或 Colima。CLI 可通过 Homebrew 或 npm 安装，两种架构均有构建。维护者在 Apple Silicon 上运行入门环境与 Compose |
| Linux x86-64 与 arm64 | 支持 | 带签名的多架构引擎镜像（amd64 与 arm64），附 SBOM。CI 在每次变更时于 x86-64 上运行快速开始，每次发布时在 x86-64 与 arm64 上都运行 |
| Windows 11 | 通过 WSL 2 | WSL 2 配合 Docker Desktop 的 WSL 集成；CLI 在 WSL 2 中运行，暂无原生 Windows 版本（[docs/sdks.md](docs/sdks.md#cli)）。入门环境也可在 PowerShell 中运行（[docs/configuration.md](docs/configuration.md#windows-without-wsl)） |
| Kubernetes 1.28 及以上 | Helm chart | 官方 Helm chart，每次发布时以 OCI 制品形式发布。CI 按 Kubernetes 1.28 的结构定义校验渲染出的清单，并在 kind 集群上安装 chart、开通租户、写入和检索。维护者也已在真实的 Kubernetes 集群上运行过 |

</details>

## Mirabase Cloud

Mirabase Cloud 在 [mirabase.io](https://mirabase.io) 以托管服务的形式提供相同的引擎和 API。在 [console.mirabase.io](https://console.mirabase.io) 用 GitHub 或邮箱验证码登录并创建 API 密钥。API 地址为 `https://api.mirabase.io`，MCP 客户端则连接 `https://api.mirabase.io/mcp`。

<details><summary>默认地址、遥测与数据迁移</summary>

- 除非你指定其他地址，SDK、CLI 和 MCP 安装器都会连接 `https://api.mirabase.io`。
- 引擎不会发送任何使用遥测数据。自托管部署不是试用版：除非你自己设置，否则没有存储量和每月写入次数的配额。自托管版与托管版的差异见 [docs/editions.md](docs/editions.md)。
- 代码可以原样在两者之间迁移。数据只能以文件形式迁移，方式是 Space 导出和导入（[迁移范围](docs/editions.md#moving-data-between-deployments)）。

</details>

## 集成

面向编码 Agent 的 MCP，TypeScript、Python 和 Go SDK，CLI，以及 TypeScript 和 Python Agent 框架的适配器。

<details><summary>客户端、SDK、框架与示例</summary>

| 类别 | 包含内容 |
|---|---|
| Agent 客户端 | `/mcp` 处的 MCP 服务，面向 Claude Code、Codex、Cursor、Windsurf、VS Code、Claude Desktop 和 DeepSeek Harness（自 0.11.5 起） 的配置与安装器（[integrations/mcp](integrations/mcp/)），以及包含 skills 和 hooks 的 Agent 插件（[mirabase/skills](https://github.com/mirabase/skills)） |
| SDK | TypeScript（`@mirabase/sdk`）、Python（`mirabase`）、Go，以及用于挂载和同步 Space 的 Go CLI（[docs/sdks.md](docs/sdks.md#cli)） |
| TypeScript 框架 | Vercel AI SDK、LangChain.js、LangGraph.js、OpenAI Agents SDK、Mastra |
| Python 框架 | LangChain、LangGraph、LlamaIndex、OpenAI Agents SDK、CrewAI、Google ADK |
| 示例 | 与文件对话、分支审阅、按用户隔离的记忆、研究助手、编码 Agent 记忆（[examples](examples/README.md)） |

从本地源码构建 SDK 和 CLI 的步骤见 [docs/sdks.md](docs/sdks.md)，框架适配器见 [integrations/README.md](integrations/README.md)。

</details>

<details><summary>安装 CLI</summary>

`mirabase` CLI 可以挂载和同步 Space，`mirabase web` 则在本机提供控制台（[docs/sdks.md](docs/sdks.md#cli)）。`mirabase sync` 和挂载写入的是分支：用 `mirabase branch merge` 合并分支之后，main 和 main 上的检索才看得到这些改动。在 macOS 和 Linux 上可用 Homebrew 或 npm 安装：

```bash
brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase
npm install -g @mirabase/cli
```

也可以从 [GitHub 发布页](https://github.com/mirabase/mirabase/releases)下载对应平台的压缩包。

</details>

## 扩展 Mirabase

可以通过 API、MCP 服务、skills、变更流与 Webhook，或插件（模型服务商、文件解析器或处理钩子）来扩展 Mirabase。如果要修改代码本身，或者添加 skill、模型服务商、MCP 工具、文件解析器或处理钩子，请从 [docs/develop.md](docs/develop.md) 开始。

<details><summary>扩展方式与示例</summary>

Mirabase 可以通过以下方式扩展：HTTP API（`/v2`，接口描述见 `GET /v2/openapi.yaml`，面向 Agent 的说明见 `GET /llms.txt`）、MCP 服务（`/mcp`，支持工具集过滤，`/mcp/lean` 提供更精简的接口面）、存放在 Space 中的 skills、Claude Code 插件（[mirabase/skills](https://github.com/mirabase/skills)，配置见 [docs/mcp.md](docs/mcp.md#claude-code)）、变更流与 Webhook，以及模型服务商插件（[docs/providers.md](docs/providers.md)）、文件解析器插件和处理钩子插件。具体做法和目前还不能扩展的部分见 [docs/architecture.md](docs/architecture.md#extending-mirabase)。

</details>

## 路线图与功能请求

[工程总览](https://mirabase.io/zh/roadmap/overview)列出每个组件的代码位置、指南和后续计划。接下来做什么，欢迎告诉我们。公开路线图 [mirabase.io/zh/roadmap](https://mirabase.io/zh/roadmap) 列出正在进行和已经计划的工作。那里的投票功能即将开放，在此之前，请在 [Discussions > Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas) 中为想法点赞或发起新想法。已经确定的方向见 [docs/roadmap.md](docs/roadmap.md)。

<details><summary>提交功能请求或提出变更</summary>

- **提交功能请求：** 新建一个[功能请求](https://github.com/mirabase/mirabase/issues/new?template=feature_request.yml)，先写你想解决的问题，再写希望 Mirabase 怎么做。
- **仍是开放性问题？** 在 [Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas) 发起讨论。
- 公开 API 或数据模型的变更走 [GOVERNANCE.md](GOVERNANCE.md) 中的 `rfc` 流程。

</details>

## 参与贡献

欢迎提交 Pull Request：请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。

<details><summary>贡献如何审核，以及从哪里开始</summary>

欢迎提交 Pull Request。目前，通过审核的 Pull Request 由维护者代为合入，并以 `landed` 标签关闭，你会被记为共同作者（[原因](CONTRIBUTING.md#how-approved-pull-requests-reach-main-for-now)）。[CONTRIBUTING.md](CONTRIBUTING.md) 说明了[最需要帮助的方向](CONTRIBUTING.md#where-help-is-most-wanted)、不接受哪些改动、开发环境配置、测试运行方式及变更审阅流程。issue 和 Pull Request 多久能得到回复，见 [triage.md](docs/community/triage.md)。如果你使用 Claude Code 或 Codex，它会自动读取 [AGENTS.md](AGENTS.md)：直接说明你要实现的功能，它就会按照本仓库的目录结构、命令和规范开始工作。

</details>

## 社区

- 提问、想法与作品展示：[Discussions](https://github.com/mirabase/mirabase/discussions)
- 缺陷报告与功能请求：[Issues](https://github.com/mirabase/mirabase/issues)
- 安全漏洞报告：请见 [SECURITY.md](SECURITY.md)，切勿提交公开 Issue。存储内容可能对 Agent 造成哪些影响，见 [docs/security-model.md](docs/security-model.md)
- mirabase.io 与控制台的设计变量、组件和设计指南：[mirabase/design-system](https://github.com/mirabase/design-system)
- 参与贡献：[CONTRIBUTING.md](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [治理说明](GOVERNANCE.md)
- 如果 Mirabase 对你有用，欢迎为仓库加星标（star），这有助于更多人发现它

<a href="https://star-history.com/#mirabase/mirabase&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date&theme=dark">
    <img alt="mirabase/mirabase 的 GitHub 星标数随时间的变化" src="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date" width="600">
  </picture>
</a>

## 许可证

本项目采用 [Apache License 2.0](LICENSE) 许可协议，另请查阅 [NOTICE](NOTICE)。该许可证不涵盖 Mirabase 名称与标识，详情见 [TRADEMARKS.md](TRADEMARKS.md)。
