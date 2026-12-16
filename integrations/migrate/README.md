# @mirabase/migrate

Imports what you exported from Mem0, Zep or Letta into Mirabase. It reads JSON files on your disk; it never calls
the other service and needs none of its credentials.

Status: `0.11.4`, a draft, released with the SDKs under the same version. Apache-2.0.

With Node.js 22 or later, preview a Mem0 memory list saved as `memories.json`. The preview needs no API key.

```sh
npx @mirabase/migrate mem0 memories.json
```

Check the users and skipped rows in the plan. Set `MIRABASE_API_KEY` for the destination. The default is
Mirabase Cloud. For a self-hosted instance, also set `MIRABASE_API_URL` to its API address before you write.
The following command finds or creates a Space for each user ID. Rows without a user or agent ID go to
the default Space.

```sh
npx @mirabase/migrate mem0 memories.json --apply --space-per-user
```

From this checkout: `pnpm --dir integrations --filter @mirabase/migrate build`, then
`node integrations/migrate/dist/cli.js <mem0|zep|letta> <file.json>...`.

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
- **One Space per end user.** Mem0 and Zep file data under a user id. When a file holds several users the command
  stops and asks you to choose: `--space-per-user` gives each a Space found or made by that id
  (`--space-prefix mem0:` to prefix it), `--space <id>` puts everything in one Space on purpose.
- **Credentials.** Conversations and texts are sent with `redact_secrets` on; `--no-redact-secrets` turns it off.
- A failed item is reported and the rest continue; a refused key (401, 402, 403) stops the run. `--json` prints the
  plan or the report as JSON. Each item is one write against your plan's monthly writes.

## What is read

Save the exports as UTF-8 JSON. The CLI accepts a leading UTF-8 byte order mark. If a file contains invalid
UTF-8 or JSON syntax, the CLI names the file without quoting its contents and stops before sending any requests.

| Source | Files it reads | Becomes |
| --- | --- | --- |
| Mem0 | The memory list (`get_all` or the list endpoint): a bare array, `{ results }` or `{ memories }` | One memory per row (`preference` when a category says so, else `decision`); a row longer than 2,000 characters becomes a text Entry dated by `created_at` |
| Zep | A thread's messages (`{ messages }`, `{ items }` or an array); graph edges; episodes; or one object with `threads`, `edges` and `episodes` | One conversation per thread (`zep-<thread id>`, the id taken from `thread_id`, `session_id`, `thread_uuid`, `uuid` or `id`, in batches of 200 messages); one memory per fact that still holds; one text Entry per text or JSON episode |
| Letta | An agent file (`.af`); archival passages; a message list | Memory blocks as files at `/imports/letta/<agent>/<label>.md` (the blocks in an agent's `block_ids`, and those written inside it); empty blocks are skipped and counted; one conversation per agent (`letta-<agent id>`); one memory per passage |

Mem0 memories are eligible through the end of their expiration day in UTC. The importer reads
`expiration_date` from the row. If that field is absent, it checks `metadata.expiration_date` from
the TypeScript SDK's `getAll()` for a valid `YYYY-MM-DD` date. It counts past dates as `expired`.
This check runs at import time. It does not remove memories already in Mirabase.

Left out, and counted in the report: expired or replaced Mem0 rows and graph relations; Zep facts with `invalid_at`
or `expired_at`, episodes that are thread messages, nodes; Letta system prompts, tool calls and results, reasoning,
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

Mem0 rows, Zep facts and Letta passages arrive as memories. A plain search returns passages of files, texts and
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
