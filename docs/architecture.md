# Architecture

How the engine, the workers and storage fit together. For operators and contributors.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/overview-dark.svg">
  <img alt="Architecture: callers, the Mirabase API, a Space with its three layers (a file system, a knowledge base and memory) and the context compiler, workers, optional models, and storage." src="assets/overview-light.svg" width="720">
</picture>

What an agent puts in is stored and then processed into the shapes it takes out: the original with its versions, searchable knowledge, memories with sources, and a context pack for the task. Three kinds of clients use one API. A Space holds three layers over the same data, each built from the one before it: the file system (paths, versions, branches); the knowledge extracted from it (chunks, vectors, full text, tables); and memory, where the provenance record ties each memory to a file version and a sentence. The context compiler reads all three and packs what one task needs. Workers do the parsing, indexing, extraction and lifecycle sweeps in the background; models are optional. Data lives in the main database, the vector index and the object store; the [starter](self-hosting.md#starter) keeps all three in PostgreSQL and on a local disk.

One engine process can serve the API and run the workers. In larger deployments they scale separately (`MIRABASE_ROLE`).

## Components

| Component | Role | Required |
|---|---|---|
| Engine | One Node.js program (`apps/mirabase-engine`). The same image runs the HTTP API, the workers, or both (`MIRABASE_ROLE`). | Yes |
| Main database | PostgreSQL 17 (required software): tenants, files, versions, chunks, memories, keys, the job queue. Row-level security isolates tenants. The `vector` extension is not required. | Yes |
| Vector index | Qdrant, for indexed dense retrieval (`MIRABASE_SEARCH_PROJECTION_STORE=qdrant`). Without it, `pg` with `MIRABASE_PG_DENSE_SEARCH=on` searches exactly inside the engine up to `MIRABASE_PG_DENSE_MAX_POINTS` chunks per scope (the starter), and `off` is lexical only; responses say when a search was degraded. | Recommended past the starter's limits |
| Object store | For original files and large content: S3-compatible (`s3`), or a local directory on one machine (`local`, the starter). | Yes |
| Model providers | Embeddings, reranking and an LLM, reached over HTTP. OpenAI-compatible endpoints work for embeddings and the LLM, including local servers. | Optional; see [Configuration](configuration.md#models) |

There is no separate message broker: jobs are rows in the main database. Workers claim them with leases; when a worker dies its lease expires and another worker retries the job, and fencing stops a worker that lost its lease from committing results. Idle workers poll for new jobs; set `MIRABASE_JOB_NOTIFY_DATABASE_URL` to wake them at once through PostgreSQL notifications.

## Request path

1. The API authenticates the key, resolves its principal and scope, and sets the tenant for every SQL statement.
2. A write stores the original, then creates the version and its processing job in one PostgreSQL transaction. Files go to the object store; the originals of texts, URLs and conversations go where `MIRABASE_CAPTURE_ORIGIN_STORE` says (local disk by default). Uploads that are never completed are cleaned up periodically (`MIRABASE_ORPHAN_UPLOAD_CLEANUP_*`).
3. Small text written to main is searchable at once from a short-lived copy. Workers parse, chunk, embed and index the version, then distill memories when an LLM is configured.
4. Retrieval runs lexical and dense candidate searches, fuses them, applies the key's scope again, reranks, and returns passages with their version and offsets.
5. Answers are generated from those passages; citations that do not point to a passage are removed, and an answer with no supported citation abstains.

### The core loop

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/core-loop-dark.svg">
  <img alt="The core loop: a write creates a version that is searchable at once; workers index it, extract knowledge and memories, and record their provenance; edits, deletes, restores and purges carry through to the memories; a sweep retires stale memories and reports the rest." src="assets/core-loop-light.svg" width="720">
</picture>

- **Write.** Every write of new content creates an immutable version. Small text is searchable by its words on the next request; workers then parse and index it (chunks, vectors, full text).
- **Extract and record.** Workers extract knowledge and memories with the chat model and write one provenance row per supporting sentence: the memory, the file version, the quote and where it sits in the text. How many sources and mentions back a memory is the number of its rows (its evidence count). Each row also records how the memory came to change: `updates` when one memory replaces another, `forgets` when a request to forget in a conversation takes effect, and `forgotten` when a memory is forgotten through the API (`extends` and `derives` are reserved). Links between memories are a separate view: with memory linking on (`MIRABASE_MEMORY_LINKING=on`), `GET /v2/memories/{memory_id}/related` reports `updates`, `extends`, `derives`, `contradicts`, `supports` and `merged_from`.
- **Edit.** Each quote is looked for in the new version. A quote that is still there moves to the new version without a model call; one that is gone marks its row stale, and the memory stays in use until the next extraction replaces it in the same transaction, so readers never see a gap; if no replacement comes, the grace period below retires it. Each file follows only its own edits: when the same content is stored in two files (a PDF and a Markdown copy of it, say), editing one leaves the other and its memories as they were, so the two can be reported as conflicting (a date, for example) until the other copy is edited or deleted; only files with identical bytes are marked `duplicate`.
- **Delete, restore.** Deleting the file suspends its memories (hidden from every read, nothing removed). Restoring it brings the same memories back, with the same ids, without a model call.
- **Purge.** Purging the file removes its provenance rows. A memory only this file supported is deleted; one another file still supports stays, without this source.
- **Forgetting.** A sweep runs in the background (every minute; the two reporting rules every hour) and never calls a model. A row that stayed stale past the grace period (`MIRABASE_MEMORY_STALE_GRACE_MINUTES`, 6 hours by default) retires its memory, keeping it as history. A memory whose sources are all gone is reported, and deleted only with `MIRABASE_MEMORY_FORGETTING=apply`. A memory nobody has used for a long time is reported only, and only with `MIRABASE_MEMORY_FORGET_UNUSED=report`; it is never deleted for that reason. A memory forgotten through the API (`DELETE /v2/memories/{memory_id}`) is hidden at once and can be restored for 30 days (`MIRABASE_DEVELOPER_FORGOTTEN_RETENTION_DAYS`); the sweep checks that the original forget is still due in the erase transaction. A restore cancels that erase, and forgetting the same memory again starts a new retention period.

### A search or an answer

```mermaid
%%{init: {"theme": "base", "themeVariables": {"fontSize": "15px", "primaryColor": "#fafaf8", "primaryTextColor": "#141414", "primaryBorderColor": "#b9b9b5", "lineColor": "#5b7fa8", "clusterBkg": "#f4f4f1", "clusterBorder": "#8a8a8f", "edgeLabelBackground": "#f4f4f1", "tertiaryColor": "#f4f4f1", "actorBkg": "#fafaf8", "actorBorder": "#8a8a8f", "actorTextColor": "#141414", "signalColor": "#5b7fa8", "signalTextColor": "#5b7fa8", "labelBoxBkgColor": "#e3e7ee", "labelBoxBorderColor": "#27486f", "labelTextColor": "#141414", "loopTextColor": "#5b7fa8", "noteBkgColor": "#e3e7ee", "noteTextColor": "#141414", "noteBorderColor": "#27486f", "activationBkgColor": "#e3e7ee", "actorLineColor": "#8a8a8f"}}}%%
flowchart TB
  subgraph FIND["FIND"]
    direction LR
    Q["`**Question**
    search, context or answer`"] --> K["`**Check the key**
    capabilities, Spaces, roots`"] --> C["`**Find candidates**
    words, vectors, memories`"]
  end
  subgraph CHECK["CHECK AND PACK"]
    direction LR
    A["`**Recheck every hit**
    access, current version`"]:::accent --> R["`**Rank and pack context**
    within the token budget`"]
  end
  subgraph OUT["RESULT"]
    direction LR
    S["`**search**
    ranked hits`"]
    P["`**context**
    packed context`"]
    G["`**answer**
    generate from the pack`"] --> T{"`**Supported
    citation?**`"}
    T -- yes --> Y["`**Answer**
    every citation names path@version`"]
    T -- no --> N["`**Abstain**
    no supported citation`"]
  end
  FIND --> CHECK
  R --> S
  R --> P
  R --> G
  classDef accent fill:#e3e7ee,stroke:#27486f,stroke-width:2px,color:#141414
```

Candidates are only leads: before anything is returned, each one is checked again in the main database for access and for being the current version. A file merged from a branch is cited at its previous version until the merged version is indexed (usually seconds); `files.stat(...).knowledgeState === "indexed"` tells you when. Every citation in an answer names a path, a version and a position; citations without a supporting passage are removed, and an answer left with none abstains. A search returns the ranked hits, and a context request the packed context.

Entity detail reads group repeated mentions and apply the caller's current entry and Space permissions before
selecting up to 5,000 facts by newest mention. Mentions outside the selected Spaces cannot displace a visible
fact. The stale-memory sweep similarly checks the support of each individual fact before limiting its batch.
It checks support and the grace period again under the entry lock before retiring a memory. Retirement and
permanent erasure remain separate operations.

### An agent on a branch

```mermaid
%%{init: {"theme": "base", "themeVariables": {"fontSize": "15px", "primaryColor": "#fafaf8", "primaryTextColor": "#141414", "primaryBorderColor": "#b9b9b5", "lineColor": "#5b7fa8", "clusterBkg": "#f4f4f1", "clusterBorder": "#8a8a8f", "edgeLabelBackground": "#f4f4f1", "tertiaryColor": "#f4f4f1", "actorBkg": "#fafaf8", "actorBorder": "#8a8a8f", "actorTextColor": "#141414", "signalColor": "#5b7fa8", "signalTextColor": "#5b7fa8", "labelBoxBkgColor": "#e3e7ee", "labelBoxBorderColor": "#27486f", "labelTextColor": "#141414", "loopTextColor": "#5b7fa8", "noteBkgColor": "#e3e7ee", "noteTextColor": "#141414", "noteBorderColor": "#27486f", "activationBkgColor": "#e3e7ee", "actorLineColor": "#8a8a8f"}}}%%
sequenceDiagram
  autonumber
  participant A as Agent
  participant M as Mirabase
  participant R as Reviewer
  A->>M: Create a branch
  A->>M: Write files on the branch
  Note over A,M: main unchanged, not searchable yet
  A->>M: Request the merge
  rect rgb(227, 231, 238)
    M-->>R: Proposal with the diff
    alt Approve
      R->>M: Approve
      M-->>A: Merged versions (all or none, up to 1,000 paths)
    else Reject
      R->>M: Reject
      M-->>A: Rejected, main unchanged
    end
  end
```

The agent's changes stay on the branch and main does not change. When the agent's key may only propose changes (a member with `write_mode: proposal`), its merged changes to files of others become proposals; a reviewer reads each diff and approves or rejects it. Over REST that takes the header `Prefer: handling=proposal`, which the MCP tool sends itself. Without the header, or when the merge deletes a file of others, the merge is refused with `403 proposal_required` and writes nothing. New files, and files the agent created, merge directly. A reviewer with write access can also merge the branch directly. A merge of up to 1,000 paths applies all of its changes or none; a larger one runs as a job in chunks (see [Concepts](concepts.md)). Files on a branch are not searchable until they are merged; merged files then go through the core loop.

### The context compiler

`POST /v2/retrieval/context` takes a task and a token budget (`budget_tokens`, 500 to 16,000; 2,500 by default with `render: "compact"`, which is the default render, and 4,000 by default with `render: "text"` or `render: "json"`) and returns one pack:

- **Sources.** Knowledge passages, memories, files the task names, recent changes, skills (`/.mirabase/skills/<name>/SKILL.md`, by name and description) and, for an agent's key, that agent's profile. Each source gets a share of the budget that depends on the kind of task; the response says which rules applied.
- **One check for everything.** Every candidate, whatever its source, goes through the same authorisation check against the main database before it is packed: the caller's capabilities, Spaces, directory and tag limits, and whether the item is still the current version (or was current at `as_of`).
- **Tiers.** `tier` chooses how hard the search works: `fast` uses lexical search only and calls no model, `standard` (the default) adds dense search and reranking, and `deep` considers twice as many candidates.
- **Compact token count.** The compiler budgets the prompt as the agent sees it, including date annotations, credential masking and redactions requested by the user. It measures the pack again after retrieval hooks change the text. Date annotations apply only to prompt text. JSON evidence retains the source wording under the configured masking rules.
- **Conversation dates.** With `MIRABASE_TIME_ANCHORS` on, rendered context and answer evidence resolve words such as “yesterday” against the message's own UTC date. Messages without timestamps keep their relative wording. Focused excerpts restore a time or an unknown-time marker when a gap hides the next message's header. Timestamps in fenced examples set neither the date of surrounding prose nor the event time shown to the answer model.
- **Tasks with several questions.** On `fast`, a question without a match in the first read gets a short lookup of its own if that read filled the lexical candidate window or left out some of the question's words (it searches about the first 33 characters of a Chinese task, or 64 different words of an English one). The lookup can add one candidate under the same permissions. At most three lookups run, at the same time and after the first read, with up to four candidates each. The candidate limit stays fixed: an added candidate takes the place of the lowest-scored one that no question depends on. Quoted phrases skip the lookups, and so does a retrieval profile that keeps fewer candidates than the tier reads; a sentence that only says what to leave out is not looked up. A lookup that fails, or that is not finished by half of the tier's time, costs its own answer and marks the response `partial`. With lexical matches on `fast` or reranked matches on other tiers, the compiler can try a second local packing under the same budget. It keeps the alternative only if more needs get full passages and previously supported needs remain supported. On `fast`, a task match that answers none of the questions yields its slot first, then one that repeats an answer, even if the file also appears in recent changes. Named files, standing instructions, position requests, ordering by time, explicit conflict pairs and whole sheets retain their priority. A different chunk of the same file can fill a gap. Coverage is checked against the delivered evidence after trimming, masking and retrieval hooks.
- **Detail by rank.** With `render: "compact"` (`detail: "graded"`) the best items are given whole: 4 on `fast`, 3 on `standard`, 6 on `deep`. The budget sets how many items get content: one for every 625 tokens, at most 6 in total, and never fewer than the tier's whole items (so `deep` has no room for more). Items beyond the whole ones come as focused excerpts: the paragraphs that match the task, or the memory attached to the item, with one paragraph on each side. An item with no matching paragraph is given whole. The rest are one-line pointers (path or entry id and version) that the caller can read on demand: at most 6, or 2 when the pack holds excerpts. At the default budget a `standard` pack is three whole items, one excerpt and two pointers. JSON and `render: "text"` give every item in full (`detail: "full"`), and so does the pack an answer is written from. Items with the same bytes as another file in the Space are marked `duplicate`.
- **Older values are marked.** Three kinds of item carry a marker in the pack, to help the model avoid presenting an old value as the current one: an item from a version that is no longer current, a memory that was replaced (shown with the current value next to it) and, when the task asks for the current state, an item that a newer source contradicts. A memory is replaced when its file is edited, or when a later conversation gives a new value for the same single-valued attribute. Memories from two different files that disagree are both kept as current: a newer file does not replace what an older file states.
- **Following a correction.** When an older item has a `newer_source`, match it to the `citation_id` of another item in the same pack. The comparison uses the sentence most relevant to the task. Chinese sentences can follow one another without spaces, so a replica count in one sentence does not mask a changed cache lifetime in the next. If that sentence names the topic but states no value, the Chinese sentences directly after it are read up to the first value, or else those directly before it, as long as the text still fits in a pointer. For example, if two agents reported a 60-second cache lifetime and a later report says 120 seconds, follow the reference to read the later report. Citation IDs are local to a pack. Use the entry and version to refer to that evidence in another task.
- **Knowledge items (optional).** With the knowledge layer on (`MIRABASE_KNOWLEDGE_MAP=on` and `MIRABASE_MEMORY_EVIDENCE=on`; a self-hosted install and Mirabase Cloud turn both on), a passage whose content a document fact already covers is packed as that fact with its quoted sentence. With the knowledge layer on, sums, counts and averages over a stored table are computed by the engine, not by the model.
- **As of a time.** `as_of` (within the last 90 days) packs only passages of the versions that were current then, with the memories attached to them as held then; the memory view, knowledge items and recent changes describe the present and are left out. `search` and `answer` take it too. It filters today's index under today's permissions; it does not replay the past.
- **Feedback.** The response carries a `pack_id`; `POST /v2/retrieval/context/{pack_id}/feedback` records which citations the agent used.
- **Sources in the pack.** Every item carries its entry and version, and its path when it has one, so an answer written from the pack cites path and version.
- **Table cells.** When narrowing a table hit, an explicit address such as `B2` or `$B$2` takes priority within the hit. Identifiers such as `B2B` and `team_B2` stay intact for text matching, so a question about the B2B owner can select the row labelled B2B.

`search` returns ranked passages without packing, and `answer` writes from a context pack; both use the same candidate search and checks.

When typed entity cards are enabled, name and identity reads share the list of up to 128 visible entities for a
single request. Larger sets use the full access predicate on each lookup. The small-set path rechecks the original
entries, versions and Spaces before returning cards or counts. The compiler checks cited versions again before
delivery. Deleted, superseded and memory-excluded entries cannot supply cards. Expired requests start no further
statements, and an in-flight query holds its concurrency slot until it finishes.

## Code map

Everything below is in `apps/mirabase-engine/src/` unless the path says otherwise. The engine is one package; its
top-level directories and entry-point files are its modules, grouped into layers. The pure building blocks (chunking, lexical analysis,
document parsing, the database transaction helper, retrieval policy, evidence locators, text boundaries) are separate
packages under `packages/`, each with its own README and a strict layering of its own.

```mermaid
flowchart TB
  C["composition: developer-server.ts, developer-app.ts, app-shell.ts, server-runtime.ts, migrate*.ts"]
  D["delivery: cloud-api (HTTP /v2 and MCP), bootstrap, ops, starter"]
  G["application: governance (keys, principals, memberships, Space ownership)"]
  P["pipelines: jobs, ingest, processing, consolidation, dreaming, knowledge, recall"]
  M["domain: tenancy, access, authority, spaces, paths, entries, branches, organization,<br/>memory, memory-store, tables, snapshots, change-feed, fresh-text, webhooks, imports, lifecycle, tree-jobs, experience, ontology"]
  E["engine container: engine.ts (createEngine, the Engine type)"]
  A["providers: adapters (models, parsers, the plugin registry), search-projection (vector index), recognition"]
  L["platform: db, migrations, observability, object-store, costs, request-logs, requests, developer-api (configuration), hosted-seam"]
  K["kernel: domain.ts, ids.ts, engine-error.ts, contract.ts, contracts, processing-contracts, memory-model, security, conversations, prompts, tuning"]
  C --> D --> G --> P --> M --> E --> A --> L --> K
```

An arrow points from a layer to the layers it may import. A module may import its own layer and any layer below it.

Which of these directories and packages make up each part of the product (the three layers, the context compiler, the
API, the clients) is listed once, in [components.json](components.json); the
[Engineering Overview](https://mirabase.io/roadmap/overview) on mirabase.io is drawn from it, with each component's guide and
what is planned for it.

### Layers and the dependency rule

`scripts/architecture/modules.json` (`featureReport.layers`) assigns every directory of the engine to one layer, and
`pnpm check:boundaries` enforces three rules:

1. **Every directory is placed.** A new directory under `apps/mirabase-engine/src/` fails the check until it is added
   to a layer. Choose the lowest layer whose imports it needs.
2. **No new upward imports.** An inner layer importing an outer one is an upward dependency. The ones that exist today
   are listed in `scripts/architecture/engine-upward-edges.json`; any other fails the check with the file and line of
   the import. The list only shrinks: removing the last import of a listed edge is welcome, and
   `node scripts/architecture/check-module-boundaries.mjs --update-upward-edges` rewrites the list. Adding a line to
   it needs a reason in the pull request.
3. **Nothing inner reaches delivery or composition** (`allowedReverseEdges: 0`): no module outside the delivery and
   composition layers imports them.

The packages are stricter. Their code sits in `domain`, `application`, `ports` and `adapters` folders (a package has
only the ones it needs); `domain`, `application` and `ports` may not import `adapters` or any external dependency,
`domain` and `ports` may not import `application`, and a package is imported only through its root export.

Two things a contributor should know before relying on the picture above:

- **The layers are not yet a clean onion.** The engine's modules still form one large group that imports each other
  in a cycle (`pnpm check:boundaries` prints it), mostly through the `Engine` container (`engine.ts`), which
  everything receives, and through port interfaces that are declared next to their implementations in `adapters/`.
  The rules above stop it from getting worse; untangling it is on the [roadmap](roadmap.md).
- **Directory names are historical.** `cloud-api/` holds the HTTP and MCP delivery of the API together with many of
  its use cases (`file-write.ts`, `memory-commands.ts`, ...). `developer-api/` holds the deployment configuration of the
  API (`config.ts`, `plans.ts`) and the API's integration test suite, not routes.
- **Governance writes have one home.** Commands that change who may do what (issue, rotate and revoke keys, create
  principals, change memberships, hand a Space to another owner, stop the work of a revoked credential) live in
  `governance/` and are imported through `governance/index.ts`. They run in the caller's transaction, take locks in
  the order principal, key, Space, keep the data rules, and check no permission: the use case that calls them decides
  who may. Most write their own audit rows; the few that leave it to the caller (inserting a key or a principal,
  changing a principal's role or capabilities) are listed in `governance/README.md`. A route file does not import them
  directly.

For example, a new parser can read its cancellation signal from `processing-contracts/job-signal.ts` without
importing the jobs runner. Metadata validation and retrieval share `contracts/candidate-filter.ts`. Keep the
translation to SQL or a vector backend in the implementation. Shared memory layer definitions live in
`memory-model/layers.ts`, so editing a memory does not need to import the dreaming pipeline for its types.
Use `pnpm check:boundaries` when moving a contract and remove the superseded edge from the registry.

Write single-fact projections through `memory/semantic-kernel.ts` and `memory/claim-links.ts` in the caller's
transaction. The multi-entry backfill belongs in `consolidation/`. Ingestion and cleanup share the same persisted
keys in `processing-contracts/derived-keys.ts` and snapshot locators in `entries/snapshot-locators.ts`. A change to
a persisted key must account for existing data and its cleanup path.

### Where to put new code

| You are adding | Put it in | Notes |
|---|---|---|
| A type, id, error or schema shared by several modules | the kernel (`contracts/`, `domain.ts`, `engine-error.ts`) | No I/O, no imports from other layers |
| A pure algorithm with no engine dependency (text, ranking, parsing) | a package under `packages/` | Imported through its root export only |
| A model provider for an existing port | a plugin, not a change to the engine | See [Add a model provider](#add-a-model-provider) |
| A built-in adapter (a new protocol for an existing port) | `adapters/` | Selected in the port's `create*FromEnv` |
| A change to keys, principals, memberships or Space ownership | `governance/commands/`, exported from `governance/index.ts` | Permission checks stay in the calling use case |
| A rule about files, versions, paths, permissions or memories | the domain module that owns the table | Each table has one writer module, named in its header comment |
| A background step on every new version | `ingest/stage-*.ts` and `jobs/types.ts` | See the request lifecycle below |
| A retrieval source or ranking change | `recall/` (`recall/context-router/` for the context pack) | Candidates go through the one authorization recheck |
| An HTTP route | `cloud-api/resources/developer-*-routes.ts` | See [Add a /v2 route](#add-a-v2-route) |
| An MCP tool | `cloud-api/mcp/developer-tools.ts` | See [Add an MCP tool](#add-an-mcp-tool) |
| A database change | `migrations/` | See `apps/mirabase-engine/src/migrations/README.md` |
| A setting | the module that reads it, plus `docs/environment-variables.json` | Then `pnpm env:reference` |

### The request lifecycle in code

A write, from the HTTP request to an answer that cites it:

1. **Authenticate and scope.** `cloud-api/developer-routes.ts` mounts the `/v2` middleware: the key is checked in
   `access/auth/api-key.ts`, rate limits in `cloud-api/developer-limits.ts`, and every SQL statement runs with the
   tenant set (`packages/database`).
2. **Write.** `PUT /v2/spaces/{s}/files` is in `cloud-api/resources/developer-file-routes.ts`; the write itself is
   `cloud-api/file-write.ts`, which takes the Space lock (`cloud-api/space-write-transaction.ts`), resolves the path
   (`paths/`), and commits the Entry, its new version (`entries/`) and the first processing job together. The
   change is recorded in the change feed (`change-feed/feed.ts`); small text is copied to the fresh-text buffer
   (`fresh-text/buffer.ts`) so it is searchable at once. It leaves the buffer when the version is indexed, replaced
   or deleted, or fails; it stays when only indexing failed for a reason outside the text
   (`processing-contracts/index-failure.ts`), so the words are still found until a reprocess. When a current-state question finds identical excerpts
   in this buffer, the context compiler keeps the highest-ranked copy with its own date. It marks the value as
   outdated only if the conflicting source is newer than every dated copy it considered in the same Space.
3. **Jobs.** Jobs are rows in PostgreSQL. `jobs/worker-pool.ts` claims them with leases; `ingest/worker.ts` dispatches
   each stage listed in `jobs/types.ts`: `parse` (`ingest/stage-parse.ts`, parsers in `adapters/parsers.ts`, run in
   an isolated worker thread), `index` (`ingest/stage-index.ts`: chunks with `packages/chunking`, embeddings through
   the embedding port), `publish`, `projection` (`search-projection/worker.ts`, the vector index) and the side stages
   `summarize` and `distill`.
4. **Distill.** `ingest/stage-distill.ts` asks the distillation model for memories
   (`consolidation/entry-distillation.ts`) and writes one provenance row per supporting quote
   (`memory/provenance.ts`). A background sweep applies the forgetting rules (`memory/forgetting.ts`).
5. **Retrieve.** `POST /v2/retrieval/search`, `/context` and `/answer` are in
   `cloud-api/resources/developer-retrieval-routes.ts`. Candidates come from the lexical index, the vector index and
   memories (`recall/retrieval-candidates.ts`); the context compiler (`recall/context-router/route-context.ts`) plans
   the budget, rechecks every candidate against the main database and packs the result.
6. **Change and delete.** Edits, trash, restore and purge go through `lifecycle/`; the memories follow their
   provenance rows (see [The core loop](#the-core-loop)).

### The hosted seam

The open build is the engine as it is self-hosted. The hosted service adds billing, the multi-tenant console, teams
and sign-up on top, through two typed seams and nothing else:

- `cloud-api/hosted-extension.ts` is the HTTP half: hooks that `registerDeveloperRoutes` calls. `developer-app.ts`
  passes none.
- `hosted-seam/ports.ts` is the deep half: a few ports (usage charges, model-call admission, retention jobs) that are
  read when they are called. When no port is installed, each one behaves as "feature off".

`pnpm check:boundaries` fails if an open entry point reaches code that only the hosted service runs. Configuring a
hosted-only feature (for example `MIRABASE_DEVELOPER_BILLING=on`) in the open build stops startup with a message.

## Extending Mirabase

What can be extended without changing the engine: the HTTP API (`/v2`, described by `/v2/openapi.yaml`), the SDKs and
the CLI, the MCP server (`/mcp`, with toolsets), skills stored in a Space, the Claude Code plugin ([mirabase/skills](https://github.com/mirabase/skills)),
the change feed and webhooks, and plugins: model providers, file parsers and processing hooks. Adding a route, an MCP
tool or a migration is a change to the engine; the recipes below say which files to touch and which checks catch a step you missed. The recipes with
code are tests in this repository, so they keep working as the code changes.

### Add a model provider

Embedding, rerank, answer, distillation, classification, OCR, speech recognition and web search are ports. A plugin is
an ES module that registers an implementation under a new name; the deployment loads it with
`MIRABASE_PROVIDER_PLUGINS` and selects it with the port's variable. This complete embedding plugin is
`apps/mirabase-engine/src/adapters/fixtures/example-embedding-plugin.mjs`:

<!-- example: apps/mirabase-engine/src/adapters/fixtures/example-embedding-plugin.mjs -->
```js
// An embedding provider plugin. Load it with MIRABASE_PROVIDER_PLUGINS=/absolute/path/to/this-file.mjs and select it
// with MIRABASE_EMBEDDING=example-trigrams. It hashes letter trigrams into a fixed number of dimensions, so it needs no
// network and no model: useful to try the plugin interface, not to rank by meaning.
import { createHash } from "node:crypto"

function embedOne(text, dimensions) {
  const vector = new Array(dimensions).fill(0)
  const padded = ` ${text.toLowerCase()} `
  for (let index = 0; index + 3 <= padded.length; index += 1) {
    const digest = createHash("sha256").update(padded.slice(index, index + 3)).digest()
    vector[digest.readUInt32BE(0) % dimensions] += 1
  }
  const norm = Math.hypot(...vector) || 1
  return vector.map((value) => value / norm)
}

export default {
  name: "example-trigrams",
  register(api) {
    api.embedding.register("example-trigrams", ({ env }) => {
      const dimensions = Number(env.MIRABASE_EXAMPLE_EMBED_DIM ?? "256")
      if (!Number.isInteger(dimensions) || dimensions < 8 || dimensions > 4096) {
        throw new Error("MIRABASE_EXAMPLE_EMBED_DIM must be an integer from 8 to 4096")
      }
      return {
        model: "example-trigrams-v1",
        dimensions,
        async embed(texts, _kind, signal) {
          signal?.throwIfAborted()
          return texts.map((text) => embedOne(text, dimensions))
        },
      }
    })
  },
}
```

```dotenv
MIRABASE_PROVIDER_PLUGINS=/opt/mirabase/plugins/example-embedding-plugin.mjs
MIRABASE_EMBEDDING=example-trigrams
```

`apps/mirabase-engine/src/adapters/registry/plugin-api.test.ts` loads that file through `MIRABASE_PROVIDER_PLUGINS`,
selects it and runs the conformance kit on it. The types for a plugin (the plugin, the registration API,
the eight port interfaces, MCP tools and the conformance kit) are the package `@mirabase/plugin-api`
(`packages/plugin-api`), re-exported by `apps/mirabase-engine/src/adapters/registry/plugin-api.ts`; its
`mirabase-plugin check` command checks a plugin file without an engine ([Package a plugin](develop.md#package-a-plugin)).
The contract of each port and the conformance kit are described in [Providers and plugins](providers.md).

### Add a file parser

A plugin can teach the engine a text-like file type. It registers a parser for file extensions or media types with
`api.parser.register`; `classifyFile` asks the registry first, and the file is parsed by the plugin inside the
extraction worker thread, under the same time and memory budget as the built-in parsers. Built-in formats cannot be
claimed, and a file with a built-in extension is not matched by its declared media type. This is the parser and the registration of
`apps/mirabase-engine/src/adapters/fixtures/example-ics-parser-plugin.mjs`:

<!-- example: apps/mirabase-engine/src/adapters/fixtures/example-ics-parser-plugin.mjs#parser -->
```js
function unfold(text) {
  // RFC 5545: a line that starts with a space or a tab continues the line before it.
  return text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n")
}

function unescape(value) {
  return value.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim()
}

function when(value) {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/.exec(value)
  if (match === null) return value
  const [, year, month, day, hour, minute] = match
  return hour === undefined ? `${year}-${month}-${day}` : `${year}-${month}-${day} ${hour}:${minute}${value.endsWith("Z") ? " UTC" : ""}`
}

function parseCalendar(file) {
  const lines = unfold(new TextDecoder("utf-8").decode(file.bytes))
  if (!lines.some((line) => line.trim().toUpperCase() === "BEGIN:VCALENDAR")) throw new Error("not an iCalendar file")
  const events = []
  let calendar
  let event
  for (const line of lines) {
    const colon = line.indexOf(":")
    if (colon < 0) continue
    // "DTSTART;TZID=Europe/Zurich:20261121T140000": the name ends at the first ";" or ":".
    const name = line.slice(0, colon).split(";")[0].toUpperCase()
    const value = unescape(line.slice(colon + 1))
    if (name === "BEGIN" && value.toUpperCase() === "VEVENT") event = {}
    else if (name === "END" && value.toUpperCase() === "VEVENT") { events.push(event); event = undefined }
    else if (event !== undefined) event[name] = value
    else if (name === "X-WR-CALNAME") calendar = value
  }
  const sections = events.map((item) => [
    `## ${item.SUMMARY || "(untitled event)"}`,
    item.DTSTART === undefined ? undefined : `- When: ${when(item.DTSTART)}${item.DTEND === undefined ? "" : ` to ${when(item.DTEND)}`}`,
    item.LOCATION ? `- Where: ${item.LOCATION}` : undefined,
    item.DESCRIPTION ? `\n${item.DESCRIPTION}` : undefined,
  ].filter((part) => part !== undefined).join("\n"))
  return {
    content: sections.join("\n\n"),
    format: "markdown",
    title: calendar ?? file.filename.replace(/\.ics$/i, ""),
    meta: { events: events.length },
    noRecallableContent: "the calendar has no events",
  }
}

export default {
  name: "example-ics",
  register(api) {
    api.parser.register("ics", { extensions: [".ics"], mediaTypes: ["text/calendar"], parse: parseCalendar })
  },
}
```

`adapters/extraction-isolation.test.ts` loads that file through `MIRABASE_PROVIDER_PLUGINS` and proves the parser ran
off the main thread and is stopped by the budget; `adapters/registry/plugin-extensions.test.ts` runs
`checkFileParser` on it.

### Add a processing hook

Hooks are a port of two points. `beforeIngest` runs in the parse stage (`ingest/before-ingest.ts`) on the parsed text
of a version: it keeps the text, replaces it and the title, or rejects the version with a typed error (`ingest_rejected`).
`afterRetrieve` runs at the end of context routing (`recall/context-router/after-retrieve.ts`), after the permission
re-check: it drops results or rewrites their text, and an id it was not given fails the request, so it cannot add a
result. Both fail closed. This is `apps/mirabase-engine/src/adapters/fixtures/example-pii-redaction-plugin.mjs`:

<!-- example: apps/mirabase-engine/src/adapters/fixtures/example-pii-redaction-plugin.mjs#hooks -->
```js
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g
// Seven or more digits with the usual separators, optionally starting with "+"; dates such as 2026-11-21 are kept.
const PHONE = /(?<![\w.-])\+?\d[\d ()-]{5,}\d(?![\w-])/g
const DATE = /^\d{4}-\d{2}-\d{2}$/
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/

function redact(text) {
  return text
    .replace(EMAIL, "[email]")
    .replace(PHONE, (match) => (DATE.test(match) || match.replace(/\D/g, "").length < 7 ? match : "[phone]"))
}

export default {
  name: "example-pii-redaction",
  register(api) {
    api.hooks.register("pii-redaction", {
      beforeIngest({ text, title }) {
        if (PRIVATE_KEY.test(text)) return { action: "reject", reason: "the content contains a private key" }
        // The title is indexed with the text (an e-mail's subject line, a PDF's title), so it is redacted with it.
        const redacted = redact(text)
        const heading = title === undefined ? undefined : redact(title)
        return redacted === text && heading === title ? undefined : { action: "replace", text: redacted, title: heading }
      },
      afterRetrieve({ results }) {
        // Keep every result (dropping is leaving one out), with the text redacted.
        return results.map((result) => ({ id: result.id, text: redact(result.text) }))
      },
    })
  },
}
```

`developer-api/plugin-extensions.test.ts` loads both examples and runs them through the real pipeline. The contract
and what the hooks do not cover yet are in [Providers and plugins](providers.md#hooks).

### Add an MCP tool

Each tool of the developer MCP server is one definition in `cloud-api/mcp/developer-tools.ts`. `developerTool` turns
it into the entry of `tools/list` (annotations from `behavior`, JSON Schema from the zod `input`) and validates the
arguments before `run`. A real tool's `run` forwards one `/v2` request with `forward(context, ...)`, so authorization,
rate limits, audit and errors are those of the REST route and the tool adds no rules of its own. From
`apps/mirabase-engine/src/cloud-api/mcp/tool-recipe.test.ts`:

<!-- example: apps/mirabase-engine/src/cloud-api/mcp/tool-recipe.test.ts#mcp-tool -->
```ts
const echo = developerTool({
  name: "mira.example.echo",
  title: "Echo text",
  behavior: READS,
  group: "core",
  description: "Returns the text it was given. An example for contributors; not part of any tool list.",
  requiredCapability: "knowledge:read",
  lane: "read",
  input: z.object({ text: z.string().min(1).max(200).describe("Text to return.") }).strict(),
  output: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  run: async (context, input) => developerToolSuccess(context.id, { text: input.text }),
})
```

To add it to the server:

1. Add the definition to `DEVELOPER_MCP_TOOLS` and its name to `DEVELOPER_MCP_TOOL_NAMES`, with a `group` from
   `DEVELOPER_MCP_TOOLSETS`.
2. Regenerate the tool list in the API description: run
   `apps/mirabase-engine/src/contract-tests/mcp-tool-spec.test.ts` with `-u`, then `npm --prefix schema run compile`.
3. Add the tool to `DevMcpToolName` in `schema/developer/mcp.tsp`. If a skill should use it, the skill and its tool
   catalog are in [mirabase/skills](https://github.com/mirabase/skills).
4. Run `apps/mirabase-engine/src/developer-api/mcp-routes.test.ts` (it checks every tool against its route) and
   `apps/mirabase-engine/src/cloud-api/mcp/token-budget.test.ts` (tool definitions are resent on every connection, so
   their size has a budget).

A self-hosted deployment can add tools without these steps: a plugin registers them with `api.mcpTool.register`, and
`cloud-api/mcp/plugin-tools.ts` builds them with the same `developerTool`. Their `run` receives only a function that
forwards to `/v2` as the caller, they have a token budget of their own, and they are in none of the generated lists
([Add a tool from a plugin](develop.md#add-a-tool-from-a-plugin)).

### Add a /v2 route

1. Describe the operation in TypeSpec under `schema/developer/` and compile (`npm --prefix schema run compile`).
2. Register the handler in the `register*Routes` function of the matching
   `cloud-api/resources/developer-*-routes.ts`; put the use case in its own module, not in the handler.
3. Check the capability with `requireCapability`, and take the Space write slot (`withSpaceWriteSlot`) in a write
   route that has a Space in its path.
4. Add the route to the route-table checks, which fail for a route they do not know:
   `apps/mirabase-engine/src/developer-api/write-root-guard.test.ts`,
   `apps/mirabase-engine/src/developer-api/read-root-guard.test.ts`,
   `apps/mirabase-engine/src/developer-api/space-write-slot.test.ts` and
   `apps/mirabase-engine/src/developer-api/key-metadata-scope.test.ts`.
5. Add an error code, if any, to the remediation table in `cloud-api/developer-remediation.ts`.

### Add a migration

Follow `apps/mirabase-engine/src/migrations/README.md`: migrations are numbered, checksummed and never edited after
release.

### Not extensible yet

There is no registry for chunkers, storage drivers, memory kinds or file types that are not text (archives, images);
those are changes to the engine, so open an issue first. Hooks do not cover search results, file reads, account memories or lifecycle imports yet
([Providers and plugins](providers.md#hooks)). A
separately versioned plugin package, a chunker registry, memory kinds and more hook points are planned
([roadmap](roadmap.md)).
