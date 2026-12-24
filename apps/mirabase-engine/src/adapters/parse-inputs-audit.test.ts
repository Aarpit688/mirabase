import { execFileSync } from "node:child_process"

import { zipSync } from "fflate"
import { describe, expect, test } from "vitest"

import { CONTENT_MAX_CHARS } from "../contract.js"
import { PermanentProcessingError } from "../processing-contracts/permanent.js"
import { parseEmailFile } from "./email.js"
import { extractArticle, extractPageText } from "./extract-article.js"
import { readArchiveParts } from "./office.js"
import { runWithJobSignal } from "../jobs/job-signal.js"
import {
  classifyFilePayload,
  createParserAdaptersFromEnv,
  createRecognitionLimiter,
  detectVideoContainer,
  parseHtmlFile,
  parseOfficeFile,
  parseTextFile,
} from "./parsers.js"

const encoder = new TextEncoder()

function gbk(text: string): Uint8Array {
  return new Uint8Array(execFileSync("iconv", ["-f", "UTF-8", "-t", "GBK"], { input: text }))
}

describe("HTML files", () => {
  const htmlFile = (html: string) => parseHtmlFile({ bytes: encoder.encode(html), filename: "a.html", mime: "text/html" })
  const htmlMail = async (html: string): Promise<string> => {
    const mail = `From: a@example.com\nSubject: s\nContent-Type: text/html; charset=utf-8\n\n${html}`
    return (await parseEmailFile({ bytes: encoder.encode(mail), filename: "m.eml", mime: "message/rfc822" })).content
  }

  test("the encoding declared by <meta charset> takes precedence over sniffing", () => {
    const html = `<html><head><meta charset="gbk"><title>报销流程</title></head><body><p>报销流程：先填表，再找经理签字。</p></body></html>`
    const parsed = parseHtmlFile({ bytes: gbk(html), filename: "报销.html", mime: "text/html" })
    expect(parsed.content).toContain("报销流程：先填表，再找经理签字。")
    expect(parsed.meta?.["encoding"]).toBe("gbk")
    expect(parsed.meta?.["encoding_source"]).toBe("declared")
  })

  test("a charset in the mime still takes precedence over the page meta", () => {
    const html = `<html><head><meta charset="big5"></head><body><p>会议纪要：明天下午三点开会。</p></body></html>`
    const parsed = parseHtmlFile({ bytes: gbk(html), filename: "a.html", mime: "text/html; charset=gbk" })
    expect(parsed.content).toContain("会议纪要")
  })

  test.each([
    ["no <html> or <body>", "<div>Dear all,</div><p>the report is due on Friday.</p>"],
    ["<html> without <body>", "<html><p>Dear all,</p><p>the report is due on Friday.</p></html>"],
    ["<body> without <html>", "<body><p>Dear all,</p><p>the report is due on Friday.</p></body>"],
    ["text outside every tag", "Dear all,<br>the report is due on Friday."],
    ["no tag at all", "Dear all,\nthe report is due on Friday."],
    ["a comment first", "<!-- a template --><p>Dear all,</p><p>the report is due on Friday.</p>"],
    ["a <title> without <head>", "<!DOCTYPE html><title>Report</title><p>Dear all,</p><p>the report is due on Friday.</p>"],
    ["a <head> that is not closed", "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>Report</title><p>Dear all,</p><p>the report is due on Friday.</p></html>"],
    ["a <body> after an open <head>", "<html><head><title>Report</title><body><p>Dear all,</p><p>the report is due on Friday.</p></body></html>"],
    ["a <title> and a <meta> but no <head>", "<!DOCTYPE html><html lang=\"en\"><meta charset=\"utf-8\"><title>Report</title><body><p>Dear all,</p><p>the report is due on Friday.</p></body></html>"],
    ["a <style> between </head> and <body>", "<!DOCTYPE html><html><head><title>Report</title></head><style>p{margin:0}</style><body><p>Dear all,</p><p>the report is due on Friday.</p></body></html>"],
    ["a <script> before the <head>", "<html><script>var a = 1</script><head><title>Report</title></head><body><p>Dear all,</p><p>the report is due on Friday.</p></body></html>"],
    ["a <title> in the <body>", "<html><head></head><body><title>Report</title><p>Dear all,</p><p>the report is due on Friday.</p></body></html>"],
    ["a <style> before and a picture after the <body>", "<html><style>p{margin:0}</style><body><p>Dear all,</p><p>the report is due on Friday.</p></body><img src=\"a.gif\"></html>"],
    ["text after the <body> of a page without <head>", "<html><meta charset=\"utf-8\"><title>Report</title><body>Dear all,</body><p>the report is due on Friday.</p><div></div></html>"],
    ["a <noframes> note", "<html><body><p>Dear all,</p><p>the report is due on Friday.</p><noframes><p>Your browser has no frames.</p></noframes></body></html>"],
  ])("a short page or HTML mail with %s keeps its text", async (_name, html) => {
    const text = "Dear all,\nthe report is due on Friday."
    expect(htmlFile(html).content).toBe(text)
    expect(await htmlMail(html)).toContain(text)
  })

  test.each([
    ["before the page", "Dear all,<html><head><title>x</title></head><body>the report is due on Friday.</body></html>"],
    ["after the page", "<html><head></head><body>Dear all,</body></html>the report is due on Friday."],
    ["in a second page", "<!DOCTYPE html><html><body>Dear all,</body></html><!DOCTYPE html><html><head><title>x</title></head><body>the report is due on Friday.</body></html>"],
  ])("text %s is a paragraph of its own", async (_name, html) => {
    const text = "Dear all,\n\nthe report is due on Friday."
    expect(htmlFile(html).content).toBe(text)
    expect(await htmlMail(html)).toContain(text)
  })

  // Above about 200 characters a page goes through article extraction, which starts from the <body>.
  const order = `<p>Thank you for your order. We have received the payment and will send the parts to your office this week.</p>
<div>Order number: 7781-A</div>
<table><tr><td>Bearing 6204</td><td>12 pieces</td><td>148.80 EUR</td></tr></table>
<p>The courier calls one hour before the delivery. If nobody is there, the parcel waits three days in the nearest shop.</p>
<ul><li>Delivery: 14 March</li><li>Room 4.12</li></ul>`
  test.each([
    ["no <html> or <body>", order],
    ["<html> without <body>", `<html><head><title>Order</title></head>${order}</html>`],
    ["<body> without <html>", `<body>${order}</body>`],
    ["a <head> that is not closed", `<!DOCTYPE html><html><head><title>Order</title>${order}</html>`],
    ["a <body> after an open <head>", `<html><head><title>Order</title><body>${order}</body></html>`],
    ["a <title> but no <head>", `<html><title>Order</title><body>${order}</body></html>`],
    ["a <style> between </head> and <body>", `<html><head><title>Order</title></head><style>p{margin:0}</style><body>${order}</body></html>`],
    ["a <title> in the <body>", `<html><head></head><body><title>Order</title>${order}</body></html>`],
  ])("a longer page or HTML mail with %s is read like a complete page", async (_name, html) => {
    const complete = `<!DOCTYPE html><html><head><title>Order</title></head><body>${order}</body></html>`
    expect(htmlFile(html).content).toBe(htmlFile(complete).content)
    const mail = await htmlMail(html)
    expect(mail).toBe(await htmlMail(complete))
    for (const detail of ["7781-A", "148.80 EUR", "14 March", "Room 4.12"]) expect(mail).toContain(detail)
  })

  test.each([
    ["<html><title>Status</title><body>"],
    ["<html><head></head><body><title>Status</title>"],
    ["<title>Status</title>"],
  ])("the <title> of a page that starts with %s is its title, not text", (start) => {
    const text = "All systems are running. No incident was reported today."
    expect(htmlFile(`${start}<p>${text}</p>`).content).toBe(text)
    expect(extractPageText(`${start}<p>${text}</p>`, "https://example.com/")).toEqual({ title: "Status", text })
    expect(extractArticle(`${start}${order}`, "https://example.com/")?.title).toBe("Status")
  })

  test("many <title> tags in the <body> do not slow down a page with many tags in the <head>", () => {
    const page = `<html><head>${"<meta>".repeat(30_000)}</head><body>${"<title></title>".repeat(30_000)}<p>Dear all,</p></body></html>`
    expect(htmlFile(page).content).toBe("Dear all,")
  }, 10_000)

  test("the title of an inline SVG stays in the text", () => {
    expect(htmlFile("<p>Dear all,</p><svg><title>Up arrow</title></svg>").content).toBe("Dear all,\nUp arrow")
  })

  test("a longer page without a tag keeps its line breaks", () => {
    const lines = ["Dear all,", ...["The parts arrive on Monday", "The report is due on Friday"].map((line) => `${line}. `.repeat(6).trim())]
    expect(htmlFile(lines.join("\n")).content).toBe(lines.join("\n"))
  })

  test("every HTML part of a mail is read", async () => {
    const part = (html: string) => `--b\nContent-Type: text/html; charset=utf-8\n\n${html}\n`
    const mail = `From: a@example.com\nSubject: s\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=b\n\n${part("<html><body><p>Dear all,</p></body></html>")}${part("<p>the report is due on Friday.</p>")}--b--\n`
    const parsed = await parseEmailFile({ bytes: encoder.encode(mail), filename: "m.eml", mime: "message/rfc822" })
    expect(parsed.content).toMatch(/Dear all,\s+the report is due on Friday\./u)
  })

  test("the rest of a DOCTYPE with an internal DTD subset is not text", () => {
    const html = `<?xml version="1.0"?>
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1 plus MathML 2.0//EN" "http://www.w3.org/Math/DTD/mathml2/xhtml-math11-f.dtd" [
  <!ENTITY mathml "http://www.w3.org/1998/Math/MathML">
  <!ENTITY % MATHML.prefixed "INCLUDE">
]>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Lab notes</title></head><body><h1>Lab notes</h1><p>The sample melts at 41 degrees.</p></body></html>`
    expect(htmlFile(html)).toMatchObject({ title: "Lab notes", content: "Lab notes\nThe sample melts at 41 degrees." })
    expect(htmlFile(`<!-- a [draft]> --><!DOCTYPE html [<!ENTITY a "b">]>Dear all,<br>the report is due on Friday.`).content).toBe("Dear all,\nthe report is due on Friday.")
  })

  test("text that looks like the end of a DTD subset stays", () => {
    expect(htmlFile("<!DOCTYPE html>\nContinue? [y/n]>\n<p>Yes, please.</p>").content).toBe("Continue? [y/n]>\nYes, please.")
    expect(htmlFile("<!DOCTYPE html [ Dear all,<br>the report is due on Friday.").content).toContain("the report is due on Friday.")
    expect(htmlFile("<!DOCTYPE html [<!ENTITY a \"b\">\n<p>Dear all,</p><p>Is a[0]> b?</p>").content).toContain("Dear all,\nIs a[0]> b?")
  })

  test("the note for browsers without frames is not text", () => {
    const note = "<p>This document is designed to be viewed using the frames feature.</p>".repeat(6)
    const html = `<html><head><title>API</title></head><frameset cols="20%,80%"><frame src="a.html"><noframes>${note}</noframes></frameset></html>`
    expect(htmlFile(html).content).toBe("")
    // Nested too deep for a DOM: a linear scan reads the text.
    expect(htmlFile(`${"<div>".repeat(300)}<p>Dear all,</p><noframes>${note}</noframes>`).content).toBe("Dear all,")
  })

  // Extraction of oversized HTML is synchronous and would block the event loop.
  test("HTML over the character limit is rejected permanently before extraction", () => {
    const html = `<html><body><p>${"字".repeat(CONTENT_MAX_CHARS + 1)}</p></body></html>`
    const started = performance.now()
    let error: unknown
    try {
      parseHtmlFile({ bytes: encoder.encode(html), filename: "big.html", mime: "text/html" })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(PermanentProcessingError)
    expect((error as Error).message).toMatch(/^document_too_large: /)
    expect(performance.now() - started).toBeLessThan(5_000)
  })
})

describe("text files", () => {
  test("text over the character limit is rejected permanently before it is stored", () => {
    const bytes = encoder.encode("字".repeat(CONTENT_MAX_CHARS + 1))
    expect(() => parseTextFile({ bytes, filename: "huge.txt", mime: "text/plain" })).toThrow(/^document_too_large: /)
    expect(() => parseTextFile({ bytes, filename: "huge.txt", mime: "text/plain" })).toThrow(PermanentProcessingError)
  })

  test("CR-only line endings: the text is split by line and the title is the first line", () => {
    const parsed = parseTextFile({ bytes: encoder.encode("Shopping list\rmilk\reggs"), filename: "list.txt", mime: "text/plain" })
    expect(parsed.title).toBe("Shopping list")
    expect(parsed.content).toBe("Shopping list\nmilk\neggs")
  })

  test("YAML front matter does not become the title ---", () => {
    const md = "---\ntitle: 读书笔记：系统设计\ntags: [reading]\n---\n\n# 读书笔记：系统设计\n\n第一章讲的是可扩展性。"
    expect(parseTextFile({ bytes: encoder.encode(md), filename: "notes.md", mime: "text/markdown" }).title).toBe("读书笔记：系统设计")
  })

  test(".mhtml: the main page HTML is decoded before the text is extracted", () => {
    const mhtml = [
      "From: <Saved by Blink>",
      "Snapshot-Content-Location: https://example.com/post",
      "Subject: =?utf-8?Q?=E4=BC=9A=E8=AE=AE=E7=BA=AA=E8=A6=81?=",
      "MIME-Version: 1.0",
      'Content-Type: multipart/related; type="text/html"; boundary="----MultipartBoundary--abc"',
      "",
      "------MultipartBoundary--abc",
      "Content-Type: text/html",
      "Content-Transfer-Encoding: quoted-printable",
      "Content-Location: https://example.com/post",
      "",
      '<!DOCTYPE html><html><head><meta http-equiv=3D"Content-Type" content=3D"text/html; charset=3DUTF-8"></head><body><p>=E6=98=8E=E5=A4=A9=E4=B8=8B=E5=8D=88=E4=B8=89=E7=82=B9=E5=BC=80=E4=BC=9A</p></body></html>',
      "------MultipartBoundary--abc",
      "Content-Type: image/png",
      "Content-Transfer-Encoding: base64",
      "",
      "iVBORw0KGgo=",
      "------MultipartBoundary--abc--",
    ].join("\r\n")
    const parsed = parseTextFile({ bytes: encoder.encode(mhtml), filename: "post.mhtml", mime: "application/octet-stream" })
    expect(parsed.content).toContain("明天下午三点开会")
    expect(parsed.content).not.toContain("=E6")
    expect(parsed.content).not.toContain("MultipartBoundary")
  })

  test(".svg: only the text in the image is kept, not path data or the XML declaration", () => {
    const svg = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"><title>系统架构</title>'
      + '<path d="M10 10 L190 10 L190 90 Z" fill="#ccc"/><text x="20" y="50"><tspan>架构图：</tspan><tspan>接入层 &amp; 网关</tspan></text></svg>'
    const parsed = parseTextFile({ bytes: encoder.encode(svg), filename: "arch.svg", mime: "image/svg+xml" })
    expect(parsed.title).toBe("系统架构")
    expect(parsed.content).toContain("接入层 & 网关")
    expect(parsed.content).not.toContain("M10 10")
    expect(parsed.content).not.toContain("<?xml")
  })
})

describe("content sniffing with a generic mime and no extension", () => {
  test.each([
    ["PNG", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image"],
    ["JPEG", new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), "image"],
    ["PDF", encoder.encode("%PDF-1.4\n"), "pdf"],
    ["ID3", encoder.encode("ID3\u0004\u0000"), "audio"],
  ] as const)("%s bytes + application/octet-stream + no extension", (_label, bytes, modality) => {
    expect(classifyFilePayload({ bytes, filename: "download", mime: "application/octet-stream" })).toBe(modality)
  })

  test("unrecognized bytes still parse as text, and a specific declared mime is not overridden", () => {
    expect(classifyFilePayload({ bytes: encoder.encode("plain words"), filename: "download", mime: "" })).toBe("text")
    expect(classifyFilePayload({ bytes: encoder.encode("%PDF-1.4"), filename: "notes.txt", mime: "text/plain" })).toBe("text")
  })
})

/** A minimal ISO BMFF file: ftyp + moov/trak/mdia/hdlr, one handler per track. */
function isoBmff(brand: string, handlers: readonly string[]): Uint8Array {
  const box = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(8 + body.length)
    new DataView(out.buffer).setUint32(0, out.length)
    out.set(encoder.encode(type), 4)
    out.set(body, 8)
    return out
  }
  const concat = (...parts: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
    let offset = 0
    for (const part of parts) {
      out.set(part, offset)
      offset += part.length
    }
    return out
  }
  const hdlr = (handler: string): Uint8Array => box("hdlr", concat(new Uint8Array(8), encoder.encode(handler), new Uint8Array(12)))
  const traks = handlers.map((handler) => box("trak", box("mdia", hdlr(handler))))
  return concat(box("ftyp", concat(encoder.encode(brand), new Uint8Array(4))), box("moov", concat(...traks)))
}

describe("Android recordings: audio-only isom/3gp brands are not video", () => {
  test("audio-only isom .m4a and 3gp4 .3gp are classified as audio", () => {
    expect(detectVideoContainer({ bytes: isoBmff("isom", ["soun"]), filename: "rec.m4a", mime: "audio/mp4" })).toBeUndefined()
    expect(detectVideoContainer({ bytes: isoBmff("3gp4", ["soun"]), filename: "rec.3gp", mime: "audio/3gpp" })).toBeUndefined()
  })

  test("a file with a video track stays video; without track information the brand decides video", () => {
    expect(detectVideoContainer({ bytes: isoBmff("isom", ["vide", "soun"]), filename: "v.mp4", mime: "video/mp4" })).toContain("video")
    expect(detectVideoContainer({ bytes: isoBmff("isom", []).subarray(0, 16), filename: "v.mp4", mime: "" })).toContain("video")
  })
})

describe("email body", () => {
  const eml = (head: string, body: Uint8Array): Uint8Array => {
    const headBytes = encoder.encode(head.replaceAll("\n", "\r\n"))
    const out = new Uint8Array(headBytes.length + body.length)
    out.set(headBytes)
    out.set(body, headBytes.length)
    return out
  }

  test("HTML-only email: line breaks between block elements", async () => {
    const html = "<html><body><div>Invoice ready</div><div>Your payment was received</div><p>Thanks</p></body></html>"
    const parsed = await parseEmailFile({
      bytes: eml("From: billing@example.com\nSubject: Receipt\nMIME-Version: 1.0\nContent-Type: text/html; charset=utf-8\n\n", encoder.encode(html)),
      filename: "m.eml",
      mime: "message/rfc822",
    })
    expect(parsed.content).not.toContain("readyYour")
    expect(parsed.content).toContain("Invoice ready\nYour payment was received")
  })

  test("a GBK 8bit body without a declared charset is decoded with the sniffed encoding, and the downgrade is recorded", async () => {
    const parsed = await parseEmailFile({
      bytes: eml("From: a@example.com\nSubject: test\nMIME-Version: 1.0\nContent-Type: text/plain\n\n", gbk("各位同事：本月报销请于周五前提交。")),
      filename: "m.eml",
      mime: "message/rfc822",
    })
    expect(parsed.content).toContain("本月报销请于周五前提交")
    expect(parsed.content).not.toContain("�")
    expect((parsed.meta?.["downgrades"] as readonly string[]).join("；")).toContain("decoded as gbk")
  })

  test("text without a declared charset is not guessed when it is UTF-8 or names its charset in a <meta> tag", async () => {
    const mixed = await parseEmailFile({
      bytes: eml(
        'From: a@example.com\nSubject: s\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="M"\n\n'
          + "--M\nContent-Type: text/plain\n\n各位同事：本月报销。\n--M\nContent-Type: text/plain; charset=gb2312\n\n",
        gbk("请于周五前提交。\r\n--M--\r\n"),
      ),
      filename: "m.eml",
      mime: "message/rfc822",
    })
    expect(mixed.content).toContain("各位同事：本月报销。")
    expect(mixed.content).toContain("请于周五前提交。")
    expect(mixed.meta?.["downgrades"]).toBeUndefined()
    const html = await parseEmailFile({
      bytes: eml(
        "From: a@example.com\nSubject: s\nMIME-Version: 1.0\nContent-Type: text/html\n\n",
        gbk("<html><head><meta charset=gb2312></head><body><p>本月报销请于周五前提交。</p></body></html>"),
      ),
      filename: "m.eml",
      mime: "message/rfc822",
    })
    expect(html.content).toContain("本月报销请于周五前提交。")
    expect((html.meta?.["downgrades"] as readonly string[]).join("; ")).not.toContain("sniffed")
  })

  test.each([
    ["that names UTF-8", '<meta charset="utf-8">'],
    ["after the first 1,024 bytes", `<style>${"a{b:c}".repeat(200)}</style><meta charset=gb2312>`],
  ])("a <meta> tag %s does not keep a GBK body from being recognized", async (_name, head) => {
    const parsed = await parseEmailFile({
      bytes: eml(
        "From: a@example.com\nSubject: s\nMIME-Version: 1.0\nContent-Type: text/html\n\n",
        gbk(`<html><head>${head}</head><body><p>本月报销请于周五前提交。</p></body></html>`),
      ),
      filename: "m.eml",
      mime: "message/rfc822",
    })
    expect(parsed.content).toContain("本月报销请于周五前提交。")
    expect((parsed.meta?.["downgrades"] as readonly string[]).join("; ")).toContain("decoded as gbk")
  })

  test("a GBK message without any Content-Type is recognized", async () => {
    const parsed = await parseEmailFile({
      bytes: eml("From: a@example.com\nSubject: s\n\n", gbk("各位同事：本月报销请于周五前提交。")),
      filename: "m.eml",
      mime: "message/rfc822",
    })
    expect(parsed.content).toContain("本月报销请于周五前提交。")
  })

  test("8-bit bytes of a part that declares its charset cause no guess for an ASCII part without one", async () => {
    const parsed = await parseEmailFile({
      bytes: eml(
        'From: a@example.com\nSubject: s\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="M"\n\n'
          + "--M\nContent-Type: text/plain\n\nplain words\n--M\nContent-Type: text/plain; charset=iso-8859-1\n\n",
        Buffer.from("caf\u00E9\r\n--M--\r\n", "latin1"),
      ),
      filename: "m.eml",
      mime: "message/rfc822",
    })
    expect(parsed.content).toContain("plain words")
    expect(parsed.content).toContain("caf\u00E9")
    expect(parsed.meta?.["downgrades"]).toBeUndefined()
  })

  test("one damaged byte in UTF-8 text without a declared charset costs one character, and the downgrade is recorded", async () => {
    const parsed = await parseEmailFile({
      bytes: eml(
        "From: a@example.com\nSubject: s\nMIME-Version: 1.0\nContent-Type: text/plain\n\n",
        Buffer.concat([Buffer.from("各位同事：本月报销。"), Buffer.from([0xff]), Buffer.from("请于周五前提交。")]),
      ),
      filename: "m.eml",
      mime: "message/rfc822",
    })
    expect(parsed.content).toContain("各位同事：本月报销。\uFFFD请于周五前提交。")
    expect((parsed.meta?.["downgrades"] as readonly string[]).join("; ")).toContain("invalid bytes replaced")
  })

  const MAIL_SOURCE = 'From: a@example.com\nSubject: s\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="M"\n\n'
    + "--M\nContent-Type: text/plain; charset=utf-8\n\nbody text,\n"
    + "--M\nContent-Type: application/pdf; name=a.pdf\nContent-Transfer-Encoding: base64\n\nJVBERi0xLjQ=\n--M--\n"

  const WRAPPED_LINE = "References: <a@example.com>\n<b@example.com>\n" + MAIL_SOURCE

  test.each([
    ["a byte order mark", encoder.encode("\uFEFF" + MAIL_SOURCE)],
    ["UTF-16 with a byte order mark", Buffer.from("\uFEFF" + MAIL_SOURCE, "utf16le")],
    ["UTF-16 with the high byte first", Buffer.from("\uFEFF" + MAIL_SOURCE, "utf16le").swap16()],
    ["the >From line of a mailbox export", encoder.encode(">From a@example.com Mon Jul 27 09:15:00 2026\n" + MAIL_SOURCE)],
    ["a line wrapped without indentation", encoder.encode(WRAPPED_LINE)],
    ["the same with CRLF", encoder.encode(WRAPPED_LINE.replaceAll("\n", "\r\n"))],
    ["the same with CR CR LF", encoder.encode(WRAPPED_LINE.replaceAll("\n", "\r\r\n"))],
    ["a boundary wrapped without indentation", encoder.encode(MAIL_SOURCE.replace("; boundary", ";\nboundary"))],
    ["part parameters wrapped without indentation", encoder.encode(MAIL_SOURCE.replace("; charset", ";\ncharset").replace("; name", ";\nname"))],
    ["part parameters wrapped more than once", encoder.encode(MAIL_SOURCE.replace("; name", ';\nx-one="1;2"; x-two=2;\n x-three=3; \nx-four=4;\nname'))],
    ["a wrapped part parameter with a colon in its value", encoder.encode(MAIL_SOURCE.replace("; name", ';\nx-from="http://a.example";\nname'))],
    ["a multipart that names no boundary", encoder.encode(MAIL_SOURCE.replace('; boundary="M"', ""))],
    ["a space before every colon", encoder.encode(MAIL_SOURCE.replace(/^([\w-]+):/gmu, "$1 :"))],
  ])("%s does not turn the MIME source into text", async (_name, bytes) => {
    const parsed = await parseEmailFile({ bytes, filename: "m.eml", mime: "message/rfc822" })
    expect(parsed.title).toBe("s")
    expect(parsed.meta?.["from"]).toBe("a@example.com")
    expect(parsed.content.endsWith("\n\nbody text,")).toBe(true)
    expect(parsed.meta?.["attachments"]).toMatchObject([{ filename: "a.pdf", bytes: 8 }])
  })

  test.each([
    [">From line", ">From a@example.com Mon Jul 27 09:15:00 2026\nSubject: s\nTo: b@example.com\n\nbody text"],
    ["wrapped References", "References: <a@example.com>\n<b@example.com>\nSubject: s\nTo: b@example.com\n\nbody text"],
    ["wrapped line below Content-Type", "Subject: s\nContent-Type: text/plain; charset=utf-8\nReferences: <a@example.com>\n<b@example.com>\n"
      + "To: b@example.com\nContent-Transfer-Encoding: base64\n\nYm9keSB0ZXh0"],
  ])("the headers after a broken line are read whether or not Content-Type follows: %s", async (_name, source) => {
    const parsed = await parseEmailFile({ bytes: encoder.encode(source), filename: "m.eml", mime: "message/rfc822" })
    expect(parsed.title).toBe("s")
    expect(parsed.meta?.["to"]).toEqual(["b@example.com"])
    expect(parsed.content.endsWith("\n\nbody text")).toBe(true)
  })

  test.each([
    ["the >From line of a mailbox export", ">From c@example.com Mon Jul 27 09:15:00 2026\n" + MAIL_SOURCE],
    ["a line wrapped without indentation", WRAPPED_LINE],
    ["a space before every colon", MAIL_SOURCE.replace(/^([\w-]+):/gmu, "$1 :")],
  ])("%s in a forwarded message does not turn the MIME source into text", async (_name, forwarded) => {
    const outer = (type: string, part: string): string =>
      `From: b@example.com\nSubject: outer\nContent-Type: ${type}; boundary=O\n\n--O\n${part}\n${forwarded}--O--\n`
    for (const source of [outer("multipart/mixed", "Content-Type: message/rfc822\n"), outer("multipart/digest", "")]) {
      const parsed = await parseEmailFile({ bytes: encoder.encode(source), filename: "m.eml", mime: "message/rfc822" })
      expect(parsed.title).toBe("outer")
      expect(parsed.content).toContain("a@example.com")
      expect(parsed.content).toContain("body text,")
      expect(parsed.content).not.toMatch(/Content-|From c@|JVBERi0xLjQ=/u)
      expect(parsed.meta?.["attachments"]).toMatchObject([{ filename: "a.pdf", bytes: 8 }])
    }
  })

  // What the header repair of postal-mime 4 must not lose; `main` before the update read most of these.
  const readMail = async (source: string | Uint8Array) => {
    const parsed = await parseEmailFile({
      bytes: typeof source === "string" ? encoder.encode(source) : source, filename: "m.eml", mime: "message/rfc822",
    })
    const attachments = (parsed.meta?.["attachments"] ?? []) as readonly { readonly filename: string }[]
    return { ...parsed, files: attachments.map((item) => item.filename), notes: String(parsed.meta?.["downgrades"] ?? "") }
  }
  const PARTS = MAIL_SOURCE.slice(MAIL_SOURCE.indexOf("--M"))
  const TYPE = 'Content-Type: multipart/mixed; boundary="M"\n'

  test.each([
    ["the boundary last", `From: a@example.com\nSubject: s\n${TYPE}${PARTS}`],
    ["the subject last", `From: a@example.com\n${TYPE}Subject: s\n${PARTS}`],
    ["the boundary on a line of its own", `From: a@example.com\nSubject: s\n${TYPE.replace("; ", ";\n")}${PARTS}`],
    ["a line for old mail programs", `From: a@example.com\n${TYPE}Subject: s\nThis is a multi-part message in MIME format.\n${PARTS}`],
  ])("a missing empty line above the first delimiter loses no part: %s", async (_name, source) => {
    const parsed = await readMail(source)
    expect(parsed.title).toBe("s")
    expect(parsed.meta?.["from"]).toBe("a@example.com")
    expect(parsed.content.endsWith("\n\nbody text,")).toBe(true)
    expect(parsed.files).toEqual(["a.pdf"])
  })

  test.each([
    ["base64", Buffer.from("the first text of the message").toString("base64")],
    ["quoted-printable", "the first text of the message"],
  ])("a missing empty line above a %s text loses neither the title nor the text", async (encoding, text) => {
    const parsed = await readMail(`From: a@example.com\nContent-Transfer-Encoding: ${encoding}\nSubject: s\n${text}\n`)
    expect(parsed.title).toBe("s")
    expect(parsed.content.endsWith("\n\nthe first text of the message")).toBe(true)
  })

  test.each(["", " \n"])("a boundary with a colon is found without an empty line above its first delimiter (%j)", async (separator) => {
    const parsed = await readMail(`From: a@example.com\nSubject: s\nContent-Type: multipart/mixed; boundary="Multipart_10:20:30-1"\n${separator}${PARTS.replaceAll("--M", "--Multipart_10:20:30-1")}`)
    expect(parsed.content.endsWith("\n\nbody text,")).toBe(true)
    expect(parsed.files).toEqual(["a.pdf"])
  })

  test.each(["base64", "quoted-printable"].flatMap((encoding) =>
    ["iso-2022-kr", "iso-2022-cn", "hz-gb-2312"].map((name) => [encoding, name] as const),
  ))("a charset that cannot be decoded, named in the <meta> tag of a %s text (%s), costs no ASCII text and is recorded", async (encoding, name) => {
    const html = `<html><head><meta http-equiv="Content-Type" content="text/html; charset=${name}"></head><body><p>Hello Mr Kim</p></body></html>`
    const body = encoding === "base64" ? Buffer.from(html).toString("base64") : html.replaceAll("=", "=3D")
    const parsed = await readMail(`From: a@example.com\nSubject: s\nContent-Type: text/html\nContent-Transfer-Encoding: ${encoding}\n\n${body}\n`)
    expect(parsed.content.endsWith("\n\nHello Mr Kim")).toBe(true)
    expect(parsed.notes).toContain("charset that cannot be decoded")
  })

  test.each(["iso-2022-kr", "iso-2022-cn", "hz-gb-2312"].flatMap((name) => [
    `charset*=us-ascii'en'${name}`, `charset*=''${name}`, `charset*0*=us-ascii'en'${name}`, `charset*0=${name}`,
    `charset=" ${name} "`, `charset="${name}"`, `charset=${name.toUpperCase()}`, `format=fixed;\n\tcharset=" ${name} "`,
  ]))("a charset that cannot be decoded, spelled %j, costs no ASCII text and is recorded", async (parameter) => {
    for (const [type, body] of [["plain", "Hello Mr Kim"], ["html", "<p>Hello Mr Kim</p>"]] as const) {
      const source = `From: a@example.com\nSubject: s\nContent-Type: text/${type}; ${parameter}\n\n${body}`
      for (const message of [source, source.replaceAll("\n", "\r\n")]) {
        const parsed = await readMail(message)
        expect(parsed.content.endsWith("\n\nHello Mr Kim")).toBe(true)
        expect(parsed.notes).toContain("charset that cannot be decoded")
      }
    }
  })

  test("a charset that cannot be decoded, named in the next part, does not change how a part is read", async () => {
    const parsed = await readMail(`From: a@example.com\nSubject: s\n${TYPE}\n--M\nContent-Type: text/html\n\n<p>会议纪要</p>\n`
      + "--M\nContent-Type: text/html\n\n<meta charset=iso-2022-kr><p>Hello Mr Kim</p>\n--M--\n")
    expect(parsed.content).toContain("会议纪要")
    expect(parsed.content).toContain("Hello Mr Kim")
  })

  test("a subject that quotes a charset parameter keeps it", async () => {
    const parsed = await readMail("From: a@example.com\nSubject: mail with charset=iso-2022-kr is empty\nContent-Type: text/plain\n\nbody text")
    expect(parsed.title).toBe("mail with charset=iso-2022-kr is empty")
    expect(parsed.notes).toBe("")
  })

  test("a line of base64 without a digit or a small letter is no header either", async () => {
    const parsed = await readMail(`From: a@example.com\nContent-Transfer-Encoding: base64\nSubject: s\n${"QUJD".repeat(19)}\n${"QUJD".repeat(3)}\n`)
    expect(parsed.title).toBe("s")
    expect(parsed.content.endsWith(`\n\n${"ABC".repeat(22)}`)).toBe(true)
  })

  test("a subject wrapped above base64 keeps its second line", async () => {
    const parsed = await readMail("Content-Transfer-Encoding: base64\nSubject: notes on\ninternationalization\n\nYm9keSB0ZXh0")
    expect(parsed.title).toBe("notes on internationalization")
    expect(parsed.content.endsWith("\n\nbody text")).toBe(true)
  })

  test("two broken lines, one of them the last, do not turn the headers into text", async () => {
    const parsed = await readMail("Received: from a.example\nby b.example with ESMTP id 1\nDate: Mon, 27 Jul 2026 09:15:00 +0000\n"
      + "From: Jane <a@example.com>\nTo: b@example.com\nSubject: the budget for the\ncoming year\n\nbody text")
    expect(parsed.title).toBe("the budget for the")
    expect(parsed.meta).toMatchObject({ from: "Jane <a@example.com>", to: ["b@example.com"], date: "2026-07-27T09:15:00.000Z" })
    expect(parsed.content).not.toContain("ESMTP")
  })

  test("quoted headers in a part without an empty line stay in its text", async () => {
    const quoted = "Hello,\nFrom: c@example.com\nSubject: quoted\nthe rest"
    const parsed = await readMail(`From: a@example.com\nSubject: s\n${TYPE}\n--M\nContent-Type: text/plain\n${quoted}\n--M--\n`)
    expect(parsed.content.endsWith(quoted)).toBe(true)
  })

  test("a broken line above the fields of a quoted-printable text does not turn them into text", async () => {
    const message = await readMail("Content-Transfer-Encoding: quoted-printable\nFrom: a@example.com\nSubject: the coming\nyear\nTo: b@example.com\nbody =3D text\n")
    expect(message.title).toBe("the coming year")
    expect(message.content.endsWith("\n\nbody = text")).toBe(true)
    const part = await readMail(`From: a@example.com\nSubject: s\n${TYPE}\n--M\nContent-Description: the first\npart\n`
      + "Content-Transfer-Encoding: quoted-printable\nbody =3D text\n--M--\n")
    expect(part.content.endsWith("\n\nbody = text")).toBe(true)
  })

  test.each(["base64", "quoted-printable"])("a forwarded message encoded as %s is an attachment, and its source is not in the text", async (encoding) => {
    const forwarded = "From: c@example.com\nReferences: <a@example.com>\n<b@example.com>\nSubject: f\n\ninner"
    const body = encoding === "base64" ? Buffer.from(forwarded).toString("base64") : forwarded
    const source = `From: a@example.com\nSubject: s\n${TYPE}\n--M\nContent-Type: text/plain\n\nbody text\n`
      + `--M\nContent-Type: message/rfc822; name=f.eml\nContent-Transfer-Encoding: ${encoding}\n\n${body}\n--M--\n`
    const parsed = await readMail(source)
    expect(parsed.content.endsWith("\n\nbody text")).toBe(true)
    expect(parsed.meta?.["attachments"]).toMatchObject([{ filename: "f.eml", bytes: forwarded.length }])
  })

  test("a line below a complete Content-* field does not change the boundary or a file name", async () => {
    const parsed = await readMail(MAIL_SOURCE.replace(TYPE, `${TYPE.replaceAll('"', "")}scanned by gateway\nTo: b@example.com\n`)
      .replace("name=a.pdf\n", "name=a.pdf\nscanned by gateway\n"))
    expect(parsed.meta?.["to"]).toEqual(["b@example.com"])
    expect(parsed.content).toContain("body text,")
    expect(parsed.files).toEqual(["a.pdf"])
  })

  test("a nested multipart with the boundary of the outer one does not end it", async () => {
    const parsed = await readMail(`From: a@example.com\nSubject: s\n${TYPE}\n--M\n${TYPE.replace("mixed", "alternative")}\n`
      + "--M\nContent-Type: text/plain\n\nbody text,\n--M--\n--M\nContent-Type: application/pdf; name=b.pdf\n\nx\n--M--\n")
    expect(parsed.content.endsWith("\n\nbody text,")).toBe(true)
    expect(parsed.files).toEqual(["b.pdf"])
  })

  test("a boundary in the form of RFC 2231 is not replaced by a guess", async () => {
    const parsed = await readMail('From: a@example.com\nSubject: s\nContent-Type: multipart/mixed; boundary*0="ab"; boundary*1="cd"\n\n'
      + "--zz\nContent-Type: x\n\n--abcd\nContent-Type: text/plain\n\nbody text\n--abcd--\n")
    expect(parsed.content.endsWith("\n\nbody text")).toBe(true)
  })

  test.each([
    ["an escaped quote", String.raw`boundary="a\"b"`, 'a"b'],
    ["the form of RFC 2231", "boundary*=us-ascii''a%3Db", "a=b"],
    ["sections of RFC 2231 in the wrong order", 'boundary*1="b"; boundary*0="a"', "ab"],
    ["no closing quote", 'boundary="ab', "ab"],
    ["a letter that is not ASCII", 'boundary="é"', "é"],
  ])("the header of every part is found when the boundary has %s", async (_name, parameter, boundary) => {
    const parsed = await readMail(`From: a@example.com\nSubject: s\nContent-Type: multipart/mixed; ${parameter}\n\n--${boundary}\n`
      + `Content-Type: text/plain; charset=iso-2022-kr\n\nHello Mr Kim\n--${boundary}\nContent-Type: application/pdf; name=b.pdf\n\nx\n--${boundary}--\n`)
    expect(parsed.content.endsWith("\n\nHello Mr Kim")).toBe(true)
    expect(parsed.files).toEqual(["b.pdf"])
  })

  test("a nested multipart may use the outer boundary with an escaped quote in it", async () => {
    const type = String.raw`Content-Type: multipart/mixed; boundary="a\"b"`
    const parsed = await readMail(`From: a@example.com\nSubject: s\n${type}\n\n--a"b\n${type}\n\n--a"b\nContent-Type: text/plain\n\nbody text\n--a"b--\n`
      + '--a"b\nContent-Type: application/pdf; name=b.pdf\n\nx\n--a"b--\n')
    expect(parsed.content.endsWith("\n\nbody text")).toBe(true)
    expect(parsed.files).toEqual(["b.pdf"])
  })

  test("a file name in a charset that cannot be decoded keeps its ASCII text", async () => {
    const parsed = await readMail(`From: a@example.com\nSubject: s\n${TYPE}\n--M\nContent-Type: text/plain\n\nbody text\n--M\n`
      + "Content-Type: application/pdf\nContent-Disposition: attachment;\n filename*=iso-2022-kr''report%202026.pdf\n\nx\n--M--\n")
    expect(parsed.files).toEqual(["report 2026.pdf"])
  })

  test.each(["unicode", "csUnicode", "ucs-2", "iso-10646-ucs-2", "unicodeFEFF", "unicodeFFFE"])("UTF-16 text under the charset name %s is read", async (name) => {
    const encode = (text: string): string => {
      const bytes = Buffer.from(text, "utf16le")
      return (name === "unicodeFFFE" ? bytes.swap16() : bytes).toString("base64")
    }
    const parsed = await readMail(`From: a@example.com\nSubject: =?${name}?B?${encode("会议 notes")}?=\nContent-Type: text/plain;\n charset="${name}"\n`
      + `Content-Transfer-Encoding: base64\n\n${encode("会议 body text")}\n`)
    expect(parsed.title).toBe("会议 notes")
    expect(parsed.content.endsWith("\n\n会议 body text")).toBe(true)
    const ascii = await readMail(`From: a@example.com\nSubject: =?${name}?Q?notes?=\nContent-Type: text/plain; charset=${name}\n\nbody text\n`)
    expect(ascii.title).toBe("notes")
    expect(ascii.content.endsWith("\n\nbody text")).toBe(true)
  })

  test("the text of a message forwarded 50 times is read", async () => {
    const parsed = await readMail(`${"From: a@example.com\nSubject: s\nContent-Type: message/rfc822\n\n".repeat(50)}Subject: first\n\nbody text\n`)
    expect(parsed.content).toContain("body text")
    expect(parsed.files).toEqual([])
  })

  test("text that quotes the delimiter of a closed multipart is kept unchanged", async () => {
    const quoted = "--I\nContent-Type: text/plain;\ncharset=x\nX-Scan Result: clean\n\ntwo"
    const parsed = await readMail(`From: a@example.com\nSubject: s\n${TYPE}\n--M\nContent-Type: multipart/mixed; boundary=I\n\n`
      + `--I\nContent-Type: text/plain\n\none\n--I--\n--M\nContent-Type: text/plain\n\n${quoted}\n--M--\n`)
    expect(parsed.content.endsWith(quoted)).toBe(true)
  })

  test("a charset is declared in the headers and not in text that quotes a Content-Type", async () => {
    const parsed = await readMail(eml("From: a@example.com\nSubject: s\nContent-Type: text/plain\n\n", gbk("本月报销请于周五前提交。\nContent-Type: text/plain\nend")))
    expect(parsed.content.endsWith("本月报销请于周五前提交。\nContent-Type: text/plain\nend")).toBe(true)
  })

  test.each([
    ["the header", "text/plain; charset=iso-2022-kr", "Hello Mr Kim"],
    ["a quoted header value", 'text/plain; charset="HZ-GB-2312"', "Hello Mr Kim"],
    ["a <meta> tag", "text/html", "<html><head><meta charset=iso-2022-kr></head><body><p>Hello Mr Kim</p></body></html>"],
  ])("a charset that cannot be decoded, named in %s, costs no ASCII text and is recorded", async (_name, type, body) => {
    const parsed = await readMail(`From: a@example.com\nSubject: Invoice =?iso-2022-kr?Q?2026?=\nContent-Type: ${type}\n\n${body}`)
    expect(parsed.title).toBe("Invoice 2026")
    expect(parsed.content.endsWith("\n\nHello Mr Kim")).toBe(true)
    expect(parsed.notes).toContain("charset that cannot be decoded")
  })

  test.each([
    ["headers", 300, "X-Header: v\n".repeat(120)],
    ["parts", 10_500, ""],
    ["recipients", 100, `To: ${"b@example.com, ".repeat(110)}c@example.com\n`],
  ])("a digest with many %s is read", async (_name, count, fields) => {
    const messages = Array.from({ length: count }, (_, at) => `--M\n\nSubject: m${String(at)}\n${fields}\ntext ${String(at)}.\n`)
    const parsed = await readMail(`From: a@example.com\nSubject: s\n${TYPE.replace("mixed", "digest")}\n${messages.join("")}--M--\n`)
    expect(parsed.title).toBe("s")
    expect(parsed.content).toContain(`text ${String(count - 1)}.`)
    expect(parsed.content).not.toContain("X-Header")
  })

  test("a folded subject, name or file name is one line", async () => {
    const parsed = await readMail(MAIL_SOURCE.replace("From: a@", 'From: "Jane\n\tDoe" <a@').replace("example.com\n", "example.com>\n")
      .replace("Subject: s", "Subject: the\r\n\tcoming  year").replace("name=a.pdf", 'name="long\n\tname.pdf"'))
    expect(parsed.title).toBe("the coming year")
    expect(parsed.meta?.["from"]).toBe("Jane Doe <a@example.com>")
    expect(parsed.files).toEqual(["long name.pdf"])
  })

  test("a sender whose domain holds a Unicode space is not shown with the address cut off there", async () => {
    const parsed = await readMail("From: Jane <jane@a.example\u00A0.b.example>\nSubject: s\n\nbody text")
    expect(parsed.meta?.["from"]).toBe("Jane <jane@a.example .b.example>")
  })

  test("a byte order mark or a >From line above one field in a forwarded message keeps that field", async () => {
    for (const start of ["\uFEFF", ">From c@example.com Mon Jul 27 09:15:00 2026\n"]) {
      const parsed = await readMail(`From: a@example.com\nSubject: s\n${TYPE}\n--M\nContent-Type: message/rfc822\n\n${start}From: c@example.com\n\ninner\n--M--\n`)
      expect(parsed.content).toMatch(/From:\s+c@example\.com/u)
      expect(parsed.content).not.toContain("Mon Jul 27")
    }
  })

  test.each(["utf16le", "swapped"])("UTF-16 without a byte order mark is read: %s", async (order) => {
    const bytes = Buffer.from(MAIL_SOURCE, "utf16le")
    const parsed = await readMail(order === "swapped" ? bytes.swap16() : bytes)
    expect(parsed.title).toBe("s")
    expect(parsed.files).toEqual(["a.pdf"])
  })

  test.each(["From", "MIME-Version", "Content-Type"])("a line with a colon that is no field above %s does not turn the MIME source into text", async (field) => {
    const source = MAIL_SOURCE.replaceAll(new RegExp(`^${field}:`, "gmu"), "X-Scan Result: clean\n$&")
    const parsed = await parseEmailFile({ bytes: encoder.encode(source), filename: "m.eml", mime: "message/rfc822" })
    expect(parsed.title).toBe("s")
    expect(parsed.meta?.["from"]).toBe("a@example.com")
    expect(parsed.content).toContain("body text,")
    expect(parsed.content).not.toMatch(/Content-|X-Scan|JVBERi0xLjQ=/u)
    expect(parsed.meta?.["attachments"]).toMatchObject([{ filename: "a.pdf", bytes: 8 }])
  })

  test("the text of a forwarded HTML mail is read", async () => {
    const forwarded = "From: c@example.com\nSubject: inner\nContent-Type: text/html\n\n<html><body><p>due on Friday</p></body></html>"
    const source = `From: a@example.com\nSubject: s\nContent-Type: multipart/mixed; boundary=M\n\n--M\nContent-Type: message/rfc822\n\n${forwarded}\n--M--\n`
    const parsed = await parseEmailFile({ bytes: encoder.encode(source), filename: "m.eml", mime: "message/rfc822" })
    expect(parsed.content).toContain("due on Friday")
    expect(parsed.content).toContain("c@example.com")
  })

  test("a field with a space before the colon does not replace the same field without one", async () => {
    const source = "From : c@example.com\nFrom: a@example.com\nSubject : s\n\nbody text"
    const parsed = await parseEmailFile({ bytes: encoder.encode(source), filename: "m.eml", mime: "message/rfc822" })
    expect(parsed.meta?.["from"]).toBe("a@example.com")
    expect(parsed.title).toBe("s")
  })

  test("a subject in UTF-8 that was cut inside a character keeps the rest", async () => {
    const subject = encoder.encode("Subject: 各位同事：本月报销").subarray(0, -1)
    const bytes = Buffer.concat([subject, encoder.encode("\nTo: b@example.com\n\nbody text")])
    const parsed = await parseEmailFile({ bytes, filename: "m.eml", mime: "message/rfc822" })
    expect(parsed.title).toBe("各位同事：本月报\uFFFD")
  })

  test("a subject and a recipient list wrapped without indentation keep their second line", async () => {
    const source = "Subject: a long subject that\nwraps here\nTo: b@example.com,\nc@example.com\n\nbody text"
    const parsed = await parseEmailFile({ bytes: encoder.encode(source), filename: "m.eml", mime: "message/rfc822" })
    expect(parsed.title).toBe("a long subject that wraps here")
    expect(parsed.meta?.["to"]).toEqual(["b@example.com", "c@example.com"])
  })

  test.each([
    ["without headers", "", "Hello team,\nplease set this header;\nContent-Type: text/plain\n\nthanks"],
    ["after an empty first line", "\n", "Hello team,\nplease set this header;\nContent-Type: text/plain\nand then restart\n\nthanks"],
    ["after a line of one space", "Subject: s\n \n", "Hello team,\nplease set this header;\nContent-Type: text/plain\n\nthanks"],
    ["with no empty line after the headers", "Subject: s\n", "Hello team,\nplease set this header;\nContent-Type: text/plain\nand then restart\n\nthanks"],
    ["that ends in a line like a field", "Subject: s\n", "Hello team,\nplease restart the server\nNote: before noon\n\nthanks"],
  ])("a body with lines that look like headers is kept unchanged: %s", async (_name, head, body) => {
    const parsed = await parseEmailFile({ bytes: encoder.encode(head + body), filename: "m.eml", mime: "message/rfc822" })
    expect(parsed.content.endsWith(body)).toBe(true)
  })

  test("an email over the size limit is a permanent failure", async () => {
    const error = await parseEmailFile({ bytes: new Uint8Array(33 * 1024 * 1024), filename: "big.eml", mime: "message/rfc822" })
      .then(() => undefined, (caught: unknown) => caught)
    expect(error).toBeInstanceOf(PermanentProcessingError)
    expect((error as Error).message).toMatch(/^document_too_large: /)
  })
})

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

function docx(documentXml: string, extra: Record<string, string> = {}): Uint8Array {
  const parts: Record<string, string> = {
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + "</Types>",
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
      + "</Relationships>",
    "word/document.xml": documentXml,
    ...extra,
  }
  const entries: Record<string, Uint8Array> = {}
  for (const [name, xml] of Object.entries(parts)) entries[name] = encoder.encode(xml)
  return zipSync(entries, { level: 9 })
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'

function paragraphDocx(text: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`
}

/** Lowers the inflated size declared for a part in both the local header and the central directory. */
function underDeclare(zip: Uint8Array, target: string, declared: number): Uint8Array {
  const out = zip.slice()
  const view = new DataView(out.buffer)
  for (let offset = 0; offset + 4 <= out.length; offset += 1) {
    const signature = view.getUint32(offset, true)
    if (signature === 0x04034b50) {
      const length = view.getUint16(offset + 26, true)
      if (new TextDecoder().decode(out.subarray(offset + 30, offset + 30 + length)) === target) view.setUint32(offset + 22, declared, true)
    } else if (signature === 0x02014b50) {
      const length = view.getUint16(offset + 28, true)
      if (new TextDecoder().decode(out.subarray(offset + 46, offset + 46 + length)) === target) view.setUint32(offset + 24, declared, true)
    }
  }
  return out
}

describe("Office", () => {
  test("a part whose header under-declares its inflated size is rejected before anydoc", async () => {
    const lying = underDeclare(docx(paragraphDocx("A".repeat(2 * 1024 * 1024))), "word/document.xml", 4096)
    expect(() => readArchiveParts(lying, () => true)).toThrow(/does not match the size or checksum declared in the package header/)
    await expect(parseOfficeFile({ bytes: lying, filename: "lying.docx", mime: DOCX_MIME })).rejects.toBeInstanceOf(PermanentProcessingError)
  })

  test("an honest document that inflates over the character limit is a permanent document_too_large, with no fallback", async () => {
    const huge = docx(paragraphDocx("A".repeat(CONTENT_MAX_CHARS + 10)))
    const error = await parseOfficeFile({ bytes: huge, filename: "huge.docx", mime: DOCX_MIME }).then(() => undefined, (caught: unknown) => caught)
    expect(error).toBeInstanceOf(PermanentProcessingError)
    expect((error as Error).message).toMatch(/^document_too_large: /)
  }, 60_000)

  test("the title in the document properties takes precedence", async () => {
    const core = '<?xml version="1.0"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>季度经营报告</dc:title></cp:coreProperties>'
    const parsed = await parseOfficeFile({ bytes: docx(paragraphDocx("正文第一段"), { "docProps/core.xml": core }), filename: "r.docx", mime: DOCX_MIME })
    expect(parsed.title).toBe("季度经营报告")
  })

  test("the first heading in the text is used when there is no property title", async () => {
    const heading = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>`
      + '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一部分 总览</w:t></w:r></w:p>'
      + "<w:p><w:r><w:t>正文。</w:t></w:r></w:p></w:body></w:document>"
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}>`
      + '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>'
    const bytes = docx(heading, {
      "word/_rels/document.xml.rels":
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
      "word/styles.xml": styles,
    })
    const parsed = await parseOfficeFile({ bytes, filename: "r.docx", mime: DOCX_MIME })
    expect(parsed.content).toMatch(/^# 第一部分 总览/)
    expect(parsed.title).toBe("第一部分 总览")
  })
})

describe("site suffix in web page titles", () => {
  const body = Array.from({ length: 4 }, (_value, index) =>
    `<p>这是第${index + 1}个段落，讲述了一个足够长的中文句子，用来让正文抽取器相信这里确实是一篇文章的主体内容，而不是导航或页脚。</p>`).join("")

  test.each([
    ["如何评价某公司发布的新款手机？ - 知乎", "如何评价某公司发布的新款手机？"],
    ["全国多地迎来降温天气_新浪新闻", "全国多地迎来降温天气"],
    ["深度：大模型创业公司的下半场 | 虎嗅网", "深度：大模型创业公司的下半场"],
    ["Why Postgres is great - Example Blog", "Why Postgres is great"],
  ])("%s → %s (confirmed by the page h1)", (pageTitle, want) => {
    const html = `<html><head><title>${pageTitle}</title></head><body><article><h1>${want}</h1>${body}</article></body></html>`
    expect(extractArticle(html, "https://example.com/a/1")?.title).toBe(want)
  })

  test("without evidence the title is not cut and a dash separator in it is kept", () => {
    const html = `<html><head><title>React - 从入门到放弃</title></head><body><article><h1>另一个标题</h1>${body}</article></body></html>`
    expect(extractArticle(html, "https://example.com/a/2")?.title).toBe("React - 从入门到放弃")
  })

  test("a site name declared by the page also counts as evidence", () => {
    const html = `<html><head><title>一篇文章 - 少数派</title><meta property="og:site_name" content="少数派"></head><body><article>${body}</article></body></html>`
    expect(extractArticle(html, "https://example.com/a/3")?.title).toBe("一篇文章")
  })
})

describe("bounded recognition queue", () => {
  test("a caller that waits the full bound gives up and throws instead of holding the worker", async () => {
    const limit = createRecognitionLimiter(1, { maxWaitMs: 50, waitExceeded: (waited) => new Error(`busy ${waited}`) })
    const gate = Promise.withResolvers<void>()
    const running = limit(() => gate.promise)
    await expect(limit(() => Promise.resolve("never"))).rejects.toThrow("busy 50")
    gate.resolve()
    await running
    // The caller that gave up never held a slot: the count is unchanged and the next caller enters directly.
    await expect(limit(() => Promise.resolve("next"))).resolves.toBe("next")
  })

  test("a queued caller leaves the queue at once when its job is cancelled", async () => {
    const limit = createRecognitionLimiter(1)
    const gate = Promise.withResolvers<void>()
    const running = limit(() => gate.promise)
    const controller = new AbortController()
    const waiting = limit(() => Promise.resolve("never"), controller.signal)
    controller.abort(new Error("cancelled"))
    await expect(waiting).rejects.toThrow("cancelled")
    gate.resolve()
    await running
  })
})

describe("a cancelled job stops its running recognition command group", () => {
  test("when the job signal aborts, the host command stops at once and the parse fails, leaving the fence to record cancelled", async () => {
    const parsers = createParserAdaptersFromEnv({ MIRABASE_OCR_CMD: 'sleep 30; : "{input}"' })
    const controller = new AbortController()
    const started = Date.now()
    const parsing = runWithJobSignal(controller.signal, () =>
      parsers.parseImage({ bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), filename: "a.png", mime: "image/png" }))
    setTimeout(() => controller.abort("cancel_requested"), 100)
    await expect(parsing).rejects.toThrow(/aborted/)
    expect(Date.now() - started).toBeLessThan(5_000)
  })
})
