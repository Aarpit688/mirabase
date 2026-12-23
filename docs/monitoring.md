# Monitoring

The engine exports Prometheus metrics at `GET /metrics`. This repository ships what to do with them:

| File | What it is |
|---|---|
| `deploy/monitoring/prometheus/mirabase-alerts.yaml` | Alert rules, in the Prometheus rule file format |
| `deploy/monitoring/grafana/mirabase-dashboard.json` | A Grafana dashboard: requests, search and context, the queue, the vector and full-text indexes, processes |
| `deploy/helm/mirabase/templates/monitoring.yaml` | The same rules and a scrape target for the Prometheus Operator, off by default |

Every expression uses only metrics and labels the engine defines; a test in the repository checks each one against
the source, so a renamed metric fails there before it fails in your Prometheus.

## Scrape the engine

`/metrics` is protected by the operator key, `MIRABASE_API_KEY` in the engine's environment (not a tenant key; see
[Configuration](configuration.md)). Without that variable `/metrics` answers `404`. Give Prometheus the key as a bearer
token, from a file it can read:

```yaml
scrape_configs:
  - job_name: mirabase
    metrics_path: /metrics
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/secrets/mirabase-operator-key
    static_configs:
      - targets: ["mirabase-api:4010", "mirabase-worker:4010"]
```

- **Scrape every engine process,** API and workers. The queue metrics (`mirabase_queue_*`) come only from processes
  that run workers, and every worker reports the same snapshot: the rules and the dashboard take `max` over them.
- **Keep the job name with `mirabase` in it.** `MirabaseTargetDown` matches `job=~".*mirabase.*"`.
- **Do not expose `/metrics` to the internet.** Scrape it on the private network; the one-machine Compose stack only
  publishes the engine on the host's loopback.
- Labels are bounded: routes are reported as their pattern (`POST /v2/retrieval/search`), never with ids, and no
  metric carries a tenant, a path or a query.

### Kubernetes with the Prometheus Operator

The Helm chart creates a `PodMonitor` for the API and worker pods and a `PrometheusRule` with the alert rules:

```yaml
metrics:
  podMonitor:
    enabled: true
    interval: 30s
    labels:
      release: prometheus           # whatever your Prometheus selects monitors by
  prometheusRule:
    enabled: true
    labels:
      release: prometheus
  scrapeFrom:                       # with networkPolicy.enabled: where Prometheus runs
    - namespaceSelector:
        matchLabels:
          kubernetes.io/metadata.name: monitoring
```

The `PodMonitor` reads the bearer token from the release's runtime Secret (key `MIRABASE_API_KEY`). With
`networkPolicy.enabled`, `scrapeFrom` opens the engine's port to Prometheus and is required: the chart refuses to
render without it rather than open the worker pods to the whole cluster. Both need the Prometheus Operator's custom
resources in the cluster.

### AWS

The template does not run a Prometheus. To use these rules, run one in the stack's VPC, let its security group reach
port 4010 of the API and worker tasks, and scrape both as above with the operator key from the stack's runtime secret.

## Import the dashboard

In Grafana: **Dashboards → New → Import**, upload `mirabase-dashboard.json`, and choose your Prometheus data source.
The dashboard has two variables: the data source and `instance` (one engine process or all). It needs Grafana 10 or
newer (the file's `schemaVersion` is 39).

## Alerts

Load the rules into Prometheus (`rule_files:` in its configuration) or let the chart do it. Each rule has a
`severity` label (`critical`, `warning` or `info`) and a description that names what to read next. Thresholds are
starting points; change them in your copy.

### Availability

| Alert | Severity | Fires when | First step |
|---|---|---|---|
| `MirabaseTargetDown` | critical | An engine process has not answered the scrape for 5 minutes | `doctor` ([Operations](operations.md#check-a-deployment)); the process's logs |
| `MirabaseHighErrorRate` | critical | More than 5% of requests end with a 5xx for 10 minutes | The engine's logs (`http.request` lines with `status` ≥ 500); `/ready` |
| `MirabaseSlowRetrieval` | warning | The 95th percentile of search or context is above 5 seconds for 15 minutes | The search stage panel: which stage (embedding, vector index, rerank) is slow |
| `MirabaseEventLoopBlocked` | warning | A process's event loop is delayed by more than 0.5 seconds (p99) | CPU of that process; very large context budgets or parses |
| `MirabaseDatabasePoolExhausted` | warning | Requests wait for a database connection for 10 minutes | `MIRABASE_DB_POOL_SIZE`, slow statements on the database, more replicas |

### Queue

| Alert | Severity | Fires when | First step |
|---|---|---|---|
| `MirabaseNoWorkers` | critical | No worker process has reported for 5 minutes | Start or scale the workers; nothing is processed until one runs. Silence it while a backup or restore keeps the engine stopped |
| `MirabaseQueueSnapshotStale` | warning | The queue metrics were not refreshed for 5 minutes | The workers' logs; a worker that cannot reach the database |
| `MirabaseQueueBacklog` | warning | The oldest due job of a stage waited more than 15 minutes | [Queue operations](queue-operations.md), "When work does not move" |
| `MirabaseJobsStuck` | warning | Jobs whose lease expired or attempts are used up stay for 15 minutes | [Queue operations](queue-operations.md) |
| `MirabaseProcessingFailures` | warning | More than 10 jobs of a stage failed for good in an hour | `GET /v2/entries/{id}/processing` on a failed file; a model or parser that keeps failing |
| `MirabaseWorkersRestarting` | warning | More than 20 job leases were reclaimed in an hour | Workers that crash or run out of memory |

### Search and indexes

| Alert | Severity | Fires when | First step |
|---|---|---|---|
| `MirabaseVectorIndexUnavailable` | critical | Searches fell back to full text because the vector index did not answer | The vector index service; its URL and key |
| `MirabaseRecallBranchFailures` | warning | A branch of search (the `branch` label: vector, full text and the others) keeps failing | The provider of that branch |
| `MirabaseProjectionLagging` | warning | New versions wait more than 15 minutes to reach the vector index | The vector index; the index stage of the queue |
| `MirabaseProjectionDeadLetters` | warning | Some versions could not be written to the vector index | Fix the cause, then [rebuild the vector index](operations.md#rebuild-the-vector-index) |
| `MirabaseProjectionReconcileFailing` | warning | The periodic check of the index against the main database has not succeeded for 6 hours | The workers' logs (`projection.reconcile_run`) |
| `MirabaseLexicalIndexDistrusted` | warning | Full-text search runs without its side table for 30 minutes | Search still works, more slowly; the logs say why the table is not trusted |

### Maintenance

| Alert | Severity | Fires when | First step |
|---|---|---|---|
| `MirabaseOrphanUploadCleanupFailing` | info | Cleanup of abandoned uploads failed in the last 6 hours | The object store's credentials and reachability |
| `MirabaseIdempotencySweepFailing` | info | The sweep of expired idempotency records failed | The workers' logs; the table only grows meanwhile |
| `MirabaseContextBudgetOverrun` | info | A context pack exceeded its token budget | Report it: the compiler should never do this |
| `MirabaseStorageUsageDriftNeedsOperator` | warning | A Space's storage counter has differed from its stored bytes by more than the repair threshold on two runs | `column-backfill storage --tenant <t> --space <s>`, then `--apply` ([storage reconciliation](self-hosting.md#network-and-security)) |
| `MirabaseStorageUsageOrphanCounter` | info | A deleted Space still holds a storage counter | `MIRABASE_STORAGE_RECONCILE=repair` drops it; or the same command with `--apply` |
| `MirabaseStorageRefundClamped` | info | A purge refunded more storage than the counter held | The next reconciliation reports the Space; the `site` label names the path |

## What is not covered

- The database, the object store and the vector index have their own exporters; watch their disks, connections and
  replication there.
- Model providers: a failing model shows up as processing failures and failed search branches here; watch the
  provider's own quota and latency at the provider.
