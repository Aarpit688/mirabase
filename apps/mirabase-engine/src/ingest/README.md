# ingest

The processing pipeline of a version, one file per job stage. Layer: pipelines.

- **Entry points:** `worker.ts` dispatches a claimed job to its stage (`stage-parse.ts`, `stage-index.ts`,
  `stage-publish.ts`, `stage-relate.ts`, `stage-snapshot.ts`, `stage-summarize.ts`, `stage-distill.ts`,
  `stage-deletion.ts` for cleanup and purge; the projection stage is `search-projection/worker.ts`). `enqueue.ts`
  adds jobs, `reembed.ts` re-embeds after an embedding model change.
- **Invariants:** the stages are listed in `jobs/types.ts`. `classify`, `summarize` and `distill` are side stages: their
  failure does not affect retrieval of the version. A stage commits under its job lease; a worker that lost the lease
  cannot commit.

A main-chain worker locks its job before changing the version and enqueueing the next job. Cancellation
takes the locks in that order and reads the jobs again if a worker finished a stage during the wait.
Publish accepts indexed versions and already published ancestors selected by fallback. Unconfirmed memories
and footprints skip the index stage, so for them publish also accepts a processing version (a retry of their failed
publish sets the version to indexed, as for every tier).
