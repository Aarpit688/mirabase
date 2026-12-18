#!/usr/bin/env node
// The installer version the console's agent prompts run (`INSTALLER_VERSION` in src/agent-prompt.ts) must be one that
// people can run today: npm serves it, and its installer takes `--auth`, the flag the prompts pass.
//
//   node scripts/check-installer-pin.mjs              check the pinned version
//   node scripts/check-installer-pin.mjs 0.11.4       check another version (it fails: 0.11.4 has no --auth)
//
// Nothing from the package is run: it is downloaded with `npm pack --ignore-scripts` and its installer's text is read.
// Also checked without the network: the pin is an exact final version and not newer than integrations/mcp. Needs
// Node.js 24 (it imports the TypeScript source) and npm.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PACKAGE = '@mirabase/mcp'
const ATTEMPTS = 3

const { INSTALLER_VERSION } = await import(new URL('../src/agent-prompt.ts', import.meta.url).href)
const version = process.argv[2] ?? INSTALLER_VERSION
const spec = `${PACKAGE}@${version}`

class PinError extends Error {}
function fail(message) {
  throw new PinError(message)
}

/** `[major, minor, patch]` of `X.Y.Z` (a pre-release suffix is ignored). */
function parts(text) {
  return text.split(/[.-]/u).slice(0, 3).map(Number)
}

function checkLocally() {
  if (!/^\d+\.\d+\.\d+$/u.test(version)) fail(`${version} is not an exact final version (X.Y.Z)`)
  const built = JSON.parse(readFileSync(new URL('../../../integrations/mcp/package.json', import.meta.url), 'utf8')).version
  const order = parts(version).findIndex((n, index) => n !== parts(built)[index])
  if (order !== -1 && parts(version)[order] > parts(built)[order]) {
    fail(`${spec} is newer than integrations/mcp (${built}): pin a version that has been released`)
  }
}

/** Runs npm, again after a pause when it fails (the registry or the network), and returns its output. */
async function npm(args, cwd) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      if (attempt >= ATTEMPTS) throw error
      await new Promise((resolve) => { setTimeout(resolve, attempt * 5_000) })
    }
  }
}

async function checkNpm(work) {
  let published
  try {
    published = (await npm(['view', spec, 'version', '--json'], work)).trim()
  } catch (error) {
    fail(`npm view ${spec} failed: ${String(error.stderr ?? error.message).trim()}`)
  }
  // An unknown version of a known package prints nothing.
  if (published === '' || JSON.parse(published) !== version) fail(`npm does not serve ${spec}; publish it first, or pin a version npm has`)

  const packed = JSON.parse(await npm(['pack', spec, '--ignore-scripts', '--json', '--pack-destination', work], work))
  const tarball = packed[0]?.filename
  if (typeof tarball !== 'string') fail(`npm pack ${spec} named no file`)
  execFileSync('tar', ['-xzf', join(work, tarball), '-C', work, 'package/dist/cli.js'])
  const installer = readFileSync(join(work, 'package', 'dist', 'cli.js'), 'utf8')
  if (!/--auth\b/u.test(installer)) fail(`the installer of ${spec} does not take --auth, which the console's prompts pass`)
  console.log(`${spec}: on npm, and its installer takes --auth`)
}

const work = mkdtempSync(join(tmpdir(), 'installer-pin-'))
try {
  checkLocally()
  await checkNpm(work)
} catch (error) {
  if (!(error instanceof PinError)) throw error
  console.error(`check-installer-pin: ${error.message}`)
  process.exitCode = 1
} finally {
  rmSync(work, { recursive: true, force: true })
}
