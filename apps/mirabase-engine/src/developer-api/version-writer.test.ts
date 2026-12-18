import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { z } from "zod"

import { resolveAuthContext } from "../access/auth/context.js"
import { scopeEngine } from "../access/tenant-scope.js"
import { KNOWLEDGE_APPEND_AUTHORIZATION } from "../authority/tier-policy.js"
import { cloudHeaders, createCloudTestAuthServices } from "../cloud-api/test-fixture.js"
import { entryWriteActor } from "../entries/authorized-entry-writes.js"
import { createEntryWithAuthority } from "../entries/entry-create.js"
import { updateEntryWithAuthority } from "../entries/entries.js"
import { runTreeJobs } from "../cloud-api/tree-jobs/index.js"
import { keyHeaders } from "./api-key-test-support.js"
import { fileUrl, type FileWriteBody } from "./file-test-support.js"
import { decide, failure, ok, openProposalWorld, PREFER, send, SPACE, uploadBig, type ProposalWorld } from "./proposal-test-support.js"
import { TREE_SPACE } from "./tree-test-support.js"

// Who wrote each version, on what base, and what changed: the writer columns of `versions` (migration
// `version-writer`), filled from the request on every write path, and read back on the versions list, the write receipt
// and the lean MCP tools. Alice owns the Space and is a tenant admin; reader is a viewer.

type WrittenBy = { readonly writer_name: string | null; readonly connection_id?: string; readonly key_id?: string; readonly client?: string; readonly client_name?: string; readonly client_version?: string }
type Edit = { readonly kind: string; readonly lines_added?: number; readonly lines_removed?: number; readonly size_bytes?: number; readonly previous_size_bytes?: number; readonly bytes_changed?: number; readonly edits?: number }
type Version = { readonly id: string; readonly message?: string; readonly written_by: WrittenBy | null; readonly base_version_id?: string; readonly stale_base?: true; readonly edit?: Edit }
type Receipt = FileWriteBody & { readonly written_by?: WrittenBy | null; readonly base_version_id?: string; readonly stale_base?: true; readonly edit?: Edit }
type Row = { readonly principal_id: string | null; readonly connection_id: string | null; readonly writer_name: string | null; readonly key_id: string | null; readonly client_name: string | null; readonly base_version_id: string | null; readonly message: string | null; readonly message_by: string | null }

/** `provenance.edit` as the previous release reads it (`entries/version-edit.ts` before line counts): strict. */
const PREVIOUS_RELEASE_EDIT = z.object({
  kind: z.enum(["create", "patch", "rewrite"]),
  edits: z.number().int().nonnegative().optional(),
  bytes_changed: z.number().int().nonnegative().optional(),
  size_bytes: z.number().int().nonnegative().optional(),
  previous_size_bytes: z.number().int().nonnegative().optional(),
}).strict()

let world: ProposalWorld

beforeAll(async () => {
  world = await openProposalWorld()
  // The display name of a connection is the name of its key, frozen into each version it writes.
  await world.fixture.admin.query("UPDATE api_keys SET name = 'Claude' WHERE id = $1", [world.owner.id])
}, 120_000)

afterAll(async () => { await world.fixture.close() })

async function row(versionId: string): Promise<Row> {
  const found = (await world.fixture.admin.query<Row>(
    "SELECT principal_id, connection_id, writer_name, key_id, client_name, base_version_id, message, message_by FROM versions WHERE id = $1", [versionId],
  )).rows[0]
  if (found === undefined) throw new Error(`no version ${versionId}`)
  return found
}

async function provenance(versionId: string): Promise<Record<string, unknown>> {
  return (await world.fixture.admin.query<{ provenance: Record<string, unknown> }>(
    "SELECT provenance FROM captures WHERE version_id = $1", [versionId],
  )).rows[0]?.provenance ?? {}
}

function put(path: string, body: string, query = "", headers: Readonly<Record<string, string>> = {}, token = world.owner.token): Promise<Response> {
  return Promise.resolve(world.app.request(fileUrl(path, query), { method: "PUT", headers: keyHeaders(token, { "content-type": "text/markdown", ...headers }), body }))
}

function patch(path: string, edits: readonly Record<string, unknown>[], query = ""): Promise<Response> {
  return Promise.resolve(world.app.request(fileUrl(path, query), { method: "PATCH", headers: keyHeaders(world.owner.token), body: JSON.stringify({ edits }) }))
}

async function versions(path: string, token = world.owner.token): Promise<readonly Version[]> {
  return (await ok<{ data: readonly Version[] }>(await send(world, "GET", `${SPACE}/files/versions?path=${encodeURIComponent(path)}&limit=50`, undefined, token))).data
}

async function lean(name: string, args: Record<string, unknown>, headers: Readonly<Record<string, string>> = {}): Promise<{ readonly text: string; readonly structured: Record<string, unknown> }> {
  const response = await world.app.request("/mcp/lean", {
    method: "POST", headers: keyHeaders(world.owner.token, { "mcp-protocol-version": "2025-11-25", ...headers }),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { space: "col-default-alice", ...args } } }),
  })
  const result = (await response.json() as { result: { isError?: boolean; content: { text: string }[]; structuredContent: Record<string, unknown> } }).result
  expect(result.isError, result.content[0]?.text).toBeFalsy()
  return { text: result.content[0]?.text ?? "", structured: result.structuredContent }
}

describe("every write path records the writer", () => {
  test("PUT, PATCH, ingest, a tree copy and an MCP save store principal, connection and name; a session stores its MCP client name", async () => {
    const created = await ok<Receipt>(await put("/w/plan.md", "one\n"), 201)
    const patched = await ok<Receipt>(await patch("/w/plan.md", [{ old_text: "one", new_text: "two" }]))
    const ingested = await ok<{ version_id: string }>(await send(world, "POST", `${SPACE}/ingest`, { kind: "text", text: "a note to keep" }))
    await ok(await send(world, "POST", `${SPACE}/tree/operations`, { operations: [{ op: "copy", from: "/w/plan.md", to: "/w/copy.md" }] }))
    const copied = (await versions("/w/copy.md"))[0]?.id ?? ""
    const saved = await lean("mira_save", { kind: "file", path: "/w/mcp.md", content: "from mcp\n" }, { "mcp-session-id": `ms1_${"a".repeat(24)}_claude-ai_1.2.0` })
    const keyed = { principal_id: "principal-alice", connection_id: world.owner.id, writer_name: "Claude", key_id: world.owner.id }
    for (const id of [created.version_id, patched.version_id, ingested.version_id, copied]) expect(await row(id), id).toMatchObject(keyed)
    expect(await row(String(saved.structured["version_id"]))).toMatchObject({ ...keyed, client_name: "claude-ai" })

    // No key: a person in a session. The principal is recorded; there is no connection and so no name. The MCP client's
    // name comes from a header the caller writes (`Mcp-Session-Id`), so it is kept for admins as the client, never shown
    // to readers as the writer: anyone could send "claude" there.
    const session = await world.app.request(fileUrl("/w/session.md"), {
      method: "PUT", body: "by session\n",
      headers: { ...cloudHeaders("alice"), "content-type": "text/markdown", "x-mirabase-via": "mcp", "mcp-session-id": `ms1_${"b".repeat(24)}_claude_0.9` },
    })
    const bySession = await ok<Receipt>(session, 201)
    expect(await row(bySession.version_id)).toMatchObject({ principal_id: "principal-alice", connection_id: null, key_id: null, writer_name: null, client_name: "claude" })
    expect((await versions("/w/session.md", world.viewer.token))[0]?.written_by).toEqual({ writer_name: null })
    // A key's writer name is the key's, whatever MCP client name the request declares.
    const forged = await lean("mira_save", { kind: "file", path: "/w/forged.md", content: "x\n" }, { "mcp-session-id": `ms1_${"c".repeat(24)}_cursor_1.0` })
    expect(await row(String(forged.structured["version_id"]))).toMatchObject({ writer_name: "Claude", client_name: "cursor" })
  })
})

describe("a tree job", () => {
  test("keeps the connection of the request that started it, and writes its versions under it", async () => {
    // Over the 200-node limit of a request, so the copy runs as a job.
    await ok<Receipt>(await put("/j/src.md", "job\n"), 201)
    const mkdirs = Array.from({ length: 200 }, (_, index) => ({ op: "mkdir", path: `/j/d${String(index).padStart(3, "0")}` }))
    await ok(await send(world, "POST", `${SPACE}/tree/operations`, { operations: mkdirs }))
    const started = await send(world, "POST", `${SPACE}/tree/operations`, { operations: [{ op: "copy", from: "/j", to: "/k" }] },
      world.owner.token, { prefer: "respond-async" })
    const { job_id: jobId } = await ok<{ job_id: string }>(started, 202)
    const stored = (await world.fixture.admin.query<{ connection_id: string | null }>("SELECT connection_id FROM tree_jobs WHERE id = $1", [jobId])).rows[0]
    expect(stored?.connection_id).toBe(world.owner.id)
    // An MCP OAuth connection is a grant on top of its key (`auth.api_key.oauth`); the job keeps the grant.
    await world.fixture.admin.query("UPDATE tree_jobs SET connection_id = 'ogr_job_grant' WHERE id = $1", [jobId])
    expect(await runTreeJobs(world.fixture.engine)).toBe(1)
    const copied = (await versions("/k/src.md"))[0]?.id ?? ""
    expect(await row(copied)).toMatchObject({ principal_id: "principal-alice", connection_id: "ogr_job_grant", key_id: world.owner.id, writer_name: "Claude" })
  })
})

describe("the versions list says who wrote each version", () => {
  test("a reader of the Space sees the writer's name; the key and client version only an admin; old versions read as not recorded", async () => {
    const first = await ok<Receipt>(await put("/r/doc.md", "v1\n"), 201)
    await ok<Receipt>(await put("/r/doc.md", "v2\n", "", { "user-agent": "curl/8.7.1" }))
    // A version written before writers were recorded: the columns are NULL and stay so.
    await world.fixture.admin.query("UPDATE versions SET principal_id = NULL, connection_id = NULL, writer_name = NULL WHERE id = $1", [first.version_id])

    const asReader = await versions("/r/doc.md", world.viewer.token)
    expect(asReader.map((version) => version.written_by)).toEqual([{ writer_name: "Claude" }, null])
    const asAdmin = await versions("/r/doc.md")
    expect(asAdmin[0]?.written_by).toEqual({ writer_name: "Claude", connection_id: world.owner.id, key_id: world.owner.id, client: "curl", client_version: "8.7.1" })
    expect(asAdmin[1]?.written_by).toBeNull()
    // The name was frozen when the version was written: renaming the key later does not rewrite history.
    await world.fixture.admin.query("UPDATE api_keys SET name = 'Renamed' WHERE id = $1", [world.owner.id])
    try {
      expect((await versions("/r/doc.md", world.viewer.token))[0]?.written_by).toEqual({ writer_name: "Claude" })
    } finally {
      await world.fixture.admin.query("UPDATE api_keys SET name = 'Claude' WHERE id = $1", [world.owner.id])
    }
  })
})

describe("a change message", () => {
  test("PUT and PATCH take a trimmed message of at most 120 characters, stored as the agent's; a longer one is refused", async () => {
    // `message_by` stays NULL: the writer columns say who wrote the message with the version; `user` is a note the
    // Space owner adds later.
    const written = await ok<Receipt>(await put("/m/a.md", "x\n", "&message=%20Move%20the%20launch%20%20"), 201)
    expect(await row(written.version_id)).toMatchObject({ message: "Move the launch", message_by: null })
    const patched = await ok<Receipt>(await patch("/m/a.md", [{ old_text: "x", new_text: "y" }], "&message=Rename%20x"))
    expect((await versions("/m/a.md")).map((version) => version.message)).toEqual(["Rename x", "Move the launch"])
    expect(await row(patched.version_id)).toMatchObject({ message: "Rename x", message_by: null })

    const tooLong = await failure(await put("/m/a.md", "z\n", `&message=${"m".repeat(121)}`))
    expect(tooLong).toMatchObject({ status: 422, code: "validation_error", field: "message" })
    // Invisible characters only where text needs them: an emoji sequence is kept, hidden selectors or joiners are not.
    for (const hidden of [`Fix typo 😀${"\uFE00".repeat(20)}`, `Fix${"\u200D\u200C".repeat(16)}`]) {
      expect(await failure(await put("/m/a.md", "z\n", `&message=${encodeURIComponent(hidden)}`))).toMatchObject({ status: 422, code: "validation_error", field: "message" })
    }
    const emoji = await ok<Receipt>(await put("/m/b.md", "w\n", `&message=${encodeURIComponent("Pair with 👩\u200D💻")}`), 201)
    expect(await row(emoji.version_id)).toMatchObject({ message: "Pair with 👩\u200D💻" })
    // An unchanged file writes no version, so its message is not stored anywhere.
    const same = await ok<Receipt>(await put("/m/a.md", "y\n", "&message=noop"))
    expect(same.version_created).toBe(false)
  })

  test("is stored normalized (NFC, one plain space between words); selectors on digits, regional indicators or skin tones are refused", async () => {
    const message = (raw: string): string => `&message=${encodeURIComponent(raw)}`
    // A space and a no-break space alternating, thin spaces and a blank Braille cell carry nothing once normalized.
    const spaced = await ok<Receipt>(await put("/m/n.md", "1\n", message("a b\u00A0c d\u00A0e\u2009f\u2800g Cafe\u0301"), {}), 201)
    expect(await row(spaced.version_id)).toMatchObject({ message: "a b c d e f g Café", message_by: null })
    const longRaw = await ok<Receipt>(await put("/m/n.md", "2\n", message(`${"x".repeat(60)}${"\u00A0".repeat(10)}${"y".repeat(59)}`)))
    expect(await row(longRaw.version_id)).toMatchObject({ message: `${"x".repeat(60)} ${"y".repeat(59)}` })
    for (const bad of ["Step 1\uFE0F", "Go \u{1F1FA}\u{1F1F8}\uFE0F", "Thanks 👍\u{1F3FD}\uFE0F", "x\u0301\u0302\u0303\u0304\u0305", "Fix \uE000", "Fix \uFFFD"]) {
      expect(await failure(await put("/m/n.md", "3\n", message(bad))), JSON.stringify(bad)).toMatchObject({ status: 422, code: "validation_error", field: "message" })
    }
    for (const fine of ["Done 😀\uFE0F", "©\uFE0F 2026"]) {
      const written = await ok<Receipt>(await put("/m/n.md", `${fine}\n`, message(fine)))
      expect(await row(written.version_id), JSON.stringify(fine)).toMatchObject({ message: fine })
    }
  })
})

describe("a reviewer's approval message", () => {
  test("is checked and normalized like a write's: hidden text and more than 120 characters are 422 on message, nothing approved", async () => {
    await ok<Receipt>(await put("/p/review.md", "one\n"), 201)
    const proposed = await ok<{ proposal_id: string }>(await put("/p/review.md", "two\n", "", PREFER, world.author.token), 202)
    for (const bad of [`Fix typo 😀${"\uFE00".repeat(20)}`, "Step 1\uFE0F", "x".repeat(121), `Fix${"\u200D\u200C".repeat(16)}`, "\u00A0", ""]) {
      const refused = await failure(await decide(world, proposed.proposal_id, "approve", world.owner.token, { message: bad }))
      expect(refused, JSON.stringify(bad)).toMatchObject({ status: 422, code: "validation_error", field: "message" })
    }
    const approved = await ok<{ approved_version_id: string }>(await decide(world, proposed.proposal_id, "approve", world.owner.token, { message: "Checked\u00A0\u00A0by\u2009me" }))
    expect(await row(approved.approved_version_id)).toMatchObject({ message: "Checked by me", message_by: "user" })
  })
})

describe("the base version", () => {
  test("If-Match is recorded as the base; a stale base_version_id is written anyway and flagged on the receipt and the list", async () => {
    const v1 = await ok<Receipt>(await put("/b/a.md", "one\n"), 201)
    const v2 = await ok<Receipt>(await put("/b/a.md", "two\n", "", { "if-match": `"${v1.version_id}"` }))
    expect(v2).toMatchObject({ previous_version_id: v1.version_id, base_version_id: v1.version_id })
    expect(v2).not.toHaveProperty("stale_base")
    expect(await row(v2.version_id)).toMatchObject({ base_version_id: v1.version_id })

    // The writer read v1, someone wrote v2 since: not refused (If-Match would be), but recorded as an older base.
    const v3 = await ok<Receipt>(await put("/b/a.md", "three\n", `&base_version_id=${v1.version_id}`))
    expect(v3).toMatchObject({ previous_version_id: v2.version_id, base_version_id: v1.version_id, stale_base: true })
    const listed = await versions("/b/a.md", world.viewer.token)
    expect(listed[0]).toMatchObject({ id: v3.version_id, base_version_id: v1.version_id, stale_base: true })
    expect(listed[1]).toMatchObject({ id: v2.version_id, base_version_id: v1.version_id })
    expect(listed[1]).not.toHaveProperty("stale_base")
    expect(listed[2]).not.toHaveProperty("base_version_id")

    const both = await failure(await put("/b/a.md", "four\n", `&base_version_id=${v1.version_id}`, { "if-match": `"${v3.version_id}"` }))
    expect(both).toMatchObject({ status: 422, code: "validation_error", field: "base_version_id" })
  })

  test("a base_version_id that is not a version of the file is refused, so stale_base always names a real older version", async () => {
    const own = await ok<Receipt>(await put("/b/own.md", "one\n"), 201)
    const other = await ok<Receipt>(await put("/b/other.md", "other\n"), 201)
    for (const base of ["ver_from_somewhere_else", other.version_id]) {
      const refused = await failure(await put("/b/own.md", "two\n", `&base_version_id=${base}`))
      expect(refused, base).toMatchObject({ status: 422, code: "validation_error", field: "base_version_id" })
    }
    // A new file has no version to be based on.
    const created = await failure(await put("/b/new.md", "new\n", `&base_version_id=${own.version_id}`))
    expect(created).toMatchObject({ status: 422, code: "validation_error", field: "base_version_id" })
    expect((await versions("/b/own.md")).map((version) => version.id)).toEqual([own.version_id])
  })
})

describe("a proposal keeps its writer", () => {
  test("the held version records the proposer's message and base; approval copies the proposer's writer, not the reviewer's", async () => {
    await world.fixture.admin.query("UPDATE api_keys SET name = 'Grok' WHERE id = $1", [world.author.id])
    const v1 = await ok<Receipt>(await put("/p/theirs.md", "one\n"), 201)
    const proposed = await ok<{ proposal_id: string; proposed_version_id: string }>(
      await put("/p/theirs.md", "two\n", `&message=Grok%20reason&base_version_id=${v1.version_id}`, PREFER, world.author.token), 202)
    const proposer = { principal_id: "principal-carol", connection_id: world.author.id, writer_name: "Grok", key_id: world.author.id }
    expect(await row(proposed.proposed_version_id)).toMatchObject({ ...proposer, message: "Grok reason", message_by: null, base_version_id: v1.version_id })

    const approved = await ok<{ approved_version_id: string }>(await decide(world, proposed.proposal_id, "approve", world.owner.token))
    expect(await row(approved.approved_version_id)).toMatchObject({ ...proposer, message: "Grok reason", message_by: null, base_version_id: v1.version_id })
    const listed = (await versions("/p/theirs.md", world.viewer.token))[0]
    expect(listed).toMatchObject({ id: approved.approved_version_id, message: "Grok reason", written_by: { writer_name: "Grok" }, base_version_id: v1.version_id })
    // The line counts of the proposed bytes hold for the accepted version too.
    expect(listed?.edit).toMatchObject({ kind: "rewrite", lines_added: 1, lines_removed: 1 })
    expect(listed).not.toHaveProperty("stale_base")

    // A reviewer's message replaces the proposer's, as the reviewer's note; the writer is still the proposer.
    const again = await ok<{ proposal_id: string }>(await put("/p/theirs.md", "three\n", "&message=Grok%20again", PREFER, world.author.token), 202)
    const noted = await ok<{ approved_version_id: string }>(await decide(world, again.proposal_id, "approve", world.owner.token, { message: "Checked" }))
    expect(await row(noted.approved_version_id)).toMatchObject({ ...proposer, message: "Checked", message_by: "user", base_version_id: null })
  })

  test("approval copies who wrote the held version's message with it: an owner's note stays the owner's", async () => {
    await ok<Receipt>(await put("/p/noted.md", "one\n"), 201)
    const proposed = await ok<{ proposal_id: string; proposed_version_id: string }>(
      await put("/p/noted.md", "two\n", "&message=Grok%20reason", PREFER, world.author.token), 202)
    // The Space owner notes the held version before approving it.
    await world.fixture.admin.query("UPDATE versions SET message = 'Owner note', message_by = 'user' WHERE id = $1", [proposed.proposed_version_id])
    const approved = await ok<{ approved_version_id: string }>(await decide(world, proposed.proposal_id, "approve", world.owner.token))
    expect(await row(approved.approved_version_id)).toMatchObject({ writer_name: "Grok", message: "Owner note", message_by: "user" })
  })
})

describe("a delegated task check", () => {
  // A delegation may tick the boxes of the owner's note directly (`task-checkbox.ts`); the version is labelled as a task
  // check unless the writer sent its own message. `/v2` file writes make `file` entries, which are never task checks, so
  // the entry write is called directly, as the bridge of `/mcp` does under a verified delegation.
  test("keeps the writer's message; without one it is labelled as a task check", async () => {
    const session = await resolveAuthContext({ authorization: "Bearer alice" }, createCloudTestAuthServices())
    const delegated = { ...session, delegation: {
      marker: "v1" as const, grant_id: "grant-tasks", grant_version: 1, actions: ["read", "write"] as const,
      space_ids: [TREE_SPACE], jti: "jti-tasks", client_id: "task-agent",
    } }
    const note = await createEntryWithAuthority(scopeEngine(world.fixture.engine, session), {
      request: { input: { kind: "content", content: "- [ ] milk\n- [ ] bread\n" }, source: { source_type: "note", collection_id: TREE_SPACE }, options: { dedupe: false } },
      actor: entryWriteActor(session), authorization: KNOWLEDGE_APPEND_AUTHORIZATION,
    })
    const tick = async (base: string, content: string, message?: string): Promise<string> => {
      const receipt = await updateEntryWithAuthority(scopeEngine(world.fixture.engine, delegated), {
        actor: entryWriteActor(delegated), entryId: note.entry_id, authorization: KNOWLEDGE_APPEND_AUTHORIZATION,
        ...(message === undefined ? {} : { metadata: { message } }),
        request: { operation: "replace", base_version_id: base, input: { kind: "content", content } },
      })
      expect(receipt?.checkbox_only).toBe(true)
      return receipt?.version_id ?? ""
    }
    const ticked = await tick(note.version_id, "- [x] milk\n- [ ] bread\n", "Bought milk")
    expect(await row(ticked)).toMatchObject({ message: "Bought milk", message_by: null })
    const unlabelled = await tick(ticked, "- [x] milk\n- [x] bread\n")
    expect(await row(unlabelled)).toMatchObject({ message: "勾选待办" })
  })
})

describe("an upload's completion", () => {
  test("replayed, it returns the same receipt as the first completion: how, by whom and on what base", async () => {
    const upload = await uploadBig(world, "/u/big.pdf", world.owner.token)
    const complete = () => send(world, "POST", `/v2/uploads/${upload.id}/complete`, { parts: upload.parts })
    const first = await ok<Receipt>(await complete())
    expect(first.written_by).toMatchObject({ writer_name: "Claude", connection_id: world.owner.id, key_id: world.owner.id })
    expect(first.edit).toMatchObject({ kind: "create" })
    const replayed = await ok<Receipt>(await complete())
    const facts = ({ version_id, previous_version_id, version_created, edit, written_by, base_version_id, stale_base }: Receipt) =>
      ({ version_id, previous_version_id, version_created, edit, written_by, base_version_id, stale_base })
    expect(facts(replayed)).toEqual(facts(first))
  })
})

describe("diff stats on every new version", () => {
  test("text: lines added and removed on create, rewrite and patch; the receipt and the list agree; binary keeps sizes", async () => {
    const created = await ok<Receipt>(await put("/d/plan.md", "# Plan\n\nShip on Friday.\nRollback is ready.\n"), 201)
    expect(created.edit).toMatchObject({ kind: "create", lines_added: 4, lines_removed: 0 })
    const rewritten = await ok<Receipt>(await put("/d/plan.md", "# Plan\n\nShip on Monday.\nRollback is ready.\nOn call: Ana.\n"))
    expect(rewritten.edit).toMatchObject({ kind: "rewrite", lines_added: 2, lines_removed: 1 })
    const patched = await ok<Receipt>(await patch("/d/plan.md", [{ old_text: "On call: Ana.\n", new_text: "" }]))
    expect(patched.edit).toMatchObject({ kind: "patch", edits: 1, lines_added: 0, lines_removed: 1 })
    const listed = new Map((await versions("/d/plan.md")).map((version) => [version.id, version.edit]))
    for (const receipt of [created, rewritten, patched]) expect(listed.get(receipt.version_id)).toEqual(receipt.edit)
    // Stored beside the edit record, not in it: the previous release parses `edit` strictly and would drop a record with
    // keys it does not know. It still reads every record this engine writes.
    for (const receipt of [created, rewritten, patched]) {
      const stored = await provenance(receipt.version_id)
      expect(PREVIOUS_RELEASE_EDIT.safeParse(stored["edit"]).success, JSON.stringify(stored["edit"])).toBe(true)
      expect(stored["edit_lines"]).toEqual({ added: receipt.edit?.lines_added, removed: receipt.edit?.lines_removed })
    }

    await ok(await put("/d/blob.bin", "\u0000\u0001\u0002", "", { "content-type": "application/octet-stream" }), 201)
    const binary = await ok<Receipt>(await put("/d/blob.bin", "\u0000\u0001\u0002\u0003", "", { "content-type": "application/octet-stream" }))
    expect(binary.edit).toEqual({ kind: "rewrite", size_bytes: 4, previous_size_bytes: 3 })
  })
})

describe("the lean MCP tools", () => {
  test("mira_save says the version, what it replaced, the base, +a/-b and the writer; mira_history lists the writer per version", async () => {
    const first = await lean("mira_save", { kind: "file", path: "/l/notes.md", content: "alpha\nbeta\n" })
    const v1 = String(first.structured["version_id"])
    const second = await lean("mira_save", { kind: "file", path: "/l/notes.md", content: "alpha\ngamma\n", if_match: v1, message: "Replace beta" })
    const v2 = String(second.structured["version_id"])
    expect(second.text).toContain(`version ${v2}, replacing ${v1}, based on ${v1}, +1/-1 lines, written by Claude`)
    expect(second.structured).toMatchObject({ previous_version_id: v1, base_version_id: v1, written_by: { writer_name: "Claude" }, edit: { lines_added: 1, lines_removed: 1 } })

    const stale = await lean("mira_save", { kind: "file", path: "/l/notes.md", content: "delta\n", base_version_id: v1 })
    expect(stale.structured).toMatchObject({ base_version_id: v1, stale_base: true, previous_version_id: v2 })
    expect(stale.text).toContain(`${v1} was not the latest version: this save replaced ${v2}, which you had not read.`)

    const history = await lean("mira_history", { path: "/l/notes.md" })
    const lines = history.text.split("\n")
    expect(lines.find((line) => line.startsWith(`- ${v2} `))).toMatch(/ by Claude, \+1\/-1 lines, based on ver_\w+: Replace beta$/u)
    expect(lines.find((line) => line.startsWith(`- ${String(stale.structured["version_id"])} `))).toContain(`based on ${v1}, an older version`)
  })
})
