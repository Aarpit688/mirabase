#!/usr/bin/env node
// Decides whether a pull request needs the macOS job of ci.yml, `cli-release` (a GoReleaser snapshot of the CLI). macOS
// runners are few: a pull request that asks for one without need waits for it, and shows a failed check when GitHub
// never assigns one.
//
//   node scripts/quality/cli-release-needed.mjs        (in ci.yml, job cli-release-changed; reads EVENT and HEAD_SHA)
//
// Prints `run=true` or `run=false` for $GITHUB_OUTPUT, and the reason on stderr. `run=false` needs proof: the event is a
// pull request, the checkout is GitHub's merge of its head into the base, and nothing in PATHS differs between that
// merge and the base. Every other event (a push to main, a manual run) and every doubt, an error of git included, says
// `run=true`.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/**
 * Everything of the repository that the job reads: a folder with its trailing slash, or a file, where a final `*`
 * stands for the rest of its path. A checkout of only these files
 * runs the same tests and builds the same snapshot. cli-release-needed.test.mjs fails when the CLI or the console
 * names a file outside them.
 */
export const PATHS = [
  'clients/mirabase-cli/', // the CLI, .goreleaser.yaml, its before hooks and their scripts
  'apps/developer-console/', // the console the first before hook builds, with its own package-lock.json
  'docs/agent-guide.json', // imported by the console (src/components/try-saying.ts)
  'scripts/install.sh', // a file of the release (.goreleaser.yaml), in the snapshot's checksum file
  'integrations/mcp/hosts/', // compared with what the CLI writes, by its tests (internal/connect/connect_test.go)
  '.gitattributes', // how the files above are checked out
  // npm, Go and Vite also look in the folders above the one they run in. Only the first of these exists today.
  'package.json',
  'go.work',
  'go.work.sum',
  'clients/go.work',
  'clients/go.work.sum',
  'postcss.config.*',
  '.postcssrc*',
  'apps/postcss.config.*',
  'apps/.postcssrc*',
  // The job itself, and this decision.
  '.github/workflows/ci.yml',
  'scripts/quality/cli-release-needed.mjs',
]

/** The files of `files` (paths from the repository root) that the job reads. */
export function filesOfJob(files) {
  const reads = (path, file) => {
    if (path.endsWith('*')) return file.startsWith(path.slice(0, -1))
    return path.endsWith('/') ? file.startsWith(path) : file === path
  }
  return files.filter((file) => PATHS.some((path) => reads(path, file)))
}

/**
 * The decision and its reason. `git` runs git with the given arguments and returns its output, or throws.
 * The base is the merge's first parent, not `pull_request.base.sha`, which can be older than the base that was merged.
 */
export function decide({ event, headSha, git }) {
  if (event !== 'pull_request') return { run: true, reason: `the event is ${event || 'unknown'}, not a pull request` }
  try {
    const parents = git(['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(' ').slice(1)
    if (parents.length !== 2 || !headSha || parents[1] !== headSha) {
      return { run: true, reason: 'the checkout is not the merge of the pull request into its base' }
    }
    // --no-renames: a file moved out of a folder is listed under its old name too.
    const changed = git(['diff', '--name-only', '--no-renames', '-z', parents[0], 'HEAD']).split('\0').filter(Boolean)
    if (changed.length === 0) return { run: true, reason: 'git lists no changed file' }
    const found = filesOfJob(changed)
    // Quoted: a name can hold a line break, and a log line that starts with `::` is a command to the runner.
    if (found.length > 0) return { run: true, reason: `the job reads ${found.length} of the ${changed.length} changed files, ${JSON.stringify(found[0])} among them` }
    return { run: false, reason: `the job reads none of the ${changed.length} changed files` }
  } catch (error) {
    return { run: true, reason: `git failed: ${error instanceof Error ? error.message : String(error)}` }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const { run, reason } = decide({ event: process.env.EVENT, headSha: process.env.HEAD_SHA, git })
  console.error(`cli-release-needed: ${run ? 'run' : 'skip'} the macOS job: ${reason}`)
  console.log(`run=${run}`)
}
