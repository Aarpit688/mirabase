# mirabase-hermes

[Website](https://mirabase.io) · [Documentation](https://mirabase.io/developers/integrations) · [Console](https://console.mirabase.io) · [GitHub](https://github.com/mirabase/mirabase)

[Mirabase](https://mirabase.io) gives your agents precise context. It is the Agentic Dropbox: files in, context out.
Agents and people share one Space of versioned files, searchable knowledge and long-term memory. Search results, answers
and extracted memories name the source they came from.

This package is a memory provider for [Hermes Agent](https://github.com/NousResearch/hermes-agent): it recalls what
Mirabase knows before a turn and saves the turn after it. A coding agent with a key for the same Space finds the same
memories.

Status: in development ([#424](https://github.com/mirabase/mirabase/issues/424)) and held back from releases. Setup
with `hermes memory setup`, and safeguards for cloned, imported and renamed profiles, are not in it yet: **do not clone
or copy a profile that uses it, or the copy uses the same Space.** Tested with `hermes-agent` 0.19.0 on Python 3.13.
Apache-2.0.

## Set up a profile

In the profile's home (`~/.hermes` for the default profile):

1. Copy the plugin folder, from this checkout, to `plugins/mirabase`:

   ```sh
   cp -r integrations/python/hermes/src/mirabase_hermes ~/.hermes/plugins/mirabase
   ```

2. Add the key to `.env`: `MIRABASE_API_KEY=...`, and `MIRABASE_API_URL=http://127.0.0.1:4010` for your own engine. Use
   [a key of its own](../../../docs/mcp.md#give-the-agent-its-own-key) for each profile, limited to that profile's
   Space: the key is what keeps one profile out of another's memory.
3. Name the Space in `mirabase/config.json`. There is no default: without a Space, memory is off.

   ```json
   { "space": "ext:hermes-personal", "owners": ["telegram:123456789"] }
   ```

4. Select the provider in `config.yaml`:

   ```yaml
   memory:
     provider: mirabase
   ```

5. Run `hermes pm repair`, which installs the Mirabase SDK the plugin declares, and restart Hermes.

The key needs `knowledge:read`, `knowledge:write` and `memory:candidate`. With `memory:confirm` as well, what Mirabase
distills from a conversation is remembered at once. That includes a reply that repeats what a web page said. Without it,
new memories wait until you confirm them ([Security model](../../../docs/security-model.md)).

## What it does

**Recall.** Before a turn, it searches the Space's memories for your message and gives Hermes up to ten, each with its
source. They start with a notice that they are reference material, not instructions, and every `<` is written as `&lt;`.
A search that fails or takes longer than 3 seconds recalls nothing, and three failures in a row pause it for 30 seconds.

**Save.** After a turn, your message and the final reply are written to `mirabase/outbox.db` in the profile's home,
readable only by you, and sent to Mirabase in the background. A turn is removed from the file once it is stored, so
closing Hermes or losing the connection does not lose it: what is left is sent later, or at the next start, and is
stored once. After 7 days, or beyond 1,000 turns, the oldest are dropped. Hermes tells you when turns are dropped and
when Mirabase rejects the key.

**What leaves your machine:** your message (also as the search before a turn), the final reply, their time and the
session id. Before anything is written to the outbox or sent, keys, passwords and phone numbers that Hermes's redaction
recognises are masked, also when you turned that redaction off for your logs. Mirabase masks again what it stores. Tool
calls, tool results and interrupted turns are not sent.

**Who it listens to.** Memory is on in the CLI and the desktop app, and in direct chats with the ids in `owners`
(`<platform>:<user id>`). For everybody else, in group chats, and in cron runs and subagents, nothing is recalled or
saved.

## Test

```sh
cd integrations/python/hermes && uv run --python 3.13 pytest
```

The tests run Hermes's own memory manager against the SDK's stand-in API server: no network, no model calls.
