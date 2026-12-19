/**
 * Text that looks like a credential. Mirabase redacts credentials in texts and conversations it is asked to
 * (`redact_secrets`), but a memory or a file is stored as written, so such items are held back unless the user says
 * otherwise.
 */
const PATTERNS: readonly RegExp[] = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/u,
  /\bsk-[A-Za-z0-9_-]{20,}/u,
  /\bAKIA[0-9A-Z]{16}\b/u,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/u,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/u,
  /\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/u,
  /\bBearer\s+[A-Za-z0-9._-]{20,}/u,
  /\b(?:password|passwd|secret|api[_-]?key|token)\s*(?:is|[:=])\s*\S{4,}/iu,
];

export function looksLikeCredential(value: string): boolean {
  return PATTERNS.some((pattern) => pattern.test(value));
}
