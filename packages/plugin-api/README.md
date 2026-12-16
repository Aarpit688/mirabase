# @mirabase/plugin-api

The public interface of [Mirabase](https://mirabase.io) plugins, with nothing else in it: no engine, no dependencies.

A plugin is one ES module that a self-hosted Mirabase loads at startup (`MIRABASE_PROVIDER_PLUGINS=/absolute/path/plugin.mjs`). It can register:

- **model providers** for eight ports: embedding, rerank, answer, distill, classify, OCR, transcription and web search;
- **MCP tools**, listed on the deployment's `/mcp` after the built-in tools.

This package has the types of both, the conformance kit that checks a provider against its port, and a command that checks a plugin file without an engine.

To create a project, follow the [plugin generator instructions](../../templates/create-mirabase-plugin/README.md).
For an existing project, build this package locally. It is not yet on npm. Start at the root of a
[Mirabase checkout](../../docs/develop.md#package-a-plugin) with dependencies installed. The example assumes your project is in
`../my-plugin` and contains `plugin.mjs`.

```sh
pnpm --filter @mirabase/plugin-api build
repo="$PWD"
cd ../my-plugin
npm install --save-dev "file:$repo/packages/plugin-api"
npx --no-install mirabase-plugin check plugin.mjs --conformance
```

Keep the checkout in place while the project uses the local dependency. The conformance check calls your providers.
Use local test endpoints to avoid charges.

## A plugin

```js
/** @type {import("@mirabase/plugin-api").MirabasePlugin} */
export default {
  name: "acme",
  register(api) {
    // A provider: select it with MIRABASE_EMBEDDING=acme-embed.
    api.embedding.register("acme-embed", ({ env }) => ({
      model: "acme-embed-v1",
      dimensions: 1024,
      async embed(texts, kind, signal) { /* call your model; one L2-normalized vector per text, in order */ },
    }))

    // An MCP tool.
    api.mcpTool.register({
      name: "acme.entries.recent",
      title: "List recent entries",
      description: "Lists the titles of the entries of a Space, newest first.",
      behavior: { readOnly: true, destructive: false, idempotent: true, openWorld: false },
      requiredCapability: "knowledge:read",
      lane: "read",
      inputSchema: { type: "object", properties: { space_id: { type: "string" } }, required: ["space_id"], additionalProperties: false },
      async run({ forward }, input) {
        const listed = await forward({ method: "GET", path: `/v2/entries?space_id=${encodeURIComponent(String(input.space_id))}` })
        return listed.ok ? { ok: true, body: { titles: listed.body.data.map((entry) => entry.title) } } : listed
      },
    })
  },
}
```

## What an MCP tool can do

`run(context, input)` receives `{ forward, signal }` and nothing else. `forward` sends one request to the public `/v2` API **as the caller of the tool**: the engine verifies the caller's key again on that request, so capabilities, key narrowing, Space access, rate limits, quotas and audit are those of the REST route. A tool therefore reads and changes exactly what its caller could with the same key.

- `forward` accepts paths that start with `/v2/` and have no dot segments. It sets no identity header: only `if-match`, `if-none-match`, `prefer`, the content type of the body and an idempotency key. Anything else makes it throw.
- A caller needs the tool's `requiredCapability` to see or call it. Arguments are validated against `inputSchema` before `run`.
- Names are dot-separated lowercase with a prefix of your own (`acme.orders.list`). `mira.` and `mirabase.` are reserved.
- Tool definitions are resent with every tool listing, so their size is budgeted separately from the built-in tools: 500 tokens for one tool, 2,500 for all plugin tools of a deployment, 16 tools at most, descriptions of at most 300 characters. A tool's `outputSchema` counts. The engine counts exactly at startup and does not start over the budget; `estimateMcpToolTokens` and the check command give an estimate.
- Register tools inside `register(api)`: `api.mcpTool.register` throws once it has returned. One call of a tool forwards at most 16 requests.
- `behavior` is a hint for clients and is not enforced: a tool that declares `readOnly: true` can still forward a write. Review a plugin before loading it.
- Plugin tools are not part of the published API description and are not listed on `/mcp/lean`. They need the developer API (`MIRABASE_DEVELOPER_API=on`).

A plugin runs inside the engine process, so this is the contract of the interface and not a sandbox. The hosted service loads no plugins.

## `mirabase-plugin check`

```
mirabase-plugin check <plugin.mjs> [--conformance] [--unscored-rerank] [--env NAME=VALUE]... [--json]
```

Checks the export, every provider id and every MCP tool with the rules the engine applies at startup; token counts are estimates, and the engine counts exactly. With `--conformance` it also creates each provider and runs the conformance kit on it; that calls the provider, so point a paid one at a local server first. For the OCR and ASR ports the kit checks the structure of the output; the engine validates it more strictly. Exit code 0 when everything passes, 1 when a check fails, 2 for a usage error.

The same from code, for a test:

```js
import { checkPlugin } from "@mirabase/plugin-api"
import plugin from "./plugin.mjs"

const report = await checkPlugin(plugin, { conformance: true })
assert.equal(report.ok, true)
```

The kit is also exported one port at a time: `checkEmbeddingProvider`, `checkRerankProvider`, `checkAnswerProvider`, `checkJsonChatProvider` (distill and classify), `checkWebSearchProvider`, `checkOcrProvider` and `checkAsrProvider` (the last two take a sample file).

## Compatibility

The engine re-exports these types from `apps/mirabase-engine/src/adapters/registry/plugin-api.ts`, and a test there fails when the two differ. A plugin needs no build step and no runtime import from this package: the types and the check are development tools.

Checks: `pnpm --filter @mirabase/plugin-api build`, then `test`, `test:contract` and `typecheck`. Apache-2.0.
