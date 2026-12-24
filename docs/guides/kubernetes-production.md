# Guide: Kubernetes in production

A team or a product that needs the API to stay up through node failures and upgrades. The engine runs from the Helm
chart; the main database, the object store and the vector index are managed services or operators you already run.

| | |
|---|---|
| Deployment | `deploy/helm/mirabase` ([Self-hosting, Kubernetes](../self-hosting.md#kubernetes)) |
| Main database | A managed main database with point-in-time recovery ([Requirements](../self-hosting.md#requirements) has the version) |
| Object store | Any S3-compatible bucket with versioning on |
| Vector index | A vector index service with persistent storage (`MIRABASE_SEARCH_PROJECTION_STORE=qdrant`, the chart's default) |
| Models | Hosted providers, or model servers in the cluster |

## Set it up

1. Create the database roles, the bucket and the vector index service; put the connection strings and keys into two
   Secrets: the runtime Secret (`secret.existingSecret`) and the migration Secret (owner connection, used only by
   the migration Job and the operations script).
2. Install the chart. Its defaults already run two API replicas with a disruption budget and two workers; add the
   network policy and monitoring:

   ```yaml
   networkPolicy:
     enabled: true
   metrics:
     podMonitor:     { enabled: true }
     prometheusRule: { enabled: true }
     scrapeFrom:
       - namespaceSelector:
           matchLabels: { kubernetes.io/metadata.name: monitoring }
   ```

3. Check it: `./scripts/self-host-k8s.sh doctor -n mirabase`. It reads the release, the pods, the configuration and
   the Secrets (key names only) and calls `/ready` through the API server.

## Settings that matter here

[Environment variables](../environment-variables.md) marks each one 必需 (required), 常用 (common) or 高级 (advanced).
Read every required and common one once.

| Setting | Value | Why |
|---|---|---|
| `NODE_ENV` | `production` | Makes the vector index settings and the account-memory key mandatory |
| `MIRABASE_ROLE` | `ingest,retriever` (API), `worker` (workers) | The chart sets this; API pods then never run jobs |
| `MIRABASE_DEVELOPER_SHARED_LIMITS` | `on` | Rate limits shared by all API replicas (the chart's default) |
| `MIRABASE_JOB_NOTIFY_DATABASE_URL` | a direct, not pooled, connection | Workers wake at once instead of polling |
| `MIRABASE_CAPTURE_ORIGIN_STORE` | `object` (the chart's default) | Originals go to the bucket, not to a pod's disk |
| `MIRABASE_HTTP_DRAIN_SECONDS`, `MIRABASE_WORKER_DRAIN_SECONDS` | below the pods' termination grace period | Rolling updates finish requests and hand back jobs |

## Run it

- **Backups.** The database's point-in-time recovery and the bucket's versioning are the backup; keep both for the
  same number of days. Before every upgrade, also take a dump: `./scripts/self-host-k8s.sh backup -n mirabase`
  ([Operations](../operations.md#back-up)). It needs a [database role for backups](../self-hosting.md#database-roles).
  Keep the Secrets in your secret store; the object-store key and the account-memory key must never change.
- **Restore** a dump with `./scripts/self-host-k8s.sh restore DIR --yes`; it stops the engine, keeps a backup of what
  it replaces, restores in one transaction and rebuilds the vector index. Practise it with a
  second release in a namespace of its own, with its own database and its own bucket, and
  give its Secret the same object-store key and account-memory key: then it needs no `--secrets`.
- **The vector index** is derived data: when it is lost or behind, rebuild it instead of restoring it
  (`./scripts/self-host-k8s.sh reindex`).
- **Alerts.** Route `critical` to a pager and `warning` to a channel ([Monitoring](../monitoring.md#alerts)).
- **Upgrades.** Read the release's migrations section: some releases migrate while the old version runs, others need
  the engine stopped ([Self-hosting, Upgrading](../self-hosting.md#upgrading)).
- **Scaling.** Add API replicas for request load, worker replicas when `MirabaseQueueBacklog` fires; raise
  `MIRABASE_DB_POOL_SIZE` only as far as the database's connection limit allows across all pods.
