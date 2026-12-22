# Mirabase Homebrew tap

[Website](https://mirabase.io) · [CLI documentation](https://mirabase.io/developers/cli) · [Console](https://console.mirabase.io) · [GitHub](https://github.com/mirabase/mirabase) ·
[Use case: coding agent memory](https://mirabase.io/use-cases/coding-agent-memory)

[Mirabase](https://mirabase.io) gives your agents precise context. It is the Agentic Dropbox: files in, context out.
Agents and people share one Space of versioned files, searchable knowledge and long-term memory. Search results, answers
and extracted memories name the source they came from.

This tap installs `mirabase`, the command line for macOS and Linux (arm64 and x64): read a Space from a
terminal, sync it with a local directory or mount it as a folder, work on branches, save a git repository into a Space,
open the console and connect your coding agent.

## Install

```sh
brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase
```

Homebrew 5.1 and later install from a third-party tap once you trust it; an older Homebrew has no `brew trust`, so leave
that step out there. Shell completions for bash, zsh and fish are installed too. Update with `brew upgrade mirabase`.

## First steps

Create an API key in the [console](https://console.mirabase.io) (the free plan needs no card), then:

```sh
export MIRABASE_API_KEY=mb_live_...
mirabase ls / --space default                     # the files on main
mirabase sync ./notes --space default --once      # pull, push local changes to a branch, exit
mirabase connect cursor                           # add the Mirabase MCP server to Cursor
mirabase web --open                               # the console, on this machine
```

`sync` and `mount` push to a branch; `main` changes when you merge it with `mirabase branch merge`. `mirabase sync` needs
nothing else installed. `mirabase mount` needs FUSE: `fuse3` on Linux, macFUSE on macOS (mounting is not yet tested on
macOS).

For an engine you [run yourself](https://mirabase.io/developers/self-hosting), set `MIRABASE_API_URL` to its address and
use a key it issued.

## About this repository

The cask in `Casks/` is written by the release workflow of [mirabase/mirabase](https://github.com/mirabase/mirabase) for each final
release, so please report problems and send changes [there](https://github.com/mirabase/mirabase/issues). The same CLI is on npm as
[`@mirabase/cli`](https://www.npmjs.com/package/@mirabase/cli), and every
[release](https://github.com/mirabase/mirabase/releases) has its archives with checksums and signed build provenance.

Apache-2.0.
