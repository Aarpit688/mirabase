# @mirabase/migrate

Moves your memories, conversations and documents from Mem0, Zep, Letta or Hindsight into Mirabase with one
command. It reads export files on your disk; it never calls the other service and needs none of its credentials.

Released with the SDKs under the same version (`0.11.4`). Apache-2.0. Hindsight support is on `main` and ships
with the next release; until then, [run it from this checkout](#from-this-checkout).

## One command per source

With Node.js 22 or later. Each command is a preview: it prints what would be written and what is left out, sends
nothing, and needs no API key. Add `--apply` to import.

| Coming from | Save this | Preview the import | What you keep |
| --- | --- | --- | --- |
| Mem0 | The memory list (`get_all` or the list endpoint) as JSON | `npx @mirabase/migrate mem0 memories.json` | Every memory, filed under its user or agent |
| Zep | Thread messages, graph edges and episodes as JSON | `npx @mirabase/migrate zep thread.json edges.json` | Conversations with their times, facts that still hold, text episodes |
| Letta | The agent file (`.af`), archival passages, message lists | `npx @mirabase/migrate letta agent.af` | Memory blocks as files, the conversation, passages as memories |
| Hindsight | The transfer archive (`.zip`) of a bank or of its documents | `npx @mirabase/migrate hindsight bank.zip` | The original text of every document, under its bank |

After the import Mirabase extracts knowledge and memories from what arrived, and each memory it extracts cites the
file version and sentence it came from. Imported documents and conversations keep a version history from then on, and the
memories built from them follow later edits.

Check the users and skipped rows in the plan. Set `MIRABASE_API_KEY` for the destination. The default is
Mirabase Cloud. For a self-hosted instance, also set `MIRABASE_API_URL` to its API address before you write.
The following command finds or creates a Space for each user ID. Rows without a user or agent ID go to
the default Space.

```sh
npx @mirabase/migrate mem0 memories.json --apply --space-per-user
```

<a id="from-this-checkout"></a>From this checkout: `pnpm --dir integrations --filter @mirabase/migrate build`, then
`node integrations/migrate/dist/cli.js <mem0|zep|letta|hindsight> <file>...`.

- **Dry run by default.** Without `--apply` the command prints how many memories, conversations, texts and files it
  would write, what it leaves out and why, and makes no network request. It needs no key.
- **Option values.** Omit `--state`, `--space`, `--space-prefix` or `--api-url` if you have no value to pass.
  A blank value or a help flag in place of a value stops the command before it sends data.
- **Safe to run again.** Every item has a key made from its id and content in the source. Keys already written are
  kept in `<first file>.mirabase-import.json` (`--state` names another file) and skipped on the next run; the same
  key is also sent as `Idempotency-Key`, which the service honours for 24 hours. An export that has grown since the
  last run adds only the new items.
- **Saving progress.** With `--apply`, the command checks that it can save the state file before contacting Mirabase.
  If the state file contains invalid UTF-8 or JSON syntax, the command stops and leaves the file untouched.
  It saves progress every 20 successful writes and at the end. If saving fails, the command stops. Some writes may
  already have reached Mirabase. Restore access to the same state file and retry the same export within 24 hours
  so the service can recognize those writes. After that, [check what arrived](#check-the-import) before you retry.
- **One Space per end user.** Mem0 and Zep file data under a user id, Hindsight under a bank. When a file holds several users the command
  stops and asks you to choose: `--space-per-user` gives each a Space found or made by that id
  (`--space-prefix mem0:` to prefix it), `--space <id>` puts everything in one Space on purpose.
- **Credentials.** Conversations and texts are sent with `redact_secrets` on; `--no-redact-secrets` turns it off.
- A failed item is reported and the rest continue; a refused key (401, 402, 403) stops the run. `--json` prints the
  plan or the report as JSON. Each item is one write against your plan's monthly writes.

## What is read

Save the exports as UTF-8 JSON. The CLI accepts a leading UTF-8 byte order mark. A file named `.jsonl` or `.ndjson`
is read as JSON Lines, one JSON value per line, for every source: the lines are read as one array. If a file
contains invalid UTF-8 or JSON syntax, the CLI names the file (and the line, for JSON Lines) without quoting its
contents and stops before sending any requests.

| Source | Files it reads | Becomes |
| --- | --- | --- |
| Mem0 | The memory list (`get_all` or the list endpoint): a bare array, `{ results }` or `{ memories }` | One memory per row (`preference` when a category says so, else `decision`); a row longer than 2,000 characters becomes a text Entry dated by `created_at` |
| Zep | A thread's messages (`{ messages }`, `{ items }` or an array); graph edges; episodes; or one object with `threads`, `edges` and `episodes` | One conversation per thread (`zep-<thread id>`, the id taken from `thread_id`, `session_id`, `thread_uuid`, `uuid` or `id`, in batches of 200 messages); one memory per fact that still holds; one text Entry per text or JSON episode |
| Hindsight | A version 1 transfer archive (`.zip`) from the document or bank export; pages of the memory list API (`{ items, total, limit, offset }`); documents saved from the document API | One text Entry per document with its original text, titled by the document id and dated by `created_at`, filed under the bank (`source_bank_id`). With `--facts`, one memory per extracted fact instead. A memory list page gives one memory per valid fact |
| Letta | An agent file (`.af`); archival passages; a message list | Memory blocks as files at `/imports/letta/<agent>/<label>.md` (the blocks in an agent's `block_ids`, and those written inside it); empty blocks are skipped and counted; one conversation per agent (`letta-<agent id>`); one memory per passage |

Mem0 memories are eligible through the end of their expiration day in UTC. The importer reads
`expiration_date` from the row. If that field is absent, it checks `metadata.expiration_date` from
the TypeScript SDK's `getAll()` for a valid `YYYY-MM-DD` date. It counts past dates as `expired`.
This check runs at import time. It does not remove memories already in Mirabase.

Left out, and counted in the report: expired or replaced Mem0 rows and graph relations; Zep facts with `invalid_at`
or `expired_at`, episodes that are thread messages, nodes; Hindsight's derived material ([below](#hindsight)); Letta system prompts, tool calls and results, reasoning,
heartbeat and login events, tools, sources and MCP servers. Only what the user and the assistant said is kept from
conversations. A Mirabase memory has no date of its own, so a memory's original `created_at` is not carried over;
conversations and texts keep their times.

In the JSON report, `summary.owners` counts planned items per owner. The empty key groups items without an owner.
For Mem0, `graph_relation` in `summary.skipped` counts each entry in a top-level `relations` array, including repeats
across files. The importer sends none of those relations.

Mem0's structured "memory export" produces a model-written extract in a shape you define, not a dump of the stored
memories, so it is not read: export the memory list instead. Zep has no export file: save the responses of its list
endpoints. Shapes were taken from each product's public API reference on 2026-11-26; a file that does not match is
refused with a message that says what was expected.

### Hindsight

```sh
npx @mirabase/migrate hindsight bank.zip                      # preview: the original documents
npx @mirabase/migrate hindsight bank.zip --apply              # import them
npx @mirabase/migrate hindsight bank.zip --facts              # preview: Hindsight's extracted facts instead
npx @mirabase/migrate hindsight page-1.json page-2.json --bank support-team   # pages of the memory list API
```

- **Checked before any write.** The archive must be schema version 1, and the number of documents and facts it
  holds must equal `document_count` and `fact_count` in its manifest. Memory list pages must together hold as many
  rows as their `total`, and agree on it. If a check fails, the command names the file and the two numbers and
  sends nothing.
- **Originals by default.** An archive carries the text each document was retained from and the facts extracted
  from it. Importing both would store the same evidence twice, so you choose: by default the original text is
  imported and Mirabase extracts its own knowledge and memories from it, each citing its source sentence. `--facts`
  imports Hindsight's facts as memories and leaves the documents out. The two views use different keys, so you can
  run one after the other on purpose. A document without `original_text` is rebuilt from its stored chunks; one
  with neither is counted as `document_without_text`.
- **Bank identity.** Everything is filed under the bank in the manifest. Several archives in one command are
  several owners: `--space-per-user` gives each bank a Space found or made by its id
  (`--space-prefix hindsight:` to prefix it). The memory list does not name its bank; pass `--bank <id>`.
- **Nothing is run.** Only `manifest.json` and `documents/*.json` are opened. Bank configuration, directives,
  webhooks, mental models, pages, observations, operation queues, attachments and history are counted from the
  manifest and the entry names and reported as left out. No configuration, webhook, tool or prompt from an archive
  is executed or sent anywhere. Embeddings are not in the archive; Mirabase computes its own.
- **A bounded reader.** The archive is read in place and never unpacked to disk. It may list up to 250,000
  entries; one entry may inflate to 64 MiB and one run to 1 GiB. An entry larger than it declares, an entry name
  that is absolute or contains `..`, an encrypted entry and a failed checksum each stop the command. The reader
  uses `node:zlib` and adds no dependency.
- Tags and metadata on documents and facts are not carried over. From the memory list, invalidated facts and
  observations are left out and counted. Hindsight's template export (`GET .../export`) carries configuration, not
  data, and is refused: export the bank or its documents.

Shapes follow Hindsight's transfer schema and OpenAPI document at commit `0f6f5c64` (read 2026-12-18).

### Letta block names

The importer turns agent names and block labels into file paths. For example, `team notes` and `team-notes`
both become `team-notes.md` in the same agent folder, and Mirabase treats names that differ only in case, such as
`Persona.md` and `persona.md`, as one file. If blocks in one run would write different contents to
the same file, the importer stops before sending anything. Rename an agent or label in a copy of the export
and preview it again. This check covers the files in that command only.

### Conversation identity across files

Zep message pages use the thread ID on the enclosing object, then the first available `thread_uuid` on a row.
A Letta API message list uses the first available `agent_id`. Both readers fall back to the file name when the
export provides no ID. Keep one thread or agent per list. Use the same `--state` file to recognize an unchanged
batch after renaming an export with an ID.

If a previous import used a file name despite an ID in the export, check that session before importing again.
The corrected session has a different import key. The importer cannot move the earlier messages for you.

A conversation keeps its session ID even when the ID exceeds the 256-byte metadata limit. In that case the
importer omits the extra `source_id` metadata field.

## Check the import

Mem0 rows, Zep facts, Letta passages and Hindsight facts (`--facts`) arrive as memories. Hindsight documents
arrive as text Entries, which a plain search does return. A plain search returns passages of files, texts and
conversations and leaves memories out. The virtual `MEMORY.md` file shows only what fits in its context budget.
Check the memory list for the destination Space. If a response contains `next_cursor`, pass it as `cursor` on
the next request. With `--space-per-user`, match the external ID to the prefix and source user ID.

```sh
# Find the destination Space ID
curl -sS "$MIRABASE_API_URL/v2/spaces?limit=100" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" | jq '{spaces: [.data[] | {id, external_id}], next_cursor}'

# Sample the newest memories in that Space
curl -sS "$MIRABASE_API_URL/v2/memories?space_id=<space id>&limit=5" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" | jq '{memories: [.data[].text], next_cursor}'

# Search with the memories in it
curl -sS "$MIRABASE_API_URL/v2/retrieval/search" -H "Authorization: Bearer $MIRABASE_API_KEY" \
  -H 'Content-Type: application/json' -d '{"query": "what does the user prefer?", "include": ["memory"]}' | jq '.data[].text'
```

`POST /v2/retrieval/context`, which builds what an agent receives for a task, includes memories without being asked.

## In code

```ts
import { readFileSync } from "node:fs";
import { applyPlan, planExport, summarize } from "@mirabase/migrate";
import { Mirabase } from "@mirabase/sdk";

const json = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync("thread.json"));
const plan = planExport("zep", JSON.parse(json), { name: "thread-42" });
console.log(summarize(plan));                                   // nothing is sent
await applyPlan(new Mirabase(), plan, { spacePerOwner: true });
```

## Test

```sh
pnpm --dir integrations --filter @mirabase/migrate test
```

The fixtures in `test/fixtures/` are invented for the tests. `--apply` is tested against a stand-in API on loopback.
