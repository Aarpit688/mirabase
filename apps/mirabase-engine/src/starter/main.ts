/**
 * Entry point of the starter deployment (`compose.quickstart.yml`): one engine container and one PostgreSQL.
 *
 *   node dist/starter/main.js       migrate, open the local tenant on the first start, then serve (`starter/starter-serve.ts`)
 *   node dist/starter/main.js env   print `export MIRABASE_API_URL=… MIRABASE_API_KEY=…` for `eval` in a shell
 *   node dist/starter/main.js demo  run the core loop against this engine (`starter/starter-demo.ts`)
 *   node dist/starter/main.js redistill  after connecting a real model: extract memories again from the files the
 *                                        stand-in model distilled (`starter/starter-redistill.ts`)
 *
 * Production deployments do not use it: they run `dist/migrate.js` as its own step and the server with one or more
 * replicas.
 */

import { fileURLToPath } from "node:url"

import { resolveStorageLayout } from "../bootstrap/runtime-boundary.js"
import { safeErrorText } from "../observability/redaction.js"
import { runStarterDemo } from "./starter-demo.js"
import { parseRedistillArgs, runStarterRedistill } from "./starter-redistill.js"
import { prepareStarter, STAND_IN_NOTICE, starterApiUrl, starterBanner, starterForm, usesStandInModel } from "./starter-serve.js"
import { compareWithCheckout, readEngineBuild, STARTER_CHECKOUT_DIR, staleImageWarning } from "./starter-build.js"
import { readCredentials, shellQuote, starterStateDir } from "./starter-state.js"

/** The directory that holds `dist/` (`/app` in the image). */
const APP_DIR = fileURLToPath(new URL("../..", import.meta.url))

/** What this image was built from, compared with the checkout that compose.quickstart.yml mounts. */
async function starterEngine() {
  const build = await readEngineBuild(process.env, APP_DIR)
  return { build, comparison: await compareWithCheckout(build, STARTER_CHECKOUT_DIR) }
}

async function credentialsOrExit() {
  const credentials = await readCredentials(starterStateDir(resolveStorageLayout(process.env).root))
  if (credentials === undefined) {
    // The all-in-one image writes them on its first start; `docker logs` says when it is ready.
    console.error(starterForm(process.env) === "all-in-one"
      ? "no starter credentials yet: start the engine first, and wait until `docker logs <container>` says \"Mirabase is ready\""
      : "no starter credentials yet: start the engine first (docker compose -f compose.quickstart.yml up -d)")
    process.exit(1)
  }
  return credentials
}

const STARTER_USAGE = `Usage: node dist/starter/main.js [serve|env|demo|redistill]

  serve      migrate, open the local tenant on the first start, then serve
  env        print export MIRABASE_API_URL=… MIRABASE_API_KEY=… for eval
  demo       run the core loop against this engine
  redistill  extract memories again from the files the stand-in model distilled`

const command = process.argv[2] ?? "serve"
if (command === "help" || command === "-h" || command === "--help") {
  console.log(STARTER_USAGE)
  process.exit(0)
}
try {
  if (command === "serve") {
    const prepared = await prepareStarter(process.env)
    console.log(starterBanner(prepared, process.env, await starterEngine()))
    await import("../developer-server.js")
  } else if (command === "env") {
    const credentials = await credentialsOrExit()
    console.log(`export MIRABASE_API_URL=${shellQuote(starterApiUrl(process.env))}`)
    console.log(`export MIRABASE_API_KEY=${shellQuote(credentials.api_key)}`)
    // On stderr: `eval "$(… env)"` reads stdout only, so a person sees this and the shell does not run it (a `#` line on
    // stdout is a command in an interactive zsh without INTERACTIVE_COMMENTS). A coding agent started from a shell that
    // has this variable would act with the root key.
    console.error("# MIRABASE_API_KEY is the root key of this deployment. Do not start coding agents from this shell;")
    console.error("# give each agent its own narrower key: docs/mcp.md, \"Give the agent its own key\".")
    if (usesStandInModel(process.env)) {
      console.error("#")
      for (const line of STAND_IN_NOTICE) console.error(`# ${line}`)
    }
    // Here too, because this is the command people run right after `up -d`, which prints no banner.
    const engine = await starterEngine()
    const stale = staleImageWarning(engine.build, engine.comparison)
    if (stale.length > 0) {
      console.error("#")
      for (const line of stale) console.error(`# ${line}`)
    }
  } else if (command === "demo") {
    const credentials = await credentialsOrExit()
    await runStarterDemo({
      credentials,
      localUrl: `http://127.0.0.1:${process.env["MIRABASE_PORT"]?.trim() || "4010"}`,
      modelConfigured: (process.env["LLM_BASE_URL"]?.trim() ?? "") !== "",
      form: starterForm(process.env),
      standIn: usesStandInModel(process.env),
      write: (line) => console.log(line),
    })
  } else if (command === "redistill") {
    process.exitCode = await runStarterRedistill(process.env, parseRedistillArgs(process.argv.slice(3)), (line) => console.log(line))
  } else {
    console.error(`unknown command ${JSON.stringify(command)}; expected serve, env, demo or redistill`)
    process.exitCode = 2
  }
} catch (error) {
  console.error(`mirabase starter ${command} failed:`, safeErrorText(error))
  process.exitCode = 1
}
