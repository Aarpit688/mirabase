/**
 * The codes of the context compiler (sources, reasons, routing rules) in words, for the Context page. A code without
 * words reads "Other", never the code itself; the page puts that in a `title`.
 */
import { ruleParts } from "./context-layers.ts"

type Look = (key: string, fallback: string) => string

/** A source of the context compiler (`memory`, `files`, …) in words. */
export function sourceLabel(source: string, lookupL: Look): string {
  return lookupL(`cx.src.${source}`, lookupL("cx.src.other", "Other"))
}

/** Why a source took what it took (`filled`, `below_relevance_floor`, …) in words. */
export function whyLabel(why: string, lookupL: Look): string {
  return lookupL(`cx.why.${why}`, lookupL("cx.why.other", "Other"))
}

/** A routing rule in words, with the values it names translated (a source, a purpose, a reason). */
export function ruleLabel(rule: string, lookupL: Look): string {
  const { key, values } = ruleParts(rule)
  const template = lookupL(key, "")
  if (template === "") return lookupL("cx.rule.other", "Other routing rule")
  return Object.entries(values).reduce((out, [name, value]) => {
    const code = value.replace(/^kind:/u, "")
    const word = name === "source" ? sourceLabel(code, lookupL) : name === "n" ? code : lookupL(`cx.val.${code}`, lookupL("cx.val.other", "other"))
    return out.replaceAll(`{${name}}`, word)
  }, template)
}
