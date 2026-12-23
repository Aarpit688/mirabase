/**
 * What the verbs of a fact and of a table do (`VERBS.fact`, `VERBS.table` in `x/registry.ts`). Read on first use by
 * `x/verb-loaders.ts`, so a fact opened from a file's Learned tab and the palette run the same code as this page.
 *
 * A fact is a memory (`fact:<memory id>`): Confirm, Reject, Correct and Forget are the memory's own verbs, run on the
 * memory behind the fact (`ofMemory`), so a decision made here and one made on the Memory page cannot differ. A fact to
 * review offers its three decisions; a fact in effect Correct and Forget, and in the menu Open in Memory, Reprocess
 * source and Copy as request. A person without the right is shown no verb.
 */
import { stringsOf } from "../../i18n.ts"
import type { Evidence, FactItem, TableItem } from "../../knowledge-api.ts"
import type { Memory } from "../../space-data.ts"
import { copyText } from "../../x/copy.ts"
import { recordHref } from "../../x/open.ts"
import { shownPath } from "../../x/paths.ts"
import { forEachItem, mayWrite, type Verb } from "../../x/registry.ts"
import type { VerbChange, VerbContext } from "../../x/types.ts"
import { MEMORY_VERBS } from "../memory/verbs.ts"
import { KNOWLEDGE_STRINGS } from "./strings.ts"

const text = stringsOf(KNOWLEDGE_STRINGS)

/** A fact as a verb may be given it: a list item, or the opened one with its evidence. */
type Fact = FactItem & { readonly evidence?: readonly Evidence[]; readonly replaced?: true }

const toReview = (fact: Fact): boolean => fact.status === "candidate" && fact.replaced !== true

/** The files a fact came from, as far as the read in hand says: the list's `files`, else the evidence. */
export function sourcesOf(fact: Fact): readonly { readonly entry_id: string; readonly path?: string }[] {
  const all = [...(fact.files ?? []), ...(fact.evidence ?? []).map((quote) => ({ entry_id: quote.entry_id, ...(quote.path === undefined ? {} : { path: quote.path }) }))]
  return all.filter((file, index) => all.findIndex((other) => other.entry_id === file.entry_id) === index)
}

/** The request that reads one fact with every quote behind it, for an agent or a script. */
export function factRequestText(baseUrl: string, id: string): string {
  return [
    `curl "${baseUrl}/v2/knowledge/items/${encodeURIComponent(id)}?view=evidence" \\`,
    `  -H "Authorization: Bearer $MIRABASE_API_KEY"`,
    "",
    "# MCP: mira.knowledge.get",
    JSON.stringify({ id, view: "evidence" }, null, 2),
  ].join("\n")
}

/** The memory behind a fact, as far as the memory's verbs ask: its id and its status. */
const memoryOf = (fact: Fact): Memory => ({ id: fact.memory_id, status: fact.status, text: fact.text, kind: fact.kind, pinned: false, created_at: "", updated_at: "" })

/** The memory's verb run on the memories behind the facts. What it tells the page names the facts (`fact:<id>`). */
function ofMemory(id: "confirm" | "reject" | "correct" | "forget"): Verb<FactItem> {
  const verb = MEMORY_VERBS.find((item) => item.id === id)
  if (verb === undefined) throw new Error(`no memory verb ${id}`)
  const { confirm, ...rest } = verb
  const factIds = (ids: readonly string[] | undefined) => ids?.map((memoryId) => `fact:${memoryId}`)
  const forFacts = (ctx: VerbContext): VerbContext => ({
    ...ctx,
    done: (change: VerbChange) => {
      const [changed, removed] = [factIds(change.changed), factIds(change.removed)]
      ctx.done({ ...change, ...(changed === undefined ? {} : { changed }), ...(removed === undefined ? {} : { removed }) })
    },
  })
  return {
    ...rest,
    // A fact a newer value took over is history: nothing is decided on it.
    allowed: (caps, fact: Fact) => fact.replaced !== true && verb.allowed(caps, memoryOf(fact)),
    run: (items, ctx) => verb.run(items.map(memoryOf), forFacts(ctx)),
    ...(confirm === undefined ? {} : { confirm: (items: readonly FactItem[], ctx: VerbContext) => confirm(items.map(memoryOf), ctx) }),
  }
}

const forget = ofMemory("forget")

export const FACT_VERBS: readonly Verb<FactItem>[] = [
  ofMemory("confirm"),
  ofMemory("reject"),
  ofMemory("correct"),
  {
    id: "openMemory", label: "verb.openMemory", many: false,
    allowed: (_caps, fact) => !toReview(fact),
    run: async ([fact], ctx) => { if (fact !== undefined) ctx.go(recordHref({ kind: "memory", id: fact.memory_id }, ctx.spaceId)) },
  },
  {
    id: "reprocessSource", label: "verb.reprocessSource",
    allowed: (caps, fact) => !toReview(fact) && sourcesOf(fact).length > 0 && mayWrite(caps),
    run: async (items, ctx) => {
      const files = items.flatMap(sourcesOf).filter((file, index, all) => all.findIndex((other) => other.entry_id === file.entry_id) === index)
      await forEachItem(files, ctx, (file) => ctx.api.reprocess(file.entry_id))
      const [first, ...others] = files
      if (first !== undefined) {
        const say = text(ctx.language)
        ctx.notify({ text: others.length === 0 && first.path !== undefined ? say("kn.reprocessed", { path: shownPath(first.path) }) : say("kn.reprocessedMany", { n: files.length }) })
      }
      ctx.done({ changed: items.map((fact) => fact.id) })
    },
  },
  {
    id: "copyRequest", label: "verb.copyAsRequest", many: false,
    allowed: (_caps, fact) => !toReview(fact),
    run: async ([fact], ctx) => { if (fact !== undefined) await copyText(factRequestText(ctx.api.baseUrl, fact.id), "request", ctx) },
  },
  // One to review is rejected, not forgotten: the two would read as the same step.
  { ...forget, allowed: (caps, fact) => (toReview(fact) ? false : forget.allowed(caps, fact)) },
]

export const TABLE_VERBS: readonly Verb<TableItem>[] = [
  {
    // The request is built in the table's inspector: the verb opens it there (`do=buildRequest`). A button although it
    // changes nothing: it is the one verb of a table, and a menu of one entry would only hide it.
    id: "buildRequest", label: "verb.buildRequest", many: false, foot: true,
    allowed: () => true,
    run: async ([table], ctx) => { if (table !== undefined) ctx.go(recordHref({ kind: "table", id: table.id.slice(table.id.indexOf(":") + 1), do: "buildRequest" }, ctx.spaceId)) },
  },
]
