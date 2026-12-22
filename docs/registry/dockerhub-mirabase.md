<!-- Docker Hub short description: Mirabase in one container: versioned files, search and long-term memory for AI agents -->
# Mirabase, all in one container

[Website](https://mirabase.io) · [Documentation](https://mirabase.io/developers) · [Console](https://console.mirabase.io) · [GitHub](https://github.com/mirabase/mirabase) ·
[Use cases](https://mirabase.io/use-cases) · [Examples](https://github.com/mirabase/mirabase/tree/main/examples)

[Mirabase](https://mirabase.io) gives your agents precise context. It is the Agentic Dropbox: files in, context out.
Agents and people share one Space of versioned files, searchable knowledge and long-term memory. Search results, answers
and extracted memories name the source they came from.

Its Context Compiler turns those files, knowledge and memories into one cited context pack per task, within a token
budget. On 1,540 non-adversarial LoCoMo questions with Claude Haiku answering, Mirabase context packs used 82% fewer
input tokens per question (5,510 instead of 31,299) and kept 96% of full-context accuracy (82.92% against 86.10%):
[benchmarks](https://github.com/mirabase/mirabase/blob/main/docs/benchmarks.md).

This image runs a complete Mirabase in one container: the engine with its REST API and MCP server, the database, and a
local embedding model for search by meaning. No model key is needed to start. Use it to try Mirabase and for local
development. To run Mirabase for a team, [choose a deployment](https://mirabase.io/developers/self-hosting) built on the
engine image, [`mirabase/mirabase-engine`](https://hub.docker.com/r/mirabase/mirabase-engine).

## Run it

```sh
docker run -d --name mirabase -p 127.0.0.1:4010:4010 -v mirabase-data:/var/lib/mirabase mirabase/mirabase:latest
docker logs -f mirabase                                   # wait for "Mirabase is ready", then Ctrl-C
docker exec mirabase node /app/dist/starter/main.js demo
```

The first start downloads the embedding model (610 MiB) into the volume; later starts reuse it. The demo writes a file,
edits it, shows both versions with their difference, and finds the edited sentence with a search that names the version.

Stop it with `docker stop -t 90 mirabase`, which gives the database time to shut down cleanly. The volume keeps your data.

## Connect an agent or your code

The API is at `http://127.0.0.1:4010` and the MCP server at `http://127.0.0.1:4010/mcp`. Load the address and the root key
into your shell:

```sh
eval "$(docker exec mirabase /opt/mirabase/all-in-one/start.sh env)"
```

- **Your code:** `npm install @mirabase/sdk` or `pip install mirabase`; both read those variables.
- **Your agent** (Claude Code, Codex, Cursor and other MCP clients): keep the root key to yourself and
  [give the agent its own key](https://github.com/mirabase/mirabase/blob/main/docs/mcp.md#give-the-agent-its-own-key), then
  [connect the client](https://github.com/mirabase/mirabase/blob/main/docs/mcp.md#connect-a-client).

## Add a language model

Files, versions, search and context packs work without one. To extract memories and answer questions with citations, pass
`LLM_BASE_URL`, `LLM_MODEL` and `LLM_API_KEY` with `-e` on `docker run`; any OpenAI-compatible endpoint works, a local one
included ([Configuration](https://github.com/mirabase/mirabase/blob/main/docs/configuration.md#models)).

## Tags

| Tag | What it names |
| --- | --- |
| `X.Y.Z` | One release. The tag never moves; use it for anything you keep running |
| `X.Y` | The newest release of that line on Docker Hub |
| `latest` | The newest release on Docker Hub |

Each of them has `linux/amd64` and `linux/arm64`; tags ending in `.sig` are signatures, not images. The same images,
with the same digests, are on the GitHub registry as `ghcr.io/mirabase/mirabase`, where each release is published first.
The [changelog](https://github.com/mirabase/mirabase/blob/main/CHANGELOG.md) says what changed in each version.

## Verify an image

Each release image is built by the release workflow of the public repository and carries a signed build provenance
attestation. Check it with the [GitHub CLI](https://cli.github.com), by the name you pulled:

```sh
gh attestation verify oci://docker.io/mirabase/mirabase:latest --repo mirabase/mirabase \
  --signer-workflow mirabase/mirabase/.github/workflows/release-image-all-in-one.yml
```

To run exactly what you verified, deploy the image by its digest. [Verify a release](https://github.com/mirabase/mirabase/blob/main/docs/self-hosting.md#verify-a-release)
has the details.

## No server to run

[Mirabase Cloud](https://mirabase.io) runs the same engine and API. Sign in at [console.mirabase.io](https://console.mirabase.io) and
create an API key; the free plan needs no card.

Apache-2.0. Questions and bug reports: [GitHub issues](https://github.com/mirabase/mirabase/issues).
