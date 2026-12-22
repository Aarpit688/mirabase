# Approve an agent's action from another process

A researcher and a writer, built with [Open Multi-Agent](https://github.com/open-multi-agent/open-multi-agent), run in
two processes and share what they find. The writer wants to publish a release note, so its run stops for a decision
while its process stays up. A reviewer in a third process reads the request and decides, and the run goes on. The three
share nothing but a Mirabase Space. A script plays the model, so you need no model key.

[mirabase-store.ts](mirabase-store.ts) is the part to take with you: Open Multi-Agent's `MemoryStore` in one file. The
[guide](../../docs/integrations/open-multi-agent.md) shows how to use it in your own project.

## Run on a local starter

Use Node 24, pnpm and a [starter](../../docs/self-hosting.md#starter). From the repository root, install the examples
once and start the engine:

```sh
pnpm install --frozen-lockfile
node examples/scripts/setup.mjs
docker compose -f compose.quickstart.yml up -d --wait
```

Then load the starter's address and key, and start the three processes:

```sh
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
pnpm -C examples/open-multi-agent start
```

```text
researcher (process 73958)  found: Version 2.4 starts in 210 ms. Version 2.3 needed 900 ms.
writer     (process 73959)  wrote a release note from the finding, and waits for a decision
reviewer   (process 73960)  reads the request: publish {"text":"Faster start. Version 2.4 starts in 210 ms. Version 2.3 needed 900 ms."}
reviewer   (process 73960)  approved
writer     (process 73959)  published: Faster start. Version 2.4 starts in 210 ms. Version 2.3 needed 900 ms.
writer     (process 73959)  finished: The note is out.
```

Each run has a name and a directory of its own in the Space `example-open-multi-agent`, which the first run creates.

## Decide yourself, or on another machine

Start only the researcher and the writer. The command prints the name of the run and waits:

```sh
pnpm -C examples/open-multi-agent start --no-reviewer
```

Decide in a second terminal, with the address and the key loaded as above and the name that was printed:

```sh
pnpm -C examples/open-multi-agent reviewer demo-mxyx73hw
```

It shows the request and asks `approve or reject?`. The same command works on another machine that has this repository
with the examples installed, and `MIRABASE_API_URL` and `MIRABASE_API_KEY` set. The starter only answers on its own
machine: for this, use Mirabase Cloud or an [engine on a server](../../docs/self-hosting.md#docker-compose-one-machine).

## Files

| File | What it does |
| --- | --- |
| [mirabase-store.ts](mirabase-store.ts) | The store. It needs only `@mirabase/sdk` and `@open-multi-agent/core` |
| [researcher.ts](researcher.ts) | Runs one task and exits. Its result stays in the shared memory |
| [writer.ts](writer.ts) | Waits for the result, stops at the approval, waits for the decision, and finishes the run |
| [reviewer.ts](reviewer.ts) | Finds the open request, shows it, and records the decision |
| [common.ts](common.ts) | The store, the scripted model, and two small helpers for the three scripts |
| [start.ts](start.ts) | Starts the three scripts as three processes |

## Tests

The type check and the offline tests need no engine and no key:

```sh
pnpm -C examples/open-multi-agent typecheck
pnpm -C examples/open-multi-agent test
```

`test:engine` runs the same cases on an engine: Open Multi-Agent's own
[contract tests](test/memory-store-contract.ts) for a `MemoryStore`, and unusual keys and values. It adds a race between
two processes for 200 keys, two reviewers who decide at the same moment, answers that are lost on the way, and this
example. The tests work in a Space that they delete at the end; the run of the example stays in
`example-open-multi-agent`. They send more requests in a minute than the starter allows, so raise its
[limits](../../docs/configuration.md#limits) first:

```sh
printf 'MIRABASE_DEVELOPER_READ_RPM=60000\nMIRABASE_DEVELOPER_WRITE_RPM=60000\n' >> .env
docker compose -f compose.quickstart.yml up -d --wait engine
pnpm -C examples/open-multi-agent test:engine
```
