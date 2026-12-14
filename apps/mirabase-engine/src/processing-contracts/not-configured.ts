import type { CapabilitySlot } from "../processing-contracts.js"

/** Adapters raise this error so workers can report an unconfigured capability separately from a failed run. */
export class JobNotConfiguredError extends Error {
  override readonly name = "JobNotConfiguredError"

  constructor(readonly slot: CapabilitySlot) {
    super(`job capability ${slot} is not configured`)
  }
}
