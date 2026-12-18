<p align="center"><img src="docs/assets/brand/mirabase-banner-dark.webp" alt="Mirabase" width="600"></p>

<p align="center"><img alt="Mirabase コンソールのメモリグラフ。まずマップ全体を表示し、ポインタがメモリ「The Tern launch is on March 18.」に移ると、その 3 つのソースファイルがハイライトされます。ビューがその周辺にズームインし、ソースファイルの一覧を表示するカードが開き、最後にマップ全体までズームアウトします。" src="docs/assets/films/console-graph.gif" width="820"></p>
<p align="center"><sub>ローカルのコンソール（<code>mirabase web</code>）のメモリグラフ。サンプルデータは架空のチームのものです。</sub></p>

<!-- badges:start -->
<p align="center">
  <a href="https://github.com/mirabase/mirabase/releases/latest"><img src="https://img.shields.io/github/v/release/mirabase/mirabase" alt="最新リリース"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/ci.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL · main"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/mirabase/mirabase"><img src="https://api.scorecard.dev/projects/github.com/mirabase/mirabase/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache-2.0"></a>
  <a href="https://github.com/mirabase/mirabase"><img src="https://img.shields.io/github/stars/mirabase/mirabase" alt="GitHub stars"></a>
</p>

<details><summary>パッケージ、エージェントの接続、ビルド状況、コミュニティ</summary>

<p align="center">
  <strong>CLI、SDK、API</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/v/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli"></a>
  <a href="https://github.com/mirabase/homebrew-tap"><img src="https://img.shields.io/badge/Homebrew-CLI-FBB040.svg" alt="Homebrew mirabase/tap/mirabase"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/v/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/v/mirabase?label=PyPI%20SDK" alt="PyPI mirabase"></a>
  <a href="https://pkg.go.dev/github.com/mirabase/mirabase/sdk-go"><img src="https://pkg.go.dev/badge/github.com/mirabase/mirabase/sdk-go.svg" alt="Go SDK · pkg.go.dev"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/schema/tsp-output/developer/openapi.public.yaml"><img src="https://img.shields.io/badge/OpenAPI-3.1-6BA539.svg" alt="OpenAPI 3.1"></a>
</p>

<p align="center">
  <strong>ダウンロード数とイメージの取得回数</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/dm/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli downloads per month"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/dm/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk downloads per month"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/dm/mirabase?label=PyPI%20SDK" alt="PyPI mirabase downloads per month"></a>
  <a href="https://github.com/mirabase/mirabase/releases"><img src="https://img.shields.io/github/downloads/mirabase/mirabase/total?label=GitHub%20releases" alt="GitHub release asset downloads"></a>
  <a href="https://hub.docker.com/r/mirabase/mirabase-engine"><img src="https://img.shields.io/docker/pulls/mirabase/mirabase-engine?label=Docker%20Hub" alt="Docker Hub pulls · mirabase/mirabase-engine"></a>
</p>

<p align="center">
  <strong>デプロイとリリースの検証</strong><br>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/mirabase-engine"><img src="https://img.shields.io/badge/GHCR-engine-2563EB.svg" alt="ghcr.io/mirabase/mirabase-engine"></a>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/charts%2Fmirabase"><img src="https://img.shields.io/badge/Helm-OCI%20chart-0F1689.svg" alt="oci://ghcr.io/mirabase/charts/mirabase"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/docs/self-hosting.md#verify-a-release"><img src="https://img.shields.io/badge/Sigstore-verify-246BCE.svg" alt="リリースの署名を検証"></a>
  <a href="https://www.npmjs.com/package/@mirabase/migrate"><img src="https://img.shields.io/npm/v/@mirabase/migrate?label=npm%20migrate" alt="npm @mirabase/migrate"></a>
</p>

<p align="center">
  <strong>TypeScript 向けの連携パッケージ（npm）</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/langchain"><img src="https://img.shields.io/npm/v/@mirabase/langchain?label=LangChain" alt="npm @mirabase/langchain"></a>
  <a href="https://www.npmjs.com/package/@mirabase/langgraph"><img src="https://img.shields.io/npm/v/@mirabase/langgraph?label=LangGraph" alt="npm @mirabase/langgraph"></a>
  <a href="https://www.npmjs.com/package/@mirabase/mastra"><img src="https://img.shields.io/npm/v/@mirabase/mastra?label=Mastra" alt="npm @mirabase/mastra"></a>
  <a href="https://www.npmjs.com/package/@mirabase/openai-agents"><img src="https://img.shields.io/npm/v/@mirabase/openai-agents?label=OpenAI%20Agents" alt="npm @mirabase/openai-agents"></a>
  <a href="https://www.npmjs.com/package/@mirabase/vercel-ai"><img src="https://img.shields.io/npm/v/@mirabase/vercel-ai?label=Vercel%20AI%20SDK" alt="npm @mirabase/vercel-ai"></a>
</p>

<p align="center">
  <strong>Python 向けの連携パッケージ（PyPI）</strong><br>
  <a href="https://pypi.org/project/mirabase-langchain/"><img src="https://img.shields.io/pypi/v/mirabase-langchain?label=LangChain" alt="PyPI mirabase-langchain"></a>
  <a href="https://pypi.org/project/mirabase-langgraph/"><img src="https://img.shields.io/pypi/v/mirabase-langgraph?label=LangGraph" alt="PyPI mirabase-langgraph"></a>
  <a href="https://pypi.org/project/mirabase-crewai/"><img src="https://img.shields.io/pypi/v/mirabase-crewai?label=CrewAI" alt="PyPI mirabase-crewai"></a>
  <a href="https://pypi.org/project/mirabase-llamaindex/"><img src="https://img.shields.io/pypi/v/mirabase-llamaindex?label=LlamaIndex" alt="PyPI mirabase-llamaindex"></a>
  <a href="https://pypi.org/project/mirabase-openai-agents/"><img src="https://img.shields.io/pypi/v/mirabase-openai-agents?label=OpenAI%20Agents" alt="PyPI mirabase-openai-agents"></a>
</p>

<p align="center">
  <strong>MCP サーバーとエージェント用ツール</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/mcp"><img src="https://img.shields.io/npm/v/@mirabase/mcp?label=npm%20MCP" alt="npm @mirabase/mcp"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/server.json"><img src="https://img.shields.io/badge/MCP-server.json-30363D.svg" alt="MCP · io.github.mirabase/mirabase"></a>
  <a href="https://github.com/mirabase/skills"><img src="https://img.shields.io/badge/agent%20skills-mirabase%2Fskills-111111.svg" alt="Agent skills: mirabase/skills"></a>
  <a href="https://glama.ai/mcp/servers/mirabase/mirabase"><img src="https://glama.ai/mcp/servers/mirabase/mirabase/badges/score.svg" alt="Mirabase MCP server – quality and maintenance score on Glama"></a>
  <a href="https://mcptry.com/servers/io.github.mirabase/mirabase"><img src="https://mcptry.com/badge/io.github.mirabase/mirabase" alt="mcptry"></a>
  <a href="https://www.tensorblock.co/mcp/servers/github-mirabase-mirabase-9d96dd51"><img src="https://mcp-index.tensorblock.co/v1/servers/github-mirabase-mirabase-9d96dd51/badge.svg" alt="TensorBlock MCP Index"></a>
</p>

<p align="center">
  <strong>Mirabase Cloud に接続</strong><br>
  <a href="https://cursor.com/en/install-mcp?name=mirabase&amp;config=eyJ1cmwiOiJodHRwczovL2FwaS5taXJhYmFzZS5pby9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="Cursor に Mirabase を追加"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=mirabase&amp;config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A//api.mirabase.io/mcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP_server-0098FF?logo=visualstudiocode&amp;logoColor=white" alt="VS Code に Mirabase をインストール"></a>
</p>

<p align="center">
  <strong>ビルドとコントリビューション</strong><br>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml/badge.svg?branch=main" alt="Image cold build · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml/badge.svg?branch=main" alt="Helm chart on kind · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml/badge.svg?branch=main" alt="Homebrew · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/dco.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/dco.yml/badge.svg?event=pull_request" alt="DCO · pull requests"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/CONTRIBUTING.md#commits"><img src="https://img.shields.io/badge/DCO-git%20commit%20--s-238636.svg" alt="Developer Certificate of Origin · git commit -s"></a>
</p>

<p align="center">
  <strong>コミュニティ</strong><br>
  <a href="https://github.com/mirabase/mirabase/graphs/contributors"><img src="https://img.shields.io/github/contributors/mirabase/mirabase" alt="貢献者"></a>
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

<p align="center"><a href="https://mirabase.io">ウェブサイト</a> · <a href="https://mirabase.io/developers">ドキュメント</a> · <a href="https://mirabase.io/roadmap">ロードマップ</a> · <a href="https://mirabase.io/roadmap/overview">エンジニアリング概要</a></p>

**Mirabase は、エージェントにより良いコンテキストを与えるために必要なすべてを備えたオープンソースエンジンです。バージョン管理されたファイルシステム、ナレッジベース、長期メモリ、そして Context Compiler を 1 つのエンジンで提供します。**

**課題：コンテキストの断片化。** エージェントのコンテキストはファイル、ナレッジ、メモリに分散し、作業を分担する複数のエージェント間にも散らばっています。それぞれが別々のストアに置かれ、次第に古くなっていきます。Mirabase はエージェントの外側でコンテキストを一元管理します。ファイル、ナレッジ、メモリを同じデータ上に構築し、Claude Code、Codex、その他の MCP クライアントが同じ Space を読み書きします。エージェントを切り替えたり作業を引き継いだりしても、次のエージェントは同じファイル、ナレッジ、メモリから作業を始めます。

- **バージョン管理されたファイル。** エージェントは REST または MCP でファイルと会話を書き込みます。変更のたびに、比較や巻き戻しができるバージョンが作られます。
- **抽出されたナレッジ。** 各バージョンは解析されてインデックス化されるため、書き込んだ直後から意味で検索できます。
- **来歴付きメモリ。** ファイルと会話から抽出されたメモリは根拠となるバージョンと文を引用し、ファイルが変わると追従して更新されます。直接書き込むメモリにはソースを付けられます。
- **コンテキストコンパイラ。** 1 回の呼び出しで、タスクに必要な文章とメモリを出典付きでトークン予算内に収めて返します。LoCoMo のテストでは、会話全体を送る場合と比べて入力トークン数が 82% 少なく、正解率はその 96% でした（[ベンチマーク](#ベンチマーク)）。

<img alt="動画：「Memory and」と「for agents.」の間の青い単語が files、versions、branches、permissions、Spaces、knowledge と順に切り替わり、最後に more で止まります。続いて、4 つの見出しに合わせてアーキテクチャ図の各部分が順に点灯します。Files first（バージョン管理されたファイル）、Indexed history（抽出されたナレッジ）、Cited memory（来歴付きメモリ）、Compiled to fit（コンテキストコンパイラ）の順です。コンパイラから「Your agent or app」に戻る矢印は、タスクごとにトークン予算内のコンテキストパックが 1 つ返され、すべての項目に出典が付くことを示します。最後に「Optimal context for your agents.」と mirabase.io が表示されます。" src="docs/assets/films/00-layers-compiler.gif" width="820">

## クイックスタート

Mirabase を動かす場所を選び、エージェントかコードを接続します。

**Mem0、Zep、Letta、Hindsight をお使いですか？** [コマンド 1 つでデータを移行できます](#migrate)。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/quickstart-flow-ja-dark.svg">
  <img alt="Mirabase をどこで動かす？ 自分のマシン（Docker） → ローカルのスターター: Claude Code または Codex に セットアップを任せる / インストーラーを実行する → メモリと回答のためにモデルを設定 （プロバイダーのキーまたは Ollama） → MCP でエージェントを接続、 または SDK・CLI・REST API を使う. サーバーを運用しない → Mirabase Cloud: console.mirabase.io にログインし API キーを作成する → MCP でエージェントを接続、 または SDK・CLI・REST API を使う." src="docs/assets/quickstart-flow-ja-light.svg" width="560">
</picture>

| | セルフホスト | Mirabase Cloud |
| --- | --- | --- |
| 始め方 | [エージェントにセットアップを任せる](#エージェントにセットアップを任せる)か、[インストーラーを実行する](#インストーラーを実行する) | [GitHub またはメールでログイン](https://console.mirabase.io)し、API キーを作成する（[詳細](#mirabase-cloud-を使う)） |
| 必要なもの | メモリ 6 GiB と空きディスク 12 GB を使える Docker | GitHub アカウントまたはメールアドレス |
| モデル | 検索はすぐに使えます。メモリの抽出と回答には、自分で設定するモデル（プロバイダーのキーまたは Ollama）が必要です | 含まれています |
| API のアドレス | `http://127.0.0.1:4010` | `https://api.mirabase.io` |
| 向いている用途 | 自分のマシンで Mirabase を試す。本番のデータは[デプロイ](#デプロイ)を参照 | サーバーを運用せずに Mirabase を使う |

### エージェントにセットアップを任せる

空のディレクトリでコーディングエージェントを開き、次のプロンプトを貼り付けてください。シェルコマンドを実行できるエージェントならどれでも使えます（Claude Code、Codex、Cursor、Gemini CLI など）。

```text
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git を実行して
新しい mirabase ディレクトリに移動し、
AGENTS.md を読んでください。その中の "If you were asked to set Mirabase up for someone"
セクションの手順に従って、このマシンに Mirabase をセットアップしてください。前提条件を確認し、
Docker Compose でスタータースタックを起動し、デモを実行して、API URL とキーを読み込みます。
その後、どの MCP クライアントを使っているかと、エージェントに読み取りのみを許可するか書き込みも
許可するかを尋ねてください。docs/mcp.md に従い、default Space に対してそのアクセス権限を持つ
専用 API キーを作成し、そのキーで私のクライアントをローカルの MCP サーバーに接続してください。
私がツールのみを求めない限り、そのクライアントに mirabase/skills の公式スキルもインストールして
ください。読み取り専用キーの場合は、会話の保存をオフにしてください。
その後、クライアントのサーバー一覧に MCP サーバーが表示されることを確認してください。ルートキーは決して
クライアント設定に含めず、キーの全文は出力しないでください。
各ステップを説明し、コマンドが失敗した場合は停止して理由を説明してください。
```

エージェントは MCP クライアント用に、権限を絞った別のキーを作成します。クライアントに Mirabase が表示されるのは再起動後です。クライアントを終了して開き直すか、新しいセッションを開始してください。

<a id="migrate"></a>
### Mem0、Zep、Letta、Hindsight から移行する

データはそのまま持ってこられます。コマンド 1 つでディスク上のエクスポートを読み込み、インポートされる内容を正確に表示します。書き込むには `--apply` を付けます。移行元のサービスには一切アクセスせず、その認証情報も不要です。再実行しても同じものが二重に書き込まれることはありません。

```bash
npx @mirabase/migrate mem0 memories.json           # すべてのメモリ。ユーザーまたはエージェントごとに整理
npx @mirabase/migrate zep thread.json edges.json   # 会話とその時刻、現在も有効な事実
npx @mirabase/migrate letta agent.af               # メモリブロックはファイルに。会話とアーカイブのパッセージも
npx @mirabase/migrate hindsight bank.zip           # 各ドキュメントの原文。バンクごとに整理
```

Mirabase では、データは単なるメモリの一覧ではなくなります。ドキュメントと会話はバージョン管理されたファイルになり、そこから抽出されるメモリには、根拠となるファイルのバージョンと文が必ず記録され、ファイルが変わればメモリも追従します。Node.js 22 以降が必要です。Hindsight のインポートは次のリリースに含まれます。[移行元ごとに引き継がれる内容とインポートの再開方法](integrations/migrate/)、または[ドキュメント](https://mirabase.io/developers/integrations)をご覧ください。

### インストーラーを実行する

```bash
curl -fsSL https://raw.githubusercontent.com/mirabase/mirabase/main/scripts/install.sh | sh
```

インストーラーは最新リリースを `./mirabase` にダウンロードし、公開済みのエンジンイメージを取得して、スターター（エンジン、データベース、小さな埋め込みモデル）を起動します。`sudo` は使いません。プロバイダーのキーか Ollama が見つかった場合は、どのモデルを使うかを尋ねます。見つからない場合は何も選びません。先にスクリプトを読みたい場合は [`scripts/install.sh`](scripts/install.sh) を開いてください。

最後に、次に実行するコマンドを表示します。これらのコマンドは API URL とキーをシェルに読み込み、続いてデモ（書き込み、編集、差分、検索）を実行します。

```bash
cd mirabase
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

初回起動時にはエンジンイメージを取得し（約 600 MB：高速な回線なら約 1 分、遅い回線ではそれ以上）、小さな埋め込みモデル（610 MiB）を一度だけダウンロードするので、キーなしで意味による検索ができます。2 回目以降の起動は数秒です。インストーラーは何かをダウンロードする前に Docker、ポート、空きディスクを確認します。起動に失敗した場合は `./scripts/self-host.sh doctor --starter` を実行し、原因と対処を示します。対処したらインストーラーを再実行してください。ダウンロード済みのものはそのまま使われます。

エンジンイメージは Docker Hub にもあります：[`mirabase/mirabase-engine`](https://hub.docker.com/r/mirabase/mirabase-engine)。ただしリリースノートに「Also on Docker Hub」とあるリリースだけなので、ghcr.io より 1 リリース遅れていることがあります。そこにある最新バージョンでスターターを起動するには、`mirabase` ディレクトリで次を実行してください。

```bash
echo 'MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4' >> .env
docker compose -f compose.quickstart.yml up -d --wait
```

続いて、`mirabase` ディレクトリでエージェントを接続し、コンソールを開きます。

```bash
./scripts/self-host.sh agent --starter     # エージェント専用の 1 つの Space 用キーと、クライアント用の MCP 設定行
./scripts/self-host.sh console --starter   # ブラウザでコンソールを開く（CLI が必要、下記参照）
```

`agent` はキーを自分だけが読める `~/.config/mirabase/agent.env` に保存し、画面には表示しません。`--read-only` は読み取り専用のキーを発行し、`--space ext:<リポジトリ名>` はエージェント専用の Space を作り、`--name` で別のエージェントを接続します。コンソールには、各エージェントとその Space、キーが表示されます。

> [!IMPORTANT]
> **言語モデルはあらかじめ選ばれていません。** スターター（エージェントまたはインストーラーでセットアップしたもの）はファイルを保存してバージョン管理し、小さなローカル埋め込みモデルで意味による検索を行います。プロバイダーのキーを export するか Ollama を起動し、そのうえで `./scripts/setup-models.sh` を実行するまでは、回答のリクエストには `503 answer_not_configured` が返り、メモリは抽出されません（下の**メモリと回答のためのモデル設定**）。
>
> **スターターは Mirabase を試すためのもので、実データ用ではありません。** データベースのパスワードは固定で、通信は平文の HTTP です。`127.0.0.1` のままで使い、実データには[単一マシン構成](docs/self-hosting.md#docker-compose-one-machine)を使ってください。`env` の行が出力する `MIRABASE_API_KEY` はルートキーです。エージェントには決して渡さず、そのシェルからコーディングエージェントを起動しないでください。

### 1つのコンテナで実行する

コマンド1つで Mirabase を試す場合、[`mirabase/mirabase`](https://hub.docker.com/r/mirabase/mirabase) イメージを使うと、エンジン、PostgreSQL、小型の埋め込みモデルを1つのコンテナで実行できます。

```bash
docker run -d --name mirabase -p 127.0.0.1:4010:4010 -v mirabase-data:/var/lib/mirabase mirabase/mirabase:0.11.3
docker logs -f mirabase                                               # "Mirabase is ready" が表示されたら Ctrl-C
docker exec mirabase node /app/dist/starter/main.js demo
eval "$(docker exec mirabase /opt/mirabase/all-in-one/start.sh env)"  # API URL とキーを読み込む
```

`0.11.3` は Docker Hub にある最新の all-in-one イメージです。リリース 0.11.4 には all-in-one イメージがありません。イメージを公開したリリースはリリースノート（「All-in-one image」）でそう伝え、この行はそのバージョンに移ります。

初回起動時に埋め込みモデル（610 MiB）がボリュームにダウンロードされます。デモは `/demo/launch.md` を書き込んで編集し、手順 4 に編集後のバージョンと “We ship the Quokka release on Monday.” が表示されます。言語モデルは接続されていないため、メモリと回答の手順はスキップされ、設定するまでそれらの機能は無効のままです。モデルを使うには、[`docker run` にモデル設定を渡し](docs/self-hosting.md#the-all-in-one-image)、同じボリュームを使い続けます。0.11.3 のデモ末尾にある `setup-models.sh` の案内は Compose 専用です。このイメージは Mirabase の試用向けです。実際のデータを使う場合は、独自の埋め込みサービスと言語モデルを使用し、データベースを個別に実行してください（[デプロイ](#デプロイ)）。

コンテナは `docker stop -t 90 mirabase` で止めます。正常なシャットダウンには 30 秒ほどかかることがあります。Docker 既定の 10 秒ではコンテナが強制終了され（終了コード 137）、次の起動時に PostgreSQL がログからデータベースを復旧します。`docker run` に `--stop-timeout 90` を付けると、すべての `docker stop` に同じ待ち時間が適用されます。データボリュームは残ります。

### Mirabase Cloud を使う

[Mirabase Cloud](https://mirabase.io/?utm_source=github&utm_medium=readme&utm_campaign=oss) は、同じエンジンと API をホスト型サービスとして提供します。[console.mirabase.io](https://console.mirabase.io) に GitHub アカウント、またはメールで届くコードでサインインし、API キーを作成します。MCP クライアントは `https://api.mirabase.io/mcp` に接続します。詳しくは [Mirabase Cloud](#mirabase-cloud) を参照してください。

### エージェントまたはコードを接続する

クライアントはセルフホストのエンジンでも Mirabase Cloud でも使えます。自分のエンジンのアドレスを指定しない場合は Mirabase Cloud に接続します：

| クライアント | コマンド | 必要なもの |
| --- | --- | --- |
| コーディングエージェントの MCP | `npx @mirabase/mcp install` | Node.js 22 以降。Mirabase Cloud では、エージェントを OAuth でサインインさせるか API キーを使うかをインストーラーが尋ねます。自分のエンジンには API キーと `--api-url` を指定（[詳細](docs/mcp.md#all-clients-on-this-machine)） |
| SDK | `npm install @mirabase/sdk` · `pip install mirabase` | `MIRABASE_API_KEY`。自分のエンジンには `MIRABASE_API_URL` も設定（[コードから使う](#コードから使う)） |
| CLI | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` · `npm install -g @mirabase/cli` | macOS または Linux、`MIRABASE_API_KEY`。自分のエンジンには `MIRABASE_API_URL` も設定（[CLI](docs/sdks.md#cli)） |

ファイル、バージョン、メモリをブラウザで見るには、CLI をインストールし、単一マシン構成のチェックアウトで `./scripts/self-host.sh console`（スターターでは `--starter` を付ける）を実行するか、API のアドレスとキーを読み込んだシェルで `mirabase web --open` を実行します（[コンソール](docs/sdks.md#the-console)）。

<details><summary>メモリと回答のためのモデル設定</summary>

プロバイダーのキーを 1 つ export するか（`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`GEMINI_API_KEY` など）、Ollama を起動してから `./scripts/setup-models.sh` を実行します。見つかったモデルを一覧表示し、どれを使うかを尋ね、`.env` を書き込み、エンジンを再起動し、各モデルを実際に呼び出して確認します（[設定ガイド](docs/configuration.md#models)）。

モデルなしで一連の流れを確認するには、`./scripts/setup-models.sh --provider stand-in` で、文をそのまま引用して返す代替モデルを接続します。これは言語モデルではありません。デモと例に使い、自分のファイルには使わないでください。

モデルを接続する前に保存したファイルには、まだメモリがありません（代替モデルが処理したファイルには、コピーされた文がそのまま残ります）。`./scripts/setup-models.sh` で実際のモデルを接続すると、該当するファイルの数を表示し、メモリを抽出するかどうかを尋ねます（`docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js redistill`：ファイルごとにモデルを 1 回呼び出し、バックグラウンドで実行します）。

DashScope のプリセットはシンガポール（国際）リージョンだけを呼び出すため、中国本土（北京）リージョンのキーではそこで `401` が返ります。そのようなキーの設定方法は[設定ガイド](docs/configuration.md#dashscope-keys-from-mainland-china)にあります。

Mirabase が使うモデルとそのうち省略できるもの、何がどこにインストールされるかについては、[モデルとインストールされるもの](docs/models.md)を参照してください。

</details>

<details><summary>インストーラーの実行後に、または手動で MCP クライアントを接続する</summary>

[エージェントにセットアップを任せる](#エージェントにセットアップを任せる)場合は、この手順も自動で行われます。インストーラーの実行後は、`mirabase` ディレクトリでコーディングエージェントを開き、次のプロンプトを貼り付けてください。

```text
AGENTS.md の "If you were asked to set Mirabase up for someone" セクションのステップ 4 と、
docs/mcp.md を読んでください。どの MCP クライアントを使っているかと、エージェントに読み取りのみを
許可するか書き込みも許可するかを尋ね、そのアクセス権限を持つ専用 API キーを作成して、そのキーで
クライアントをローカルの MCP サーバーに接続してください。ルートキーは決してクライアント設定に
含めず、キーの全文は出力しないでください。
```

1 コマンドで設定する場合は、`./scripts/self-host.sh agent --starter`（上記）を実行します。手動で行う場合: エンジンは `$MIRABASE_API_URL/mcp` で MCP エンドポイントを提供しています。ルートキーにはキー発行を含むテナント全体の権限があるため、常駐クライアントには決して設定しないでください。エージェントごとに、必要な Space とフォルダにスコープを絞った専用のキーを発行してください。具体的には、ルートキーでエージェントのプリンシパルを作成し、`actor_id` がそのプリンシパルで、`allowed_space_ids` にその Space を列挙したキーを発行して、エージェントを各 Space のメンバーにします。アクセス権限は、プリンシパルとキーの両方に設定する `grant_capabilities` で決まります。読み取りのみの場合は `knowledge:read` と `viewer` ロール、書き込みには `knowledge:write` と `editor` ロール、回答には `knowledge:answer`、プラグインとプロジェクトメモリには `memory:confirm` を使います。コマンドは [docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key) にあります。Mirabase Cloud では、エージェントのキーをコンソールで作成します。エージェントのキーを `AGENT_KEY` に設定したうえで、使用するクライアントにサーバーを追加します。

**Claude Code**

```bash
claude mcp add --transport http --scope user mirabase "$MIRABASE_API_URL/mcp" \
  --header "Authorization: Bearer $AGENT_KEY"
```

`--scope user` を付けない場合、サーバーはコマンドを実行したディレクトリでのみ使用できます。

**Codex** はキーそのものではなく環境変数名を保存するため、Codex を起動するシェルで `AGENT_KEY` を export してください。以降のシェルでもキーを使うには、[docs/mcp.md](docs/mcp.md#keep-revoke-and-replace-the-key) の説明どおりにキーを保存し、Codex を起動する前に `. ~/.config/mirabase/agent.env` を実行してください。

```bash
codex mcp add mirabase --url "$MIRABASE_API_URL/mcp" --bearer-token-env-var AGENT_KEY
```

Claude Code でセッションをまたぐメモリを使うには、会話を保存する [mirabase/skills](https://github.com/mirabase/skills) プラグインを使います。プラグインは上記の `claude mcp add` の行の代わりに使用し、併用はしないでください（[設定](docs/mcp.md#claude-code)）。同じリポジトリには Codex 向けの `AGENTS.md` セクションもあります。

- **読み込むツールを減らす:** `/mcp?toolsets=core,memory` を使うと core と memory のツールのみが一覧に含まれ、エージェントが接続ごとに読み込むツール定義を約 40% 削減できます（[ベンチマーク](docs/benchmarks.md#mcp-tool-definition-tokens)）。
- **その他のクライアント:** [docs/mcp.md](docs/mcp.md#connect-a-client) には、Cursor、Claude Desktop などその他のクライアントの接続手順と、各クライアントで事前にインストールが必要なものを記載しています。
- **サインインまたは API キー:** Mirabase Cloud は MCP クライアント向けの OAuth サインインに対応しているため、claude.ai や ChatGPT のように URL だけを入力するクライアントも接続でき、その接続をコンソールで承認します。セルフホストのエンジンは API キーのみを受け付け、キーは `Authorization` ヘッダーで送ります（[ホスト型チャットアプリ](docs/mcp.md#hosted-chat-apps)）。

</details>

<details><summary>スターターに必要なもの</summary>

- インストーラーを使う場合は `curl` と `tar`。クローンから始める場合は Git
- Docker Engine 20.10 以降と Compose 2.24 以降（macOS は Docker Desktop、OrbStack、Colima。Linux は `docker-ce` と `docker-compose-plugin`）。Docker にメモリ 6 GiB、空きディスク 12 GB
- Bash 互換シェル（Windows では WSL 2 と Docker Desktop の連携を利用し、WSL 内で WSL の `git` を使ってクローンする。[必要なもの](docs/self-hosting.md#what-you-need)を参照。未テスト）。WSL なしでも、スターターは PowerShell から動かせます。ただし、この README の `git clone`、`eval`、`curl` の行は Bash 用です。代わりに実行するコマンドは [WSL なしの Windows](docs/configuration.md#windows-without-wsl) を参照してください
- [docs/mcp.md](docs/mcp.md) のキー発行コマンドには `jq` が必要
- 実行にモデルの API キーやローカルの Node.js 環境は不要です。スターターは Docker 内で動作し、小さなローカル埋め込みモデルを使うので、ファイル、バージョン、検索はすぐに使えます。回答とメモリの抽出には、自分で選んだ言語モデルが必要です（上の注記を参照。[コードから使う](#コードから使う)の例には Node.js 24 と pnpm、または Python か Go が必要です）。一覧は[必要なもの](docs/self-hosting.md#what-you-need)にあり、`./scripts/self-host.sh doctor --starter` で確認できます

</details>

<details><summary>インストーラーの代わりにクローンから始める</summary>

インストーラーの代わりにクローンから始めることもできます。リリースをクローンし、エンジンとデータベースを起動して、API URL とキーをシェルに読み込み、デモを実行します。

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
docker compose -f compose.quickstart.yml up -d --wait
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

クローンするのはリリースのタグなので、スターターはそのリリースの公開済みイメージを取得します。コードを変更するには、代わりに `main` をクローンしてください（`--branch` と `--depth` を付けません）。`main` も通常は最新リリースの公開済みイメージを指定します。ただし新しいリリースの公開中は、まだ存在しないそのリリースのイメージを指定するため、Compose はチェックアウトからエンジンをビルドします。チェックアウトからビルドしたエンジンを動かすには、`MIRABASE_IMAGE=mirabase-engine:local` を設定し、`up` の行に `--build` を付けてください。ビルドにはマシンとネットワークにより約 6〜15 分かかり、12 GB のディスクと 6 GiB のメモリが必要です。代わりに Docker Hub からイメージを取得するには、`MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4` を設定してください（手順は上記のとおりです）。[Docker Hub に新しいバージョンがあれば](https://hub.docker.com/r/mirabase/mirabase-engine/tags)、そちらを指定してください。

</details>

<details><summary>デモで確認できること</summary>

デモでは、書き込み、編集、差分、検索を確認できます。モデルを接続している場合は、続けて抽出されたメモリと引用付きの回答も表示されます。

<img alt="ターミナルの録画: デモがファイルの書き込み、If-Match を使った編集、2 つのバージョンの表示、編集後のバージョンから抽出されたメモリの一覧表示、そのバージョンを引用した質問への回答を順に実行する様子。" src="docs/assets/demo.gif" width="820">

<sub>このデモではファイル内の "Friday" を "Monday" に編集しており、抽出されたメモリと回答はすべて編集後のバージョンを引用します。モデルとして代替モデルを選んだスターター（<code>./scripts/setup-models.sh --provider stand-in</code>）上で <code>docs/assets/record-demo.sh</code> を使って録画し、通常の 2 倍速で再生しています。</sub>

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

ステップ 4 では編集後の文が見つかり、新しいバージョン（`ver_b1d0…`）が引用されています。`./scripts/setup-models.sh` を実行した後は、ステップ 5 にそのバージョンから抽出されたメモリが、それぞれ元になった文とともに一覧表示され、ステップ 6 の回答でも同じバージョンが引用されます。

</details>

<details><summary>ログ、ポートの競合、スターターの停止</summary>

コマンドが失敗した場合は、`docker compose -f compose.quickstart.yml logs engine` でエンジンのログを確認してください。`up` が `port is already allocated` で止まった場合は、ポート 4010 を別のプログラムが使っています。`compose.quickstart.yml` と同じ場所の `.env` ファイルに `MIRABASE_PORT=4020` を追加して、もう一度 `up` を実行してください。`MIRABASE_PORT` を変更したら、`eval` の行をもう一度実行してください。新しいポートのアドレスが出力されます。[docs/troubleshooting.md](docs/troubleshooting.md) には、初回起動が止まったように見える場合を含め、その他のエラーと対処法を記載しています。

スターターを停止するには `docker compose -f compose.quickstart.yml down` を実行します（データとキーも削除する場合は `-v` を付けます）。

</details>

## 動作を見る

<details name="graph-layout" open>
<summary>スパイラル</summary>

<img alt="Mirabase コンソールのメモリグラフ。まずマップ全体を表示し、ポインタがメモリ「The Tern launch is on March 18.」に移ると、その 3 つのソースファイルがハイライトされます。ビューがその周辺にズームインし、ソースファイルの一覧を表示するカードが開き、最後にマップ全体までズームアウトします。" src="docs/assets/films/console-graph.gif" width="820">

</details>
<details name="graph-layout">
<summary>リボン</summary>

<img alt="Mirabase コンソールのメモリグラフ（リボン表示）。まずマップ全体を表示し、ポインタがメモリ「The Tern launch is on March 18.」に移ると、その 3 つのソースファイルがハイライトされます。ビューがその周辺にズームインし、ソースファイルの一覧を表示するカードが開き、最後にマップ全体までズームアウトします。" src="docs/assets/films/console-graph-ribbon.gif" width="820">

</details>
<details name="graph-layout">
<summary>グリッド</summary>

<img alt="Mirabase コンソールのメモリグラフ（グリッド表示）。まずマップ全体を表示し、ポインタがメモリ「The Tern launch is on March 18.」に移ると、その 3 つのソースファイルがハイライトされます。ビューがその周辺にズームインし、ソースファイルの一覧を表示するカードが開き、最後にマップ全体までズームアウトします。" src="docs/assets/films/console-graph-grid.gif" width="820">

</details>

<sub>ローカルのコンソール（`mirabase web`）のメモリグラフ。サンプルデータは架空のチームのものです。</sub>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/token-chart-dark.svg">
  <img alt="LoCoMo（Claude Haiku が回答）における質問あたりの入力トークン数の棒グラフ：会話全体をプロンプトに含める場合は 31,299 トークン（正解率 86.10%）、Mirabase コンテキスト（deep ティア、予算 4,000 トークン）は 5,510 トークン（正解率 82.92%）。" src="docs/assets/token-chart-light.svg" width="820">
</picture>

<sub>LoCoMo、Claude Haiku が回答。Mirabase コンテキストは deep ティア、予算 4,000 トークン。入力トークン数は回答プロンプト全体を含みます。設定と注意事項：[ベンチマーク](#ベンチマーク)。</sub>

## 目次

- **はじめる**
  - [クイックスタート](#クイックスタート)
    - [エージェントにセットアップを任せる](#エージェントにセットアップを任せる)
    - [インストーラーを実行する](#インストーラーを実行する)
    - [1つのコンテナで実行する](#1つのコンテナで実行する)
    - [Mirabase Cloud を使う](#mirabase-cloud-を使う)
    - [エージェントまたはコードを接続する](#エージェントまたはコードを接続する)
  - [動作を見る](#動作を見る)
  - [コードから使う](#コードから使う)
  - [その他の始め方](#その他の始め方)
- **仕組み**
  - [仕組み](#仕組み)
    - [バージョン管理されたファイル](#1-バージョン管理されたファイル)
    - [抽出されたナレッジ](#2-抽出されたナレッジ)
    - [来歴付きメモリ](#3-来歴付きメモリ)
    - [コンテキストコンパイラ](#コンテキストコンパイラ)
    - [なぜファイル中心なのか](#なぜファイル中心なのか)
  - [複数のエージェントで Space を共有する](#複数のエージェントで-space-を共有する)
  - [Mirabase を選ぶ理由](#mirabase-を選ぶ理由)
  - [ベンチマーク](#ベンチマーク)
  - [まだ用意されていないもの](#まだ用意されていないもの)
- **デプロイと拡張**
  - [デプロイ](#デプロイ)
  - [Mirabase Cloud](#mirabase-cloud)
  - [インテグレーション](#インテグレーション)
  - [Mirabase の拡張](#mirabase-の拡張)
- **参加する**
  - [ロードマップと機能リクエスト](#ロードマップと機能リクエスト)
  - [コントリビュート](#コントリビュート)
  - [コミュニティ](#コミュニティ)
  - [ライセンス](#ライセンス)
- **その他**
  - [ドキュメント](docs/README.md)
  - [ロードマップ](ROADMAP.md)
  - [エンジニアリング概要](https://mirabase.io/roadmap/overview)

> [!NOTE]
> **AI エージェントの方へ:** この README は API リファレンスではありません。Mirabase をセットアップするには、[AGENTS.md の "If you were asked to set Mirabase up for someone"](AGENTS.md#if-you-were-asked-to-set-mirabase-up-for-someone) に従ってください。API を呼び出すには、まず稼働中のエンジンで `GET /llms.txt` を読み、正確なフィールドスキーマが必要な場合にのみ `GET /v2/openapi.yaml` を読んでください（[API の全体](#コードから使う)）。Mirabase はまだ 1.0 に達していません。API はマイナーバージョン間で変更される可能性があります。

## コードから使う

| 言語 | インストール | ガイド |
| --- | --- | --- |
| TypeScript | `npm install @mirabase/sdk` | [TypeScript SDK](docs/sdks.md#typescript) |
| Python | `pip install mirabase` | [Python SDK](docs/sdks.md#python) |
| Go | `go get github.com/mirabase/mirabase/sdk-go@v0.11.5` | [Go SDK](docs/sdks.md#go) |
| CLI（macOS、Linux） | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` または `npm install -g @mirabase/cli` | [CLI](docs/sdks.md#cli) |

Debian、Ubuntu、Homebrew の Python では、仮想環境の外での `pip install` は拒否されます（PEP 668）。仮想環境の中でインストールします：`python3 -m venv .venv && . .venv/bin/activate && pip install mirabase`。

クライアントは `MIRABASE_API_URL` と `MIRABASE_API_KEY` からアドレスとキーを読み取ります。スターターの値は[クイックスタート](#クイックスタート)の `eval` の行で読み込みます。`MIRABASE_API_URL` がない場合は Mirabase Cloud に接続し、Mirabase Cloud のキーが必要です。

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

SDK は ESM 専用で、このスニペットはトップレベルの `await` を使っています。名前が `.mjs`（TypeScript の場合は `.mts`）で終わるファイルに保存するか、`package.json` に `"type": "module"` があるプロジェクトに保存し、Node.js 20.3 以降で実行してください。CommonJS プロジェクトの `.js` または `.ts` ファイルとして実行すると、`Cannot use import statement outside a module` で失敗します。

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

<details><summary>curl で REST API を呼び出す</summary>

API URL とキーを読み込んだ状態で、ファイルを書き込んで検索します。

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

検索レスポンスには、`/notes/plan.md` と書き込み時の `version_id` が返ります。最後の呼び出しはコンテキストコンパイラです。`task` を受け取り（検索は `query` を受け取ります）、`budget_tokens` 以内でそのタスク用のパックを 1 つ返します。`rendered.text` はそのままプロンプトに入れられ、`items` はファイルとバージョンを引用します。

</details>

<details><summary>API の全体</summary>

上の例で示しているのは一部の呼び出しだけです。それ以外の操作（メモリ、回答、ブランチ、キー）とそのリクエストボディ、エラーについては、このページではなく次の情報源を使ってください。

| 情報源 | 内容 |
| --- | --- |
| 稼働中のエンジンの `GET /llms.txt` | エージェント向けのガイドで、最初に読むものです。目的別の各操作、キーとケイパビリティのルール、冪等性、忘却と復元、ブランチ、MCP ツール名と `?toolsets=` の構文 |
| 稼働中のエンジンの `GET /v2/openapi.yaml`、または [`schema/tsp-output/developer/openapi.public.yaml`](schema/tsp-output/developer/openapi.public.yaml) | `/v2` 以下の開発者 API の OpenAPI 3.1 ドキュメントで、正確なフィールドスキーマを確認するためのものです。約 2 MB（51,000 行）あるため、全体を読まないでください。`grep -n '^  /v2/memories' schema/tsp-output/developer/openapi.public.yaml` や、同じファイルに対する `grep -n 'operationId: Branches_merge'` で操作を探し、そのブロックを読んでください |
| [docs/api.md](docs/api.md) | 各リソース（ファイル、ブランチ、検索、メモリ、キー）を扱うパスと OpenAPI タグ、続いて認証、エラー、条件付き書き込み、リトライ、ページネーション |
| [docs/mcp.md](docs/mcp.md) | エージェントのキー、クライアントの設定、ツール一覧 |
| [AGENTS.md](AGENTS.md) | コーディングエージェント向けのセットアップ手順と、このリポジトリの構成、コマンド、ルール |

スターターでは API は `http://127.0.0.1:4010` にあり（`MIRABASE_PORT` で変更できます）、最初の 2 つは `$MIRABASE_API_URL/llms.txt` と `$MIRABASE_API_URL/v2/openapi.yaml` です。

リクエストボディは操作ごとに異なります。検索は `query`、コンテキストコンパイラは `task`、回答は `question` を受け取ります。回答には `knowledge:answer` ケイパビリティとモデルが必要です。ブランチのマージには `Idempotency-Key` ヘッダーと、ボディの `message` が必要です（[docs/api.md](docs/api.md#concurrency-and-retries)）。`DELETE /v2/memories/{memory_id}` は取り消し可能な形でメモリを忘却し、`POST /v2/memories/{memory_id}/restore` でデフォルトでは 30 日以内に復元できます。`DELETE /v2/memories/{memory_id}?mode=erase` はメモリを完全に消去します。フィールド名は別の操作から推測せず、OpenAPI ドキュメントで確認してください。

</details>

## その他の始め方

| やりたいこと | 始める場所 |
| --- | --- |
| TypeScript、Python、curl で最初の呼び出しを試す | [docs/quickstart.md](docs/quickstart.md)：ファイルを書き込み、そのファイルを検索で見つけ、そのファイルを引用した回答を取得し、MCP 経由でエージェントを接続する |
| より詳しいウォークスルーをたどる | [docs/walkthrough.md](docs/walkthrough.md)：ファイルの書き込み、安全な編集、履歴の参照、ブランチでの作業、検索、質問 |
| 自分のインフラで動かす | [セルフホスティング](docs/self-hosting.md) |
| Mem0、Zep、Letta、Hindsight から移行する | [移行元ごとにコマンド 1 つ](#migrate)。[@mirabase/migrate](integrations/migrate/) がディスク上のエクスポートをインポートし、メモリ、会話、ドキュメントの原文を引き継ぎます |
| Mirabase Cloud と自分のサーバーの間で移行する | ファイルは Space のエクスポートとインポートで移せますが、メモリとバージョン履歴は移りません（[移せるもの](docs/editions.md#moving-data-between-deployments)、[まだテストしていないこと](#まだ用意されていないもの)） |

## 仕組み

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/layers-dark.svg">
  <img alt="Space の 3 つの層とコンテキストコンパイラ: エージェントがファイルや会話を書き込むと、バージョン管理されたファイルとして保存され、解析・インデックス化されてナレッジとなり、ファイルバージョンと文を引用するメモリへと変換されます。コンテキストコンパイラはこれら 3 つすべてを参照し、タスクごとにトークン予算内で引用付きのコンテキストパックを 1 つ返します。" src="docs/assets/layers-light.svg" width="680">
</picture>

1 つの Space は同じデータの上に 3 つの層を持ち、各層はその前の層の上に構築されます。コンテキストコンパイラは 3 つの層すべてを読み、タスクごとに引用付きのパックを 1 つ返します。

### 1. バージョン管理されたファイル

<img alt="動画：3 つのエージェントが 1 つの Space を共有し、それぞれが自分のキーと役割を持ちます。コーディングエージェントはコードを直接書き込み、リサーチエージェントによる計画の編集は承認待ちになり、すべての変更は変更フィードに記録され、ファイルが以前のバージョンに戻されます。" src="docs/assets/films/01-file-system.gif" width="820">

エージェントはパス指定でファイルを書き込みます。変更のたびに不変のバージョンが作られ、Space にはブランチとゴミ箱もあります。

<details><summary>動画の内容</summary>

動画では、3 つのエージェントが 1 つの Space を共有し、それぞれが自分のキーと役割を持ちます。コーディングエージェントはコードを直接書き込み、リサーチエージェントによる計画の編集は承認待ちになり、すべての変更は変更フィードに記録され、ファイルが以前のバージョンに戻ります。

</details>

### 2. 抽出されたナレッジ

<img alt="動画：オプションのナレッジマップが Space の事実をトピックごとにまとめ、同じ人物や企業に言及するファイルを結び付け、重複ファイル 1 つと、置き換えられた契約書 1 つに印を付け、モデルを使わずに表の列を合計し、launch.md のバージョン 2 を引用する事実を返します。" src="docs/assets/films/02-knowledge-base.gif" width="820">

各バージョンを解析・チャンク化し、表を含めて全文検索およびベクトル検索用にインデックス化します。

<details><summary>動画の内容</summary>

動画では、オプションのナレッジマップ（デフォルトでは無効）が Space の事実をトピックごとにまとめ、同じ人物や企業に言及するファイルを結び付け、重複ファイル 1 つと、置き換えられた契約書 1 つに印を付け、モデルを使わずに表の列を合計します。

</details>

### 3. 来歴付きメモリ

<img alt="動画：チャットの発言が、出典を引用するメモリになります。ベルリンからリスボンへの引っ越し後、ベルリンのメモリは履歴に残り、読み取り時にはリスボンが返されます。電話番号を忘れるよう頼むと、元に戻せる形で非表示になります。新しいセッションでは保存された好みが使われます。" src="docs/assets/films/03-memory.gif" width="820">

ファイルや会話から抽出した事実はメモリになり、それぞれファイルバージョンと文を引用します。

<details><summary>動画の内容</summary>

動画では、チャットの発言が、出典を引用するメモリになります。ベルリンからリスボンへの引っ越し後、ベルリンのメモリは履歴に残り、読み取り時にはリスボンが返されます。電話番号のメモリを忘却すると非表示になり、元に戻すこともできます。新しいセッションでは保存された好みが使われます。

</details>

### コンテキストコンパイラ

<img alt="動画：タスクのコンテキストが 4,000 トークンの予算を超えており、POST /v2/retrieval/context がその予算内に収まる引用付きコンテキストパックを組み立てます。LoCoMo で Claude Haiku が回答した場合、質問あたりの入力は会話全体の 31,299 トークンに対して 5,510 トークン、正解率は 86.10% に対して 82.92% です。" src="docs/assets/films/04-context-compiler.gif" width="820">

1 回の呼び出しで、3 つの層すべてからタスク用の引用付きパックを返します。パックの内容は呼び出し元のアクセス権限で再確認され、トークン予算内に収められます。

<details><summary>動画の内容</summary>

動画では、タスクのコンテキストが 4,000 トークンの予算を超えており、`POST /v2/retrieval/context` がその予算内に収まるパックを組み立てます。測定したトークンの削減量は[ベンチマーク](#ベンチマーク)に記載しています。

</details>

### なぜファイル中心なのか

<img alt="動画：launch.md がバージョン 1 として書き込まれ、すぐに検索できるようになります。事実とメモリが抽出され、それぞれがバージョン 1 を引用します。金曜日を月曜日に書き換えると、変わらなかったメモリはバージョン 2 に移り、金曜日のメモリは置き換えられます。そのため、「いつリリースするか」への答えは、launch.md のバージョン 2 を引用した月曜日になります。" src="docs/assets/films/05-files-to-memory.gif" width="820">

Mirabase はソースファイルを信頼できる唯一の情報源として扱い、そこからバージョン、検索用パッセージ、メモリを派生させます。

<details><summary>ファイルを編集・削除・完全削除すると、メモリはどうなるか</summary>

`launch.md` で "Friday" が "Monday" に変わると、変更されていない文を引用するメモリは即座に新しいバージョンへ移ります。編集された文に紐づくメモリは再抽出されて 1 つのトランザクションで置き換えられるか、更新が届かない場合は猶予期間（デフォルトで 6 時間）の後に失効します。ファイルを削除すると紐づくメモリも非表示になり、復元すれば元に戻ります。完全削除を行うと、別のソースで裏付けられていない限りメモリも削除されます。

</details>

<details><summary>内部構造</summary>

- **役割を切り替えられる単一エンジンプロセス。** 1 つの Node.js エンジン（`apps/mirabase-engine`）が `/v2`、`/mcp`、バックグラウンドジョブをすべて処理します。`MIRABASE_ROLE` で `ingest`（書き込み）、`retriever`（読み取り）、`worker`（バックグラウンドジョブ）を任意に組み合わせて選択でき、未設定の場合は 3 つすべてを担います。
- **状態管理とジョブは PostgreSQL に集約。** PostgreSQL がファイル、バージョン、チャンク、メモリ、ジョブキューを保持します。テナント間は行レベルセキュリティで分離され、別途メッセージブローカーを用意する必要はありません。
- **原本ファイルとベクトル。** 原本ファイルはオブジェクトストレージまたはローカルディレクトリに保存されます。密ベクトルはベクトルインデックスに保存され、スターター構成では PostgreSQL を使います。
- **モデルは HTTP エンドポイントとして接続。** 埋め込み、リランキング、チャット用のモデルはいずれも省略可能で、HTTP 経由で接続します。
- **返却前に権限と最新性を再確認。** 検索候補は結果を返す前に PostgreSQL と照合され、呼び出し元のアクセス権限と現在のバージョンが再確認されます。

書き込みから忘却までのメモリのライフサイクル、リクエストの経路、リポジトリ構成、拡張手順については [docs/architecture.md](docs/architecture.md) を参照してください（コーディングエージェント向けには [AGENTS.md](AGENTS.md) があります）。

</details>

## 複数のエージェントで Space を共有する

エージェントごとに専用のキーと viewer または editor のロールを持たせることができ、各エージェントは他のエージェントと同じファイル、ナレッジ、メモリを扱います。

- **すべてのクライアントで同じデータ。** Claude Code、Codex、Cursor、その他の MCP クライアントは `/mcp` で同じ Space に接続します。SDK と REST API も同じデータにアクセスします。
- **上書き前に確認する。** ファイルを読み取って `etag` を取得し（MCP では `mira.files.read`）、書き込み時に `If-Match`（MCP では `if_match`）として送ります。その間に別のバージョンが書き込まれていた場合、書き込みは `412 precondition_failed` で失敗し、何も上書きされません。
  Space のオーナーは `require_if_match_for_agents` を有効にできます。有効にすると、`If-Match` なしで既存ファイルを上書きしたエージェントには `428 precondition_required` が返り、読み直して再試行するよう案内されます。
- **誰が何を変更したかを確認する。** 新しいバージョンには書き込んだ主体が記録されます。経由した接続（MCP 接続、委任、またはキー）と、その時点での接続のキーの名前（「Claude」や「Cursor」など）です。名前は常にキーの名前で、クライアントが自分について名乗る内容は使われません。そのため、セッションで書き込む人や委任には名前がありません。承認された提案には、提案した接続の名前が残ります。Space を読める人はだれでも、バージョン一覧とファイル書き込みの受領情報（`written_by`）、そして `/mcp/lean` の `mira_history` と `mira_save` で名前を確認できます。キーとクライアントの詳細はテナント管理者にのみ表示されます。リネージとソースの調書にはまだ表示されません。書き込んだ主体を記録する前に書き込まれたバージョンは `written_by: null`（「書き込んだ主体は記録されていません」）と表示されます。
  ファイル書き込み（`PUT` または `PATCH files`、あるいは `mira_save`）には、1 行の `message` と、もとにしたバージョン（`If-Match`、または記録されるだけで強制はされない `base_version_id`）を付けられます。もとにしたバージョンが最新でなかった書き込みには `stale_base` が付きます。これらの書き込みでは、1 MiB 以下のテキストファイルについて追加・削除した行数も記録されます。アップロード、復元、エントリーの書き込みでは行数は記録されず、変更箇所が散らばりすぎて数えられない変更でも記録されません。
  変更フィードは変更を一覧表示し、アクティビティ（MCP では `mira.activity`）は最近の変更を接続ごとではなく主体ごとにまとめます。同じ人として接続したエージェントは、その人として表示されます。どちらも `actor_id`、`exclude_actor`、`session_id` で絞り込めて、主体の表示名を示します（変更フィードでは `actor_display_name`）。`session_id` を指定しない場合、アクティビティは 412 または 428 で拒否された書き込みも数えます（下限値）。
- **セッションにコンテキストを持ち込む。** Claude Code プラグインを使うと、セッションは Mirabase が記憶している内容と直近 3 日間の変更を読み込んで始まり、会話は Space に保存されます。
  プラグインの `mirabase-team` スクリプトで設定したチェックアウトでは、Claude Code と Codex のセッションが停止、コンパクト化、終了の際に引き継ぎメモ（タスク、最後のメモ、編集したファイル、未コミットの変更、未解決の項目）も書き込み、次のセッションは直前の引き継ぎメモと他のエージェントの最近の引き継ぎメモを読み込んで始まります。
  そのチェックアウトでは、各セッションが変更するファイルに編集リースを取ります。デフォルトでは、別のセッションが編集中のファイルへの最初の変更は書き込み前に止められ、エージェントにはユーザーに確認するよう案内されます。リースはフックを実行するエージェントにのみ適用され、人の編集は止めません。

<details><summary>クライアントごとの違い</summary>

`npx @mirabase/mcp install` は Claude Code、Codex、Cursor、Windsurf、VS Code、Claude Desktop、DeepSeek Harness（0.11.5 以降）の設定を書き込みます。デフォルトでは、プラグインのフックは Claude Code でのみ動作します。フックがない場合、Codex は MCP で接続して `AGENTS.md` の 1 セクションを読み込み、会話は保存されません。Cursor などの MCP のみのクライアントはフックなしでツールを使えるため、引き継ぎメモと編集リースはありません。

`mirabase-team init` はロール（lead、worker、reviewer、reader）ごとにエージェントを 1 つ作成し、それぞれに専用のキーと表示名を持たせます。worker は他のエージェントのファイルを提案を通じて変更し、reader は読み取りのみ行います。`assign --codex` は Codex のチェックアウトに同じフックを設定します。引き継ぎメモと編集リースが有効になり、会話も Claude Code と同じように Space に保存されます。コマンドは [mirabase/skills](https://github.com/mirabase/skills#several-agents-on-one-project) にあります。

</details>

設定方法：[docs/mcp.md](docs/mcp.md#connect-a-client)。1 つの Space で複数のエージェントを使うときのルール：[docs/api.md](docs/api.md#several-agents-in-one-space)。

## Mirabase を選ぶ理由

Mirabase は、メモリサービス、ファイルストレージ、RAG パイプラインをつなぎ合わせた構成の代わりになります（[他製品との比較](https://mirabase.io/compare)）。

<details><summary>Mirabase を選ぶ 5 つの理由</summary>

- **履歴付きファイル。** 変更のたびに一覧表示、差分比較、復元が可能な不変のバージョンが作られ、ブランチ、スナップショット、ゴミ箱にも対応しています。テキスト、Markdown、PDF、Office ドキュメント、Web ページを解析でき、OCR と文字起こしを設定すれば画像や音声も解析します。
- **確認と修正ができるメモリ。** ファイルと会話から抽出されたメモリは根拠となるバージョンと文を引用し、ファイルが変更されると追従します。直接書き込むメモリにはソースを付けられます。エージェントが MCP ツールで書き込んだファイル、テキスト、Web ページから抽出されたメモリは候補として始まり、検索対象には入りません。`memory:confirm` を持つユーザーが確認すると検索対象になり、却下することもできます。事実が変更された場合（「ベルリンに住んでいる」のあとに「リスボンに引っ越した」となった場合）、古いメモリは `replaced_by` とともに履歴に残り、読み取り時には現在の値が先に返されます。メモリは修正でき、忘却（デフォルトでは 30 日以内なら復元可能）や完全な消去もできます。
- **人向けとエージェント向けのビュー。** コンソール（Mirabase Cloud、または手元のマシンで `mirabase web`）では、ファイルとバージョン、出典付きのメモリ、ある質問に対してエージェントが受け取る内容を閲覧できます。エージェントはトークン予算内のコンテキストパックを受け取り、各項目はファイルバージョンを引用し、呼び出し元のアクセス権に基づいて再確認されます。File Card は、ファイルを読む前にその内容をエージェントに伝えます。`POST /v2/retrieval/answer` はファイルバージョンを引用し、保存データに回答の根拠がない場合は `status: "abstained"` を返します。
- **セルフホスト、バックアップとエクスポートに対応。** エンジンは Apache-2.0 で、利用状況のテレメトリは送信しません。同じイメージを 1 台のマシンでも自前のクラスターでも実行できます。スターターと単一マシン構成では、`./scripts/self-host.sh backup` と `restore` がすべてのデータボリュームをコピーするため（スターターでは `--starter` を付けます）、メモリとバージョン履歴も含まれます。Space のエクスポートは各ファイルの最新バージョン（最大 10,000 ファイル）を tar にまとめます。メモリ、バージョン履歴、`ingest` で追加したテキストと会話は含まれません。
- **オープンでモジュール式。** モデル、埋め込み、リランカー、OCR、文字起こしは型付きのポートの背後にあり、OpenAI 互換のエンドポイントや Ollama を使うことも、プラグインを追加することもできます。密ベクトル検索はベクトルインデックスで実行し、小規模なデプロイではメインデータベース内でも実行できます。ファイルはオブジェクトストレージかローカルディスクに保存でき、SDK、CLI、フレームワーク統合もこのリポジトリにあります。[Mirabase の拡張](docs/architecture.md#extending-mirabase)を参照してください。

</details>

## ベンチマーク

LoCoMo での 2 つの測定：現在の API では、会話全体をモデルに渡す場合と比べた入力トークン数と正解率（冒頭の図）。旧 v1 API では、MemOS、Mem0 と比べた正解率：82.21%、80.76%、64.20%。

<details><summary>入力トークン数</summary>

モデルに会話全体を渡す場合と比べて、Mirabase は入力トークン数を 82% 減らし、正解率の 96% を維持します（LoCoMo、Claude Haiku が回答。グラフはこの README の冒頭にあります）。

| 構成（LoCoMo、Claude Haiku が回答） | 正解率 | 質問あたりの入力トークン数 |
| --- | --- | --- |
| 会話全体をプロンプトに含める | 86.10% | 31,299 |
| Mirabase コンテキスト（deep ティア、予算 4,000 トークン） | 82.92% | 5,510 |

入力トークン数には、指示、質問、コンテキストを含む回答用プロンプト全体が計上されます。トークン数の比較はこのリポジトリの `/v2` API で実行したものです（2026-12-02）。最初の表（1,540 問）は旧 v1 API で実行したものです。LoCoMo にはホールドアウト分割がなく、ハーネスと各問の出力もまだこのリポジトリに含まれていません（[設定と注意点](docs/benchmarks.md)）。

</details>

<details><summary>MemOS、Mem0 との正解率の比較（旧 v1 API）</summary>

LoCoMo（1,540 問）：

| システム | 正解率 |
| --- | --- |
| Mirabase（旧 v1 API、独自実行） | 82.21% |
| MemOS | 80.76% |
| Mem0 | 64.20% |

3 つのシステムはすべて、同じ評価フレームワーク（EverOS）上で同じ回答モデル（gpt-4.1-mini）を使用して実行され、gpt-4o-mini によって判定されました（MemOS と Mem0 については、さらに 2 つの判定モデルとの平均）。設定と注意点：[docs/benchmarks.md](docs/benchmarks.md)。

</details>

## デプロイ

本番データには単一マシン構成のスタックを使います。エンジンとそのデータベース、ベクトルインデックス、オブジェクトストアを 1 つのスクリプトでセットアップします。スターターが動いている場合は先に停止してください（そのディレクトリで `docker compose -f compose.quickstart.yml down` を実行すると、データは残ります）。どちらもポート 4010 を使います。クローンから、またはすでにある `mirabase` ディレクトリから実行します（その場合は 1 行目を飛ばします）：

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
./scripts/self-host.sh up
./scripts/self-host.sh models
eval "$(./scripts/self-host.sh client-env)"
mirabase web --open
```

1. `./scripts/self-host.sh up` はシークレットを生成し、スタックを起動して、ルートキーを保存します。初回はエンジンのイメージと 610 MiB の埋め込みモデルをダウンロードします。自動 HTTPS 付きのドメインを使う場合は、この最初の `up` の前に `MIRABASE_DOMAIN` を `.env` に書いてください（下の「本番運用」を参照）。
2. `./scripts/self-host.sh models` はメモリと回答のためのモデルを設定します。先にプロバイダーのキー（`OPENAI_API_KEY`、`ANTHROPIC_API_KEY` など）をエクスポートするか、Ollama を起動してください。変更する前に必ず確認を求めます。意味による検索はモデルなしでも使えます。
3. `eval "$(./scripts/self-host.sh client-env)"` は API のアドレスとルートキーをこのシェルに読み込み、CLI と SDK から使えるようにします。ルートキーはすべての操作ができるため、このシェルは Mirabase の管理に使い、エージェントにはそれぞれ専用のキーを渡してください（下の「本番運用」を参照）。
4. `mirabase web --open` は、実行したマシンの `http://127.0.0.1:4011` でコンソールを起動し、ブラウザで開きます。ファイルとそのバージョン、メモリとその出典、ある質問に対してエージェントが受け取る内容、接続済みのエージェントとその Space、キー、メンバー、処理キューを確認できます。先に CLI をインストールしてください：`brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` または `npm install -g @mirabase/cli`。エンジンがサーバー上にある場合は、サーバーの API アドレスとキーを使って自分のコンピューターで実行します。

試すだけなら、[クイックスタート](#クイックスタート)のスターターが 1 コマンドで起動しますが、本番データ向けではありません。`./scripts/self-host.sh doctor` で前提条件、コンテナ、モデルをいつでも確認できます（[セルフホスト](docs/self-hosting.md#docker-compose-one-machine)）。

<details><summary>本番運用：TLS 付きのドメイン、キー、バックアップ、アップグレード</summary>

- **自動証明書付きのドメイン：** 名前をこのマシンに向け、ポート 80 と 443 を開け、最初の `up` の前に `MIRABASE_DOMAIN` を `.env` に書くと、同梱のプロキシが証明書を取得します（[手順](docs/self-hosting.md#docker-compose-one-machine)）。
- **エージェントごとに専用のキー：** ルートキーをエージェントに渡さず、各エージェントにはその Space だけに限定したキーを発行します（[docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key)、[キー](docs/self-hosting.md#keys)）。
- **バックアップとアップグレード：** `./scripts/self-host.sh backup` と `restore`。アップグレードでは、バックアップしてからチェックアウトを更新し、`docker compose up -d --wait` を実行します（[バックアップ](docs/self-hosting.md#backups)、[アップグレード](docs/self-hosting.md#upgrading)）。
- **サイジングとスケーリング：** [サイジング](docs/self-hosting.md#sizing)、[スケーリング](docs/self-hosting.md#scaling)。

</details>

<details><summary>Kubernetes と AWS：4 つのデプロイ方法を比較</summary>

4 つの構成はいずれも同じイメージと同じマイグレーションを使用し、違いはドライバとレプリカ数だけです。単一マシンでは、`./scripts/self-host.sh up` の 1 コマンドで完全な Docker Compose スタックをセットアップして起動できます。Compose ファイル、Helm チャート、AWS テンプレートは、デフォルトで公開済みのエンジンイメージを起動します。[このチェックアウトからビルドしたイメージ](docs/self-hosting.md#build-the-image)を動かすこともできます。

| | スターター | 単一マシン | Kubernetes | AWS |
|---|---|---|---|---|
| 想定用途 | 試用と開発。実データには不向き | 小規模チーム、社内ツール | プラットフォームチームを持つ企業 | 自社のクラウドアカウントで運用したいチーム |
| 構成要素 | エンジン、データベース、小さな埋め込みモデル。原本はローカルボリューム、検索はデータベース内 | エンジン、データベース、ベクトルインデックス、オブジェクトストレージ、任意の TLS プロキシ | API とワーカーのレプリカ。マネージドデータベースとストレージは各自用意 | Fargate サービス、マネージドデータベース、オブジェクトストレージ、ロードバランサー |
| 起動方法 | [1 つのコマンド、またはクローンから 3 つのコマンド](#クイックスタート) | [`./scripts/self-host.sh up`](docs/self-hosting.md#docker-compose-one-machine)（または手順ごとに `init`、`docker compose up -d --wait`、`docker compose run --rm -T bootstrap` の順に実行） | [2 つの Secret を作成後、`helm install`](docs/self-hosting.md#kubernetes) | [スタックをデプロイ後、初回タスクを 3 つ実行](docs/self-hosting.md#aws) |
| モデル | 小さなローカル埋め込みモデル。回答モデルは `./scripts/setup-models.sh` で選択 | 小さなローカル埋め込みモデル。チャットモデルは `./scripts/self-host.sh models` で追加 | `config` で指定するエンドポイント。指定するまでは語の一致による検索 | スタックのパラメーターで指定するエンドポイント。指定するまでは語の一致による検索 |
| 制約 | 単一プロセス。密ベクトル検索は検索スコープあたり最大約 50,000 チャンクまで、それを超えるとテキスト検索のみ | 単一マシン。ワーカープロセスの追加が可能 | API とワーカーを個別にスケール可能 | `VectorIndexUrl` 指定時は Kubernetes と同等。未指定時はスターターと同じ密ベクトル検索の上限（スコープあたり約 50,000 チャンク） |
| ガイド | [スターター](docs/self-hosting.md#starter) | [Docker Compose](docs/self-hosting.md#docker-compose-one-machine) | [Kubernetes](docs/self-hosting.md#kubernetes) | [AWS](docs/self-hosting.md#aws) |

</details>

<details><summary>対応プラットフォーム</summary>

| プラットフォーム | スターターと Compose | 状況 |
|---|---|---|
| macOS、Apple silicon、Docker Desktop | 対応 | メンテナーが動作確認済み（スターターおよび Compose） |
| Linux x86-64 | 対応 | 変更ごとに CI のクイックスタートジョブで実行 |
| Linux arm64 | 対応 | arm64 向けイメージをビルド済み。エンドツーエンドは未テスト |
| Windows 11（WSL 2 と Docker Desktop） | 動作見込み | 未テスト。CLI は WSL 2 内で動かします。ネイティブの Windows 版はまだありません（[docs/sdks.md](docs/sdks.md#cli)） |
| Windows 11（PowerShell と Docker Desktop、スターターのみ） | 動作見込み | スターターについて外部からの報告が 1 件。メンテナーも CI も実行していません |
| Kubernetes 1.28 以降 | Helm チャート | CI でレンダリングと検証を実施済み。CI は `values-minimal.yaml` のみで kind クラスタにインストール |

</details>

## Mirabase Cloud

Mirabase Cloud は、同じエンジンと API をホスト型サービスとして [mirabase.io](https://mirabase.io) で提供しています。[console.mirabase.io](https://console.mirabase.io) に GitHub アカウント、またはメールで届くコードでサインインし、API キーを作成します。API は `https://api.mirabase.io` にあり、MCP クライアントは `https://api.mirabase.io/mcp` に接続します。

<details><summary>既定のアドレス、テレメトリ、データの移行</summary>

- SDK、CLI、MCP インストーラーは、別のアドレスを指定しない限り `https://api.mirabase.io` に接続します。
- エンジンは利用状況のテレメトリを一切送信しません。セルフホスト環境は試用版ではありません。自分で設定しない限り、保存容量や月間書き込み数の上限はありません。セルフホスティングとホスト型サービスの違いは [docs/editions.md](docs/editions.md) にまとめています。
- コードは両者の間でそのまま移せます。データは Space のエクスポートとインポートによって、ファイルとしてのみ移ります（[移せるもの](docs/editions.md#moving-data-between-deployments)、[まだテストしていないこと](#まだ用意されていないもの)）。

</details>

## インテグレーション

コーディングエージェント向けの MCP、TypeScript・Python・Go の SDK、CLI、そして TypeScript と Python のエージェントフレームワーク向けアダプター。

<details><summary>クライアント、SDK、フレームワーク、サンプル</summary>

| カテゴリ | 内容 |
|---|---|
| エージェントクライアント | `/mcp` の MCP サーバー。Claude Code、Codex、Cursor、Windsurf、VS Code、Claude Desktop、DeepSeek Harness（0.11.5 以降） 向けの設定とインストーラー（[integrations/mcp](integrations/mcp/)）。スキルとフックを備えたエージェントプラグイン（[mirabase/skills](https://github.com/mirabase/skills)） |
| SDK | TypeScript（`@mirabase/sdk`）、Python（`mirabase`）、Go、および Space をマウントして同期する Go 製 CLI（[docs/sdks.md](docs/sdks.md#cli)） |
| TypeScript フレームワーク | Vercel AI SDK、LangChain.js、LangGraph.js、OpenAI Agents SDK、Mastra |
| Python フレームワーク | LangChain、LangGraph、LlamaIndex、OpenAI Agents SDK、CrewAI、Google ADK |
| サンプル | ファイルとのチャット、ブランチレビュー、ユーザーごとのメモリ、リサーチアシスタント、コーディングエージェント用メモリ（[examples](examples/README.md)） |

このチェックアウトから SDK と CLI をビルドする手順は [docs/sdks.md](docs/sdks.md) を、フレームワークアダプタについては [integrations/README.md](integrations/README.md) を参照してください。

</details>

<details><summary>CLI をインストールする</summary>

`mirabase` CLI は Space のマウントと同期を行い、`mirabase web` はお使いのマシン上でコンソールを提供します（[docs/sdks.md](docs/sdks.md#cli)）。`mirabase sync` とマウントはブランチに書き込みます。変更が main と main での検索結果に反映されるのは、`mirabase branch merge` でそのブランチをマージした後です。macOS と Linux では Homebrew か npm でインストールできます。

```bash
brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase
npm install -g @mirabase/cli
```

または、[GitHub のリリースページ](https://github.com/mirabase/mirabase/releases)からお使いのプラットフォーム用のアーカイブをダウンロードしてください。

</details>

## Mirabase の拡張

API、MCP サーバー、スキル、変更フィードと Webhook、またはプラグイン（モデルプロバイダー、ファイルパーサー、処理フック）で Mirabase を拡張できます。コードそのものに手を入れる場合や、スキル、モデルプロバイダー、MCP ツール、ファイルパーサー、処理フックを追加する場合は、[docs/develop.md](docs/develop.md) から始めてください。

<details><summary>拡張ポイントとレシピ</summary>

Mirabase は次の方法で拡張できます。HTTP API（`/v2`。`GET /v2/openapi.yaml` と、エージェント向けの `GET /llms.txt` で記述）、MCP サーバー（`/mcp`。ツールセットと、`/mcp/lean` のより小さなインターフェース）、Space に保存するスキル、Claude Code プラグイン（[mirabase/skills](https://github.com/mirabase/skills)。設定は [docs/mcp.md](docs/mcp.md#claude-code)）、変更フィードと Webhook、モデルプロバイダーのプラグイン（[docs/providers.md](docs/providers.md)）、ファイルパーサーと処理フックのプラグイン。手順と、まだ拡張できない部分は [docs/architecture.md](docs/architecture.md#extending-mirabase) にあります。

</details>

## まだ用意されていないもの

現時点で足りないもの、まだテストしていないものです。計画の参考にしてください。

<details><summary>現時点で足りないもの</summary>

- **セルフホスト環境向けのコンソールは追加されたばかりです。** `mirabase web` は、Mirabase Cloud のコンソールを、接続済みのエージェント、API キー、Space のアクセス権、メンバー、レビューを含め、サインインと課金の機能なしでお使いのマシン上で提供します（[コンソール](docs/sdks.md#the-console)）。リリース済みの CLI には、Homebrew、npm、リリースのアーカイブのどれでインストールしても含まれています。コンソールのバンドルなしでソースからビルドしたバイナリ（`go build` や `go install` をそのまま実行した場合）は、代わりに小さなダッシュボードを提供します。
- **Kubernetes と AWS にはバックアップ用のコマンドがありません。** `./scripts/self-host.sh backup`、`restore`、`doctor` はスターターと単一マシン構成に対応しています。Kubernetes と AWS では、クラウドのスナップショットでバックアップしてください（[セルフホスティング](docs/self-hosting.md#backups)）。
- **未テストのデプロイ先。** CI は Helm チャートを `values-minimal.yaml` のみで kind クラスタにインストールします。それ以外の値（オブジェクトストレージとベクトルインデックスを使うデフォルト構成など）はクラスタ上でまだ実行されていません。Windows はスターターについて外部からの報告が 1 件あるだけで、メンテナーも CI も実行していません。
- **公開中のベンチマークは以前の計測結果です。** [docs/benchmarks.md](docs/benchmarks.md) に記載された数値は、[docs/measuring.md](docs/measuring.md) のすべてのルールをまだ満たしていません。LoCoMo の実行にはホールドアウト分割がなく、評価ハーネスと各問の出力もまだこのリポジトリに含まれていません。これらのルールに沿った再実行の結果で置き換えます。
- **デプロイ間で移せるのはファイルだけです。** Space のエクスポートには、各ファイルがそのパスで最新バージョンとして入ります。`ingest` で追加したテキストや会話、メモリ、バージョン履歴は、Mirabase Cloud とセルフホストのエンジンの間でも、セルフホスト環境どうしの間でも移りません。Mirabase Cloud とセルフホストのエンジンの間の移行は、まだエンドツーエンドでテストしていません（[docs/editions.md](docs/editions.md#moving-data-between-deployments)）。
- **API は 1.0 未満です。** マイナーバージョン間で変更される可能性があります（[docs/versioning.md](docs/versioning.md)）。

</details>

## ロードマップと機能リクエスト

[エンジニアリング概要](https://mirabase.io/roadmap/overview)では、各コンポーネントのコード、ガイド、今後の予定を確認できます。次に何を作るべきか教えてください。公開ロードマップ [mirabase.io/roadmap](https://mirabase.io/roadmap) では、進行中のものと計画中のものを確認できます。投票機能はまもなくそこで始まります。それまでは [Discussions > Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas) でアイデアに賛成票を入れるか、新しいアイデアを投稿してください。すでに決まっている方向性は [docs/roadmap.md](docs/roadmap.md) にあります。

<details><summary>機能のリクエストと変更の提案</summary>

- **機能をリクエストする:** [Feature request](https://github.com/mirabase/mirabase/issues/new?template=feature_request.yml) を作成してください。まず解決したい課題を、次に Mirabase にしてほしいことを書いてください。
- **まだアイデアの段階なら:** [Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas) でディスカッションを始めてください。
- 公開 API やデータモデルの変更は [GOVERNANCE.md](GOVERNANCE.md) の `rfc` プロセスに従います。

</details>

## コントリビュート

プルリクエストを歓迎します。まず [CONTRIBUTING.md](CONTRIBUTING.md) をお読みください。

<details><summary>コントリビューションのレビュー方法と始め方</summary>

プルリクエストを歓迎します。当面は、承認されたプルリクエストをメンテナーが取り込み、`landed` ラベルを付けてクローズします。作成者は共同作成者として記録されます（[理由](CONTRIBUTING.md#how-approved-pull-requests-reach-main-for-now)）。[特に手伝ってほしい分野](CONTRIBUTING.md#where-help-is-most-wanted)、受け付けない変更、環境構築、実行すべきテスト、レビューの流れについては [CONTRIBUTING.md](CONTRIBUTING.md) を参照してください。Issue やプルリクエストにどのくらいで返信があるかは [triage.md](docs/community/triage.md) にあります。Claude Code や Codex を使っている場合は [AGENTS.md](AGENTS.md) が自動で読み込まれるため、実装したい内容を伝えれば、このリポジトリの構成、コマンド、ルールを踏まえて作業を始められます。

</details>

## コミュニティ

- 質問、アイデア、事例共有: [Discussions](https://github.com/mirabase/mirabase/discussions)
- バグ報告と機能リクエスト: [Issues](https://github.com/mirabase/mirabase/issues)
- セキュリティ報告: [SECURITY.md](SECURITY.md)（公開 Issue には投稿しないでください）。保存されたコンテンツがエージェントに及ぼしうる影響: [docs/security-model.md](docs/security-model.md)
- mirabase.io とコンソールのデザイントークン、コンポーネント、スタイルガイド: [mirabase/design-system](https://github.com/mirabase/design-system)
- コントリビュート関連: [CONTRIBUTING.md](CONTRIBUTING.md) · [行動規範](CODE_OF_CONDUCT.md) · [ガバナンス](GOVERNANCE.md)
- Mirabase が役に立ったら、リポジトリにスターを付けてください。ほかの人が見つけやすくなります

<a href="https://star-history.com/#mirabase/mirabase&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date&theme=dark">
    <img alt="mirabase/mirabase の GitHub スター数の推移" src="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date" width="600">
  </picture>
</a>

## ライセンス

[Apache License 2.0](LICENSE)。[NOTICE](NOTICE) もあわせて参照してください。このライセンスには Mirabase の名称とロゴは含まれません。詳細は [TRADEMARKS.md](TRADEMARKS.md) を確認してください。
