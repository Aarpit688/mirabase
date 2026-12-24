/**
 * The key of `Run as key`, where this console can send one. The local edition cannot: the process that serves it drops
 * the `Authorization` header and sends every request with the key it holds itself (`edition/local-transport.ts`), so a
 * pasted key would change nothing and the page would name a reader that was never asked.
 */
import { edition } from "#edition"
import { playgroundKey } from "../../observe/playground-api.ts"

export const sendsKeys = (): boolean => edition.name !== "local"
export const heldKey = (): string | undefined => (sendsKeys() ? playgroundKey() : undefined)
