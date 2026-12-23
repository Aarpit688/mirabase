// node --test scripts/quality/*.test.mjs
// docs/monitoring.md promises that every metric and label in the alert rules and the dashboard exists in the engine.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (path) => readFileSync(join(root, path), 'utf8')
const rules = read('deploy/monitoring/prometheus/mirabase-alerts.yaml')

/** The labels of every metric the engine defines, by the names Prometheus stores its series under. */
function engineMetrics() {
  const metrics = new Map()
  const source = 'apps/mirabase-engine/src'
  for (const file of readdirSync(join(root, source), { recursive: true })) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue
    const definitions = /\b(counter|gauge|histogram)\(\s*"(mirabase_\w+)",\s*"(?:[^"\\]|\\.)*",?\s*(?:\[([^\]]*)\])?/gu
    for (const [, kind, name, list = ''] of read(join(source, file)).matchAll(definitions)) {
      const labels = [...list.matchAll(/"(\w+)"/gu)].map((match) => match[1])
      if (kind !== 'histogram') metrics.set(name, labels)
      else for (const suffix of ['_bucket', '_sum', '_count']) metrics.set(name + suffix, suffix === '_bucket' ? [...labels, 'le'] : labels)
    }
  }
  return metrics
}

/** Every PromQL expression of the rules and the dashboard. */
function expressions() {
  const found = [...rules.matchAll(/^ +expr: (?:\|\n((?: {10,}.*\n)+)|(.+)\n)/gmu)].map((match) => match[1] ?? match[2])
  assert.equal(found.length, rules.match(/- alert:/gu).length)
  const visit = (value) => {
    if (value === null || typeof value !== 'object') return
    if (typeof value.expr === 'string') found.push(value.expr)
    for (const child of Object.values(value)) visit(child)
  }
  visit(JSON.parse(read('deploy/monitoring/grafana/mirabase-dashboard.json')))
  return found
}

test('the alert rules and the dashboard use only metrics and labels the engine defines', () => {
  const metrics = engineMetrics()
  const problems = []
  let used = 0
  for (const expression of expressions()) {
    const known = new Set(['instance', 'job'])
    for (const [, name, selector = ''] of expression.matchAll(/\b(mirabase_\w+)(?:\{([^}]*)\})?/gu)) {
      used += 1
      const labels = metrics.get(name)
      if (labels === undefined) problems.push(`${name} is not a metric of the engine`)
      for (const label of labels ?? []) known.add(label)
      for (const [, label] of selector.matchAll(/(\w+)\s*(?:=~|!~|!=|=)\s*"/gu)) {
        if (labels !== undefined && !labels.includes(label) && label !== 'instance' && label !== 'job') problems.push(`${name} has no label ${label}`)
      }
    }
    for (const [, list] of expression.matchAll(/\b(?:by|without)\s*\(([^)]*)\)/gu)) {
      for (const label of list.split(',').map((item) => item.trim())) if (!known.has(label)) problems.push(`no metric in "${expression.trim()}" has the label ${label}`)
    }
  }
  assert.deepEqual(problems, [])
  assert.ok(used > 50, `only ${used} uses found: the expressions are not read any more`)
})

test('the Helm chart ships the same rules', () => {
  assert.equal(read('deploy/helm/mirabase/files/mirabase-alerts.yaml'), rules)
})
