# Operations

Day-two commands for a self-hosted deployment: check it, back it up, restore it and rebuild the vector index. There
is one script per deployment path, all run from the repository root:

| Deployment | Script | Uses |
|---|---|---|
| The starter and the one-machine Compose stack | `./scripts/self-host.sh` (`--starter` for the starter) | Docker Compose on this machine |
| Kubernetes (the Helm chart) | `./scripts/self-host-k8s.sh` | `kubectl` and `helm` with the context you already use, plus local `tar` for volume restores |
| AWS (the CloudFormation template) | `./scripts/self-host-aws.sh` | The AWS CLI with the credentials you already use, and `jq` |

Every script prints one line per check or step, never prints a secret, and stops at the first failed step.
[Monitoring](monitoring.md) covers metrics, alerts and the dashboard.

## Check a deployment

```bash
./scripts/self-host.sh doctor                                  # Compose (add --starter for the starter)
./scripts/self-host-k8s.sh doctor --release mirabase -n mirabase
./scripts/self-host-aws.sh doctor --stack mirabase --region ap-southeast-1
```

| Path | What `doctor` checks |
|---|---|
| Compose | Docker and Compose versions, disk and memory, the containers and their health, the models, `/ready` |
| Kubernetes | The Helm release; each Deployment's ready replicas; pods waiting (`CrashLoopBackOff`, `ImagePullBackOff`) or restarting; failed migration Jobs; the configuration keys the engine needs (a vector index URL when the store is `qdrant`); the runtime and migration Secrets (key names only); `/ready` through the API server's service proxy |
| AWS | The stack status; each ECS service's running against desired tasks; the load balancer's target health; the database's status, backup retention (at least 7 days), deletion protection and encryption, and its latest restorable time; bucket versioning; the vector store mode; `/ready` on the stack's `ApiUrl` |

`doctor` exits with 1 when a check fails, so it also fits a cron job or a CI step after a deploy.

## Back up

A backup is the main database, the originals and the secrets, from the same point in time. The vector index is not
part of it: it is derived from the main database, and [rebuilt](#rebuild-the-vector-index) after a restore.

**Compose.** `./scripts/self-host.sh backup` stops the stack, archives every volume into `backup/<project>-<UTC time>/`
and starts it again ([Self-hosting, Backups](self-hosting.md#backups) has the details).

**Kubernetes.**

```bash
./scripts/self-host-k8s.sh backup --release mirabase -n mirabase
```

1. Checks that it can dump the whole database: it connects with `MIRABASE_BACKUP_DATABASE_URL` from the release's
   migration Secret, and that role must bypass row-level security and be allowed to read every table
   ([Database roles](self-hosting.md#database-roles)). Without that key it tries `MIRABASE_MIGRATION_DATABASE_URL`.
2. Scales the API and worker Deployments to zero and verifies that no matching pods remain. If the wait times
   out, a fresh pod count of zero lets the backup proceed. A failed count or remaining pods stop the backup.
   With `--online` the engine keeps running. The dump is consistent, but files written meanwhile may miss their
   originals in the object store copy. If the engine is stopped for more than 5 minutes, the alert
   [`MirabaseNoWorkers`](monitoring.md#queue) fires: silence it in Alertmanager for the time of a backup or restore.
3. Starts a short-lived pod in the namespace (image `MIRABASE_OPS_PG_IMAGE`, default `postgres:17-alpine`; pin it by
   digest; its major version must be at least the server's, or `pg_dump` refuses) that reads the migration Secret, so
   no connection string appears on a command line of your computer, in the pod's spec or in the output. The pod runs as
   a non-root user, with no service account token and every capability dropped, and ends by itself after a day. It mounts the storage volume, if there is one: with
   `--online` and a `ReadWriteOnce` volume it can start only on the node of the running pods. With
   `sslmode=verify-full` it trusts the public certificate authorities and the file in `NODE_EXTRA_CA_CERTS`, like the
   engine. An image of your own must then be Alpine-based (`postgres:<version>-alpine`): the Debian one contains no
   public certificate authorities.
4. Dumps the main database (`pg_dump --format=custom`) into `database.dump`.
5. When the chart keeps the engine's data on a volume (`persistence`), copies it into `storage.tgz`.
6. Writes the runtime and migration Secrets into `secrets/` (one file per key, mode 600), `helm get values` into
   `values.yaml`, and the release, image, bucket and vector store into `backup.env`.
7. Marks the directory `COMPLETE` only when it has read every part to its end. If the connection to the pod breaks, or
   a Secret or the configuration cannot be read, the backup fails. Only `values.yaml` may be missing, with a warning,
   when `helm` cannot read the release. Restores the replica counts after an offline
   backup, including on failure.

The result is `backup/<release>-k8s-<UTC time>/`. It holds every secret of the release: keep it as private as the
Secrets themselves. The object store is not copied: turn on versioning (or snapshots) on the bucket, and keep it at
least as long as your oldest backup. `backup.env` records the time, so you know which point to restore the bucket to.

**AWS.**

```bash
./scripts/self-host-aws.sh backup --stack mirabase            # add --stop to stop the services meanwhile
./scripts/self-host-aws.sh backup --stack mirabase --export-keys
```

Takes a manual database snapshot (`<db>-backup-<UTC time>`) and waits until it is available, then records it in
`backup/<stack>-aws-<UTC time>/`. Without `--stop` the snapshot is crash-consistent, which the database recovers from
like a restart. The template already keeps 7 days of automated backups with point-in-time recovery, and a versioned
bucket that keeps deleted objects for `DeletedObjectRetentionDays` (30 by default); a manual snapshot is kept until
you delete it. `--export-keys` also writes the object-store key and the account-memory key into the backup directory
(mode 600): object names and memory fingerprints derive from them, so a restore into a new stack needs them.

## Restore

Kubernetes and AWS require `--yes` to restore a backup.

**Compose.** `./scripts/self-host.sh restore backup/mirabase-…` proceeds **without a confirmation prompt or
`--yes`**. Check the backup path and project first. The script stops the stack and keeps a copy of the current
volumes for `restore --undo` ([Self-hosting, Backups](self-hosting.md#backups)).

**Kubernetes.**

```bash
./scripts/self-host-k8s.sh restore backup/mirabase-k8s-20261210T101500Z --yes
```

1. Refuses a directory without `COMPLETE` or with an empty `database.dump`. Checks that a recorded storage volume
   has an archive and that local `tar` can read it before stopping the engine.
2. Compares the object-store key and the account-memory key of the backup with the cluster's Secret and stops when
   they differ: the data cannot be read with other keys. With `--secrets` it puts the backup's Secrets back instead,
   in step 4.
3. Checks the database role as `backup` does, verifies that all API and worker pods have stopped, then saves the
   current data and Secrets in `backup/<release>-k8s-before-restore-<UTC time>/`.
4. With `--secrets`, replaces the Secrets with the backup's, except the database connection strings (every
   `*_DATABASE_URL`). These stay as they are, so the restore writes to the database this release uses now, not to the
   one the backup came from. All other credentials come from the backup: if this release uses others (a second cluster
   with its own object store, for example), set them again afterwards. A Secret whose name this release does not use is
   left alone. A Secret the chart writes itself (from `secret.values` or
   `migrationSecret.values`) goes back to your values at the next `helm upgrade`: put the backup's values there too.
5. Restores the dump in one transaction (`pg_restore --clean --if-exists --single-transaction --exit-on-error`).
   The `extensions` schema and `pg_trgm` belong to the database administrator
   ([Database roles](self-hosting.md#database-roles)), so they are left as they are. The same goes for schemas and
   extensions in general, publications, event triggers, and the default privileges of other roles. Three things to
   know if you added such objects yourself:
   - A publication for single tables no longer lists the restored tables: add them again.
   - Default privileges that the owner role set after the backup are removed.
   - A table or function of another role in the dump makes the restore fail. The transaction is then rolled back.

   If the backup includes a
   storage volume, the script replaces its contents after the database transaction commits.
6. Starts the engine, waits for both rollouts, and [rebuilds the vector index](#rebuild-the-vector-index)
   (`--no-reindex` skips that). When the rebuild fails, the restore still stands: run `reindex` once the cause is
   fixed.

If a check or backup fails before replacement starts, the script restores the original replica counts.
**If a replacement fails after changes to Secrets or data have begun, the script leaves the engine stopped.**
Keep the recovery directory printed by the script. Fix the cause and restore that directory with the same
release, namespace and context. Pass `--yes --no-reindex` and, if you replaced Secrets, `--secrets`.
After a successful recovery, scale the API and
worker Deployments back to the replica counts printed by the failed run. Check `doctor` and a known file, then
[rebuild the vector index](#rebuild-the-vector-index) if you use Qdrant.

To test the script's stop and recovery decisions locally, run `bash scripts/self-host-k8s.test.sh`. It uses
simulated `kubectl` and `helm` commands in a temporary directory. CI also restores a real backup on a
[kind cluster](self-hosting.md#try-it-on-kind), with `deploy/helm/mirabase/ci/restore-drill.sh`.

Restore into the engine version the backup was taken with (`image=` in `backup.env`; the script says when they
differ), then upgrade as usual. Restore the bucket to the backup's time first, if files were deleted or overwritten
since then.

**AWS.**

```bash
./scripts/self-host-aws.sh restore --stack mirabase --snapshot backup/mirabase-aws-20261210T101500Z --yes
./scripts/self-host-aws.sh restore --stack mirabase --snapshot rds:mirabase-db-2026-12-10-03-10 --yes
```

1. Restores the snapshot into a new instance `<db>-restore-<UTC time>`, with the class, subnet group, security
   groups, CA and parameter group of the current one, not publicly accessible, with deletion protection, and with the
   administrator password in a new secret that RDS manages and rotates, as the template sets it up.
2. When it is available, stops the API and worker services.
3. Renames the current instance to `<db>-before-restore-<UTC time>`, then renames the restored one to the original
   name, with the backup retention and Performance Insights of the old one. The stack's connection strings name the
   endpoint, which follows the name.
4. With `--undelete-objects`, removes the bucket's delete markers newer than the snapshot: objects deleted after it
   come back (overwritten objects are not rolled back).
5. Starts the services, waits until they are stable, and rebuilds the vector index.

The restore never deletes anything. Afterwards, check the deployment (`doctor`, then open a file you know), and then
remove the old instance yourself: turn off its deletion protection, then delete it. Until you do, it is billed.

The administrator secret changes with the instance. The script prints the new one's ARN (also in
`aws rds describe-db-instances --query 'DBInstances[0].MasterUserSecret.SecretArn'`); use it to connect as the
administrator. The stack's `Step1CreateDatabaseRoles` task still reads the old instance's secret, which RDS deletes
together with the old instance. The roles it creates are already in the restored database, so that task is not
needed again. The stack's database resource keeps its name and now refers to the restored instance; its recorded
properties (such as the managed secret) date from before the swap, so check the change set of the next stack update
before you run it.

## Rebuild the vector index

The vector index holds only projections that the main database can rebuild. Rebuild it after a restore, after the
index lost its data, or when [an alert](monitoring.md) says versions could not be written to it.

```bash
./scripts/self-host.sh reindex                     # Compose: every tenant
./scripts/self-host.sh reindex --tenant tnt_…      # one tenant (repeatable)
./scripts/self-host-k8s.sh reindex -n mirabase
./scripts/self-host-aws.sh reindex --stack mirabase
```

Each one runs the same command inside the engine, with the deployment's own configuration:

```bash
node dist/ops/reconcile-projection-cli.js --all             # or --tenant ID …
```

The command is in engine images after 0.11.3. With an older image the scripts stop and say so: upgrade first.

It compares the index with the main database and queues a repair job for every version that is missing, stale or
should be gone; the workers then write the index, so search by meaning fills in while the API keeps serving (full-text
search works the whole time). Follow it with `GET /v2/queue` or the queue panels of the dashboard. On AWS the command
runs as a one-off task of the worker's task definition and the script waits for it to exit.

The command applies only when `MIRABASE_SEARCH_PROJECTION_STORE=qdrant`. With `pg` there is no separate index to
rebuild (dense search reads the main database), and the scripts say so instead of running it. The engine also runs
the same comparison on its own every `MIRABASE_PROJECTION_RECONCILE_INTERVAL_SECONDS`.

## Upgrade

[Self-hosting, Upgrading](self-hosting.md#upgrading) has the order. On Kubernetes and AWS, take the backup with the
scripts above (step 3 there), and run `doctor` once the new version is up.
Moving from a release to a build of `main`, and files processed before an upgrade, are covered there too.
