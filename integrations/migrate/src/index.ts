/**
 * Import what you exported from Mem0, Zep, Letta or Hindsight into Mirabase. Offline by design: it reads files you
 * already have and never calls the other service.
 *
 * @example
 * const json = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync("memories.json"));
 * const plan = planExport("mem0", JSON.parse(json));
 * console.log(summarize(plan));                       // what would be written; nothing is sent
 * await applyPlan(new Mirabase(), plan, { spacePerOwner: true });
 */
import type { Plan, Source } from "./plan.js";
import { type HindsightOptions, planHindsight } from "./sources/hindsight.js";
import { planLetta } from "./sources/letta.js";
import { planMem0 } from "./sources/mem0.js";
import { planZep } from "./sources/zep.js";

export type { Plan, PlanItem, PlanMessage, Skipped, Source } from "./plan.js";
export { MEMORY_MAX_CHARACTERS, MESSAGES_PER_BATCH } from "./plan.js";
export {
  type ApplyOptions,
  applyPlan,
  type Failure,
  mergePlans,
  type Placement,
  placementProblem,
  type Report,
  readState,
  type Summary,
  summarize,
  type Target,
  writeState,
} from "./run.js";
export { isJsonLines, readExport, readJson, readJsonLines } from "./files.js";
export { HINDSIGHT_SCHEMA_VERSION, type HindsightArchive, type HindsightOptions, looksLikeZip, readHindsightArchive } from "./sources/hindsight.js";
export { ZIP_LIMITS, type ZipLimits } from "./zip.js";
export { planHindsight, planLetta, planMem0, planZep };

export const SOURCES: readonly Source[] = ["mem0", "zep", "letta", "hindsight"];

/**
 * Reads one parsed export file. `name` (the file's name) stands in for a thread or agent id the file does not carry.
 * `facts`, `bank` and `requireCompleteList` apply to Hindsight only.
 */
export function planExport(source: Source, root: unknown, options: { name?: string; now?: Date } & HindsightOptions = {}): Plan {
  switch (source) {
    case "mem0":
      return planMem0(root, options);
    case "zep":
      return planZep(root, options);
    case "letta":
      return planLetta(root, options);
    case "hindsight":
      return planHindsight(root, options);
    default:
      throw new Error(`Unknown source: ${String(source)}. Known: ${SOURCES.join(", ")}.`);
  }
}
