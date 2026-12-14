import { replaceClosed } from "../security/closed-spans.js"
import { firstPairedElement, replacePairedElements, type PairedElementOptions } from "../security/paired-elements.js"

const DROPPED_ELEMENT_NAMES = ["script", "style", "noscript", "template", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input", "button", "textarea", "select", "option", "svg", "math"] as const
/**
 * Elements removed together with their content. Paired elements are scanned with `security/paired-elements.ts`, not
 * with a regex such as `<(…)\b[^>]*>[\s\S]*?<\/\1\s*>`, which is quadratic on unterminated input; the page is
 * untrusted.
 */
const DROP_CONTENT_TAGS: PairedElementOptions = { names: DROPPED_ELEMENT_NAMES, ignoreCase: true, opener: "tag", closerSpace: true }
const htmlElement = (name: string): PairedElementOptions => ({ names: [name], ignoreCase: true, opener: "tag", closerSpace: true })
export function firstElementMarkup(html: string, name: string): string | undefined {
  const element = firstPairedElement(html, htmlElement(name))
  return element === undefined ? undefined : html.slice(element.start, element.end)
}
function firstElementBody(html: string, name: string): string | undefined {
  const element = firstPairedElement(html, htmlElement(name))
  return element === undefined ? undefined : html.slice(element.bodyStart, element.bodyEnd)
}
const DROP_SELF_CLOSING_TAGS = /<\/?(?:script|style|noscript|template|iframe|frame|frameset|object|embed|applet|form|input|button|textarea|select|option|svg|math)\b[^>]*>/gi

const ENTITIES: Readonly<Record<string, string>> = {
  "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'",
}

export function decodeEntities(value: string): string {
  // Decode once, preserving literally quoted entities such as &amp;lt; in code examples.
  return value.replace(/&(?:nbsp|amp|lt|gt|quot|#39);/gu, (match) => ENTITIES[match] ?? match)
}

export function removeUnsafeContent(html: string): string {
  return replaceClosed(replacePairedElements(html, DROP_CONTENT_TAGS, () => ""), ">", DROP_SELF_CLOSING_TAGS, "")
}

export function textFromMarkup(markup: string): string {
  return decodeEntities(replaceClosed(markup, ">", /<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
}

function sourceMarkup(html: string): string {
  const cleaned = removeUnsafeContent(html)
  const article = firstElementMarkup(cleaned, "article")
  if (article !== undefined) return article
  const main = firstElementMarkup(cleaned, "main")
  if (main !== undefined) return main
  const body = firstElementMarkup(cleaned, "body")
  return body ?? cleaned
}

function titleFromHtml(html: string): string {
  const title = firstElementBody(html, "title")
  const heading = firstElementBody(html, "h1")
  return textFromMarkup(title ?? heading ?? "").slice(0, 240)
}

/** Runs on the extraction worker. Markup still needs snapshot sanitization before display. */
export function extractReadableArticle(html: string): { readonly title: string; readonly markup: string; readonly text: string } {
  const markup = sourceMarkup(html)
  return { title: titleFromHtml(html), markup, text: textFromMarkup(markup) }
}
