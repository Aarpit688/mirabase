import assert from "node:assert/strict";
import { test } from "node:test";
import { Mirabase } from "@mirabase/sdk/developer";
import { review } from "./review.ts";

// Exercise the real SDK over an in-memory transport. Only the owner can publish a version.
test("approval publishes, rejection leaves the file alone, a stale approval keeps the newer edit", async () => {
  let content = "";
  let version = 0;
  const pending = new Map<string, { text: string; base: number }>();
  const decisions: string[] = [];
  const transport: typeof fetch = async (url, init) => {
    const req = new Request(url, init);
    const { pathname, searchParams } = new URL(req.url);
    const owner = req.headers.get("authorization") === "Bearer mb_live_reviewer";
    const etag = `"v${version}"`;
    if (pathname === "/v2/spaces/spc_demo/files") {
      assert.equal(searchParams.get("path"), "/handbook.md");
      if (req.method === "GET") {
        return new Response(content, { headers: { etag, "mirabase-version-id": String(version) } });
      }
      assert.equal(req.method, "PUT");
      const text = await req.text();
      if (owner) {
        content = text;
        return Response.json({ version_id: String(++version) });
      }
      assert.equal(req.headers.get("authorization"), "Bearer mb_live_agent");
      assert.equal(req.headers.get("prefer"), "handling=proposal");
      assert.equal(req.headers.get("if-match"), etag);
      const id = `prop_${decisions.length}`;
      pending.set(id, { text, base: version });
      return Response.json({ applied: false, proposal_id: id, base_version_id: String(version) }, { status: 202 });
    }

    assert.ok(owner, "only the reviewer should make review calls");
    const match = /^\/v2\/proposals\/([^/]+)\/(diff|approve|reject)$/.exec(pathname);
    assert.ok(match, pathname);
    const [, id, action] = match;
    const proposal = pending.get(id);
    assert.ok(proposal);
    if (action === "diff") return Response.json({ unified_diff: `-${content}+${proposal.text}` });
    assert.equal(req.method, "POST");
    if (action === "approve" && version !== proposal.base) {
      decisions.push("conflict");
      return Response.json({ error: { code: "proposal_conflict", message: "line changed" } }, { status: 409 });
    }
    if (action === "approve") {
      content = proposal.text;
      version++;
    }
    decisions.push(action);
    pending.delete(id);
    return Response.json({ status: action === "approve" ? "approved" : "rejected" });
  };

  const client = (apiKey: string) =>
    new Mirabase({ apiKey, baseUrl: "http://127.0.0.1:4010", spaceId: "spc_demo", fetch: transport, maxRetries: 0 });
  const output: string[] = [];
  await review(client("mb_live_reviewer"), client("mb_live_agent"), (message) => output.push(message));
  assert.deepEqual(decisions, ["approve", "reject", "conflict", "reject"]);
  assert.equal(pending.size, 0);
  assert.equal(version, 3);
  assert.equal(content, "Office hours start at 8.\n");
  assert.equal(output.filter((line) => line.startsWith("-Office hours")).length, 3);
});
