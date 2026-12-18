// node --test scripts/quality/*.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileProblems, HOMEBREW_LINE, homebrewLines } from './homebrew-line.mjs'

// Built from parts, so that this file does not itself hold a bare install for the check to find.
const bare = ['brew', 'install', 'mirabase/tap/mirabase'].join(' ')

test('the Homebrew line taps, trusts and installs', () => {
  assert.equal(HOMEBREW_LINE, `brew tap mirabase/tap && brew trust --tap mirabase/tap && ${bare}`)
})

test('the full line passes, in prose, a table, a code block and a quoted message', () => {
  assert.deepEqual(fileProblems(`Install it: \`${HOMEBREW_LINE}\`.`, 'a.md'), [])
  assert.deepEqual(fileProblems(`| CLI | \`${HOMEBREW_LINE}\` · \`npm install -g @mirabase/cli\` |`, 'a.md'), [])
  assert.deepEqual(fileProblems(`\`\`\`bash\n${HOMEBREW_LINE}\n\`\`\`\n`, 'a.md'), [])
  assert.deepEqual(fileProblems(`say "'${HOMEBREW_LINE}' or 'npm install -g @mirabase/cli'"`, 'a.sh'), [])
})

test('a bare install fails, with its line number', () => {
  assert.deepEqual(fileProblems(`one\ntwo: \`${bare}\`\n`, 'a.md'), [
    `a.md:2: write the Homebrew install as \`${HOMEBREW_LINE}\`, not \`${bare}\` alone`,
  ])
})

test('a tap without the trust step, or a --cask install, fails', () => {
  assert.equal(fileProblems(`brew tap mirabase/tap && ${bare}`, 'a.md').length, 1)
  assert.equal(fileProblems(HOMEBREW_LINE.replace('install ', 'install --cask '), 'a.md').length, 1)
})

test('only a line that is exactly the Homebrew line counts as the one homebrew-verify runs', () => {
  assert.deepEqual(homebrewLines(`\`\`\`bash\n${HOMEBREW_LINE}\nnpm install -g @mirabase/cli\n\`\`\``), [HOMEBREW_LINE])
  assert.deepEqual(homebrewLines(`Install it: \`${HOMEBREW_LINE}\`.`), [])
})

test('README.md documents the line, and homebrew-verify.yml reads it from there', () => {
  const root = new URL('../../', import.meta.url)
  assert.equal(homebrewLines(readFileSync(new URL('README.md', root), 'utf8')).length, 1)
  const workflow = readFileSync(new URL('.github/workflows/homebrew-verify.yml', root), 'utf8')
  assert.match(workflow, /README\.md/u)
  assert.doesNotMatch(workflow, /brew install --cask/u)
})
