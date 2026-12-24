import { Lexer, type Token, type Tokens } from "marked"

/**
 * 检索测试台里的 Markdown：回答和命中的原文都来自用户文档和模型，所以只拿 `marked` 的词法分析器出词元，
 * 再换成下面这几种节点，由 `Markdown.tsx` 一个个画成 React 元素。不经过 HTML 字符串：
 * - 源文里的 HTML（块级、行内）一律当文字显示；
 * - 链接只认 http、https、mailto，别的（javascript:、data:、相对地址、锚点）只留文字；
 * - 图片不加载，画成指向原地址的链接（地址不安全时只留替代文字）；
 * - 回答里的引用号 `[cN]` 在文字节点里拆出来，列表、表格、强调里都一样。
 * 纯函数，不碰 DOM，`markdown.test.ts` 直接测。
 */

export type MdInline =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "cite"; readonly id: string }
  | { readonly kind: "strong" | "em" | "del"; readonly children: readonly MdInline[] }
  | { readonly kind: "code"; readonly text: string }
  /** `href` 是检查过的地址；`image` 表示源文写的是图片。 */
  | { readonly kind: "link"; readonly href: string; readonly title?: string; readonly image?: true; readonly children: readonly MdInline[] }
  | { readonly kind: "br" }

export type MdAlign = "left" | "center" | "right" | null

export type MdListItem = { readonly checked?: boolean; readonly children: readonly MdBlock[] }

export type MdBlock =
  | { readonly kind: "paragraph"; readonly children: readonly MdInline[] }
  /** 紧凑列表项里的一段文字：不包 `<p>`。 */
  | { readonly kind: "plain"; readonly children: readonly MdInline[] }
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3 | 4 | 5 | 6; readonly children: readonly MdInline[] }
  | { readonly kind: "code"; readonly lang: string; readonly text: string }
  | { readonly kind: "quote"; readonly children: readonly MdBlock[] }
  | { readonly kind: "list"; readonly ordered: boolean; readonly start: number; readonly items: readonly MdListItem[] }
  | { readonly kind: "table"; readonly align: readonly MdAlign[]; readonly header: readonly (readonly MdInline[])[]; readonly rows: readonly (readonly (readonly MdInline[])[])[] }
  | { readonly kind: "hr" }

export type MdOptions = {
  /** 把 `[cN]` 拆成引用节点。命中的原文不拆，原样是文字。 */
  readonly citations?: boolean
}

const SAFE_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:", "mailto:"])

/** 只放行能解析成绝对地址、协议是 http、https、mailto 的链接；返回规范化之后的地址。 */
export function safeHref(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (trimmed === "") return undefined
  // URL 解析会删掉制表和换行（`java\nscript:` 会变回 `javascript:`），协议再按小写比，所以变形的写法同样挡得住。
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return undefined
  }
  return SAFE_PROTOCOLS.has(url.protocol) ? url.href : undefined
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " }

/** 文字里的字符引用换回字符。只认常见的几个命名引用和数字引用，不认识的原样留着；结果只进文字节点。 */
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text
  return text.replaceAll(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]+);/giu, (whole, body: string) => {
    if (body.startsWith("#")) {
      const code = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10)
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "�"
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole
  })
}

const CITE = /\[(c[1-9]\d*)\]/gu

function textWithCitations(text: string, options: MdOptions): MdInline[] {
  if (options.citations !== true) return text === "" ? [] : [{ kind: "text", text }]
  const parts: MdInline[] = []
  let last = 0
  for (const match of text.matchAll(CITE)) {
    if (match.index > last) parts.push({ kind: "text", text: text.slice(last, match.index) })
    parts.push({ kind: "cite", id: match[1]! })
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) })
  return parts
}

/** 相邻的文字合成一段：`[c1]` 可能被拆在几个文字词元里（比如 `\[` 转义之后），合起来再找引用号。 */
function mergeText(nodes: readonly MdInline[], options: MdOptions): MdInline[] {
  const merged: MdInline[] = []
  let pending = ""
  const flush = () => {
    if (pending !== "") merged.push(...textWithCitations(pending, options))
    pending = ""
  }
  for (const node of nodes) {
    if (node.kind === "text") pending += node.text
    else {
      flush()
      merged.push(node)
    }
  }
  flush()
  return merged
}

function inlineOf(tokens: readonly Token[] | undefined, options: MdOptions): MdInline[] {
  const out: MdInline[] = []
  for (const token of tokens ?? []) out.push(...inlineToken(token, options))
  return mergeText(out, options)
}

function inlineToken(token: Token, options: MdOptions): MdInline[] {
  switch (token.type) {
    case "text": {
      const text = token as Tokens.Text
      if (text.tokens !== undefined && text.tokens.length > 0) return inlineOf(text.tokens, options)
      return [{ kind: "text", text: decodeEntities(text.text) }]
    }
    case "escape": return [{ kind: "text", text: (token as Tokens.Escape).text }]
    case "strong": return [{ kind: "strong", children: inlineOf((token as Tokens.Strong).tokens, options) }]
    case "em": return [{ kind: "em", children: inlineOf((token as Tokens.Em).tokens, options) }]
    case "del": return [{ kind: "del", children: inlineOf((token as Tokens.Del).tokens, options) }]
    case "codespan": return [{ kind: "code", text: (token as Tokens.Codespan).text }]
    case "br": return [{ kind: "br" }]
    // 源文里的 HTML 只当文字：标签照原样显示出来，不会变成元素。
    case "html": return [{ kind: "text", text: token.raw }]
    case "link": {
      const link = token as Tokens.Link
      // `[c1]: https://…` 这样的定义会让 `[c1]` 变成引用式链接；在回答里它仍是引用号。
      if (options.citations === true && /^\[c[1-9]\d*\]$/u.test(link.raw)) return [{ kind: "text", text: link.raw }]
      const href = safeHref(link.href)
      const children = inlineOf(link.tokens, options)
      if (href === undefined) return children.length > 0 ? children : [{ kind: "text", text: link.text }]
      return [{ kind: "link", href, ...(link.title === null || link.title === undefined || link.title === "" ? {} : { title: link.title }), children }]
    }
    case "image": {
      // 不加载任意地址的图片：只给替代文字，地址安全时做成链接。
      const image = token as Tokens.Image
      const alt = decodeEntities(image.text)
      const href = safeHref(image.href)
      if (href === undefined) return alt === "" ? [] : [{ kind: "text", text: alt }]
      return [{ kind: "link", href, image: true, children: [{ kind: "text", text: alt === "" ? href : alt }] }]
    }
    case "checkbox": return []
    default:
      // 认不出的行内词元（扩展才会有）只留原文。
      return token.raw === "" ? [] : [{ kind: "text", text: token.raw }]
  }
}

function blocksOf(tokens: readonly Token[], options: MdOptions, tight: boolean): MdBlock[] {
  const out: MdBlock[] = []
  for (const token of tokens) {
    const block = blockToken(token, options, tight)
    if (block !== undefined) out.push(block)
  }
  return out
}

function headingLevel(depth: number): 1 | 2 | 3 | 4 | 5 | 6 {
  return depth <= 1 ? 1 : depth >= 6 ? 6 : depth as 2 | 3 | 4 | 5
}

function blockToken(token: Token, options: MdOptions, tight: boolean): MdBlock | undefined {
  switch (token.type) {
    case "space":
    case "def":
      return undefined
    case "paragraph": return { kind: "paragraph", children: inlineOf((token as Tokens.Paragraph).tokens, options) }
    case "text": {
      // 紧凑列表项里的文字是 `text` 块，不包段落。
      const text = token as Tokens.Text
      const children = text.tokens === undefined ? textWithCitations(decodeEntities(text.text), options) : inlineOf(text.tokens, options)
      return { kind: tight ? "plain" : "paragraph", children }
    }
    case "heading": {
      const heading = token as Tokens.Heading
      return { kind: "heading", level: headingLevel(heading.depth), children: inlineOf(heading.tokens, options) }
    }
    case "code": {
      const code = token as Tokens.Code
      return { kind: "code", lang: (code.lang ?? "").split(/\s/u)[0] ?? "", text: code.text }
    }
    case "blockquote": return { kind: "quote", children: blocksOf((token as Tokens.Blockquote).tokens, options, false) }
    case "list": {
      const list = token as Tokens.List
      const start = typeof list.start === "number" && Number.isFinite(list.start) ? list.start : 1
      return {
        kind: "list", ordered: list.ordered, start,
        items: list.items.map((item) => ({
          ...(item.task ? { checked: item.checked === true } : {}),
          children: blocksOf(item.tokens, options, !list.loose && !item.loose),
        })),
      }
    }
    case "table": {
      const table = token as Tokens.Table
      return {
        kind: "table",
        align: table.align.map((align) => align ?? null),
        header: table.header.map((cell) => inlineOf(cell.tokens, options)),
        rows: table.rows.map((row) => row.map((cell) => inlineOf(cell.tokens, options))),
      }
    }
    case "hr": return { kind: "hr" }
    // A task item's marker: the item's `checked` already says it, so its `[x]` is not text.
    case "checkbox": return undefined
    // 块级 HTML 照原样当一段文字。
    case "html": return { kind: "paragraph", children: [{ kind: "text", text: withoutTrailingNewlines(token.raw) }] }
    default:
      return token.raw.trim() === "" ? undefined : { kind: "paragraph", children: [{ kind: "text", text: token.raw }] }
  }
}

/**
 * 源文变成节点。GFM（表格、删除线、任务列表、裸网址）打开；单个换行就是换行（`breaks`）：
 * 文档原文和中文回答里的换行都是有意的，原来的界面也是按换行显示。
 */
export function parseMarkdown(source: string, options: MdOptions = {}): readonly MdBlock[] {
  const tokens = new Lexer({ gfm: true, breaks: true }).lex(source)
  return blocksOf(tokens, options, false)
}

/** 末尾的换行去掉（原来是 `/\n+$/u`：一长串不在末尾的换行会让它逐位回溯，平方级）。 */
function withoutTrailingNewlines(text: string): string {
  let end = text.length
  while (end > 0 && text.charCodeAt(end - 1) === 10) end -= 1
  return text.slice(0, end)
}

const DELIMITER_CELL = /^:?-+:?$/u

/**
 * 表格的分隔行（`|---|:--:|`）：两头的 `|` 可有可无，每一格是 `:?-+:?`，格子两边可以有空白。与原来那条正则
 * （`/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/u`）认的是同一批行，但不嵌套量词，不会回溯成平方级。
 */
function isTableDelimiter(line: string): boolean {
  let body = line.trim()
  if (body.startsWith("|")) body = body.slice(1)
  if (body.endsWith("|")) body = body.slice(0, -1)
  return body.split("|").every((cell) => DELIMITER_CELL.test(cell.trim()))
}

/**
 * 流式回答还在路上时，把末尾那一截“再来几个字意思就会变”的内容先扣住，等它完整了再画，免得画面来回跳：
 * - 没写完的最后一行如果是表格行或代码围栏（以 `|`、`` ` ``、`~` 开头）；
 * - 末尾几行都是 `|` 开头、还没等到分隔行（`|---|`）的表头；
 * - 没写完的引用号（`[c`、`[c1`）和链接（`[文字`、`[文字](https://exa`）；
 * - 最后一行里落单的 `**` 或反引号（加粗、行内代码只来了开头）。
 * 只看末尾，已经稳定的部分一个字都不动；回答结束后用完整原文渲染。
 */
export function stableStreamingText(text: string): string {
  let body = text
  const lastBreak = body.lastIndexOf("\n")
  const tail = body.slice(lastBreak + 1)
  if (/^ {0,3}[|`~]/u.test(tail)) body = body.slice(0, lastBreak + 1)
  // 表头等分隔行：末尾连续的表格行里没有分隔行时整段扣住。
  const lines = body.split("\n")
  let end = lines.length
  if (lines[end - 1] === "") end -= 1
  let first = end
  while (first > 0 && /^ {0,3}\|/u.test(lines[first - 1]!)) first -= 1
  if (first < end && !lines.slice(first, end).some(isTableDelimiter)) {
    // 在围栏代码里的 `|` 行不是表格：数一数前面的围栏是不是成对。
    const fences = lines.slice(0, first).filter((line) => /^ {0,3}(```|~~~)/u.test(line)).length
    if (fences % 2 === 0) body = lines.slice(0, first).join("\n") + (first > 0 ? "\n" : "")
  }
  // 行内：只看最后一行。
  const cut = body.lastIndexOf("\n") + 1
  let line = body.slice(cut)
  const insideFence = body.slice(0, cut).split("\n").filter((row) => /^ {0,3}(```|~~~)/u.test(row)).length % 2 === 1
  if (!insideFence) {
    // 末尾没收尾的 `[…`、`[…]`、`[…](…`：可能是引用号，也可能是链接，等它写完。写完的引用号不扣。
    const open = /!?\[[^[\]\n]*(\](\([^()\n]*)?)?$/u.exec(line)
    if (open !== null && !/^\[c[1-9]\d*\]$/u.test(open[0])) line = line.slice(0, open.index)
    if ((line.match(/`/gu)?.length ?? 0) % 2 === 1) line = line.slice(0, line.lastIndexOf("`"))
    if ((line.match(/\*\*/gu)?.length ?? 0) % 2 === 1) line = line.slice(0, line.lastIndexOf("**"))
  }
  return body.slice(0, cut) + line
}
