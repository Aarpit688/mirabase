import assert from "node:assert/strict"
import { test } from "node:test"

import { translator } from "./i18n.ts"
import { formatLimit, limitLabel } from "./limits.ts"

test("every limit the engine reports has a label in both languages and a value in its unit", async () => {
  // The engine's limit names, read from the route that reports them: a new name without a label fails here.
  const { readFileSync } = await import("node:fs")
  const source = readFileSync(new URL("../../mirabase-engine/src/cloud-api/resources/developer-identity-routes.ts", import.meta.url), "utf8")
  const body = /function limitFigures[\s\S]*?\n\}\n/u.exec(source)?.[0] ?? ""
  const names = [...body.matchAll(/^\s+([a-z][a-z0-9_]+):/gmu)].map((match) => match[1] as string)
  assert.ok(names.length >= 30, `found ${names.length} limit names`)
  for (const name of names) {
    for (const language of ["en", "zh"] as const) {
      const label = limitLabel(name, language)
      assert.ok(label !== undefined && !label.includes("_"), `${language} label for ${name}`)
    }
  }
  assert.equal(limitLabel("something_new", "en"), undefined)
  assert.equal(limitLabel("tenant_principals", "en"), "Members and agents per account")
  const en = translator("en")
  const zh = translator("zh")
  assert.equal(formatLimit("tenant_model_spend_micro_usd_per_month", 5_000_000, "en", en), "$5.00")
  assert.equal(formatLimit("branch_ttl_days", 30, "en", en), "30 days")
  assert.equal(formatLimit("branch_ttl_days", 1, "en", en), "1 day")
  assert.equal(formatLimit("branch_ttl_days", 30, "zh", zh), "30 天")
  assert.match(formatLimit("tenant_storage_bytes", 1_073_741_824, "en", en), /^1(\.0)? GiB$/u)
  assert.equal(formatLimit("requests_per_minute_read", 6000, "en", en), "6,000")
})
