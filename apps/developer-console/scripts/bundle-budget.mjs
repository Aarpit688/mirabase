#!/usr/bin/env node
// Checks that the script the console's first screen needs stays within its budget.
//
//   node scripts/bundle-budget.mjs [dist-dir] [--json]      (from apps/developer-console/, after a build)
//
// The first screen (sign-in on Mirabase Cloud, the page the address names in `mirabase web`) loads the entry chunk of
// index.html and every chunk it imports statically; pages, the Source chain drawer, the graph and the Markdown renderer
// are dynamic imports (`React.lazy` in `App.tsx` and the edition) and are read when first drawn. This script follows
// the static imports from the page's entry, adds up the bytes, and fails when they pass the budget. It also prints the
// largest dynamic chunks, so a page that grows is visible in the log.
//
// What the budget is made of today (both editions): React DOM (about 200 kB) and the console's strings in English
// (about 150 kB) are most of it; the shell (sidebar, palette, API client) is the rest. The other languages are a lazy
// chunk each, read when the console is first shown in them (src/locales/README.md). Raise the budget only for
// something the first screen cannot do without; anything else belongs in a lazy chunk.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

/**
 * Bytes of the first screen's script: all of it minified (`raw`) and gzip-compressed as a server sends it (`gzip`), and
 * the entry chunk alone (`entry`, the chunk index.html names; the rest is the chunk it shares with the pages).
 */
export const BUDGET = { raw: 640_000, gzip: 205_000, entry: 300_000 }

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const dist = resolve(root, args.find((arg) => !arg.startsWith('--')) ?? 'dist')

/** The chunks a module imports statically: `import … from "./x.js"` and `import "./x.js"`, not `import("./x.js")`. */
export function staticImports(code) {
  const found = new Set()
  for (const match of code.matchAll(/(?:^|[;\s}])import\s*(?:[\w$*{}\s,]+?\s*from\s*)?["'](\.{1,2}\/[^"']+\.js)["']/gu)) found.add(match[1])
  // Rolldown and Rollup write `export … from "./x.js"` for re-exports.
  for (const match of code.matchAll(/(?:^|[;\s}])export\s*[\w$*{}\s,]*?\s*from\s*["'](\.{1,2}\/[^"']+\.js)["']/gu)) found.add(match[1])
  return [...found]
}

/** The entry chunk the page loads, and the chunks it preloads, as paths relative to `dist`. */
export function pageEntries(html) {
  const scripts = [...html.matchAll(/<script[^>]*type="module"[^>]*src="\/?([^"]+\.js)"/gu)].map((match) => match[1])
  const preloads = [...html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="\/?([^"]+\.js)"/gu)].map((match) => match[1])
  return [...new Set([...scripts, ...preloads])]
}

/** Every chunk the first screen needs: the page's entries and, transitively, what they import statically. */
export function initialChunks(dir) {
  const html = readFileSync(join(dir, 'index.html'), 'utf8')
  const queue = pageEntries(html)
  if (queue.length === 0) throw new Error(`${dir}/index.html loads no module script`)
  const seen = new Set()
  while (queue.length > 0) {
    const file = queue.shift()
    if (seen.has(file)) continue
    seen.add(file)
    const code = readFileSync(join(dir, file), 'utf8')
    for (const relative of staticImports(code)) queue.push(join(dirname(file), relative))
  }
  return [...seen]
}

const sizeOf = (dir, file) => {
  const bytes = readFileSync(join(dir, file))
  return { file, raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!statSync(join(dist, 'index.html'), { throwIfNoEntry: false })) {
    console.error(`bundle-budget: ${dist}/index.html is missing; build the console first (npm run build or npm run build:local)`)
    process.exit(1)
  }
  const initial = initialChunks(dist).map((file) => sizeOf(dist, file))
  const total = initial.reduce((sum, chunk) => ({ raw: sum.raw + chunk.raw, gzip: sum.gzip + chunk.gzip }), { raw: 0, gzip: 0 })
  const lazy = readdirSync(join(dist, 'assets')).filter((name) => name.endsWith('.js'))
    .map((name) => `assets/${name}`).filter((file) => !initial.some((chunk) => chunk.file === file))
    .map((file) => sizeOf(dist, file)).sort((a, b) => b.raw - a.raw)
  const entry = initial[0]
  const over = total.raw > BUDGET.raw || total.gzip > BUDGET.gzip || (entry?.raw ?? 0) > BUDGET.entry
  if (args.includes('--json')) {
    console.log(JSON.stringify({ dist, budget: BUDGET, initial: { ...total, chunks: initial }, lazy }, null, 2))
  } else {
    const kb = (bytes) => `${(bytes / 1000).toFixed(1)} kB`
    console.log(`bundle-budget: first screen ${kb(total.raw)} (gzip ${kb(total.gzip)}) in ${String(initial.length)} chunks, entry ${kb(entry?.raw ?? 0)}; budget ${kb(BUDGET.raw)} (gzip ${kb(BUDGET.gzip)}), entry ${kb(BUDGET.entry)}`)
    for (const chunk of initial) console.log(`  initial ${chunk.file.padEnd(48)} ${kb(chunk.raw).padStart(10)} ${kb(chunk.gzip).padStart(10)}`)
    for (const chunk of lazy.slice(0, 8)) console.log(`  lazy    ${chunk.file.padEnd(48)} ${kb(chunk.raw).padStart(10)} ${kb(chunk.gzip).padStart(10)}`)
  }
  if (over) {
    console.error(`bundle-budget: the first screen's script is over its budget. Read the page, drawer or library that grew with React.lazy and import(), or raise BUDGET in ${fileURLToPath(import.meta.url)} with the reason.`)
    process.exit(1)
  }
}
