# Mirabase Helm chart

Installs the [Mirabase](https://github.com/mirabase/mirabase) engine on Kubernetes 1.28 or later: API and worker
Deployments from one image, and the database migrations as a Job before every install and upgrade. PostgreSQL 17, the
object store and the vector index are yours (managed services, or their own charts).

The full walkthrough, with the database roles, the Secrets, the first tenant and its root API key, is in
[docs/self-hosting.md, "Kubernetes"](https://github.com/mirabase/mirabase/blob/main/docs/self-hosting.md#kubernetes).

## Install

From a release (each release publishes the chart with the engine's version):

```bash
helm install mirabase oci://ghcr.io/mirabase/charts/mirabase --version <version> -f my-values.yaml
```

From a checkout of the repository:

```bash
helm install mirabase deploy/helm/mirabase -f my-values.yaml
```

## Required values

| Value | What |
|---|---|
| `secret.existingSecret` | A Secret the API and worker pods read: `MIRABASE_DATABASE_URL` and `MIRABASE_JOB_NOTIFY_DATABASE_URL` (the runtime role, never the owner), `MIRABASE_API_KEY` (the operator key for `/metrics`), `MIRABASE_OBJECT_STORE_KEY_SECRET`, `MIRABASE_ACCOUNT_MEMORY_KEY_SECRET`, and the object-store and vector-index keys |
| `migrationSecret.existingSecret` | A Secret the API and worker pods never read. The migration Job needs `MIRABASE_MIGRATION_DATABASE_URL` (the owner role) and `MIRABASE_DATABASE_URL` in it, so it must exist before `helm install`. `scripts/self-host-k8s.sh` reads `MIRABASE_BACKUP_DATABASE_URL` from it for backups |
| `publicBaseUrl` | The address clients reach the API at |
| `config.MIRABASE_OBJECT_STORE_*`, `config.MIRABASE_QDRANT_URL` | The S3-compatible object store and the vector index, both over `https` |

`secret.values` and `migrationSecret.values` instead of the two Secrets are for evaluation: values given to the chart are
stored in the Helm release.

`values-minimal.yaml` runs with PostgreSQL alone: originals on one volume claim, search inside PostgreSQL. Add it before
your own values file; the object store and vector index settings are then not needed.

## Settings worth knowing

- **Upgrades.** The install hook initializes an empty database. On `helm upgrade`, the migration Job uses
  `dist/migrate-rolling.js` by default. Exit code 3 means it left the database untouched. For a stopped upgrade,
  back up first, stop all API and worker replicas, wait for them to exit, then add
  `--set migrations.upgradeMode=stopped` to that upgrade only. Use `rolling` again on the next upgrade,
  especially with `--reuse-values`. For an upgrade rendered with `helm template`, pass `--is-upgrade`.
- **Monitoring.** `metrics.podMonitor.enabled` and `metrics.prometheusRule.enabled` create a `PodMonitor` (bearer token
  from the runtime Secret's `MIRABASE_API_KEY`) and a `PrometheusRule` with the alerts of
  `deploy/monitoring/prometheus/mirabase-alerts.yaml`; both need the Prometheus Operator. With `networkPolicy.enabled`,
  `metrics.scrapeFrom` lists the peers allowed to scrape (required then). `docs/monitoring.md` explains every alert.
- **Backups and checks.** `scripts/self-host-k8s.sh` (`doctor`, `backup`, `restore`, `reindex`) works on a release of
  this chart; `docs/operations.md` describes each step.
- **Models.** The default `MIRABASE_EMBEDDING: hash` ranks search by shared words. `embeddings.enabled=true` runs a
  small embedding model in the cluster (Qwen3-Embedding-0.6B on the CPU, downloaded once, 610 MiB), or name a hosted
  embeddings endpoint in `config`. Answers and memories need a chat model (`LLM_BASE_URL`, `LLM_MODEL`, and
  `LLM_API_KEY` in the Secret).
- **A private certificate authority** for the object store, the vector index or PostgreSQL: mount it with
  `extraVolumes` and `extraVolumeMounts`, and set `NODE_EXTRA_CA_CERTS` with `extraEnv` (`values.yaml` has the example).
- **Image.** `image.repository` and `image.tag` default to `ghcr.io/mirabase/mirabase-engine` at the chart's
  `appVersion`; pin a digest in production.

Every value is documented in `values.yaml` (`helm show values oci://ghcr.io/mirabase/charts/mirabase`).
[Troubleshooting](https://github.com/mirabase/mirabase/blob/main/docs/troubleshooting.md) lists the usual failures.

Licensed under Apache-2.0 (`LICENSE` in this folder).
