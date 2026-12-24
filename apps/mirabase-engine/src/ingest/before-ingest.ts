import { normalizeDocumentText, type ParsedDocument } from "@mirabase/document-parsing"

import { hookRegistry, runBeforeIngest } from "../adapters/registry/hooks.js"
import { HOOK_TITLE_SOURCE } from "../entries/file-title.js"
import { currentJobSignal } from "../jobs/job-signal.js"
import type { LoadedCapture } from "./capture-source.js"
import type { JobRow } from "./job-row.js"

/**
 * Meta that describes the parser's text and not the hook's: offsets into it (`stage-parse.ts` lists the same four, and
 * a native note's sections are offsets too) and the table description, whose cell grid is stored beside the document
 * and would keep what the hook removed.
 */
const TEXT_BOUND_META_KEYS = ["page_ranges", "dom_anchor", "ocr_regions", "audio_segments", "native_note_sections", "table"]

/**
 * Meta the parsers copy out of the file itself, so a second copy of what a hook may have removed from the text: an
 * email's sender, recipients, message id and attachment names (`adapters/email.ts`), an ebook's title and authors
 * (`adapters/ebook-common.ts`), and whatever a plugin parser returned as its own metadata (`parser_meta`). They go
 * when a hook changes the text or the title. What stays describes the file from outside (file name, media type,
 * modality, extractor, language, durations): the caller declared it or the engine measured it.
 */
const SOURCE_QUOTING_META_KEYS = ["from", "to", "messageId", "attachments", "ebook", "parser_meta"]

/**
 * Runs the deployment's `beforeIngest` hooks (`adapters/registry/hooks.ts`) on a parsed document. With no hook
 * registered the document is returned as it is, and so is a document without text (nothing to inspect).
 *
 * When a hook replaces the text, everything bound to the parser's text goes with it: positional meta, and the table
 * grid (`tableGrids`), which is a second copy of the content. Such a table is still searchable as text; it loses the
 * server-side table arithmetic. When a hook replaces the text or the title, the meta that quotes the file goes too
 * (`SOURCE_QUOTING_META_KEYS`). A title the hook gave becomes the document's title, over the caller's and the
 * parser's; a title the hook did not touch stays, so a hook that redacts must return the title it wants indexed.
 * `documents.meta.ingest_hooks` records which hooks changed something.
 */
export async function applyBeforeIngest(job: JobRow, capture: LoadedCapture, parsed: ParsedDocument, title: string | null): Promise<ParsedDocument> {
  if (!hookRegistry.has("beforeIngest") || parsed.content === "") return parsed
  const filename = capture.meta["filename"]
  const mime = capture.meta["mime"]
  const outcome = await runBeforeIngest({
    tenant: job.tenant,
    entry_id: job.entry_id,
    version_id: job.version_id,
    source: {
      kind: capture.kind,
      ...(typeof filename === "string" ? { filename } : {}),
      ...(typeof mime === "string" ? { media_type: mime } : {}),
    },
    ...(title === null ? {} : { title }),
    text: parsed.content,
    format: parsed.format,
  }, { signal: currentJobSignal() })
  if (outcome.changedBy.length === 0) return parsed
  const content = normalizeDocumentText(outcome.text)
  const textChanged = outcome.text !== parsed.content
  const gone = [...(textChanged ? TEXT_BOUND_META_KEYS : []), ...SOURCE_QUOTING_META_KEYS]
  const { tableGrids, title: parserTitle, ...rest } = parsed
  const meta = Object.fromEntries(Object.entries(parsed.meta ?? {}).filter(([key]) => !gone.includes(key)))
  const notes = [
    ...(textChanged && (tableGrids !== undefined || TEXT_BOUND_META_KEYS.some((key) => key in (parsed.meta ?? {})))
      ? ["an ingest hook changed the text; position and table structure dropped (they described the text before the hook)"] : []),
    ...(SOURCE_QUOTING_META_KEYS.some((key) => key in (parsed.meta ?? {}))
      ? ["an ingest hook changed the document; metadata copied from the file dropped (it could repeat what the hook removed)"] : []),
  ]
  const downgrades = Array.isArray(meta["downgrades"]) ? (meta["downgrades"] as unknown[]) : []
  const storedTitle = outcome.title ?? parserTitle
  return {
    ...rest,
    ...(textChanged || tableGrids === undefined ? {} : { tableGrids }),
    ...(storedTitle === undefined ? {} : { title: storedTitle }),
    content,
    meta: {
      ...meta,
      ...(outcome.title === undefined ? {} : { title_source: HOOK_TITLE_SOURCE }),
      ingest_hooks: outcome.changedBy,
      ...(notes.length === 0 ? {} : { downgrades: [...downgrades, ...notes] }),
    },
  }
}
