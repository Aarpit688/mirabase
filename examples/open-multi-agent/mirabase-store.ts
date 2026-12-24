// Open Multi-Agent's `MemoryStore` on Mirabase files: shared memory, checkpoints and approvals that several processes
// and machines use at the same time. Copy this file into your project; it needs `@mirabase/sdk` and
// `@open-multi-agent/core`.
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

// Types only. Errors are told apart by `code` and not by class, so the client can come from another copy of the SDK.
import type { Mirabase, MirabaseError } from "@mirabase/sdk/developer";
import type { MemoryEntry, MemoryStore } from "@open-multi-agent/core";

/**
 * Mirabase indexes text files for search, and when that fails for good, a replaced file falls back to the last version
 * that worked. An entry must not: a write that succeeded has to stay. The API has no switch for this, but a web archive
 * (`.mht`) with no page in it is stored and has nothing to index.
 */
const SUFFIX = ".mht";
/**
 * Before each retry, the SDK waits as long as the service asks (a second when the Space is busy) and then a random time
 * that grows to 8 seconds: about 28 seconds in all when the Space stays busy.
 */
const REQUEST = { maxRetries: 8 };
/** How often a write starts again because another writer changed the entry first. */
const ROUNDS = 20;
const READS_AT_ONCE = 8;
/** What Mirabase takes in one tree request. */
const DELETES_AT_ONCE = 200;

export interface MirabaseStoreOptions {
  /** The Mirabase client. The store lives in the client's Space: pin it with `mb.space(id)`. */
  readonly client: Mirabase;
  /**
   * The directory that holds the entries. Default `/open-multi-agent`. Stores with different roots are separate, but
   * Mirabase compares names without case: `/Run` and `/run` are one root.
   */
  readonly root?: string;
}

interface Stored {
  /** Names the version of the file the entry was read from. */
  readonly etag: string;
  readonly entry: MemoryEntry;
}

/**
 * A 404 about the path means that there is no entry, and so does one about the version: somebody deleted the file while
 * it was read. A wrong Space, or a key without access to it, is an error.
 */
function ifAbsent<T>(fallback: T): (error: MirabaseError) => T {
  return (error) => {
    if (error.code === "not_found" && (error.field?.endsWith("path") || error.field === "version")) return fallback;
    throw error;
  };
}

/**
 * One JSON file per key below `root`. Every string is a valid key and a valid value.
 *
 * `compareAndSet` is atomic across all processes and machines that use the Space: a write names the version it read,
 * and Mirabase refuses it when the file has changed since. A write whose answer was lost is sent again with the same
 * idempotency key, so it is applied once and the caller gets its true result. That holds for entries up to 16 MiB. A
 * larger one is uploaded in parts: when the connection breaks while Mirabase puts them together, `compareAndSet` can
 * return false although the value was stored.
 *
 * Cost in requests: `get` 1; `set`, `setWithExpiry` and `compareAndSet` 2, plus 2 for each time another writer was
 * first; `delete` 1; `list` 1 per 100 entries, plus 1 for each entry that changed since this store last listed.
 *
 * Mirabase keeps the earlier versions of every entry and extracts no memories from entries. Search finds an entry only
 * until Mirabase has processed its file, usually a few seconds after the write.
 */
export class MirabaseStore implements MemoryStore {
  readonly root: string;
  // Private, so that logging or serialising the store shows neither the API key nor the entries.
  readonly #client: Mirabase;
  #listed = new Map<string, Stored>();

  constructor({ client, root = "/open-multi-agent" }: MirabaseStoreOptions) {
    if (!root.startsWith("/") || root.endsWith("/")) {
      throw new Error(`root must start with "/" and not end with "/", got ${JSON.stringify(root)}`);
    }
    this.#client = client;
    this.root = root;
  }

  async get(key: string): Promise<MemoryEntry | null> {
    return (await this.#read(this.#path(key)))?.entry ?? null;
  }

  async set(key: string, value: string, metadata?: Record<string, unknown>): Promise<void> {
    await this.#write({ key, value, metadata });
  }

  async setWithExpiry(key: string, value: string, expiresAtTurn: number, metadata?: Record<string, unknown>): Promise<void> {
    await this.#write({ key, value, metadata, expiresAtTurn });
  }

  async compareAndSet(
    key: string,
    expectedValue: string | null,
    value: string,
    metadata?: Record<string, unknown>,
  ): Promise<boolean> {
    return this.#write({ key, value, metadata }, (stored) => stored === expectedValue);
  }

  /** Every entry, oldest first. */
  async list(): Promise<MemoryEntry[]> {
    const files = await this.#files();
    const listed = new Map<string, Stored>();
    for (let first = 0; first < files.length; first += READS_AT_ONCE) {
      const read = await Promise.all(
        files.slice(first, first + READS_AT_ONCE).map(async ({ path, etag }) => {
          const known = this.#listed.get(path);
          return [path, known?.etag === etag ? known : await this.#read(path)] as const;
        }),
      );
      // `undefined`: another writer deleted the entry after the directory was listed.
      for (const [path, stored] of read) if (stored !== undefined) listed.set(path, stored);
    }
    this.#listed = listed;
    return [...listed.values()].map(({ entry }) => entry).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async delete(key: string): Promise<void> {
    await this.#delete([this.#path(key)]);
  }

  async clear(): Promise<void> {
    for (let files = await this.#files(); files.length > 0; files = await this.#files()) {
      await this.#delete(files.slice(0, DELETES_AT_ONCE).map(({ path }) => path));
    }
  }

  /** Mirabase compares names without case and limits their length, so a hash of the exact key makes the name unique. */
  #path(key: string): string {
    const words = key.toLowerCase().match(/[a-z0-9]+/gu)?.join("-").slice(0, 80) ?? "key";
    const hash = createHash("sha256").update(key, "utf16le").digest("hex").slice(0, 40);
    return `${this.root}/${words}-${hash}${SUFFIX}`;
  }

  async #files() {
    const nodes = await this.#client.tree(this.root, { ...REQUEST, limit: 100 }).toArray().catch(ifAbsent([]));
    return nodes.filter(({ kind, path }) => kind === "file" && path.endsWith(SUFFIX));
  }

  async #read(path: string): Promise<Stored | undefined> {
    const file = await this.#client.files.read(path, REQUEST).catch(ifAbsent(undefined));
    if (file === undefined) return undefined;
    let entry: MemoryEntry;
    try {
      entry = JSON.parse(file.text());
    } catch (cause) {
      throw new Error(`${path} does not hold an entry of this store. Restore or delete the file`, { cause });
    }
    return { etag: file.etag, entry: { ...entry, createdAt: new Date(entry.createdAt) } };
  }

  /** Writes the entry. When `accepts` refuses the stored value (null: no entry), writes nothing and returns false. */
  async #write(
    entry: { key: string; value: string; metadata: MemoryEntry["metadata"]; expiresAtTurn?: number },
    accepts = (_stored: string | null) => true,
  ): Promise<boolean> {
    const path = this.#path(entry.key);
    for (let round = 1; round <= ROUNDS; round += 1) {
      const current = await this.#read(path);
      if (!accepts(current?.entry.value ?? null)) return false;
      const createdAt = current?.entry.createdAt ?? new Date();
      try {
        await this.#client.files.write(path, JSON.stringify({ ...entry, createdAt }), {
          ...REQUEST,
          ...(current === undefined ? { createOnly: true } : { ifMatch: current.etag }),
          contentType: "application/json",
          memoryExclude: true,
        });
        return true;
      } catch (error) {
        if ((error as MirabaseError).code !== "precondition_failed") throw error;
        await sleep(Math.random() * 50 * round);
      }
    }
    throw new Error(`Could not write ${JSON.stringify(entry.key)}: other writers changed it first ${ROUNDS} times in a row`);
  }

  /** All of the files or, when one of them is already gone, none. */
  async #delete(paths: readonly string[]): Promise<void> {
    await this.#client.tree.apply(paths.map((path) => ({ op: "delete", path })), REQUEST).catch(ifAbsent(undefined));
  }
}
