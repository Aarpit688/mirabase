# Open-source memory and context systems for AI agents, compared

This page compares open-source systems that keep an AI agent's memory, knowledge or files outside the context window: what each one stores, and under which license. Mirabase maintains the page and is one of the projects in the table. The table was checked against each project's repository and documentation on 2026-12-22.

| Project | License | What it stores | Hosted option |
|---|---|---|---|
| [Mirabase](https://github.com/mirabase/mirabase) | Apache-2.0 | [Versioned files, the knowledge base built from them, and long-term memories](concepts.md); each extracted memory cites the version and sentence it came from | [Mirabase Cloud](https://mirabase.io), the same engine and API |
| [OpenViking](https://github.com/volcengine/OpenViking) | AGPL-3.0 for the server; Apache-2.0 for the SDKs and CLI | Resources, memories and skills in a [virtual filesystem](https://docs.openviking.ai/en/features/filesystem) under `viking://` | Yes |
| [Mem0](https://github.com/mem0ai/mem0) | Apache-2.0 | [Facts extracted from conversation messages](https://docs.mem0.ai/core-concepts/how-it-works) | Yes |
| [Graphiti](https://github.com/getzep/graphiti), from Zep | Apache-2.0 | A knowledge graph built from episodes such as messages and text | Yes, as part of Zep, a separate managed service |
| [Letta](https://github.com/letta-ai/letta-code) | Apache-2.0 | A [git-backed directory of Markdown files](https://docs.letta.com/concepts/memfs) that the agent edits | Yes |
| [Cognee](https://github.com/topoteretes/cognee) | Apache-2.0 | Documents and the knowledge graph built from them, grouped in [datasets](https://docs.cognee.ai/core-concepts/further-concepts/datasets) | Yes |
| [Hindsight](https://github.com/hindsightai/hindsight) | MIT | Facts, experiences, observations and mental models, kept in [memory banks](https://hindsight.ai/oss) | Yes |
| [MemOS](https://github.com/MemTensor/MemOS) | Apache-2.0 | [Memories from conversations and from knowledge base files](https://memos-docs.openmem.net/memos_cloud/features/knowledge_base) | Yes |
| [Basic Memory](https://github.com/basicmachines-co/basic-memory) | AGPL-3.0 | Markdown files that people and agents both read and write | Yes |

For most of these systems, [mirabase.io/compare](https://mirabase.io/compare) goes further: it checks seven file and memory capabilities against each vendor's public documentation, and every vendor verdict links to its source. Mirabase is the only one marked "Yes" on all seven.

## Mirabase and OpenViking

Both keep an agent's context as files at paths. They differ in what happens when a file changes, in how each agent's access is limited, and in the license of the server.

| | Mirabase | OpenViking |
|---|---|---|
| Files | Paths in a Space, over REST, MCP, the TypeScript, Python and Go SDKs and the `mirabase` CLI, which can also mount a branch as a folder | Paths under `viking://`, over HTTP, MCP, SDKs and the `ov` CLI |
| Versions | Every change to a file is a version, with no commit step (work on a branch becomes versions when it is merged); compare any two and revert in one call | A [snapshot](https://docs.openviking.ai/en/features/snapshots) is committed explicitly; it can be compared and restored |
| Memories | Extracted from files and conversations; each cites the source version and sentence, is updated when the file changes and hidden when the file is deleted | Extracted when a [session](https://docs.openviking.ai/en/features/memory-and-sessions) is committed; `memory_diff.json` records what that session added, changed or deleted. Deleting a resource [keeps the existing memories](https://docs.openviking.ai/en/reference/api/resources) |
| Permissions | A key, a role, and a read and a write folder for each agent | [Access lists](https://docs.openviking.ai/en/features/access-control) on shared resource directories, off by default; each user's memories are private to that user |
| Server license | Apache-2.0 | AGPL-3.0 |

## Where Mirabase fits

Four common needs, and what Mirabase does about each.

### I switch between coding agents and explain the project every time

Put the plan, the decisions and the conventions in one Space and connect each agent to it. Claude Code, Codex, Cursor and other MCP clients read the same files and memories, and each version names the connection that wrote it. Start with the page for your client: [Claude Code](integrations/claude-code.md), [Codex](integrations/codex.md), [Cursor](integrations/cursor.md).

### Several agents edit the same files and overwrite each other

Mirabase refuses an edit that is based on an outdated version when the agent sends `If-Match`, and a Space owner can require it. An agent can also work on a branch, or hand its change in as a proposal that a person approves ([Several agents in one Space](api.md#several-agents-in-one-space)).

### I need to know where an answer came from

Each extracted memory cites the file version and the sentence behind it, an answer cites file versions, and the answer endpoint abstains when nothing stored supports a reply. When a source file changes, the memories taken from it are updated in the background ([Concepts](concepts.md)).

### My chat product should remember each user

Give every end user a Space of their own, addressed by your own user id, and send the conversations to it. Name that Space in each request, or pin an SDK client to it, and search, context and memories stay inside it ([One Space per end user](concepts.md#one-space-per-end-user)). A forgotten memory can be restored for 30 days by default ([FAQ](faq.md#can-a-memory-be-forgotten-and-can-that-be-undone)).

## Moving from one of them

`@mirabase/migrate` reads the export files of Mem0, Zep and Graphiti, Letta, Hindsight, MemOS, Cognee and others from your disk, and prints what it would write before it writes anything ([formats and steps](../integrations/migrate/README.md)).

## Corrections

If your project is described wrongly here, or its documentation has changed, [open an issue](https://github.com/mirabase/mirabase/issues) with the link, and we will check the row again.
