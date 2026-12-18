#!/usr/bin/env node
// Builds the console that `mirabase web` serves and puts it where the CLI embeds it.
//
//   node scripts/build-console.mjs [--no-install]        (from clients/mirabase-cli/)
//
// The console is the local edition of apps/developer-console: the application Mirabase Cloud serves as its console,
// built without the account system. Its dependencies come from its lockfile (`npm ci`), so the same commit gives the
// same files. They go to internal/web/console/dist, which is not committed; `go build` afterwards embeds them, and a
// build without them serves the classic dashboard (internal/web/console/README.md).
//
// --no-install skips `npm ci` when the console's node_modules are already in place.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const consoleDir = resolve(cli, '../../apps/developer-console')
const built = join(consoleDir, 'dist-local')
const target = join(cli, 'internal/web/console/dist')

/**
 * Files of the hosted console's static host that the build copies from public/ when they are present (the open
 * repository does not have them): its header and redirect rules, and the picture of its sign-in page.
 */
const HOSTED_ONLY = ['_headers', '_redirects', 'signin-art.webp']
/** The kinds of file `mirabase web` serves (consoleTypes in internal/web/console.go), and the page itself. */
const SERVED = new Set(['.html', '.js', '.css', '.svg', '.png', '.ico', '.webp', '.woff2', '.txt', '.wasm'])

if (!existsSync(join(consoleDir, 'package.json'))) {
  console.error(`build-console: ${consoleDir} is missing; the console is built from a checkout of the whole repository`)
  process.exit(1)
}
const run = (args) => execFileSync('npm', args, { cwd: consoleDir, stdio: 'inherit' })
if (!process.argv.includes('--no-install')) run(['ci', '--no-audit', '--no-fund'])
run(['run', 'build:local'])

rmSync(target, { recursive: true, force: true })
cpSync(built, target, { recursive: true })
for (const name of HOSTED_ONLY) rmSync(join(target, name), { force: true })

const files = []
const walk = (dir, prefix) => {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, `${prefix}${name}/`)
    else files.push(`${prefix}${name}`)
  }
}
walk(target, '')
const unserved = files.filter((file) => !SERVED.has(file.slice(file.lastIndexOf('.'))))
if (!files.includes('index.html') || unserved.length > 0) {
  console.error(`build-console: the bundle ${files.includes('index.html') ? `holds files mirabase web does not serve: ${unserved.join(', ')}` : 'has no index.html'}`)
  process.exit(1)
}
console.log(`build-console: ${files.length} files in ${target}`)
