/**
 * What the verbs of a memory do (`VERBS.memory` in `x/registry.ts`). Read on first use by `x/verb-loaders.ts`, so a
 * memory opened from a file, Y / N on Home and the palette run the same code as the Memory page.
 *
 * Confirm and Reject cannot be taken back on the server: they are held (`hold: true`), one or many. Correct needs a
 * text, so it opens its form on the memory (`do=correct`). Forget is taken back on the server where the answer says
 * the memory can be restored. A person without the right is shown no verb (`false`); a state that passes is a reason.
 * The verbs that change the memory are the buttons of the inspector's foot (`foot`); the rest is in its menu.
 */
import { stringsOf } from "../../i18n.ts"
import type { Memory } from "../../space-data.ts"
import { copyText } from "../../x/copy.ts"
import { reasonOfError } from "../../x/errors.ts"
import { recordHref } from "../../x/open.ts"
import { forEachItem, mayDecide, type Verb } from "../../x/registry.ts"
import type { Capabilities, VerbContext } from "../../x/types.ts"
import { MEMORY_STRINGS } from "./strings.ts"

const text = stringsOf(MEMORY_STRINGS)

/** An account memory (`mem_…`) is governed by `memory:confirm` and erased when forgotten; any other one by `knowledge:write`. */
export const isAccountMemory = (id: string): boolean => id.startsWith("mem_")

/** Candidates and confirmed memories can be acted on; closed, rejected and forgotten ones are history. */
const isLive = (memory: Pick<Memory, "status" | "forgotten_at">): boolean =>
  (memory.status === "candidate" || memory.status === "confirmed") && memory.forgotten_at === undefined

const isCandidate = (memory: Pick<Memory, "status" | "forgotten_at">): boolean => memory.status === "candidate" && memory.forgotten_at === undefined

export const mayForget = (caps: Capabilities, memory: Pick<Memory, "id">): boolean =>
  caps.spaceRole !== "viewer" && caps.granted.has(isAccountMemory(memory.id) ? "memory:confirm" : "knowledge:write")

/** Forgotten memories are read, and taken back, only by a session that could have forgotten them either way. */
export const mayRestore = (caps: Capabilities): boolean =>
  caps.granted.has("knowledge:write") && caps.granted.has("memory:confirm") && caps.spaceRole !== "viewer"

const review = (decision: "confirm" | "reject") => async (items: readonly Memory[], ctx: VerbContext): Promise<void> => {
  // One call per memory. The first failure ends the batch; the held call reports it and the page reads its rows again.
  await forEachItem(items, ctx, (memory) => ctx.api.reviewMemory(memory.id, decision, ctx.keepalive === true ? { keepalive: true } : {}))
  ctx.done({ changed: items.map((memory) => memory.id) })
}

/**
 * One call per memory, one after the other, until one fails. When the first of them fails nothing was done: the error
 * goes on and the registry says it. Later, the answer says which memories were done and why the run stopped.
 */
async function untilFailure(items: readonly Memory[], call: (memory: Memory) => Promise<unknown>): Promise<{ readonly done: readonly string[]; readonly failure?: { readonly error: unknown } }> {
  const done: string[] = []
  for (const memory of items) {
    try { await call(memory) } catch (error) {
      if (done.length === 0) throw error
      return { done, failure: { error } }
    }
    done.push(memory.id)
  }
  return { done }
}

/** Undo of a Forget: every memory is asked for, and a notice says how many are not back and why. */
async function restoreAgain(ids: readonly string[], ctx: VerbContext): Promise<void> {
  const say = text(ctx.language)
  const answers = await Promise.allSettled(ids.map((id) => ctx.api.restoreMemory(id)))
  const failed = answers.filter((answer) => answer.status === "rejected")
  if (failed[0] !== undefined) {
    const reason = reasonOfError(failed[0].reason, ctx.t, ctx.language)
    ctx.notify({ tone: "bad", text: failed.length === ids.length ? `${say("notRestored")}. ${reason}` : say("restored.part", { n: ids.length - failed.length, m: ids.length, reason }) })
  }
  ctx.done({ reload: true })
}

export const MEMORY_VERBS: readonly Verb<Memory>[] = [
  {
    id: "confirm", label: "verb.confirm", key: "y", hold: true, foot: true,
    allowed: (caps, memory) => isCandidate(memory) && mayDecide(caps),
    run: review("confirm"),
  },
  {
    id: "reject", label: "verb.reject", key: "n", hold: true, foot: true,
    allowed: (caps, memory) => isCandidate(memory) && mayDecide(caps),
    run: review("reject"),
  },
  {
    id: "correct", label: "verb.correct", key: "e", many: false, foot: true,
    allowed: (caps, memory) => isLive(memory) && mayDecide(caps)
      && (memory.pending_proposals === undefined || memory.pending_proposals.length === 0 || { reason: (language) => text(language)("hasProposal") }),
    run: async ([memory], ctx) => {
      if (memory !== undefined) ctx.go(recordHref({ kind: "memory", id: memory.id, do: "correct" }, ctx.spaceId))
    },
  },
  {
    id: "restore", label: "verb.restore",
    allowed: (caps, memory) => memory.forgotten_at !== undefined && mayForget(caps, memory),
    run: async (items, ctx) => {
      const say = text(ctx.language)
      const { done, failure } = await untilFailure(items, (memory) => ctx.api.restoreMemory(memory.id))
      ctx.notify(failure === undefined
        ? { text: say("restored") }
        : { tone: "bad", text: say("restored.part", { n: done.length, m: items.length, reason: reasonOfError(failure.error, ctx.t, ctx.language) }) })
      ctx.done({ removed: done, reload: true })
    },
  },
  {
    id: "copyId", label: "verb.copyId", many: false,
    allowed: () => true,
    run: async ([memory], ctx) => { if (memory !== undefined) await copyText(memory.id, "id", ctx) },
  },
  {
    // In the foot only where the memory is in effect: one to review has its three decisions there, and Forget in the menu.
    id: "forget", label: "verb.forget", key: "Delete", danger: true, foot: true,
    allowed: (caps, memory) => isLive(memory) && mayForget(caps, memory),
    confirm: (items, ctx) => {
      const say = text(ctx.language)
      // An account memory is erased by a forget; the others can be restored. The text says how many of each.
      const erased = items.filter((memory) => isAccountMemory(memory.id)).length
      return {
        title: items.length === 1 ? say("forget.title") : say("forget.many", { n: items.length }),
        body: erased === 0 ? say("forget.body", { n: items.length }) : erased === items.length ? say("forget.final", { n: items.length }) : say("forget.mixed", { k: erased }),
        confirm: ctx.t("verb.forget"),
      }
    },
    run: async (items, ctx) => {
      const say = text(ctx.language)
      const restorable: string[] = []
      // One at a time, also with `keepalive`: each answer says whether that memory can be restored.
      const { done, failure } = await untilFailure(items, async (memory) => {
        const receipt = await ctx.api.forgetMemory(memory.id)
        if (receipt.restorable !== false) restorable.push(memory.id)
      })
      const undo = restorable.length === 0 ? {} : { undo: () => { void restoreAgain(restorable, ctx) } }
      // One notice for the whole run: it takes the place of the one before it, so what was forgotten before a failure,
      // the reason it stopped and Undo are said together.
      ctx.notify(failure === undefined
        ? { text: done.length === 1 ? say("forgotten") : say("forgotten.many", { n: done.length }), ...undo }
        : { tone: "bad", text: say("forgotten.part", { n: done.length, m: items.length, reason: reasonOfError(failure.error, ctx.t, ctx.language) }), ...undo })
      ctx.done({ removed: done })
    },
  },
]
