import { z } from "zod"

export const GeneratedSourcesSchema = z.array(z.object({
  entry_id: z.string().min(1).max(256),
  version_id: z.string().min(1).max(256),
}).strict()).max(128)
export type GeneratedSource = z.infer<typeof GeneratedSourcesSchema>[number]

export const NATIVE_NOTE_MEDIA_TYPE = "application/vnd.mirabase.note+json"
export const NATIVE_NOTE_FORMAT = "mirabase.note/1"
export const NATIVE_NOTE_MAX_BYTES = 29 * 1024 * 1024
export const NATIVE_NOTE_MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const NATIVE_NOTE_MAX_TOTAL_IMAGE_BYTES = 20 * 1024 * 1024
export const NATIVE_NOTE_MAX_IMAGE_PIXELS = 16_000_000

export const NATIVE_NOTE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u

export const NativeNoteImageMetadataSchema = z.object({
  asset_id: z.string().regex(NATIVE_NOTE_ID),
  file_name: z.string().min(1).max(255),
  media_type: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  content_length: z.number().int().positive().max(NATIVE_NOTE_MAX_IMAGE_BYTES),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
}).strict()

export const NativeNoteMetadataSchema = z.object({
  format: z.literal(NATIVE_NOTE_FORMAT),
  draft_id: z.string().regex(NATIVE_NOTE_ID),
  text: z.string().max(200_000),
  images: z.array(NativeNoteImageMetadataSchema).min(1).max(20),
}).strict()

export type NativeNoteImageMetadata = z.infer<typeof NativeNoteImageMetadataSchema>
export type NativeNoteMetadata = z.infer<typeof NativeNoteMetadataSchema>

export type DeduplicationReason = "same_source" | "same_original" | "same_filename" | "near_duplicate"
export type DeduplicatedInto = { readonly entry_id: string; readonly version_id: string; readonly reason: DeduplicationReason }
export type DuplicateResolution = { readonly action: "keep_both" } | {
  readonly action: "replace"
  readonly entry_id: string
  readonly base_version_id: string
}

export const DeduplicatedIntoSchema = z.object({
  entry_id: z.string(),
  version_id: z.string(),
  reason: z.enum(["same_source", "same_original", "same_filename", "near_duplicate"]),
}).strict()

export const DuplicateResolutionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("keep_both") }).strict(),
  z.object({ action: z.literal("replace"), entry_id: z.string().min(1).max(256), base_version_id: z.string().min(1).max(256) }).strict(),
])
