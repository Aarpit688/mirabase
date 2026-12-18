/**
 * The two network requests the installer makes, and only when the person chose a sign-in method: it checks an API key
 * against `GET /v2/whoami` before writing it anywhere, and asks a server that is not Mirabase Cloud whether it offers
 * MCP sign-in. The key goes to the server it is meant for and nowhere else, and is never part of a returned message.
 */
import { apiBase, DEFAULT_API_URL, type McpLinkOptions, mcpUrl } from "./index.js";

export type Fetch = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal; redirect?: "error" },
) => Promise<{
  readonly status: number;
  json(): Promise<unknown>;
}>;

const TIMEOUT_MS = 10_000;

export type KeyCheck =
  | {
      readonly ok: true;
      /** The key's name and its owner, as the server knows them. */
      readonly keyName?: string | undefined;
      readonly displayName?: string | undefined;
      /** The key's first characters (not secret), to tell keys apart. */
      readonly prefix?: string | undefined;
      /** The Spaces the key is limited to; undefined when it is not limited. */
      readonly spaces?: readonly string[] | undefined;
      readonly capabilities?: readonly string[] | undefined;
    }
  /** `refused`: the server answered and did not accept the key. `unreachable`: no answer. */
  | { readonly ok: false; readonly reason: "refused" | "unreachable"; readonly detail: string };

/** A string from the server, without control characters, so it cannot move the cursor or recolour the terminal. */
function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f]/gu, "");
  return clean === "" ? undefined : clean;
}

function texts(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.map(text);
  return items.every((item) => item !== undefined) ? (items as string[]) : undefined;
}

/** A key goes over `https`, or over `http` only to this machine. */
function secureBase(base: string): boolean {
  const { protocol, hostname } = new URL(base);
  return protocol === "https:" || (protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(hostname));
}

/** Asks the server who the key is. The key is sent in the `Authorization` header of that one request only. */
export async function checkKey(options: McpLinkOptions, key: string, fetcher: Fetch = fetch as Fetch): Promise<KeyCheck> {
  const base = apiBase(options);
  if (!secureBase(base)) throw new Error(`The API address must be https (or http on this machine), so the key is not sent in the clear: ${base}`);
  const url = `${base}/v2/whoami`;
  let response: Awaited<ReturnType<Fetch>>;
  try {
    // No redirect is followed: the key goes to this address and nowhere else.
    response = await fetcher(url, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
  } catch (error) {
    // The message of a network error names the host, never the header.
    return { ok: false, reason: "unreachable", detail: `${url}: ${error instanceof Error ? error.message : "no answer"}` };
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, reason: "refused", detail: `The server refused this key (${String(response.status)}).` };
  }
  if (response.status !== 200) return { ok: false, reason: "unreachable", detail: `${url} answered ${String(response.status)}.` };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = {};
  }
  const root = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const keyInfo = typeof root.key === "object" && root.key !== null ? (root.key as Record<string, unknown>) : {};
  return {
    ok: true,
    keyName: text(root.key_name),
    displayName: text(root.display_name),
    prefix: text(keyInfo.prefix),
    spaces: texts(keyInfo.allowed_space_ids),
    capabilities: texts(root.effective_capabilities),
  };
}

/** Whether the options point at Mirabase Cloud, which offers sign-in. */
export function isCloud(options: McpLinkOptions): boolean {
  return new URL(apiBase(options)).origin === new URL(DEFAULT_API_URL).origin;
}

/**
 * Whether the server offers MCP sign-in: Mirabase Cloud does; any other server is asked for its protected resource
 * metadata (RFC 9728), at the path the MCP authorization spec names. A self-hosted engine has none.
 */
export async function offersSignIn(options: McpLinkOptions, fetcher: Fetch = fetch as Fetch): Promise<boolean> {
  if (isCloud(options)) return true;
  const url = new URL(mcpUrl({ ...options, auth: "oauth" }));
  const metadata = `${url.origin}/.well-known/oauth-protected-resource${url.pathname === "/" ? "" : url.pathname}`;
  try {
    const response = await fetcher(metadata, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.status !== 200) return false;
    const body = (await response.json()) as { authorization_servers?: unknown };
    return Array.isArray(body.authorization_servers) && body.authorization_servers.length > 0;
  } catch {
    return false;
  }
}

/** One line about a key the server accepted. Names and the prefix only: never the key. */
export function describeKey(check: Extract<KeyCheck, { ok: true }>): string {
  const who = [check.keyName, check.displayName === check.keyName ? undefined : check.displayName].filter((part) => part !== undefined).join(", ");
  const parts = [
    who === "" ? undefined : who,
    check.prefix === undefined ? undefined : `prefix ${check.prefix}`,
    check.spaces === undefined ? "all Spaces" : `Spaces: ${check.spaces.join(", ")}`,
  ].filter((part) => part !== undefined);
  return `The server accepted the key (${parts.join("; ")}).`;
}
