#!/usr/bin/env node
// Checks the pins of a Dockerfile: every base image by digest, and every Alpine package of the runtime stage (the last
// FROM) at an exact revision. A tag or a bare package name builds today and resolves to something else tomorrow, with
// no change in the repository: the same commit would ship a different runtime.
//
//   node scripts/quality/dockerfile-pins.mjs [Dockerfile ...]   (default: apps/mirabase-engine/Dockerfile)
//
// A base named by a global ARG (`ARG BASE=image@sha256:…` then `FROM ${BASE}`) is checked by its default.
//
// It checks that the pins are there, not that they are current: a revision that Alpine has dropped still fails the
// build, which the daily cold build catches (.github/workflows/image-cold-build.yml). The Alpine revisions are moved
// every day by .github/workflows/apk-pins-refresh.yml (scripts/quality/apk-pins-refresh.mjs, which also uses
// `apkPackages` below and refuses to write pins this check rejects).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const DIGEST = /@sha256:[0-9a-f]{64}(?:\s|$)/u

/** Joins lines continued with a backslash, keeping the number of the first one, and drops comments. */
function instructions(text) {
  const out = []
  let current
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim()
    if (current === undefined && (line === '' || line.startsWith('#'))) return
    if (current === undefined) current = { line: index + 1, text: '' }
    else if (line.startsWith('#')) return
    current.text += ` ${line.replace(/\\$/u, '')}`
    if (!line.endsWith('\\')) {
      out.push({ line: current.line, text: current.text.trim() })
      current = undefined
    }
  })
  return out
}

/** The package arguments of each `apk add` in a RUN instruction (flags left out). */
export function apkPackages(run) {
  return [...run.matchAll(/\bapk\s+add\b([^;&|]*)/gu)].flatMap((match) => match[1].trim().split(/\s+/u))
    .filter((word) => word !== '' && !word.startsWith('-'))
}

/** Returns one message per missing pin, with its line number; empty when every pin is in place. */
export function dockerfilePinProblems(text, name = 'Dockerfile') {
  const steps = instructions(text)
  const stages = new Set()
  const problems = []
  // `ARG NAME=default` before the first FROM can name the base (deploy/all-in-one/Dockerfile: the release passes the
  // signed digest of its own engine image). What is checked is the default, the base of a build without arguments.
  const globalArgs = new Map()
  let runtimeStart = -1
  steps.forEach((step, index) => {
    const arg = /^ARG\s+([A-Za-z_][A-Za-z0-9_]*)(?:=(\S*))?$/iu.exec(step.text)
    if (arg !== null && runtimeStart < 0) globalArgs.set(arg[1], arg[2])
    const from = /^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/iu.exec(step.text)
    if (from === null) return
    runtimeStart = index
    const reference = from[1].replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/gu, (_, braced, bare) => globalArgs.get(braced ?? bare) ?? '')
    const shown = reference === from[1] ? from[1] : `${from[1]} (default ${reference || 'empty'})`
    // `FROM build` continues an earlier stage; only images from a registry need a digest.
    if (!stages.has(reference.toLowerCase()) && !DIGEST.test(`${reference} `)) problems.push(`${name}:${step.line}: FROM ${shown} has no @sha256: digest`)
    if (from[2] !== undefined) stages.add(from[2].toLowerCase())
  })
  if (runtimeStart < 0) return [`${name}: no FROM instruction`]
  for (const step of steps.slice(runtimeStart)) {
    if (!/^RUN\s/iu.test(step.text)) continue
    for (const pkg of apkPackages(step.text)) {
      if (!/^[a-z0-9][a-z0-9._+-]*=[^=<>~\s]+$/iu.test(pkg)) problems.push(`${name}:${step.line}: apk package ${pkg} is not pinned to an exact revision (name=revision)`)
    }
  }
  return problems
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2)
  const problems = (files.length === 0 ? ['apps/mirabase-engine/Dockerfile'] : files)
    .flatMap((file) => dockerfilePinProblems(readFileSync(file, 'utf8'), file))
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) process.exit(1)
  console.log('dockerfile pins: every base by digest, every runtime package at an exact revision')
}
