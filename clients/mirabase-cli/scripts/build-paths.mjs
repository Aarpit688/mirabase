// Paths of a build machine in the files the CLI ships: what packaging/npm/build.mjs refuses in a binary, and the
// rewrite build-console.mjs applies to the WebAssembly files of the console the binary embeds.
//
// A Rust program records the source file of every place it can panic, as an absolute path on the machine that compiled
// it; a crate from crates.io is recorded under that machine's home directory
// (`/home/runner/.cargo/registry/src/index.crates.io-…/zip-2.4.2/src/read.rs`). The console's Office preview runs
// WebAssembly parsers compiled that way by their publisher (`@silurus/ooxml`), so the console bundle, and with it every
// CLI binary, would carry those paths. They are names in the module's data and nothing reads them but a panic message,
// so the rewrite replaces each home directory with `~` and as many `/` as it had characters
// (`~////////////.cargo/registry/src/…`, the same path read as `~/.cargo/registry/src/…`): the module keeps its size and
// every offset in it, and nothing else changes.

/** What packaging/npm/build.mjs looks for in a binary: a home directory on macOS, Linux or Windows. */
export const BUILD_MACHINE_PATHS = ['/Users/', '/home/', '\\Users\\']

/** Which of BUILD_MACHINE_PATHS the bytes hold. */
export function buildMachinePaths(bytes) {
  const text = Buffer.from(bytes).toString('latin1')
  return BUILD_MACHINE_PATHS.filter((needle) => text.includes(needle))
}

// A home directory: `/home/<user>` or `/Users/<user>`, and `\Users\<user>` with or without a drive.
const HOMES = [
  { pattern: /\/(?:home|Users)\/[^/\\\0-\x20"'<>]+/g, separator: '/' },
  { pattern: /(?:[A-Za-z]:)?\\Users\\[^/\\\0-\x20"'<>]+/g, separator: '\\' },
]

/** The text with every home directory replaced by `~` and separators, character for character. */
function rewriteHomes(text) {
  let out = text
  for (const { pattern, separator } of HOMES) {
    out = out.replace(pattern, (home) => `~${separator.repeat(home.length - 1)}`)
  }
  return out
}

/** Reads an unsigned LEB128 number at `offset`: its value and the offset after it. */
function leb128(bytes, offset) {
  let value = 0
  let shift = 0
  for (let at = offset; at < bytes.length && shift < 35; at += 1, shift += 7) {
    value += (bytes[at] & 0x7f) * 2 ** shift
    if ((bytes[at] & 0x80) === 0) return { value, next: at + 1 }
  }
  throw new Error('a section size runs past the end of the module')
}

const CUSTOM = 0
const DATA = 11

/**
 * A copy of a WebAssembly module with the home directories in its data and custom sections rewritten (see above), of
 * the same length. Code and every other section are left as they are. Throws on bytes that are not a WebAssembly
 * module.
 */
export function rewriteWasmHomes(bytes) {
  const input = Buffer.from(bytes)
  if (input.length < 8 || input.readUInt32BE(0) !== 0x0061736d || input.readUInt32LE(4) !== 1) {
    throw new Error('not a WebAssembly module (version 1)')
  }
  const out = Buffer.from(input)
  let offset = 8
  while (offset < input.length) {
    const id = input[offset]
    const { value: size, next: start } = leb128(input, offset + 1)
    const end = start + size
    if (end > input.length) throw new Error(`section ${id} runs past the end of the module`)
    if (id === CUSTOM || id === DATA) {
      const rewritten = Buffer.from(rewriteHomes(input.toString('latin1', start, end)), 'latin1')
      rewritten.copy(out, start)
    }
    offset = end
  }
  return out
}
