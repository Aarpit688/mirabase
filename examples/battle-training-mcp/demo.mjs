import {
  DEFAULT_ARENA_MCP_URL,
  StreamableMcpClient,
  buildMatchLesson,
  loadLiveLesson,
  saveLessonToMirabase,
} from "./arena-client.mjs";

const live = process.argv.includes("--live");
const arenaUrl = process.env.BATTLE_TRAINING_MCP_URL || DEFAULT_ARENA_MCP_URL;

async function main() {
  if (!live) {
    const sample = buildMatchLesson(
      [
        { name: "house-starter", rating: 860, sets: 120 },
        { name: "vanguard-demo", rating: 1180, sets: 42 },
      ],
      "vanguard-demo",
    );
    console.log("[offline] Sample tactical memory note:", sample.summary);
    console.log("Pass --live to query https://api.battle.training/mcp.");
    return;
  }

  const arena = new StreamableMcpClient(arenaUrl);
  const init = await arena.initialize();
  const tools = await arena.listTools();
  console.log(`Connected to ${arenaUrl} (${init?.serverInfo?.name ?? "battle.training"}), tools=${tools.length}`);
  console.log("Sample tools:", tools.slice(0, 8).map((t) => t.name).join(", "));

  const lesson = await loadLiveLesson(arena);
  console.log("[live] Tactical memory note:", lesson.summary);
  const sync = await saveLessonToMirabase({
    mirabaseUrl: process.env.MIRABASE_API_URL,
    agentKey: process.env.AGENT_KEY,
    path: "/tactics/battle-training-latest.md",
    lessonSummary: `${lesson.summary}\nTools discovered: ${tools.length}`,
  });
  console.log("Mirabase sync:", JSON.stringify(sync));
  // A refused MIRABASE_API_URL is a configuration error: exit non-zero, as an address that does not parse always did.
  if (sync.reason === "invalid_url" || sync.reason === "insecure_url") process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
