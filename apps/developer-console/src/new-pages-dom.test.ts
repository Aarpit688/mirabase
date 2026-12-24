// Agents and Activity as the local edition mounts them: the address chooses what stands in the inspector's place, and a
// person who does not manage the account is told so without a request.
import assert from "node:assert/strict"
import { act } from "react"
import { after, before, test } from "node:test"

import { SPACE, startKit, until, type Kit } from "./pages/files/test-kit.ts"

const SESSION = { account_id: "a", tenant_id: "t", principal_id: "prn_me", role: "owner", providers: [], current_terms_version: "", terms_accepted: true, created_at: "" }
let kit: Kit
before(async () => { kit = await startKit("new-pages") })
after(async () => { await kit.close() })

const props = (api: unknown, role = "owner") => ({ api, session: { ...SESSION, role }, space: SPACE, spaces: "ready", features: undefined })
const goTo = async (url: string) => { await act(async () => { history.pushState(null, "", url); dispatchEvent(new PopStateEvent("popstate")) }) }

test("Agents: connect= and new=key draw their panel, one at a time, and no sign-in is asked for", async () => {
  const { Agents } = await kit.load<{ Agents: unknown }>("/src/pages/Agents.tsx")
  kit.reset("/agents?connect=cursor")
  const engine = kit.engine({ routes: { "GET /v2/spaces": () => Response.json({ data: [SPACE] }), "GET /v2/api-keys": () => Response.json({ data: [] }), [`GET /v2/spaces/${SPACE.id}/members`]: () => Response.json({ data: [] }) } })
  const host = await kit.mount("en", Agents, props(engine.api))
  const panel = (label: string) => host.querySelector(`section[aria-label="${label}"]`)
  await until("the connect panel", () => panel("Connect agent")?.getAttribute("data-start") === "cursor")
  await goTo("/agents?new=key&replace=key_1")
  await until("the key panel", () => panel("New API key")?.getAttribute("data-replace") === "key_1")
  assert.equal(panel("Connect agent"), null)
  assert.equal(engine.requests.some((request) => request.includes("/v2/oauth")), false)
})

test("Activity: a person who does not manage the account sees the reason and sends nothing", async () => {
  const { Activity } = await kit.load<{ Activity: unknown }>("/src/pages/Activity.tsx")
  kit.reset("/activity")
  const engine = kit.engine()
  const host = await kit.mount("en", Activity, props(engine.api, "member"))
  assert.match(host.textContent ?? "", /An Owner or Admin can see requests\./u)
  assert.deepEqual(engine.requests, [])
})
