// Micro-average exact directed triples within each document. A repeated prediction counts once.
// By default score the current build. --recorded scores saved predictions without loading any engine or model.
import { readFile } from "node:fs/promises"

const [path, mode, ...extra] = process.argv.slice(2)
if (!path || (mode !== undefined && mode !== "--recorded") || extra.length > 0) {
  throw new Error("Usage: node scripts/quality/ontology-relations.mjs cases.json [--recorded]")
}

const cases = JSON.parse(await readFile(path, "utf8"))
if (!Array.isArray(cases) || cases.length === 0) throw new Error("Expected a non-empty array of labeled cases")
const extract = mode === "--recorded" ? undefined
  : (await import("../../apps/mirabase-engine/dist/ontology/extract.js")).extractEntryKnowledge
const predicates = new Set(["reports_to", "member_of", "part_of", "responsible_for"])

function triples(data, index) {
  if (!Array.isArray(data)) throw new Error(`Case ${index}: expected a list of triples`)
  return new Set(data.map((row) => {
    if (!Array.isArray(row) || row.length !== 3 || !row.every((s) => typeof s === "string" && s.trim()) || !predicates.has(row[1])) {
      throw new Error(`Case ${index}: invalid directed triple`)
    }
    return JSON.stringify(row)
  }))
}

function predict(content, index) {
  const { entities, claims } = extract({ tenant: "evaluation", entryId: String(index), spaceId: "project", versionId: "v1", content })
  const name = (ref) => entities.find((node) => node.localKey === ref.ref && node.type === ref.type)?.displayName
  return claims.filter((claim) => claim.object && predicates.has(claim.predicate))
    .map((claim) => [name(claim.subject), claim.predicate, name(claim.object)])
}

const metrics = new Map()
for (const [index, row] of cases.entries()) {
  if (typeof row?.text !== "string" || !["en", "zh"].includes(row.lang)) throw new Error(`Case ${index}: expected text and lang (en or zh)`)
  const gold = triples(row.triples, index)
  const output = triples(extract ? predict(row.text, index) : row.predicted, index)
  for (const key of ["all", row.lang]) {
    const counts = metrics.get(key) ?? { documents: 0, tp: 0, fp: 0, fn: 0 }
    counts.documents++
    for (const t of output) {
      if (gold.has(t)) counts.tp++
      else counts.fp++
    }
    for (const t of gold) if (!output.has(t)) counts.fn++
    metrics.set(key, counts)
  }
}

const ratio = (a, b) => b === 0 ? null : a / b
const scores = Object.fromEntries(Array.from(metrics, ([key, counts]) => {
  const { tp, fp, fn } = counts
  return [key, { ...counts, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn), f1: ratio(2 * tp, 2 * tp + fp + fn) }]
}))
console.log(JSON.stringify({ source: extract ? "engine" : "recorded", scores }, null, 2))
