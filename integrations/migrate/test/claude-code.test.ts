import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

import { applyPlan, detectAll, detectSource, expandInputs, isMemoryFolder, type Plan, type PlanItem, planInputs, summarize, type Target } from "../src/index.js";
import { importsOf } from "../src/sources/claude-code.js";

const fixtures = fileURLToPath(new URL("./fixtures/claude-code/", import.meta.url));
const project = join(fixtures, "my-project");
const memory = join(fixtures, "memory");
const tmp = () => mkdtempSync(join(tmpdir(), "mirabase-claude-code-"));

const plan = (paths: string[], name?: string): Plan => planInputs("claude-code", expandInputs(paths), { agentName: name });
const files = (value: Plan) => value.items.flatMap((item) => (item.type === "file" ? [item] : []));
const pathsOf = (value: Plan) => files(value).map((item) => item.path).sort();
const skippedOf = (value: Plan) => Object.fromEntries(value.skipped.map(({ reason, count }) => [reason, count]));
const write = (root: string, name: string, body: string) => {
  const file = join(root, ...name.split("/"));
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, body);
};

describe("claude-code: what is read", () => {
  const both = plan([project, memory]);

  test("each file goes under the project, with the relative paths of the source", () => {
    expect(pathsOf(both)).toEqual([
      "/imports/claude-code/my-project/CLAUDE.local.md",
      "/imports/claude-code/my-project/CLAUDE.md",
      "/imports/claude-code/my-project/memory/MEMORY.md",
      "/imports/claude-code/my-project/memory/feedback_testing.md",
      "/imports/claude-code/my-project/memory/user_role.md",
      "/imports/claude-code/my-project/rules/api/style.md",
      "/imports/claude-code/my-project/rules/testing.md",
    ]);
    expect(both.source).toBe("claude-code");
    expect(summarize(both).byType.file).toBe(7);
  });

  test("files are written unchanged, front matter included, and say what kind they are", () => {
    const rule = files(both).find((item) => item.path.endsWith("/rules/testing.md")) as PlanItem & { type: "file" };
    expect(rule.text).toBe(readFileSync(join(project, ".claude/rules/testing.md"), "utf8"));
    expect(rule.text).toContain("paths:");
    expect(rule.sourceId).toBe(".claude/rules/testing.md");
    const kinds = Object.fromEntries(files(both).map((item) => [item.path.replace("/imports/claude-code/my-project/", ""), item.meta?.source_kind]));
    expect(kinds).toEqual({
      "CLAUDE.md": "instructions",
      "CLAUDE.local.md": "local_instructions",
      "rules/testing.md": "rule",
      "rules/api/style.md": "rule",
      "memory/MEMORY.md": "memory_file",
      "memory/user_role.md": "memory_file",
      "memory/feedback_testing.md": "memory_file",
    });
  });

  test("the dry run says how many instruction files, rules and memory files it found", () => {
    expect(both.notes).toContain("Found 2 instruction files, 2 rules and 3 memory files.");
    expect(plan([memory], "shop").notes).toContain("Found 0 instruction files, 0 rules and 3 memory files.");
  });

  test("settings, credentials, transcripts and the rest of .claude are counted and never opened", () => {
    expect(skippedOf(both)).toEqual({ settings_file: 2, session_transcript: 1, agents_not_read: 1, other_claude_files: 1, not_markdown: 2, empty: 1 });
    expect(JSON.stringify(both)).not.toContain("CANARY");
    expect(files(both).some((item) => item.path.includes("AGENTS") || item.path.includes("deploy"))).toBe(false);
  });

  test("only Markdown is read from the rules and the memory folder, and an empty file is left out", () => {
    // rules/notes.txt and memory/scratch.txt hold canary text; rules/empty.md holds a blank line.
    expect(pathsOf(both).some((path) => path.endsWith(".txt") || path.endsWith("empty.md"))).toBe(false);
    expect(JSON.stringify(both)).not.toContain("CANARY-rules-txt");
    expect(JSON.stringify(both)).not.toContain("CANARY-memory-txt");
    expect(skippedOf(both).not_markdown).toBe(2);
    expect(skippedOf(both).empty).toBe(1);
  });

  test("AGENTS.md is read when there is no CLAUDE.md", () => {
    const root = tmp();
    write(root, "AGENTS.md", "Run the tests before a commit.\n");
    const result = plan([root], "app");
    expect(pathsOf(result)).toEqual(["/imports/claude-code/app/AGENTS.md"]);
    expect(skippedOf(result)).toEqual({});
  });

  test("@ imports are listed in a note and not followed; code and addresses are not imports", () => {
    const note = both.notes.find((text) => text.startsWith("CLAUDE.md has"));
    expect(note).toContain("2 @ imports (@README, @docs/git-workflow.md)");
    expect(note).toContain("not followed");
    expect(both.notes.join("\n")).not.toContain("@example/cli");
    expect(files(both).some((item) => item.path.includes("git-workflow"))).toBe(false);
    expect(importsOf("Use @docs/a.md.\n```\n@in-code\n```\n~~~\n@tilde\n~~~\nMail me@host.test, `@span`, @@x, @b/c;")).toEqual(["@docs/a.md", "@b/c"]);
  });
});

describe("claude-code: the project name", () => {
  test("it is the project folder's name, or --name", () => {
    expect(pathsOf(plan([project]))[0]).toBe("/imports/claude-code/my-project/CLAUDE.local.md");
    expect(pathsOf(plan([project, memory], "My Shop")).every((path) => path.startsWith("/imports/claude-code/My-Shop/"))).toBe(true);
  });

  test("a memory folder alone needs --name: its own name is an encoded path", () => {
    expect(() => plan([memory])).toThrow("--name");
    expect(() => plan([memory], "  ")).toThrow("--name");
    expect(pathsOf(plan([memory], "shop"))).toEqual([
      "/imports/claude-code/shop/memory/MEMORY.md",
      "/imports/claude-code/shop/memory/feedback_testing.md",
      "/imports/claude-code/shop/memory/user_role.md",
    ]);
  });

  test("one project folder and one memory folder, and only folders", () => {
    expect(() => plan([project, project])).toThrow("one project folder and one memory folder");
    expect(() => plan([join(project, "CLAUDE.md")])).toThrow("is not a folder");
    const empty = tmp();
    expect(() => plan([empty])).toThrow("holds no CLAUDE.md");
  });
});

describe("claude-code: two files for one path stop the run", () => {
  const colliding = (inner: string) => {
    const root = tmp();
    write(root, "CLAUDE.md", "Use tabs.\n");
    write(root, ".claude/CLAUDE.md", inner);
    return root;
  };

  test("CLAUDE.md and .claude/CLAUDE.md, whatever they say, and the message names both", () => {
    for (const inner of ["Use spaces.\n", "Use tabs.\n"]) {
      expect(() => plan([colliding(inner)], "app")).toThrow(/\/imports\/claude-code\/app\/CLAUDE\.md: CLAUDE\.md and \.claude\/CLAUDE\.md\)/u);
    }
  });

  test("names that differ only in case are one file in Mirabase", () => {
    const root = tmp();
    write(root, ".claude/rules/Testing.md", "A\n");
    write(root, ".claude/rules/testing.md", "B\n");
    // On a case-insensitive disk there is one file and nothing to refuse.
    if (readdirSync(join(root, ".claude/rules")).length === 2) expect(() => plan([root], "app")).toThrow("rules/Testing.md and .claude/rules/testing.md");
  });
});

describe("claude-code: only the known paths are looked at", () => {
  test("a large unrelated tree is neither read nor counted", () => {
    const root = tmp();
    write(root, "CLAUDE.md", "Prefer small functions.\n");
    write(root, ".claude/rules/style.md", "Keep lines short.\n");
    for (let index = 0; index < 3000; index += 1) {
      write(root, `src/module-${String(index % 40)}/file-${String(index)}.${index % 3 === 0 ? "md" : "ts"}`, `// ${String(index)}\n`);
    }
    write(root, "node_modules/pkg/README.md", "not ours\n");
    write(root, "docs/guide.md", "not a rule\n");
    // A folder that cannot be listed would stop a walk of the whole project (root can list it, so this is only a bonus).
    const locked = join(root, "private");
    mkdirSync(locked);
    chmodSync(locked, 0o000);
    try {
      const result = plan([root], "big");
      expect(pathsOf(result)).toEqual(["/imports/claude-code/big/CLAUDE.md", "/imports/claude-code/big/rules/style.md"]);
      expect(result.skipped).toEqual([]);
      expect(result.read).toBe(2);
    } finally {
      chmodSync(locked, 0o700);
    }
  });
});

describe("claude-code: the command", () => {
  // The built command: the package's test script compiles before it runs the tests.
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  const run = (args: string[], cwd = tmp()) =>
    new Promise<{ status: number; stdout: string; stderr: string; cwd: string }>((resolve) => {
      execFile(process.execPath, [cli, ...args], { cwd, encoding: "utf8", env: { PATH: process.env.PATH ?? "" }, timeout: 10_000 }, (error, stdout, stderr) => {
        resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : 1, stdout, stderr, cwd });
      });
    });

  test("claude-code <project> <memory> prints what it found and sends nothing", async () => {
    const result = await run(["claude-code", project, memory, "--show", "10"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("(Claude Code)");
    expect(result.stdout).toContain("7 files");
    expect(result.stdout).toContain("Note: Found 2 instruction files, 2 rules and 3 memory files.");
    expect(result.stdout).toContain("Note: CLAUDE.md has 2 @ imports");
    expect(result.stdout).toContain("Settings, not data (never opened):");
    expect(result.stdout).toContain("settings and account files: 2");
    expect(result.stdout).toContain("files that are not Markdown (never opened): 2");
    expect(result.stdout).toContain("Claude Code session transcripts: 1");
    expect(result.stdout).toContain("/imports/claude-code/my-project/memory/MEMORY.md");
    expect(result.stdout).toContain("Nothing was sent");
    expect(readdirSync(result.cwd)).toEqual([]);
  });

  test("--json carries the same plan", async () => {
    const result = await run(["claude-code", project, memory, "--json"]);
    const out = JSON.parse(result.stdout);
    expect(out.applied).toBe(false);
    expect(out.summary.source).toBe("claude-code");
    expect(out.summary.byType.file).toBe(7);
    expect(out.summary.notes).toContain("Found 2 instruction files, 2 rules and 3 memory files.");
  });

  test("a memory folder alone asks for --name, and is not mistaken for a Letta folder", async () => {
    const refused = await run(["claude-code", memory]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("--name");
    expect(refused.stderr).not.toContain("Letta");
    expect(refused.stdout).toBe("");
    const named = await run(["claude-code", memory, "--name", "shop", "--show", "5"]);
    expect(named.status).toBe(0);
    expect(named.stdout).toContain("/imports/claude-code/shop/memory/user_role.md");
  });

  test("two files for one path stop the run before anything is sent", async () => {
    const root = tmp();
    write(root, "CLAUDE.md", "One.\n");
    write(root, ".claude/CLAUDE.md", "Two.\n");
    const result = await run(["claude-code", root, "--apply"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("CLAUDE.md and .claude/CLAUDE.md");
    expect(result.stdout).toBe("");
    expect(readdirSync(result.cwd)).toEqual([]);
  });

  test("--name is accepted for claude-code and refused for the other sources", async () => {
    const refused = await run(["generic", project, "--name", "x"]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("--name applies to letta and claude-code only.");
  });
});

describe("claude-code: written to Mirabase", () => {
  test("every file is a files.write at its path, filed with its provenance", async () => {
    const calls: unknown[][] = [];
    const target = {
      files: {
        write: async (...args: unknown[]) => {
          calls.push(args);
          return { entry: { id: `ent_${String(calls.length)}` } };
        },
      },
      spaces: { get: async () => ({}) },
      space: () => target,
    } as unknown as Target;
    const report = await applyPlan(target, plan([project, memory]), { verify: false });
    expect(report.failed).toEqual([]);
    expect(report.written).toBe(7);
    const written = Object.fromEntries(calls.map(([path, text, options]) => [path, { text, options }]));
    const user = written["/imports/claude-code/my-project/memory/user_role.md"];
    expect(user?.text).toBe(readFileSync(join(memory, "user_role.md"), "utf8"));
    expect(user?.options).toMatchObject({ metadata: { imported_from: "claude-code", source_id: "memory/user_role.md", source_kind: "memory_file" } });
    expect(Object.keys(written)).toHaveLength(7);
  });

  test("a project folder is recognised without naming the source", () => {
    expect(detectSource({ path: project, kind: "dir" })).toMatchObject({ source: "claude-code", confidence: "sure" });
  });
});

describe("claude-code: a project is not mistaken for a memory folder", () => {
  test("a repository with a root MEMORY.md is still a project: nothing else is walked", () => {
    const root = tmp();
    write(root, "CLAUDE.md", "Prefer small functions.\n");
    write(root, "MEMORY.md", "A file of the repository, not an index.\n");
    write(root, "node_modules/pkg/README.md", "not ours\n");
    write(root, "docs/guide.md", "not a memory\n");
    expect(isMemoryFolder(root)).toBe(false);
    for (const name of [undefined, "app"]) {
      const result = plan([root], name);
      expect(pathsOf(result)).toHaveLength(1);
      expect(pathsOf(result)[0]).toMatch(/\/CLAUDE\.md$/u);
      expect(result.skipped).toEqual([]);
    }
  });

  test("each project marker wins over a MEMORY.md", () => {
    for (const marker of ["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", ".claude/rules/a.md"]) {
      const root = tmp();
      write(root, marker, "x\n");
      write(root, "MEMORY.md", "y\n");
      expect([marker, isMemoryFolder(root)]).toEqual([marker, false]);
    }
  });

  test("a folder with a MEMORY.md and no project file is the memory folder", () => {
    expect(isMemoryFolder(memory)).toBe(true);
    expect(isMemoryFolder(project)).toBe(false);
  });

  test("a folder named memory is the memory folder even without a MEMORY.md", () => {
    const root = join(tmp(), "memory");
    write(root, "topic.md", "A topic.\n");
    expect(isMemoryFolder(root)).toBe(true);
    expect(() => plan([root])).toThrow("--name");
    expect(pathsOf(plan([root], "shop"))).toEqual(["/imports/claude-code/shop/memory/topic.md"]);
  });
});

describe("claude-code: auto-detection", () => {
  const detect = (root: string) => detectSource({ path: root, kind: "dir" });

  test("the project folder is recognised by the markers at its root", () => {
    expect(detect(project)).toMatchObject({ source: "claude-code", confidence: "sure" });
    const onlyRules = tmp();
    write(onlyRules, ".claude/rules/a.md", "A rule.\n");
    expect(detect(onlyRules)?.source).toBe("claude-code");
    const local = tmp();
    write(local, "CLAUDE.local.md", "Mine.\n");
    expect(detect(local)?.source).toBe("claude-code");
  });

  test("a CLAUDE.md deeper down is a file of a notes folder, not a project", () => {
    const notes = tmp();
    write(notes, "a/x.md", "A note.\n");
    write(notes, "b/CLAUDE.md", "Another note.\n");
    expect(detect(notes)).toMatchObject({ source: "markdown" });
  });

  test("a notes folder with a CLAUDE.md at its root is taken for a project, and the line says how to import all of it", () => {
    const notes = tmp();
    write(notes, "CLAUDE.md", "Instructions.\n");
    write(notes, "ideas.md", "An idea.\n");
    const found = detect(notes);
    expect(found?.source).toBe("claude-code");
    expect(found?.what).toContain("name `markdown`");
  });

  test("a .claude folder that holds only settings is not a project: the folder is a Markdown folder", () => {
    // Claude Code writes .claude/settings.local.json into any folder where a permission is approved.
    const notes = tmp();
    write(notes, "a.md", "A note.\n");
    write(notes, "sub/b.md", "Another note.\n");
    write(notes, ".claude/settings.local.json", '{ "permissions": { "allow": [] } }\n');
    expect(detect(notes)?.source).toBe("markdown");
    const commands = tmp();
    write(commands, "a.md", "A note.\n");
    write(commands, ".claude/commands/deploy.md", "Deploy.\n");
    write(commands, ".claude/rules/notes.txt", "Not Markdown.\n");
    expect(detect(commands)?.source).toBe("markdown");
  });

  test(".claude/CLAUDE.md or a rule in .claude/rules is a marker; an AGENTS.md alone is not", () => {
    const instructions = tmp();
    write(instructions, ".claude/CLAUDE.md", "Instructions.\n");
    expect(detect(instructions)?.source).toBe("claude-code");
    const nested = tmp();
    write(nested, ".claude/rules/api/style.md", "A rule.\n");
    expect(detect(nested)?.source).toBe("claude-code");
    const agents = tmp();
    write(agents, "AGENTS.md", "For agents.\n");
    write(agents, "README.md", "Hello.\n");
    expect(detect(agents)?.source).not.toBe("claude-code");
  });

  test("a project whose only marker is in .claude is a project, whatever other Markdown files it holds", () => {
    for (const marker of [".claude/rules/style.md", ".claude/CLAUDE.md"]) {
      const root = tmp();
      write(root, marker, "Keep lines short.\n");
      write(root, "README.md", "Hello.\n");
      write(root, "docs/d.md", "A document.\n");
      const found = detectAll(expandInputs([root]));
      expect(found).toMatchObject({ detection: { source: "claude-code", confidence: "sure" } });
      expect(files(plan([root])).map((item) => item.sourceId)).toEqual([marker]);
    }
  });

  test("a folder below .claude that cannot be read stops nothing, and the rules beside it still count", () => {
    const root = tmp();
    write(root, "a.md", "A note.\n");
    write(root, ".claude/rules/kept.md", "A rule.\n");
    write(root, ".claude/rules/locked/b.md", "Another rule.\n");
    const locked = join(root, ".claude/rules/locked");
    chmodSync(locked, 0o000);
    try {
      expect(detect(root)?.source).toBe("claude-code");
    } finally {
      chmodSync(locked, 0o755);
    }
    chmodSync(join(root, ".claude"), 0o000);
    try {
      // Windows has no such permission, and root reads it anyway.
      if (process.platform !== "win32" && process.getuid?.() !== 0) expect(detect(root)?.source).toBe("markdown");
    } finally {
      chmodSync(join(root, ".claude"), 0o755);
    }
  });

  test("a CLAUDE.md next to a MEMORY.md is a project, not a Letta memory folder", () => {
    const root = tmp();
    write(root, "CLAUDE.md", "Instructions.\n");
    write(root, "MEMORY.md", "A file of the repository.\n");
    expect(detect(root)?.source).toBe("claude-code");
  });

  test("a memory folder looks like a Letta memory folder, so claude-code has to be named", () => {
    expect(detect(memory)?.source).toBe("letta");
  });
});

// Creating a link needs a privilege on some systems (Windows without developer mode): there the tests are skipped.
const canLink = (() => {
  try {
    const root = tmp();
    writeFileSync(join(root, "target"), "x");
    symlinkSync(join(root, "target"), join(root, "link"));
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!canLink)("claude-code: symbolic links", () => {
  const link = (target: string, path: string) => {
    mkdirSync(join(path, ".."), { recursive: true });
    symlinkSync(target, path);
  };
  /** A folder with a CLAUDE.md, and a second folder next to it that holds files with canary text. */
  const setup = () => {
    const base = tmp();
    const root = join(base, "app");
    const outside = join(base, "elsewhere");
    write(root, "CLAUDE.md", "Prefer small functions.\n");
    write(outside, "secret.md", "CANARY-outside-must-never-be-read\n");
    write(outside, "rules/hidden.md", "CANARY-outside-rules-must-never-be-read\n");
    return { root, outside };
  };

  test("a rule that links to a file outside the folder is left out and counted", () => {
    const { root, outside } = setup();
    link(join(outside, "secret.md"), join(root, ".claude/rules/leak.md"));
    write(root, ".claude/rules/kept.md", "Keep lines short.\n");
    const result = plan([root], "app");
    expect(pathsOf(result)).toEqual(["/imports/claude-code/app/CLAUDE.md", "/imports/claude-code/app/rules/kept.md"]);
    expect(skippedOf(result)).toEqual({ link_outside: 1 });
    expect(JSON.stringify(result)).not.toContain("CANARY");
  });

  test("a .claude/rules folder that links outside the folder is not followed", () => {
    const { root, outside } = setup();
    link(join(outside, "rules"), join(root, ".claude/rules"));
    const result = plan([root], "app");
    expect(pathsOf(result)).toEqual(["/imports/claude-code/app/CLAUDE.md"]);
    expect(skippedOf(result)).toEqual({ link_outside: 1 });
    expect(JSON.stringify(result)).not.toContain("CANARY");
  });

  test("a .claude folder that links outside the folder is counted once and not followed", () => {
    const { root, outside } = setup();
    write(outside, "CLAUDE.md", "CANARY-outside-claude-md-must-never-be-read\n");
    link(outside, join(root, ".claude"));
    const result = plan([root], "app");
    expect(pathsOf(result)).toEqual(["/imports/claude-code/app/CLAUDE.md"]);
    expect(skippedOf(result)).toEqual({ link_outside: 1 });
    expect(JSON.stringify(result)).not.toContain("CANARY");
  });

  test("a link that stays inside the folder is followed: a shared rule, a shared rules folder", () => {
    const { root } = setup();
    write(root, "docs/shared.md", "Share this rule.\n");
    link(join(root, "docs/shared.md"), join(root, ".claude/rules/shared.md"));
    const result = plan([root], "app");
    const rule = files(result).find((item) => item.path.endsWith("/rules/shared.md"));
    expect(rule?.text).toBe("Share this rule.\n");
    expect(rule?.sourceId).toBe(".claude/rules/shared.md");
    expect(result.skipped).toEqual([]);

    const second = setup();
    write(second.root, "team-rules/lint.md", "Lint before a commit.\n");
    link(join(second.root, "team-rules"), join(second.root, ".claude/rules"));
    expect(pathsOf(plan([second.root], "app"))).toEqual(["/imports/claude-code/app/CLAUDE.md", "/imports/claude-code/app/rules/lint.md"]);
  });

  test("a CLAUDE.md that links to AGENTS.md is read once, as CLAUDE.md", () => {
    const base = tmp();
    write(base, "AGENTS.md", "Run the tests before a commit.\n");
    link(join(base, "AGENTS.md"), join(base, "CLAUDE.md"));
    const result = plan([base], "app");
    expect(pathsOf(result)).toEqual(["/imports/claude-code/app/CLAUDE.md"]);
    expect(files(result)[0]?.text).toBe("Run the tests before a commit.\n");
    expect(skippedOf(result)).toEqual({ agents_not_read: 1 });
  });

  test("a project whose only CLAUDE.md links outside says why nothing was found", () => {
    const { root, outside } = setup();
    const only = join(tmp(), "only");
    link(join(outside, "secret.md"), join(only, "CLAUDE.md"));
    expect(root).toBeTruthy();
    expect(() => plan([only], "app")).toThrow(/holds no CLAUDE\.md.*1 symbolic link was left out/u);
  });

  test("a link named .md that points at a settings file is not read", () => {
    const { root } = setup();
    write(root, "settings.json", '{ "token": "CANARY-settings-must-never-be-read" }\n');
    link(join(root, "settings.json"), join(root, ".claude/rules/sneaky.md"));
    const result = plan([root], "app");
    expect(pathsOf(result)).toEqual(["/imports/claude-code/app/CLAUDE.md"]);
    expect(skippedOf(result)).toEqual({ not_markdown: 1 });
    expect(JSON.stringify(result)).not.toContain("CANARY");
  });

  test("a CLAUDE.md or CLAUDE.local.md that links to a settings file is not read either", () => {
    const base = tmp();
    write(base, "settings.json", '{ "token": "CANARY-settings-must-never-be-read" }\n');
    write(base, ".claude/rules/a.md", "A rule.\n");
    link(join(base, "settings.json"), join(base, "CLAUDE.md"));
    link(join(base, "settings.json"), join(base, "CLAUDE.local.md"));
    const result = plan([base], "app");
    expect(pathsOf(result)).toEqual(["/imports/claude-code/app/rules/a.md"]);
    expect(skippedOf(result)).toEqual({ not_markdown: 2 });
    expect(JSON.stringify(result)).not.toContain("CANARY");
  });

  test("a loop and a link that points nowhere end the walk and are counted", () => {
    const { root } = setup();
    write(root, ".claude/rules/a.md", "A rule.\n");
    link(join(root, ".claude/rules"), join(root, ".claude/rules/again"));
    link(join(root, "gone.md"), join(root, ".claude/rules/dangling.md"));
    const result = plan([root], "app");
    expect(pathsOf(result)).toEqual(["/imports/claude-code/app/CLAUDE.md", "/imports/claude-code/app/rules/a.md"]);
    expect(skippedOf(result)).toEqual({ link_repeated: 1, link_broken: 1 });
  });

  test("a rules folder that links to the project folder is not walked", () => {
    const { root } = setup();
    write(root, "node_modules/pkg/README.md", "CANARY-node-modules-must-never-be-read\n");
    write(root, "docs/guide.md", "CANARY-docs-must-never-be-read\n");
    link(root, join(root, ".claude/rules"));
    const result = plan([root], "app");
    expect(pathsOf(result)).toEqual(["/imports/claude-code/app/CLAUDE.md"]);
    expect(skippedOf(result)).toEqual({ link_parent: 1 });
    expect(JSON.stringify(result)).not.toContain("CANARY");
  });

  test("a rules folder that links to .claude, a link below the rules to the project, and a .claude that is the project", () => {
    const first = setup();
    write(first.root, "docs/guide.md", "CANARY-docs-must-never-be-read\n");
    link(join(first.root, ".claude"), join(first.root, ".claude/rules"));
    const toClaude = plan([first.root], "app");
    expect(pathsOf(toClaude)).toEqual(["/imports/claude-code/app/CLAUDE.md"]);
    expect(skippedOf(toClaude)).toEqual({ link_parent: 1 });

    const second = setup();
    write(second.root, ".claude/rules/a.md", "A rule.\n");
    write(second.root, "docs/guide.md", "CANARY-docs-must-never-be-read\n");
    link(second.root, join(second.root, ".claude/rules/project"));
    const below = plan([second.root], "app");
    expect(pathsOf(below)).toEqual(["/imports/claude-code/app/CLAUDE.md", "/imports/claude-code/app/rules/a.md"]);
    expect(skippedOf(below)).toEqual({ link_parent: 1 });

    const third = setup();
    write(third.root, "docs/guide.md", "CANARY-docs-must-never-be-read\n");
    link(third.root, join(third.root, ".claude"));
    const same = plan([third.root], "app");
    expect(pathsOf(same)).toEqual(["/imports/claude-code/app/CLAUDE.md"]);
    expect(skippedOf(same)).toEqual({ link_parent: 1 });
    for (const result of [toClaude, below, same]) expect(JSON.stringify(result)).not.toContain("CANARY");
  });

  test("in the memory folder a link to a file that is not Markdown is not read, and a link to the folder itself is counted", () => {
    const base = tmp();
    const folder = join(base, "memory");
    write(folder, "MEMORY.md", "- [Role](role.md)\n");
    write(folder, "notes.txt", "CANARY-notes-must-never-be-read\n");
    link(join(folder, "notes.txt"), join(folder, "x.md"));
    link(folder, join(folder, "self"));
    const result = plan([folder], "shop");
    expect(pathsOf(result)).toEqual(["/imports/claude-code/shop/memory/MEMORY.md"]);
    expect(skippedOf(result)).toEqual({ not_markdown: 2, link_repeated: 1 });
    expect(JSON.stringify(result)).not.toContain("CANARY");
  });

  test("the memory folder follows the same rule", () => {
    const base = tmp();
    const folder = join(base, "memory");
    write(folder, "MEMORY.md", "- [Role](role.md)\n");
    write(base, "elsewhere/stray.md", "CANARY-outside-must-never-be-read\n");
    link(join(base, "elsewhere/stray.md"), join(folder, "stray.md"));
    write(folder, "real.md", "A real memory.\n");
    link(join(folder, "real.md"), join(folder, "alias.md"));
    const result = plan([folder], "shop");
    expect(pathsOf(result)).toEqual(["/imports/claude-code/shop/memory/MEMORY.md", "/imports/claude-code/shop/memory/alias.md", "/imports/claude-code/shop/memory/real.md"]);
    expect(skippedOf(result)).toEqual({ link_outside: 1 });
    expect(JSON.stringify(result)).not.toContain("CANARY");
  });

  test("the dry run lists the links it left out", async () => {
    const { root, outside } = setup();
    link(join(outside, "secret.md"), join(root, ".claude/rules/leak.md"));
    const result = await new Promise<{ status: number; stdout: string }>((resolve) => {
      execFile(process.execPath, [fileURLToPath(new URL("../dist/cli.js", import.meta.url)), "claude-code", root], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" }, timeout: 10_000 }, (error, stdout) => {
        resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : 1, stdout });
      });
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("symbolic links that point outside the folder (not followed): 1");
  });
});
