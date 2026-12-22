// Process 1, the researcher: runs one task and exits. Its result stays in the shared memory.
import { OpenMultiAgent } from "@open-multi-agent/core";

import { say, scripted, store } from "./common.ts";

const orchestrator = new OpenMultiAgent();
const team = orchestrator.createTeam("release", {
  name: "release",
  agents: [
    {
      name: "researcher",
      model: "scripted",
      adapter: scripted(() => ({ type: "text", text: "Version 2.4 starts in 210 ms. Version 2.3 needed 900 ms." })),
    },
  ],
  sharedMemoryStore: store,
});

const result = await orchestrator.runTasks(team, [
  { title: "Measure", description: "Compare the start time of versions 2.3 and 2.4.", assignee: "researcher" },
]);
say("researcher", `found: ${result.agentResults.get("researcher")?.output}`);
