// node --test scripts/*.test.mjs   (from clients/mirabase-cli/)
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildMachinePaths, rewriteWasmHomes } from './build-paths.mjs'

const bytes = (text) => [...Buffer.from(text, 'latin1')]
const leb = (n) => {
  const out = []
  do {
    let byte = n & 0x7f
    n >>>= 7
    if (n !== 0) byte |= 0x80
    out.push(byte)
  } while (n !== 0)
  return out
}
const section = (id, payload) => [id, ...leb(payload.length), ...payload]
const name = (text) => [...leb(Buffer.byteLength(text, 'latin1')), ...bytes(text)]

/** A module with one memory, exported under `exportName`, one data segment holding `data`, and a custom section. */
function module({ data, custom, exportName = 'memory' }) {
  return Buffer.from([
    ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
    ...section(5, [1, 0x00, 1]),
    ...section(7, [1, ...name(exportName), 0x02, 0]),
    ...section(11, [1, 0x00, 0x41, 0x00, 0x0b, ...leb(data.length), ...bytes(data)]),
    ...section(0, [...name('producers'), ...bytes(custom)]),
  ])
}

const RUST = '/home/runner/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/zip-2.4.2/src/read.rs'

test('home directories in the data and custom sections become ~ and separators, of the same length', () => {
  const input = module({ data: `${RUST}\0C:\\Users\\builder\\src\\lib.rs`, custom: '/Users/someone/project' })
  assert.deepEqual(buildMachinePaths(input), ['/Users/', '/home/', '\\Users\\'])
  const output = rewriteWasmHomes(input)
  assert.equal(output.length, input.length)
  assert.ok(WebAssembly.validate(output))
  assert.deepEqual(buildMachinePaths(output), [])
  // Exactly those three home directories changed, and nothing else.
  const expected = input
    .toString('latin1')
    .replace('/home/runner/', `~${'/'.repeat('/home/runner'.length - 1)}/`)
    .replace('C:\\Users\\builder\\', `~${'\\'.repeat('C:\\Users\\builder'.length - 1)}\\`)
    .replace('/Users/someone/', `~${'/'.repeat('/Users/someone'.length - 1)}/`)
  assert.equal(output.toString('latin1'), expected)
  assert.ok(expected.includes('~////////////.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/zip-2.4.2/src/read.rs'))
})

test('other sections are left as they are, so the path still shows', () => {
  const output = rewriteWasmHomes(module({ data: 'nothing here', custom: '', exportName: '/home/runner/x' }))
  assert.ok(WebAssembly.validate(output))
  assert.deepEqual(buildMachinePaths(output), ['/home/'])
})

test('a module without such paths comes back byte for byte', () => {
  const input = module({ data: 'src/lib.rs', custom: 'rustc 1.92.0' })
  assert.deepEqual(rewriteWasmHomes(input), input)
})

test('bytes that are not a WebAssembly module are refused', () => {
  assert.throws(() => rewriteWasmHomes(Buffer.from('<!doctype html>')), /not a WebAssembly module/)
  const truncated = module({ data: RUST, custom: '' }).subarray(0, 40)
  assert.throws(() => rewriteWasmHomes(truncated), /past the end/)
})
