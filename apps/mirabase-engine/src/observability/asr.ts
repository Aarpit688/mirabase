import type { DiarizationDiagnostic, DiarizationReason } from "../processing-contracts/diarization.js"
import { log } from "./logger.js"
import { asrFiletransFallback } from "./metric-defs.js"

export function recordAsrFallback(reason: DiarizationReason, diagnostic?: Partial<DiarizationDiagnostic>): void {
  asrFiletransFallback.inc({ reason_code: reason })
  log.warn("asr.filetrans_fallback", { reason_code: reason, sub_reason: diagnostic?.sub_reason, provider_code: diagnostic?.provider_code })
}
