import { afterAll, expect, test } from "vitest"

import { configureExtraction } from "../adapters/extraction.js"
import { extractReadableArticle } from "../adapters/snapshot-article.js"
import { DEFAULT_SNAPSHOT_LIMITS, type SnapshotTransport } from "../adapters/snapshot.js"
import { extractUrlSnapshot, resolveDomAnchor } from "./url-snapshot.js"

afterAll(async () => { await configureExtraction(undefined) })

test("reading a snapshot decodes HTML entities exactly once, including its citation title", () => {
  const article = extractReadableArticle("<title>&amp;lt;tag&amp;gt;</title><article>&lt;tag&gt; &amp;#39; &quot; &#39; &amp;amp;</article>")
  expect(article.title).toBe("&lt;tag&gt;")
  expect(article.text).toBe(`<tag> &#39; " ' &amp;`)
})

test("a snapshot's text reads the page's entities once, as a browser shows them", async () => {
  const page = "<article><p>a &lt; b &gt; c, Say &quot;hi&quot;, it&#39;s AT&amp;T, code: &amp;lt;tag&amp;gt;</p></article>"
  const transport: SnapshotTransport = {
    limits: DEFAULT_SNAPSHOT_LIMITS,
    validateUrl: (url) => Promise.resolve(new URL(url)),
    request: ({ url }) => Promise.resolve({
      url, status: 200, headers: { "content-type": "text/html" }, body: new TextEncoder().encode(page),
    }),
  }
  const snapshot = await extractUrlSnapshot("https://example.org/", { transport })
  expect(snapshot.text).toBe(`a < b > c, Say "hi", it's AT&T, code: &lt;tag&gt;`)
})

test("snapshot rendering keeps the selected article and its version-bound anchor after isolated extraction", async () => {
  const page = "<title>Release &amp; dates</title><body>Outside<article><p>更新</p><style>hidden</style></article></body>"
  const transport: SnapshotTransport = {
    limits: DEFAULT_SNAPSHOT_LIMITS,
    validateUrl: (url) => Promise.resolve(new URL(url)),
    request: ({ url }) => Promise.resolve({
      url, status: 200, headers: { "content-type": "text/html" }, body: new TextEncoder().encode(page),
    }),
  }
  const snapshot = await extractUrlSnapshot("https://example.org/", { transport })
  expect(snapshot.title).toBe("Release & dates")
  expect(snapshot.text).toBe("更新")
  expect(snapshot.html).toContain("<title>Release &amp; dates</title>")
  expect(resolveDomAnchor(snapshot, snapshot.anchor)).toContain("<p>更新</p>")
  expect(resolveDomAnchor(snapshot, { ...snapshot.anchor, snapshot_hash: "different" })).toBeUndefined()
})
