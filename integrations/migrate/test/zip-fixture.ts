/** Builds small ZIP archives in memory for the tests, the way Hindsight's exporter streams them (sizes after the data). */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";

export interface FixtureEntry {
  readonly name: string;
  readonly data: string | Uint8Array;
  /** Declare another size than the data has. */
  readonly declaredSize?: number;
  /** Break the checksum. */
  readonly badChecksum?: boolean;
  readonly encrypted?: boolean;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function zip(entries: readonly FixtureEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const raw = typeof entry.data === "string" ? Buffer.from(entry.data, "utf8") : Buffer.from(entry.data);
    const packed = deflateRawSync(raw);
    const crc = entry.badChecksum === true ? 1 : crc32(raw);
    const size = entry.declaredSize ?? raw.length;
    const flags = 0x0808 | (entry.encrypted === true ? 1 : 0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(name.length, 26);
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc, 4);
    descriptor.writeUInt32LE(packed.length, 8);
    descriptor.writeUInt32LE(size, 12);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(flags, 8);
    header.writeUInt16LE(8, 10);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(packed.length, 20);
    header.writeUInt32LE(size, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    parts.push(local, name, packed, descriptor);
    offset += 30 + name.length + packed.length + 16;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

interface ArchiveFixture {
  readonly manifest: Record<string, unknown>;
  readonly documents: readonly unknown[];
}

/** A Hindsight transfer archive from a fixture: the manifest, one entry per document, and the bank files that are never opened. */
export function hindsightArchive(fixture: ArchiveFixture, extra: readonly FixtureEntry[] = []): Buffer {
  return zip([
    ...fixture.documents.map((document, index) => ({ name: `documents/${String(index).padStart(6, "0")}.json`, data: JSON.stringify(document) })),
    ...extra,
    { name: "manifest.json", data: JSON.stringify(fixture.manifest, null, 2) },
  ]);
}

/** A ZIP of every file under `dir`, with forward-slash names (or backslashes, as some Windows tools write them). */
export function folderZip(dir: string, options: { prefix?: string; backslash?: boolean } = {}): Buffer {
  const entries: FixtureEntry[] = [];
  const walk = (relative: string) => {
    for (const name of readdirSync(join(dir, relative)).sort()) {
      const path = relative === "" ? name : `${relative}/${name}`;
      if (statSync(join(dir, path)).isDirectory()) walk(path);
      else {
        const entryName = `${options.prefix ?? ""}${path}`;
        entries.push({ name: options.backslash === true ? entryName.replaceAll("/", "\\") : entryName, data: readFileSync(join(dir, path)) });
      }
    }
  };
  walk("");
  return zip(entries);
}
