import type { Engine } from "../engine.js"
import { EngineError } from "../engine-error.js"
import type { ExternalObjectStore, ServerObjectWriter } from "../object-store/external-port.js"

export type { ExternalObjectStore, ServerObjectWriter }

/**
 * Returns the object store, or throws when none is configured but a capture refers to an external original.
 *
 * This cannot degrade: the bytes exist, but this process does not know where. It reports 503 and names what is missing,
 * like the embedder check (`embedding-gate.ts`). On a job that is a loud failure that repeats until the configuration
 * is fixed; marking the version as having no retrievable content would be wrong.
 */
export function requireExternalObjects(engine: Engine): ExternalObjectStore {
  const objects = engine.objects
  if (objects === undefined) {
    throw new EngineError(
      "object_store_unavailable",
      503,
      "the original of this capture is in an external object store, but this process has no object store configured (MIRABASE_OBJECT_STORE_*)",
    )
  }
  return objects
}
