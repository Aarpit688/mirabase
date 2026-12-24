import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { after, before, test } from "node:test"
import { createElement, type ComponentType, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { createServer, type ViteDevServer } from "vite"

import { decodeEntities, parseMarkdown, safeHref, stableStreamingText } from "./observe/markdown-model.ts"

// 检索测试台的 Markdown：回答和命中原文都按 Markdown 画，引用号在任何位置都还是能点的链接，
// 流式到一半不出半张表、半个代码块，源文里的 HTML、脚本地址、图片都不会变成元素。
// 渲染借 Vite 的加载器（`.tsx`），出静态 HTML 来比。

type MarkdownProps = {
  readonly text: string
  readonly renderCite?: ((id: string, key: number) => ReactNode) | undefined
  readonly terms?: readonly string[]
  readonly streaming?: boolean
  readonly className?: string
}

let server: ViteDevServer
let Markdown: ComponentType<MarkdownProps>

before(async () => {
  // Own Vite cache per test file: node --test runs the files in parallel, and on a shared node_modules/.vite/deps two
  // optimizer commits race (ENOTEMPTY on rename), before() fails and the file never finishes.
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-markdown" })
  ;({ Markdown } = await server.ssrLoadModule("/src/observe/Markdown.tsx") as { Markdown: ComponentType<MarkdownProps> })
})
after(async () => { await server.close() })

/** 和测试台一样的引用号：一个带 `pg-cite-link` 的链接。 */
const cite = (id: string, key: number): ReactNode => createElement("a", { key, href: `#hit-${id}`, className: "pg-cite-link" }, `[${id}]`)

function html(text: string, props: Partial<MarkdownProps> = {}): string {
  return renderToStaticMarkup(createElement(Markdown, { text, renderCite: cite, ...props }))
}

const CITE = (id: string) => `<a href="#hit-${id}" class="pg-cite-link">[${id}]</a>`

test("段落、标题、列表、加粗斜体、行内代码、代码块、引用、表格、分隔线都画成对应的元素", () => {
  const out = html([
    "# 发布计划", "", "第一段 **加粗** 和 *斜体*，还有 `code` 与 ~~删掉~~。", "", "## 步骤", "",
    "1. 准备", "2. 发布", "   - 灰度", "   - 全量", "", "> 引用的一句", "", "```ts", "const a = 1 < 2", "```", "",
    "| 地区 | 台数 |", "|:--|--:|", "| 柔佛 | 120 |", "", "---", "", "最后 [文档](https://mirabase.io/docs)。",
  ].join("\n"))
  assert.match(out, /<h3 class="md-h md-h1">发布计划<\/h3>/u)
  assert.match(out, /<h4 class="md-h md-h2">步骤<\/h4>/u)
  assert.match(out, /<strong>加粗<\/strong>/u)
  assert.match(out, /<em>斜体<\/em>/u)
  assert.match(out, /<del>删掉<\/del>/u)
  assert.match(out, /<code class="md-code">code<\/code>/u)
  assert.match(out, /<ol class="md-list"><li>准备<\/li><li>发布<ul class="md-list"><li>/u)
  assert.match(out, /<blockquote class="md-quote"><p>引用的一句<\/p><\/blockquote>/u)
  assert.match(out, /<pre class="md-pre" tabindex="0" data-lang="ts"><code>const a = 1 &lt; 2<\/code><\/pre>/u)
  assert.match(out, /<th scope="col" class="md-left">.*地区.*<\/th><th scope="col" class="md-right">.*台数/u)
  assert.match(out, /<td class="md-right">120<\/td>/u)
  assert.match(out, /<hr class="md-hr"\/>/u)
  assert.match(out, /<a href="https:\/\/mirabase.io\/docs" target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" class="md-link">/u)
})

test("引用号在列表、嵌套列表、表格、强调、标题、引用块里都是能点的链接；代码里的原样", () => {
  const out = html([
    "## 结论 [c1]", "", "- 第一条 [c2]", "  - 嵌套 *斜体里 [c3]*", "1. **加粗里 [c4]**", "", "> 引用里 [c5]", "",
    "| 项 | 出处 |", "|---|---|", "| 价格 | 99 [c6] |", "", "行内 `[c7]` 和", "```", "[c8]", "```",
  ].join("\n"))
  for (const id of ["c1", "c2", "c3", "c4", "c5", "c6"]) assert.ok(out.includes(CITE(id)), `${id} is a citation link`)
  assert.match(out, /<em>斜体里 <a href="#hit-c3"/u)
  assert.match(out, /<td>99 <a href="#hit-c6"/u)
  assert.match(out, /<code class="md-code">\[c7\]<\/code>/u)
  assert.match(out, /<code>\[c8\]<\/code>/u)
  assert.ok(!out.includes(CITE("c7")) && !out.includes(CITE("c8")))
  // 命中原文不拆引用号。
  assert.ok(!html("原文 [c1]", { renderCite: undefined }).includes("pg-cite-link"))
  // 连写和带定义的引用号也一样。
  const tight = parseMarkdown("见[c1][c2]。\n\n[c1]: https://example.com", { citations: true })
  assert.deepEqual(tight, [{ kind: "paragraph", children: [{ kind: "text", text: "见" }, { kind: "cite", id: "c1" }, { kind: "cite", id: "c2" }, { kind: "text", text: "。" }] }])
})

test("流式：末尾没写完的表格、代码围栏、引用号、加粗、行内代码先扣住", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["结论如下：\n| 地区 | 台数 |", "结论如下：\n"],
    ["结论如下：\n| 地区 | 台数 |\n", "结论如下：\n"],
    ["| 地区 | 台数 |\n|---|---|\n| 柔佛 | 1", "| 地区 | 台数 |\n|---|---|\n"],
    ["| 地区 | 台数 |\n|---|---|\n| 柔佛 | 120 |\n", "| 地区 | 台数 |\n|---|---|\n| 柔佛 | 120 |\n"],
    ["代码：\n``", "代码：\n"],
    ["```ts\nconst a = 1\n``", "```ts\nconst a = 1\n"],
    ["见 [c1", "见 "],
    ["见 [", "见 "],
    ["详见 [部署文档](https://mirabase.io/do", "详见 "],
    ["详见 [部署文档]", "详见 "],
    ["详见 ![图](https://x", "详见 "],
    ["见 [c1]", "见 [c1]"],
    ["这是 **重", "这是 "],
    ["这是 **重点** 和 `co", "这是 **重点** 和 "],
    ["完整的一句 [c1]。", "完整的一句 [c1]。"],
    ["```\n| 在代码里 |\n", "```\n| 在代码里 |\n"],
  ]
  for (const [input, expected] of cases) assert.equal(stableStreamingText(input), expected, JSON.stringify(input))
})

test("流式：一个字一个字到达时，每一步都不出半张表、落单的 ** 或没收尾的引用号", () => {
  const answer = [
    "## 十月销量 [c1]", "", "**合计 1,320 台**，按地区：", "", "| 地区 | 台数 | 出处 |", "|---|--:|---|", "| 柔佛 | 820 | [c1] |", "| 槟城 | 500 | [c2] |", "",
    "1. 先看 `orders.csv` [c1]", "2. 再核对", "", "```sql", "SELECT sum(qty) FROM orders", "```", "", "详见 [部署文档](https://mirabase.io/docs/deploy)。", "", "完。",
  ].join("\n")
  let previousBlocks = 0
  for (let end = 1; end <= answer.length; end += 1) {
    const out = html(answer.slice(0, end), { streaming: true })
    assert.ok(!/<p>\|/u.test(out), `no table row rendered as a paragraph at ${String(end)}`)
    assert.ok(!out.includes("**"), `no bare ** at ${String(end)}`)
    assert.ok(!/\[c\d*(?:<|$)/u.test(out), `no half citation at ${String(end)}`)
    assert.ok(!out.includes("|---"), `no table delimiter as text at ${String(end)}`)
    assert.ok(!out.includes("]("), `no half link at ${String(end)}`)
    // 已经画出来的块不会消失（只往后长）。
    const blocks = (out.match(/<(h3|h4|p|table|ol|pre)[ >]/gu) ?? []).length
    assert.ok(blocks >= previousBlocks - 1, `blocks do not collapse at ${String(end)}`)
    previousBlocks = Math.max(previousBlocks, blocks)
  }
  const done = html(answer)
  assert.ok(done.includes("<table class=\"md-table\">") && done.includes("<pre class=\"md-pre\" tabindex=\"0\" data-lang=\"sql\">"))
})

test("命中原文：Markdown 照画，关键词在文字节点里标出来，表格和代码里也标", () => {
  const out = html("## 发布日期\n\n新版本 **周五** 发布。\n\n| 版本 | 发布 |\n|---|---|\n| v2 | 周五 |\n\n`周五上线`", { renderCite: undefined, terms: ["周五"], className: "md-compact" })
  assert.match(out, /^<div class="md md-compact">/u)
  assert.match(out, /<strong><mark>周五<\/mark><\/strong>/u)
  assert.match(out, /<td><mark>周五<\/mark><\/td>/u)
  assert.match(out, /<code class="md-code"><mark>周五<\/mark>上线<\/code>/u)
  // 标签样子的关键词不会变成元素。
  assert.ok(html("<b>x</b>", { terms: ["<b>"] }).includes("<mark>&lt;b&gt;</mark>"))
})

test("安全：源文里的 HTML 只当文字", () => {
  const vectors = [
    "<script>alert(1)</script>",
    "前 <img src=x onerror=alert(1)> 后",
    "<iframe src=\"https://evil.example\"></iframe>",
    "<a href=\"javascript:alert(1)\">点我</a>",
    "<div onclick=\"alert(1)\">块</div>",
    "<svg><script>alert(1)</script></svg>",
    "<style>body{display:none}</style>",
  ]
  for (const vector of vectors) {
    const out = html(vector)
    assert.ok(!/<(script|img|iframe|svg|style|div)\b/iu.test(out.replace(/^<div class="md">/u, "").replace(/<\/div>$/u, "")), `no element from ${vector}`)
    assert.ok(out.includes("&lt;"), `the tag is visible text in ${vector}`)
  }
  assert.equal(decodeEntities("A &amp; B &lt;i&gt; &#x41; &#65; &bogus; &#0;"), "A & B <i> A A &bogus; �")
  assert.match(html("A &amp; B &lt;script&gt;"), /<p>A &amp; B &lt;script&gt;<\/p>/u)
})

test("安全：链接只认 http、https、mailto，带 noopener noreferrer nofollow 并在新窗口打开", () => {
  const blocked = [
    "[x](javascript:alert(1))",
    "[x](JAVASCRIPT:alert(1))",
    "[x](javascript&#58;alert(1))",
    "[x](&#106;avascript:alert(1))",
    "[x](<java\tscript:alert(1)>)",
    "[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
    "[x](vbscript:msgbox(1))",
    "[x](file:///etc/passwd)",
    "[x](//evil.example/a)",
    "[x](/relative)",
    "[x](#anchor)",
    "<javascript:alert(1)>",
    "[x][r]\n\n[r]: javascript:alert(1)",
    "[x](blob:https://example.com/uuid)",
  ]
  for (const vector of blocked) {
    const out = html(vector)
    assert.ok(!out.includes("<a "), `no link for ${vector}`)
    assert.ok(!/href=/iu.test(out), `no href for ${vector}`)
  }
  for (const [vector, href] of [
    ["[x](https://example.com/a?b=1)", "https://example.com/a?b=1"],
    ["[x](http://example.com)", "http://example.com/"],
    ["[mail](mailto:team@example.com)", "mailto:team@example.com"],
    ["见 https://example.com/x 和 www.example.com", "https://example.com/x"],
  ] as const) {
    const out = html(vector)
    assert.ok(out.includes(`href="${href}"`), `${vector} keeps ${href}`)
    for (const anchor of out.match(/<a [^>]*>/gu) ?? []) {
      assert.match(anchor, /target="_blank"/u)
      assert.match(anchor, /rel="noopener noreferrer nofollow"/u)
      assert.match(anchor, /href="(https?:|mailto:)/u)
    }
  }
  assert.equal(safeHref(" https://example.com "), "https://example.com/")
  assert.equal(safeHref("java\nscript:alert(1)"), undefined)
  assert.equal(safeHref("data:image/png;base64,AAAA"), undefined)
})

test("安全：图片不加载，画成链接或替代文字", () => {
  const remote = html("![架构图](https://evil.example/track.png \"t\")")
  assert.ok(!/<img\b/iu.test(remote))
  assert.match(remote, /<a href="https:\/\/evil.example\/track.png" target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" class="md-link md-image" title="https:\/\/evil.example\/track.png">架构图<\/a>/u)
  for (const vector of ["![x](javascript:alert(1))", "![x](data:image/svg+xml;base64,PHN2Zz4=)", "![x](/local.png)"]) {
    const out = html(vector)
    assert.ok(!/<img\b|<a /iu.test(out), vector)
    assert.ok(out.includes("<p>x</p>"), `alt text stays for ${vector}`)
  }
  assert.ok(!/<img\b/iu.test(html("[![x](https://evil.example/a.png)](https://example.com)")))
})

test("渲染器和测试台不拼 HTML 字符串", () => {
  for (const file of ["src/observe/Markdown.tsx", "src/observe/markdown-model.ts", "src/pages/Context.tsx", "src/pages/context/PromptPane.tsx"]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
    assert.ok(!source.includes("dangerouslySetInnerHTML"), file)
    assert.ok(!/\binnerHTML\b/u.test(source), file)
  }
})

test("a task item is its box and its text: the marker is not written out", () => {
  const [tight] = parseMarkdown("- [x] Read timeout of 8 seconds\n- [ ] Next **step**")
  assert.deepEqual(tight, {
    kind: "list", ordered: false, start: 1,
    items: [
      { checked: true, children: [{ kind: "plain", children: [{ kind: "text", text: "Read timeout of 8 seconds" }] }] },
      { checked: false, children: [{ kind: "plain", children: [{ kind: "text", text: "Next " }, { kind: "strong", children: [{ kind: "text", text: "step" }] }] }] },
    ],
  })
  const html = renderToStaticMarkup(createElement(Markdown, { text: "- [x] Done\n\n  More\n- [ ] Open" }))
  assert.ok(!html.includes("[x]") && !html.includes("[ ]"), html)
  assert.equal((html.match(/type="checkbox"/gu) ?? []).length, 2)
})
