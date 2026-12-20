import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterEach, describe, expect, test } from "vitest";

import { openFolder } from "../src/inputs.js";
import { defaultStateFile, LEGACY_STATE_SUFFIX, STATE_SUFFIX } from "../src/state.js";

describe("relative and trailing-slash folder inputs", () => {
  const originalCwd = process.cwd();
  const tempDirs: string[] = [];

  afterEach(() => {
    process.chdir(originalCwd);
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeVault(): { parent: string; vault: string; child: string } {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), "mirabase-migrate-dot-")));
    tempDirs.push(parent);
    const vault = join(parent, "MyVault");
    const child = join(vault, "sub");
    mkdirSync(child, { recursive: true });
    writeFileSync(join(vault, "note.md"), "# Note\n");
    return { parent, vault, child };
  }

  test("openFolder resolves '.', './', '..', and trailing slashes to the folder's real name", () => {
    const { vault, child } = makeVault();

    process.chdir(vault);
    const dotBundle = openFolder(".");
    expect(dotBundle.name).toBe("MyVault");
    expect(dotBundle.path).toBe(".");
    expect(dotBundle.names()).toEqual(["note.md"]);

    const dotSlashBundle = openFolder(`.${sep}`);
    expect(dotSlashBundle.name).toBe("MyVault");

    process.chdir(child);
    const parentBundle = openFolder("..");
    expect(parentBundle.name).toBe("MyVault");
    expect(parentBundle.path).toBe("..");

    const trailingBundle = openFolder(`${vault}${sep}`);
    expect(trailingBundle.name).toBe("MyVault");
  });

  test("defaultStateFile keeps relative paths relative and resolves '.', './', '..', and trailing slashes beside the folder", () => {
    const { parent, vault, child } = makeVault();

    process.chdir(parent);
    expect(defaultStateFile("rows.json")).toBe(`rows.json${STATE_SUFFIX}`);

    process.chdir(vault);
    expect(defaultStateFile(".")).toBe(join("..", `MyVault${STATE_SUFFIX}`));
    expect(defaultStateFile(`.${sep}`)).toBe(join("..", `MyVault${STATE_SUFFIX}`));
    expect(defaultStateFile(`${vault}${sep}`)).toBe(`${vault}${STATE_SUFFIX}`);

    process.chdir(child);
    expect(defaultStateFile("..")).toBe(join("..", "..", `MyVault${STATE_SUFFIX}`));
  });

  test("defaultStateFile falls back to legacy .mirabase-import.json and prefers .mirabase-import.state when both exist", () => {
    const { parent } = makeVault();
    process.chdir(parent);

    const statePath = `rows.json${STATE_SUFFIX}`;
    const legacyPath = `rows.json${LEGACY_STATE_SUFFIX}`;
    writeFileSync(legacyPath, "");
    expect(defaultStateFile("rows.json")).toBe(legacyPath);

    writeFileSync(statePath, "");
    expect(defaultStateFile("rows.json")).toBe(statePath);
  });

  test("defaultStateFile reuses an existing inside-the-folder '..mirabase-import.state' for both '.' and the full path", () => {
    const { vault } = makeVault();
    const insideDotState = join(vault, `.${STATE_SUFFIX}`);
    writeFileSync(insideDotState, "");

    expect(defaultStateFile(vault)).toBe(insideDotState);

    process.chdir(vault);
    expect(defaultStateFile(".")).toBe(`.${STATE_SUFFIX}`);
  });
});
