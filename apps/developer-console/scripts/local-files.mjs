#!/usr/bin/env node
// The files of the local edition: what `vite build --mode selfhost` reaches from src/main.tsx, the tests that stay
// inside that set, and the project files around them.
//
//   node scripts/local-files.mjs            print the list, one path per line (relative to this package)
//   node scripts/local-files.mjs --check    fail when the local edition reaches a file of the account system
//
// The console has two editions in one source tree (src/edition/types.ts). Shared code imports `#edition`; here it
// resolves to src/edition/local.tsx, as the `mirabase-local` condition of package.json does. A file only the hosted
// edition reaches is not in this list, so it is not in the local bundle and not in the open-source tree, which is made
// from this list.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ENTRY = 'src/main.tsx'
const EDITION = 'src/edition/local.tsx'
/** Project files that are not reached by an import. */
const PROJECT = ['index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.local.json', 'vite.config.ts', 'scripts/local-files.mjs', 'scripts/check-installer-pin.mjs']
/** Files of the hosted console's static host in public/: its header and redirect rules and the sign-in picture. */
const HOSTED_PUBLIC = new Set(['public/_headers', 'public/_redirects', 'public/signin-art.webp'])
/** A test file that holds this text is a test of the hosted edition and is not part of the local one. */
const HOSTED_TEST_MARK = '@edition hosted'
/**
 * What belongs to the account system of Mirabase Cloud, by file name. The local edition must reach none of these:
 * `--check` (and the test that runs it) fails when an import makes one of them part of it.
 */
const ACCOUNT_SYSTEM = [
  /^src\/edition\/hosted\.tsx$/u,
  /^src\/pages\/(?:Login|ReviewerLogin|Invite|Terms|Team|Billing|BillingControls|TokenUsage|Connections|Consent|Onboarding)\.tsx$/u,
  /^src\/(?:turnstile\.tsx|invite\.ts|consent\.ts|first-touch\.ts|signed-in-marker\.ts|api-origin\.ts|usage-control\.ts)$/u,
  /^src\/team-[a-z-]+\.ts$/u,
  /^src\/demo(?:-[a-z]+)?\.ts$/u,
]

/** Module specifiers of one source file: static and dynamic imports, re-exports, and `new URL("./x", import.meta.url)`. */
function specifiers(text) {
  const found = new Set()
  const patterns = [
    /\bfrom\s*["']([^"']+)["']/gu,
    /\bimport\s*["']([^"']+)["']/gu,
    /\bimport\(\s*["']([^"']+)["']\s*\)/gu,
    /new URL\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url\s*\)/gu,
  ]
  for (const pattern of patterns) for (const match of text.matchAll(pattern)) found.add(match[1])
  return [...found]
}

/** Files a stylesheet names with a relative `url(...)` or `@import`. */
function styleReferences(text) {
  return [
    ...[...text.matchAll(/url\(\s*["']?(\.{1,2}\/[^"')]+)["']?\s*\)/gu)].map((match) => match[1]),
    ...[...text.matchAll(/@import\s+["'](\.{1,2}\/[^"']+)["']/gu)].map((match) => match[1]),
  ]
}

function walk(root, dir = '') {
  return readdirSync(join(root, dir)).sort().flatMap((name) => {
    const path = posix.join(dir, name)
    return statSync(join(root, path)).isDirectory() ? walk(root, path) : [path]
  })
}

/**
 * Returns `{ files, tests, droppedTests, accountSystem }` for the console package at `root`: every path relative to it.
 * `accountSystem` lists files of the account system the local edition reaches (empty when the seam holds).
 */
export function localFiles(root) {
  const reached = new Set()
  const resolveFrom = (file, specifier) => {
    if (specifier === '#edition') return EDITION
    if (!specifier.startsWith('.')) return undefined
    const path = posix.normalize(posix.join(posix.dirname(file), specifier.replace(/[?#].*$/u, '')))
    // A file outside this package (the repository's docs/agent-guide.json, say) is not one of its files.
    if (path.startsWith('../')) return undefined
    return existsSync(join(root, path)) && statSync(join(root, path)).isFile() ? path : undefined
  }
  const visit = (file) => {
    if (reached.has(file)) return
    reached.add(file)
    if (!/\.(?:tsx?|mjs|css)$/u.test(file)) return
    const text = readFileSync(join(root, file), 'utf8')
    const names = file.endsWith('.css') ? styleReferences(text) : specifiers(text)
    for (const name of names) {
      const target = resolveFrom(file, name)
      if (target !== undefined) visit(target)
    }
  }
  visit(ENTRY)

  // A test stays when every file of this package it names (an import, or a path it reads or loads) is reached.
  const tests = []
  const droppedTests = []
  for (const test of walk(root, 'src').filter((path) => path.endsWith('.test.ts'))) {
    const text = readFileSync(join(root, test), 'utf8')
    const named = new Set()
    for (const name of specifiers(text)) {
      const target = resolveFrom(test, name)
      if (target !== undefined) named.add(target)
    }
    // Paths in strings: `ssrLoadModule("/src/pages/Agents.tsx")`, `readFileSync(new URL("./styles.css", …))`.
    for (const match of text.matchAll(/["'`](\/src\/[^"'`\s]+|\.{1,2}\/[^"'`\s]+)["'`]/gu)) {
      const path = match[1].startsWith('/src/') ? match[1].slice(1) : posix.normalize(posix.join(posix.dirname(test), match[1]))
      if (existsSync(join(root, path)) && statSync(join(root, path)).isFile()) named.add(path)
    }
    const outside = [...named].filter((path) => !reached.has(path) && !PROJECT.includes(path) && !path.endsWith('.test.ts')).sort()
    // A test of what only the hosted edition draws (the sign-out button, say) says so with this mark.
    if (text.includes(HOSTED_TEST_MARK)) droppedTests.push([test, ['marked as a test of the hosted edition']])
    else if (outside.length === 0) tests.push(test)
    else droppedTests.push([test, outside])
  }

  const publicFiles = existsSync(join(root, 'public')) ? walk(root, 'public').filter((path) => !HOSTED_PUBLIC.has(path)) : []
  const files = [...new Set([...PROJECT.filter((path) => existsSync(join(root, path))), ...reached, ...tests, ...publicFiles])].sort()
  const accountSystem = [...reached].filter((path) => ACCOUNT_SYSTEM.some((pattern) => pattern.test(path))).sort()
  return { files, tests, droppedTests, accountSystem }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const result = localFiles(root)
  if (process.argv.includes('--check')) {
    if (result.accountSystem.length > 0) {
      console.error(`The local edition reaches files of the account system:\n${result.accountSystem.map((path) => `  ${path}`).join('\n')}`)
      process.exit(1)
    }
    console.log(`local edition: ${result.files.length} files, ${result.tests.length} tests kept, ${result.droppedTests.length} tests of the hosted edition left out`)
  } else {
    console.log(result.files.map((path) => relative('.', path)).join('\n'))
  }
}
