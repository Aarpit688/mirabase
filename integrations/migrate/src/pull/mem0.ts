/**
 * `mirabase-migrate pull mem0`: saves every memory of a Mem0 Platform project to a JSON Lines file, read-only, with
 * the user's own key. Import never contacts Mem0; this separate command exists because Mem0's export job is written
 * by a model and can be incomplete, while its list endpoints return every memory.
 *
 * The key is read by the caller from `MEM0_API_KEY` and is never printed or written. Every `next` link must stay on
 * the origin the pull started from. The list is written to `<out>.partial` and appears under `out` only when every
 * entity and every page was read, so a file under that name is always complete.
 */
import { closeSync, existsSync, linkSync, openSync, rmSync, writeSync } from "node:fs";

import { isObject } from "../plan.js";
import { type FetchDeps, fetchJson, PullError } from "./http.js";

export const MEM0_DEFAULT_URL = "https://api.mem0.ai";
const PAGE_SIZE = 200;
const ENTITY_TYPES = new Set(["user", "agent", "app", "run"]);

export interface PullMem0Options extends FetchDeps {
  readonly key: string;
  readonly out: string;
  readonly sourceUrl?: string | undefined;
  /** Told about each entity and the total. */
  readonly log?: ((line: string) => void) | undefined;
}

export interface PullMem0Result {
  readonly entities: number;
  readonly memories: number;
  readonly file: string;
}

function page(value: unknown): { rows: unknown[]; next: string | undefined; count: number | undefined } {
  if (Array.isArray(value)) return { rows: value, next: undefined, count: undefined };
  if (!isObject(value)) return { rows: [], next: undefined, count: undefined };
  const rows = Array.isArray(value.results) ? value.results : Array.isArray(value.memories) ? value.memories : [];
  return { rows, next: typeof value.next === "string" && value.next !== "" ? value.next : undefined, count: typeof value.count === "number" ? value.count : undefined };
}

export async function pullMem0(options: PullMem0Options): Promise<PullMem0Result> {
  const base = new URL(options.sourceUrl ?? MEM0_DEFAULT_URL);
  const origin = base.origin;
  const at = (path: string) => `${origin}${path}`;
  const sameOrigin = (url: string): string => {
    let parsed: URL;
    try {
      parsed = new URL(url, origin);
    } catch {
      throw new PullError("The service answered with a next page that is not a URL. Nothing more was read.");
    }
    if (parsed.origin !== origin) throw new PullError(`The service pointed the next page at another host (${parsed.origin}). Nothing more was read.`);
    return parsed.toString();
  };
  const headers = { Authorization: `Token ${options.key}`, "Content-Type": "application/json", Accept: "application/json" };
  const log = options.log ?? (() => undefined);

  // Refuses to overwrite, before anything is fetched.
  if (existsSync(options.out)) throw new PullError(`${options.out} exists already. Name another file with --out.`);
  const partial = `${options.out}.partial`;
  const fd = openSync(partial, "w", 0o600);
  let memories = 0;
  let entities = 0;
  let complete = false;
  try {
    await fetchJson(at("/v1/ping/"), { method: "GET", headers }, options);
    const list: { type: string; id: string }[] = [];
    let url: string | undefined = at("/v1/entities/");
    while (url !== undefined) {
      const found = page(await fetchJson(url, { method: "GET", headers }, options));
      for (const row of found.rows) {
        if (!isObject(row) || typeof row.type !== "string" || !ENTITY_TYPES.has(row.type)) continue;
        const id = typeof row.name === "string" && row.name !== "" ? row.name : typeof row.id === "string" ? row.id : undefined;
        if (id !== undefined) list.push({ type: row.type, id });
      }
      url = found.next === undefined ? undefined : sameOrigin(found.next);
    }
    const seen = new Set<string>();
    for (const entity of list) {
      entities += 1;
      let received = 0;
      let count: number | undefined;
      for (let number = 1; ; number += 1) {
        const found = page(
          await fetchJson(
            at(`/v3/memories/?page=${String(number)}&page_size=${String(PAGE_SIZE)}`),
            { method: "POST", headers, body: JSON.stringify({ filters: { [`${entity.type}_id`]: entity.id }, show_expired: true }) },
            options,
          ),
        );
        count ??= found.count;
        for (const row of found.rows) {
          if (!isObject(row)) continue;
          received += 1;
          const id = typeof row.id === "string" ? row.id : undefined;
          if (id !== undefined && seen.has(id)) continue;
          if (id !== undefined) seen.add(id);
          writeSync(fd, `${JSON.stringify({ ...row, _entity: { type: entity.type, id: entity.id } })}\n`);
          memories += 1;
        }
        if (found.next === undefined || found.rows.length === 0) break;
        sameOrigin(found.next);
      }
      log(`  ${entity.type} ${entity.id}: ${String(received)}${count === undefined ? "" : `/${String(count)}`}`);
    }
    complete = true;
  } finally {
    closeSync(fd);
    // An incomplete list is never left where an import would read it as the whole.
    if (complete) {
      try {
        linkSync(partial, options.out);
      } finally {
        rmSync(partial, { force: true });
      }
    } else rmSync(partial, { force: true });
  }
  log(`Saved ${String(memories)} memories of ${String(entities)} entities to ${options.out}.`);
  log(`Next: mirabase-migrate mem0 ${options.out}`);
  return { entities, memories, file: options.out };
}
