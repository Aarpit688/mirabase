# Open Multi-Agent

`MirabaseStore` is a `MemoryStore` for [Open Multi-Agent](https://github.com/open-multi-agent/open-multi-agent), the TypeScript runtime for teams of agents. It keeps shared memory, checkpoints and approvals in a Mirabase Space:

- **Processes on different computers share one store.** What one agent finds, an agent in another process can read.
- **A reviewer decides in another process.** The process that waits for the decision can stay up, and the reviewer can be on another computer. `compareAndSet` is atomic across all writers, so when two reviewers decide at the same moment, the first decision counts and the other reviewer gets an error.
- **Every change stays on record.** An entry is a file, each change is a new version of that file, and, from engine 0.11.5, each version names the key that wrote it.

The store is one file that you copy into your project. There is no package to install for it.

## Install

```sh
npm install @open-multi-agent/core @mirabase/sdk
curl -fsSLO https://raw.githubusercontent.com/mirabase/mirabase/main/examples/open-multi-agent/mirabase-store.ts
```

The code on this page runs on Node.js 24 as it is, in a project with `"type": "module"` in its `package.json`. If you compile with `tsc`, import `./mirabase-store.js` instead of `./mirabase-store.ts`.

Tested with `@open-multi-agent/core` 1.28.1, `@mirabase/sdk` 0.11.8 and engine 0.11.8 on Node.js 24. CI runs Open Multi-Agent's own [contract tests](../../examples/open-multi-agent/test/memory-store-contract.ts) for a `MemoryStore`, and a [race between two processes](../../examples/open-multi-agent/test/engine.test.ts), on an engine.

## Create a Space and its keys

Give the store a Space of its own, and give the processes keys that reach only this Space. To make them you need `curl`, `jq` and an administrator's key in `MIRABASE_API_KEY`:

- **Mirabase Cloud**: a key that an Owner or Admin created in the [console](https://console.mirabase.io) with all capabilities, and without a Space or token limit. Also run `export MIRABASE_API_URL=https://api.mirabase.io`.
- **Your own engine**: the root key. For the [starter](../self-hosting.md#starter), `eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"` in the repository folder sets both variables. The starter answers only on its own computer. For processes on several computers, use Mirabase Cloud or an [engine on a server](../self-hosting.md#docker-compose-one-machine).

In the same shell, create the Space, one key for the processes that run agents, and one for the reviewer:

```bash
AUTH="Authorization: Bearer $MIRABASE_API_KEY"; JSON="Content-Type: application/json"
CAPS='["knowledge:read", "knowledge:write"]'
SPACE_ID=$(curl -fsS -X PUT "$MIRABASE_API_URL/v2/spaces/ext:release-team" -H "$AUTH" | jq -er .id)
new_key() {
  id=$(curl -fsS "$MIRABASE_API_URL/v2/principals" -H "$AUTH" -H "$JSON" \
    -d '{"kind": "agent", "display_name": "'"$1"'", "grant_capabilities": '"$CAPS"'}' | jq -er .id)
  curl -fsS -X PUT "$MIRABASE_API_URL/v2/spaces/$SPACE_ID/members/$id" -H "$AUTH" -H "$JSON" \
    -d '{"role": "editor", "write_mode": "direct"}' > /dev/null
  curl -fsS "$MIRABASE_API_URL/v2/api-keys" -H "$AUTH" -H "$JSON" \
    -d '{"actor_id": "'"$id"'", "name": "'"$1"'", "grant_capabilities": '"$CAPS"',
         "allowed_space_ids": ["'"$SPACE_ID"'"]}' | jq -er .token
}
WORKER_KEY=$(new_key release-worker)
REVIEWER_KEY=$(new_key release-reviewer)
```

`write_mode` must be `direct`. With `proposal`, a key changes only the files it created, and the reviewer's decision would fail with `403 proposal_required`. To use the keys in later shells, see [Keep, revoke and replace the key](../mcp.md#keep-revoke-and-replace-the-key).

## Use the store

Start the process with `MIRABASE_API_KEY="$WORKER_KEY"`. For your own engine, also set `MIRABASE_API_URL` on every computer: without it, the client talks to Mirabase Cloud. The key reaches one Space, so the client works in that Space:

```ts
import { Mirabase } from "@mirabase/sdk";
import { OpenMultiAgent } from "@open-multi-agent/core";
import { MirabaseStore } from "./mirabase-store.ts";

const client = new Mirabase();
const store = new MirabaseStore({ client, root: "/release-2.4" });
const orchestrator = new OpenMultiAgent();
const team = orchestrator.createTeam("release", {
  name: "release",
  agents: [researcher, writer],
  sharedMemoryStore: store,
});
await orchestrator.runTasks(team, tasks, { checkpoint: { runId: "release-2.4" } });
```

`root` is the directory of the entries, `/open-multi-agent` if you leave it out. Processes with the same Space and the same `root` share one store. Upper and lower case make no difference in a `root`.

By default, an agent is given only the results of the tasks that its own task depends on. Set `memoryScope: "all"` on a task to give its agent everything that the agents of all processes stored, each entry cut to about 200 characters.

Checkpoints and approvals go to the team's shared-memory store unless you name another one. Give every run a `runId` of its own: runs without one overwrite each other's [checkpoint](https://github.com/open-multi-agent/open-multi-agent/blob/main/docs/checkpoint.md).

## Approve from another process

The process that runs the agents suspends the run at a tool call, waits for the decision, and continues:

```ts
import { setTimeout as sleep } from "node:timers/promises";
import { getApprovalRecord, OpenMultiAgent } from "@open-multi-agent/core";

const orchestrator = new OpenMultiAgent({
  onToolCall: ({ toolName }) => ({ action: toolName === "publish" ? "suspend" : "allow" }),
});
// ... the store, the team and the tasks as above

// Starts the run, or continues it: after a decision, or after a restart of this process.
const work = () => orchestrator.restore(team, tasks, { checkpoint: { runId: "release-2.4" } });

let result = await work();
while (result.pendingApprovals?.length) {
  for (const { id } of result.pendingApprovals) {
    while (!(await getApprovalRecord(store, id))?.decision) await sleep(5_000);
  }
  result = await work();
}
```

When the run has finished, `restore()` returns its result and runs nothing again. For a new run, use a new `runId`.

The reviewer's process runs with `MIRABASE_API_KEY="$REVIEWER_KEY"` and has the same `root`. It finds the open requests, shows them to a person, and records the decision:

```ts
import { APPROVAL_KEY_PREFIX, decideApproval, getApprovalRecord } from "@open-multi-agent/core";
// ... the client and the store as above

for (const { key } of await store.list()) {
  if (!key.startsWith(APPROVAL_KEY_PREFIX)) continue;
  const record = await getApprovalRecord(store, key.slice(APPROVAL_KEY_PREFIX.length));
  if (!record || record.decision) continue;
  const { id: requestId, requestHash, content } = record.request;
  const decision = await ask(content); // your page, chat message or prompt: "approve" or "reject"
  await decideApproval(store, { requestId, requestHash, decision, reviewer: { id: "ada" } });
}
```

If another reviewer was faster, `decideApproval` throws a `DurableApprovalError` with the code `APPROVAL_CONFLICT`, and the first decision stays. The framework's guide to [durable approvals](https://github.com/open-multi-agent/open-multi-agent/blob/main/docs/durable-approvals.md) has all the rules.

From engine 0.11.5, the versions of the files show which key wrote what, and when:

```ts
for (const { path } of await client.tree("/release-2.4").toArray()) {
  for (const { created_at, written_by } of await client.files.versions(path).toArray()) {
    console.log(path, created_at, written_by?.writer_name);
  }
}
```

[examples/open-multi-agent](../../examples/open-multi-agent/) runs a researcher, a writer and a reviewer in three processes with one command, without a model key.

## Good to know

- **Requests.** Reading an entry is one request. Writing is two, a read and a conditional write, and two more each time another writer was faster. `list()` is one request per 100 entries, plus one for each entry that changed since this `MirabaseStore` last listed, so the first `list()` of a process reads every entry. The framework lists the store for every task with `memoryScope: "all"`. A `root` for each run or project keeps the lists short.
- **Limits.** On the [`free` plan](../quickstart.md#before) of Mirabase Cloud, an account has 300 read and 60 write requests a minute, 10,000 writes a month and 1 GiB of storage. Your own engine allows each key 1,200 reads and 120 writes a minute unless you [change that](../configuration.md#limits). A Space also takes only a few writes at a time. When a minute's limit is reached or the Space is busy, the store waits as long as the service asks (SDKs after 0.11.8 add a random time of up to 8 seconds) and tries again, up to eight times. After that, the call throws an error with the code `rate_limited` or `space_busy`. In our test with SDK 0.11.8, 100 writes at the same moment all succeeded, and of 200 some failed.
- **Storage.** Every version of an entry counts towards the storage. A deleted entry goes to the trash and still counts, until an administrator's key empties the trash with `POST /v2/spaces/{space_id}/trash/purge`, 100 entries a call.
- **Checkpoints.** They are most of the writes: 9 of the 13 in the example's run. Leave `checkpoint` out for a run that needs no approval and no resuming. Otherwise keep the checkpoints in this store. With another `checkpoint.store`, `restore()` replaces the shared memory with the copy in the checkpoint, and entries that other processes wrote since then are deleted.
- **One worker per run.** An approval is decided once, but it does not say which worker continues the run. When more than one could, use a [run store](https://github.com/open-multi-agent/open-multi-agent/blob/main/docs/run-store.md), which gives the run to one worker at a time. Give it a `root` of its own, or agents with `memoryScope: "all"` get its records too: `new MemoryStoreRunStore(new MirabaseStore({ client, root: "/release-2.4-runs" }), { atomicity: "cross-process" })`. The worker renews its lease every 20 seconds while it works, but not while the run waits for a decision. Every renewal is a write; a longer `leaseTtlMs` makes them fewer.
- **Who can approve.** Every key that can write to the Space can approve, the worker's key too. Do not give agents a tool that can read the key. The versions of an approval's file show which key wrote the decision, whatever `reviewer.id` says.
- **Files.** An entry is a JSON file that is named after its key. The name ends in `.mht`, so that Mirabase stores the file without indexing it. No memories are extracted from entries, and search finds an entry only until Mirabase has processed its file, usually a few seconds after the write. To make a result searchable, write it to a file of its own: `await client.files.write("/reports/launch.md", text)`.
- **Entries over 16 MiB.** When the answer to a write is lost on the way, the store sends the write again, and it is applied once. For an entry over 16 MiB this does not always work: `compareAndSet` can return false although the value was stored.

Approvals and shared memory hold what the agents wrote, word for word, tool inputs included. Give each process a key limited to what it needs; see the [Security model](../security-model.md).
