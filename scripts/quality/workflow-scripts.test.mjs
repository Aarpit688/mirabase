// node --test scripts/quality/*.test.mjs
//
// Two jobs that start when another workflow has finished (`workflow_run`). GitHub starts them only from the default
// branch, so a pull request cannot try them; these tests run their `if` and their script against a stand-in for the
// GitHub API. And how the runs on main wait for each other, which a pull request cannot try either.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const folder = new URL('../../.github/workflows/', import.meta.url)
const workflows = new Map(readdirSync(folder).map((file) => [file, readFileSync(new URL(file, folder), 'utf8')]))
const AsyncFunction = (async () => {}).constructor

/** The text under `key` ("if: >-" or "script: |") in one job of a workflow. */
function textOf(file, job, key) {
  const lines = workflows.get(file).split('\n')
  const start = lines.findIndex((line, at) => at > lines.indexOf(`  ${job}:`) && line.trim() === key)
  assert.ok(lines.includes(`  ${job}:`) && start > 0, `${file} has no "${key}" in the job ${job}`)
  const indent = lines[start].search(/\S/u) + 2
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => line.trim() !== '' && line.search(/\S/u) < indent)
  return rest.slice(0, end === -1 ? rest.length : end).map((line) => line.slice(indent)).join('\n')
}

/**
 * Runs one job for a finished run as GitHub does: its `if`, which means the same in JavaScript, then its script. `api`
 * answers the API methods; the calls that change something are returned.
 */
async function run(file, job, workflowRun, api) {
  const event = { repository: 'mirabase/mirabase', event_name: 'workflow_run', event: { workflow_run: workflowRun } }
  if (!(await new AsyncFunction('github', `return ${textOf(file, job, 'if: >-')}`)(event))) return []
  const changes = []
  const method = (group, name) => async ({ owner, repo, ...input }) => {
    assert.deepEqual({ owner, repo }, { owner: 'mirabase', repo: 'mirabase' })
    if (/^(?:list|get)/u.test(name)) assert.ok(name in api, `unexpected ${group}.${name}`)
    else changes.push([name, input])
    return { data: api[name]?.(input) }
  }
  const group = (name) => new Proxy({}, { get: (_, key) => method(name, key) })
  const github = {
    rest: { issues: group('issues'), pulls: group('pulls'), actions: group('actions') },
    paginate: async (call, input) => (await call({ ...input, page: 'all' })).data,
  }
  const context = { repo: { owner: 'mirabase', repo: 'mirabase' }, payload: { workflow_run: workflowRun } }
  // The runner obeys commands in the log, and a pull request chooses its job names.
  const core = { info: (line) => assert.doesNotMatch(line, /##\[/u) }
  await new AsyncFunction('github', 'context', 'core', textOf(file, job, 'script: |'))(github, context, core)
  return changes
}

test('no workflow starts on pull_request_target: GitHub does not run it on a public repository', () => {
  for (const [file, text] of workflows) {
    assert.doesNotMatch(text.replace(/^\s*#.*$/gmu, ''), /\bpull_request_target\b/u, file)
  }
})

test('a workflow that starts after another one names one that exists: GitHub does not report a wrong name', () => {
  const names = [...workflows.values()].map((text) => /^name: (.+)$/mu.exec(text)?.[1])
  for (const [file, text] of workflows) {
    if (!/^ {2}workflow_run:$/mu.test(text)) continue
    const name = /^ {4}workflows: \[(.+)\]$/mu.exec(text)?.[1]
    assert.ok(name && names.includes(name), `${file} starts after "${name}"`)
  }
})

test('no push to main cancels a run there: GitHub marks the commit of a cancelled run as failed', () => {
  const onMain = [...workflows].filter(([, text]) => /^ {2}push:\n(?: {4}.*\n)*? {4}branches: \[main\]$/mu.test(text))
  assert.ok(onMain.length >= 4, onMain.map(([file]) => file).join(', '))
  for (const [file, text] of onMain) {
    const cancels = /^ {2}cancel-in-progress: (.+)$/mu.exec(text)?.[1] ?? 'false'
    assert.ok(['false', "${{ github.ref != 'refs/heads/main' }}"].includes(cancels), `${file}: ${cancels}`)
  }
})

test('ci.yml: a release commit on main has a group of its own, so its run waits for none and none takes its place', () => {
  const group = /^ {2}group: ci-\$\{\{ (.+) \}\}$/mu.exec(workflows.get('ci.yml'))?.[1]
  const startsWith = (text, start) => (text ?? '').startsWith(start)
  const groupOf = (ref, event) => new Function('github', 'startsWith', `return ${group.replace('head_commit.', 'head_commit?.')}`)({ ref, sha: 'c3', event }, startsWith)
  const main = 'refs/heads/main'
  assert.equal(groupOf(main, { head_commit: { message: 'chore(release): 0.12.0 (#9)\n\nText' } }), 'c3')
  assert.equal(groupOf(main, { head_commit: { message: 'fix: a typo (#8)' } }), main)
  assert.equal(groupOf(main, {}), main) // started by hand
  assert.equal(groupOf('refs/pull/9/merge', { pull_request: { title: 'chore(release): 0.12.0' } }), 'refs/pull/9/merge')
})

// A push by ada to her fork; a maintainer approved the run five hours later.
const push = {
  event: 'pull_request',
  head_repository: { owner: { login: 'ada' } },
  head_branch: 'fix/typo',
  head_sha: 'b2',
  actor: { login: 'ada' },
  triggering_actor: { login: 'maintainer' },
  created_at: '2026-12-22T10:00:00Z',
  run_started_at: '2026-12-22T15:00:00Z',
}
const labeled = (name, created_at) => ({ event: 'labeled', label: { name }, created_at })
const asked = labeled('needs-info', '2026-12-21T09:00:00Z')

/** The labels of ada's pull request after the workflow ran for a push. `refused`: how GitHub answers a removal. */
async function labelsAfter(pushed, before, events = [asked], refused = undefined) {
  const labels = new Set(before)
  const pull = { number: 7, head: { sha: 'b2' }, user: { login: 'ada' }, labels: before.map((name) => ({ name })) }
  await run('back-to-triage.yml', 'pull-request-push', pushed, {
    list: ({ state, head }) => (state === 'open' && head === 'ada:fix/typo' ? [pull] : []),
    listEvents: ({ issue_number, page }) => (issue_number === 7 && page === 'all' ? events : []),
    removeLabel: ({ issue_number, name }) => {
      const status = refused ?? (issue_number === 7 && labels.delete(name) ? 200 : 404)
      if (status !== 200) throw Object.assign(new Error(`HTTP ${status}`), { status })
    },
  })
  return [...labels]
}

test('back-to-triage: a push by the author takes needs-info and stale off', async () => {
  assert.deepEqual(await labelsAfter(push, ['needs-info', 'stale', 'type/bug']), ['type/bug'])
  // Not stale, or a comment by the author took a label off at the same moment: 404. Any other refusal fails the run.
  assert.deepEqual(await labelsAfter(push, ['needs-info']), [])
  await assert.rejects(labelsAfter(push, ['needs-info'], [asked], 403), { status: 403 })
  // What came after the push asks the author for nothing.
  const events = [asked, labeled('type/bug', '2026-12-22T11:00:00Z'), { event: 'assigned' }]
  assert.deepEqual(await labelsAfter(push, ['needs-info'], events), [])
})

test('back-to-triage: every other run leaves the labels alone', async () => {
  const before = ['needs-info', 'stale']
  const unchanged = async (finished, events) => assert.deepEqual(await labelsAfter(finished, before, events), before)
  // Asked again after the push, before the run was approved; and a label whose event is not in the list.
  await unchanged(push, [asked, labeled('needs-info', '2026-12-22T10:00:01Z')])
  await unchanged(push, [])
  // A push by a maintainer, a commit that is no longer the head, a comment on the code, and a fork that was deleted.
  await unchanged({ ...push, actor: { login: 'maintainer' } })
  await unchanged({ ...push, head_sha: 'a1' })
  await unchanged({ ...push, event: 'pull_request_review_comment' })
  await unchanged({ ...push, head_repository: null })
  // A pull request that waits on nobody.
  assert.deepEqual(await labelsAfter(push, ['stale']), ['stale'])
})

const job = (id, conclusion, more = {}) => ({
  id, name: `##[error]${id}`, run_attempt: 1, conclusion, runner_name: 'GitHub Actions 1', steps: [{}], ...more,
})
const lost = (id, run_attempt = 1) => job(id, 'cancelled', { run_attempt, runner_name: '', steps: [] })
const skipped = (id) => job(id, 'skipped', { runner_name: null, steps: [] })
const ciRun = (more = {}) => ({
  id: 40, status: 'completed', conclusion: 'failure', run_attempt: 1, run_number: 90, workflow_id: 5,
  event: 'pull_request', head_branch: 'fix/typo', head_repository: { id: 1 }, ...more,
})
/** What starts again when `ended` has finished with these jobs. `now` is the same run as GitHub has it by then. */
const retry = (jobs, ended = ciRun(), now = ended, others = []) =>
  run('retry-lost-jobs.yml', 'retry', ended, {
    listJobsForWorkflowRun: ({ filter }) => jobs.filter((one) => filter === 'all' || one.run_attempt === now.run_attempt),
    getWorkflowRun: () => now,
    listWorkflowRuns: ({ workflow_id, event, branch }) => ({
      workflow_runs: [...others, now].filter(
        (one) => one.workflow_id === workflow_id && one.event === event && one.head_branch === branch,
      ),
    }),
  })
const again = (job_id) => [['reRunJobForWorkflowRun', { job_id }]]

test('retry-lost-jobs: a job without a runner starts again, alone', async () => {
  assert.deepEqual(await retry([job(1, 'success'), lost(2), skipped(3)]), again(2))
  assert.deepEqual(await retry([job(1, 'failure'), lost(2)]), again(2))
  assert.deepEqual(await retry([lost(1), lost(2)]), [['reRunWorkflowFailedJobs', { run_id: 40 }]])
})

test('retry-lost-jobs: a job that had a runner does not start again', async () => {
  assert.deepEqual(await retry([job(1, 'failure'), job(2, 'cancelled'), job(3, 'timed_out'), skipped(4)]), [])
  // One sign is not enough: GitHub lists a job of an earlier attempt again with its runner but without its steps.
  assert.deepEqual(await retry([job(1, 'failure'), job(2, 'cancelled', { steps: [] })]), [])
  assert.deepEqual(await retry([job(1, 'failure'), job(2, 'cancelled', { runner_name: '' })]), [])
  // Every waiting job is without a runner when a newer push cancels the run.
  assert.deepEqual(await retry([lost(1), lost(2)], ciRun({ conclusion: 'cancelled' })), [])
})

test('retry-lost-jobs: at most two retries, and waiting for approval does not count as one', async () => {
  const lostIn = (...attempts) => retry(attempts.map((at) => lost(at, at)), ciRun({ run_attempt: attempts.at(-1) }))
  assert.deepEqual(await lostIn(1, 2), again(2))
  assert.deepEqual(await lostIn(1, 2, 3), [])
  // An outside contributor's run has no jobs in its first attempt.
  assert.deepEqual(await lostIn(2), again(2))
  assert.deepEqual(await lostIn(2, 3), again(3))
  assert.deepEqual(await lostIn(2, 3, 4), [])
  // Never after the fourth attempt, whatever GitHub lists for the ones before.
  assert.deepEqual(await lostIn(4), [])
  // Lost the first time, a failed test the second time.
  assert.deepEqual(await retry([lost(1), job(2, 'failure', { run_attempt: 2 })], ciRun({ run_attempt: 2 })), [])
})

test('retry-lost-jobs: a newer run, or someone who started this one again, goes first', async () => {
  const withNewer = (ended, more) => retry([lost(2)], ended, ended, [{ ...ended, id: 41, run_number: 91, ...more }])
  assert.deepEqual(await withNewer(ciRun()), [])
  assert.deepEqual(await withNewer(ciRun({ event: 'workflow_dispatch', head_branch: 'main' })), [])
  assert.deepEqual(await retry([lost(2)], ciRun(), ciRun({ run_attempt: 2 })), [])
  assert.deepEqual(await retry([lost(2)], ciRun(), ciRun({ status: 'in_progress' })), [])
  // Another fork may use the same branch name.
  assert.deepEqual(await withNewer(ciRun(), { head_repository: { id: 2 } }), again(2))
  // On main the run would take the place of the newer one that waits, except for a release commit (ci.yml, `concurrency`).
  const pushed = (message) => ciRun({ event: 'push', head_branch: 'main', head_commit: { message } })
  assert.deepEqual(await retry([lost(2)], pushed('fix: a typo (#8)')), again(2))
  for (const status of ['pending', 'queued', 'in_progress']) {
    assert.deepEqual(await withNewer(pushed('fix: a typo (#8)'), { status }), [], status)
  }
  // A newer run on main that has ended cannot be replaced. On a pull request it still counts: its commit is the newer one.
  assert.deepEqual(await withNewer(pushed('fix: a typo (#8)'), { status: 'completed' }), again(2))
  assert.deepEqual(await withNewer(ciRun(), { status: 'completed' }), [])
  assert.deepEqual(await withNewer(pushed('chore(release): 0.12.0 (#9)'), { status: 'pending' }), again(2))
  assert.deepEqual(await withNewer(ciRun({ head_commit: { message: 'chore(release): 0.12.0' } })), [])
})
