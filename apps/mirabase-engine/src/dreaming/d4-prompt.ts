import { countContextTokens } from "../adapters/context-tokenizer.js"
import { dreamPromptTokens } from "../adapters/dream-judge.js"
import type { MemoryLayer } from "../memory-model/layers.js"
import { DREAM_JUDGE_SYSTEM_PROMPT } from "../prompts/dream-judge.js"

/**
 * Prompts of D4. The system prompt defines the output contract; changing it requires incrementing
 * `DREAM_JUDGE_PROMPT_VERSION`. The user prompt holds only the group's data. The model writes no text that is stored:
 * it judges the relation and returns verbatim quotes and dates found in the text.
 */

export const D4_PROMPT_TOKEN_LIMIT = 4000
export const D4_QUOTE_WINDOW_CHARS = 400

export { DREAM_JUDGE_SYSTEM_PROMPT, dreamPromptTokens }

export type D4PromptMember = {
  readonly id: string
  readonly kind: string | null
  readonly layer: MemoryLayer
  readonly statement: string
  readonly quotes: readonly string[]
  /** Time of the source entry, UTC text. */
  readonly sourceTime: string
  readonly windows: readonly string[]
}

/** Builds the user prompt of a group. Returns undefined above 4000 tokens; the group is then not sent to the model. */
export function buildDreamJudgePrompt(members: readonly D4PromptMember[]): string | undefined {
  const prompt = JSON.stringify({
    members: members.map((member) => ({
      id: member.id, kind: member.kind ?? "unknown", layer: member.layer, statement: member.statement, quotes: member.quotes,
      source_time: member.sourceTime, source_windows: member.windows,
    })),
  })
  return countContextTokens(prompt) > D4_PROMPT_TOKEN_LIMIT ? undefined : prompt
}
