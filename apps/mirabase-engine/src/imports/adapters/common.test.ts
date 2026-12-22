import { expect, test } from "vitest"

import { decodeHtml, htmlAttributes } from "./common.js"

test("the text and attributes of an imported page are decoded once, as a browser shows them", () => {
  expect(decodeHtml(" <b>1 &lt; 2</b><br/>&quot;it&#39;s&quot;&nbsp;R&amp;D ")).toBe(`1 < 2\n"it's" R&D`)
  expect(decodeHtml("write &amp;lt;b&amp;gt; and &amp;quot;")).toBe("write &lt;b&gt; and &quot;")
  expect(htmlAttributes(`<a TITLE="&amp;lt;b&amp;gt;" href='/?a=1&amp;b=2'>`)).toEqual({ title: "&lt;b&gt;", href: "/?a=1&b=2" })
})
