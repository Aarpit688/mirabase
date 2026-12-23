import type { Transaction } from "@mirabase/database"
import { chunkIndexText } from "@mirabase/lexical"

import { vectorLiteral } from "../db/db.js"
import { inBatches } from "../db/sql-batch.js"
import type { Engine } from "../engine.js"
import { clearEmbeddingHandoff } from "../entries/embedding-handoff.js"
import { EMBEDDED_TITLE_KEY } from "../entries/file-title.js"
import { runWithProviderStage } from "../observability/provider-calls.js"
import { hashParts } from "../processing/lineage-hash.js"
import { scheduleProjectionRefresh } from "../search-projection/refresh.js"
import type { JobRow } from "./job-row.js"
import { embedWithReuse, meanVector } from "./stage-index.js"

const VECTORS_PER_STATEMENT = 200

type RenamedVectors = {
  readonly versionId: string
  readonly documentId: string
  readonly title: string
  readonly chunkIds: readonly string[]
  readonly vectors: readonly (readonly number[])[]
}

/**
 * The vectors of a file renamed since they were computed (`entries/file-title.ts`). Runs in the projection job the
 * rename queued, after the new words are in the index: the embedding service may be slow or down, and the words must
 * not wait for it. A deployment without a vector index has no such job and does not pay for vectors nothing reads.
 *
 * Returns undefined when the vectors match the title, which costs one lookup.
 */
export async function embedRenamedFile(engine: Engine, job: JobRow, versionId: string): Promise<RenamedVectors | undefined> {
  const document = (await engine.db.query<{ readonly id: string; readonly title: string }>(
    `SELECT id, title FROM documents WHERE version_id = $1 AND title IS NOT NULL AND meta ? '${EMBEDDED_TITLE_KEY}'`, [versionId],
  )).rows[0]
  if (document === undefined) return undefined
  const chunks = (await engine.db.query<{ readonly id: string; readonly text: string }>(
    `SELECT c.id, c.text FROM chunks AS c
       JOIN embeddings AS e ON e.chunk_id = c.id AND e.model = $3
      WHERE c.entry_id = $1 AND c.document_id = $2 ORDER BY c.seq, c.id`,
    [job.entry_id, document.id, engine.embedder.model],
  )).rows
  if (chunks.length === 0) return undefined
  const texts = chunks.map((chunk) => chunk.text)
  const { vectors } = await runWithProviderStage("embed_reembed", () => embedWithReuse(
    engine, { ...job, version_id: versionId }, texts, texts.map((text) => chunkIndexText(document.title, text)),
  ))
  return { versionId, documentId: document.id, title: document.title, chunkIds: chunks.map((chunk) => chunk.id), vectors }
}

/**
 * Stores them and queues their projection. Nothing is stored when the file was renamed or indexed again meanwhile: that
 * write queued its own projection job. Locks the entry first, as the processing stages do.
 */
export async function storeRenamedVectors(tx: Transaction, engine: Engine, job: JobRow, renamed: RenamedVectors): Promise<void> {
  await tx.query("SELECT 1 FROM entries WHERE id = $1 AND tenant = $2 FOR NO KEY UPDATE", [job.entry_id, job.tenant])
  await tx.query("SELECT 1 FROM versions WHERE id = $1 FOR NO KEY UPDATE", [renamed.versionId])
  const model = engine.embedder.model
  const present = await tx.query<{ readonly chunks: number }>(
    `SELECT count(*)::int AS chunks FROM documents AS d
       JOIN chunks AS c ON c.document_id = d.id AND c.id = ANY($3::text[])
       JOIN embeddings AS e ON e.chunk_id = c.id AND e.model = $4
      WHERE d.id = $1 AND d.title = $2`,
    [renamed.documentId, renamed.title, renamed.chunkIds, model],
  )
  if (present.rows[0]?.chunks !== renamed.chunkIds.length) return
  const rows = renamed.chunkIds.map((id, index) => ({ id, vector: renamed.vectors[index] ?? [] }))
  for (const batch of inBatches(rows, VECTORS_PER_STATEMENT)) {
    const ids = batch.map((row) => row.id)
    await tx.query(
      `UPDATE embeddings SET vec_f32 = string_to_array(trim(both '[]' from renamed.vec), ',')::real[]
         FROM unnest($1::text[], $2::text[]) AS renamed(id, vec)
        WHERE embeddings.chunk_id = renamed.id AND embeddings.model = $3`,
      [ids, batch.map((row) => vectorLiteral(row.vector)), model],
    )
    // The artifact describes the vector its chunk has under this model, so it changes in place. A second one would give
    // the chunk two points in the index (`search-projection/materialize.ts` joins them).
    await tx.query(
      `UPDATE artifacts SET content_hash = renamed.hash
         FROM unnest($1::text[], $2::text[]) AS renamed(id, hash)
        WHERE artifacts.tenant = $3 AND artifacts.kind = 'embedding' AND artifacts.source_table = 'embeddings'
          AND artifacts.source_id = renamed.id AND artifacts.model_id = $4`,
      [ids, batch.map((row) => hashParts([model, ...row.vector])), job.tenant, model],
    )
  }
  await tx.query(
    `UPDATE doc_embeddings SET vec_f32 = string_to_array(trim(both '[]' from $3), ',')::real[]
      WHERE version_id = $1 AND model = $2`,
    [renamed.versionId, model, vectorLiteral(meanVector(renamed.vectors))],
  )
  await tx.query(`UPDATE documents SET meta = meta - '${EMBEDDED_TITLE_KEY}' WHERE id = $1`, [renamed.documentId])
  await clearEmbeddingHandoff(tx, renamed.versionId)
  await scheduleProjectionRefresh(tx, engine, { tenant: job.tenant, entryId: job.entry_id, versionId: renamed.versionId })
}
