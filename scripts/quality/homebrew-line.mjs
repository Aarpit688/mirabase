#!/usr/bin/env node
// Checks that every file installs the CLI from Homebrew with the one line README.md documents:
//
//   brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase
//
//   node scripts/quality/homebrew-line.mjs
//
// The install step alone fails on current Homebrew: it no longer installs from a tap that was not tapped first, and
// from 5.1 on it loads the casks of a third-party tap only once the tap is trusted. homebrew-verify.yml
// reads the line from README.md and runs it as written, so this check keeps every other copy (the translated READMEs,
// AGENTS.md, docs/, the scripts' messages) the same as the one that is tested.
//
// Fails when
// - README.md has no line that is exactly the Homebrew line (homebrew-verify would have nothing to run);
// - a tracked file other than CHANGELOG.md (which records what earlier versions said) has `brew install` of the tap's
//   cask that is not the end of the Homebrew line.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const HOMEBREW_LINE = 'brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase'

const PREFIX = HOMEBREW_LINE.slice(0, HOMEBREW_LINE.lastIndexOf('brew install'))
const INSTALL = /brew install (--cask )?mirabase\/tap\/mirabase\b/gu
const SKIP = new Set(['CHANGELOG.md'])

/** The lines of a README that are exactly the Homebrew line (leading and trailing blanks aside). */
export function homebrewLines(text) {
  return text.split('\n').filter((line) => line.trim() === HOMEBREW_LINE)
}

/** One message per `brew install` of the tap's cask in `text` that is not the end of the Homebrew line. */
export function fileProblems(text, file) {
  const problems = []
  for (const match of text.matchAll(INSTALL)) {
    if (match[1] === undefined && text.slice(match.index - PREFIX.length, match.index) === PREFIX) {
      continue
    }
    const line = text.slice(0, match.index).split('\n').length
    problems.push(`${file}:${line}: write the Homebrew install as \`${HOMEBREW_LINE}\`, not \`${match[0]}\` alone`)
  }
  return problems
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
  const problems = []
  let checked = 0
  for (const file of files) {
    if (SKIP.has(file)) continue
    let text
    try {
      text = readFileSync(join(root, file), 'utf8')
    } catch {
      continue // a file deleted in the working tree, or a directory entry (submodule)
    }
    if (text.includes('\0')) continue // binary
    checked += 1
    problems.push(...fileProblems(text, file))
  }
  if (homebrewLines(readFileSync(join(root, 'README.md'), 'utf8')).length === 0) {
    problems.push(`README.md: no line is exactly \`${HOMEBREW_LINE}\`; homebrew-verify.yml runs that line`)
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem)
    process.exit(1)
  }
  console.log(`homebrew line: ${checked} file(s) checked, every Homebrew install is the documented line`)
}
