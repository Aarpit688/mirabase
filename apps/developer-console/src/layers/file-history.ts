/**
 * The file layer's history, as pure functions: one file's versions from its dossier (session-readable), and the Space's
 * most recent changes from the loaded Entries. `FileHistory.tsx` draws them.
 *
 * What a version tells today (`GET /v2/entries/{id}/dossier`, `stored_by.data`): when, which operation (`create`,
 * `update`, `revert`, `copy`, `merge`, `proposal_accept`), and, to a reader of request logs, which key and client.
 * Since 2026-12-04 a version also says how its bytes were written (`edit`): a partial edit (`PATCH files`) or a full
 * rewrite, and for a patch how many bytes changed. Older versions have no `edit`; the view then draws no mark.
 *
 * Who wrote a version: the connection's name from the file's version list (`written_by.writer_name`, shown to everyone
 * who reads the Space), else the key's name the dossier gives an admin or the writer itself. The client and its version
 * only reach an admin. Nothing is inferred: without either, the view says the writer is not shown. No model is shown;
 * the engine does not record one.
 */
import type { Dossier, DossierVersion, ListedVersion } from "../knowledge-api.ts"
import type { Entry } from "../space-data.ts"

/**
 * A system folder's name at a depth (1 = top level): any top-level dot folder, and `.mirabase` at any depth (Tasks keeps
 * its records in `.mirabase/tasks/`, also below a member's root, such as `/team/.mirabase/`).
 */
export function isSystemFolderName(name: string, depth: number): boolean {
  return name === ".mirabase" || (depth === 1 && name.length > 1 && name.startsWith("."))
}

/** Whether a path is, or lies inside, a system folder (`isSystemFolderName`): system files, not files a person keeps. */
export function isSystemPath(path: string): boolean {
  const parts = path.split("/")
  // The last part of a file path is its name, not a folder; a folder path is checked whole.
  return parts.some((part, index) => index > 0 && isSystemFolderName(part, index))
}

/** How a version was written; `bytes_changed` is removed plus added bytes against the previous version (patch only). */
export type VersionEdit = NonNullable<DossierVersion["edit"]>

export type HistoryVersion = DossierVersion

export type HistoryStep = {
  readonly version: HistoryVersion
  /** Who wrote it, as far as the reader may see: the connection's name, else the key's name, else nothing. */
  readonly by?: string
  /** The client and its version (`claude-code 2.3.1`), for an admin. */
  readonly client?: string
  /** The client's code (`sdk-python`) where the version names no client of its own: the view says it in words. */
  readonly clientCode?: string
  /** The client's version, where it was sent. */
  readonly clientVersion?: string
  /** `patch` and `rewrite` when the version says; `undefined` when it does not. */
  readonly write?: "patch" | "rewrite"
  /** Share of the file this version changed, 0 to 1, when the version says. */
  readonly changed?: number
}

/** The versions oldest first, each with what can honestly be said about it. */
export function historySteps(versions: readonly HistoryVersion[]): readonly HistoryStep[] {
  return [...versions].sort((a, b) => a.written_at.localeCompare(b.written_at)).map((version) => {
    // A first version is neither a partial edit nor a rewrite of anything: the operation (`create`, `copy`) says it all.
    const edit = version.edit?.kind === "create" ? undefined : version.edit
    const changed = edit?.bytes_changed !== undefined && edit.size_bytes !== undefined && edit.size_bytes > 0
      ? Math.min(1, edit.bytes_changed / edit.size_bytes) : undefined
    const written = version.written_by ?? undefined
    const by = written?.writer_name ?? version.key_name ?? undefined
    const own = written?.client_name ?? version.client_name ?? undefined
    const code = own === undefined ? written?.client ?? version.client ?? undefined : undefined
    const name = own ?? code
    const release = written?.client_version ?? version.client_version ?? undefined
    const client = name === undefined ? undefined : release === undefined ? name : `${name} ${release}`
    return {
      version,
      ...(by === undefined ? {} : { by }),
      ...(client === undefined ? {} : { client }),
      ...(code === undefined ? {} : { clientCode: code }),
      ...(client === undefined || release === undefined ? {} : { clientVersion: release }),
      ...(edit === undefined || edit.kind === "create" ? {} : { write: edit.kind }),
      ...(changed === undefined ? {} : { changed }),
    }
  })
}

/**
 * The writer as one line (`Claude · claude-code 2.3.1`), or nothing when the reader may not see who wrote it.
 * `named` says a client code in words (`sdk-python` as "Python SDK"); a client's own name stays as it is.
 */
export function writerOf(
  step: Pick<HistoryStep, "by" | "client" | "clientCode" | "clientVersion">,
  named: (code: string) => string = (code) => code,
): string | undefined {
  const client = step.clientCode === undefined ? step.client : [named(step.clientCode), step.clientVersion].filter((part) => part !== undefined).join(" ")
  const who = [step.by, client].filter((part) => part !== undefined).join(" · ")
  return who === "" ? undefined : who
}

/** One file's history as the view draws it: the versions shown, how many there are, and whether older ones exist. */
export type FileHistoryData = { readonly versions: readonly HistoryVersion[]; readonly total: number; readonly olderNotListed: boolean }

export function historyOfDossier(dossier: Pick<Dossier, "stored_by">): FileHistoryData {
  const versions = dossier.stored_by.data
  return { versions, total: dossier.stored_by.versions, olderNotListed: dossier.stored_by.versions > versions.length }
}

/**
 * The history from the file's own version list, where the dossier is not available (a deployment without the
 * knowledge map, such as the starter). The list names no operation and no writer: a version that replaced none is the
 * creation, every other one an update (a revert or a merge also shows as an update).
 */
export function historyOfListedVersions(listed: readonly ListedVersion[], more: boolean): FileHistoryData {
  const versions = listed.map((version): HistoryVersion => ({
    version_id: version.id,
    written_at: version.created_at,
    operation: version.updated_from === undefined ? "create" : "update",
    ...(version.edit === undefined ? {} : { edit: version.edit }),
    ...(version.written_by === undefined ? {} : { written_by: version.written_by }),
    ...(version.proposal === undefined ? {} : { proposal: version.proposal }),
  }))
  return { versions, total: versions.length, olderNotListed: more }
}

/**
 * The file's version list with what only the dossier says of a version (the operation, the key's name) joined in by id.
 * The list decides which versions there are and which are proposals: the dossier names proposals without saying so.
 */
export function historyOfVersionList(listed: readonly ListedVersion[], more: boolean, dossier: Pick<Dossier, "stored_by"> | null | undefined): FileHistoryData {
  const base = historyOfListedVersions(listed, more)
  if (dossier === null || dossier === undefined) return base
  const told = new Map(dossier.stored_by.data.map((version) => [version.version_id, version]))
  return { ...base, total: Math.max(base.total, dossier.stored_by.versions), versions: base.versions.map((version) => ({ ...version, ...told.get(version.version_id), ...own(version) })) }
}

/** What the version list says itself wins over the dossier; its operation is only inferred, so it does not. */
function own({ operation: _inferred, ...version }: HistoryVersion): Omit<HistoryVersion, "operation"> {
  return version
}

/**
 * The dossier's history with the writers of the file's version list joined in by version id: the dossier names the
 * writer only to an admin or the writer itself, the version list names the connection to everyone who reads the Space.
 */
export function withWriters(history: FileHistoryData, listed: readonly ListedVersion[]): FileHistoryData {
  const writers = new Map(listed.flatMap((version) => (version.written_by === undefined ? [] : [[version.id, version.written_by] as const])))
  // Only the version list says which versions were written as a proposal.
  const proposals = new Map(listed.flatMap((version) => (version.proposal === undefined ? [] : [[version.id, version.proposal] as const])))
  return {
    ...history,
    versions: history.versions.map((version) => {
      const written = writers.get(version.version_id)
      const proposal = proposals.get(version.version_id)
      return { ...version, ...(written === undefined ? {} : { written_by: written }), ...(proposal === undefined ? {} : { proposal }) }
    }),
  }
}

/** Whether any version says how it was written: without it the legend for partial edits is not shown. */
export function recordsWriteKind(versions: readonly HistoryVersion[]): boolean {
  return versions.some((version) => version.edit !== undefined && version.edit.kind !== "create")
}

export type RecentChange = { readonly entry: Entry; readonly at: string; readonly created: boolean }

/**
 * The files written most recently, newest first. `created`: the current version is the first one (written at creation).
 * Files in a system folder (`.mirabase/` of Tasks, at any depth; `isSystemPath`) are not changes a person made: left out.
 */
export function recentChanges(entries: readonly Entry[], limit: number): readonly RecentChange[] {
  return entries
    .filter((entry) => entry.file !== null && !isSystemPath(entry.file.path))
    .map((entry) => {
      // A file's own write time: `updated_at` also moves when processing finishes, which is not a change to the file.
      const at = entry.file?.modified_at ?? entry.created_at
      return { entry, at, created: at === entry.created_at }
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit)
}
