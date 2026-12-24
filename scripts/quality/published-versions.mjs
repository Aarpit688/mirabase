#!/usr/bin/env node
// Compares what main points at with what the registries serve, without credentials, as a fresh clone would see it:
//
// - every default engine image (the Compose files, the AWS template, the chart's appVersion and the all-in-one
//   image's ENGINE_IMAGE) exists on ghcr.io, by tag and, when pinned, by digest;
// - on Docker Hub, `latest` of mirabase/mirabase-engine and mirabase/mirabase is the image of the latest GitHub
//   release (the tag of that version exists and has the same digest), and the images the README files and
//   docs/troubleshooting.md name there are that release, once Docker Hub has it;
// - the lower bound on `mirabase` (PyPI) and `@mirabase/sdk` (npm) of every integration is a version that PyPI or npm
//   serves as its latest release or older.
//
//   node scripts/quality/published-versions.mjs [--report FILE]
//
// Exit status: 0 when everything matches, 1 when something drifted (the report says what), 2 when a registry could
// not be read (nothing is concluded). Read-only. .github/workflows/published-versions.yml runs it every day and keeps
// one issue open while something drifts.
//
// Between step 1 of a release (scripts/publish/pin-image.sh --tag-only) and the release workflow publishing the image,
// the default image tag does not exist yet; that is reported too, because a release that stops there leaves main
// pointing at an image nobody can pull.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ENGINE = 'ghcr.io/mirabase/mirabase-engine'
const HUB_REPOSITORIES = ['mirabase/mirabase-engine', 'mirabase/mirabase']

/** Compares two `X.Y.Z` (optionally `-rc.N`) versions; a pre-release sorts before its release. */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [core, pre] = v.split('-')
    return { core: core.split('.').map(Number), pre }
  }
  const left = parse(a)
  const right = parse(b)
  for (let i = 0; i < 3; i++) if ((left.core[i] ?? 0) !== (right.core[i] ?? 0)) return (left.core[i] ?? 0) - (right.core[i] ?? 0)
  if (left.pre === right.pre) return 0
  if (left.pre === undefined) return 1
  if (right.pre === undefined) return -1
  return left.pre.localeCompare(right.pre, 'en', { numeric: true })
}

/**
 * The default engine images of the deployment files. `files` maps a repository path to its text. Returns
 * { file, tag, digest } for each (digest undefined when pinned by tag only).
 */
export function defaultEngineImages(files) {
  const images = []
  const escaped = ENGINE.replace(/[\\^$.*+?()[\]{}|/]/gu, '\\$&')
  const reference = new RegExp(`${escaped}:([0-9][0-9A-Za-z.-]*)(?:@(sha256:[0-9a-f]{64}))?`, 'gu')
  for (const [file, text] of Object.entries(files)) {
    if (file.endsWith('Chart.yaml')) {
      const app = /^appVersion:\s*["']?([^"'\s]+)["']?\s*$/mu.exec(text)
      if (app !== null) images.push({ file, tag: app[1], digest: undefined })
      continue
    }
    for (const line of text.split('\n')) {
      // Only the defaults: `${MIRABASE_IMAGE:-…}` in Compose, `Default:` in the AWS template, `ARG ENGINE_IMAGE=` in
      // the all-in-one Dockerfile. Comments and documentation examples are not defaults.
      if (line.trim().startsWith('#')) continue
      if (!/\$\{MIRABASE_IMAGE:-|^\s*Default:|^ARG\s+ENGINE_IMAGE=/u.test(line)) continue
      for (const match of line.matchAll(reference)) images.push({ file, tag: match[1], digest: match[2] })
    }
  }
  return images
}

/**
 * The images the documentation runs from Docker Hub: { file, line, repository, version } for each
 * `mirabase/mirabase-engine:X.Y.Z` and `mirabase/mirabase:X.Y.Z` that is not on another registry.
 */
export function hubDocImages(files) {
  const images = []
  for (const [file, text] of Object.entries(files)) {
    for (const [index, line] of text.split('\n').entries()) {
      for (const match of line.matchAll(/(?<![\w./-])(?:docker\.io\/)?(mirabase\/mirabase(?:-engine)?):([0-9]+\.[0-9]+\.[0-9]+)/gu))
        images.push({ file, line: index + 1, repository: match[1], version: match[2] })
    }
  }
  return images
}

/** The lower bounds on the SDK of the integrations: { file, package, registry, bound }. */
export function sdkLowerBounds(files) {
  const bounds = []
  for (const [file, text] of Object.entries(files)) {
    if (file.endsWith('pyproject.toml')) {
      for (const match of text.matchAll(/["']mirabase\s*>=\s*([0-9][0-9.]*)/gu)) bounds.push({ file, package: 'mirabase', registry: 'PyPI', bound: match[1] })
    } else if (file.endsWith('package.json')) {
      const json = JSON.parse(text)
      for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
        const range = json[field]?.['@mirabase/sdk']
        const match = typeof range === 'string' ? /(?:>=|\^|~)\s*([0-9]+\.[0-9]+\.[0-9]+)/u.exec(range) : null
        if (match !== null) bounds.push({ file, package: '@mirabase/sdk', registry: 'npm', bound: match[1] })
      }
    }
  }
  return bounds
}

/**
 * The drift, one message per problem. `state` holds what the registries answered:
 *   ghcr: Map of `tag` or `tag@digest` -> true when ghcr.io serves it
 *   release: the tag of the latest GitHub release (`v0.11.4`)
 *   hub: { [repository]: { latest: digest or undefined, [version]: digest or undefined } }
 *   published: { PyPI: latest version of mirabase, npm: latest version of @mirabase/sdk }
 */
export function driftProblems({ images, bounds, hubDocs = [] }, state) {
  const problems = []
  for (const image of images) {
    const ref = image.digest === undefined ? image.tag : `${image.tag}@${image.digest}`
    if (state.ghcr.get(ref) !== true)
      problems.push(`\`${image.file}\` defaults to \`${ENGINE}:${ref}\`, which ghcr.io does not serve, so it cannot be pulled (Compose falls back to building it from source). Publish the release, or move the default back to the last published image.`)
  }
  const version = state.release.replace(/^v/u, '')
  for (const repository of HUB_REPOSITORIES) {
    const tags = state.hub[repository] ?? {}
    if (tags[version] === undefined) problems.push(`Docker Hub \`${repository}\` has no \`${version}\`, the latest GitHub release (${state.release}); \`latest\` there is still an older image.`)
    else if (tags.latest !== tags[version]) problems.push(`Docker Hub \`${repository}:latest\` (${tags.latest ?? 'missing'}) is not \`${version}\` (${tags[version]}), the latest GitHub release.`)
  }
  for (const doc of hubDocs) {
    // A release Docker Hub does not have yet is reported above; until it does, the documentation rightly names an older one.
    if (doc.version !== version && state.hub[doc.repository]?.[version] !== undefined)
      problems.push(`\`${doc.file}:${doc.line}\` runs \`${doc.repository}:${doc.version}\` from Docker Hub, which has \`${version}\`, the latest GitHub release. Move the line (docs/releasing.md, step 4).`)
  }
  for (const bound of bounds) {
    const latest = state.published[bound.registry]
    if (latest === undefined || compareVersions(bound.bound, latest) > 0)
      problems.push(`\`${bound.file}\` requires \`${bound.package}\` ${bound.bound} or newer, but ${bound.registry} serves ${latest ?? 'no release'}: the published integration cannot be installed. Keep the bound at the last published version until the release publishes.`)
  }
  return problems
}

function filesUnder(root, dir, predicate) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name.startsWith('.') ? [] : filesUnder(root, path, predicate)
    return predicate(path) ? [path] : []
  })
}

async function getJson(url, headers = {}) {
  let lastError
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) })
      if (response.status === 404) return undefined
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return await response.json()
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)))
    }
  }
  throw new Error(`${url}: ${lastError.message}`)
}

async function ghcrServes(name, reference, token) {
  const accept = [
    'application/vnd.oci.image.index.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
    'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.docker.distribution.manifest.v2+json',
  ].join(', ')
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(`https://ghcr.io/v2/${name}/manifests/${reference}`, {
      method: 'HEAD',
      headers: { Authorization: `Bearer ${token}`, Accept: accept },
      signal: AbortSignal.timeout(30_000),
    }).catch(() => undefined)
    if (response?.ok) return { ok: true, digest: response.headers.get('docker-content-digest') }
    if (response?.status === 404) return { ok: false }
    await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)))
  }
  throw new Error(`ghcr.io ${name}:${reference}: no answer`)
}

async function readState(images) {
  const name = ENGINE.replace(/^ghcr\.io\//u, '')
  const { token } = await getJson(`https://ghcr.io/token?service=ghcr.io&scope=repository:${name}:pull`)
  const ghcr = new Map()
  for (const image of images) {
    const byTag = await ghcrServes(name, image.tag, token)
    if (image.digest === undefined) ghcr.set(image.tag, byTag.ok)
    else {
      // Pinned by digest: the digest must exist and the tag must still point at it.
      const byDigest = await ghcrServes(name, image.digest, token)
      ghcr.set(`${image.tag}@${image.digest}`, byDigest.ok && byTag.ok && byTag.digest === image.digest)
    }
  }
  const githubHeaders = process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}
  const release = (await getJson('https://api.github.com/repos/mirabase/mirabase/releases/latest', githubHeaders)).tag_name
  const version = release.replace(/^v/u, '')
  const hub = {}
  for (const repository of HUB_REPOSITORIES) {
    hub[repository] = {}
    for (const tag of ['latest', version]) hub[repository][tag] = (await getJson(`https://hub.docker.com/v2/repositories/${repository}/tags/${tag}`))?.digest
  }
  const published = {
    PyPI: (await getJson('https://pypi.org/pypi/mirabase/json'))?.info?.version,
    npm: (await getJson('https://registry.npmjs.org/@mirabase%2Fsdk'))?.['dist-tags']?.latest,
  }
  return { ghcr, release, hub, published }
}

/** The README in every language: README.md at the root, its translations in docs/i18n/. */
export function readmeFiles(root) {
  return ['README.md', ...filesUnder(root, 'docs/i18n', (path) => /\/README\.[\w-]+\.md$/u.test(path)).sort()]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const reportFile = args.includes('--report') ? args[args.indexOf('--report') + 1] : undefined
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const read = (paths) => Object.fromEntries(paths.map((path) => [path, readFileSync(join(root, path), 'utf8')]))
  const images = defaultEngineImages(read(['compose.quickstart.yml', 'docker-compose.yml', 'deploy/aws/mirabase.yaml', 'deploy/helm/mirabase/Chart.yaml', 'deploy/all-in-one/Dockerfile']))
  const bounds = sdkLowerBounds(read([
    ...filesUnder(root, 'integrations/python', (path) => path.endsWith('/pyproject.toml')),
    ...filesUnder(root, 'integrations', (path) => path.endsWith('/package.json') && !path.startsWith('integrations/python/')),
  ]))
  const hubDocs = hubDocImages(read([...readmeFiles(root), 'docs/troubleshooting.md']))
  let state
  try {
    state = await readState(images)
  } catch (error) {
    console.error(`published versions: could not read a registry, nothing concluded: ${error.message}`)
    process.exit(2)
  }
  const problems = driftProblems({ images, bounds, hubDocs }, state)
  const report = problems.length === 0
    ? 'Every default image exists, Docker Hub serves the latest release as `latest`, the documentation names it, and every SDK lower bound is published.\n'
    : `${problems.map((problem) => `- ${problem}`).join('\n')}\n`
  if (reportFile !== undefined) writeFileSync(reportFile, report)
  process.stdout.write(report)
  if (problems.length > 0) process.exit(1)
}
