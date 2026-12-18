// node --test scripts/quality/*.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { compareVersions, newestSecurityRelease, nodeBases, nodePinProblems } from './node-security-pin.mjs'

const index = [
  { version: 'v26.3.0', security: true },
  { version: 'v24.24.0', security: true },
  { version: 'v24.23.0', security: false },
  { version: 'v24.22.3', security: true },
  { version: 'v24.22.1', security: true },
  { version: 'v24.19.0', security: false },
  { version: 'v24.9.0', security: true },
]
const dockerfile = (build, run) => `FROM node:${build}-bookworm-slim@sha256:${'a'.repeat(64)} AS build
RUN true
FROM node:${run}-alpine3.23@sha256:${'b'.repeat(64)}
`

test('compares versions by number, not as text', () => {
  assert.ok(compareVersions('24.10.0', '24.9.0') > 0)
  assert.equal(compareVersions('24.24.0', '24.24.0'), 0)
})

test('reads the node bases of a Dockerfile', () => {
  assert.deepEqual(nodeBases(dockerfile('24.19.0', '24.19.0')), [{ line: 1, version: '24.19.0' }, { line: 3, version: '24.19.0' }])
  assert.equal(newestSecurityRelease(index, '24'), '24.24.0')
  assert.equal(newestSecurityRelease(index, '22'), undefined)
})

test('fails when the pinned Node is older than the newest security release of its line, and names the ones missed', () => {
  const problems = nodePinProblems(dockerfile('24.19.0', '24.19.0'), 'Dockerfile', index).join('\n')
  assert.match(problems, /Node 24\.19\.0 is older than the newest Node 24 security release, 24\.24\.0 \(missing 24\.22\.1, 24\.22\.3, 24\.24\.0\)/u)
  assert.deepEqual(nodePinProblems(dockerfile('24.24.0', '24.24.0'), 'Dockerfile', index), [])
  // A newer release that is not a security release is not required, and a newer major line does not count.
  assert.deepEqual(nodePinProblems(dockerfile('24.24.0', '24.24.0'), 'Dockerfile', [...index, { version: 'v24.25.0', security: false }]), [])
})

test('fails when the stages build and run with different Node versions, also offline', () => {
  assert.match(nodePinProblems(dockerfile('24.24.0', '24.23.0'), 'Dockerfile', undefined).join('\n'), /different Node versions \(line 1: 24\.24\.0, line 3: 24\.23\.0\)/u)
  assert.deepEqual(nodePinProblems(dockerfile('24.19.0', '24.19.0'), 'Dockerfile', undefined), [])
  assert.deepEqual(nodePinProblems('FROM alpine@sha256:x\n', 'Dockerfile', undefined), ['Dockerfile: no FROM node:X.Y.Z base'])
})

test('the engine Dockerfile builds and runs with one Node version', () => {
  const text = readFileSync(new URL('../../apps/mirabase-engine/Dockerfile', import.meta.url), 'utf8')
  assert.ok(nodeBases(text).length >= 2)
  assert.deepEqual(nodePinProblems(text, 'apps/mirabase-engine/Dockerfile', undefined), [])
})
