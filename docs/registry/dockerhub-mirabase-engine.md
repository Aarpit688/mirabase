<!-- Docker Hub short description: The Mirabase engine: versioned files, knowledge and memory for AI agents, over REST and MCP -->
# Mirabase engine

[Website](https://mirabase.io) · [Documentation](https://mirabase.io/developers) · [Console](https://console.mirabase.io) · [GitHub](https://github.com/mirabase/mirabase) ·
[Self-hosting](https://mirabase.io/developers/self-hosting) · [Use case: private, self-hosted context](https://mirabase.io/use-cases/self-hosted-private-context)

[Mirabase](https://mirabase.io) gives your agents precise context. It is the Agentic Dropbox: files in, context out.
Agents and people share one Space of versioned files, searchable knowledge and long-term memory. Search results, answers
and extracted memories name the source they came from.

Its Context Compiler turns those files, knowledge and memories into one cited context pack per task, within a token
budget. On 1,540 non-adversarial LoCoMo questions with Claude Haiku answering, Mirabase context packs used 82% fewer
input tokens per question (5,510 instead of 31,299) and kept 96% of full-context accuracy (82.92% against 86.10%):
[benchmarks](https://github.com/mirabase/mirabase/blob/main/docs/benchmarks.md).

This image is the Mirabase engine: the REST API under `/v2`, the MCP server at `/mcp` and the background workers that
parse, index and extract memories. It is the image that the one-machine Docker Compose stack, the Helm chart and the
cloud template deploy. It runs as a non-root user, listens on port 4010 and needs a database, so start it with one of the
stacks below. To try Mirabase in a single container, use
[`mirabase/mirabase`](https://hub.docker.com/r/mirabase/mirabase).

## Run it

You need Git and Docker with Compose 2.24 or newer, 6 GiB of memory and 12 GB of free disk. This starts the starter
stack, the engine with its database and a local embedding model, from this image; no model key is needed:

```sh
git clone --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
echo 'MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:latest' >> .env
docker compose -f compose.quickstart.yml up -d --wait
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

The first start also downloads the embedding model (610 MiB). The demo writes a file, edits it, shows both versions with
their difference, and finds the edited sentence with a search that names the version. Then load the address and the root
key into your shell, for the SDKs and the CLI:

```sh
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
```

## Next steps

- **Connect an agent.** `./scripts/self-host.sh agent --starter` creates a key for one agent and prints the MCP lines for
  Claude Code, Codex, Cursor and other clients ([MCP](https://github.com/mirabase/mirabase/blob/main/docs/mcp.md)).
- **Add a language model** for extracted memories and cited answers: `./scripts/setup-models.sh` sets up a provider key or
  a local model ([Configuration](https://github.com/mirabase/mirabase/blob/main/docs/configuration.md#models)).
- **Run it for a team.** `./scripts/self-host.sh up` starts the one-machine stack with generated secrets, a vector index, an
  object store and TLS for your domain. The Helm chart runs the same image on Kubernetes
  ([Self-hosting](https://github.com/mirabase/mirabase/blob/main/docs/self-hosting.md)).

## Tags

| Tag | What it names |
| --- | --- |
| `X.Y.Z` | One release. The tag never moves; use it for anything you keep running |
| `X.Y` | The newest release of that line on Docker Hub |
| `latest` | The newest release on Docker Hub |

Each of them has `linux/amd64` and `linux/arm64`; tags ending in `.sig` are signatures, not images. The same images,
with the same digests, are on the GitHub registry as `ghcr.io/mirabase/mirabase-engine`, where each release is published
first. The [changelog](https://github.com/mirabase/mirabase/blob/main/CHANGELOG.md) says what changed in each version.

## Verify an image

Each release image is built by the release workflow of the public repository and carries a signed build provenance
attestation. Check it with the [GitHub CLI](https://cli.github.com), by the name you pulled:

```sh
gh attestation verify oci://docker.io/mirabase/mirabase-engine:latest --repo mirabase/mirabase \
  --signer-workflow mirabase/mirabase/.github/workflows/release-image.yml
```

To run exactly what you verified, deploy the image by its digest. [Verify a release](https://github.com/mirabase/mirabase/blob/main/docs/self-hosting.md#verify-a-release)
has the details.

## No server to run

[Mirabase Cloud](https://mirabase.io) runs the same engine and API. Sign in at [console.mirabase.io](https://console.mirabase.io) and
create an API key; the free plan needs no card.

Apache-2.0. Questions and bug reports: [GitHub issues](https://github.com/mirabase/mirabase/issues).
