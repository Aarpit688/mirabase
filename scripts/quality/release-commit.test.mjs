// node --test scripts/quality/*.test.mjs
//
// scripts/publish/release-commit.sh decides whether a tagged commit may be released, for `verify` in release.yml and for
// preflight.sh. A tag never moves, so a wrong answer costs a version. `gh` is a stand-in here.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const COMMIT = 'c0'.repeat(20)

/**
 * Asks for `tag` on COMMIT. `status`: how GitHub compares the commit with main. `branches`: the tip of each branch.
 * Whatever is not given is answered as GitHub answers for something that does not exist: the error as JSON, exit code 1.
 */
function mayRelease(t, tag, { status, branches = {} }) {
  const dir = mkdtempSync(join(tmpdir(), 'release-commit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const answers = Object.fromEntries(Object.entries(branches).map(([name, tip]) => [`repos/o/r/git/ref/heads/${name}`, tip]))
  if (status !== undefined) answers[`repos/o/r/compare/main...${COMMIT}`] = status
  const lines = Object.entries(answers).map(([path, answer]) => `'${path}') echo '${answer}' ;;`)
  writeFileSync(join(dir, 'gh'), ['#!/bin/sh', 'case "$2" in', ...lines, `*) echo '{"message":"Not Found"}'; exit 1 ;;`, 'esac', ''].join('\n'), { mode: 0o755 })
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}` }
  const { status: code, stdout, stderr } = spawnSync(join(root, 'scripts/publish/release-commit.sh'), [tag, COMMIT, 'o/r'], { env, encoding: 'utf8' })
  assert.ok(code === 0 || code === 1, stderr)
  assert.equal(code === 0 ? stderr : stdout, '')
  return code === 0
}

test('a commit on main may be released', (t) => {
  assert.equal(mayRelease(t, 'v0.12.0', { status: 'identical' }), true)
  assert.equal(mayRelease(t, 'v0.12.0', { status: 'behind' }), true)
})

test("the tip of the version's own release branch may be released", (t) => {
  for (const status of ['diverged', 'ahead']) {
    assert.equal(mayRelease(t, 'v0.11.9', { status, branches: { 'release/0.11.9': COMMIT } }), true)
    assert.equal(mayRelease(t, 'v0.11.9-rc.2', { status, branches: { 'release/0.11.9': COMMIT } }), true)
  }
})

test('nothing else may', (t) => {
  // No such branch, a commit further down it, the branch of another version, another branch.
  assert.equal(mayRelease(t, 'v0.11.9', { status: 'diverged' }), false)
  assert.equal(mayRelease(t, 'v0.11.9', { status: 'ahead', branches: { 'release/0.11.9': 'd1'.repeat(20) } }), false)
  assert.equal(mayRelease(t, 'v0.11.9', { status: 'diverged', branches: { 'release/0.11.90': COMMIT, 'release/0.11': COMMIT } }), false)
  assert.equal(mayRelease(t, 'v0.11.9', { status: 'diverged', branches: { 'fix/0.11.9': COMMIT } }), false)
  // GitHub does not answer, or knows the commit nowhere.
  assert.equal(mayRelease(t, 'v0.11.9', {}), false)
})

test('both places that decide ask the script, and nothing on the line softens its answer', () => {
  const asks = {
    '.github/workflows/release.yml': /^ {8}run: scripts\/publish\/release-commit\.sh "\$GITHUB_REF_NAME" "\$GITHUB_SHA" "\$GITHUB_REPOSITORY"$/mu,
    'scripts/publish/preflight.sh': /^if where=\$\(scripts\/publish\/release-commit\.sh "\$TAG" "\$SHA" "\$REPOSITORY" 2>&1\); then$/mu,
  }
  for (const [file, ask] of Object.entries(asks)) {
    const text = readFileSync(join(root, file), 'utf8')
    assert.match(text, ask, file)
    assert.doesNotMatch(text, /compare\/main/u, file)
  }
})

test('a tag of another form is refused before GitHub is asked', (t) => {
  for (const tag of ['v0.11', '0.11.9', 'v0.11.9-beta.1', 'v0.11.9#x', 'v0.11.9/../0.11.8']) {
    assert.equal(mayRelease(t, tag, { status: 'identical', branches: { 'release/0.11.9': COMMIT } }), false, tag)
  }
})

test('a run of a pull request is no proof for the tagged commit', () => {
  const filterOf = (file, line) => line.exec(readFileSync(join(root, file), 'utf8'))[1]
  const counts = filterOf('.github/workflows/release.yml', /^ {10}counts='(.+)'$/mu)
  const newest = filterOf('scripts/publish/preflight.sh', /^ {2}--jq '(.+)'\); then$/mu)
  const jq = (filter, ...runs) => {
    const workflow_runs = runs.map(([event, conclusion]) => ({ event, status: 'completed', conclusion, html_url: 'url' }))
    const { status, stdout, stderr } = spawnSync('jq', ['-r', filter], { input: JSON.stringify({ workflow_runs }), encoding: 'utf8' })
    assert.equal(status, 0, stderr)
    return stdout.trim()
  }
  const pull = ['pull_request', 'success']
  const byHand = ['workflow_dispatch', 'failure']
  assert.equal(jq(counts, pull), '0\t0\t0')
  assert.equal(jq(counts, pull, byHand), '0\t0\t1')
  assert.equal(jq(newest, pull), '')
  assert.equal(jq(newest, pull, byHand), 'completed failure url')
})

test('the changelog entry of a release has a date', () => {
  // guard.py on this tree, with every version taken as right and only the heading of the entry changed.
  const ask = (heading) => spawnSync('python3', ['-I', '-c', `
import importlib.util, sys
spec = importlib.util.spec_from_file_location("guard", sys.argv[1])
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)
texts = {"CHANGELOG.md": sys.argv[2] + "\\n### Breaking changes\\n### Migrations\\n", "sdk-go/CHANGELOG.md": "## 9.9.9\\n"}
guard.read = texts.__getitem__
guard.find = lambda pattern, path: "9.9.9"
guard.integration_versions = guard.stale_install_text = lambda *_: []
guard.versions("v9.9.9")
`, join(root, 'scripts/publish/guard.py'), heading], { encoding: 'utf8' })
  const dated = ask('## [9.9.9] - 2026-12-24')
  assert.equal(dated.status, 0, dated.stderr)
  for (const heading of ['## [9.9.9] - YYYY-MM-DD', '## [9.9.9] - Unreleased', '## [9.9.9]']) {
    const { status, stderr } = ask(heading)
    assert.equal(status, 1)
    assert.match(stderr, /has no release date/u)
  }
})
