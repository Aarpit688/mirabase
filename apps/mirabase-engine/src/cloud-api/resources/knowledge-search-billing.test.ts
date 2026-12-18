import type { Context } from "hono"
import { expect, test } from "vitest"

import type { AuthContext } from "../../access/auth/index.js"
import type { Engine } from "../../engine.js"
import { EngineError } from "../../engine-error.js"
import type { CloudHonoEnv } from "../http.js"
import type { RequestBilling } from "../request-charge.js"
import { knowledgeSemanticItems } from "./knowledge-search.js"

// A semantic search over knowledge items embeds the query before the flat search charge is taken, so with prepaid tokens
// an account with nothing to spend is refused before any work: nothing else on the request or the engine is touched.
// The request is validated first, so a malformed one is 422 whatever the balance.

const INPUT = { spaceId: "col_1", query: "budget", types: ["passage"] as const, limit: 5, budget: 1_000 }

function contextWith(billing: Partial<RequestBilling> | undefined): Context<CloudHonoEnv> {
  return {
    get: (key: string) => {
      if (key === "billing") return billing
      throw new Error(`context.get(${key}) was not expected before the balance check`)
    },
  } as unknown as Context<CloudHonoEnv>
}

const untouched = new Proxy({}, { get: (_target, name) => { throw new Error(`engine.${String(name)} was read`) } }) as Engine

test("an account with nothing to spend is refused before the search runs", async () => {
  const refusal = new EngineError("balance_insufficient", 402, "The balance cannot pay for this request.")
  const context = contextWith({ requireSpendable: () => Promise.reject(refusal) })
  await expect(knowledgeSemanticItems(context, untouched, {} as AuthContext, INPUT)).rejects.toBe(refusal)
})

test("an account that can spend goes on to the search", async () => {
  let checked = 0
  const context = contextWith({ requireSpendable: async () => { checked += 1 } })
  // The search itself then reads the request, which this context does not have: the check ran first and let it through.
  await expect(knowledgeSemanticItems(context, untouched, {} as AuthContext, INPUT)).rejects.toThrow()
  expect(checked).toBe(1)
})

test("a malformed request is refused with 422 before the balance is checked", async () => {
  let checked = 0
  const context = contextWith({ requireSpendable: async () => { checked += 1 } })
  await expect(knowledgeSemanticItems(context, untouched, {} as AuthContext, { ...INPUT, query: "   " }))
    .rejects.toMatchObject({ code: "validation_error", status: 422 })
  expect(checked).toBe(0)
})
