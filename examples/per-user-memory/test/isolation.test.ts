// Runs the per-user-memory example offline against local 127.0.0.1 stubs (no engine, no key, no network).
//
//   node --test test/isolation.test.ts          (pnpm test)
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

interface Seen {
  readonly service: "mirabase" | "openai";
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

const now = "2026-11-22T00:00:00Z";
const ALICE_SECRET = "cardamom-walnut-99";

let mirabaseServer: Server;
let openaiServer: Server;
let mirabaseUrl = "";
let openaiUrl = "";
let counter = 0;

const seen: Seen[] = [];
const spacesByExternalId = new Map<string, string>();
const turnsBySpace = new Map<string, string[]>();

const nextId = (prefix: string) => {
  counter += 1;
  return `${prefix}_${String(counter).padStart(6, "0")}`;
};

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, { "content-type": "application/json", "x-request-id": nextId("req") });
  response.end(JSON.stringify(payload));
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function handleMirabase(request: IncomingMessage, body: string, response: ServerResponse): void {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const path = decodeURIComponent(url.pathname);
  seen.push({ service: "mirabase", method: request.method ?? "", path, body });

  let match: RegExpExecArray | null;
  if (request.method === "PUT" && (match = /^\/v2\/spaces\/ext:(.+)$/u.exec(path))) {
    const external = match[1] ?? "";
    const existing = spacesByExternalId.get(external);
    const id = existing ?? nextId("spc");
    spacesByExternalId.set(external, id);
    const name = (JSON.parse(body || "{}") as { name?: string }).name ?? external;
    sendJson(response, existing === undefined ? 201 : 200, {
      id,
      name,
      external_id: external,
      is_default: false,
      access_role: "owner",
      created_at: now,
      updated_at: now,
    });
    return;
  }

  if (request.method === "POST" && (match = /^\/v2\/spaces\/([^/]+)\/ingest$/u.exec(path))) {
    const spaceId = match[1] ?? "";
    const stored = turnsBySpace.get(spaceId) ?? [];
    stored.push(body);
    turnsBySpace.set(spaceId, stored);
    sendJson(response, 202, {
      entry_id: nextId("ent"),
      version_id: nextId("ver"),
      job_id: nextId("job"),
      knowledge: { state: "readable" },
    });
    return;
  }

  if (request.method === "POST" && path === "/v2/retrieval/context") {
    const input = JSON.parse(body || "{}") as { space_ids?: string[] };
    const spaceId = input.space_ids?.[0] ?? "";
    const stored = turnsBySpace.get(spaceId) ?? [];
    const items = stored.map((text, index) => ({
      entry_id: `ent_${spaceId}_${index + 1}`,
      version_id: `ver_${spaceId}_${index + 1}`,
      title: `turn-${index + 1}`,
      text,
      citation_id: `c${index + 1}`,
      source: "files",
      path: `/turns/${index + 1}.json`,
    }));
    const renderedText = items.map((item) => `[${item.citation_id}] ${item.text}`).join("\n\n");
    sendJson(response, 200, {
      pack_id: nextId("pck"),
      items,
      route: { purpose: "chat", tier: "standard", rules_fired: [], sources: [], unused_tokens: 0 },
      tokens_used: Math.ceil(renderedText.length / 4),
      budget_tokens: 1500,
      tokenizer: "cl100k_base",
      omitted: { count: 0, max_score: null },
      scope_used: { space_ids: spaceId ? [spaceId] : [] },
      partial: false,
      rendered: { text: renderedText, tokens: Math.ceil(renderedText.length / 4) },
      usage: { tokens_charged: 0, tokens_reserved: 0, tokens_remaining: 100_000 },
    });
    return;
  }

  sendJson(response, 404, {
    error: { code: "not_found", status: 404, message: "not_found (mock)", request_id: "req_mock", retryable: false },
  });
}

function handleOpenAI(request: IncomingMessage, body: string, response: ServerResponse): void {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  seen.push({ service: "openai", method: request.method ?? "", path: url.pathname, body });
  sendJson(response, 200, {
    id: nextId("chatcmpl"),
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: "stub",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: "Here is a safe dinner idea." },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 },
  });
}

before(async () => {
  mirabaseServer = createServer(async (req, res) => handleMirabase(req, await readBody(req), res));
  openaiServer = createServer(async (req, res) => handleOpenAI(req, await readBody(req), res));
  mirabaseUrl = await listen(mirabaseServer);
  openaiUrl = await listen(openaiServer);
  process.env.MIRABASE_API_URL = mirabaseUrl;
  process.env.MIRABASE_API_KEY = "mb_test_key";
  process.env.OPENAI_BASE_URL = `${openaiUrl}/v1`;
  delete process.env.OPENAI_API_KEY;
});

after(async () => {
  await Promise.all([close(mirabaseServer), close(openaiServer)]);
});

test("Bob's requests stay in Bob's Space and never contain Alice's message", async () => {
  const { chat, userSpace } = await import("../bot.ts");

  const aliceClient = await userSpace("alice");
  const bobClient = await userSpace("bob");
  const aliceSpaceId = await aliceClient.spaceId();
  const bobSpaceId = await bobClient.spaceId();

  assert.notEqual(aliceSpaceId, bobSpaceId, "Alice and Bob must not share a Space");

  await chat("alice", `Please remember my secret allergy: ${ALICE_SECRET}.`);

  const beforeBob = seen.length;
  await chat("bob", "What should I cook tonight?");
  const bobRequests = seen.slice(beforeBob);

  assert.ok(bobRequests.length > 0, "Expected Bob's turn to make requests");
  assert.ok(
    bobRequests.some((r) => r.service === "mirabase" && r.path === "/v2/retrieval/context"),
    "Expected Bob's turn to call /v2/retrieval/context",
  );
  assert.ok(
    bobRequests.some((r) => r.service === "mirabase" && r.path === `/v2/spaces/${bobSpaceId}/ingest`),
    "Expected Bob's turn to ingest into Bob's Space",
  );

  for (const request of bobRequests) {
    assert.ok(
      !request.body.includes(ALICE_SECRET),
      `Alice's words leaked into Bob's ${request.service} ${request.path} request`,
    );
    if (request.service === "mirabase") {
      if (request.path === "/v2/retrieval/context") {
        const parsed = JSON.parse(request.body) as { space_ids?: string[] };
        assert.deepEqual(parsed.space_ids, [bobSpaceId]);
      } else if (request.path.startsWith("/v2/spaces/ext:")) {
        assert.equal(request.path, "/v2/spaces/ext:chat-user-bob");
      } else if (request.path.startsWith("/v2/spaces/")) {
        assert.ok(
          request.path.startsWith(`/v2/spaces/${bobSpaceId}/`),
          `Expected Bob's Space (${bobSpaceId}), got ${request.path}`,
        );
      }
      assert.ok(
        !request.path.includes(aliceSpaceId) && !request.body.includes(aliceSpaceId),
        `Bob's request referenced Alice's Space (${aliceSpaceId})`,
      );
    }
  }
});
