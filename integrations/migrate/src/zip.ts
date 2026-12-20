/**
 * A small reader for ZIP archives that come from somewhere else. It reads the central directory, hands out the
 * entries that are asked for by name, and writes nothing to disk, so an entry name is never used as a path. Every
 * size is checked against a limit before bytes are read or inflated: the number of entries, the size one entry
 * declares, and the total inflated in one run. Stored and deflated entries are read (ZIP64 included); encrypted
 * and multi-disk archives are refused.
 */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

export interface ZipLimits {
  /** Entries the archive may list. */
  readonly maxEntries: number;
  /** Bytes one entry may inflate to. */
  readonly maxEntryBytes: number;
  /** Bytes all entries read in one run may inflate to. */
  readonly maxTotalBytes: number;
}

export const ZIP_LIMITS: ZipLimits = { maxEntries: 250_000, maxEntryBytes: 64 * 1024 * 1024, maxTotalBytes: 1024 * 1024 * 1024 };

interface Entry {
  readonly name: string;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly offset: number;
}

const END = 0x06054b50;
const END_64 = 0x06064b50;
const LOCATOR_64 = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
/** The end record is 22 bytes plus a comment of at most 65,535; the ZIP64 locator before it is 20. */
const TAIL = 22 + 0xffff + 20;
const MAX_DIRECTORY_BYTES = 128 * 1024 * 1024;

const CRC_TABLE = new Uint32Array(256).map((_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function wide(buffer: Buffer, at: number): number {
  const value = buffer.readBigUInt64LE(at);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Not a readable ZIP archive: a size in it is out of range.");
  return Number(value);
}

/** An entry name is only ever a lookup key here, but a name that tries to leave the archive marks a file not to trust. */
function unsafeName(name: string): boolean {
  return name === "" || name.includes("\u0000") || name.startsWith("/") || /^[A-Za-z]:/u.test(name) || name.split("/").includes("..");
}

export class ZipArchive {
  private inflated = 0;

  private constructor(
    private fd: number | undefined,
    private readonly fileSize: number,
    private readonly entries: ReadonlyMap<string, Entry>,
    private readonly limits: ZipLimits,
  ) {}

  static open(path: string, limits: ZipLimits = ZIP_LIMITS): ZipArchive {
    const fd = openSync(path, "r");
    try {
      const fileSize = fstatSync(fd).size;
      return new ZipArchive(fd, fileSize, directory(fd, fileSize, limits), limits);
    } catch (error) {
      closeSync(fd);
      throw error;
    }
  }

  /** Entry names in the order of the central directory. Directories are left out. */
  names(): string[] {
    return [...this.entries.keys()];
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** The bytes an entry declares it inflates to, without reading it. */
  sizeOf(name: string): number | undefined {
    return this.entries.get(name)?.size;
  }

  /** `maxBytes` overrides the archive's per-entry limit for this entry (the total limit still applies). */
  read(name: string, maxBytes?: number): Buffer {
    const entry = this.entries.get(name);
    if (entry === undefined) throw new Error(`The archive has no entry ${name}.`);
    if (this.fd === undefined) throw new Error("The archive is closed.");
    if (entry.flags & 0x1) throw new Error(`${name} is encrypted: export the archive without a password.`);
    if (entry.method !== 0 && entry.method !== 8) throw new Error(`${name} uses a compression method this reader does not support.`);
    const limit = maxBytes ?? this.limits.maxEntryBytes;
    if (entry.size > limit) throw new Error(`${name} declares ${String(entry.size)} bytes, over the limit of ${String(limit)}.`);
    if (this.inflated + entry.size > this.limits.maxTotalBytes) throw new Error(`The archive inflates to more than the limit of ${String(this.limits.maxTotalBytes)} bytes.`);
    if (entry.method === 0 && entry.compressedSize !== entry.size) throw new Error(`${name} is damaged: its sizes disagree.`);
    // Deflate adds a few bytes per 64 KiB at worst, so packed bytes far beyond the declared size are not read into memory.
    if (entry.compressedSize > entry.size + Math.ceil(entry.size / 1024) + 1024) throw new Error(`${name} is damaged or larger than it declares.`);

    const header = slice(this.fd, this.fileSize, entry.offset, 30);
    if (header.readUInt32LE(0) !== LOCAL) throw new Error(`${name} is damaged: its header is missing.`);
    const start = entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
    const packed = slice(this.fd, this.fileSize, start, entry.compressedSize);
    let bytes: Buffer;
    if (entry.method === 0) bytes = packed;
    else {
      try {
        // One byte of slack so that an entry larger than it declares fails the length check instead of being cut.
        bytes = inflateRawSync(packed, { maxOutputLength: entry.size + 1 });
      } catch {
        throw new Error(`${name} is damaged or larger than it declares.`);
      }
    }
    if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new Error(`${name} is damaged: its size or checksum does not match.`);
    this.inflated += bytes.length;
    return bytes;
  }

  close(): void {
    if (this.fd !== undefined) closeSync(this.fd);
    this.fd = undefined;
  }
}

function slice(fd: number, fileSize: number, position: number, length: number): Buffer {
  if (position < 0 || length < 0 || position + length > fileSize) throw new Error("Not a readable ZIP archive: an entry points outside the file.");
  const buffer = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const count = readSync(fd, buffer, read, length - read, position + read);
    if (count === 0) throw new Error("Not a readable ZIP archive: the file ends early.");
    read += count;
  }
  return buffer;
}

function directory(fd: number, fileSize: number, limits: ZipLimits): Map<string, Entry> {
  const tailLength = Math.min(fileSize, TAIL);
  const tailStart = fileSize - tailLength;
  const tail = slice(fd, fileSize, tailStart, tailLength);
  let end = -1;
  for (let at = tail.length - 22; at >= 0; at -= 1) {
    if (tail.readUInt32LE(at) === END && at + 22 + tail.readUInt16LE(at + 20) === tail.length) {
      end = at;
      break;
    }
  }
  if (end === -1) throw new Error("Not a ZIP archive.");
  let disk = tail.readUInt16LE(end + 4);
  let startDisk = tail.readUInt16LE(end + 6);
  let onDisk = tail.readUInt16LE(end + 8);
  let count = tail.readUInt16LE(end + 10);
  let size = tail.readUInt32LE(end + 12);
  let offset = tail.readUInt32LE(end + 16);
  if (count === 0xffff || onDisk === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    const locatorAt = end - 20;
    if (locatorAt < 0 || tail.readUInt32LE(locatorAt) !== LOCATOR_64) throw new Error("Not a readable ZIP archive: its ZIP64 record is missing.");
    const record = slice(fd, fileSize, wide(tail, locatorAt + 8), 56);
    if (record.readUInt32LE(0) !== END_64) throw new Error("Not a readable ZIP archive: its ZIP64 record is damaged.");
    disk = record.readUInt32LE(16);
    startDisk = record.readUInt32LE(20);
    onDisk = wide(record, 24);
    count = wide(record, 32);
    size = wide(record, 40);
    offset = wide(record, 48);
  }
  if (disk !== 0 || startDisk !== 0 || onDisk !== count) throw new Error("Archives split over several disks are not supported.");
  if (count > limits.maxEntries) throw new Error(`The archive lists ${String(count)} entries, over the limit of ${String(limits.maxEntries)}.`);
  if (size > MAX_DIRECTORY_BYTES || count * 46 > size) throw new Error("Not a readable ZIP archive: its directory has an impossible size.");

  const central = slice(fd, fileSize, offset, size);
  const entries = new Map<string, Entry>();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let at = 0;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > central.length || central.readUInt32LE(at) !== CENTRAL) throw new Error("Not a readable ZIP archive: its directory is damaged.");
    const nameLength = central.readUInt16LE(at + 28);
    const extraLength = central.readUInt16LE(at + 30);
    const next = at + 46 + nameLength + extraLength + central.readUInt16LE(at + 32);
    if (next > central.length) throw new Error("Not a readable ZIP archive: its directory is damaged.");
    let rawName: string;
    try {
      // Archives made on Windows can separate folders with a backslash.
      rawName = decoder.decode(central.subarray(at + 46, at + 46 + nameLength)).replaceAll("\\", "/");
    } catch {
      throw new Error("The archive has an entry whose name is not UTF-8.");
    }
    if (unsafeName(rawName)) throw new Error("The archive has an entry whose name is absolute or leaves the archive. It was not read.");
    let compressedSize = central.readUInt32LE(at + 20);
    let entrySize = central.readUInt32LE(at + 24);
    let entryOffset = central.readUInt32LE(at + 42);
    // ZIP64: the values that did not fit follow in the extra field, in this order.
    let extra = at + 46 + nameLength;
    const extraEnd = extra + extraLength;
    while (extra + 4 <= extraEnd) {
      const id = central.readUInt16LE(extra);
      const length = central.readUInt16LE(extra + 2);
      let value = extra + 4;
      if (value + length > extraEnd) break;
      if (id === 0x0001) {
        const take = (): number => {
          if (value + 8 > extra + 4 + length) throw new Error("Not a readable ZIP archive: a ZIP64 field is cut short.");
          const result = wide(central, value);
          value += 8;
          return result;
        };
        if (entrySize === 0xffffffff) entrySize = take();
        if (compressedSize === 0xffffffff) compressedSize = take();
        if (entryOffset === 0xffffffff) entryOffset = take();
      }
      extra += 4 + length;
    }
    if (!rawName.endsWith("/")) {
      // Strip leading `./` segments (written by bsdtar `tar -a -cf x.zip .` and Python's zipfile) so detection and every reader see the same names.
      const name = rawName.replace(/^(?:\.\/)+/u, "");
      if (unsafeName(name)) throw new Error("The archive has an entry whose name is absolute or leaves the archive. It was not read.");
      if (entries.has(name)) throw new Error(`The archive lists ${name} twice.`);
      entries.set(name, { name, flags: central.readUInt16LE(at + 8), method: central.readUInt16LE(at + 10), crc: central.readUInt32LE(at + 16), compressedSize, size: entrySize, offset: entryOffset });
    }
    at = next;
  }
  return entries;
}
