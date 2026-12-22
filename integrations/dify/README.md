# Mirabase for Dify

Search Mirabase files and ask questions about them from Dify. Both read-only tools expose source paths and version IDs
through the workflow's `citations` output.

Use a dedicated read-only Mirabase key with access to the Space you want to query. Set the base URL to
`https://api.mirabase.io` or your reachable self-hosted Mirabase endpoint. Answer uses the answer model configured in
Mirabase. See the [setup and remote-debug guide](https://github.com/mirabase/mirabase/blob/main/docs/integrations/dify.md).
The [source repository](https://github.com/mirabase/mirabase) tracks plugin support in
[GitHub Issues](https://github.com/mirabase/mirabase/issues).

## Development

From this directory, use Python 3.12 and run:

```sh
uv run --python 3.12 --locked pytest -q
uv run --python 3.12 --locked ruff check .
uv run --python 3.12 --locked ruff format --check .
```

The tests exercise Dify's provider and tool registration against the Python SDK's local HTTP test server.
The shared tool implementation comes from `../python/_shared/_shared.py`. Run
`node ../scripts/sync-shared.mjs` to refresh it after edits. See the [privacy note](PRIVACY.md).
