/**
 * What the verbs of a file do (`VERBS.file` in `x/registry.ts`). Read on first use by `x/verb-loaders.ts`, so the row
 * menu, the inspector foot, the selection bar and the palette run the same code.
 *
 * A folder row and a row of the trash go through the same verbs: a folder stands in as an Entry whose type is
 * `FOLDER_TYPE`, a trashed file carries `trash`. A person without the right to a verb is shown none (`false`); a state
 * that can change is a reason. Moving to the trash can be taken back, so it does not ask: its notice has Undo.
 * Deleting permanently cannot, so it confirms with its reach. Every call goes to the Space of the records themselves
 * (`ctx.spaceId`). A verb that fails throws: the set says what was not done and why.
 */
import { planDelete, runDelete, runUndo, forEachEntry, PartialDeletion, type DeleteTarget, type UndoToken } from "../../deletion.ts"
import { saveFile } from "../../download.ts"
import { PREVIEW_DOWNLOAD_MAX_BYTES, readRaw, TooLarge } from "../../file-read.ts"
import { stringsOf } from "../../i18n.ts"
import { askUpload } from "../../shell/upload-store.ts"
import { formatBytes } from "../../snippets.ts"
import type { Entry } from "../../space-data.ts"
import { isEditable } from "../../text-edit.ts"
import { copyText } from "../../x/copy.ts"
import { reasonOfError } from "../../x/errors.ts"
import { recordHref } from "../../x/open.ts"
import { inReach, mayWrite, type Verb } from "../../x/registry.ts"
import type { VerbContext } from "../../x/types.ts"
import { askForm, isFolder, isLoose, isTrashed, nameOf, reprocessHelps } from "./files-model.ts"
import { FILES_STRINGS } from "./strings.ts"

const text = stringsOf(FILES_STRINGS)

/** A stored item the verbs are for: not a folder, not in the trash, not the row `Not in a folder`. */
const isFile = (entry: Entry): boolean => !isFolder(entry) && !isTrashed(entry) && !isLoose(entry)

/** The request that reads this file with a key, for a terminal. The key is the shell's variable, never a value. */
export function requestText(baseUrl: string, entry: Pick<Entry, "id" | "space_id" | "file">): string {
  const url = entry.file === null
    ? `${baseUrl}/v2/entries/${encodeURIComponent(entry.id)}/content?view=text`
    : `${baseUrl}/v2/spaces/${encodeURIComponent(entry.space_id)}/files?path=${encodeURIComponent(entry.file.path)}`
  return `curl '${url.replaceAll("'", `'\\''`)}' \\\n  -H "Authorization: Bearer $MIRABASE_API_KEY"`
}

async function trash(items: readonly Entry[], ctx: VerbContext): Promise<void> {
  const say = text(ctx.language)
  const spaceId = ctx.spaceId ?? items[0]?.space_id
  if (spaceId === undefined) return
  const withPath = items.filter((entry) => entry.file !== null)
  const byId = items.filter((entry) => entry.file === null)
  const folders = withPath.filter(isFolder)
  const undo: { batches: string[]; entries: string[] } = { batches: [], entries: [] }
  let files = 0
  let counted = true
  const why = (error: unknown): string => reasonOfError(error, ctx.t, ctx.language)
  const tell = (failure?: unknown) => {
    const token: UndoToken = { batches: undo.batches, entries: undo.entries, files }
    const moved = undo.batches.length + undo.entries.length > 0
    // Nothing left: the set says what was not done and why.
    if (!moved && failure !== undefined) throw failure
    const done = !counted ? say("f.trashedItems", { n: items.length }) : byId.length > 0 ? say("f.trashedItems", { n: files }) : say("f.trashed", { n: files })
    ctx.notify({
      ...(failure === undefined ? {} : { tone: "bad" as const }),
      text: failure === undefined ? done : say("f.trashedPart", { reason: why(failure) }),
      ...(moved ? { undo: () => { void runUndo(ctx.api, spaceId, token).then(() => { ctx.done({ reload: true }) }, (error: unknown) => { ctx.notify({ tone: "bad", text: why(error) }) }) } } : {}),
    })
    ctx.done(moved ? { removed: items.map((entry) => entry.id), reload: true } : {})
  }
  try {
    // A folder is counted before it goes: its size decides whether one request can take it.
    const tree = (await Promise.all(folders.map(async (folder) => {
      const read = await ctx.api.subtree(spaceId, folder.file?.path ?? "")
      if (read.truncated) counted = false
      return read.items
    }))).flat()
    const targets = withPath.map((entry): DeleteTarget => ({ kind: isFolder(entry) ? "dir" : "file", path: entry.file?.path ?? "" }))
    const plan = planDelete(targets, tree)
    files = plan.files
    if (plan.targets.length > 0) {
      try {
        undo.batches.push(...(await runDelete(ctx.api, spaceId, plan)).batches)
      } catch (caught) {
        if (!(caught instanceof PartialDeletion)) throw caught
        undo.batches.push(...caught.undo.batches)
        counted = false
        tell(caught.cause)
        return
      }
    }
    for (const entry of byId) {
      await ctx.api.trashEntry(entry.id)
      undo.entries.push(entry.id)
      files += 1
    }
  } catch (error) {
    tell(error)
    return
  }
  tell()
}

export const FILE_VERBS: readonly Verb<Entry>[] = [
  {
    id: "reprocess", label: "verb.reprocess", foot: true,
    allowed: (caps, entry) => {
      if (!isFile(entry) || !mayWrite(caps)) return false
      const helps = reprocessHelps(entry)
      return helps === "no" ? false : helps === "yes" || { reason: (language) => text(language)("f.reprocessFinal") }
    },
    run: async (items, ctx) => {
      const say = text(ctx.language)
      const result = await forEachEntry(items.map((entry) => entry.id), (id) => ctx.api.reprocess(id))
      const first = result.failed[0]
      if (result.done.length > 0) ctx.notify({ text: items.length === 1 && items[0] !== undefined ? say("f.reprocessing", { name: nameOf(items[0]) }) : say("f.reprocessingMany", { n: result.done.length }) })
      ctx.done({ changed: [...result.done], reload: true })
      if (first !== undefined) throw first.error
    },
  },
  {
    id: "download", label: "verb.download", many: false, foot: true,
    allowed: (caps, entry) => caps.fileDownload && isFile(entry) && entry.file !== null,
    run: async ([entry], ctx) => {
      if (entry === undefined || entry.file === null) return
      const say = text(ctx.language)
      const name = nameOf(entry)
      try {
        const { bytes } = await readRaw({ baseUrl: ctx.api.baseUrl, fetch: ctx.api.fetch }, entry.id, undefined, PREVIEW_DOWNLOAD_MAX_BYTES, entry.file.media_type)
        // Saved as bytes of no type a browser would open in place of saving.
        saveFile(name, new Blob([bytes], { type: "application/octet-stream" }), "application/octet-stream")
        ctx.notify({ text: say("f.downloaded", { name }) })
      } catch (error) {
        if (!(error instanceof TooLarge)) throw error
        ctx.notify({ tone: "bad", text: say("f.downloadTooLarge", { name, size: formatBytes(entry.file.size, ctx.language), limit: formatBytes(PREVIEW_DOWNLOAD_MAX_BYTES, ctx.language) }) })
      }
    },
  },
  {
    id: "restore", label: "verb.restore",
    allowed: (caps, entry) => isTrashed(entry) && mayWrite(caps),
    run: async (items, ctx) => {
      const say = text(ctx.language)
      const result = await forEachEntry(items.map((entry) => entry.id), (id) => ctx.api.restoreEntry(id))
      const first = result.failed[0]
      ctx.notify(first === undefined
        ? { text: say("f.restored", { n: result.done.length }) }
        : { tone: "bad", text: say("f.restoredPart", { n: result.done.length, m: items.length, reason: reasonOfError(first.error, ctx.t, ctx.language) }) })
      ctx.done({ removed: [...result.done], reload: true })
    },
  },
  {
    id: "edit", label: "verb.edit", many: false,
    allowed: (caps, entry) => caps.fileWrites && isFile(entry) && entry.file !== null && isEditable(entry.file) && mayWrite(caps) && inReach(caps, entry),
    run: async ([entry], ctx) => { if (entry !== undefined) ctx.go(recordHref({ kind: "file", id: entry.id, do: "edit" }, ctx.spaceId)) },
  },
  {
    id: "rename", label: "verb.rename", many: false,
    allowed: (caps, entry) => caps.fileWrites && isFile(entry) && entry.file !== null && mayWrite(caps) && inReach(caps, entry),
    run: async ([entry], ctx) => { if (entry !== undefined) ctx.go(recordHref({ kind: "file", id: entry.id, do: "rename" }, ctx.spaceId)) },
  },
  {
    id: "move", label: "verb.move",
    allowed: (caps, entry) => caps.fileWrites && !isTrashed(entry) && entry.file !== null && mayWrite(caps) && inReach(caps, entry),
    run: async (items, ctx) => {
      const [only] = items
      if (items.length === 1 && only !== undefined && !isFolder(only)) ctx.go(recordHref({ kind: "file", id: only.id, do: "move" }, ctx.spaceId))
      else askForm({ kind: "move", items })
    },
  },
  {
    id: "copyPath", label: "verb.copyPath", many: false,
    allowed: (_caps, entry) => entry.file !== null,
    run: async ([entry], ctx) => { if (entry !== undefined) await copyText(isTrashed(entry) ? entry.trash.path ?? entry.file?.path ?? "" : entry.file?.path ?? "", "path", ctx) },
  },
  {
    id: "copyId", label: "verb.copyFileId", many: false,
    allowed: (_caps, entry) => !isFolder(entry) && !isLoose(entry) && !entry.id.startsWith("path:"),
    run: async ([entry], ctx) => { if (entry !== undefined) await copyText(entry.id, "id", ctx) },
  },
  {
    id: "copyRequest", label: "verb.copyRequest", many: false,
    // A request needs a key: for the people who can create one.
    allowed: (caps, entry) => isFile(entry) && !entry.id.startsWith("path:") && (caps.role === "owner" || caps.role === "admin"),
    run: async ([entry], ctx) => { if (entry !== undefined) await copyText(requestText(ctx.api.baseUrl, entry), "request", ctx) },
  },
  {
    id: "uploadHere", label: "x.uploadHere", many: false,
    allowed: (caps, entry) => isFolder(entry) && caps.fileAdds && mayWrite(caps) && inReach(caps, entry),
    run: async ([entry], ctx) => {
      const spaceId = ctx.spaceId ?? entry?.space_id
      if (entry?.file !== null && entry?.file !== undefined && spaceId !== undefined) askUpload({ spaceId, folder: entry.file.path })
    },
  },
  {
    id: "trash", label: "verb.trash", key: "Delete", danger: true, foot: true,
    allowed: (caps, entry) => !isTrashed(entry) && !isLoose(entry) && !entry.id.startsWith("path:") && mayWrite(caps) && inReach(caps, entry),
    run: trash,
  },
  {
    id: "purge", label: "verb.purge", danger: true,
    allowed: (caps, entry) => isTrashed(entry) && caps.granted.has("knowledge:manage") && (caps.spaceRole === undefined || caps.spaceRole === "owner"),
    confirm: (items, ctx) => {
      const say = text(ctx.language)
      return { title: say("f.purgeTitle", { n: items.length }), body: say("f.purgeBody", { n: items.length }), confirm: ctx.t("verb.purge") }
    },
    run: async (items, ctx) => {
      const say = text(ctx.language)
      const result = await forEachEntry(items.map((entry) => entry.id), (id) => ctx.api.purgeEntry(id))
      const first = result.failed[0]
      ctx.notify(first === undefined
        ? { text: say("f.purged", { n: result.done.length }) }
        : { tone: "bad", text: say("f.purgedPart", { n: result.done.length, m: items.length, reason: reasonOfError(first.error, ctx.t, ctx.language) }) })
      ctx.done({ removed: [...result.done] })
    },
  },
]
