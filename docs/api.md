# REST API

How to authenticate `/v2` requests, handle errors and retry writes safely. The developer API lives under `/v2`. The OpenAPI 3.1 document is `schema/tsp-output/developer/openapi.public.yaml` (generated from the TypeSpec in `schema/developer/`); a running server also serves it at `GET /v2/openapi.yaml`, and a short guide for models at `GET /llms.txt`.

## Resources

| Group | Paths | What it is for | OpenAPI tag |
|---|---|---|---|
| Spaces and members | `/v2/spaces`, `/v2/spaces/{id}/members` | Containers for files and memories, and who may use them; a Space's [extraction settings](concepts.md#extraction-settings) (`extraction` on `PATCH /v2/spaces/{id}`: standing instructions and custom memory types) | Spaces |
| Files and tree | `/v2/spaces/{id}/files`, `.../tree` | Files by path, versions, diff, revert, the file card (`.../files/card`: summary, outline, memories, table shape, related files); directory operations. Trash and restore: `DELETE` moves a file to the trash; bring it back with `POST /v2/entries/{entry_id}/restore`, or `POST .../tree/operations` with the body `{"operations":[{"op":"restore","path":"/a.md"}]}` (use `delete_batch_id` in place of `path` to restore everything one delete removed). There is no path-based `/files/restore` | Files, Tree |
| Branches and snapshots | `.../branches`, `/v2/snapshots` | Work apart from main, review the diff, merge; read-only views | Branches, Snapshots |
| Proposals | `.../proposals`, `/v2/proposals` | Changes that wait for a reviewer | Proposals |
| Ingest and uploads | `.../ingest`, `.../uploads`, `/v2/uploads` | Texts, URLs and conversations; files over 16 MiB | Ingest, Uploads |
| Processing | `/v2/versions`, `/v2/jobs`, `.../processing` | Where a version is in parsing, indexing and distillation | Processing, Jobs |
| Retrieval | `/v2/retrieval/search`, `.../context`, `.../answer`, `.../context/{pack_id}/feedback` | Ranked passages, context packs, cited answers; all three take `as_of` to read as of an earlier time | Retrieval |
| Memories | `/v2/memories`, `.../{id}/restore`, `.../{id}/undo`, `.../{id}/provenance`, `/v2/forget-requests`; optional: `.../{id}/related` and `/v2/spaces/{id}/memory/graph` (`MIRABASE_MEMORY_LINKING=on`), `/v2/spaces/{id}/profile` (`MIRABASE_MEMORY_PROFILE=on`) | Remember, list, review, correct, forget and restore; where a memory came from; with the switches on, links between memories and a Space's profile | Memories |
| Memory dreaming (optional) | `/v2/spaces/{id}/memory/settings`, `.../memory/dreams`, `.../memory/proposals`, `/v2/memory/dreams/{id}`, `/v2/memory/proposals/{id}` | Background consolidation that proposes merges and corrections to memories, for review. Served with `MIRABASE_MEMORY_DREAMING=on`. Not to be confused with `/v2/memories` (the memories themselves) or `/v2/proposals` (file changes awaiting review) | Memory dreaming |
| Entries | `/v2/entries`, `.../{id}/card`, `.../{id}/restore` | Any stored item by id, including texts and conversations without a path; the file card by id. Trash and restore: `DELETE /v2/entries/{entry_id}` moves an item to the trash, `GET /v2/entries?trashed=true` lists the trash, `POST /v2/entries/{entry_id}/restore` brings an item back (a file with its path) | Entries |
| Knowledge (optional) | `/v2/spaces/{id}/knowledge`, `.../knowledge/items`, `/v2/knowledge/items/{id}` | A map of what a Space holds, knowledge items with their evidence, table aggregates. Served with `MIRABASE_KNOWLEDGE_MAP=on` | Knowledge |
| Principals and keys | `/v2/principals`, `/v2/api-keys`, `/v2/whoami` | People and agents, and their keys | Principals, API keys, Identity |
| Changes and webhooks | `.../changes`, `.../activity`, `.../webhooks`, `/v2/webhooks` | What changed, and signed notifications of it | Changes, Webhooks |
| Exports and imports | `.../exports`, `.../imports` | A Space's files as an archive, and back: files at their full paths, latest version only; an import puts its `path` in front of each archived path, so import at `/` to keep the paths. Memories, content without a path (texts, conversations) and version history stay behind; moving between deployments: [Self-hosting](self-hosting.md#from-the-starter-to-the-one-machine-stack) | Transfers |
| Operations | `/v2/audit/events`, `/v2/request-logs`, `/v2/usage`, `/v2/limits`, `/v2/queue` | Who did what, recent requests, usage against the deployment's limits, the processing queue | Audit, Request logs, Usage |

## Authentication

Send the key as a bearer token: `Authorization: Bearer <key>`. `GET /v2/whoami` shows the principal, capabilities and Spaces of the key, the principal's `display_name` and the key's `key_name`. Each operation lists the capability it needs under `x-mirabase-capability`.

## Errors

Errors share one envelope:

```json
{ "error": { "code": "precondition_failed", "status": 412, "message": "...", "retryable": false, "request_id": "req_..." } }
```

`code` is stable and documented per operation; `request_id` identifies the request in the server logs. Some errors add the field at fault, the current version of a file, or a job id.

## Concurrency and retries

- Reads of a file return an `ETag` (the version id in quotes). Send it back as `If-Match` on a write to make the write conditional; a mismatch is `412 precondition_failed`. `If-Match: *` requires the file to exist; `If-None-Match: *` creates only.
- A Space can require agents to send `If-Match` when they overwrite a file: see [Several agents in one Space](#several-agents-in-one-space). Without it such a write is `428 precondition_required`.
- On writes that declare the `Idempotency-Key` header, sending the same `Idempotency-Key` again with the same principal, API key and input replays the original result for 24 hours; the same `Idempotency-Key` with different input gets `409 conflict`. Merging a branch requires an `Idempotency-Key` and a `message` in the body (1 to 1000 characters, recorded on every version the merge writes to main); without either it is `422 validation_error`.
- `POST /v2/spaces/{space_id}/files/batch` binds the key to the entire ordered batch before writing its first item. A changed batch gets `409 conflict` without writing any items, even while the original is running. After an interruption or a retryable item error, resend the entire batch unchanged with the same key. Committed items replay and the remaining items run.
- During a rolling upgrade, drain in-flight batches on older API instances and route batch requests and retries only to upgraded instances. An older instance can return `500 internal_error` for an identical retry while a new reservation is pending. Older instances stored the whole batch fingerprint only at completion. For a batch they left unfinished, individual receipts cannot establish the original full input, so retry on an upgraded instance with the exact original batch and key. After rolling back to a version without this change, send unfinished batches with a new key: an older instance returns `500 internal_error` for a retry whose key still holds a pending reservation, until the reservation expires (up to 24 hours).
- A branch merge that changes only a file's `occurred_at` updates the file and its time filters while keeping the version id. Omitting the time preserves the value on main. A content proposal cannot change another owner's file attributes.
- `search`, `context` and `answer` read the header too, bound to the input: a retry with the same key and input is charged once where requests are metered, and an answer is replayed for 24 hours while everything it cited is still visible. For retrieval, different input is a new request, not a `409`.
- Authenticated `/v2` responses carry `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds until the bucket is full again); a `429 rate_limited` names the limit that was hit in `limit` (`request_rate` or `concurrency`); `ingest_backlog` and `quota_exceeded` are separate codes.
- A write that meets an Entry still held by background processing (a correction seconds after a conversation was stored, an edit right after a write) is retried by the server for up to 600 ms. If the Entry is still held, the response is `409 space_busy` with `Retry-After: 1` and `remediation.action: "wait_and_retry"`: nothing was written, so send the same request again.
- `POST /v2/jobs/{job_id}/cancel` stops a job and returns it. The request also covers work handed to the next processing step while cancellation waits. Once the response marks a version cancelled, that version cannot later be published by a queued job. Repeating the request returns the finished job unchanged. A queued job ends at once; a running tree job stops before its next chunk, so poll `GET /v2/jobs/{job_id}`; while a chunk is committing the call can return `409 space_busy` with `Retry-After`, so retry it. For a version that already finished, its summary, classification, memory, and cue steps still queued or running stop too; the version itself stays as it is. A cancelled job ends `failed` with `error.code: "cancelled"`, and work already done stays done. Maintenance jobs (`cleanup`, `purge`, `projection`) and dreams return `409 conflict`. It needs `knowledge:write`.
- Every response carries `X-Request-Id`.

## Several agents in one Space

Agents that share a Space can name themselves to each other, see what the others changed, and stop overwriting each other.

- **Display names.** An admin gives a principal a label with `display_name` on `POST /v2/principals` or `PATCH /v2/principals/{principal_id}` (1 to 64 characters after trimming, no control characters; `null` clears it). Renaming needs the same authority as changing the principal's capabilities, so an agent cannot rename itself and a read-only key cannot rename anyone. The name appears in `GET /v2/whoami`, on the actors of `GET /v2/spaces/{space_id}/activity` (`display_name`) and on change events (`actor_display_name`, `null` when unset). It is a label, not an identity: it is not unique, and permissions follow the principal id.
- **Entry attributes.** Changing only an entry’s occurrence time, metadata or memory exclusion emits one `update` on the Space change feed and keeps the version id. Repeating the same values emits nothing. A new version that also changes attributes emits just the version’s event.
- **Filters.** `GET /v2/spaces/{space_id}/changes` and `GET /v2/spaces/{space_id}/activity` take `actor_id` (only changes by this principal), `exclude_actor` (leave this principal out) and `session_id` (only writes sent with this `session_id`; only creates and updates carry a session, so deletes and moves are not listed: filter those by actor). Both actor parameters take a principal id or `me`. They combine; `actor_id` equal to `exclude_actor` is `422 validation_error`. An id that does not exist, or belongs to another account, matches nothing. On `changes` they apply to the main line only: with `branch` they are `422`.
- **Requiring `If-Match`.** The Space's owner sets `require_if_match_for_agents: true` with `PATCH /v2/spaces/{space_id}`. From then on an agent that overwrites an existing file without `If-Match` gets `428 precondition_required` (`remediation.action: "reread_and_retry"`): read the file, take its `ETag`, and send it as `If-Match`; `If-Match: *` overwrites whatever is there. Over MCP, `mira_read` of a file by path returns its `version_id`, which `mira_save` (kind `file`) takes as `if_match`. It covers `PUT` and `PATCH` of a file, `put` items of `files/batch` (per item), upload completion, revert by id or by path, and writes on a branch. Creating a file, deleting one, imports (only `on_conflict: "overwrite"` overwrites, which the caller asks for as with `If-Match: *`), branch merges, people and account Owners and Admins are not affected. Every member sees the setting on the Space; only the owner can change it.
- **Conflicts.** `activity` counts the requests in the Space answered `412 precondition_failed` or `428 precondition_required` in the period: `conflicts` overall and per actor. An agent whose writes all failed is listed with `change_count: 0`. The count comes from the request log, so it is a lower bound: a failed item inside `files/batch` is not counted, nor are requests the log dropped under its limits. A member with a `read_root` counts only its own. With `session_id` there is no `conflicts`, because the request log does not record sessions.

## Waiting for processing

A write returns once it is committed; processing continues in the background. To hold the response until the new version is searchable, send `Prefer: wait=N` on the write, for example `PUT` or `PATCH` of a file, or `ingest`:

- `N` is 0 to 10 seconds. With `for=memories` on a conversation `ingest` (`Prefer: wait=N; for=memories`), it is up to 30 seconds and waits until memories are distilled.
- A larger `N`, or one that is not a whole number, is `422 validation_error` on these requests. Upload completion, batch writes, reverts and reprocessing ignore such a value and do not wait.
- A wait that runs out is not an error: the write is committed either way.
- A write response can already show `knowledge.state: "searchable"` while indexing is still running. Then search finds the first 64 KiB of the text by its words only (its hits carry `freshness: "pending_index"`), so a long file (a manual, a CSV) answers from its beginning until the state is `indexed`. Do not treat the write response as proof that the whole file is indexed: read `GET /v2/entries/{entry_id}/processing` (`knowledge_state` `indexed`, `stage` `ready`), or send `Prefer: wait` on the write.

A request is validated before the resource it names is looked up, so a malformed request is `422` even for a Space you cannot see; a well-formed request for a Space you cannot see is `404`, the same as for one that does not exist.

`info.version` in `/v2/openapi.yaml` depends on the deployment. A server built from this repository gives its release version, the same as `service_version` in `GET /.well-known/mirabase`. Mirabase Cloud gives the version of its `/v2` contract (`2.x`) and its release only in `service_version`. [Versioning](versioning.md) says which changes count as breaking.

## Retrieval request fields

The three retrieval calls name their input differently: `POST /v2/retrieval/search` takes `query`, `POST /v2/retrieval/context` takes `task`, and `POST /v2/retrieval/answer` takes `question`. Another name is `422 validation_error`.

When a context task names an absolute file path such as `/a/README.md`, only that path in the selected Spaces gets the named-file boost. A bare `README.md` can match several directories. Other retrieval sources can still return relevant passages. Use the request scope and key permissions to limit access.

### What a search returns, and what an answer can be

- **Memories written directly are not in the default search.** `POST /v2/retrieval/search` ranks passages of files and entries. A memory you created with `POST /v2/memories` (or `memories.create` in an SDK) does not come back unless the request has `"include": ["memory"]`. To browse memories by their text, `GET /v2/memories?q=...` matches it literally, ignoring case.
- **`200` is not "answered".** `POST /v2/retrieval/answer` returns HTTP 200 with `status: "abstained"` and a `reason` (`no_evidence`, `model_abstained`, `insufficient_evidence` or `deadline_exceeded`) when it has no answer: `answer` is empty and `citations` is `[]`. Read `status` on every response, not only the HTTP code. With `deadline_exceeded` the model did not finish within the answer deadline (20 seconds by default), `partial` is `true` and `evidence` lists what it read. A slow model, a local one for example, needs more time: set `MIRABASE_DEVELOPER_ANSWER_DEADLINE_MS` (1000 to 600000; the local-model presets of `setup-models.sh` write 120000), see [Local models, Waits](local-models.md#waits). A retry with the same `Idempotency-Key` runs again.

### Find a retrieval trace

Use the `trace_id` from search or the `pack_id` from context or answer with `GET /v2/retrieval/traces/{id}`.
For a streamed answer, the `start` event carries the pack ID. When a retry replays an answer, both request logs
point to the original trace. An administrator can look up those requests with `GET /v2/request-logs?trace_id={id}`.
Request logs are written asynchronously.

To read your own traces, use a key with `knowledge:read` and no Space or metadata restrictions. Reading another
principal's trace also requires the `tenant_admin` role and `knowledge:manage`. Otherwise that trace returns 404.

## Pagination

Lists return `{data, next_cursor}`. Pass `cursor=<next_cursor>` until `next_cursor` is absent. `limit` is the page size: 20 by default, 100 at most. Search is not paginated: its `limit` is the number of results, 20 by default and 50 at most.

## Versions and compatibility

New operations, new optional request fields and new response fields can appear in any release; clients should ignore response fields they do not know. Removing a field, changing its meaning or requiring a new request field is a breaking change and follows [Versioning](versioning.md).
