// The shared helpers every page leans on: one purpose line and docs link per page, one way to
// write dates, one vocabulary for processing and binary storage units.
import assert from "node:assert/strict"
import test from "node:test"

import { translator, type MessageKey } from "./i18n.ts"
import { canReprocess, canReprocessCode, failureLead, failureReasonText, fileStateOf, processingSummaryText } from "./processing.ts"
import { ALIASES, knownRoute, routeEntry, routeOf, ROUTES } from "./routes.ts"
import { formatBytes } from "./snippets.ts"
import { AGE_DAYS_MAX, formatAge, formatDate, formatDateTime, formatLogTime, formatMonth, formatShortDate, formatTimestamp, formatUtcDay } from "./time.ts"

const en = translator("en")
const zh = translator("zh")

/** The developer docs pages on mirabase.io a console page may link to. */
const DOCS = new Set(["/concepts", "/concepts#knowledge", "/quickstart", "/files", "/memory", "/retrieval", "/agents", "/authentication", "/permissions", "/conventions", "/errors", "/processing"])

test("every page has a one-line purpose in both languages and, where its docs are published, a docs page", () => {
  for (const route of ROUTES) {
    const entry = routeEntry(route.path)
    for (const t of [en, zh]) {
      const line = t(entry.purpose)
      assert.notEqual(line, entry.purpose, `${route.path}: ${entry.purpose} has text`)
      assert.ok(line.length > 8 && !line.includes("\n"), `${route.path}: one line`)
      assert.match(line, /[.。]$/u, `${route.path}: a sentence`)
    }
    if (entry.docs !== undefined) assert.ok(DOCS.has(entry.docs), `${route.path}: ${entry.docs}`)
    assert.ok(entry.keywords.length > 0, `${route.path}: keywords`)
  }
  assert.equal(routeEntry("/billing").docs, undefined, "Billing's docs page is not published")
})

test("addresses: a page, an alias, or no page at all (not the Overview in its place)", () => {
  assert.equal(knownRoute("/agents"), "/agents")
  assert.equal(knownRoute("/agents/"), "/agents")
  assert.equal(knownRoute("/playground"), ALIASES["/playground"])
  assert.equal(knownRoute("/nope"), undefined)
  assert.equal(knownRoute("/"), "/")
  assert.equal(routeOf("/nope"), "/")
})

test("dates: one style, 24-hour, the year only when it is not this year, seconds and zone in the tooltip", () => {
  const now = new Date(2026, 11, 17, 13, 3, 35)
  const earlier = new Date(2026, 10, 19, 16, 12, 5)
  assert.equal(formatDate(earlier, "en"), "Nov 19, 2026")
  assert.equal(formatDate(earlier, "zh"), "2026年11月19日")
  assert.equal(formatDateTime(earlier, "en", now), "Nov 19, 16:12")
  assert.equal(formatDateTime(new Date(2025, 0, 2, 9, 5), "en", now), "Jan 2, 2025, 09:05")
  assert.equal(formatLogTime(new Date(2026, 11, 17, 9, 4, 3), "en", now), "09:04:03")
  assert.equal(formatLogTime(earlier, "en", now), "Nov 19, 16:12:05")
  assert.match(formatTimestamp(earlier, "en"), /^Nov 19, 2026, 16:12:05 \S+/u)
  // The zone comes last in both languages (zh-CN's own pattern puts it before the time).
  assert.match(formatTimestamp(earlier, "zh"), /^2026年11月19日 16:12:05 \S+$/u)
  assert.doesNotMatch(formatTimestamp(earlier, "en"), /GMT\S* \d/u)
  assert.equal(formatUtcDay("2026-12-17", "en"), "Dec 17")
  assert.equal(formatUtcDay("2026-12-17", "zh"), "12月17日")
  assert.equal(formatMonth("2026-12", "en"), "December 2026")
  assert.equal(formatShortDate(earlier, "en", now), "Nov 19")
  assert.equal(formatShortDate(earlier, "zh", now), "11月19日")
  assert.equal(formatShortDate(new Date(2025, 0, 2), "en", now), "Jan 2, 2025")
})

test("ages are written in full, and after 60 days they are a date", () => {
  const now = new Date(2026, 11, 17, 12, 0, 0)
  const ago = (ms: number) => new Date(now.getTime() - ms)
  assert.equal(formatAge(ago(20_000), "en", en, now), "Less than a minute ago")
  assert.equal(formatAge(ago(3 * 60_000), "en", en, now), "3 minutes ago")
  assert.equal(formatAge(ago(60 * 60_000), "en", en, now), "1 hour ago")
  assert.equal(formatAge(ago(2 * 86_400_000), "en", en, now), "2 days ago")
  assert.equal(formatAge(ago(34 * 86_400_000), "zh", zh, now), "34 天前")
  assert.equal(formatAge(ago((AGE_DAYS_MAX + 1) * 86_400_000), "en", en, now), formatDate(ago((AGE_DAYS_MAX + 1) * 86_400_000), "en"))
})

test("processing: one state per file, a summary line in a fixed order, failure sentences without the code", () => {
  assert.equal(fileStateOf({ stage: "extracting" }), "parsing")
  assert.equal(fileStateOf({ stage: "memories" }), "searchable")
  assert.equal(fileStateOf({ bucket: "processing" }), "parsing")
  assert.equal(fileStateOf({ entry: "indexed" }), "ready")
  assert.equal(fileStateOf({ entry: "readable" }), "parsing")
  const counts = { queued: 0, processing: 2, searchable: 2, ready: 99, failed: 1 }
  const line = processingSummaryText(counts, "en")
  assert.equal(line.text, "104 files: 99 ready · 2 searchable · 2 parsing · 1 failed")
  assert.deepEqual(line.segments.map((segment) => segment.state), ["ready", "searchable", "parsing", "failed"])
  assert.equal(processingSummaryText(counts, "zh").text, "共 104 个文件：已就绪 99 · 可搜索 2 · 解析中 2 · 失败 1")
  assert.equal(processingSummaryText({ ...counts, processing: 0, searchable: 0, failed: 0, ready: 104 }, "en").text, "104 files ready")
  assert.equal(processingSummaryText({ ...counts, processing: 0, searchable: 0, failed: 0, ready: 104 }, "zh").text, "104 个文件已就绪")
  assert.match(processingSummaryText(counts, "en", { noun: "sources" }).text, /^104 sources: /u)
  assert.equal(failureReasonText("no_chunks", "en"), en("failure.no_chunks" as MessageKey))
  assert.equal(failureReasonText("something_new", "en"), "Processing failed.")
  assert.equal(failureReasonText(undefined, "zh"), "处理失败。")
  assert.doesNotMatch(failureReasonText("no_chunks", "en"), /no_chunks/u)
})

test("reprocessing is offered where a second try can help", () => {
  for (const code of ["extraction_timeout", "url_fetch_failed", "not_configured", "embedding_unavailable", "indexing_interrupted", "internal_error", "something_new"]) assert.equal(canReprocess(code), true, code)
  for (const code of ["document_too_large", "upload_type_mismatch", "unsupported_input", "no_chunks", "url_no_readable_content"]) assert.equal(canReprocessCode(code), false, code)
  assert.equal(canReprocess(undefined, "failed"), true, "the entry-based form is unchanged")
})

test("a failed file says what still works: found by its words, unknown, or not at all", () => {
  assert.equal(failureLead("embedding_unavailable", true), "detail.indexFailedWords")
  assert.equal(failureLead("embedding_unavailable", false), "detail.indexFailed")
  assert.equal(failureLead("indexing_interrupted"), "detail.indexFailed")
  assert.equal(failureLead("no_chunks"), undefined)
  assert.equal(failureLead("no_chunks", true), undefined)
  assert.equal(failureLead(undefined), undefined)
  assert.match(failureReasonText("embedding_unavailable", "en"), /embedding service/u)
})

test("storage is written in binary units", () => {
  assert.equal(formatBytes(1023, "en"), "1023 B")
  assert.equal(formatBytes(1536, "en"), "1.5 KiB")
  assert.equal(formatBytes(5 * 1024 ** 2, "en"), "5.0 MiB")
  assert.equal(formatBytes(1024 ** 3, "en"), "1.0 GiB")
  assert.equal(formatBytes(1023 * 1024, "en"), "1023 KiB", "no grouping")
  assert.equal(formatBytes(1536, "zh"), "1.5 KiB")
  assert.equal(formatBytes(1536, "es"), "1,5 KiB", "Spanish writes the decimal mark as a comma")
})
