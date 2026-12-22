import type { WebhookPayload } from "./generated/operations.js";

/**
 * Receiving webhooks. Mirabase signs every request with `Mirabase-Signature: t=<unix seconds>,v1=<hex>`, where `v1`
 * is HMAC-SHA256 of `t + "." + raw body` keyed by the whole secret string (`whsec_…`). Verify against the raw
 * bytes you received, before parsing JSON, and dedupe on `Mirabase-Delivery-Id`: a retry resends the same batch.
 * Uses Web Crypto, so it runs in Node 20+, Deno, Bun, Workers and browsers.
 */

export interface VerifyWebhookOptions {
  readonly secret: string;
  /** The `Mirabase-Signature` header. */
  readonly header: string | null | undefined;
  /** The raw request body, exactly as received. */
  readonly body: string | Uint8Array;
  /** Reject a signature older or newer than this many seconds. Default 300; a negative or non-finite value rejects everything. */
  readonly toleranceSeconds?: number;
  /** Unix seconds to compare against. Defaults to now. */
  readonly nowSeconds?: number;
}

const encoder = new TextEncoder();
const DIGEST = /^[0-9a-f]{64}$/u;
const ASCII_OWS = /^[ \t]+|[ \t]+$/gu;
const TIMESTAMP_PATTERN = /^(?:0|[1-9]\d{0,11})$/u;
const MAX_HEADER_LENGTH = 1024;

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameText(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

/**
 * True when the header is a valid, fresh signature of this body. Several `v1` values (a future rotation) are fine. An
 * empty secret never verifies.
 */
export async function verifyWebhookSignature(options: VerifyWebhookOptions): Promise<boolean> {
  // An unset secret must not become an empty HMAC key that anyone can sign with (Web Crypto would throw on it).
  if (options.header == null || !options.secret || options.header.length > MAX_HEADER_LENGTH) return false;
  const tolerance = options.toleranceSeconds ?? 300;
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(tolerance) || tolerance < 0 || !Number.isFinite(now)) return false;
  const parts = options.header.split(",").map((part) => {
    const trimmed = part.replace(ASCII_OWS, "");
    const sep = trimmed.indexOf("=");
    return sep < 0 ? ([trimmed, undefined] as const) : ([trimmed.slice(0, sep), trimmed.slice(sep + 1)] as const);
  });
  const stamps = parts.filter(([name]) => name === "t");
  // Exactly one timestamp: with two, which one the MAC covered would depend on the parser.
  const timestamp = stamps.length === 1 ? stamps[0]?.[1] : undefined;
  if (timestamp === undefined || !TIMESTAMP_PATTERN.test(timestamp)) return false;
  if (Math.abs(now - Number(timestamp)) > tolerance) return false;
  const body = typeof options.body === "string" ? encoder.encode(options.body) : options.body;
  const signed = new Uint8Array(timestamp.length + 1 + body.length);
  signed.set(encoder.encode(`${timestamp}.`));
  signed.set(body, timestamp.length + 1);
  const key = await crypto.subtle.importKey("raw", encoder.encode(options.secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const expected = toHex(await crypto.subtle.sign("HMAC", key, signed));
  let matched = false;
  for (const [name, value] of parts) {
    if (name === "v1" && value !== undefined && DIGEST.test(value) && sameText(value, expected)) matched = true;
  }
  return matched;
}

/** Verifies, then parses the body. Throws when the signature does not hold. */
export async function parseWebhook(options: VerifyWebhookOptions): Promise<WebhookPayload> {
  if (!(await verifyWebhookSignature(options))) throw new Error("Mirabase webhook signature is invalid or too old");
  const text = typeof options.body === "string" ? options.body : new TextDecoder().decode(options.body);
  return JSON.parse(text) as WebhookPayload;
}

/**
 * Billing alerts (prepaid tokens) are signed with Standard Webhooks instead: headers `webhook-id`, `webhook-timestamp`
 * and `webhook-signature` (`v1,<base64>` entries separated by spaces), HMAC-SHA256 of `id + "." + timestamp + "." + raw
 * body` keyed by the base64 bytes after `whsec_`. Any Standard Webhooks implementation verifies them too; this is the same check
 * without a dependency. Dedupe on `webhook-id`: a retry resends the same alert.
 */
export interface VerifyStandardWebhookOptions {
  readonly secret: string;
  /** The request headers (a `Headers` object or a plain record, any case). */
  readonly headers: Headers | Readonly<Record<string, string | undefined>>;
  readonly body: string | Uint8Array;
  /** Reject a signature older or newer than this many seconds. Default 300; a negative or non-finite value rejects everything. */
  readonly toleranceSeconds?: number;
  readonly nowSeconds?: number;
}

function headerOf(headers: VerifyStandardWebhookOptions["headers"], name: string): string | undefined {
  if (typeof (headers as Headers).get === "function") return (headers as Headers).get(name) ?? undefined;
  const record = headers as Readonly<Record<string, string | undefined>>;
  const key = Object.keys(record).find((candidate) => candidate.toLowerCase() === name);
  return key === undefined ? undefined : record[key];
}

function base64Bytes(text: string): Uint8Array<ArrayBuffer> {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(text)) {
    throw new Error("Invalid base64 secret");
  }
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function toBase64(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function verifyStandardWebhook(options: VerifyStandardWebhookOptions): Promise<boolean> {
  const id = headerOf(options.headers, "webhook-id");
  const timestamp = headerOf(options.headers, "webhook-timestamp");
  const signatures = headerOf(options.headers, "webhook-signature");
  if (!id || timestamp === undefined || signatures === undefined || !/^\d{1,12}$/u.test(timestamp)) return false;
  const tolerance = options.toleranceSeconds ?? 300;
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(tolerance) || tolerance < 0 || !Number.isFinite(now)) return false;
  if (Math.abs(now - Number(timestamp)) > tolerance) return false;
  let keyBytes: Uint8Array<ArrayBuffer>;
  try {
    keyBytes = base64Bytes(options.secret.startsWith("whsec_") ? options.secret.slice("whsec_".length) : options.secret);
  } catch {
    return false;
  }
  // "" or a bare "whsec_" decodes to no key at all: never verifies (Web Crypto would throw on a zero-length key).
  if (keyBytes.length === 0) return false;
  const body = typeof options.body === "string" ? encoder.encode(options.body) : options.body;
  const prefix = encoder.encode(`${id}.${timestamp}.`);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix);
  signed.set(body, prefix.length);
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = toBase64(await crypto.subtle.sign("HMAC", key, signed));
  let matched = false;
  for (const entry of signatures.split(" ")) {
    const comma = entry.indexOf(",");
    if (comma < 0) continue;
    const version = entry.slice(0, comma);
    const value = entry.slice(comma + 1);
    if (version === "v1" && sameText(value, expected)) matched = true;
  }
  return matched;
}

/** A billing alert delivery, verified and parsed. Throws when the signature does not hold. */
export async function parseBillingAlert(options: VerifyStandardWebhookOptions): Promise<{
  readonly type: "billing.alert" | "billing.alert.test";
  readonly account_id: string;
  readonly alert: { readonly id: string; readonly kind: string; readonly created_at: string; readonly data: Readonly<Record<string, unknown>> };
  readonly title: string;
  readonly message: string;
}> {
  if (!(await verifyStandardWebhook(options))) throw new Error("Mirabase billing alert signature is invalid or too old");
  const text = typeof options.body === "string" ? options.body : new TextDecoder().decode(options.body);
  return JSON.parse(text) as Awaited<ReturnType<typeof parseBillingAlert>>;
}
