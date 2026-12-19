/** JSON over HTTP for the pull commands: retries rate limits and server errors, and never puts a key in a message. */

export interface FetchDeps {
  readonly fetch: typeof fetch;
  readonly sleep: (ms: number) => Promise<void>;
}

export class PullError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "PullError";
  }
}

const MAX_RETRIES = 5;
const MAX_RETRY_AFTER_SECONDS = 120;

/** `GET /v1/entities/`: method and path only, never the query or headers. */
function describe(url: string, init: RequestInit): string {
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    // Keep the string.
  }
  return `${init.method ?? "GET"} ${path}`;
}

function retryAfter(response: Response, attempt: number): number {
  const header = response.headers.get("retry-after");
  const seconds = header === null ? Number.NaN : Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, MAX_RETRY_AFTER_SECONDS);
  const date = header === null ? Number.NaN : Date.parse(header);
  if (Number.isFinite(date)) return Math.min(Math.max(0, (date - Date.now()) / 1000), MAX_RETRY_AFTER_SECONDS);
  return Math.min(2 ** attempt, MAX_RETRY_AFTER_SECONDS);
}

export async function fetchJson(url: string, init: RequestInit, deps: FetchDeps): Promise<unknown> {
  const what = describe(url, init);
  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    try {
      response = await deps.fetch(url, init);
    } catch {
      if (attempt >= MAX_RETRIES) throw new PullError(`${what}: the service cannot be reached.`);
      await deps.sleep(Math.min(2 ** attempt, 30) * 1000);
      continue;
    }
    if ((response.status === 429 || response.status >= 500) && attempt < MAX_RETRIES) {
      await deps.sleep(retryAfter(response, attempt) * 1000);
      continue;
    }
    if (!response.ok) {
      const hint = response.status === 401 || response.status === 403 ? " Check the key." : "";
      throw new PullError(`${what}: ${String(response.status)}.${hint}`, response.status);
    }
    try {
      return await response.json();
    } catch {
      throw new PullError(`${what}: the response is not JSON.`);
    }
  }
}
