/**
 * What the console calls a principal (a person or an agent on a self-hosted engine). The engine stores no name for a
 * principal, so the name is the one its newest API key was given ("Lin's laptop"); a principal without any key has
 * none, and the caller writes "Unnamed person" or "Unnamed agent". The id is never the visible name: pages keep it in a
 * `title` and behind a copy button.
 */
export type NamedKey = { readonly principal_id: string; readonly name: string; readonly created_at: string; readonly revoked_at?: string | undefined }

/** The name of the principal's newest live key; with none live, of its newest key; with no key, undefined. */
export function principalName(principalId: string, keys: readonly NamedKey[]): string | undefined {
  let newest: NamedKey | undefined
  for (const key of keys) {
    if (key.principal_id !== principalId || key.name.trim() === "") continue
    const live = key.revoked_at === undefined
    const newestLive = newest !== undefined && newest.revoked_at === undefined
    if (newest === undefined || (live && !newestLive) || (live === newestLive && key.created_at > newest.created_at)) newest = key
  }
  return newest?.name.trim()
}
