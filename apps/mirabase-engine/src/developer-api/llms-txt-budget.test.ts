import { describe, expect, test } from "vitest"

import { developerLlmsTxt, type DeveloperLlmsTxtFeatures } from "../cloud-api/resources/developer-discovery-routes.js"

/**
 * `/llms.txt` is what an agent reads first, and every connected agent pays for it in tokens. Nothing held it to a size:
 * it reached about 95 KB on Cloud. This pins a byte budget per section, a little above
 * its size when this was written, and checks every combination of the switches against the sum of the budgets of the
 * sections it turns on, plus a ceiling for all of them together. Growing a section past its budget is allowed: raise the
 * number here in the same change, so the growth is a decision someone saw.
 *
 * Sizes on 2026-12-12 (bytes, hosted header): base guide 72,396; toolsets paragraph and routes 484; dreaming 10,989;
 * evidence 1,631; account approval 698; billing 2,762 (3,146 on 2026-12-23); linking 1,776; profile 1,838; knowledge
 * 3,989; experience 2,835; context JSON default 338; default toolsets 193. Everything on: 99,929.
 */
const BUDGET = {
  base: 74_000,
  toolsets: 600,
  defaultToolsets: 300,
  memoryDreaming: 11_300,
  memoryEvidence: 1_700,
  accountApproval: 800,
  billing: 3_300,
  memoryLinking: 1_900,
  memoryProfile: 1_900,
  knowledgeMap: 4_100,
  experience: 2_900,
  contextDefaultJson: 400,
} as const

/** Everything on stays under 100 KiB. */
const CEILING = 102_400

const SWITCHES = [
  "memoryDreaming", "memoryEvidence", "accountApproval", "billing", "memoryLinking", "memoryProfile", "knowledgeMap",
  "experience", "contextDefaultJson",
] as const

type Mcp = "none" | "toolsets" | "defaults"

function featuresOf(on: ReadonlySet<(typeof SWITCHES)[number]>, mcp: Mcp): DeveloperLlmsTxtFeatures {
  return {
    memoryDreaming: on.has("memoryDreaming"),
    memoryEvidence: on.has("memoryEvidence"),
    accountApproval: on.has("accountApproval") ? {} : undefined,
    billing: on.has("billing") ? {} : undefined,
    memoryLinking: on.has("memoryLinking"),
    memoryProfile: on.has("memoryProfile"),
    knowledgeMap: on.has("knowledgeMap"),
    experience: on.has("experience"),
    contextDefaultJson: on.has("contextDefaultJson"),
    ...(mcp === "none" ? {} : { mcp: { toolsets: true, ...(mcp === "defaults" ? { defaultToolsets: ["core"] } : {}) } }),
  }
}

const URLS = [
  { name: "hosted", urls: { baseUrl: "https://api.mirabase.io", consoleUrl: "https://console.mirabase.io" } },
  { name: "self-hosted", urls: { baseUrl: undefined } },
] as const

describe("/llms.txt byte budget", () => {
  for (const { name, urls } of URLS) {
    test(`${name}: every combination of switches stays within the budgets of the sections it turns on`, () => {
      let largest = 0
      let combinations = 0
      for (let mask = 0; mask < 1 << SWITCHES.length; mask += 1) {
        const on = new Set(SWITCHES.filter((_, index) => (mask & (1 << index)) !== 0))
        for (const mcp of ["none", "toolsets", "defaults"] as const) {
          const bytes = Buffer.byteLength(developerLlmsTxt(featuresOf(on, mcp), urls), "utf8")
          const budget = BUDGET.base
            + (mcp === "none" ? 0 : BUDGET.toolsets)
            + (mcp === "defaults" ? BUDGET.defaultToolsets : 0)
            + [...on].reduce((sum, key) => sum + BUDGET[key], 0)
          if (bytes > budget) {
            expect.fail(`${name} /llms.txt with ${[...on, `mcp=${mcp}`].join(", ")} is ${bytes} bytes, over its budget of ${budget}`)
          }
          largest = Math.max(largest, bytes)
          combinations += 1
        }
      }
      expect(combinations).toBe((1 << SWITCHES.length) * 3)
      expect(largest).toBeLessThanOrEqual(CEILING)
    })
  }
})
