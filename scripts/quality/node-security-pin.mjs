#!/usr/bin/env node
// Checks the Node.js version the engine image is built and run with (the `FROM node:X.Y.Z-…` lines of
// apps/mirabase-engine/Dockerfile):
//
// - every stage names the same version: the node that runs dist is the node that compiled it (the Dockerfile says why);
// - unless --offline, that version is not older than the newest security release of its major line, read from
//   https://nodejs.org/dist/index.json (`"security": true`). A newer release that is not a security release is not
//   required.
//
//   node scripts/quality/node-security-pin.mjs [--offline] [--index FILE] [Dockerfile ...]
//
// --index reads a saved copy of index.json instead of downloading it. Exit status: 1 when a check fails, 2 when
// index.json could not be read. The online check depends on the day it runs, so it is not a pull request check:
// .github/workflows/published-versions.yml runs it every day and opens an issue when it fails. CI's lint job runs the
// --offline part on every pull request.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const INDEX_URL = 'https://nodejs.org/dist/index.json'

/** Compares two `X.Y.Z` versions. */
export function compareVersions(a, b) {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i]
  return 0
}

/** The `node:X.Y.Z…` bases of a Dockerfile, each with its line number and version. */
export function nodeBases(text) {
  const bases = []
  text.split('\n').forEach((line, index) => {
    const match = /^\s*FROM\s+(?:--platform=\S+\s+)?(?:docker\.io\/)?(?:library\/)?node:(\d+\.\d+\.\d+)\S*/iu.exec(line)
    if (match !== null) bases.push({ line: index + 1, version: match[1] })
  })
  return bases
}

/** The newest release of a major line marked as a security release in index.json, or undefined. */
export function newestSecurityRelease(index, major) {
  return index
    .filter((release) => release.security === true && release.version.startsWith(`v${major}.`))
    .map((release) => release.version.slice(1))
    .sort(compareVersions)
    .at(-1)
}

/** One message per problem; `index` is the parsed index.json, or undefined for the offline checks only. */
export function nodePinProblems(text, name, index) {
  const bases = nodeBases(text)
  if (bases.length === 0) return [`${name}: no FROM node:X.Y.Z base`]
  const problems = []
  const versions = [...new Set(bases.map((base) => base.version))]
  if (versions.length > 1)
    problems.push(`${name}: the stages use different Node versions (${bases.map((base) => `line ${base.line}: ${base.version}`).join(', ')}); build and run with the same one`)
  if (index === undefined) return problems
  for (const version of versions) {
    const major = version.split('.')[0]
    const security = newestSecurityRelease(index, major)
    if (security === undefined) continue
    if (compareVersions(version, security) < 0) {
      const missed = index
        .filter((release) => release.security === true && release.version.startsWith(`v${major}.`))
        .map((release) => release.version.slice(1))
        .filter((release) => compareVersions(release, version) > 0)
        .sort(compareVersions)
      problems.push(
        `${name}: Node ${version} is older than the newest Node ${major} security release, ${security} (missing ${missed.join(', ')}); move every node base to ${security} or newer, by tag and digest`,
      )
    }
  }
  return problems
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const offline = args.includes('--offline')
  const indexAt = args.indexOf('--index')
  const indexFile = indexAt >= 0 ? args[indexAt + 1] : undefined
  const files = args.filter((arg, i) => !arg.startsWith('--') && (indexAt < 0 || i !== indexAt + 1))
  let index
  if (!offline) {
    if (indexFile !== undefined) index = JSON.parse(readFileSync(indexFile, 'utf8'))
    else {
      try {
        const response = await fetch(INDEX_URL, { signal: AbortSignal.timeout(60_000) })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        index = await response.json()
      } catch (error) {
        // Exit 2: nothing concluded (published-versions.yml then leaves its issue as it is).
        console.error(`node pin: could not read ${INDEX_URL}: ${error.message}`)
        process.exit(2)
      }
    }
  }
  const problems = (files.length === 0 ? ['apps/mirabase-engine/Dockerfile'] : files)
    .flatMap((file) => nodePinProblems(readFileSync(file, 'utf8'), file, index))
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) process.exit(1)
  console.log(offline ? 'node pin: every stage uses the same Node version' : 'node pin: every stage uses the same Node version, and no Node security release is missing')
}
