// Offline stand-in for the Mirabase developer API: Spaces by external id, versioned files, pinned memories,
// conversations, and keyword-matching `context` / `answer`. Adds controllable latency and fault injection on
// retrieval so tests can verify Sandcastle runs degrade cleanly when memory is slow or unavailable.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface SeenRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingMessage["headers"];
  readonly body: string;
}

interface StoredFile {
  readonly entryId: string;
  versions: { id: string; text: string }[];
}

export interface StoredSession {
  readonly space: string;
  readonly sessionId: string;
  readonly title: string;
  readonly redact: boolean;
  readonly messages: readonly { role: string; content: string }[];
}

const NOW = "2026-12-14T00:00:00Z";
const words = (text: string) => new Set(text.toLowerCase().match(/[a-z0-9]{3,}/gu) ?? []);
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter((word) => b.has(word)).length;

export class MockApi {
  readonly seen: SeenRequest[] = [];
  readonly files = new Map<string, Map<string, StoredFile>>();
  readonly memories: { id: string; space: string; text: string; pinned: boolean }[] = [];
  readonly sessions: StoredSession[] = [];
  /** Paths whose first `If-None-Match: *` write collides with a concurrent agent write. */
  readonly raceOnce = new Set<string>();
  /** Paths whose next write fails with 409 `job_in_flight`. */
  readonly busyOnce = new Set<string>();
  /** Artificial delay in ms applied to the next `/v2/retrieval/context` request. */
  contextDelayMs = 0;
  /** When true, `/v2/retrieval/context` returns 503. */
  failContext = false;

  private readonly spaces = new Map<string, string>();
  private counter = 0;
  private server: Server | undefined;

  get url(): string {
    return `http://127.0.0.1:${(this.server?.address() as AddressInfo).port}`;
  }

  async start(): Promise<this> {
    this.server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        void this.handle(request, Buffer.concat(chunks).toString("utf8"), response);
      });
    });
    await new Promise<void>((resolve) => this.server?.listen(0, "127.0.0.1", resolve));
    return this;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  private id(prefix: string): string {
    this.counter += 1;
    return `${prefix}_${String(this.counter).padStart(6, "0")}`;
  }

  private async handle(request: IncomingMessage, body: string, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://mock");
    const path = decodeURIComponent(url.pathname);
    this.seen.push({ method: request.method ?? "", path, headers: request.headers, body });

    const send = (status: number, json: unknown, headers: Record<string, string> = {}) => {
      if (response.destroyed || response.writableEnded) return;
      response.writeHead(status, { "content-type": "application/json", "x-request-id": this.id("req"), ...headers });
      response.end(JSON.stringify(json));
    };
    const error = (status: number, code: string) =>
      send(status, { error: { code, status, message: `${code} (mock)`, request_id: "req_mock", retryable: status >= 500 } });

    if (request.headers.authorization !== "Bearer mb_test_key") return error(401, "invalid_api_key");

    let match: RegExpExecArray | null;
    if (request.method === "PUT" && (match = /^\/v2\/spaces\/ext:(.+)$/u.exec(path))) {
      const external = match[1] ?? "";
      const known = this.spaces.get(external);
      const id = known ?? this.id("spc");
      this.spaces.set(external, id);
      const name = (JSON.parse(body || "{}") as { name?: string }).name ?? external;
      return send(known === undefined ? 201 : 200, {
        id,
        name,
        external_id: external,
        is_default: false,
        access_role: "owner",
        created_at: NOW,
        updated_at: NOW,
      });
    }

    if (request.method === "GET" && (match = /^\/v2\/spaces\/([^/]+)\/tree$/u.exec(path))) {
      const prefix = `${url.searchParams.get("path") ?? ""}/`;
      const files = [...(this.files.get(match[1] ?? "")?.entries() ?? [])].filter(([name]) => name.startsWith(prefix));
      if (files.length === 0) return error(404, "not_found");
      return send(200, {
        data: files.map(([name, file]) => ({
          path: name,
          name: name.slice(prefix.length),
          kind: "file",
          entry_id: file.entryId,
          version_id: file.versions.at(-1)?.id,
          updated_at: NOW,
        })),
        changes_cursor: "cur_mock",
      });
    }

    if (request.method === "PUT" && (match = /^\/v2\/spaces\/([^/]+)\/files$/u.exec(path))) {
      const space = match[1] ?? "";
      const filePath = url.searchParams.get("path") ?? "";
      const files = this.files.get(space) ?? new Map<string, StoredFile>();
      this.files.set(space, files);
      if (this.busyOnce.delete(filePath)) return error(409, "job_in_flight");
      const createOnly = request.headers["if-none-match"] === "*";
      if (createOnly && this.raceOnce.delete(filePath)) {
        files.set(filePath, { entryId: this.id("ent"), versions: [{ id: this.id("ver"), text: "# Concurrent agent ADR\n" }] });
      }
      const existing = files.get(filePath);
      if (createOnly && existing !== undefined) return error(412, "precondition_failed");
      const file = existing ?? { entryId: this.id("ent"), versions: [] };
      files.set(filePath, file);
      const previous = file.versions.at(-1)?.id;
      const version = { id: this.id("ver"), text: body };
      file.versions.push(version);
      return send(existing === undefined ? 201 : 200, {
        entry: {
          id: file.entryId,
          space_id: space,
          title: filePath.split("/").at(-1),
          latest_version_id: version.id,
          metadata: {},
          created_at: NOW,
          updated_at: NOW,
          file: null,
          knowledge: { state: "indexed" },
          memory: null,
          memory_exclude: false,
          access: {},
        },
        version_id: version.id,
        ...(previous === undefined ? {} : { previous_version_id: previous }),
        version_created: true,
      });
    }

    if (request.method === "POST" && path === "/v2/memories") {
      const input = JSON.parse(body) as { space_id: string; text: string; kind: string; scope: string; pinned?: boolean };
      const memory = { id: this.id("mem"), space: input.space_id, text: input.text, pinned: input.pinned === true };
      this.memories.push(memory);
      return send(201, {
        id: memory.id,
        space_id: memory.space,
        scope: input.scope,
        kind: input.kind,
        status: "confirmed",
        text: input.text,
        pinned: memory.pinned,
        created_at: NOW,
        updated_at: NOW,
      });
    }

    if (request.method === "POST" && (match = /^\/v2\/spaces\/([^/]+)\/ingest$/u.exec(path))) {
      const input = JSON.parse(body) as {
        session_id: string;
        title?: string;
        redact_secrets?: boolean;
        messages?: { role: string; content: string }[];
      };
      this.sessions.push({
        space: match[1] ?? "",
        sessionId: input.session_id,
        title: input.title ?? "",
        redact: input.redact_secrets === true,
        messages: input.messages ?? [],
      });
      return send(202, { entry_id: this.id("ent"), version_id: this.id("ver"), job_id: this.id("job"), knowledge: { state: "readable" } });
    }

    if (request.method === "POST" && path === "/v2/retrieval/context") {
      if (this.contextDelayMs > 0) {
        const delay = this.contextDelayMs;
        this.contextDelayMs = 0;
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
      }
      if (this.failContext) return error(503, "service_unavailable");
      const input = JSON.parse(body) as { task?: string; space_ids?: string[]; budget_tokens?: number };
      const space = input.space_ids?.[0] ?? "";
      const asked = words(input.task ?? "");
      const ranked = [...(this.files.get(space)?.entries() ?? [])]
        .map(([filePath, file]) => ({ filePath, file, version: file.versions.at(-1), score: 0 }))
        .map((hit) => ({ ...hit, score: overlap(asked, words(hit.version?.text ?? "")) }))
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score);
      const items = ranked.map((hit, index) => ({
        entry_id: hit.file.entryId,
        version_id: hit.version?.id ?? "",
        title: hit.filePath.split("/").at(-1) ?? "",
        text: hit.version?.text ?? "",
        citation_id: `c${index + 1}`,
        source: "files",
        path: hit.filePath,
      }));
      const pinned = this.memories.filter((memory) => memory.space === space && memory.pinned).map((memory) => `- ${memory.text}`);
      const sections: string[] = [];
      if (pinned.length > 0) sections.push(`Preferences:\n${pinned.join("\n")}`);
      for (const item of items) sections.push(`[${item.citation_id}] (${item.path}) ${item.text}`);
      const text = sections.join("\n\n");
      const route = { purpose: "coding", tier: "standard", rules_fired: [], sources: [], unused_tokens: 0 };
      return send(200, {
        pack_id: this.id("pck"),
        items,
        route,
        tokens_used: Math.ceil(text.length / 4),
        budget_tokens: input.budget_tokens ?? 1500,
        tokenizer: "cl100k_base",
        omitted: { count: 0, max_score: null },
        scope_used: { space_ids: [space] },
        partial: false,
        rendered: { text, tokens: Math.ceil(text.length / 4) },
      });
    }

    if (request.method === "POST" && path === "/v2/retrieval/answer") {
      const input = JSON.parse(body) as { question?: string; space_ids?: string[] };
      const space = input.space_ids?.[0] ?? "";
      const asked = words(input.question ?? "");
      const ranked = [...(this.files.get(space)?.entries() ?? [])]
        .map(([filePath, file]) => ({ filePath, file, version: file.versions.at(-1), score: 0 }))
        .map((hit) => ({ ...hit, score: overlap(asked, words(hit.version?.text ?? "")) }))
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score);
      const best = ranked[0];
      const item =
        best === undefined
          ? undefined
          : {
              entry_id: best.file.entryId,
              version_id: best.version?.id ?? "",
              title: best.filePath.split("/").at(-1) ?? "",
              text: best.version?.text ?? "",
              citation_id: "c1",
              source: "files",
              path: best.filePath,
            };
      const decision = /## Decision\n\n([^\n]+)/u.exec(best?.version?.text ?? "")?.[1];
      const route = { purpose: "coding", tier: "standard", rules_fired: [], sources: [], unused_tokens: 0 };
      return send(200, {
        status: item === undefined ? "abstained" : "answered",
        answer: item === undefined ? "Nothing in this project's records answers that." : `${decision ?? item.text} [c1]`,
        citations: item === undefined ? [] : [item],
        evidence_count: item === undefined ? 0 : 1,
        pack_id: this.id("pck"),
        partial: false,
        route,
      });
    }

    return error(404, "not_found");
  }
}
