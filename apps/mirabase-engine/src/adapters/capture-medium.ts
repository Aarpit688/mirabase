import type { CaptureMedium } from "../contracts/job-contract.js"
import { classifyFile } from "./parsers.js"

/**
 * Derives the medium from a `captures` row. The medium is recorded only in `captures` (`kind` plus `meta.filename` /
 * `meta.mime`), not in `jobs` or `versions`.
 *
 * The defaults are identical to those in `ingest/stage-parse.ts` (`upload.bin` / `application/octet-stream`): the read
 * output must classify exactly as parse does, or the reported stage would differ from what the engine is doing.
 * Classification reuses `classifyFile`.
 */
export function captureMedium(
  kind: string | null,
  filename: string | null,
  mime: string | null,
): CaptureMedium {
  if (kind !== "file") return "other"
  switch (classifyFile(filename ?? "upload.bin", mime ?? "application/octet-stream")) {
    case "image":
      return "image"
    case "audio":
    case "video":
      return "audio"
    default:
      return "other"
  }
}
