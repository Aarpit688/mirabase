#!/usr/bin/env node
// Decides whether a run of ci.yml needs its macOS job, `cli-release` (a GoReleaser snapshot of the CLI). macOS runners
// are few: a run that asks for one without need waits for it, and shows a failed check when GitHub never assigns one.
//
//   node scripts/quality/cli-release-needed.mjs        (in ci.yml, job cli-release-changed; reads EVENT and HEAD_SHA,
//                                                       and for a push GITHUB_REPOSITORY and GH_TOKEN)
//
// Prints `run=true` or `run=false` for $GITHUB_OUTPUT, and the reason on stderr. `run=false` needs proof that nothing in
// PATHS has changed: for a pull request since its base, when the checkout is GitHub's merge of its head into that base;
// for a push to main since the last commit there whose run passed. Every other event (a manual run) and every doubt, an
// error of git or of the GitHub API included, says `run=true`.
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
 * The decision and its reason. `git` runs git with the given arguments and returns its output, or throws; `lastPassed`
 * returns the last commit of main whose run passed ('' when there is none), or throws.
 */
export function decide({ event, headSha, git, lastPassed }) {
  if (event !== 'pull_request' && event !== 'push') return { run: true, reason: `the event is ${event || 'unknown'}, neither a pull request nor a push` }
  try {
    let since
    if (event === 'pull_request') {
      // The merge's first parent, not `pull_request.base.sha`, which can be older than the base that was merged.
      const parents = git(['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(' ').slice(1)
      if (parents.length !== 2 || !headSha || parents[1] !== headSha) {
        return { run: true, reason: 'the checkout is not the merge of the pull request into its base' }
      }
      since = parents[0]
    } else {
      // Not the commit before: it may have no run (ci.yml, `concurrency`), or one that failed or still goes on.
      since = lastPassed()
      if (!/^[0-9a-f]{40}$/u.test(since)) return { run: true, reason: 'no commit of main has passed yet' }
      git(['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', since])
    }
    // --no-renames: a file moved out of a folder is listed under its old name too.
    const changed = git(['diff', '--name-only', '--no-renames', '-z', since, 'HEAD']).split('\0').filter(Boolean)
    if (changed.length === 0) return { run: true, reason: 'git lists no changed file' }
    const found = filesOfJob(changed)
    // Quoted: a name can hold a line break, and a log line that starts with `::` is a command to the runner.
    if (found.length > 0) return { run: true, reason: `the job reads ${found.length} of the ${changed.length} changed files, ${JSON.stringify(found[0])} among them` }
    return { run: false, reason: `the job reads none of the ${changed.length} changed files` }
  } catch (error) {
    return { run: true, reason: `a command failed: ${JSON.stringify(error instanceof Error ? error.message : String(error))}` }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const runs = `repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1`
  const lastPassed = () => execFileSync('gh', ['api', runs, '--jq', '.workflow_runs[0].head_sha // ""'], { encoding: 'utf8' }).trim()
  const { run, reason } = decide({ event: process.env.EVENT, headSha: process.env.HEAD_SHA, git, lastPassed })
  console.error(`cli-release-needed: ${run ? 'run' : 'skip'} the macOS job: ${reason}`)
  console.log(`run=${run}`)
}
