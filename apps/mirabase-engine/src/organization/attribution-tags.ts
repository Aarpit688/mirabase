import { frameHashPart } from "../processing-contracts/hashing.js"
import { CLASSIFICATION_KEY_PREFIX } from "./classification.js"

/**
 * Fixed prefix of the classification text fingerprint: `classificationFingerprint` in `ingest/stage-classify.ts` is
 * `hashParts(["auto-classify-v1", CLASSIFICATION_KEY_PREFIX, text])`, and `hashParts` frames each part as
 * `byteLength:value;`. The text frame is appended in SQL. If the two algorithms diverge, tags are only judged stale
 * here, which errs toward "not the user's own", never toward "is".
 */
const CLASSIFICATION_FINGERPRINT_FRAME = ["auto-classify-v1", CLASSIFICATION_KEY_PREFIX]
  .map(frameHashPart)
  .join("")

/**
 * Whether this row's attribution tags were judged on the current text (`tags.current`).
 *
 * `event_tags` has one row per entry and no version. After V1 is judged as the user's own writing and V2 replaces the
 * text with external material, V2 would be handed to the model as the user's own until reclassification runs, which may
 * never happen. Two marks left by the classifier are therefore checked:
 *
 * 1. The classified marker (`meta`, with the prompt version) equals the current version: this version was judged.
 * 2. Otherwise the text fingerprint equals the current text's fingerprint: the version changed but the text did not
 *    (the classifier then records only the fingerprint, the unchanged branch of `runClassify`).
 * 3. With neither mark (tags from imports, Space copies, or before a prompt generation change): the tags count only
 *    when written after the current version was created.
 *
 * Otherwise the tags are treated as absent: the missing field means unknown and must not count as the user's own fact.
 * CASE fixes the evaluation order, so only rows whose marker does not match and that have a fingerprint hash the text.
 */
export function attributionTagsCurrentSql(input: {
  readonly markerPrefixParam: string
  readonly fingerprintFrameParam: string
  /** Aliases of `event_tags` / `entries` / current `versions` / current `documents` in the outer query. */
  readonly tags: string
  readonly entry: string
  readonly version: string
  readonly document: string
}): string {
  const { tags, entry, version, document } = input
  const bodyFingerprint = `encode(sha256(convert_to(
             ${input.fingerprintFrameParam} || octet_length(COALESCE(${document}.content, '')) || ':' || COALESCE(${document}.content, '') || ';',
             'UTF8')), 'hex')`
  return `SELECT CASE
             WHEN ${tags}.entry_id IS NULL THEN FALSE
             WHEN marker.value = ${entry}.current_version_id THEN TRUE
             WHEN marker.key IS NULL AND fingerprint.key IS NULL THEN ${tags}.updated_at >= ${version}.created_at
             WHEN fingerprint.value IS NULL THEN FALSE
             ELSE fingerprint.value = ${bodyFingerprint}
           END AS current
      FROM (SELECT 1) AS one
      LEFT JOIN meta marker ON marker.key = ${input.markerPrefixParam} || ${entry}.id
      LEFT JOIN meta fingerprint ON fingerprint.key = ${input.markerPrefixParam} || 'fp:' || ${entry}.id`
}

/** Pushes the two parameters `attributionTagsCurrentSql` needs onto the caller's parameter list. */
export function attributionTagsCurrentParams(params: unknown[]): {
  readonly markerPrefixParam: string
  readonly fingerprintFrameParam: string
} {
  return {
    markerPrefixParam: `$${params.push(CLASSIFICATION_KEY_PREFIX)}`,
    fingerprintFrameParam: `$${params.push(CLASSIFICATION_FINGERPRINT_FRAME)}`,
  }
}
