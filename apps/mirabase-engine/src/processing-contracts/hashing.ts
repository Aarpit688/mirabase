import { createHash, hash } from "node:crypto"

/** Byte-exact content identifiers for stored artifacts. Never use these for password or credential storage. */
export function hashBytes(value: Uint8Array | string): string {
  return hash("sha256", value, "hex")
}

/** The classification freshness predicate builds the same UTF-8 frame in SQL for the document text. */
export function frameHashPart(part: number | string): string {
  const value = String(part)
  return `${Buffer.byteLength(value, "utf8")}:${value};`
}

// Small ID tuples fit in a single native hash call. Stream vectors and large documents through a fixed-size
// UTF-8 buffer, including when a single frame exceeds the buffer. encodeInto stops at a code point boundary.
const BUFFER_SIZE = 8192
const encoder = new TextEncoder()

function contentStream() {
  const digest = createHash("sha256")
  const buffer = new Uint8Array(BUFFER_SIZE)
  return {
    append(text: string) {
      let offset = 0
      while (offset < text.length) {
        const { read, written } = encoder.encodeInto(text.slice(offset), buffer)
        digest.update(buffer.subarray(0, written))
        offset += read
      }
    },
    finish: () => digest.digest("hex"),
  }
}

export function hashParts(parts: readonly (number | string)[]): string {
  let stream: ReturnType<typeof contentStream> | undefined
  let pending = ""
  for (const part of parts) {
    pending += frameHashPart(part)
    if (pending.length >= BUFFER_SIZE) {
      stream ??= contentStream()
      stream.append(pending)
      pending = ""
    }
  }
  if (stream === undefined) return hashBytes(pending)
  stream.append(pending)
  return stream.finish()
}
