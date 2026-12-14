import type { Engine } from "../engine.js"

export function snapshotKey(versionId: string): string {
  return `snapshots/${versionId}.html`
}

/**
 * Returns the object id of a snapshot in object-store mode. Each run writes its own object: the commit records the new
 * reference (readers take the latest) and a failure deletes only this unregistered object. Older objects stay
 * registered in `artifacts` and are reclaimed on purge (`lifecycle/release-objects.ts`).
 *
 * The seed is the processing run id, not the lease token: the run row is stored before the PUT (`beginStageRun`), so
 * purge can recompute the key of an object whose registration never committed.
 */
export function snapshotObjectId(versionId: string, runId: string): string {
  return `snapshot-${versionId}-${runId}`
}

export function snapshotUsesObjectStore(engine: Pick<Engine, "captureOriginStore">): boolean {
  return engine.captureOriginStore === "object"
}
