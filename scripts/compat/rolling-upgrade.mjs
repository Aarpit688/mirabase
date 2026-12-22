#!/usr/bin/env node
// Rehearses the upgrade from the previous release to this checkout on one database.
//
//   node scripts/compat/rolling-upgrade.mjs --previous <checkout of the previous release, built> \
//     --admin-url postgres://postgres:<password>@127.0.0.1:5432/mirabase \
//     --owner-url postgres://mirabase_owner:<password>@127.0.0.1:5432/mirabase \
//     --runtime-url postgres://mirabase_runtime:<password>@127.0.0.1:5432/mirabase [--current <checkout, built>]
//
// The database must be empty and hold the roles of `deploy/quickstart/initdb`; `.github/workflows/rolling-upgrade.yml`
// has the commands that prepare it and both checkouts.
//
// The previous release opens the database and takes writes without workers, so their jobs wait. Then
// `migrate-rolling.js` of this checkout migrates under it, and one of two rehearsals follows.
//
// Rolling, when every pending migration is declared backward compatible (or none is pending):
//   1. Handover. Both APIs write. A worker of the previous release starts and is stopped while jobs that it queued wait;
//      a worker of this checkout finishes them. Then the other way round.
//   2. Overlap. Workers of both releases run at the same time while both APIs write.
//   3. Rollback. Only the previous release runs, API and worker, and processes new writes.
//
// Stopped, when a pending migration is not declared: the previous release is stopped, `migrate.js` runs, and this
// checkout must finish what the previous one left in the queue.
//
// Whenever a queue has been worked off, each version must be published and current, no job may have failed and no process
// may have logged an error. After the migration, the overlap and the rollback, search must find every file with its
// current text and none that was deleted.
//
// From 0.12.0 on a worker claims only the stages it knows. When the previous release is one of these, a job of a made-up
// stage waits in the queue from the start, and no worker may touch it. `--unknown-stage` queues it for an older release
// too, whose worker fails on it at every claim: that is how to see the rehearsal fail.
//
// The language model is the repository's stand-in (`examples/stub-model`) and embeddings are word hashes: no key, no
// download, no paid call. The rehearsal says nothing about quality. It does not cover web pages (`snapshot`), generated
// memory cues (`cue`), permanent deletion (`purge`), the vector index and object store of a larger deployment, or SDKs.

import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** A stage that no release has. */
const MADE_UP_STAGE = 'stage_of_a_later_release'
/** Work after publish. A worker queues it when it publishes a version, and a loop of its own runs it. */
const SIDE_STAGES = ['relate', 'classify', 'summarize', 'distill', 'cue']
const PORTS = { previous: 4031, current: 4032, model: 4033 }
const STEP_TIMEOUT_MS = 90_000
const REQUEST_TIMEOUT_MS = 30_000
/** Below the limit of the CI step, so that a hang ends with the state of the queue instead of a killed job. */
const TOTAL_TIMEOUT_MS = 270_000

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const at = args.indexOf(name)
  return at === -1 ? fallback : args[at + 1]
}
const required = (name) => option(name) ?? fail(`${name} is required`)

function fail(message) {
  throw new Error(message)
}

const checkouts = { previous: resolve(required('--previous')), current: resolve(option('--current', '.')) }
const urls = { admin: required('--admin-url'), owner: required('--owner-url'), runtime: required('--runtime-url') }
const engineDir = (release) => join(checkouts[release], 'apps', 'mirabase-engine')
const pg = createRequire(join(engineDir('current'), 'package.json'))('pg')

const root = mkdtempSync(join(tmpdir(), 'mirabase-rolling-'))
const running = new Set()
const started = Date.now()
const say = (line) => console.log(`[${String(Math.round((Date.now() - started) / 1000)).padStart(3)} s] ${line}`)

const sharedEnv = {
  PATH: process.env.PATH, HOME: root,
  MIRABASE_DEVELOPER_API: 'on', MIRABASE_HOST: '127.0.0.1', MIRABASE_STORAGE_ROOT: join(root, 'storage'),
  MIRABASE_DATABASE_URL: urls.runtime, MIRABASE_JOB_NOTIFY_DATABASE_URL: urls.runtime, MIRABASE_MIGRATION_DATABASE_URL: urls.owner,
  MIRABASE_OBJECT_STORE_DRIVER: 'local', MIRABASE_OBJECT_STORE_LOCAL_DIR: join(root, 'storage', 'objects'), MIRABASE_CAPTURE_ORIGIN_STORE: 'object',
  MIRABASE_SEARCH_PROJECTION_STORE: 'pg', MIRABASE_PG_DENSE_SEARCH: 'on', MIRABASE_EMBEDDING: 'hash',
  MIRABASE_ORPHAN_UPLOAD_CLEANUP_INTERVAL_SECONDS: '3600', MIRABASE_ORPHAN_UPLOAD_CLEANUP_BATCH_SIZE: '100', MIRABASE_IDEMPOTENCY_SWEEP_BATCH_SIZE: '100',
  MIRABASE_WORKERS: '2', MIRABASE_DB_POOL_SIZE: '12',
  // The optional layers that a self-hosted install turns on.
  MIRABASE_KNOWLEDGE_MAP: 'on', MIRABASE_MEMORY_EVIDENCE: 'on', MIRABASE_MEMORY_LINKING: 'on', MIRABASE_MEMORY_PROFILE: 'on', MIRABASE_EXPERIENCE: 'on',
  MIRABASE_MEMORY_DREAMING: 'on',
  // A one-time repair of data from before the first public release. It runs at startup, and a worker that is stopped
  // meanwhile logs it as an error.
  MIRABASE_LEGACY_LINEAGE_BACKFILL: 'off',
  LLM_BASE_URL: `http://127.0.0.1:${PORTS.model}/v1`, LLM_MODEL: 'stub-answer', LLM_API_KEY: 'stub-not-a-secret',
  MIRABASE_AUTO_SUMMARIZE_DELAY_SECONDS: '0', MIRABASE_AUTO_DISTILL_DELAY_SECONDS: '0',
  // The stand-in cannot write the "applies when" cues of a memory.
  MIRABASE_AUTO_CUES: 'off',
}

function start(name, script, { cwd = engineDir('current'), env = {}, scriptArgs = [] } = {}) {
  const child = spawn(process.execPath, [script, ...scriptArgs], { cwd, env: { ...sharedEnv, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  const started_ = { name, child, port: Number(env.MIRABASE_PORT), tail: [], errors: [], exit: undefined }
  let rest = ''
  const read = (chunk) => {
    const lines = (rest + String(chunk)).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) {
      if (line.includes('"level":"error"')) started_.errors.push(line)
      if (line.trim() !== '' && !line.includes('"level":"info"')) started_.tail.push(line)
    }
    started_.tail = started_.tail.slice(-20)
  }
  child.stdout.on('data', read)
  child.stderr.on('data', read)
  started_.exited = new Promise((done) => child.on('exit', (code) => { read('\n'); started_.exit = code ?? 1; running.delete(started_); done(started_.exit) }))
  running.add(started_)
  return started_
}

const describe = (process_) => `${process_.name}${process_.exit === undefined ? '' : ` stopped with exit code ${process_.exit}`}:\n${process_.tail.join('\n').slice(0, 3000)}`

/** Every error line counts: a worker can empty its queue and still fail on one job at every claim. */
function noErrors(process_) {
  if (process_.errors.length > 0) fail(`${process_.name} logged ${process_.errors.length} errors; the first:\n${process_.errors[0].slice(0, 700)}`)
}

async function stop(process_) {
  if (process_.exit !== undefined) return
  process_.child.kill('SIGTERM')
  const killer = setTimeout(() => process_.child.kill('SIGKILL'), 30_000)
  await process_.exited
  clearTimeout(killer)
}

/** Polls until `check` returns something other than undefined or false. `what` is a text, or a function called on timeout. */
async function waitFor(what, check, { timeoutMs = STEP_TIMEOUT_MS, everyMs = 300 } = {}) {
  const until = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value !== undefined && value !== false) return value
    if (Date.now() > until) fail(`timed out after ${timeoutMs / 1000} s waiting for ${typeof what === 'function' ? what() : what}`)
    await new Promise((next) => setTimeout(next, everyMs))
  }
}

/** Runs a command to its end and returns its exit code. */
async function finish(process_) {
  await waitFor(() => `the end of ${describe(process_)}`, () => process_.exit !== undefined)
  return process_.exit
}

async function healthy(process_, port) {
  await waitFor(() => `the start of ${describe(process_)}`, () => {
    if (process_.exit !== undefined) fail(describe(process_))
    return fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5_000) }).then((response) => response.status === 200, () => false)
  })
  return process_
}

async function main() {
  const database = new pg.Client({ connectionString: urls.admin })
  await database.connect()
  const rows = async (sql, params) => (await database.query(sql, params)).rows
  const waiting = () => rows(
    `SELECT stage, status, count(*)::int AS jobs FROM jobs WHERE status NOT IN ('done', 'cancelled') AND stage <> $1
      GROUP BY 1, 2 ORDER BY 1, 2`, [MADE_UP_STAGE])
  const giveUp = setTimeout(() => {
    void waiting().catch(() => 'unknown').then((queue) => {
      console.error(`rolling upgrade rehearsal failed: still running after ${TOTAL_TIMEOUT_MS / 1000} s; the queue: ${JSON.stringify(queue)}`)
      for (const process_ of running) process_.child.kill('SIGKILL')
      process.exit(1)
    })
  }, TOTAL_TIMEOUT_MS)
  try {
    await rehearse(rows, waiting)
  } finally {
    clearTimeout(giveUp)
    await Promise.all([...running].map(stop))
    await database.end()
    rmSync(root, { recursive: true, force: true })
  }
}

async function rehearse(rows, waiting) {
  const model = start('the stand-in model', join(checkouts.current, 'examples', 'stub-model', 'server.mjs'), {
    env: { STUB_MODEL_PORT: String(PORTS.model), STUB_MODEL_DOCUMENTS: 'on' },
  })
  await waitFor('the stand-in model', () => fetch(`http://127.0.0.1:${PORTS.model}/v1/models`).then(() => true, () => model.exit !== undefined && fail(describe(model))))

  // The starter's first start migrates, generates the deployment's secrets and opens a tenant with a key.
  const first = await healthy(start('the previous release', 'dist/starter/main.js', {
    cwd: engineDir('previous'), env: { MIRABASE_PORT: String(PORTS.previous), MIRABASE_PUBLIC_BASE_URL: `http://127.0.0.1:${PORTS.previous}` },
  }), PORTS.previous)
  const printed = start('the key', 'dist/starter/main.js', { cwd: engineDir('previous'), scriptArgs: ['env'] })
  await finish(printed)
  const key = /MIRABASE_API_KEY='?([^'\s]+)/u.exec(printed.tail.join('\n'))?.[1] ?? fail(`no key in the answer of ${describe(printed)}`)
  await stop(first)
  const secrets = secretsEnv(JSON.parse(readFileSync(join(sharedEnv.MIRABASE_STORAGE_ROOT, 'starter', 'secrets.json'), 'utf8')))

  const load = (release, file) => import(join(engineDir(release), 'dist', ...file))
  const version = (await load('previous', ['version.js'])).MIRABASE_ENGINE_VERSION
  const [major = 0, minor = 0] = version.split('.').map(Number)
  const plant = major > 0 || minor >= 12 || args.includes('--unknown-stage')
  const known = (await load('previous', ['jobs', 'types.js'])).JOB_STAGES
  const added = (await load('current', ['jobs', 'types.js'])).JOB_STAGES.filter((stage) => !known.includes(stage))
  say(`${version} is ready; stages this checkout adds: ${added.length === 0 ? 'none' : added.join(', ')}`)

  const serve = (release, role, port) => healthy(start(`the ${role === 'worker' ? 'worker' : 'API'} of ${release === 'previous' ? version : 'this checkout'}`, 'dist/developer-server.js', {
    cwd: engineDir(release),
    env: { ...secrets, MIRABASE_ROLE: role, MIRABASE_PORT: String(port), MIRABASE_PUBLIC_BASE_URL: `http://127.0.0.1:${port}` },
  }), port)
  const api = (release) => serve(release, 'ingest,retriever', PORTS[release])
  // A worker serves only /health and /metrics, on a port of its own, so that it can run beside its API.
  const worker = (release) => serve(release, 'worker', PORTS[release] + 10)

  const call = async (release, method, path, body) => {
    const text = typeof body === 'string'
    const response = await fetch(`http://127.0.0.1:${PORTS[release]}${path}`, {
      method, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'content-type': text ? 'text/markdown; charset=utf-8' : 'application/json' }) },
      ...(body === undefined ? {} : { body: text ? body : JSON.stringify(body) }),
    })
    const answer = await response.text()
    // A worker may hold the Space for a moment; the SDKs send such a request again.
    if (response.status === 409 && answer.includes('"retryable":true')) {
      await new Promise((next) => setTimeout(next, 100))
      return call(release, method, path, body)
    }
    if (!response.ok) fail(`the ${release} API answered ${response.status} to ${method} ${path}: ${answer.slice(0, 400)}`)
    return answer === '' ? {} : JSON.parse(answer)
  }

  let previous = await api('previous')
  const space = (await call('previous', 'GET', '/v2/spaces')).data?.[0]?.id ?? fail('no Space')
  /** Every file there is, with the day it states now, and the names of the deleted ones. */
  const files = new Map()
  const deleted = new Set()
  const pathOf = (name) => `/rolling/${name}.md`
  const fileUrl = (name) => `/v2/spaces/${encodeURIComponent(space)}/files?path=${encodeURIComponent(pathOf(name))}`
  const write = async (release, name, day) => {
    await call(release, 'PUT', fileUrl(name),
      `# ${name}\n\nThe ${name} release ships on ${day}. Tina owns the ${name} checklist and keeps it in the handbook.\n`)
    files.set(name, day)
  }
  let batches = 0
  /**
   * Each of `releases` writes `count` files, a conversation and a memory, and edits one file and deletes another that
   * the other release wrote, when there are such files.
   */
  const writeBatch = async (releases, count) => {
    batches += 1
    const older = [...files.keys()]
    for (let index = 0; index < count; index += 1) {
      for (const release of releases) await write(release, `${release}${batches}x${index}`, 'Friday')
    }
    for (const release of releases) {
      const [edited, removed] = older.filter((name) => !name.startsWith(release) && files.get(name) === 'Friday')
      if (edited !== undefined) await write(release, edited, 'Monday')
      if (removed !== undefined) {
        await call(release, 'DELETE', fileUrl(removed))
        files.delete(removed)
        deleted.add(removed)
      }
      await call(release, 'POST', '/v2/memories', { scope: 'project', space_id: space, kind: 'decision', text: `Decision ${batches} of the ${release} release: no meeting before ten.` })
      await call(release, 'POST', `/v2/spaces/${encodeURIComponent(space)}/ingest`, {
        kind: 'conversation', session_id: `${release}-${batches}`, messages: [{ role: 'user', content: `I prefer short release notes, number ${batches}.` }],
      })
    }
  }

  /** Waits until nothing is left to do, then checks what the processes logged and what the database holds. */
  const settled = async (processes) => {
    let queue = []
    await waitFor(() => `the queue to empty; it holds ${JSON.stringify(queue)}\n${processes.map(describe).join('\n')}`, async () => {
      for (const process_ of processes) if (process_.exit !== undefined) fail(describe(process_))
      // An extraction that meets a deleted file before its cleanup looks again a minute later (`deferWhileSoftDeleted`).
      await rows("UPDATE jobs SET run_after = now() WHERE status = 'queued' AND run_after > now() AND entry_id IN (SELECT id FROM entries WHERE deleted)")
      queue = await waiting()
      const stuck = queue.filter((row) => !['queued', 'running'].includes(row.status))
      if (stuck.length > 0) fail(`jobs that did not end well: ${JSON.stringify(stuck)}`)
      return queue.length === 0
    })
    processes.forEach(noErrors)
    const unpublished = await rows(
      `SELECT entry.id, entry.source_type, version.status FROM entries entry JOIN versions version ON version.id = entry.latest_version_id
        WHERE NOT entry.deleted AND (version.status <> 'published' OR entry.current_version_id IS DISTINCT FROM entry.latest_version_id)`)
    if (unpublished.length > 0) fail(`written, processed and still not published: ${JSON.stringify(unpublished)}`)
    if (!plant) return
    const planted = (await rows('SELECT status, attempts, claim_sequence::int AS claims FROM jobs WHERE stage = $1', [MADE_UP_STAGE]))[0]
    if (planted?.status !== 'queued' || planted.attempts !== 0 || planted.claims !== 0) fail(`a worker took the job of a stage it does not know: ${JSON.stringify(planted)}`)
  }

  /** Jobs this process finished, from its own counters. */
  const jobsRunBy = async (process_) => {
    const response = await fetch(`http://127.0.0.1:${process_.port}/metrics`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: { authorization: `Bearer ${secrets.MIRABASE_API_KEY}` } })
    if (!response.ok) fail(`${process_.name} answered ${response.status} to /metrics`)
    return [...(await response.text()).matchAll(/^mirabase_job_completed_total\{[^}]*\} (\d+)/gmu)].reduce((sum, match) => sum + Number(match[1]), 0)
  }

  const findAll = async (release) => {
    for (const [name, day] of files) {
      const found = JSON.stringify(await call(release, 'POST', '/v2/retrieval/search', { query: `When does the ${name} release ship?`, space_ids: [space] }))
      if (!found.includes(pathOf(name)) || !found.includes(`${name} release ships on ${day}`)) fail(`the ${release} API does not find ${pathOf(name)} with its current text (${day})`)
    }
    for (const name of deleted) {
      const found = JSON.stringify(await call(release, 'POST', '/v2/retrieval/search', { query: `When does the ${name} release ship?`, space_ids: [space] }))
      if (found.includes(pathOf(name))) fail(`the ${release} API still finds ${pathOf(name)}, which was deleted`)
    }
  }

  if (plant) {
    await rows(
      `INSERT INTO jobs (id, tenant, entry_id, version_id, stage)
       SELECT 'job_made_up', tenant, 'entry_made_up', 'version_made_up', $1 FROM collections WHERE id = $2`, [MADE_UP_STAGE, space])
  }
  await writeBatch(['previous'], 5)
  say(`${version} took ${files.size} files, a conversation and a memory without a worker; ${JSON.stringify(await waiting())}`)

  const migration = start('migrate-rolling.js', 'dist/migrate-rolling.js', { env: secrets })
  const code = await finish(migration)
  if (code === 3) {
    say(`a pending migration is not declared backward compatible: this upgrade needs a stop\n${migration.tail.join('\n')}`)
    console.log('::notice title=Rolling upgrade::A pending migration is not declared backward compatible, so the next release needs a stopped upgrade. Its changelog has to say so under "Migrations". The stopped upgrade is rehearsed instead.')
    await stop(previous)
    noErrors(previous)
    const stopped = start('migrate.js', 'dist/migrate.js', { env: secrets })
    if (await finish(stopped) !== 0) fail(describe(stopped))
    const current = await api('current')
    const finisher = await worker('current')
    await settled([finisher])
    await writeBatch(['current'], 3)
    await settled([finisher])
    await findAll('current')
    noErrors(current)
    say(`stopped upgrade: this checkout finished the queue of ${version}, and finds all ${files.size} files`)
    return
  }
  if (code !== 0) fail(describe(migration))
  await findAll('previous')
  const current = await api('current')
  say(`${version} goes on answering after the migration: ${migration.tail.at(-1) ?? 'no output'}`)

  for (const [from, to] of [['previous', 'current'], ['current', 'previous']]) {
    await writeBatch(['previous', 'current'], 8)
    const leaving = await worker(from)
    // Stopped as soon as work waits that this worker queued itself, before and after publish: the APIs queue `parse` only.
    await waitFor(() => `work queued by ${describe(leaving)}`, async () => {
      const own = (await waiting()).filter((row) => row.status === 'queued' && row.stage !== 'parse')
      return own.some((row) => SIDE_STAGES.includes(row.stage)) && own.some((row) => !SIDE_STAGES.includes(row.stage))
    }, { everyMs: 15 })
    await stop(leaving)
    noErrors(leaving)
    const handed = (await waiting()).filter((row) => row.stage !== 'parse')
    if (handed.length === 0) fail(`${leaving.name} left nothing of its own in the queue: the handover would prove nothing`)
    const taking = await worker(to)
    await settled([taking])
    await stop(taking)
    say(`handover: ${taking.name} finished what ${leaving.name} had queued (${handed.map((row) => `${row.jobs} ${row.stage}`).join(', ')})`)
  }

  const both = [await worker('previous'), await worker('current')]
  await writeBatch(['previous', 'current'], 12)
  await settled(both)
  const shares = await Promise.all(both.map(async (process_) => ({ name: process_.name, jobs: await jobsRunBy(process_) })))
  for (const share of shares) if (share.jobs === 0) fail(`${share.name} ran no job while both workers were up: the overlap proved nothing`)
  say(`overlap: ${shares.map((share) => `${share.name} ran ${share.jobs} jobs`).join(', ')}, and the queue is empty`)
  await Promise.all(both.map(stop))
  await findAll('previous')
  await findAll('current')
  noErrors(current)
  say(`both APIs find all ${files.size} files with their current text, and none of the ${deleted.size} deleted ones`)

  await stop(current)
  await stop(previous)
  noErrors(previous)
  previous = await api('previous')
  await writeBatch(['previous'], 3)
  const back = await worker('previous')
  await settled([back])
  await findAll('previous')
  noErrors(previous)
  say(`rollback: ${version} starts again on the migrated database, processes new writes and finds all ${files.size} files`)
}

/** The secrets the starter generated, as every process of a deployment gets them (`starter/starter-state.ts`). */
function secretsEnv(stored) {
  return {
    MIRABASE_API_KEY: stored.operatorKey,
    MIRABASE_OBJECT_STORE_KEY_SECRET: stored.objectKeySecret,
    MIRABASE_ACCOUNT_MEMORY_KEY_SECRET: stored.memoryKeySecret,
    ...(stored.apiKeySealKeys === undefined ? {} : { MIRABASE_API_KEY_SEAL_KEYS: stored.apiKeySealKeys }),
  }
}

main().catch((error) => {
  console.error(`rolling upgrade rehearsal failed: ${error.message}`)
  process.exitCode = 1
})
