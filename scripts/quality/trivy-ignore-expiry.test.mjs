// node --test scripts/quality/*.test.mjs
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ignoreEntries, ignoreFileProblems, parseIgnoreFile, workflowProblems } from './trivy-ignore-expiry.mjs'

const entry = (fields) => `vulnerabilities:\n  - id: CVE-2026-1\n${fields}`
const valid = entry(`    purls:
      - pkg:apk/alpine/busybox@1.37.0-r31?arch=aarch64
    expired_at: 2026-12-31
    statement: Accepted for linux/arm64 only until 2026-12-31.
`)

test('reads the entries of an ignore file', () => {
  assert.deepEqual(ignoreEntries(valid), [{
    id: 'CVE-2026-1',
    line: 2,
    purls: ['pkg:apk/alpine/busybox@1.37.0-r31?arch=aarch64'],
    expired_at: '2026-12-31',
    statement: 'Accepted for linux/arm64 only until 2026-12-31.',
  }])
})

test('an entry is valid until the day before expired_at, and fails from that day on', () => {
  assert.deepEqual(ignoreFileProblems(valid, 'f.yaml', '2026-12-30'), [])
  assert.match(ignoreFileProblems(valid, 'f.yaml', '2026-12-31').join('\n'), /expired on 2026-12-31/u)
  assert.match(ignoreFileProblems(valid, 'f.yaml', '2027-01-15').join('\n'), /expired on 2026-12-31/u)
})

test('every entry needs an end date, a statement and versioned purls', () => {
  const problems = ignoreFileProblems(entry('    purls:\n      - pkg:apk/alpine/busybox?arch=aarch64\n'), 'f.yaml', '2026-12-19').join('\n')
  assert.match(problems, /has no expired_at/u)
  assert.match(problems, /has no statement/u)
  assert.match(problems, /has no exact version/u)
  assert.match(ignoreFileProblems(entry('    expired_at: 2026-12-31\n    statement: x\n'), 'f.yaml', '2026-12-19').join('\n'), /has no purls/u)
  assert.match(ignoreFileProblems(entry('    expired_at: 31.12.2026\n'), 'f.yaml', '2026-12-19').join('\n'), /not YYYY-MM-DD/u)
  assert.match(ignoreFileProblems('vulnerabilities: []\n', 'f.yaml', '2026-12-19').join('\n'), /no entries/u)
})

test('every purl is limited to arch=aarch64', () => {
  const withPurl = (purl) => entry(`    purls:\n      - ${purl}\n    expired_at: 2026-12-31\n    statement: x\n`)
  assert.match(ignoreFileProblems(withPurl('pkg:apk/alpine/busybox@1.37.0-r31'), 'f.yaml', '2026-12-19').join('\n'), /not limited to arch=aarch64/u)
  assert.match(ignoreFileProblems(withPurl('pkg:apk/alpine/busybox@1.37.0-r31?arch=x86_64'), 'f.yaml', '2026-12-19').join('\n'), /not limited to arch=aarch64/u)
  assert.match(ignoreFileProblems(withPurl('pkg:apk/alpine/busybox@1.37.0-r31?arch=aarch64x'), 'f.yaml', '2026-12-19').join('\n'), /not limited to arch=aarch64/u)
  assert.deepEqual(ignoreFileProblems(withPurl('pkg:apk/alpine/busybox@1.37.0-r31?distro=3.23.2&arch=aarch64'), 'f.yaml', '2026-12-19'), [])
})

test('a line outside the accepted format fails instead of being merged into another entry', () => {
  // An entry that does not open with `- id:` would otherwise take over the previous entry's id and expired_at.
  const merged = `${valid}  - statement: y\n    id: CVE-2026-2\n    purls:\n      - pkg:apk/alpine/sqlite-libs@3.53.4-r0?arch=aarch64\n`
  const { entries, problems } = parseIgnoreFile(merged)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].id, 'CVE-2026-1')
  assert.deepEqual(entries[0].purls, ['pkg:apk/alpine/busybox@1.37.0-r31?arch=aarch64'])
  assert.equal(problems.length, 4)
  assert.ok(ignoreFileProblems(merged, 'f.yaml', '2026-12-19').length > 0)
  for (const extra of ['    paths: ["x"]\n', '    expired_at: 2027-06-30\n', '    purls:\n      - pkg:apk/alpine/x@1?arch=aarch64\n', '  - id: CVE-2026-1\n', 'misconfigurations:\n', '      - pkg:apk/alpine/x@1?arch=aarch64\n']) {
    assert.ok(ignoreFileProblems(valid + extra, 'f.yaml', '2026-12-19').length > 0, extra)
  }
  assert.ok(ignoreFileProblems(`vulnerabilities:\n    - id: CVE-2026-1\n${valid.split('\n').slice(2).join('\n')}  - id: CVE-2026-2\n`, 'f.yaml', '2026-12-19').length > 0)
  assert.match(parseIgnoreFile('  - id: CVE-2026-1\n').problems.join('\n'), /not part of the accepted/u)
})

const matrix = (entryLine) => `    strategy:
      matrix:
        include:
          - arch: amd64
            runner: ubuntu-latest
          ${entryLine}
            runner: ubuntu-24.04-arm
            trivy_ignorefile: .github/trivy/a.yaml
`

test('an ignore file is passed only by arm64 matrix entries, exists, and is used', () => {
  const exists = (path) => path === '.github/trivy/a.yaml'
  assert.deepEqual(workflowProblems({ 'w.yml': matrix('- arch: arm64') }, ['.github/trivy/a.yaml'], exists), [])
  assert.deepEqual(workflowProblems({ 'w.yml': matrix('- platform: linux/arm64') }, ['.github/trivy/a.yaml'], exists), [])
  assert.match(workflowProblems({ 'w.yml': matrix('- arch: amd64') }, ['.github/trivy/a.yaml'], exists).join('\n'), /not arm64/u)
  assert.match(workflowProblems({ 'w.yml': matrix('- arch: arm64') }, [], () => false).join('\n'), /does not exist/u)
  assert.match(workflowProblems({ 'w.yml': '' }, ['.github/trivy/a.yaml'], exists).join('\n'), /no workflow passes/u)
})

test('the arm64 check reads the whole matrix entry, whatever the key order', () => {
  const exists = () => true
  const files = ['.github/trivy/a.yaml']
  const workflow = (entries) => `    strategy:\n      matrix:\n        include:\n${entries}    runs-on: x\n`
  const amd64Last = workflow(`          - arch: arm64
            runner: ubuntu-24.04-arm
          - runner: ubuntu-latest
            arch: amd64
            # a comment
            trivy_ignorefile: .github/trivy/a.yaml
`)
  assert.match(workflowProblems({ 'w.yml': amd64Last }, files, exists).join('\n'), /not arm64/u)
  const archAfter = workflow(`          - arch: amd64
          - runner: ubuntu-24.04-arm
            trivy_ignorefile: .github/trivy/a.yaml
            platform: linux/arm64
`)
  assert.deepEqual(workflowProblems({ 'w.yml': archAfter }, files, exists), [])
  const noArch = workflow(`          - arch: arm64
          - runner: ubuntu-24.04-arm
            trivy_ignorefile: .github/trivy/a.yaml
`)
  assert.match(workflowProblems({ 'w.yml': noArch }, files, exists).join('\n'), /not arm64/u)
  const mixed = workflow(`          - arch: arm64
            platform: linux/amd64
            trivy_ignorefile: .github/trivy/a.yaml
`)
  assert.match(workflowProblems({ 'w.yml': mixed }, files, exists).join('\n'), /not arm64/u)
  const notInMatrix = '    env:\n      trivy_ignorefile: .github/trivy/a.yaml\n'
  assert.match(workflowProblems({ 'w.yml': notInMatrix }, files, exists).join('\n'), /not arm64/u)
  const firstKey = workflow('          - trivy_ignorefile: .github/trivy/a.yaml\n            arch: arm64\n')
  assert.match(workflowProblems({ 'w.yml': firstKey }, files, exists).join('\n'), /write trivy_ignorefile as a key/u)
})

// Skipped once the exception has been removed.
const repoFile = '.github/trivy/arm64-alpine-lag.yaml'
const repoUrl = new URL(`../../${repoFile}`, import.meta.url)
test('the repository ignore file parses into complete entries', { skip: !existsSync(repoUrl) }, () => {
  const file = repoFile
  const text = readFileSync(repoUrl, 'utf8')
  assert.deepEqual(ignoreFileProblems(text, file, '2026-12-19'), [])
  assert.equal(ignoreEntries(text).length, 7)
  for (const { purls } of ignoreEntries(text)) {
    for (const purl of purls) assert.match(purl, /^pkg:apk\/alpine\/[a-z0-9_+.-]+@[^?]+\?arch=aarch64$/u)
  }
})
