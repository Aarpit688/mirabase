---
site: develop
description: "Change Mirabase itself: one command starts the engine and the console from a clone with reload, then worked examples add a Skill, a model provider, an MCP tool (in the engine or from a plugin), a file parser and a processing hook, and package a plugin."
---

# Develop and extend

This page is for changing Mirabase itself. From a clone, one command starts the database, the engine and the console, and restarts them when you edit the code. Five examples follow; only the MCP tool changes the engine. To build an application on the API instead, see [Build on Mirabase](https://mirabase.io/developers/build).

## Start from a clone

You need Git, Docker (Compose 2.24 or newer), Node.js 24 (`.nvmrc`), pnpm (`corepack enable pnpm`), `openssl` and `curl`. The console also needs Go 1.27.5 or newer; without Go the engine still starts.

```bash
git clone https://github.com/mirabase/mirabase.git && cd mirabase
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` stays in the foreground. It starts three things:

<!-- table: What pnpm dev starts -->
| Part | Address | Reloads when |
|---|---|---|
| Database, vector index and object store (Docker) | `127.0.0.1:54379`, `63379`, `9379` | Not applicable |
| Engine | `http://127.0.0.1:4379` | A file under `apps/mirabase-engine/src` changes |
| Console | `http://127.0.0.1:4380` | A file under `apps/developer-console/src` changes |

The first run builds the engine, migrates the database and opens a tenant called `local` with a root API key. It prints the key and a few `curl` lines. Ctrl-C stops the engine and the console; the containers and the data stay. `pnpm dev:stack:down` deletes them.

No model is configured: search works with an offline embedding (`hash`), and `POST /v2/retrieval/answer` returns `503 answer_not_configured`. To use real models, put their variables in `.env.dev` at the repository root ([Configuration](configuration.md)) and start `pnpm dev` again.

In a second terminal, load the address and the key, write a file and search for it:

```bash
eval "$(scripts/dev/stack.sh env)"
curl -s -X PUT "$MIRABASE_API_URL/v2/spaces/default/files?path=/notes/hello.md" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: text/markdown" \
  --data-binary "Mirabase keeps files, knowledge and memory in one place."
curl -s -X POST "$MIRABASE_API_URL/v2/retrieval/search" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"query": "where do files and memory live"}'
```

Open `http://127.0.0.1:4380/files` to see the same file in the console.

> [!NOTE]
> A change under `packages/` is not watched. Rebuild with `pnpm --filter "./packages/*" build`; the engine then restarts. A port that is taken is reported by name: set `MIRABASE_DEV_ENGINE_PORT` or `MIRABASE_DEV_CONSOLE_PORT`; [Troubleshooting](troubleshooting.md) lists the others.

## Add a Skill

A Skill is a file in a Space, so it needs no code. Context packs offer it to Agents by name and description.

```bash
printf -- '---\nname: release-notes\ndescription: Write release notes from the changes merged since the last tag.\n---\n\n1. Read CHANGELOG.md.\n2. Group the changes into Added, Changed and Fixed.\n' > SKILL.md
curl -s -X PUT "$MIRABASE_API_URL/v2/spaces/default/files?path=/.mirabase/skills/release-notes/SKILL.md" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: text/markdown" --data-binary @SKILL.md
curl -s -X POST "$MIRABASE_API_URL/v2/retrieval/context" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"task": "write the release notes"}'
```

The response lists the Skill as an item with `"source": "skills"`. The code that finds Skills is `skillCandidates` in `apps/mirabase-engine/src/recall/context-router/sources.ts`. The official Skills are in [mirabase/skills](https://github.com/mirabase/skills).

## Add a model provider

Embedding, rerank, answer, distillation, classification, OCR, transcription and web search are ports. A provider is a plugin: an ES module that registers an implementation under a new name. It needs no change to the engine. This one answers with the first piece of evidence instead of calling a model. Save it as `echo-answer.mjs` in the root of your clone (the file is yours; do not commit it):

```js
export default {
  name: "echo-answer",
  register(api) {
    api.answer.register("echo", () => ({
      async generateAnswer(question, contexts, onDelta) {
        const first = contexts[0]
        const answer = first === undefined
          ? `Nothing stored answers "${question}".`
          : `${first.text} [${first.label ?? first.index}]`
        onDelta?.(answer)
        return { kind: "generated", answer }
      },
    }))
  },
}
```

Select it in `.env.dev`, then stop `pnpm dev` and start it again. The command replaces the file; if yours already has settings, add the two lines by hand instead:

```bash
printf 'MIRABASE_PROVIDER_PLUGINS=%s/echo-answer.mjs\nMIRABASE_LLM_ANSWER=echo\n' "$PWD" > .env.dev
```

The answer request now returns 200 with a citation instead of 503:

```bash
curl -s -X POST "$MIRABASE_API_URL/v2/retrieval/answer" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"question": "Where do files and memory live?"}'
```

The interface of every port is the package `@mirabase/plugin-api` (`packages/plugin-api`; see [Package a plugin](#package-a-plugin)), which the engine re-exports from `apps/mirabase-engine/src/adapters/registry/plugin-api.ts`. A complete embedding plugin is `apps/mirabase-engine/src/adapters/fixtures/example-embedding-plugin.mjs`. The contracts and the conformance kit are described in [Providers and plugins](providers.md). The test that loads a plugin the way a deployment does:

```bash
pnpm --filter @mirabase/engine exec vitest run --config vitest.unit.config.ts src/adapters/registry/plugin-api.test.ts
```

## Add an MCP tool

Each tool is one definition in `apps/mirabase-engine/src/cloud-api/mcp/developer-tools.ts`. Its `run` forwards one `/v2` request, so permissions, rate limits and errors are those of the REST route. This example lists Spaces. Add the name `"mira.spaces.list"` to `DEVELOPER_MCP_TOOL_NAMES`, and the definition to `DEVELOPER_MCP_TOOLS`:

```ts
developerTool({
  name: "mira.spaces.list", title: "List Spaces", behavior: READS, group: "core",
  description: "Lists the Spaces this key can see: id, name and external_id per Space.",
  output: { type: "object", properties: { data: ARRAY_OF_OBJECTS }, required: ["data"] },
  requiredCapability: "knowledge:read", lane: "read",
  input: z.object({}).strict(),
  run: (context) => forward(context, { method: "GET", path: "/v2/spaces" }),
}),
```

Add the same name to `DevMcpToolName` in `schema/developer/mcp.tsp`. Then regenerate the tool list in the API description. The first command rewrites the generated file and reports the compiled description as out of date; the second compiles it:

```bash
pnpm --filter @mirabase/engine exec vitest run --config vitest.unit.config.ts src/contract-tests/mcp-tool-spec.test.ts -u
npm ci --prefix schema && npm --prefix schema run compile
```

The engine has restarted, so call the tool:

```bash
curl -s -X POST "$MIRABASE_API_URL/mcp" -H "Authorization: Bearer $MIRABASE_API_KEY" \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"mira.spaces.list","arguments":{}}}'
```

Run the tests for tools:

```bash
pnpm --filter @mirabase/engine exec vitest run --config vitest.unit.config.ts src/contract-tests/mcp-tool-spec.test.ts src/cloud-api/mcp/tool-recipe.test.ts src/cloud-api/mcp/token-budget.test.ts
```

> [!NOTE]
> `token-budget.test.ts` fails after you add a tool. That is its purpose: tool definitions are sent on every connection, so their size has a budget. Shorten the description, or raise the budget in the same change and give the reason in the pull request.

The longer recipe is in [Architecture](architecture.md#add-an-mcp-tool).

### Add a tool from a plugin

A self-hosted deployment can also add tools without changing the engine. A plugin registers them next to its providers, and they are listed on `/mcp` after the built-in tools. Save this as `recent-tool.mjs` in the root of your clone:

```js
export default {
  name: "recent-tool",
  register(api) {
    api.mcpTool.register({
      name: "acme.entries.recent",
      title: "List recent entries",
      description: "Lists the titles of the entries of a Space, newest first.",
      behavior: { readOnly: true, destructive: false, idempotent: true, openWorld: false },
      requiredCapability: "knowledge:read",
      lane: "read",
      inputSchema: {
        type: "object",
        properties: { space_id: { type: "string", description: "Space id." } },
        required: ["space_id"],
        additionalProperties: false,
      },
      async run({ forward }, input) {
        const listed = await forward({ method: "GET", path: `/v2/entries?space_id=${encodeURIComponent(input.space_id)}&limit=10` })
        if (!listed.ok) return listed
        return { ok: true, body: { titles: listed.body.data.map((entry) => entry.title) } }
      },
    })
  },
}
```

Add its absolute path to `MIRABASE_PROVIDER_PLUGINS` in `.env.dev`. The list is comma-separated, so keep any plugin already there and leave the other lines as they are:

```bash
MIRABASE_PROVIDER_PLUGINS=/absolute/path/to/echo-answer.mjs,/absolute/path/to/recent-tool.mjs
```

Restart `pnpm dev` and call the tool:

```bash
curl -s -X POST "$MIRABASE_API_URL/mcp" -H "Authorization: Bearer $MIRABASE_API_KEY" \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"acme.entries.recent","arguments":{"space_id":"default"}}}'
```

What a plugin tool can do is fixed by the interface:

- **`run` gets `{ forward, signal }` and nothing else.** `forward` sends one request to `/v2` as the caller of the tool. The engine verifies the caller's key again on that request, so a tool reads and changes exactly what the caller's key can. A tool that declares `knowledge:read` and forwards a write gets the route's 403 for a read-only key.
- **`forward` accepts only `/v2/` paths** without dot segments, and sets no identity header: only `if-match`, `if-none-match`, `prefer`, the content type of the body and an idempotency key.
- **A caller needs `requiredCapability`** to see the tool or call it. Arguments are validated against `inputSchema` before `run`.
- **Names carry your own prefix** (`acme.orders.list`). `mira.` and `mirabase.` are reserved.
- **Plugin tools have their own token budget**: 500 tokens for one tool, 2,500 for all of a deployment, at most 16 tools. A tool's `outputSchema` counts. Over it the engine does not start and names the tool. The built-in budget of `token-budget.test.ts` is not affected.
- **Tools are registered inside `register(api)`.** A call to `api.mcpTool.register` after it returned throws.
- **One call forwards at most 16 requests**; the next `forward` throws. Forwarded requests take the route's rate limits and quotas.
- **`behavior` is a hint for clients and is not enforced.** A tool that declares `readOnly: true` can still forward a write, and a client may skip its confirmation for such a tool. Review a plugin before you load it.
- **Tools need the developer API.** With `MIRABASE_DEVELOPER_API` off they are not listed, and the engine logs a warning at startup.
- **They are not in the API description**, not listed on `/mcp/lean`, and not listed for a key with a metadata scope. No schema file or generated list changes.

A plugin runs inside the engine process, so these are the rules of the interface and not a sandbox. Mirabase Cloud loads no plugins. A complete example with a write tool is `apps/mirabase-engine/src/adapters/fixtures/example-mcp-tool-plugin.mjs`. The tests that prove a tool cannot do what its caller cannot:

```bash
pnpm --filter @mirabase/engine exec vitest run --config vitest.unit.config.ts src/cloud-api/mcp/plugin-tools.test.ts
pnpm test:stack:up && pnpm --filter @mirabase/engine exec vitest run src/developer-api/mcp-plugin-tools.test.ts
```

<a id="package-a-plugin"></a>
## Package a plugin

`packages/plugin-api` is the plugin interface as a package of its own, `@mirabase/plugin-api`: the types of every port, of MCP tools, of file parsers and of processing hooks, the conformance kit, and a command that checks a plugin file without an engine. It has no dependencies. A plugin does not import it at run time; it is a development tool.

`templates/create-mirabase-plugin` scaffolds a project with a provider, an MCP tool, a check and a test. Neither is on npm yet, so use them from a clone:

```bash
pnpm --filter @mirabase/plugin-api build
node templates/create-mirabase-plugin/index.mjs ../my-plugin --plugin-api "file:$PWD/packages/plugin-api"
cd ../my-plugin && npm install
npm run check    # mirabase-plugin check plugin.mjs --conformance
npm test
```

`mirabase-plugin check <plugin.mjs>` applies the engine's startup rules for the export, every provider id, every tool definition, every parser and every hook, and estimates each tool's tokens; the engine counts them exactly, compiles the schemas and refuses parsers that claim a built-in format, so it has the last word. With `--conformance` it also creates each provider and runs the conformance kit on it and on each hook point (a parser's output needs a sample file: call `checkFileParser` with one); that calls the provider, so point a paid one at a local server first (`--env NAME=VALUE` passes configuration). For the OCR and ASR ports the kit checks the structure of the output and the engine validates it more strictly, so test those against a running engine as well. It exits 0 when every check passes and 1 when one fails; `--json` prints the report. The same check from a test is `checkPlugin(plugin, { conformance: true })`.

The engine's own interface (`adapters/registry/plugin-api.ts`) re-exports the package, and `plugin-api-parity.test.ts` fails when a port, parser or hook type differs between the two, or when the package's parser and hook rules accept something the engine refuses.

## Add a file parser

A new text-like file type is a plugin, not a change to the engine. The plugin registers a parser for file extensions or media types; the deployment loads it with `MIRABASE_PROVIDER_PLUGINS`. This example makes a calendar file (`.ics`) searchable by event. The whole plugin is `apps/mirabase-engine/src/adapters/fixtures/example-ics-parser-plugin.mjs`; its registration is:

```js
export default {
  name: "example-ics",
  register(api) {
    api.parser.register("ics", { extensions: [".ics"], mediaTypes: ["text/calendar"], parse: parseCalendar })
  },
}
```

`parse(file)` receives `{ filename, mime, bytes }` and returns `{ content, format?, title?, meta?, noRecallableContent? }`; `format` is `text` or `markdown`. Rules:

- The parser runs in the engine's extraction worker thread, under the same time and memory budget as the built-in parsers. A parser that never returns fails the file with `extraction_timeout`; the engine stays responsive.
- A parser must be loaded from a file. The worker loads the plugin file itself, so a parser registered in memory fails the file instead of running on the main thread.
- A matching extension wins over a matching media type. Built-in formats (`.pdf`, `.docx`, `.csv`, `.html`, `.md`, `.txt`, images, audio, video and the rest) cannot be claimed, and a file with a built-in extension is not matched by its declared media type: `scan.pdf` sent as `text/calendar` is still read as a PDF. A claim two parsers share fails startup.
- Other names the engine reads as plain text (`.json`, `.xml`, `.yaml`, `.py`, `.log`) can be claimed; the parser then reads those files instead.
- A parser that throws fails the version with `parser_plugin_failed`; the file is not read as plain text instead. Keep the plugin loaded: a claimed file that is processed after its plugin was removed is read as plain text.
- `bytes` is a `Uint8Array`. Decode it with `TextDecoder`; do not rely on Node `Buffer` methods such as `toString("utf8")`. The conformance kit passes a plain `Uint8Array`.
- The stored original stays the uploaded bytes.

Set the plugin in `.env.dev`, then stop `pnpm dev` and start it again. In another terminal, write a calendar and search for the event:

```bash
printf 'MIRABASE_PROVIDER_PLUGINS=%s/apps/mirabase-engine/src/adapters/fixtures/example-ics-parser-plugin.mjs\n' "$PWD" > .env.dev
printf 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20270115T090000Z\nSUMMARY:Launch review\nEND:VEVENT\nEND:VCALENDAR\n' > team.ics
curl -s -X PUT "$MIRABASE_API_URL/v2/spaces/default/files?path=/calendar/team.ics" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: text/calendar" --data-binary @team.ics
curl -s -X POST "$MIRABASE_API_URL/v2/retrieval/search" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" -d '{"query": "launch review"}'
```

The result's `text` starts with `## Launch review`. Check a parser of your own with the conformance kit: `checkFileParser` from `@mirabase/plugin-api` without an engine, or the stricter one in `apps/mirabase-engine/src/adapters/registry/plugin-api.ts`, which also refuses built-in formats; these tests load the example the way a deployment does:

```bash
pnpm --filter @mirabase/engine exec vitest run --config vitest.unit.config.ts \
  src/adapters/registry/plugin-extensions.test.ts src/adapters/extraction-isolation.test.ts
```

A format that is not text (an archive, an image) is still an engine change: a modality in `classifyFile` (`adapters/parsers.ts`), a task in `EXTRACTION_TASKS` (`adapters/extraction-tasks.ts`) and a branch in `apps/mirabase-engine/src/ingest/stage-parse.ts`.

## Add a processing hook

A hook is your code at a fixed point of the pipeline, registered by the same kind of plugin. There are two points:

<!-- table: Hook points -->
| Point | Runs | May | May not |
| --- | --- | --- | --- |
| `beforeIngest` | On the parsed text of each version, before anything is derived from it | Keep the text, replace it and the document's title, or reject the version with a reason | Change the format, the stored original or the title the caller declared on the entry |
| `afterRetrieve` | On a finished context pack (`POST /v2/retrieval/context`), after the permission re-check | Drop results, rewrite their text | Add a result, or change a result's title, path or the file it points to |

The example redacts e-mail addresses and phone numbers and refuses private keys (`apps/mirabase-engine/src/adapters/fixtures/example-pii-redaction-plugin.mjs`):

```js
api.hooks.register("pii-redaction", {
  beforeIngest({ text, title }) {
    if (PRIVATE_KEY.test(text)) return { action: "reject", reason: "the content contains a private key" }
    const redacted = redact(text)
    const heading = title === undefined ? undefined : redact(title)
    return redacted === text && heading === title ? undefined : { action: "replace", text: redacted, title: heading }
  },
  afterRetrieve({ results }) {
    return results.map((result) => ({ id: result.id, text: redact(result.text) }))
  },
})
```

- **Fail closed.** A hook that throws, times out (30 s before ingest, 2 s after retrieval) or answers outside the contract fails the step: the version is not indexed, or the request returns an error without content.
- **Reject.** `{ action: "reject", reason }` fails the version permanently with `ingest_rejected`; a one-line reason is shown on `GET /v2/entries/{id}/processing`.
- **Replace.** Chunks, vectors, summaries and memories are made from the returned text. Position data and table structure of that version are dropped, because they described the text before the hook; so is metadata the parser copied from the file (an e-mail's sender and recipients, an ebook's authors, a plugin parser's `meta`).
- **Title.** The document's title is indexed with the text. A parser may take it from the file (an e-mail's subject, a PDF's title), so return `title` with `replace` to store a redacted one; a title you do not return is kept.
- **No added results.** `afterRetrieve` gets results with ids `r1…rN` and answers with the ids it keeps. An id it was not given fails the request. Only `id` and `text` are read from its answer.
- **Order.** Hooks run in registration order, each on what the one before returned. A file or text written to a Space is not searchable until `beforeIngest` has seen it.

`POST /v2/retrieval/answer` reads its evidence from a context pack, so it is covered. Not covered yet:

- `afterRetrieve`: `POST /v2/retrieval/search` and reading a file's content. It rewrites a result's text, not its title or path; drop the result to withhold those.
- `beforeIngest`: the stored original, and the title and path the caller declared on the entry.
- `beforeIngest`: a memory written with `POST /v2/memories` (or a correction of one). It is active as written; the hook sees its source text later and can no longer stop it.
- `beforeIngest`: content restored by a lifecycle import, and content processed before the hook was installed. Reprocessing does not parse a version again, so only versions parsed after the hook was installed have been through it.

 The hosted service loads no plugins. Check a hook with `checkBeforeIngestHook` and `checkAfterRetrieveHook` (in `@mirabase/plugin-api`; `mirabase-plugin check --conformance` runs them); the contract is in [Providers and plugins](providers.md#hooks).

## Check before a pull request

```bash
pnpm check
```

It runs the linter and the module-boundary check, the type check of every package, and the engine's unit tests. It needs no Docker and takes about two minutes. CI also runs the tests that need a database; to run them yourself, use `pnpm test:stack:up` and `pnpm test:integration`. If you changed a page under `docs/`, run `node scripts/docs/check.mjs` ([Writing documentation](contributing-docs.md)).

<a id="next"></a>
## Next steps

- [Architecture](architecture.md): the layers, where new code goes, and how to add a `/v2` route or a migration.
- [Providers and plugins](providers.md): every port's contract.
- [Contributing](../CONTRIBUTING.md): how changes are proposed and reviewed.
