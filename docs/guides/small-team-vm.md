# Guide: a small team on one VM

Five to fifty people and their agents on one Linux virtual machine, reachable on a domain with TLS.

| | |
|---|---|
| Deployment | The one-machine Compose stack with the bundled TLS proxy |
| Models | Embeddings: the bundled model, or a hosted one chosen before loading data. Answers and memories: a hosted provider, or a model server on a second machine |
| Machine | 4 vCPU, 16 GB of memory, 100 GB of disk (SSD) or more; [Sizing](../self-hosting.md#sizing) has the numbers |
| Network | Ports 80 and 443 open to your users; everything else closed |

## Set it up

1. Install Docker Engine and the Compose plugin; point two names at the VM, for example `kb.example.com` and
   `objects.kb.example.com`.
2. Before the first `up`, put the names in `.env` at the repository root:

   ```dotenv
   MIRABASE_DOMAIN=kb.example.com
   MIRABASE_OBJECTS_DOMAIN=objects.kb.example.com
   ```

3. Start it, connect a model, and check:

   ```bash
   ./scripts/self-host.sh up
   ./scripts/self-host.sh models          # finds a provider key exported in this shell
   ./scripts/self-host.sh doctor
   ```

4. Give every person and every agent its own key with only the Spaces and capabilities it needs
   ([MCP, Give the agent its own key](../mcp.md#give-the-agent-its-own-key)). Keep the root key off laptops.

## Settings that matter here

In `.self-host/engine.env`; [Environment variables](../environment-variables.md) marks each one 必需 (required),
常用 (common) or 高级 (advanced).

| Setting | Value | Why |
|---|---|---|
| `MIRABASE_PUBLIC_BASE_URL` | `https://kb.example.com` | Written by `init` from `MIRABASE_DOMAIN`; links in errors and `/llms.txt` use it |
| `MIRABASE_DEVELOPER_READ_RPM`, `_WRITE_RPM` | the defaults | Per key; raise them for an agent that imports in bulk |
| `MIRABASE_DEVELOPER_SPACE_STORAGE_BYTES` | e.g. `21474836480` | A cap per Space keeps one import from filling the disk |
| `MIRABASE_WORKERS`, `MIRABASE_DB_POOL_SIZE` | `4`, `12` | Enough for the team's imports; the pool must hold every worker loop plus 4 |

## Run it

- **Back up nightly** with a cron job that copies the result off the VM. The backup stops the stack for about a
  minute, so run it at night:

  ```cron
  30 2 * * * cd /srv/mirabase && ./scripts/self-host.sh backup && rsync -a --delete backup/ backup-host:/mirabase/
  ```

  Keep at least seven. Practise a restore on a second VM once: [Operations](../operations.md#restore).
- **Watch it.** Run `./scripts/self-host.sh doctor` from cron and mail its output when it exits with 1, or scrape
  `/metrics` from the loopback with a Prometheus on the VM and load the bundled alerts ([Monitoring](../monitoring.md)).
- **Upgrade** by tag, with a backup first: [Self-hosting, Upgrading](../self-hosting.md#upgrading).
- **Disk.** The database, the object store and the vector index grow with the data; alert at 80% full.

## Outgrowing one VM

Move to [Kubernetes](kubernetes-production.md) when one of these holds: imports keep the queue busy for hours
(`MirabaseQueueBacklog`), you need the API to survive a VM restart, or the data no longer fits one disk. The data
moves with a backup and restore: a dump of the main database (with a role for backups,
[Database roles](../self-hosting.md#database-roles)), a copy of the bucket with any S3-compatible copy tool, and the
vector index is rebuilt on the new side ([Rebuild the vector index](../operations.md#rebuild-the-vector-index)).
