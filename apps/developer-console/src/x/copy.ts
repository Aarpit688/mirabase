import type { Language } from "../i18n.ts"
import { xText } from "./strings.ts"
import type { NoticeInput } from "./types.ts"

/** What was copied, for the notice: `Path copied`. */
export type CopyWhat = "path" | "id" | "link" | "request" | "text"

/**
 * Copies a text and says so in one notice (`Link copied`), or says that the browser did not allow it. True when the
 * text is on the clipboard. `ctx` is a verb's context, or `{ notify, language }` of a component.
 */
export async function copyText(value: string, what: CopyWhat, ctx: { readonly notify: (notice: NoticeInput) => void; readonly language: Language }): Promise<boolean> {
  const say = xText(ctx.language)
  try {
    if (typeof navigator === "undefined" || navigator.clipboard === undefined) throw new Error("no clipboard")
    await navigator.clipboard.writeText(value)
    // One id: a second copy replaces the notice of the first instead of queueing behind it.
    ctx.notify({ id: "copy", text: say(`copied.${what}`) })
    return true
  } catch {
    ctx.notify({ id: "copy", tone: "bad", text: say("copy.failed") })
    return false
  }
}
