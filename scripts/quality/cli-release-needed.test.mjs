// node --test scripts/quality/*.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { decide, filesOfJob, PATHS } from './cli-release-needed.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const script = join(root, 'scripts/quality/cli-release-needed.mjs')

/** A repository whose HEAD merges a branch with `change` applied into main, as GitHub's refs/pull/N/merge does. */
function pullRequest(t, change) {
  const dir = mkdtempSync(join(tmpdir(), 'cli-release-needed-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  // Not the git settings of the machine, nor the repository a git hook runs the tests for.
  const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1' }
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, env, encoding: 'utf8' }).trim()
  const write = (file, text) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), text)
  }
  const commit = (message) => {
    git('add', '-A')
    git('commit', '-qm', message)
  }
  git('init', '-q', '-b', 'main')
  for (const file of ['README.md', 'clients/mirabase-cli/cmd/mirabase/main.go', 'sdk-python/mirabase/client.py']) write(file, `${file}\n`)
  commit('base')
  git('checkout', '-qb', 'change')
  change({ dir, write })
  commit('change')
  const headSha = git('rev-parse', 'HEAD')
  // main moved on in the CLI meanwhile: that is not a change of the pull request.
  git('checkout', '-q', 'main')
  write('clients/mirabase-cli/go.sum', 'newer\n')
  commit('main moves on')
  git('merge', '-q', '--no-ff', '-m', 'merge', 'change')
  const run = (vars) => execFileSync(process.execPath, [script], { cwd: dir, env: { ...env, ...vars }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  return { headSha, run, pull: () => run({ EVENT: 'pull_request', HEAD_SHA: headSha }) }
}

const CASES = [
  ['the CLI', ['clients/mirabase-cli/cmd/mirabase/main.go'], true],
  ['the GoReleaser configuration', ['clients/mirabase-cli/.goreleaser.yaml'], true],
  ['the installer, a file of the release', ['scripts/install.sh'], true],
  ['the console', ['apps/developer-console/src/app.tsx'], true],
  ["the console's lockfile", ['apps/developer-console/package-lock.json'], true],
  ['a new file in a folder the before hook reads', ['apps/developer-console/public/new/图标.svg'], true],
  ["the host files the CLI's tests compare", ['integrations/mcp/hosts/cursor/mcp.json'], true],
  ['the document the console imports', ['docs/agent-guide.json'], true],
  ['the workflow', ['.github/workflows/ci.yml'], true],
  ['how files are checked out', ['.gitattributes'], true],
  ['the package.json above the console', ['package.json'], true],
  ['this decision', ['scripts/quality/cli-release-needed.mjs'], true],
  ['a new Go workspace at the root', ['go.work'], true],
  ["a Go workspace's checksums at the root", ['go.work.sum'], true],
  ['a new Go workspace above the CLI', ['clients/go.work'], true],
  ["a Go workspace's checksums above the CLI", ['clients/go.work.sum'], true],
  ['a new PostCSS configuration at the root', ['postcss.config.mjs'], true],
  ['a new .postcssrc at the root', ['.postcssrc'], true],
  ['a new PostCSS configuration above the console', ['apps/postcss.config.js'], true],
  ['a new .postcssrc above the console', ['apps/.postcssrc.json'], true],
  ['documentation and one file of the CLI', ['docs/mcp.md', 'README.md', 'clients/mirabase-cli/go.mod'], true],
  ['documentation only', ['docs/mcp.md', 'README.md', 'CHANGELOG.md'], false],
  ['the Python SDK only', ['sdk-python/mirabase/client.py', 'sdk-python/pyproject.toml'], false],
  ['the engine and the TypeScript lockfile', ['apps/mirabase-engine/src/server.ts', 'pnpm-lock.yaml'], false],
  ['another workflow', ['.github/workflows/stale.yml'], false],
  ['names that only start like a path of the job', ['clients/mirabase-cli-notes.md', 'docs/agent-guide.json.md', 'integrations/mcp/package.json', 'sdk/package.json', 'docs/postcss.config.md'], false],
]
for (const [name, files, expected] of CASES) {
  test(`${expected ? 'runs' : 'skips'}: ${name}`, (t) => {
    const { pull } = pullRequest(t, ({ write }) => {
      for (const file of files) write(file, 'changed\n')
    })
    assert.equal(pull(), `run=${expected}\n`)
  })
}

test('runs when a file leaves a folder of the job, by deletion or by a move', (t) => {
  const file = 'clients/mirabase-cli/cmd/mirabase/main.go'
  assert.equal(pullRequest(t, ({ dir }) => rmSync(join(dir, file))).pull(), 'run=true\n')
  assert.equal(pullRequest(t, ({ dir }) => renameSync(join(dir, file), join(dir, 'main.go'))).pull(), 'run=true\n')
})

/** Three commits on main, checked out as a push does: a change of the CLI, then one of the README. */
function pushToMain(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cli-release-needed-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const main = join(dir, 'main')
  const env = { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, GIT_CONFIG_NOSYSTEM: '1' }
  const git = (cwd, ...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, env, encoding: 'utf8' }).trim()
  mkdirSync(main)
  git(main, 'init', '-q', '-b', 'main')
  const commits = ['README.md', 'clients/mirabase-cli/go.mod', 'README.md'].map((file, at) => {
    mkdirSync(dirname(join(main, file)), { recursive: true })
    writeFileSync(join(main, file), `${at}\n`)
    git(main, 'add', '-A')
    git(main, 'commit', '-qm', `${at}`)
    return git(main, 'rev-parse', 'HEAD')
  })
  git(dir, 'clone', '-q', '--depth=2', `file://${main}`, 'checkout')
  // Stands in for the GitHub API: PASSED is the commit of the last run on main that passed.
  mkdirSync(join(dir, 'bin'))
  writeFileSync(
    join(dir, 'bin/gh'),
    `#!/bin/sh
[ "$1 $2 $3" = "api repos/o/r/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1 --jq" ] || exit 2
[ "$PASSED" != fails ] || exit 1
echo "$PASSED"
`,
  )
  chmodSync(join(dir, 'bin/gh'), 0o755)
  const run = (PASSED) =>
    execFileSync(process.execPath, [script], { cwd: join(dir, 'checkout'), env: { ...env, EVENT: 'push', GITHUB_REPOSITORY: 'o/r', PASSED }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  return { commits, run }
}

test('a push to main: runs unless no file of the job has changed since the last commit that passed', { skip: process.platform === 'win32' }, (t) => {
  const { commits, run } = pushToMain(t)
  assert.equal(run(commits[1]), 'run=false\n')
  // The CLI's commit has not passed: its run failed or goes on, or it got none because the next commit was faster.
  assert.equal(run(commits[0]), 'run=true\n')
  // The run of a commit that passed, started again; no run that passed; a commit that is gone; no answer.
  assert.equal(run(commits[2]), 'run=true\n')
  for (const passed of ['', 'null', '0'.repeat(40), 'fails']) assert.equal(run(passed), 'run=true\n', passed)
})

test('runs on every other event and whenever the merge cannot be read', (t) => {
  const { headSha, run } = pullRequest(t, ({ write }) => write('README.md', 'changed\n'))
  assert.equal(run({ EVENT: 'pull_request', HEAD_SHA: headSha }), 'run=false\n')
  for (const EVENT of ['push', 'workflow_dispatch', 'merge_group', '']) assert.equal(run({ EVENT, HEAD_SHA: headSha }), 'run=true\n', EVENT)
  assert.equal(run({}), 'run=true\n')
  assert.equal(run({ EVENT: 'pull_request' }), 'run=true\n')
  assert.equal(run({ EVENT: 'pull_request', HEAD_SHA: '0'.repeat(40) }), 'run=true\n')
  const event = 'pull_request'
  const fails = () => {
    throw new Error('no git')
  }
  assert.equal(decide({ event, headSha, git: fails }).run, true)
  // One commit deep, the merge has no parents; a merge that changes nothing says nothing.
  assert.equal(decide({ event, headSha, git: () => 'a\n' }).run, true)
  assert.equal(decide({ event, headSha, git: ([command]) => (command === 'diff' ? '' : `a b ${headSha}\n`) }).run, true)
})

test('a file name with a line break stays on the one line of the reason', () => {
  const name = 'clients/mirabase-cli/a\n::error::b'
  const { run, reason } = decide({ event: 'pull_request', headSha: 'c', git: ([command]) => (command === 'diff' ? `${name}\0` : 'a b c\n') })
  assert.equal(run, true)
  assert.ok(reason.includes(JSON.stringify(name)) && !reason.includes('\n'), reason)
})

// Files outside PATHS that the CLI or the console names, and why a change to them cannot change the macOS job.
const NOT_READ = {
  'apps/mirabase-engine/src/cloud-api/developer-remediation.ts': 'read by the tests of the console, which the job does not run',
  'apps/mirabase-engine/src/cloud-api/resources/developer-identity-routes.ts': 'read by the tests of the console, which the job does not run',
  'README.md': 'read by the tests of the console, which the job does not run',
  'docs/mcp.md': 'read by the tests of the console, which the job does not run',
  'integrations/mcp/package.json': 'read by check-installer-pin.mjs, which the job does not run',
}

test('PATHS holds every file that the CLI and the console name', () => {
  const folders = PATHS.filter((path) => path.endsWith('/'))
  const files = execFileSync('git', ['ls-files', '-z', '--', ...folders], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
  const outside = new Map()
  for (const file of files.filter((name) => /\.(go|[cm]?[jt]sx?|json|ya?ml|css|html|sh)$/u.test(name) && existsSync(join(root, name)))) {
    for (const [, target] of readFileSync(join(root, file), 'utf8').matchAll(/["'`(]((?:\.\.\/)+[\w@.][\w@./-]*)/gu)) {
      // From the file's folder; in a script also from the folder above, the root of the CLI or the console.
      const folder = posix.dirname(file)
      for (const from of posix.basename(folder) === 'scripts' ? [folder, posix.dirname(folder)] : [folder]) {
        const path = posix.join(from, target)
        if (path.startsWith('..') || !existsSync(join(root, path))) continue
        if (filesOfJob([path, `${path}/`]).length === 0) outside.set(path, file)
      }
    }
  }
  assert.deepEqual([...outside.keys()].sort(), Object.keys(NOT_READ).sort(), `named by ${[...new Set(outside.values())].join(', ')}`)
})

test('every path exists, but for the configuration files that would change the build if they were added', () => {
  const missing = PATHS.filter((path) => path.endsWith('*') || !existsSync(join(root, path)))
  assert.deepEqual(missing, ['go.work', 'go.work.sum', 'clients/go.work', 'clients/go.work.sum', 'postcss.config.*', '.postcssrc*', 'apps/postcss.config.*', 'apps/.postcssrc*'])
})

test('ci.yml runs the macOS job unless the decision is exactly false', () => {
  const workflow = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
  const job = /\n {2}cli-release:\n(?<body>(?: {4}.*\n|\n)+)/u.exec(workflow)?.groups?.body ?? ''
  assert.match(job, /^ {4}name: CLI release build \(GoReleaser snapshot, macOS\)$/mu)
  assert.match(job, /^ {4}needs: cli-release-changed$/mu)
  assert.match(job, /^ {4}if: \$\{\{ !cancelled\(\) && needs\.cli-release-changed\.outputs\.run != 'false' \}\}$/mu)
  assert.match(workflow, /node scripts\/quality\/cli-release-needed\.mjs >>"\$GITHUB_OUTPUT"/u)
})
