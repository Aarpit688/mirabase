import guide from "../../../../docs/agent-guide.json" with { type: "json" }

/**
 * The lines to try saying to an AI tool once it is connected, from the agent guide the MCP handshake is written from
 * (`docs/agent-guide.json`): the console never words them again. A line says what it needs from the connection (`needs`)
 * and when it makes sense (`when`): an empty library only gets the lines that work with nothing saved, and a connection
 * that cannot save gets only the ones that read.
 */
export type TryLine = { readonly needs: string; readonly when: string; readonly en: string; readonly zh: string }

export const TRY_LINES: readonly TryLine[] = guide.tryAsking
export const TRY_EMPTY_FOLLOWUP: { readonly en: string; readonly zh: string } = guide.emptyFollowup

const WRITES: ReadonlySet<string> = new Set(["remember", "save"])

export function tryLines(input: { readonly empty: boolean; readonly canWrite: boolean; readonly lines?: readonly TryLine[] }): readonly TryLine[] {
  return (input.lines ?? TRY_LINES).filter((line) => (!input.empty || line.when === "any") && (input.canWrite || !WRITES.has(line.needs)))
}
