import { z } from "zod"

export const ACCOUNT_MEMORY_KINDS = [
  "role",
  "project",
  "commitment",
  "preference",
  "person",
  "fact",
  "episode_summary",
  "interview_answer",
  "first_screen_pin",
  "ask_less",
] as const

/**
 * The account memory kinds the developer API accepts (`POST /v2/memories` with `scope: "account"`). The last three of
 * `ACCOUNT_MEMORY_KINDS` are the App's (onboarding answers, the home-screen pin, "ask less"): `/v2` never returns
 * `first_screen_pin` or `ask_less` from context or answer (`recall/account-memory-scope.ts`), so accepting them wrote
 * memories that silently did nothing.
 */
export const DEVELOPER_ACCOUNT_MEMORY_KINDS = [
  "role",
  "project",
  "commitment",
  "preference",
  "person",
  "fact",
  "episode_summary",
] as const satisfies readonly (typeof ACCOUNT_MEMORY_KINDS)[number][]

export const AccountMemoryKindSchema = z.enum(ACCOUNT_MEMORY_KINDS)
export type AccountMemoryKind = z.infer<typeof AccountMemoryKindSchema>
export const AccountMemoryStatusSchema = z.enum(["active", "candidate", "rejected", "forgotten"])
