import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const sdkDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scripts = JSON.parse(readFileSync(join(sdkDir, "package.json"), "utf8")).scripts as Record<string, string>;

const generatedFiles = [
  "src/developer/generated/schema.ts",
  "src/developer/generated/operations.ts",
  "../sdk-python/src/mirabase/_generated/types.py",
  "../sdk-python/src/mirabase/_generated/operations.py",
];

describe("generated file headers", () => {
  for (const relativePath of generatedFiles) {
    test(`${relativePath} names a codegen script that exists`, () => {
      const header = readFileSync(join(sdkDir, relativePath), "utf8").split("\n", 3).join("\n");
      const command = header.match(/Regenerate with pnpm -C sdk ([a-z][a-z0-9:-]*)/);
      expect(command, `no regeneration command in ${relativePath}`).not.toBeNull();
      expect(scripts[command![1]], `${command![1]} is not a script in sdk/package.json`).toBeDefined();
    });
  }
});

describe("developer codegen source", () => {
  test("only names scripts that sdk/package.json defines", () => {
    const source = readFileSync(join(sdkDir, "scripts/developer-codegen.mjs"), "utf8");
    expect(source).not.toContain("codegen:developer");
    for (const match of source.matchAll(/pnpm -C sdk ([a-z][a-z0-9:-]*)/g)) {
      expect(scripts[match[1]], `${match[1]} is not a script in sdk/package.json`).toBeDefined();
    }
  });
});
