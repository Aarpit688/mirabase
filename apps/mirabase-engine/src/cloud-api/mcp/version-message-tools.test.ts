import { describe, expect, test } from "vitest"

import type { AuthContext } from "../../access/auth/index.js"
import { developerMcpTool } from "./developer-tools.js"
import { leanMcpTool } from "./lean-tools.js"
import type { CloudMcpResourceContext } from "./resource-bridge.js"

// Every MCP tool that sends a version message (`mira_save` kind file, `mira.branches.change` merge,
// `mira.proposals.review` approve) checks it by the server's rule (`entries/version-writer.ts`), so a message the server
// would refuse is refused before any request, and one it takes is sent. `/v2` is stubbed; the routes themselves are
// covered in `developer-api/version-writer.test.ts`, `branch-merge.test.ts` and `entry-routes.test.ts`.

const LANES = { servesReads: true, servesWrites: true }
const PROTOCOL = { structuredOutput: true, inputErrorsAsToolResults: true }

type Sent = { readonly path: string; readonly method: string | undefined; readonly body: unknown }
type Result = { readonly isError?: boolean; readonly content: readonly { readonly text: string }[]; readonly _meta?: Record<string, unknown> }

function context(sent: Sent[]): CloudMcpResourceContext {
  const auth = { principal_id: "p", tenant_id: "t", roles: [], entitlements: [], capabilities: ["knowledge:read", "knowledge:write"], api_key: { key_id: "k" } }
  return {
    id: 1, auth: auth as unknown as AuthContext, source: new Request("http://x/mcp", { method: "POST" }),
    app: {
      request: async (path: string, init: { readonly method?: string; readonly body?: unknown } = {}) => {
        sent.push({ path, method: init.method, body: init.body })
        const answer = { entry: { id: "ent_1" }, version_id: "ver_1", version_created: true, merged: [], skipped: [] }
        return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } })
      },
    },
  } as unknown as CloudMcpResourceContext
}

type Surface = { readonly tool: string; readonly lean: boolean; readonly args: (message: string) => Record<string, unknown>; readonly sentMessage: (sent: Sent) => string | null }

const bodyMessage = (sent: Sent): string | null => {
  const body = typeof sent.body === "string" ? JSON.parse(sent.body) as { message?: string } : {}
  return body.message ?? null
}

const SURFACES: readonly Surface[] = [
  {
    tool: "mira_save", lean: true, args: (message) => ({ kind: "file", path: "/plan.md", content: "x", message }),
    sentMessage: (sent) => new URL(`http://x${sent.path}`).searchParams.get("message"),
  },
  {
    tool: "mira.branches.change", lean: false, args: (message) => ({ action: "merge", branch: "draft", message, idempotency_key: "merge-1" }),
    sentMessage: bodyMessage,
  },
  {
    tool: "mira.proposals.review", lean: false, args: (message) => ({ proposal_id: "prp_1", decision: "approve", message }),
    sentMessage: bodyMessage,
  },
]

async function run(surface: Surface, message: string, sent: Sent[]): Promise<Result> {
  const tool = surface.lean ? leanMcpTool(surface.tool, LANES) : developerMcpTool(surface.tool, LANES)
  if (tool === undefined) throw new Error(surface.tool)
  return (await tool.call(context(sent), surface.args(message), PROTOCOL) as unknown as { readonly result: Result }).result
}

const writes = (sent: readonly Sent[]): readonly Sent[] => sent.filter((request) => request.method === "PUT" || request.method === "POST")

describe.each(SURFACES)("$tool: the message", (surface) => {
  test("one the server takes once normalized is sent as given; the server stores it normalized", async () => {
    // Odd spaces, and 129 characters that are 120 once the run of spaces is one.
    for (const fine of ["Fix \u00A0 the\u2009typo", `${"x".repeat(60)}${" ".repeat(10)}${"y".repeat(59)}`, "Step 1\uFE0F\u20E3", "क\u094D\u200Dष"]) {
      const sent: Sent[] = []
      const result = await run(surface, fine, sent)
      expect(result.isError, `${JSON.stringify(fine)}: ${result.content[0]?.text ?? ""}`).toBeFalsy()
      expect(writes(sent).map(surface.sentMessage)).toEqual([fine])
    }
  })

  test("one the server would refuse is refused before any request, on the message field", async () => {
    for (const bad of [
      `Fix typo 😀${"\uFE00".repeat(20)}`, "Step 1\uFE0F", "Go \u{1F1FA}\u{1F1F8}\uFE0F", "x\u0301\u0302\u0303\u0304\u0305", "Fix \uE000",
      "Auf\u200Clage", "x".repeat(121), "\u00A0\u2800",
    ]) {
      const sent: Sent[] = []
      const refused = await run(surface, bad, sent)
      expect(refused.isError, JSON.stringify(bad)).toBe(true)
      expect(refused._meta?.["dev.mirabase/error"], JSON.stringify(bad)).toMatchObject({ code: "validation_error", field: "message" })
      expect(writes(sent)).toEqual([])
    }
  })
})
