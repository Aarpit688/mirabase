/** The visible prefix of an API key is its first twelve characters (`mb_live_a1b2`); the rest is the secret. */
export const KEY_PREFIX_LENGTH = 12

/**
 * The text with every whole API key cut to its visible prefix. A filter field writes its text into the address, and an
 * address is kept in the browser's history and in logs: a pasted key must not get there. The prefix still finds the key.
 */
export function cutKeys(text: string): string {
  return text.replace(/\bmb_[\w-]+/gu, (key) => key.slice(0, KEY_PREFIX_LENGTH))
}
