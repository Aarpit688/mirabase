// node --test scripts/quality/*.test.mjs
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { compareVersions, defaultEngineImages, driftProblems, hubDocImages, readmeFiles, sdkLowerBounds } from './published-versions.mjs'

const digest = `sha256:${'c'.repeat(64)}`

test('compares release versions, a pre-release before its release', () => {
  assert.ok(compareVersions('0.11.10', '0.11.9') > 0)
  assert.ok(compareVersions('0.12.0-rc.1', '0.12.0') < 0)
  assert.ok(compareVersions('0.12.0-rc.10', '0.12.0-rc.9') > 0)
  assert.equal(compareVersions('0.11.5', '0.11.5'), 0)
})

test('reads only the default engine images, by tag or by tag and digest', () => {
  const images = defaultEngineImages({
    'compose.quickstart.yml': '  # e.g. ghcr.io/mirabase/mirabase-engine:0.1.0\n  image: ${MIRABASE_IMAGE:-ghcr.io/mirabase/mirabase-engine:0.11.5}\n',
    'docker-compose.yml': `  image: \${MIRABASE_IMAGE:-ghcr.io/mirabase/mirabase-engine:0.11.4@${digest}}\n`,
    'deploy/aws/mirabase.yaml': '    Default: ghcr.io/mirabase/mirabase-engine:0.11.5\n    Description: pin ghcr.io/mirabase/mirabase-engine:0.1.0@sha256:…\n',
    'deploy/helm/mirabase/Chart.yaml': 'version: 0.11.5\nappVersion: "0.11.5"\n',
    'deploy/all-in-one/Dockerfile': `#   --build-arg ENGINE_IMAGE=ghcr.io/mirabase/mirabase-engine:0.0.1\nARG ENGINE_IMAGE=ghcr.io/mirabase/mirabase-engine:0.11.4@${digest}\n`,
  })
  assert.deepEqual(images, [
    { file: 'compose.quickstart.yml', tag: '0.11.5', digest: undefined },
    { file: 'docker-compose.yml', tag: '0.11.4', digest },
    { file: 'deploy/aws/mirabase.yaml', tag: '0.11.5', digest: undefined },
    { file: 'deploy/helm/mirabase/Chart.yaml', tag: '0.11.5', digest: undefined },
    { file: 'deploy/all-in-one/Dockerfile', tag: '0.11.4', digest },
  ])
})

test('reads the SDK lower bounds of Python and TypeScript integrations, not the links to the checkout', () => {
  assert.deepEqual(sdkLowerBounds({
    'a/pyproject.toml': 'dependencies = ["mirabase>=0.11.5,<0.12", "langchain-core>=1.0,<2"]\n',
    'b/package.json': JSON.stringify({ peerDependencies: { '@mirabase/sdk': '>=0.11.5 <0.12.0' }, devDependencies: { '@mirabase/sdk': 'link:../.sdk' } }),
    'c/package.json': JSON.stringify({ dependencies: { '@mirabase/sdk': '^0.11.3' } }),
  }), [
    { file: 'a/pyproject.toml', package: 'mirabase', registry: 'PyPI', bound: '0.11.5' },
    { file: 'b/package.json', package: '@mirabase/sdk', registry: 'npm', bound: '0.11.5' },
    { file: 'c/package.json', package: '@mirabase/sdk', registry: 'npm', bound: '0.11.3' },
  ])
})

const images = [{ file: 'compose.quickstart.yml', tag: '0.11.5', digest: undefined }, { file: 'docker-compose.yml', tag: '0.11.4', digest }]
const bounds = [{ file: 'a/pyproject.toml', package: 'mirabase', registry: 'PyPI', bound: '0.11.5' }]
const healthy = {
  ghcr: new Map([['0.11.5', true], [`0.11.4@${digest}`, true]]),
  release: 'v0.11.5',
  hub: { 'mirabase/mirabase-engine': { latest: 'sha256:e', '0.11.5': 'sha256:e' }, 'mirabase/mirabase': { latest: 'sha256:a', '0.11.5': 'sha256:a' } },
  published: { PyPI: '0.11.5', npm: '0.11.5' },
}

test('reports nothing when main and the registries agree', () => {
  assert.deepEqual(driftProblems({ images, bounds }, healthy), [])
})

test('reports a default image nobody can pull, a stale Docker Hub latest and an unpublished lower bound', () => {
  const problems = driftProblems({ images, bounds }, {
    ghcr: new Map([['0.11.5', false], [`0.11.4@${digest}`, true]]),
    release: 'v0.11.5',
    hub: { 'mirabase/mirabase-engine': { latest: 'sha256:old', '0.11.5': 'sha256:e' }, 'mirabase/mirabase': { latest: 'sha256:old', '0.11.5': undefined } },
    published: { PyPI: '0.11.4', npm: '0.11.5' },
  }).join('\n')
  assert.match(problems, /`compose\.quickstart\.yml` defaults to `ghcr\.io\/mirabase\/mirabase-engine:0\.11\.5`, which ghcr\.io does not serve/u)
  assert.doesNotMatch(problems, /docker-compose\.yml/u)
  assert.match(problems, /Docker Hub `mirabase\/mirabase-engine:latest` \(sha256:old\) is not `0\.11\.5`/u)
  assert.match(problems, /Docker Hub `mirabase\/mirabase` has no `0\.11\.5`/u)
  assert.match(problems, /`a\/pyproject\.toml` requires `mirabase` 0\.11\.5 or newer, but PyPI serves 0\.11\.4/u)
})

test('reads the Docker Hub images of the documentation, not those of ghcr.io', () => {
  assert.deepEqual(hubDocImages({
    'README.md': 'docker run mirabase/mirabase:0.11.4\nMIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.5 ghcr.io/mirabase/mirabase-engine:0.11.3',
  }), [
    { file: 'README.md', line: 1, repository: 'mirabase/mirabase', version: '0.11.4' },
    { file: 'README.md', line: 2, repository: 'mirabase/mirabase-engine', version: '0.11.5' },
  ])
})

test('reports documentation behind Docker Hub, but not while Docker Hub lacks the release', () => {
  const hubDocs = [
    { file: 'README.md', line: 1, repository: 'mirabase/mirabase', version: '0.11.4' },
    { file: 'README.md', line: 2, repository: 'mirabase/mirabase-engine', version: '0.11.5' },
  ]
  const problems = driftProblems({ images, bounds, hubDocs }, healthy)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /`README\.md:1` runs `mirabase\/mirabase:0\.11\.4` from Docker Hub, which has `0\.11\.5`/u)
  const missing = driftProblems({ images, bounds, hubDocs }, { ...healthy, hub: { ...healthy.hub, 'mirabase/mirabase': { latest: 'sha256:a' } } })
  assert.equal(missing.length, 1)
  assert.match(missing[0], /has no `0\.11\.5`/u)
})

test('finds the default images and the SDK lower bounds of this repository', () => {
  const root = new URL('../../', import.meta.url)
  const read = (path) => readFileSync(new URL(path, root), 'utf8')
  const files = ['compose.quickstart.yml', 'docker-compose.yml', 'deploy/aws/mirabase.yaml', 'deploy/helm/mirabase/Chart.yaml', 'deploy/all-in-one/Dockerfile']
  assert.equal(defaultEngineImages(Object.fromEntries(files.map((f) => [f, read(f)]))).length, files.length)
  // Per README the starter's engine image twice and the all-in-one image once; the engine image once in troubleshooting.
  const readmes = readmeFiles(fileURLToPath(root))
  assert.equal(readmes.length, 7)
  assert.equal(hubDocImages(Object.fromEntries([...readmes, 'docs/troubleshooting.md'].map((f) => [f, read(f)]))).length, readmes.length * 3 + 1)
  const python = readdirSync(new URL('integrations/python/', root), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
    .map((entry) => `integrations/python/${entry.name}/pyproject.toml`)
  const pyBounds = sdkLowerBounds(Object.fromEntries(python.map((f) => [f, read(f)])))
  assert.equal(pyBounds.length, python.length)
})
