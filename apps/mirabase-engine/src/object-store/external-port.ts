/**
 * The engine's narrowest seam to the external object store.
 *
 * Invariant: nothing here can issue a write capability. The cloud `ObjectStore` (`object-store/port.ts`) also
 * signs presigned URLs, verifies with HEAD and scans for orphans; `initiateUpload` must never appear on this seam,
 * because it hands the ability to write to the caller.
 *
 * `putObject` does not break the invariant: it takes bytes the server already holds and hands out nothing.
 */
export interface ExternalObjectStore {
  /** `maxBytes` is the caller's read limit; the store rejects a larger object with 413 before downloading. */
  readObject(input: { readonly tenantId: string; readonly objectRef: string; readonly maxBytes?: number }): Promise<Uint8Array>
  /** Worker media reader: never materialize the original. Legacy read-only test stores may omit it. */
  streamObject?(input: {
    readonly tenantId: string
    readonly objectRef: string
    readonly signal?: AbortSignal
    /**
     * Requests only this range, inclusive at both ends. The returned `range` is what `body` holds; absent means the
     * whole object.
     */
    readonly range?: { readonly start: number; readonly end: number }
  }): Promise<{
    readonly body: ReadableStream<Uint8Array>
    /** Length of the whole object, with or without `range`. */
    readonly contentLength: number
    readonly range?: { readonly start: number; readonly end: number }
  }>
  /**
   * Stores bytes the server already holds and returns an opaque reference. The adapter derives the key from the capture
   * id, so a retried write overwrites the same object.
   */
  putObject(input: {
    readonly tenantId: string
    readonly objectId: string
    readonly body: Uint8Array
    readonly mediaType: string
  }): Promise<string>
  /**
   * Computes the reference `putObject` would produce for the same `objectId`, without I/O. Lets an interrupted,
   * unregistered write be reclaimed from its durable seed (snapshots, `lifecycle/release-objects.ts`). Optional:
   * read-only test doubles may omit it.
   */
  objectRefFor?(input: { readonly tenantId: string; readonly objectId: string }): string
  /**
   * Idempotent: a missing object counts as success, because deletes are replayed. `signal` aborts an in-flight delete
   * when the retention sweep shuts down.
   */
  deleteObject(input: { readonly tenantId: string; readonly objectRef: string; readonly signal?: AbortSignal }): Promise<void>
  /**
   * Writes a large object from the server (export archives of the developer API). Like `putObject` it keeps the seam's
   * invariant: the bytes pass through this process and no write capability is handed out. Optional: absent in read-only
   * test doubles and deployments without an object store.
   */
  openServerWriter?(input: {
    readonly tenantId: string
    readonly objectId: string
    readonly mediaType: string
    readonly signal?: AbortSignal
  }): Promise<ServerObjectWriter>
  /** Cleans up a server write: aborts the multipart session, then deletes an already assembled object. Idempotent. */
  abortServerWriter?(input: {
    readonly tenantId: string
    readonly objectRef: string
    readonly uploadId: string
    readonly signal?: AbortSignal
  }): Promise<void>
}

export type ServerObjectWriter = {
  readonly objectRef: string
  readonly uploadId: string
  write(chunk: Uint8Array): Promise<void>
  complete(): Promise<{ readonly contentLength: number }>
  abort(): Promise<void>
}
