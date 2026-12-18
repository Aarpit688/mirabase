import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, expect, test } from "vitest"

import type { ParserAdapters } from "@mirabase/document-parsing"
import { countContextTokens } from "../adapters/context-tokenizer.js"
import { createHashEmbedder } from "../adapters/embedding.js"
import { createNoopAnswerProvider } from "../adapters/llm.js"
import { createNoopReranker } from "../adapters/rerank.js"
import { KNOWLEDGE_APPEND_AUTHORIZATION } from "../authority/tier-policy.js"
import { createEntry, updateEntry } from "../entries/entries.js"
import { storeBlobBytes } from "../entries/l0.js"
import type { Engine } from "../engine.js"
import { createEngine } from "../engine.js"
import { useHostedPortsForTest, type HostedPorts, type IndexedTextRecord } from "../hosted-seam/ports.js"
import { processUntilIdle } from "../ingest.js"

// Index metering through a real index commit: with prepaid tokens on, every index commit tells the billing port what
// text it put in the index, inside the commit; with them off, nothing is counted and no port is needed.

function parsers(): ParserAdapters {
  return {
    parseText: (text) => Promise.resolve({ content: text, format: "text" }),
    parseUrl: (url) => Promise.resolve({ title: "URL", content: url, format: "markdown" }),
    parseImage: () => Promise.resolve({ content: "image", format: "text" }),
    parsePdf: () => Promise.resolve({ content: "pdf", format: "text" }),
    parseAudio: () => Promise.reject(new Error("audio unavailable")),
    parseRecord: (fields) => Promise.resolve({ content: JSON.stringify(fields), format: "text" }),
    parseEvent: (name) => Promise.resolve({ title: name, content: name, format: "text" }),
  }
}

let root: string | undefined
let engine: Engine | undefined
let restorePorts: (() => void) | undefined

afterEach(async () => {
  restorePorts?.()
  restorePorts = undefined
  await engine?.db.close()
  if (root !== undefined) rmSync(root, { recursive: true, force: true })
  engine = undefined
  root = undefined
})

async function start(billing: "on" | "off"): Promise<void> {
  root = mkdtempSync(join(tmpdir(), "mirabase-index-metering-"))
  engine = await createEngine(
    {
      l0Dir: join(root, "l0"),
      env: { MIRABASE_AUTO_SUMMARIZE: "off", MIRABASE_AUTO_CLASSIFY: "off", MIRABASE_DEVELOPER_BILLING: billing },
    },
    {
      parsers: parsers(),
      embedder: createHashEmbedder(),
      reranker: createNoopReranker(),
      answerer: createNoopAnswerProvider(),
      snapshotter: {
        fetchPageHtml: () => Promise.resolve("<html></html>"),
        downloadImage: () => Promise.resolve(undefined),
      },
    },
  )
}

/** Ports whose only billing member that may be reached is `recordIndexedText`; it records what it was told. */
function recordingPorts(record: (input: IndexedTextRecord, inTransaction: boolean) => Promise<void>): HostedPorts {
  const unexpected = (name: string) => () => { throw new Error(`${name} was not expected on this path`) }
  const billing = new Proxy({} as HostedPorts["billing"], {
    get: (_target, name) => name === "recordIndexedText"
      ? async (tx: { query: unknown }, input: IndexedTextRecord) => { await record(input, typeof tx.query === "function") }
      : unexpected(`billing.${String(name)}`),
  })
  return new Proxy({ billing } as HostedPorts, {
    get: (target, name) => name === "billing" ? target.billing : undefined,
  })
}

/** Each paragraph exceeds the chunker's target length, so each is one chunk and editing a paragraph changes one chunk. */
function paragraphs(count: number, changed?: number): string {
  return Array.from({ length: count }, (_, index) =>
    `${index === changed ? "Edited. " : ""}Paragraph ${index + 1}. ${"This paragraph describes one concrete thing in full sentences. ".repeat(30)}`,
  ).join("\n\n")
}

async function write(content: string, key: string): Promise<string> {
  const receipt = await createEntry(
    engine!,
    {
      input: { kind: "content", content },
      source: { source_type: "note", tier: "knowledge" },
      options: { dedupe: false },
      idempotency_key: key,
    },
    KNOWLEDGE_APPEND_AUTHORIZATION,
  )
  return receipt.entry_id
}

async function writeFile(bytes: Uint8Array, key: string): Promise<string> {
  const fileId = await storeBlobBytes(engine!.l0, bytes, "text/plain", "same.txt")
  const receipt = await createEntry(
    engine!,
    {
      input: { kind: "file", file_id: fileId },
      source: { source_type: "note", tier: "knowledge" },
      options: { dedupe: false },
      idempotency_key: key,
    },
    KNOWLEDGE_APPEND_AUTHORIZATION,
  )
  return receipt.entry_id
}

async function rewrite(entryId: string, content: string): Promise<string> {
  const current = await engine!.db.query<{ latest_version_id: string }>("SELECT latest_version_id FROM entries WHERE id = $1", [entryId])
  const receipt = await updateEntry(
    engine!,
    entryId,
    {
      operation: "replace",
      base_version_id: current.rows[0]!.latest_version_id,
      input: { kind: "content", content },
      source: { source_type: "note", tier: "knowledge" },
    },
    KNOWLEDGE_APPEND_AUTHORIZATION,
  )
  if (receipt === undefined) throw new Error("update produced no receipt")
  return receipt.version_id
}

async function documentText(versionId: string): Promise<string> {
  const rows = await engine!.db.query<{ content: string }>("SELECT content FROM documents WHERE version_id = $1", [versionId])
  return rows.rows[0]!.content
}

async function currentVersion(entryId: string): Promise<string> {
  const rows = await engine!.db.query<{ current_version_id: string }>("SELECT current_version_id FROM entries WHERE id = $1", [entryId])
  return rows.rows[0]!.current_version_id
}

test("with prepaid tokens on, each index commit records its text and what it carried over", async () => {
  await start("on")
  const recorded: { readonly input: IndexedTextRecord; readonly inTransaction: boolean }[] = []
  restorePorts = useHostedPortsForTest(recordingPorts(async (input, inTransaction) => { recorded.push({ input, inTransaction }) }))

  const entryId = await write(paragraphs(4), "meter-1")
  await processUntilIdle(engine!)
  const first = await currentVersion(entryId)
  expect(recorded).toHaveLength(1)
  expect(recorded[0]).toEqual({
    inTransaction: true,
    input: {
      tenant: expect.any(String), entryId, versionId: first, textTokens: countContextTokens(await documentText(first)),
      carried: { textTokens: 0, fromSameEntry: false, fromVersionIds: [] },
    },
  })

  // A new version with one paragraph changed: most of its text is carried over from the previous version.
  const second = await rewrite(entryId, paragraphs(4, 2))
  await processUntilIdle(engine!)
  expect(recorded).toHaveLength(2)
  const edited = recorded[1]!.input
  expect(edited.versionId).toBe(second)
  expect(edited.textTokens).toBe(countContextTokens(await documentText(second)))
  expect(edited.carried.fromSameEntry).toBe(true)
  expect(edited.carried.textTokens).toBeGreaterThan(0)
  expect(edited.carried.textTokens).toBeLessThan(edited.textTokens)

  // A file with the same bytes as one already indexed: everything is carried over from that file's version.
  const bytes = new TextEncoder().encode(paragraphs(3))
  const originalId = await writeFile(bytes, "meter-file-1")
  await processUntilIdle(engine!)
  const original = await currentVersion(originalId)
  expect(recorded[2]!.input.carried.textTokens).toBe(0)
  const copyId = await writeFile(bytes, "meter-file-2")
  await processUntilIdle(engine!)
  const copy = recorded[3]!.input
  expect(copy.entryId).toBe(copyId)
  expect(copy.carried).toEqual({ textTokens: copy.textTokens, fromSameEntry: false, fromVersionIds: [original] })
})

test("a meter that refuses rolls the index commit back", async () => {
  await start("on")
  restorePorts = useHostedPortsForTest(recordingPorts(() => Promise.reject(new Error("meter unavailable"))))
  const entryId = await write(paragraphs(2), "meter-3")
  await processUntilIdle(engine!)
  const chunks = await engine!.db.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM chunks c JOIN versions v ON v.id = c.version_id WHERE v.entry_id = $1",
    [entryId],
  )
  expect(chunks.rows[0]?.count).toBe(0)
  const entry = await engine!.db.query<{ current_version_id: string | null }>("SELECT current_version_id FROM entries WHERE id = $1", [entryId])
  expect(entry.rows[0]?.current_version_id ?? null).toBeNull()
})

test("with prepaid tokens off, nothing is metered and no port is needed", async () => {
  await start("off")
  restorePorts = useHostedPortsForTest(undefined)
  const entryId = await write(paragraphs(2), "meter-4")
  await processUntilIdle(engine!)
  expect(await currentVersion(entryId)).toEqual(expect.any(String))
})
