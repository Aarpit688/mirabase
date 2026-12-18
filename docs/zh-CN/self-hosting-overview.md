---
site: self-hosting
description: "在自己的机器或服务器上运行开源引擎（Apache-2.0）：启动、选择部署方式、连接模型，并让 SDK、CLI 和 Agent 连接到它。"
---

# 自部署

Mirabase 引擎以 Apache-2.0 许可开源，代码在 [github.com/mirabase/mirabase](https://github.com/mirabase/mirabase)。Mirabase Cloud 运行的是同一个引擎和 API，本文档其他页面的示例使用它的地址 `https://api.mirabase.io`。本页说明在自己的服务器上有哪些不同，详细内容见仓库中的文档。

<a id="before"></a>
## 准备工作

- Git。
- Docker Engine 20.10 及以上版本和 Compose 2.24 及以上版本（macOS 上可用 Docker Desktop、OrbStack 或 Colima，Linux 上用 `docker-ce` 和 `docker-compose-plugin`），至少 6 GiB 内存和 12 GB 可用磁盘空间。
- 兼容 Bash 的 shell。Windows 上使用 WSL 2 并启用 Docker Desktop 集成：入门环境有一份外部报告，维护者和 CI 都没有运行过，见 README 中 [Deploy](../../README.md#deploy) 一节的平台支持表。
- `curl`；创建 Key 的命令还需要 `jq`。
- 不需要模型 API Key：入门环境自带一个小型本地向量模型，不预设回答模型。`./scripts/self-host.sh doctor --starter` 会检查以上各项，完整列表见 [What you need](../self-hosting.md#what-you-need)。

<a id="start"></a>
## 启动入门环境

克隆仓库，启动引擎和数据库，再把 API 地址和 Key 载入当前 shell：

<!-- code: 启动并运行演示 -->

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
docker compose -f compose.quickstart.yml up -d --wait
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"

# A write, an edit, the diff, and a search; with a model connected, also memories and a cited answer:
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

- 第一次启动会拉取已发布的引擎镜像（约 600 MB：网络快时约一分钟，网络慢时更久），并下载一次向量模型（610 MiB）；之后的启动只需几秒。要运行从仓库构建的引擎，设置 `MIRABASE_IMAGE=mirabase-engine:local` 并在 `up` 命令后加 `--build`，构建需要 6 到 15 分钟。仓库的安装脚本可以用一条命令代替克隆和启动，见 [README](../../README.md#quickstart)。
- `eval` 那一行设置 `MIRABASE_API_URL`（`http://127.0.0.1:4010`）和 `MIRABASE_API_KEY`。这个 Key 是根 Key，可以做任何事，包括签发 Key，只在自己的 shell 中使用。
- 入门环境用于试用，不适合存放正式数据：它使用固定的数据库密码和明文 HTTP，只监听 `127.0.0.1`。见 [Starter](../self-hosting.md#starter)。

<a id="console"></a>
## 连接 Agent 并打开控制台

在仓库目录中为 Agent 签发专用 Key，并在浏览器中打开控制台：

<!-- code: 连接 Agent 并打开控制台 -->

```bash
./scripts/self-host.sh agent --starter     # the agent's own key for one Space, and the MCP lines for your client
./scripts/self-host.sh console --starter   # the console at http://127.0.0.1:4011 (needs the CLI, below)
```

- `agent` 为 Agent 创建主体，把它加为一个 Space 的成员，并签发一个只限该 Space 的 Key。Key 保存在 `~/.config/mirabase/agent.env`，仅本人可读，不会打印出来。`--read-only` 签发只读 Key，`--space ext:<仓库名>` 为 Agent 创建独立的 Space，`--name` 用于连接更多 Agent。在单机部署上去掉 `--starter`。
- `console` 用部署的地址和根 Key 运行 `mirabase web --open`。请先安装 CLI：`brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` 或 `npm install -g @mirabase/cli`。不在仓库目录中时，在已设置 `MIRABASE_API_URL` 和 `MIRABASE_API_KEY` 的 shell 中运行 `mirabase web --open`，打开的是同一个控制台。
- 本地控制台具备 Mirabase Cloud 的各项管理页面：**已连接的 Agent**（列出每个 Agent 的 Space、在各 Space 中的角色和写入方式及其 Key；可设为只读、要求审阅写入、添加或移除 Space、断开连接，或连接新的 Agent）、**API Key**（每个 Key 的权限，以及限定的 Space 和元数据范围）、**Spaces** 及其访问权限、**成员**和**审阅**，以及文件库、知识、记忆、上下文、用量、请求日志和处理队列。只有登录和计费仅在 Mirabase Cloud 上提供。见 [The console](../sdks.md#the-console) 和 [See and change what an agent reaches](../mcp.md#see-and-change-what-an-agent-reaches)。
- 页面取决于控制台使用的 Key。使用根 Key 时显示全部页面；使用 Agent 的 Key 或只限部分 Space 的 Key 时，控制台不显示签发 Key 和修改访问权限的页面，因为引擎会拒绝这些请求。

<a id="deploy"></a>
## 选择部署方式

<!-- table: 部署方式 -->
| 方式 | 适用场景 | 说明 |
| --- | --- | --- |
| 入门环境（`compose.quickstart.yml`） | 在一台机器上试用，不需要 Key | [Starter](../self-hosting.md#starter) |
| Docker Compose（单机） | 在一台服务器上正式运行：PostgreSQL、Qdrant、SeaweedFS（兼容 S3）、向量模型和引擎 | [Docker Compose](../self-hosting.md#docker-compose-one-machine) |
| Kubernetes（Helm chart） | 在集群中运行 | [Kubernetes](../self-hosting.md#kubernetes) |
| AWS | 用仓库中的模板部署到自己的 AWS 账户 | [AWS](../self-hosting.md#aws) |

<a id="models"></a>
## 连接模型

按语义检索不需要 Key：入门环境和单机部署在 CPU 上运行一个小型向量模型（Qwen3-Embedding-0.6B，1024 维）。带引用的回答、记忆和摘要需要语言模型；未连接时，入门环境和单机部署的回答请求都返回 503 `answer_not_configured`，也不生成记忆。文件、版本和检索不受影响。

<!-- code: 一条命令配置模型 -->

```bash
export OPENAI_API_KEY=...   # or ANTHROPIC_API_KEY, GEMINI_API_KEY, DASHSCOPE_API_KEY, OPENROUTER_API_KEY,
                            # MISTRAL_API_KEY, GROQ_API_KEY, DEEPSEEK_API_KEY; skip this line for Ollama or LM Studio
./scripts/setup-models.sh   # writes the settings, restarts the engine, and checks each model with a live call
```

- `./scripts/setup-models.sh` 在 shell 中查找供应商 Key，或查找本机的 Ollama 或 LM Studio 服务，先显示要写入的设置并征得确认，然后重启引擎并逐个调用模型检查。`--check` 只运行检查。
- 使用本机硬件上的模型：`./scripts/setup-models.sh --provider ollama` 或 `--provider lmstudio`。脚本同时设置 `LLM_MAX_INFLIGHT`，即模型服务能同时处理的请求数。见 [Use a local model](../local-models.md)。
- 其他兼容 OpenAI 的服务：`./scripts/setup-models.sh --provider custom --llm-base-url URL --llm-model NAME --llm-api-key-env VAR`，或手动设置 `LLM_BASE_URL`、`LLM_MODEL`、`LLM_API_KEY` 和 `LLM_PROTOCOL`（`openai`、`anthropic` 或 `gemini`），见 [Models](../configuration.md#models)。
- 内置适配器支持兼容 OpenAI 的服务（包括 Ollama 和 llama.cpp）、Anthropic、Gemini、TEI、DashScope 和 Jina。只有这些都不支持的服务才需要编写[供应商插件](https://mirabase.io/zh/developers/build#provider-plugins)，见 [docs/providers.md](../providers.md)。
- DashScope 预设只调用新加坡（国际）地域。使用中国内地地域的 Key 时，把预设指向内地端点，并关闭 OCR 和转写：`./scripts/setup-models.sh --provider dashscope --llm-base-url https://dashscope.aliyuncs.com/compatible-mode/v1 --ocr off --transcription off`。见 [DashScope keys from mainland China](../configuration.md#dashscope-keys-from-mainland-china)。
- 在写入正式数据之前选定向量模型。更换后，后台会重新嵌入全部内容，完成之前按语义检索找不到旧文件；向量维度不同（不是 1024）时还要设置 `MIRABASE_EMBED_DIM`，见 [Changing the embedding model](../providers.md#embedding)。
- 更换语言模型不会重做已有的记忆：新模型只用于此后写入或修改的文件，重新处理内容未变的文件会保留原有记忆。替身模型（`./scripts/setup-models.sh --provider stand-in`）生成的记忆（每个文件每句一条）也是如此。要在入门环境中从头开始，运行 `docker compose -f compose.quickstart.yml down -v && docker compose -f compose.quickstart.yml up -d --wait`，这会删除其中的文件和 Key。

<a id="reasoning"></a>
### 会先推理的模型

默认先推理的模型可能把输出额度用在推理上而不返回正文，摘要和记忆这类后台步骤会因此记录 `empty completion` 并重试。可以为它们关闭或降低推理：在接受 `reasoning_effort` 的 `openai` 协议服务上设置 `LLM_REASONING_EFFORT=low`（或 `none`），在 DashScope 上设置 `MIRABASE_SIDE_LLM_ENABLE_THINKING=off`。也可以让后台步骤使用不推理的模型（写在 `LLM_*` 中），把推理模型只用于回答（写在 `LLM_ANSWER_*` 中），见 [Generation models by role](../providers.md#generation-models-by-role)。

<a id="clients"></a>
## 让客户端连接你的服务器

SDK、CLI、MCP 安装程序和 Claude Code 插件默认连接 Mirabase Cloud。用 `MIRABASE_API_URL` 指定你的服务器：入门环境、单机部署和直接运行镜像时都是 `http://127.0.0.1:4010`。

<!-- code: 连接自部署的引擎 -->

```bash
export MIRABASE_API_URL="http://127.0.0.1:4010"
export MIRABASE_API_KEY="$AGENT_KEY"   # an agent key your server issued, not the root key

mirabase ls / --space default                                          # the CLI
npx @mirabase/mcp install --api-url "$MIRABASE_API_URL" --key-env AGENT_KEY   # MCP in your agent hosts (Node.js 22 or newer)
```

- 为每个 Agent 使用你的服务器签发的专用 Key，只授予它需要的权限，不要使用根 Key。命令见 [Give the agent its own key](../mcp.md#give-the-agent-its-own-key)，对应的接口见 [为 Agent 配置权限](https://mirabase.io/zh/developers/permissions#agents)。
- 自部署的引擎只接受 API Key。MCP 客户端在请求头中发送 Key；开源引擎不提供 MCP 登录（OAuth）。
- 本文档的示例使用 `https://api.mirabase.io`，换成你的服务器地址即可。运行中的服务器用 `GET /v2/openapi.yaml` 描述自己的 API，可能比本文档的参考更新，见 [版本](https://mirabase.io/zh/developers/conventions#versioning)。
- 注册、登录和计费只在 Mirabase Cloud 上提供，自部署的服务器对这些接口返回 `404`。控制台用 `mirabase web` 在本机运行（[连接 Agent 并打开控制台](#console)），见 [editions.md](../editions.md)。

<a id="move"></a>
## 在 Mirabase Cloud 和自部署之间迁移

Space 导出可以在两种部署之间双向迁移文件：每个文件按路径迁移最新版本，见 [导出和导入](https://mirabase.io/zh/developers/sync#export)。通过 ingest 写入的对话和文本、记忆、版本历史和文件元数据不会迁移，导入后会从文件重新提炼记忆。

> [!NOTE]
> 在一台机器上从入门环境换到单机部署，也是通过导出和导入迁移文件，见 [From the starter to the one-machine stack](../self-hosting.md#from-the-starter-to-the-one-machine-stack)。

<a id="next"></a>
## 下一步

- 仓库中的 [docs/self-hosting.md](../self-hosting.md)：部署、备份、升级和扩容。
- [命令行工具（CLI）](https://mirabase.io/zh/developers/cli)：安装 `mirabase` 命令并连接你的服务器。
- [连接 Agent（MCP）](https://mirabase.io/zh/developers/agents)：MCP 客户端的配置。
