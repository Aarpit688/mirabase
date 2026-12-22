/**
 * One of the two processes that `engine.test.ts` lets race. It gets one batch of items at a time, tries all of them at
 * once, and answers which ones it won.
 */
import { Mirabase } from "@mirabase/sdk/developer";
import { decideApproval, DurableApprovalError } from "@open-multi-agent/core";

import { MirabaseStore } from "../mirabase-store.ts";

/** A key to change from `expected`, or an approval request to decide. */
export type Item = { readonly key: string; readonly expected: string | null } | { readonly requestId: string; readonly requestHash: string };

export interface Outcome {
  readonly won: boolean[];
  /** Writes that Mirabase has refused so far, because the other process had changed the file after it was read. */
  readonly refused: number;
}

const [spaceId, root, name] = process.argv.slice(2) as [string, string, string];
let refused = 0;
const client = new Mirabase({ spaceId, onResponse: ({ status }) => (refused += status === 412 ? 1 : 0) });
const store = new MirabaseStore({ client, root });

async function win(item: Item): Promise<boolean> {
  if ("key" in item) return store.compareAndSet(item.key, item.expected, name);
  try {
    await decideApproval(store, { ...item, decision: name === "a" ? "approve" : "reject", reviewer: { id: name } });
    return true;
  } catch (error) {
    if (error instanceof DurableApprovalError && error.code === "APPROVAL_CONFLICT") return false;
    throw error;
  }
}

process.on("message", async (batch: Item[]) => {
  const won = await Promise.all(batch.map(win));
  process.send!({ won, refused } satisfies Outcome);
});
process.send!("ready");
