#!/usr/bin/env node
// Checks the temporary exceptions to the image vulnerability gate: the Trivy ignore files in .github/trivy/ and the
// `trivy_ignorefile` matrix entries of the workflows that pass them to `trivy image --ignorefile`.
//
//   node scripts/quality/trivy-ignore-expiry.mjs
//
// Fails when
// - a line of an ignore file is not one this check understands (see `parseIgnoreFile`), so that nothing in the file
//   can change what Trivy ignores without being checked;
// - an entry has no `expired_at` (an exception without an end date never re-arms the gate), no `statement`, or no
//   `purls`, or a purl has no exact version (it would ignore the CVE in every revision of the package) or is not limited
//   to `arch=aarch64` (the exceptions are for the arm64 images only);
// - an entry's `expired_at` is today or earlier (UTC). Trivy stops applying an entry once `expired_at` (00:00 UTC that
//   day) has passed, so the gate re-arms by itself; this check makes the stale file visible, so that it and its matrix
//   entries are removed;
// - a workflow names an ignore file that does not exist (Trivy would stop with "ignore file not found" and fail the
//   scan, so this catches it before CI does), an ignore file is named by no workflow, or a `trivy_ignorefile` is set on
//   a matrix entry that is not arm64.
//
// The ignore files use a small, fixed subset of YAML (Trivy's format, written by hand), so this reads them line by line
// rather than depend on a YAML parser, and rejects every line outside that subset.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/u
const unquote = (value) => value.replace(/^(["'])(.*)\1$/u, '$2')
const indentOf = (line) => /^ */u.exec(line)[0].length

/**
 * Parses an ignore file. The only lines accepted, besides blank lines and comments, are
 *
 *   vulnerabilities:            (or `vulnerabilities: []`, once, before any entry)
 *     - id: CVE-...             (opens an entry; every entry starts with `- id:` at the same indent)
 *       purls:                  (the entry's fields, two spaces deeper than its `-`, each at most once)
 *         - pkg:...             (purls, deeper than `purls:`, only right after it)
 *       expired_at: YYYY-MM-DD
 *       statement: text
 *
 * Returns the entries, each with its line number, and one message per line that is not one of these.
 */
export function parseIgnoreFile(text) {
  const entries = []
  const problems = []
  let started = false
  let dash // indent of the entries' `-`
  let current
  let inPurls = false
  text.split('\n').forEach((raw, index) => {
    const at = `line ${index + 1}`
    const line = raw.replace(/\s+#.*$/u, '').trimEnd()
    if (line.trim() === '' || line.trim().startsWith('#')) return
    if (/^vulnerabilities:\s*(\[\])?$/u.test(line)) {
      if (started) problems.push(`${at}: a second vulnerabilities: list`)
      started = true
      return
    }
    const indent = indentOf(line)
    const id = /^ +- id:\s*(\S+)$/u.exec(line)
    if (id !== null && started && (dash === undefined || indent === dash)) {
      dash = indent
      current = { id: unquote(id[1]), line: index + 1, purls: [] }
      entries.push(current)
      inPurls = false
      return
    }
    const field = /^ +(purls|expired_at|statement):(.*)$/u.exec(line)
    if (field !== null && current !== undefined && indent === dash + 2) {
      const [, key, rest] = field
      const value = unquote(rest.trim())
      inPurls = false
      if (key in current && key !== 'purls') problems.push(`${at}: ${current.id} has ${key} twice`)
      else if (key === 'purls' && current.seenPurls) problems.push(`${at}: ${current.id} has purls twice`)
      else if (key === 'purls' && value !== '') problems.push(`${at}: ${current.id}: write each purl as a "- " item under purls:`)
      else if (key !== 'purls' && value === '') problems.push(`${at}: ${current.id} has an empty ${key}`)
      else if (key === 'purls') {
        current.seenPurls = true
        inPurls = true
      } else current[key] = value
      return
    }
    const item = /^ +- (\S+)$/u.exec(line)
    if (item !== null && current !== undefined && inPurls && indent > dash + 2) {
      current.purls.push(unquote(item[1]))
      return
    }
    // Nothing after an unrecognised line is attached to the entry before it, until the next `- id:`.
    current = undefined
    inPurls = false
    problems.push(`${at} is not part of the accepted ignore-file format (vulnerabilities: / - id: / purls: / expired_at: / statement:): ${raw.trim()}`)
  })
  for (const entry of entries) delete entry.seenPurls
  return { entries, problems }
}

/** The `- id:` entries of an ignore file, each with its line number, `expired_at`, `statement` and `purls`. */
export function ignoreEntries(text) {
  return parseIgnoreFile(text).entries
}

const ARCH_AARCH64 = /^pkg:[a-z]+\/[^@?#]+@[^?#]+\?([^#]*&)?arch=aarch64(&[^#]*)?$/u

/** Returns one message per problem in an ignore file; `today` is a YYYY-MM-DD date in UTC. */
export function ignoreFileProblems(text, name, today) {
  const { entries, problems: format } = parseIgnoreFile(text)
  const formatProblems = format.map((problem) => `${name}: ${problem}`)
  if (entries.length === 0) return [...formatProblems, `${name}: no entries; delete the file and its trivy_ignorefile matrix entries`]
  return [
    ...formatProblems,
    ...entries.flatMap((entry) => {
      const at = `${name}:${entry.line}: ${entry.id}`
      const problems = []
      if (entry.expired_at === undefined) problems.push(`${at} has no expired_at; every exception needs an end date`)
      else if (!DATE.test(entry.expired_at)) problems.push(`${at}: expired_at ${entry.expired_at} is not YYYY-MM-DD`)
      else if (entry.expired_at <= today)
        problems.push(
          `${at} expired on ${entry.expired_at} (00:00 UTC); Trivy no longer applies it. Remove the entry (and the file and its trivy_ignorefile matrix entries once it is empty), or get a new approval and date`,
        )
      if (!entry.statement) problems.push(`${at} has no statement saying why and who accepted it`)
      if (entry.purls.length === 0) problems.push(`${at} has no purls; it would ignore the CVE in every package`)
      for (const purl of entry.purls) {
        if (!/^pkg:[a-z]+\/[^@?#]+@[^?#]+/u.test(purl)) problems.push(`${at}: purl ${purl} has no exact version`)
        else if (!ARCH_AARCH64.test(purl)) problems.push(`${at}: purl ${purl} is not limited to arch=aarch64; the exceptions are for arm64 only`)
      }
      return problems
    }),
  ]
}

const isNoise = (line) => line.trim() === '' || line.trim().startsWith('#')

/**
 * The matrix entry (`include:` list item) that the key on line `index` belongs to: the nearest `- ` line above whose
 * keys sit at that key's indent, through the last line before the next item or the end of the list. Returns the
 * entry's `key: value` pairs, or undefined when the line is not inside a list item. Independent of key order.
 */
function listItemOf(lines, index) {
  const keyIndent = indentOf(lines[index])
  let start = -1
  for (let j = index - 1; j >= 0; j--) {
    if (isNoise(lines[j])) continue
    const indent = indentOf(lines[j])
    if (/^ *- /u.test(lines[j]) && indent + 2 === keyIndent) {
      start = j
      break
    }
    if (indent < keyIndent) return undefined
  }
  if (start < 0) return undefined
  const pairs = []
  for (let j = start; j < lines.length; j++) {
    if (isNoise(lines[j])) continue
    if (j > start && indentOf(lines[j]) < keyIndent) break
    const text = j === start ? lines[j].replace(/^( *)- /u, '$1  ') : lines[j]
    const pair = /^ *([A-Za-z_][\w-]*):\s*(.*?)\s*$/u.exec(text.replace(/\s+#.*$/u, ''))
    if (pair !== null && indentOf(text) === keyIndent) pairs.push([pair[1], unquote(pair[2])])
  }
  return pairs
}

/**
 * Returns one message per problem in the workflows' `trivy_ignorefile` matrix entries. `workflows` maps a file name to
 * its text; `ignoreFiles` lists the repository-relative paths of the ignore files; `exists` tells whether a path exists.
 */
export function workflowProblems(workflows, ignoreFiles, exists) {
  const problems = []
  const named = new Set()
  for (const [name, text] of Object.entries(workflows)) {
    const lines = text.split('\n')
    lines.forEach((line, index) => {
      if (!/^\s*(-\s+)?trivy_ignorefile:/u.test(line)) return
      const at = `${name}:${index + 1}`
      const match = /^ +trivy_ignorefile:\s*(\S+)\s*(#.*)?$/u.exec(line)
      if (match === null) {
        problems.push(`${at}: write trivy_ignorefile as a key of an arm64 matrix entry, after its first key, with one path`)
        return
      }
      const path = unquote(match[1])
      named.add(path)
      if (!exists(path)) problems.push(`${at}: trivy_ignorefile ${path} does not exist (Trivy would fail with "ignore file not found"); remove the entry`)
      const pairs = listItemOf(lines, index)
      const arches = (pairs ?? []).filter(([key]) => key === 'arch' || key === 'platform').map(([, value]) => value)
      if (arches.length === 0 || !arches.every((value) => /^(linux\/)?arm64$/u.test(value)))
        problems.push(`${at}: trivy_ignorefile is set on a matrix entry that is not arm64`)
    })
  }
  for (const file of ignoreFiles) {
    if (!named.has(file)) problems.push(`${file}: no workflow passes this ignore file; delete it`)
  }
  return problems
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const ignoreDir = join(root, '.github/trivy')
  const ignoreFiles = existsSync(ignoreDir)
    ? readdirSync(ignoreDir).filter((file) => /\.ya?ml$/u.test(file)).map((file) => `.github/trivy/${file}`)
    : []
  const workflowDir = join(root, '.github/workflows')
  const workflows = Object.fromEntries(
    readdirSync(workflowDir)
      .filter((file) => /\.ya?ml$/u.test(file))
      .map((file) => [relative(root, join(workflowDir, file)), readFileSync(join(workflowDir, file), 'utf8')]),
  )
  const today = new Date().toISOString().slice(0, 10)
  const problems = [
    ...ignoreFiles.flatMap((file) => ignoreFileProblems(readFileSync(join(root, file), 'utf8'), file, today)),
    ...workflowProblems(workflows, ignoreFiles, (path) => existsSync(join(root, path))),
  ]
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem)
    process.exit(1)
  }
  const count = ignoreFiles.reduce((sum, file) => sum + ignoreEntries(readFileSync(join(root, file), 'utf8')).length, 0)
  console.log(`trivy ignore files: ${ignoreFiles.length} file(s), ${count} entr${count === 1 ? 'y' : 'ies'}, none expired`)
}
