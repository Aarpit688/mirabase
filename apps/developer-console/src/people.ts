import type { Api } from "./api.ts"

/**
 * The people of the account by principal: the session's own and every team member's, with the name the team list
 * gives them. Read where principals cannot be (Mirabase Cloud), so that their keys are not listed as agents, and for
 * "Connected by". `complete` is false when the list was refused, failed or was cut off: a principal missing from it may
 * then be a person, and nothing may be concluded from that (`AgentsInput.people`).
 */
export async function peopleOf(api: Pick<Api, "listMembers">, self: string, selfLabel: string): Promise<{ readonly names: ReadonlyMap<string, string>; readonly complete: boolean }> {
  const people = new Map([[self, selfLabel]])
  try {
    let cursor: string | undefined
    do {
      const page = await api.listMembers(cursor)
      for (const member of page.data) if (member.principal_id !== self) people.set(member.principal_id, member.label)
      cursor = page.next_cursor
    } while (cursor !== undefined && people.size < 1000)
    return { names: people, complete: cursor === undefined }
  } catch {
    // The team list is optional here, but the page says that it is missing.
    return { names: people, complete: false }
  }
}
