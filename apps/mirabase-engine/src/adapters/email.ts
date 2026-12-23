import PostalMime from "postal-mime"
import type { Address, Attachment, Email } from "postal-mime"

import { extractArticle } from "./extract-article.js"
import { htmlToPlainText } from "./parsers.js"
import { decodeTextBytes, PermanentProcessingError } from "@mirabase/document-parsing"
import type { FilePayload, ParsedDocument } from "@mirabase/document-parsing"

// rfc822 (.eml / `message/rfc822`) parsing.
//
// A whole message must not fall through to the plain-text path: MIME headers, multipart boundaries and base64
// attachment blocks would be chunked and embedded as text. They are pure ASCII without NUL, so the binary check does
// not stop them.
//
// Transfer encodings (base64, quoted-printable), charsets and RFC 2047 encoded words are handled by postal-mime.
//
// Attachments are recorded as metadata only (name, type, size); their bytes never enter the text.

const MAX_EMAIL_BYTES = 32 * 1024 * 1024

// Mail has no base URL to resolve relative links against. The reserved `.invalid` TLD makes a resolved link an obvious
// placeholder.
const EMAIL_BASE_URL = "https://mail.invalid/"

/** A folded header field keeps its line break as a TAB or several spaces; a title or a name is one line. */
function oneLine(text: string): string {
  return text.replace(/\s+/gu, " ").trim()
}

function formatMailbox(mailbox: { readonly name: string; readonly address?: string | undefined }): string {
  const name = oneLine(mailbox.name)
  const address = mailbox.address?.trim() ?? ""
  if (name === "") return address
  if (address === "") return name
  return `${name} <${address}>`
}

function formatAddress(address: Address): string {
  return address.group === undefined ? formatMailbox(address) : address.group.map(formatMailbox).join(", ")
}

function attachmentBytes(content: Attachment["content"]): number {
  return typeof content === "string" ? content.length : content.byteLength
}

/**
 * Fallback for the body: `extractArticle` has a 200-character quality threshold that short mails fail, but short mails
 * must still be retrievable. Uses the same tag-stripping function as HTML files, which breaks lines between block
 * elements so adjacent blocks do not run together.
 */
function strippedHtml(html: string): string {
  try {
    return htmlToPlainText(html)
  } catch {
    return ""
  }
}

const REPLACEMENT_CHARACTER = "\uFFFD"
const BYTE_ORDER_MARK = "\u00EF\u00BB\u00BF"
// What postal-mime accepts in a header block: a fold, the `From ` line of a mailbox file, a field.
const HEADER_LINE = /^(?:[ \t]|From |[!-9;-~]*[ \t]*:)/u
// Fields that show that the header block goes on. A body line such as "Note: ..." has the form of a field, too.
const MAIL_FIELD =
  /^(?:from|to|cc|bcc|reply-to|subject|date|message-id|in-reply-to|references|received|mime-version|content-[a-z-]+)[ \t]*:/iu
const FIELD_NAME = /^[!-9;-~]+(?=:)/u
const SPACED_FIELD_NAME = /^([!-9;-~]+)[ \t]+(?=:)/u
// `name="a: b"` has the form of a field, too; below a line that ends in `;` it is a parameter.
const PARAMETER = /^[a-z][\w*-]*=/iu
// Below such a field a line of text is not the start of the body: that is a delimiter, base64 or another header block.
const STRUCTURED_BODY = /^content-(?:transfer-encoding[ \t]*:[ \t]*base64|type[ \t]*:[ \t]*(?:multipart|message)\/)/iu
const BASE64_FIELD = /^content-transfer-encoding[ \t]*:[ \t]*base64/iu
const QUOTED_PRINTABLE_FIELD = /^content-transfer-encoding[ \t]*:[ \t]*quoted-printable/iu
// A line of base64. One word of a wrapped subject is none: it is short and has no digit and no capital inside.
const BASE64_LINE = /^(?=.{8})(?=.*(?:[a-z][A-Z]|[0-9+/=])|.{40})(?:[A-Za-z0-9+/]{4})+(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?\s*$/u
// The fields whose value is complete unless it ends in `;` or inside quotes.
const PARAMETER_FIELD = /^content-(?:type|disposition|transfer-encoding)[ \t]*:/iu
const BOUNDARY = /;\s*boundary\s*=\s*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|([^\s;]+))/iu
// `boundary*=us-ascii''abc` and `boundary*0=ab; boundary*1=c` (RFC 2231).
const BOUNDARY_SECTION = /;\s*boundary\*(\d*)\*?\s*=\s*(?:"([^"]*)"|([^\s;]+))/giu
// A forwarded message with one of these is an attachment, which is not read.
const ENCODED_OR_ATTACHED = /^content-(?:transfer-encoding:[ \t]*(?:base64|quoted-printable)|disposition:[ \t]*attachment)/iu
// postal-mime decodes a text in one of these charsets, English words included, to a single U+FFFD.
const UNREADABLE_CHARSET = "(?:(?:cs)?iso-?2022-?kr|iso-2022-cn(?:-ext)?|hz-gb-2312)(?![\\w-])"
const UNREADABLE_CHARSET_IN_WORD = new RegExp(`(=\\?)${UNREADABLE_CHARSET}`, "giu")
// `charset=" iso-2022-kr "` and `charset*=us-ascii'en'iso-2022-kr` (RFC 2231) name it, too.
const UNREADABLE_CHARSET_IN_TYPE =
  new RegExp(`(\\bcharset\\s*(?:\\*0?\\*?\\s*)?=[\\s"']*(?:[^\\s"';=]{0,64}'[^\\s"';=]{0,64}')?)${UNREADABLE_CHARSET}`, "giu")
// `filename*=iso-2022-kr''report.pdf` (RFC 2231).
const UNREADABLE_CHARSET_OF_PARAMETER = new RegExp(`(\\*\\s*=\\s*"?)${UNREADABLE_CHARSET}(?=')`, "giu")
// Names of UTF-16 that postal-mime 4 does not know. It reads the text as single bytes with a NUL between the letters.
const UTF16_NAME = "((?:cs)?unicode|unicodefeff|unicodefffe|iso-10646-ucs-2|ucs-2)"
const UTF16_IN_TYPE = new RegExp(`(\\bcharset\\s*=[\\s"']*)${UTF16_NAME}(?![\\w-])`, "giu")
const UTF16_IN_WORD = new RegExp(`(=\\?)${UTF16_NAME}(\\?[bq]\\?)([^?\\s]*)`, "giu")
const CONTENT_TYPE_FIELD = /^content-type:[^\n]*(?:\n[ \t][^\n]*)*/gimu
const PARAMETERS_FIELD = /^content-(?:type|disposition):[^\n]*(?:\n[ \t][^\n]*)*/gimu
const CHARSET_PARAMETER = /charset\s*(?:\*\d*\*?\s*)?=/iu
const UNREADABLE_CHARSET_IN_META = new RegExp(`<meta\\b[^<>]*\\bcharset\\s*=["'\\s]*${UNREADABLE_CHARSET}`, "iu")
// postal-mime refuses a message with more header bytes, of which every line counts for 64, more parts or more addresses
// in forwarded messages. Its own limits (2 MiB, 10,000 and 10,000) are for the whole message, which a list digest of a
// few hundred kilobytes exceeds; the time and the memory of a parse are bounded by the extraction pool.
const LIMITS = { maxHeadersSize: MAX_EMAIL_BYTES, maxPartCount: 100_000, maxForwardedAddresses: 500_000 }

/**
 * Reads a message with LIMITS. A forward inside more than 10 others is an attachment to postal-mime, which is not read,
 * because each level keeps a copy of what is below it. A small message may nest deeper for the same amount of memory.
 */
function parseMessage(bytes: Uint8Array): Promise<Email> {
  const depth = Math.floor(10 * MAX_EMAIL_BYTES / Math.max(bytes.byteLength, 1))
  return PostalMime.parse(bytes, { ...LIMITS, maxRfc822NestingDepth: Math.min(100, Math.max(10, depth)) })
}

/**
 * A file saved as UTF-16 is converted to UTF-8, because postal-mime reads single bytes. Without a byte order mark, the
 * NUL bytes of the first two characters show it: a message starts with ASCII.
 */
function withoutUtf16(bytes: Uint8Array): Uint8Array {
  const zeros = [...bytes.subarray(0, 4)].map((byte) => byte === 0 ? "0" : "x").join("")
  const littleEndian = (bytes[0] === 0xff && bytes[1] === 0xfe) || zeros === "x0x0"
  if (!littleEndian && !(bytes[0] === 0xfe && bytes[1] === 0xff) && zeros !== "0x0x") return bytes
  return new TextEncoder().encode(new TextDecoder(littleEndian ? "utf-16le" : "utf-16be").decode(bytes))
}

/** A header line in UTF-8 keeps its text around a damaged byte; postal-mime would read the whole line as windows-1252. */
function withIntactUtf8(line: string): string {
  if (!/[\u0080-\u00FF]/u.test(line)) return line
  const text = Buffer.from(line, "latin1").toString("utf8")
  const damaged = text.split(REPLACEMENT_CHARACTER).length - 1
  const intact = text.replace(/[\0-\u007F\uFFFD]/gu, "").length
  return damaged > 0 && intact > damaged ? Buffer.from(text, "utf8").toString("latin1") : line
}

/** The boundary that a multipart type names, or undefined. */
function namedBoundary(type: string): string | undefined {
  const named = BOUNDARY.exec(type)
  if (named !== null) return (named[1]?.replace(/\\(.)/gu, "$1") ?? named[2]?.replace(/^"/u, ""))?.trimEnd()
  const sections = [...type.slice(0, 4096).matchAll(BOUNDARY_SECTION)].sort((a, b) => Number(a[1]) - Number(b[1]))
  if (sections.length === 0) return undefined
  return sections.map((section) => section[2] ?? section[3] ?? "").join("").replace(/^[\w-]*'[\w-]*'/u, "")
    .replace(/%([\dA-F]{2})/giu, (_encoded, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))).trimEnd()
}

/** Whether an HTML text names a charset in a <meta> tag that is not UTF-8 or UTF-16; postal-mime reads its first 1,024 bytes. */
function namesCharsetInMeta(body: string): boolean {
  return /<meta\b[^<>]*\bcharset\s*=(?!["'\s]*utf-?(?:8|16))/iu.test(body)
}

/** The first 1,024 bytes of a part's text, without its transfer encoding. `source` starts at the empty line. */
function startOfText(headers: string, source: string): string {
  const body = source.replace(/^\r*\n/u, "")
  const has = (field: RegExp): boolean => headers.split("\n").some((line) => field.test(line))
  const encoding = has(BASE64_FIELD) ? "b" : has(QUOTED_PRINTABLE_FIELD) ? "q" : ""
  return decodedBytes(encoding, body).slice(0, 1024)
}

/** `text` without its base64 ("b") or quoted-printable ("q") encoding, one character for each byte. */
function decodedBytes(encoding: string, text: string): string {
  if (encoding === "b") return Buffer.from(text, "base64").toString("latin1")
  if (encoding !== "q") return text
  return text.replace(/=[ \t]*\r*\n/gu, "")
    .replace(/=([\dA-F]{2})/giu, (_encoded, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
}

/** The name by which postal-mime knows an encoding of UTF16_NAME. A byte order mark decides the order in `utf-16`. */
function knownUtf16(name: string): string {
  return name.toLowerCase() === "unicodefffe" ? "utf-16be" : "utf-16"
}

/** The block with names of UTF-16 that postal-mime knows, where the text really is UTF-16. */
function withKnownUtf16(headers: string, body: string): string {
  const known = headers.replace(UTF16_IN_WORD, (word, start: string, name: string, encoding: string, text: string) =>
    decodedBytes(encoding[1]?.toLowerCase() ?? "", text).includes("\0") ? `${start}${knownUtf16(name)}${encoding}${text}` : word)
  const named = known.replace(CONTENT_TYPE_FIELD, (field) =>
    field.replace(UTF16_IN_TYPE, (_parameter, start: string, name: string) => `${start}${knownUtf16(name)}`))
  return named !== known && startOfText(headers, body).includes("\0") ? named : known
}

type HeaderBlock = {
  readonly headers: string
  readonly rest: string
  readonly type: string
  readonly boundary: string | undefined
  readonly isMessage: boolean
}

/**
 * One header block as postal-mime 4 needs it: `lines` up to the empty line, `defaultType` for a part that names no
 * content type (empty for a message), and the start of the `body` below.
 *
 * Since 4.1.4 postal-mime ends the block at the first line that is neither a field nor a fold. When headers follow, such
 * a line becomes a fold of the field above or, with a colon in it (`X-Scan Result: clean`) or below a complete
 * Content-Type, a field without a name; no line is removed. Headers follow
 * - below a line that ends in `;` or `,`,
 * - above a known mail field, when the block ends like a header, when the text is quoted-printable, or when two fields
 *   follow that the message does not have above the line,
 * - always when the body is base64 or has parts and an empty line follows.
 * Otherwise the body starts there without an empty line, as it does at the first delimiter of the block's own multipart
 * and at the first line of base64.
 *
 * `Subject :`, which postal-mime takes for another field than `Subject:`, loses the space unless the block has both. A
 * multipart that names no boundary gets that of its first part.
 */
function readableHeaders(lines: string[], defaultType: string, body: string): HeaderBlock {
  // The separator line of a mailbox file, quoted by an export, or a byte order mark.
  const first = (lines[0] ?? "").replace(BYTE_ORDER_MARK, "")
  if (lines.length > 0) lines[0] = first.startsWith(">From ") ? first.slice(1) : first
  const typeAt = lines.findIndex((line) => /^content-type[ \t]*:/iu.test(line))
  const declared = typeAt === -1 ? "" : lines.slice(typeAt).join("")
  const own = /^[^:]*:\s*multipart\//iu.test(declared) ? namedBoundary(declared) : undefined
  const cut = own === undefined ? -1 : lines.findIndex((line) => line.trimEnd() === `--${own}`)
  const below = cut === -1 ? [] : lines.splice(cut)
  const isField = (at: number): boolean => HEADER_LINE.test(lines[at] ?? "")
  const isBlank = (at: number): boolean => lines[at]?.trim() === ""
  const isWrapped = (at: number): boolean => /[;,]\s*$/u.test(lines[at - 1] ?? "")
  const last = lines.length - 1
  const mailFields = lines.flatMap((line, at) => MAIL_FIELD.test(line) ? [at] : [])
  const broken = lines.findIndex((_line, at) => !isField(at) && !isBlank(at) && !isWrapped(at))
  const nameAt = (at: number): string => (lines[at] ?? "").replace(/[ \t]*:[^]*$/u, "").toLowerCase()
  const above = new Set(mailFields.filter((at) => at < broken).map(nameAt))
  const newBelow = new Set(mailFields.filter((at) => at > broken).map(nameAt).filter((name) => !above.has(name)))
  const isBase64 = lines.some((line) => BASE64_FIELD.test(line))
  const isStructured = lines.some((line) => STRUCTURED_BODY.test(line))
  const isQuotedPrintable = lines.some((line) => QUOTED_PRINTABLE_FIELD.test(line))
  // A part has no sender or subject of its own, so below its fields such lines are quoted text.
  const isMessageBlock = defaultType === ""
  const endsInHeader = isField(last) || isWrapped(last) || (isMessageBlock && (isQuotedPrintable || newBelow.size > 1))
  const lastMailField = mailFields.at(-1) ?? -1
  const lastContentField = isQuotedPrintable ? lines.findLastIndex((line) => /^content-/iu.test(line)) : -1
  // Above the block's own delimiter stands the text for old mail programs, which is no header.
  const lastHeader = isStructured && cut === -1 ? last : isStructured || endsInHeader ? lastMailField : lastContentField
  const lastField = lines.findLastIndex((_line, at) => isField(at))
  const names = new Set(lines.map((line) => FIELD_NAME.exec(line)?.[0].toLowerCase()))
  // Below a first line that is no field, one mail field shows a header block in a part, but not in a message: that may
  // be a text without headers which quotes one.
  const isBlock = lastHeader > 0 && (mailFields.length > 1 || !isMessageBlock)
  const limit = isField(0) || isStructured || isBlock ? lines.length : 0
  let end = 0
  // Whether the line above belongs to a field with parameters, and inside quotes.
  let hasParameters = false
  let isQuoted = false
  for (; end < limit; end += 1) {
    const line = withIntactUtf8(lines[end] ?? "")
    const goesOn = isWrapped(end)
    if ((isField(end) && !(goesOn && PARAMETER.test(line))) || isBlank(end)) {
      if (!/^[ \t]/u.test(line)) {
        hasParameters = PARAMETER_FIELD.test(line)
        isQuoted = false
      }
      lines[end] = line.replace(SPACED_FIELD_NAME, (spaced, name: string) => names.has(name.toLowerCase()) ? spaced : name)
    } else {
      // A line of nothing but whitespace also separates the headers from the body.
      if (isBlank(end - 1) || (end > lastHeader && !goesOn)) break
      if (isBase64 && end > lastField && !goesOn && BASE64_LINE.test(line)) break
      const isFold = goesOn || (!line.includes(":") && !(hasParameters && !isQuoted))
      lines[end] = `${isFold ? " " : ":"}${line}`
    }
    if (line.split('"').length % 2 === 0) isQuoted = !isQuoted
  }
  const headers = lines.slice(0, end)
  const from = headers.findIndex((line) => /^content-type:/iu.test(line))
  let to = from + 1
  while (/^[ \t]/u.test(headers[to] ?? "")) to += 1
  const type = from === -1 ? defaultType : headers.slice(from, to).join("").slice("content-type:".length).trim()
  let boundary: string | undefined
  if (/^multipart\//iu.test(type)) {
    boundary = namedBoundary(type)
    if (boundary === undefined) {
      boundary = /(?:^|\n)--([^"\r\n]+)\r*\n(?=content-)/iu.exec(body.slice(0, 1024))?.[1]?.trimEnd()
      if (boundary !== undefined) headers.splice(from, to - from, `Content-Type: ${type}; boundary="${boundary}"\n`)
    }
  }
  // A delimiter with a colon in it (`--Multipart_10:20:30`) has the form of a field; only an empty line ends the headers.
  if (end > 0 && below.length > 0 && end === lines.length && HEADER_LINE.test(below[0] ?? "")) headers.push("\n")
  return {
    headers: headers.join(""),
    rest: [...lines.slice(end), ...below].join(""),
    type,
    boundary,
    isMessage: /^message\/rfc822/iu.test(type) && !headers.some((line) => ENCODED_OR_ATTACHED.test(line)),
  }
}

/** The block with `parameter` added to its Content-Type, before the others: postal-mime reads the first of two equal ones. */
function withParameter(headers: string, parameter: string): string {
  return headers.replace(/^(content-type:\s*[^;\s]+)/imu, (value) => `${value}; ${parameter}`)
}

/**
 * Walks over the header blocks of a message: its own, those of its parts and those of the messages forwarded in it.
 * `change` returns the block to write. Everything between the blocks stays as it is, except for the delimiters of a
 * nested multipart that has the boundary of an open one. postal-mime would close the outer one with them and drop what
 * follows, so the nested multipart gets a boundary of its own. So does a multipart whose boundary is not ASCII, which
 * postal-mime would show as text. Undefined when the message has more headers than postal-mime reads.
 */
function rewriteHeaders(
  source: string, change: (block: HeaderBlock, body: string, isFirst: boolean) => string,
): string | undefined {
  const lineAt = (from: number): string => {
    const end = source.indexOf("\n", from)
    return source.slice(from, end === -1 ? source.length : end + 1)
  }
  // The open multiparts by delimiter: how the delimiter is written, and what a part is that names no content type.
  const open = new Map<string, { readonly delimiter: string; readonly partType: string }[]>()
  const delimiterOf = (line: string): string | undefined => {
    if (!line.startsWith("--")) return undefined
    const value = line.trimEnd()
    if (open.has(value)) return value
    return value.endsWith("--") && open.has(value.slice(0, -2)) ? value.slice(0, -2) : undefined
  }
  const nextDashes = (from: number): number => {
    if (source.startsWith("--", from)) return from
    const at = source.indexOf("\n--", from)
    return at === -1 ? source.length : at + 1
  }
  const pieces: string[] = []
  let headerBytes = 0
  let blocks = 0
  let at = 0
  let type: string | undefined = ""
  while (type !== undefined) {
    const lines: string[] = []
    let line = lineAt(at)
    for (; !/^\r*\n?$/u.test(line) && delimiterOf(line) === undefined; line = lineAt(at)) {
      lines.push(line)
      at += line.length
      headerBytes += Math.max(line.length, 64)
      if (headerBytes > LIMITS.maxHeadersSize) return undefined
    }
    const body = source.slice(at, at + 4096)
    const block = readableHeaders(lines, type, body)
    blocks += 1
    if (blocks > LIMITS.maxPartCount) return undefined
    // The next part is not the text of this one: a <meta> tag there says nothing about the charset here.
    const bodyLines = body.split("\n")
    const next = bodyLines.findIndex((bodyLine) => delimiterOf(bodyLine) !== undefined)
    let headers = change(block, next === -1 ? body : bodyLines.slice(0, next).join("\n"), blocks === 1)
    if (block.boundary !== undefined) {
      const value = `--${block.boundary}`
      const same = open.get(value) ?? []
      const isKept = same.length === 0 && /^[\0-\u007F]*$/u.test(value)
      const delimiter = isKept ? value : `${value.replace(/[^\0-\u007F]/gu, "_")}=${String(blocks)}`
      if (delimiter !== value) headers = withParameter(headers, `boundary="${delimiter.slice(2).replace(/["\\]/gu, "\\$&")}"`)
      same.push({ delimiter, partType: /^multipart\/digest/iu.test(block.type) ? "message/rfc822" : "text/plain" })
      open.set(value, same)
    }
    pieces.push(headers)
    at -= block.rest.length
    let from = at
    if (block.isMessage && block.rest === "" && line !== "" && delimiterOf(line) === undefined) {
      // The forwarded message starts below the empty line.
      at += line.length
      type = ""
    } else {
      type = undefined
      while (type === undefined && at < source.length) {
        at = open.size === 0 ? source.length : nextDashes(at)
        const found = lineAt(at)
        const value = delimiterOf(found)
        const multiparts = value === undefined ? undefined : open.get(value)
        const multipart = multiparts?.at(-1)
        if (value !== undefined && multiparts !== undefined && multipart !== undefined) {
          if (multipart.delimiter !== value) {
            pieces.push(source.slice(from, at), multipart.delimiter)
            from = at + value.length
          }
          if (found.trimEnd() === value) type = multipart.partType
          else if (multiparts.length > 1) multiparts.pop()
          else open.delete(value)
        }
        at += found.length
      }
    }
    pieces.push(source.slice(from, at))
  }
  return pieces.join("")
}

/**
 * Repairs the header blocks of a message. Without that, a byte order mark, the `>From ` line of a mailbox export or a line
 * wrapped without indentation would turn the MIME source below it, base64 attachments included, into the text.
 *
 * `unreadableCharset`: a text names a charset that postal-mime does not decode. It is read as ASCII, which keeps
 * the English words, numbers and addresses in it.
 */
function withReadableHeaders(bytes: Uint8Array): { readonly bytes: Uint8Array; readonly unreadableCharset: boolean } {
  const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1")
  let unreadableCharset = false
  const repaired = rewriteHeaders(source, (block, body) => {
    let headers = block.headers.replace(UNREADABLE_CHARSET_IN_WORD, "$1us-ascii")
      .replace(CONTENT_TYPE_FIELD, (field) => field.replace(UNREADABLE_CHARSET_IN_TYPE, "$1us-ascii"))
      .replace(PARAMETERS_FIELD, (field) => field.replace(UNREADABLE_CHARSET_OF_PARAMETER, "$1us-ascii"))
    if (/^text\/html/iu.test(block.type) && !CHARSET_PARAMETER.test(block.type) && UNREADABLE_CHARSET_IN_META.test(startOfText(block.headers, body))) {
      headers = withParameter(headers, "charset=us-ascii")
    }
    if (headers !== block.headers) unreadableCharset = true
    return withKnownUtf16(headers, body)
  })
  if (repaired === undefined || repaired === source) return { bytes, unreadableCharset: false }
  return { bytes: Uint8Array.from(Buffer.from(repaired, "latin1")), unreadableCharset }
}

/** The message with `charset` declared on every text part that names none, or undefined when every part names one. */
function withDeclaredCharset(bytes: Uint8Array, charset: string): Uint8Array | undefined {
  const source = Buffer.from(bytes).toString("latin1")
  const patched = rewriteHeaders(source, ({ headers, type }, body, isFirst) => {
    // The message has no Content-Type at all (RFC default text/plain): add one at the top.
    if (isFirst && !/^content-type:/imu.test(headers)) return `Content-Type: text/plain; charset=${charset}\r\n${headers}`
    const isNamed = CHARSET_PARAMETER.test(type) || (/^text\/html/iu.test(type) && namesCharsetInMeta(startOfText(headers, body)))
    return /^text\//iu.test(type) && !isNamed ? withParameter(headers, `charset=${charset}`) : headers
  })
  return patched === undefined || patched === source ? undefined : Uint8Array.from(Buffer.from(patched, "latin1"))
}

function replacementCharacters(email: Email): number {
  return `${email.text ?? ""}${email.html ?? ""}`.split(REPLACEMENT_CHARACTER).length - 1
}

/**
 * Handles 8-bit bodies without a declared charset. postal-mime reads them as UTF-8, or as windows-1252 when they are
 * not UTF-8, and does not say which, so GBK text would be stored as Latin letters. When the message bytes are not valid
 * UTF-8, the encoding is guessed and declared on the parts without a charset, and the result counts when it has fewer
 * U+FFFD than the same parts read as UTF-8. When no single encoding fits the message, those parts are read as UTF-8: one
 * damaged byte then costs one character and not the whole text. The note goes into the downgrade list.
 *
 * Parts that name a charset, in the header or in an HTML <meta> tag, are untouched. Base64 and quoted-printable parts,
 * parts without a Content-Type and raw 8-bit header fields are not covered: postal-mime reads them as windows-1252.
 */
async function withGuessedBodyCharset(
  email: Email, bytes: Uint8Array, filename: string,
): Promise<{ readonly email: Email; readonly note: string } | undefined> {
  let charset: string | undefined
  try {
    const decoded = decodeTextBytes({ bytes, filename, mime: "message/rfc822" })
    if (decoded.source !== "sniffed") return undefined
    charset = decoded.encoding
  } catch {
    // No single encoding fits the message.
  }
  const asUtf8 = withDeclaredCharset(bytes, "utf-8")
  if (asUtf8 === undefined) return undefined
  const utf8 = await parseMessage(asUtf8)
  if (charset === undefined) {
    if (replacementCharacters(utf8) <= replacementCharacters(email)) return undefined
    return { email: utf8, note: "body declares no charset and no known encoding fits; decoded as utf-8, invalid bytes replaced" }
  }
  const guessed = await parseMessage(withDeclaredCharset(bytes, charset) ?? bytes)
  if (replacementCharacters(guessed) >= replacementCharacters(utf8)) return undefined
  return { email: guessed, note: `body declares no charset; decoded as ${charset} (sniffed, not declared)` }
}

type EmailBody = {
  readonly content: string
  readonly format: "text" | "markdown"
  readonly extractor: string
}

/**
 * Prefers text/plain; an HTML-only mail goes through the local article extraction, then falls back to tag stripping.
 */
function selectBody(email: Email, downgrades: string[]): EmailBody | undefined {
  const plain = email.text?.trim() ?? ""
  if (plain !== "") return { content: plain, format: "text", extractor: "mime-text-plain" }
  const html = email.html?.trim() ?? ""
  if (html === "") return undefined
  downgrades.push("email has no text/plain part; body taken from text/html")
  const article = extractArticle(html, EMAIL_BASE_URL)
  if (article !== undefined) return { content: article.markdown, format: "markdown", extractor: "mime-text-html" }
  downgrades.push("text/html did not pass the article-extraction quality gate (usually a short email); fell back to tag-stripped plain text")
  const stripped = strippedHtml(html)
  if (stripped === "") return undefined
  return { content: stripped, format: "text", extractor: "mime-html-stripped" }
}

function headerPreamble(email: Email, attachments: readonly string[]): string {
  const lines: string[] = []
  if (email.from !== undefined) lines.push(`发件人: ${formatAddress(email.from)}`)
  const to = (email.to ?? []).map(formatAddress).filter((value) => value !== "")
  if (to.length > 0) lines.push(`收件人: ${to.join(", ")}`)
  const cc = (email.cc ?? []).map(formatAddress).filter((value) => value !== "")
  if (cc.length > 0) lines.push(`抄送: ${cc.join(", ")}`)
  if (email.date !== undefined) lines.push(`时间: ${email.date}`)
  if (attachments.length > 0) lines.push(`附件: ${attachments.join("、")}`)
  return lines.join("\n")
}

function attachmentMeta(attachment: Attachment): Record<string, unknown> {
  return {
    filename: attachment.filename === null ? "(未命名)" : oneLine(attachment.filename),
    mime: attachment.mimeType,
    bytes: attachmentBytes(attachment.content),
    ...(attachment.disposition === null ? {} : { disposition: attachment.disposition }),
  }
}

function noRecallable(file: FilePayload, downgrades: readonly string[]): ParsedDocument {
  return {
    content: "",
    format: "text",
    meta: {
      filename: file.filename,
      modality: "email",
      outcome: "no_recallable_content",
      downgrades,
    },
    noRecallableContent: downgrades.join("; "),
  }
}

/**
 * Parses one mail into one retrievable document. The title is the Subject; the text starts with a header of sender,
 * recipients, time and attachment names so queries that mention them match.
 *
 * Terminal states:
 * - No text at all (attachments only, or an empty shell) -> `no_recallable_content`. Reprocessing the same mail gives
 *   the same result, so it is not retryable.
 * - postal-mime throws -> not a failure: fall back to plain-text decoding and record the downgrade, so a parser bug
 *   does not fail the whole entry.
 */
export async function parseEmailFile(file: FilePayload): Promise<ParsedDocument> {
  if (file.bytes.byteLength > MAX_EMAIL_BYTES) {
    // The size limit is a property of the input; a retry cannot change it.
    const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)}MB`
    throw new PermanentProcessingError(
      `document_too_large: email ${file.filename} is ${mb(file.bytes.byteLength)}, limit is ${mb(MAX_EMAIL_BYTES)}`,
    )
  }
  const downgrades: string[] = []
  if (file.bytes.byteLength === 0) {
    return noRecallable(file, ["email file is 0 bytes; nothing to parse"])
  }

  let email: Email
  try {
    const { bytes, unreadableCharset } = withReadableHeaders(withoutUtf16(file.bytes))
    if (unreadableCharset) {
      downgrades.push("the email names a charset that cannot be decoded (iso-2022-kr, iso-2022-cn or hz-gb-2312); only its ASCII text is readable")
    }
    email = await parseMessage(bytes)
    const guessed = await withGuessedBodyCharset(email, bytes, file.filename)
    if (guessed !== undefined) {
      email = guessed.email
      downgrades.push(guessed.note)
    }
  } catch (error) {
    // Fall back to plain text rather than failing the entry, and record the downgrade.
    downgrades.push(`rfc822 parsing failed: ${error instanceof Error ? error.message : String(error)}; fell back to plain-text decoding`)
    const decoded = decodeTextBytes(file)
    const content = decoded.text.trim()
    if (content === "") return noRecallable(file, downgrades)
    return {
      content,
      format: "text",
      meta: { filename: file.filename, modality: "email", extractor: "raw-text-fallback", downgrades },
    }
  }

  const attachments = email.attachments.map(attachmentMeta)
  const attachmentLabels = attachments.map((item) => `${String(item["filename"])} (${String(item["mime"])})`)
  const body = selectBody(email, downgrades)
  const subject = oneLine(email.subject ?? "")

  if (body === undefined) {
    downgrades.push(
      attachments.length > 0
        ? `email has attachments but no body; attachment content is not parsed (${attachmentLabels.join(", ")})`
        : "email has neither a text/plain nor a text/html body",
    )
    // The subject is retrievable content: for an attachment-only mail it is often the only way to find it.
    if (subject !== "") {
      const preamble = headerPreamble(email, attachmentLabels)
      return {
        title: subject,
        content: preamble === "" ? subject : `${subject}\n\n${preamble}`,
        format: "text",
        meta: {
          filename: file.filename,
          modality: "email",
          extractor: "mime-headers-only",
          downgrades,
          ...(attachments.length === 0 ? {} : { attachments }),
        },
      }
    }
    return noRecallable(file, downgrades)
  }

  const preamble = headerPreamble(email, attachmentLabels)
  const heading = subject === "" ? "" : `${subject}\n\n`
  const content = `${heading}${preamble === "" ? "" : `${preamble}\n\n`}${body.content}`.trim()
  return {
    ...(subject === "" ? {} : { title: subject }),
    content,
    format: body.format,
    meta: {
      filename: file.filename,
      modality: "email",
      extractor: body.extractor,
      ...(email.from === undefined ? {} : { from: formatAddress(email.from) }),
      ...(email.to === undefined ? {} : { to: email.to.map(formatAddress) }),
      ...(email.date === undefined ? {} : { date: email.date }),
      ...(email.messageId === undefined ? {} : { messageId: email.messageId }),
      ...(attachments.length === 0 ? {} : { attachments }),
      ...(downgrades.length === 0 ? {} : { downgrades }),
    },
  }
}
