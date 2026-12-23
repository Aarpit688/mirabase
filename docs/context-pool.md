# Give an agent a handoff from several Spaces

A release lead has fourteen regional reports. They all give the launch date. A separate operations Space
holds the approval owner and the alert threshold. The owner changed after the first handoff. Can a new
session get all three decisions, with their current sources, in 500 tokens?

Yes. The [Spaces](concepts.md#space) a key can read are a **shared context pool**: every agent draws on the
same files, knowledge and memory, and each request gets its own [context pack](glossary.md) for one task, within
a token budget and with a citation for every item. Documents stay in the Spaces they are in. A release
coordinator and an operations agent can ask the same pool and get different packs, each limited to what its key
may read.

## Run the handoff

You need a checkout, Node.js 24, pnpm and the [starter prerequisites](self-hosting.md#what-you-need). No chat
model and no provider key: everything runs on your machine. The 0.11 images do not have the retrieval this
example needs, so the third command builds the engine from your checkout, which takes 6 to 15 minutes the first
time. If the starter already runs here, that command replaces its engine and keeps its data:
[back up first](self-hosting.md#backups).

```bash
pnpm install --frozen-lockfile
pnpm --filter @mirabase/sdk build
MIRABASE_IMAGE=mirabase-engine:local docker compose -f compose.quickstart.yml up -d --build --wait
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
node examples/context-pool.mjs
```

It ends with each fact, its citation and the version it came from:

```text
[c3] Monday  /regions/Nairobi.md @ ver_758d3caf37abcd4e
[c2] Rina  /oncall.md @ ver_8a8665238f1ab47b
[c1] 840  /paging.md @ ver_8bde9ecec88d2bde
405 of 500 tokens used. Pass pack.rendered.text to the agent.
Release Space alone confirms Monday. It has no approval owner or paging threshold.
```

The [script](../examples/context-pool.mjs) creates two new sample Spaces per run, leaves the files there
for inspection and prints both IDs. It changes the approval owner from Dana to Rina with an `If-Match`
precondition, waits for indexing, then opens a new SDK client with the same local credentials.

| Evidence to check | Where to verify it |
| --- | --- |
| Monday | A report under `/regions/` in the release Space |
| Rina | `/oncall.md` in operations, at the version returned by the update |
| 840 errors per hour | `/paging.md` in operations, at the version returned by the write |

The script checks all three facts against the rendered prompt, citation IDs and version IDs. It then asks
the same question with only the release Space in scope. The date remains, while the approval owner and
threshold are absent. Treat those two as unknown for that request.

The starter `env` command loads a root key. Use it only in the setup shell. Give each real agent a
[dedicated scoped key](mcp.md#give-the-agent-its-own-key). Selecting Spaces narrows one request.
A key's permissions bound what the agent can request at all.

## Use it in an application

```ts
const pack = await mb.context(
  "What is the Quokka regional deployment launch date? Who owns rollback approval? What is the paging threshold?",
  { spaces: [release.id, ops.id], tier: "fast", render: "compact", budget_tokens: 500 },
);
```

1. Send `pack.rendered.text` as reference material. Budget separately for instructions, the user question and tools.
2. Resolve a citation like `[c2]` against `pack.items` in **this response**. Keep its `space_id`, `entry_id` and
   `version_id` alongside the answer. Citation numbers can change between requests.
3. For an edit that matters, compare `version_id` with the write receipt. A `pending_index` passage comes
   from the fresh text buffer. Indexing and memory extraction can finish at different times.
   [Wait for processing](api.md#waiting-for-processing) when the next step needs both.
4. An absent passage can reflect scope, ranking or budget. If a decision depends on it, request that
   question separately or read the specific source. Avoid filling a missing fact from an older conversation.

The [Context Compiler](architecture.md#the-context-compiler) looks at the questions of a task separately. When
many passages answer the same one, it makes room for the others within the same budget. On `fast` it does so
without calling a model, by the words of each question, and looks up at most three crowded-out questions per
request. Questions look alike there when a name they all repeat mixes letters and digits, or has two or more words
and makes up at least half of a question's content words, as in "What is the Project Quokka quota?". Ask those
separately, or use `standard` with a [reranker](models.md#reranker), which scores the first three questions on
their own.

## Reproduce the checks

The [integration test](../apps/mirabase-engine/src/developer-api/context-pool.test.ts) uses PostgreSQL,
the HTTP routes, a restricted key, a test vector index and a deterministic reranker. It exercises all
three tiers, a saturated lexical search, narrower scope and three Chinese notes before indexing.
Run it from the repository root with Docker and the workspace dependencies installed.

```bash
pnpm test:stack:up
pnpm --filter @mirabase/engine test src/developer-api/context-pool.test.ts
pnpm test:stack:down
```

For a separate retrieval experiment, the [evaluation script](../scripts/quality/context-pool-eval.mjs)
contains eight English and Chinese tasks with three expected facts each. Run it with the local SDK and
starter from above. Seeding creates eight additional sample Spaces. Run the second command again on the
same database to compare compatible builds without changing file versions.

```bash
node scripts/quality/context-pool-eval.mjs seed > /tmp/mirabase-sample.json
node scripts/quality/context-pool-eval.mjs run /tmp/mirabase-sample.json > /tmp/mirabase-packs.jsonl
```

Each line records a `fast` request at 500 or 1,000 tokens, the complete rendered text, cited versions,
token count and elapsed SDK time. A fact must appear in the prompt and in an item tied to an expected
source version, with the item's citation in the prompt. The sample tests one failure mode, many reports
about one part of a task crowding out the others. The data is synthetic, and the check is whether each fact
reaches the prompt with its citation. For answer accuracy, use the [measurement protocol](measuring.md).

Stop the starter with `docker compose -f compose.quickstart.yml down`. This retains the sample files.
