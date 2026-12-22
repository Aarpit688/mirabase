import { expect, test } from "vitest"

import { runStarterDemo } from "./starter-demo.js"

// Exercise the demo's final messages with controlled responses. starter-demo.test.ts covers the real routes.

type Route = readonly [method: string, pathPrefix: string, body: unknown]

const ROUTES: readonly Route[] = [
  ["GET", "/v2/spaces?external_id=starter-demo", { data: [{ id: "spc_demo" }] }],
  ["PUT", "/v2/spaces/spc_demo/files?", { version_id: "ver_1", entry_id: "ent_1" }],
  ["PATCH", "/v2/spaces/spc_demo/files?", { version_id: "ver_2" }],
  ["GET", "/v2/spaces/spc_demo/files/versions?", { data: [{ id: "ver_2" }, { id: "ver_1" }] }],
  ["GET", "/v2/spaces/spc_demo/files/diff?", { unified_diff: "-on Friday\n+on Monday" }],
  ["POST", "/v2/retrieval/search", { data: [{ path: "/demo/launch.md", version_id: "ver_2", text: "We ship the Quokka release on Monday." }] }],
  ["GET", "/v2/memories?", { data: [{ id: "mem_1", text: "The user said: We ship the Quokka release on Monday." }] }],
  ["GET", "/v2/memories/mem_1/provenance", { sources: [{ entry_id: "ent_1", version_id: "ver_2", path: "/demo/launch.md" }] }],
  ["POST", "/v2/retrieval/answer", { answer: "We ship the Quokka release on Monday. [c1]", citations: [{ citation_id: "c1", path: "/demo/launch.md", version_id: "ver_2" }] }],
]

const canned = (async (url: string | URL | Request, init?: RequestInit) => {
  const target = new URL(String(url))
  const path = `${target.pathname}${target.search}`
  const route = ROUTES.find(([method, prefix]) => method === (init?.method ?? "GET") && path.startsWith(prefix))
  return route === undefined
    ? new Response(JSON.stringify({ error: { code: "not_found", message: path } }), { status: 404 })
    : new Response(JSON.stringify(route[2]), { status: 200 })
}) as typeof fetch

async function demoLines(model: "stand-in" | "real" | "off", http = canned): Promise<string> {
  const lines: string[] = []
  await runStarterDemo({
    credentials: { api_url: "http://engine.test", api_key: "key", tenant_id: "tenant", space_id: "spc", key_id: "key_id" },
    localUrl: "http://engine.test",
    modelConfigured: model !== "off",
    standIn: model === "stand-in",
    // The last test always serves the previous version, which the demo would wait 30 s for.
    searchTimeoutMs: 1,
    write: (line) => lines.push(line),
    fetch: http,
  })
  return lines.join("\n")
}

test("an answer from the stand-in model says so and names the command that connects a real one", async () => {
  const text = await demoLines("stand-in")

  expect(text).toContain("We ship the Quokka release on Monday. [c1]")
  expect(text).toContain("came from the stand-in model")
  expect(text).toContain("./scripts/setup-models.sh")
  // Without Bash (PowerShell on Windows), the note points at the container command instead.
  expect(text).toContain("docs/configuration.md#windows-without-wsl")
  expect(text).not.toContain("export a provider key")
})

test("an answer from a real model has no stand-in note", async () => {
  expect(await demoLines("real")).not.toContain("stand-in")
})

test("the model-free demo scopes context to its own Space and never presents a previous version as the edit", async () => {
  const text = await demoLines("off", (async (url: string | URL | Request, init?: RequestInit) => {
    if (new URL(String(url)).pathname !== "/v2/retrieval/context") return canned(url, init)
    expect(init?.method).toBe("POST")
    expect(JSON.parse(String(init?.body))).toMatchObject({
      space_ids: ["spc_demo"], tier: "fast", render: "compact", budget_tokens: 2000,
    })
    return Response.json({
      items: [{ citation_id: "c1", path: "/demo/launch.md", version_id: "ver_1" }],
      tokens_used: 72, budget_tokens: 2000,
    })
  }) as typeof fetch)

  expect(text).toContain("The edited version is not in the pack yet. Run the demo again in a few seconds.")
  expect(text).not.toContain("[c1]")
  expect(text).not.toContain("Pass rendered.text")
})
