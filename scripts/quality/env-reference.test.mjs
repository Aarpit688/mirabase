// node --test scripts/quality/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { descriptionProblems, tierProblems } from './env-reference.mjs'

const scanned = (runtime, testOnly = []) => ({
  runtime: runtime.map((name) => ({ name })),
  testOnly: testOnly.map((name) => ({ name })),
})

test('accepts runtime variables with a tier and a description', () => {
  const curated = { A_ONE: { tier: 'common', description: 'one' } }
  assert.deepEqual(tierProblems(scanned(['A_ONE']), curated), [])
  assert.deepEqual(descriptionProblems(scanned(['A_ONE']), curated), [])
})

test('reports a missing or unknown tier', () => {
  const problems = tierProblems(scanned(['A_ONE', 'A_TWO']), { A_TWO: { tier: 'sometimes' } })
  assert.equal(problems.length, 2)
  assert.match(problems[0], /^A_ONE: no tier/)
  assert.match(problems[1], /^A_TWO: no tier/)
})

test('reports a hosted-only variable marked required', () => {
  const problems = tierProblems(scanned(['A_ONE']), { A_ONE: { tier: 'required' } }, ['A_ONE'])
  assert.deepEqual(problems, ['A_ONE: a Mirabase Cloud setting cannot be required'])
})

test('reports a test-only variable with a tier', () => {
  const problems = tierProblems(scanned([], ['A_ONE']), { A_ONE: { tier: 'common' } })
  assert.deepEqual(problems, ['A_ONE: only tests read it, so it has no tier'])
})

test('reports a missing or empty description', () => {
  const curated = { A_TWO: { description: '' }, A_THREE: { description: '  ' } }
  const problems = descriptionProblems(scanned(['A_ONE', 'A_TWO', 'A_THREE']), curated)
  assert.deepEqual(problems.map((problem) => problem.split(':')[0]), ['A_ONE', 'A_TWO', 'A_THREE'])
})

test('excuses a variable listed in undescribed', () => {
  assert.deepEqual(descriptionProblems(scanned(['A_ONE']), {}, ['A_ONE']), [])
})

test('reports an undescribed name that now has a description or is no longer read', () => {
  const curated = { A_ONE: { description: 'one' } }
  const problems = descriptionProblems(scanned(['A_ONE']), curated, ['A_ONE', 'A_GONE'])
  assert.equal(problems.length, 2)
  assert.match(problems[0], /^A_ONE: has a description/)
  assert.match(problems[1], /^A_GONE: listed in undescribed/)
})
