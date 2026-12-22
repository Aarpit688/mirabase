// Process 3, the reviewer: finds the request in the store, shows it, and records the decision. It can run on any
// machine that reaches the Space. Without a decision as the second argument it asks for one.
import { createInterface } from "node:readline/promises";

import { APPROVAL_KEY_PREFIX, decideApproval, getApprovalRecord } from "@open-multi-agent/core";

import { say, store, until } from "./common.ts";

const request = await until(async () => {
  for (const { key } of await store.list()) {
    if (!key.startsWith(APPROVAL_KEY_PREFIX)) continue;
    const record = await getApprovalRecord(store, key.slice(APPROVAL_KEY_PREFIX.length));
    if (record !== null && record.decision === undefined) return record.request;
  }
  return undefined;
});
if (request.content.kind !== "tool_call") throw new Error(`Unexpected request: ${request.content.kind}`);
say("reviewer", `reads the request: ${request.content.toolName} ${JSON.stringify(request.content.input)}`);

const terminal = createInterface({ input: process.stdin, output: process.stdout });
let answer = process.argv[3];
while (answer !== "approve" && answer !== "reject") answer = await terminal.question("approve or reject? ");
terminal.close();
const { decision } = await decideApproval(store, {
  requestId: request.id,
  requestHash: request.requestHash,
  decision: answer,
  reviewer: { id: "release-manager" },
});
say("reviewer", decision);
