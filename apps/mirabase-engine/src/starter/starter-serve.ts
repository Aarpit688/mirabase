import { bindDbToScope } from "@mirabase/database"

import { resolveStorageLayout } from "../bootstrap/runtime-boundary.js"
import { resolveEngineRoles } from "../bootstrap/runtime-role.js"
import { resolveMigrationPgConfig, resolveRuntimePgConfig } from "../db/db-config.js"
import { connectPgClient, createClientDb } from "../db/db-pg.js"
import { EngineError } from "../engine-error.js"
import { migrateToLatestForRuntime } from "../migrations/deploy.js"
import { ensureDeveloperAuditIndexes } from "../ops/developer-audit-indexes.js"
import { bootstrapDeveloperTenant } from "../ops/developer-bootstrap.js"
import { STAND_IN_MODEL } from "../ops/models-check.js"
import { holdSingleReplicaLock, type SingleReplicaLock } from "./single-replica-lock.js"
import { engineLine, staleImageWarning, type CheckoutComparison, type EngineBuild } from "./starter-build.js"
import {
  applySecrets,
  loadOrCreateSecrets,
  readCredentials,
  type StarterCredentials,
  starterStateDir,
  writeCredentials,
} from "./starter-state.js"
import { withoutTrailingSlashes } from "../requests/developer-public-url.js"

/**
 * Starter mode: one engine container and one PostgreSQL, `docker compose -f compose.quickstart.yml up`. Before the
 * normal server starts, this
 *
 * 1. refuses a second replica: a session-level advisory lock on the database is held for the life of the process;
 * 2. creates, or reads back, the deployment secrets in the data volume (`starter-state.ts`);
 * 3. runs the migrations (the step a production deployment runs separately with `dist/migrate.js`);
 * 4. on the first start, opens the local tenant and writes its root key to `credentials.json` in the data volume, and
 *    prints it once.
 *
 * Every step is the code the production commands run; only their order is automated. It needs the owner and runtime
 * database URLs a production deployment has (`MIRABASE_MIGRATION_DATABASE_URL`, `MIRABASE_DATABASE_URL`). It is not a
 * production mode: one process, one machine, migrations at startup.
 */

export const STARTER_TENANT_ENV = "MIRABASE_STARTER_TENANT"
const DEFAULT_TENANT = "local"

export type StarterPrepared = {
  readonly credentials: StarterCredentials | undefined
  /** True when this start opened the tenant: the key is printed only then. */
  readonly openedTenant: boolean
  /** Holds the single-replica lock; released when the process exits. */
  readonly lock: SingleReplicaLock
}

export function starterApiUrl(env: NodeJS.ProcessEnv): string {
  const configured = env["MIRABASE_PUBLIC_BASE_URL"]?.trim()
  if (configured !== undefined && configured !== "") return withoutTrailingSlashes(configured)
  return `http://127.0.0.1:${env["MIRABASE_PORT"]?.trim() || "4010"}`
}

async function openLocalTenant(env: NodeJS.ProcessEnv, stateDir: string): Promise<StarterCredentials | undefined> {
  const tenantId = env[STARTER_TENANT_ENV]?.trim() || DEFAULT_TENANT
  const client = await connectPgClient({ ...resolveMigrationPgConfig(env), applicationName: "mirabase-starter-bootstrap" })
  const db = createClientDb(client, () => client.end())
  try {
    await ensureDeveloperAuditIndexes(db)
    const receipt = await bootstrapDeveloperTenant(bindDbToScope(db, { kind: "tenant", tenant: tenantId }), {
      tenantId, spaceName: "Default", keyName: "starter-root",
    })
    const credentials: StarterCredentials = {
      api_url: starterApiUrl(env),
      api_key: receipt.key.token,
      tenant_id: tenantId,
      space_id: receipt.space_id,
      key_id: receipt.key.id,
    }
    await writeCredentials(stateDir, credentials)
    return credentials
  } catch (error) {
    // The tenant exists but its key file does not: the volume was replaced while the database was kept. The key cannot
    // be reissued from the hash; say how to get one rather than open a second tenant.
    if (error instanceof EngineError && error.code === "tenant_not_empty") {
      // The all-in-one image has no Compose file: starting over there is a new volume.
      const startOver = starterForm(env) === "all-in-one"
        ? "remove the container and its volume (`docker rm -f <container> && docker volume rm <volume>`)"
        : "`docker compose -f compose.quickstart.yml down -v`"
      console.warn(
        `[starter] tenant ${tenantId} already exists but ${stateDir}/credentials.json is missing. Issue a new key with `
          + `POST /v2/api-keys using an existing key, or start over: ${startOver}.`,
      )
      return undefined
    }
    throw error
  } finally {
    await db.close()
  }
}

export async function prepareStarter(env: NodeJS.ProcessEnv = process.env): Promise<StarterPrepared> {
  const roles = resolveEngineRoles(env)
  if (roles.size !== 3) {
    throw new Error("the starter runs every role in one process; unset MIRABASE_ROLE or set it to all")
  }
  const storage = resolveStorageLayout(env)
  const stateDir = starterStateDir(storage.root)
  const lock = await holdSingleReplicaLock(resolveMigrationPgConfig(env))
  try {
    const { secrets, created } = await loadOrCreateSecrets(stateDir)
    applySecrets(env, secrets)
    if (created) console.log(`[starter] generated deployment secrets in ${stateDir}/secrets.json; back up the data volume with it`)

    const run = await migrateToLatestForRuntime(resolveMigrationPgConfig(env), resolveRuntimePgConfig(env))
    console.log(`[starter] database at migration ${run.latestVersion} (applied ${run.applied} now)`)

    const existing = await readCredentials(stateDir)
    if (existing !== undefined) return { credentials: existing, openedTenant: false, lock }
    const opened = await openLocalTenant(env, stateDir)
    return { credentials: opened, openedTenant: opened !== undefined, lock }
  } catch (error) {
    await lock.close()
    throw error
  }
}

/** What turns text into vectors, in the words of docs/configuration.md. The live check is `dist/ops/models-check-cli.js`. */
function embeddingLine(env: NodeJS.ProcessEnv): string {
  const mode = env["MIRABASE_EMBEDDING"]?.trim() ?? ""
  const model = env["MIRABASE_EMBED_MODEL"]?.trim() ?? ""
  if (mode === "hash") return "offline (hash): search ranks by shared words, not by meaning"
  if (mode === "local" && (env["MIRABASE_EMBED_URL"]?.trim() ?? "").startsWith("http://embeddings:8080")) {
    return `${model || "the bundled model"}, running on this machine (the embeddings service)`
  }
  if (mode === "") return "not configured"
  return model === "" ? mode : `${model} (${mode})`
}

/** Whether answers and memories come from the stand-in (`examples/stub-model`), which is not a language model. */
export function usesStandInModel(env: NodeJS.ProcessEnv): boolean {
  return (env["LLM_BASE_URL"]?.trim() ?? "") !== "" && env["LLM_MODEL"]?.trim() === STAND_IN_MODEL
}

export { STAND_IN_NOTICE } from "./stand-in-notice.js"

/** What the image was built from and how it compares with the checkout (`starter-build.ts`). */
export type StarterEngine = { readonly build: EngineBuild; readonly comparison: CheckoutComparison }

/** The lines printed before the server's own banner. The key appears only on the start that created it. */
export function starterBanner(prepared: StarterPrepared, env: NodeJS.ProcessEnv, engine?: StarterEngine): string {
  const lines = ["", "Mirabase starter"]
  if (engine !== undefined) {
    lines.push(`  Engine:     ${engineLine(engine.build, engine.comparison)}`)
    const [first, ...rest] = staleImageWarning(engine.build, engine.comparison)
    if (first !== undefined) lines.push(`  WARNING:    ${first}`, ...rest.map((line) => `              ${line}`))
  }
  const url = starterApiUrl(env)
  lines.push(`  API:        ${url}`)
  if (prepared.credentials !== undefined) {
    lines.push(`  Tenant:     ${prepared.credentials.tenant_id} (Space "Default")`)
    if (prepared.openedTenant) {
      // Only a prefix: container logs are kept and shipped (`docker logs`, log drivers), and the starter also runs on
      // servers. The whole key is in the data volume; the `env` command prints it.
      lines.push(`  API key:    ${prepared.credentials.api_key.slice(0, 12)}… (created; print it with the env command below)`)
    }
  }
  const allInOne = starterForm(env) === "all-in-one"
  // The all-in-one image has no checkout and no setup script: a model is chosen with the container's environment.
  const chooseModel = allInOne
    ? "set LLM_BASE_URL, LLM_MODEL and LLM_API_KEY on docker run (docs/configuration.md)"
    : "./scripts/setup-models.sh"
  const llm = env["LLM_BASE_URL"]?.trim()
  const model = env["LLM_MODEL"]?.trim()
  if (llm === undefined || llm === "") {
    lines.push("  Answers:    no model yet. Files, versions, branches, search and context packs work; answers return 503 and no")
    lines.push(`              memories are extracted. Choose a model${allInOne ? "" : " (a provider key, or Ollama on this machine)"}:`)
    lines.push(`              ${chooseModel}`)
  } else if (model === STAND_IN_MODEL) {
    lines.push("  Answers:    the stand-in (examples/stub-model). NOT a language model: an answer is a quoted sentence and")
    lines.push("              a memory is a sentence copied from the file. Citations, versions and provenance are real.")
    lines.push(`              Choose a real model before you import your own files: ${chooseModel}`)
  } else {
    lines.push(`  Answers:    ${model ?? "(LLM_MODEL unset)"}`)
  }
  lines.push(`  Embeddings: ${embeddingLine(env)}`)
  if (!allInOne) {
    lines.push("  Models:     ./scripts/setup-models.sh finds a provider key or a local Ollama, asks, writes .env and checks each model")
  }
  lines.push(allInOne
    ? "  For local trials only. The API uses plain HTTP. Keep it on this machine (docs/self-hosting.md)"
    : "  Not for real data: fixed database passwords and plain HTTP. Keep it on this machine (docs/self-hosting.md)")
  if (allInOne) {
    // The image's own `env` command (deploy/all-in-one/start.sh), run in the container; `docker exec` without `-t`
    // gives `eval` no carriage returns.
    lines.push("  Next:       eval \"$(docker exec <container> /opt/mirabase/all-in-one/start.sh env)\"")
    lines.push("              docker exec <container> node /app/dist/starter/main.js demo")
  } else {
    // `-T`: no pseudo-terminal. With one, the output that `eval` reads ends its lines with carriage returns, which some
    // shells keep in the values.
    lines.push("  Next:       eval \"$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)\"")
    lines.push("              docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo")
  }
  lines.push("")
  return lines.join("\n")
}

/** Set by the all-in-one image (`deploy/all-in-one/start.sh`), whose commands differ from the Compose starter's. */
export const STARTER_FORM_ENV = "MIRABASE_STARTER_FORM"

/** How the starter was started: the Compose quickstart (the default) or the all-in-one image. */
export function starterForm(env: NodeJS.ProcessEnv): "compose" | "all-in-one" {
  return env[STARTER_FORM_ENV]?.trim() === "all-in-one" ? "all-in-one" : "compose"
}
