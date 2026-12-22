// Process 2, the writer: waits for the finding, drafts a release note from it, and stays up while a person decides
// whether the note may go out.
import { defineTool, getApprovalRecord, OpenMultiAgent } from "@open-multi-agent/core";
import { z } from "zod";

import { run, say, scripted, store, until } from "./common.ts";

const publish = defineTool({
  name: "publish",
  description: "Publish a release note.",
  inputSchema: z.object({ text: z.string() }),
  consequential: true,
  execute: async ({ text }) => {
    say("writer", `published: ${text}`);
    return { data: "Published." };
  },
});

const orchestrator = new OpenMultiAgent({
  // Asked before every tool call. "suspend" stores the request and stops the run until somebody has decided.
  onToolCall: ({ toolName }) => {
    if (toolName !== "publish") return { action: "allow" };
    say("writer", "wrote a release note from the finding, and waits for a decision");
    return { action: "suspend", reason: "A release note needs a reviewer." };
  },
});
const team = orchestrator.createTeam("release", {
  name: "release",
  agents: [
    {
      name: "writer",
      model: "scripted",
      customTools: [publish],
      adapter: scripted((last) => {
        if (last.type === "tool_result") {
          return { type: "text", text: last.is_error ? "The reviewer rejected the note." : "The note is out." };
        }
        const finding = last.type === "text" ? /^- task:\S+:result: (.+)$/mu.exec(last.text)?.[1] : undefined;
        return { type: "tool_use", id: "publish-1", name: "publish", input: { text: `Faster start. ${finding}` } };
      }),
    },
  ],
  sharedMemoryStore: store,
});

await until(async () => (await store.list()).find(({ key }) => key.startsWith("researcher/")));

/** Starts the run, or continues it from its checkpoint: after a decision, or after a restart of this process. */
const work = () =>
  orchestrator.restore(
    team,
    [{ title: "Release note", description: "Write and publish the release note.", assignee: "writer", memoryScope: "all" }],
    { checkpoint: { runId: run } },
  );
let result = await work();
while (result.pendingApprovals?.length) {
  for (const { id } of result.pendingApprovals) await until(async () => (await getApprovalRecord(store, id))?.decision);
  result = await work();
}
say("writer", `finished: ${result.agentResults.get("writer")?.output}`);
