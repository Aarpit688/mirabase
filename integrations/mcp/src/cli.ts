#!/usr/bin/env node
/**
 * mirabase-mcp: connect the agent hosts on this machine to Mirabase, or print the links and snippets.
 *
 *   mirabase-mcp install [--auth oauth|key] [--hosts a,b] [--yes] [--dry-run] [--project] [--tools lean|full]
 *                        [--api-url https://api.mirabase.io] [--name mirabase] [--key-env MIRABASE_API_KEY]
 *                        [--write-key] [--keep-existing] [--no-verify]
 *   mirabase-mcp links   [--auth oauth|key] [--tools …] [--api-url …] [--url …] [--name …] [--key-env …]
 *   mirabase-mcp write-configs <dir> [same options] [--hosts a,b]
 *
 * In a terminal, `install` asks: which applications, sign in with OAuth or use an API key, the key (hidden, checked
 * with the server), and what to do with entries already there. With --yes, or without a terminal, it takes the flags;
 * without --auth it writes entries that name the key's variable and makes no network request.
 */
import { spawn } from "node:child_process";
import { accessSync, constants, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline/promises";

import { checkKey, describeKey, offersSignIn } from "./auth.js";
import { apiBase, type Auth, AUTHS, HOSTS, type Host, installAssets, type McpLinkOptions, oauthInstallAssets, writeConfigs } from "./index.js";
import { cursorKeyNote, detectHosts, findHost, hostName, type InstallEnvironment, type InstallOptions, install, keyOnlyNote, namedVariable, OAUTH_HOSTS, OTHER_HOSTS_NOTE } from "./install.js";
import { closingLines, describeStep, interactiveInstall, type Prompter, type Runner, type SecretInput, secretKeys } from "./interactive.js";

const USAGE = `Usage:
  mirabase-mcp install [--auth oauth|key] [--hosts <a,b>] [--yes] [--dry-run] [--project] [--tools lean|full]
                       [--api-url <url>] [--name <name>] [--key-env <VAR>] [--write-key] [--keep-existing]
                       [--no-verify]
  mirabase-mcp links [--auth oauth|key] [--tools lean|full] [--api-url <url>] [--url <mcp url>] [--name <name>]
                     [--key-env <VAR>]
  mirabase-mcp write-configs <dir> [--hosts <a,b>] [same options as links, key only]

In a terminal, install asks which applications to connect and how they sign in. With --yes, or without a terminal,
it uses the flags:
  --auth oauth      Each application signs in through the browser; no key is written. Mirabase Cloud only.
  --auth key        Each entry names the key's variable (--key-env, default MIRABASE_API_KEY). The key in that
                    variable is checked with the server first; with the variable empty, nothing is written.
                    --no-verify skips the check and writes the entries for a key set later.
  --write-key       With --auth key: write the key itself into the configuration files (plain text).
  --hosts a,b       Applications to connect (--host <name> repeats). Default: the ones found on this computer.
  --keep-existing   Keep an entry of the same name that is already there instead of replacing it.
  --yes, -y         With install: write without asking. Without a terminal, nothing is written unless it is given.
  --dry-run         With install: show the plan and write nothing.
  --project         With install: write the repository files in the current directory instead of user configs.
  --tools lean|full Which tools to offer: lean (default, /mcp/lean) or full (/mcp with a key, /mcp/full with sign-in).
  --api-url <url>   The server's API base URL (default https://api.mirabase.io).
  --url <url>       The MCP URL to use instead of the one built from --api-url and --tools.
  --name <name>     The MCP server name in the configurations (default mirabase).
  --key-env <VAR>   The environment variable that holds the key (default MIRABASE_API_KEY). In a terminal, it also makes
                    an API key the default answer to how the applications sign in. Cursor's Agents Window on macOS and
                    Linux does not pass on a name that ends in _KEY, _TOKEN or _SECRET: without --key-env, Cursor's
                    entry names MIRABASE_AUTH, and the installer prints the line that sets it.
  --write-configs <dir>  The earlier form of write-configs <dir>.
  --version         Print the version.
Without --auth, the entries name the key's variable and nothing is sent over the network.

Hosts: ${HOSTS.join(", ")} (windsurf is also devin-desktop)`;

function version(): string {
  try {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: string };
    return manifest.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

const VALUE_FLAGS = new Set(["--url", "--api-url", "--name", "--key-env", "--tools", "--host", "--hosts", "--auth", "--write-configs"]);
const SWITCHES = new Set(["--yes", "-y", "--dry-run", "--project", "--write-key", "--keep-existing", "--no-verify", "--version", "--help", "-h"]);

interface Parsed {
  readonly positional: string[];
  readonly values: Map<string, string[]>;
  readonly switches: Set<string>;
}

function parse(args: readonly string[]): Parsed {
  const parsed: Parsed = { positional: [], values: new Map(), switches: new Set() };
  for (let index = 0; index < args.length; index += 1) {
    let arg = args[index] as string;
    let inline: string | undefined;
    const equals = arg.indexOf("=");
    if (arg.startsWith("--") && equals > 0) {
      inline = arg.slice(equals + 1);
      arg = arg.slice(0, equals);
    }
    if (SWITCHES.has(arg) && inline === undefined) parsed.switches.add(arg === "-y" ? "--yes" : arg);
    else if (VALUE_FLAGS.has(arg)) {
      const value = inline ?? args[index + 1];
      if (value === undefined || value === "" || (inline === undefined && value.startsWith("-"))) throw new Error(`${arg} needs a value.`);
      parsed.values.set(arg, [...(parsed.values.get(arg) ?? []), value]);
      if (inline === undefined) index += 1;
    } else if (arg.startsWith("-")) throw new Error(`Unknown option: ${args[index] as string}`);
    else parsed.positional.push(arg);
  }
  return parsed;
}

function one(parsed: Parsed, name: string): string | undefined {
  return parsed.values.get(name)?.at(-1);
}

function linkOptions(parsed: Parsed): McpLinkOptions {
  const tools = one(parsed, "--tools");
  if (tools !== undefined && tools !== "lean" && tools !== "full") throw new Error("--tools is lean or full.");
  const auth = one(parsed, "--auth");
  if (auth !== undefined && !AUTHS.includes(auth as Auth)) throw new Error("--auth is oauth or key.");
  return { url: one(parsed, "--url"), apiUrl: one(parsed, "--api-url"), name: one(parsed, "--name"), keyEnv: one(parsed, "--key-env"), tools, auth: auth as Auth | undefined };
}

/** `--host a --host b` and `--hosts a,b`, together; undefined when neither is given. */
function parseHosts(parsed: Parsed): Host[] | undefined {
  const named = [...(parsed.values.get("--host") ?? []), ...(parsed.values.get("--hosts") ?? []).flatMap((list) => list.split(","))]
    .map((host) => host.trim())
    .filter((host) => host !== "");
  if (named.length === 0) return undefined;
  const chosen = named.map((name) => {
    const host = findHost(name);
    if (host === undefined) throw new Error(`Unknown host: ${name}. Known: ${HOSTS.join(", ")}.`);
    return host;
  });
  return HOSTS.filter((host) => chosen.includes(host));
}

/** A question read from the terminal. Ctrl-C stops the installer without a trace. */
async function ask(question: string): Promise<string> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise<string>((resolve, reject) => {
      prompt.on("SIGINT", () => reject(new Cancelled()));
      prompt.question(question).then(resolve, reject);
    });
  } finally {
    prompt.close();
  }
}

class Cancelled extends Error {
  constructor() {
    super("Cancelled. Nothing more was written.");
  }
}

/** A secret read from the terminal without echo: nothing typed or pasted appears on the screen. */
function secret(question: string): Promise<string> {
  const { stdin, stdout } = process;
  stdout.write(question);
  return new Promise((resolve, reject) => {
    const state: SecretInput = { value: "", escape: "none" };
    const raw = stdin.isRaw;
    const done = () => {
      stdin.off("data", onData);
      stdin.setRawMode(raw);
      stdin.pause();
      stdout.write("\n");
    };
    const onData = (chunk: Buffer | string) => {
      const event = secretKeys(state, String(chunk));
      if (event === "enter") {
        done();
        resolve(state.value);
      } else if (event === "cancel") {
        done();
        reject(new Cancelled());
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

const terminal: Prompter = { ask, secret, print: (text) => console.log(text) };

function onPath(command: string): boolean {
  const extensions = process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE;.CMD").split(";") : [""];
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (directory === "") continue;
    for (const extension of extensions) {
      try {
        accessSync(join(directory, `${command}${extension}`), constants.X_OK);
        return true;
      } catch {
        // Not here.
      }
    }
  }
  return false;
}

const system: Runner = {
  // On Windows the hosts' CLIs are .cmd files, which only a shell starts; the commands are printed there instead.
  has: (command) => process.platform !== "win32" && onPath(command),
  run: (argv) =>
    new Promise((resolve) => {
      const child = spawn(argv[0] as string, argv.slice(1), { stdio: "inherit" });
      child.on("error", () => resolve(127));
      child.on("exit", (code) => resolve(code ?? 1));
    }),
};

async function runInstall(parsed: Parsed): Promise<number> {
  const environment: InstallEnvironment = { home: homedir(), platform: process.platform, env: process.env, cwd: process.cwd() };
  const link = linkOptions(parsed);
  const options: InstallOptions = {
    ...link,
    hosts: parseHosts(parsed),
    project: parsed.switches.has("--project"),
    dryRun: parsed.switches.has("--dry-run"),
    ...(parsed.switches.has("--keep-existing") ? { existing: "keep" as const } : {}),
  };
  const interactive = process.stdin.isTTY && process.stdout.isTTY && !parsed.switches.has("--yes");
  if (interactive) {
    if (parsed.switches.has("--write-key")) throw new Error("--write-key goes with --yes; in a terminal the installer asks.");
    return interactiveInstall({ environment, options, prompter: terminal, runner: system });
  }

  const keyEnv = link.keyEnv ?? "MIRABASE_API_KEY";
  const keyValue = process.env[keyEnv] === "" ? undefined : process.env[keyEnv];
  const found = options.hosts ?? detectHosts(environment);
  if (link.auth === undefined) {
    console.log(`Sign-in method: the entries name ${namedVariable(found, link)}. Choose with --auth oauth (sign in through the browser) or --auth key.\n`);
  }
  if (link.auth === "oauth" && found.length > 0 && found.every((host) => !OAUTH_HOSTS.includes(host))) {
    throw new Error(`${keyOnlyNote(found)} Use --auth key.`);
  }
  if (link.auth === "oauth" && !(await offersSignIn(options))) {
    throw new Error(`${apiBase(options)} does not offer sign-in: a self-hosted server accepts API keys only. Use --auth key.`);
  }
  if (parsed.switches.has("--write-key") && (link.auth !== "key" || keyValue === undefined)) {
    throw new Error(`--write-key needs --auth key and the key in ${keyEnv}.`);
  }
  // --auth key promises a checked key. With the variable empty there is nothing to check, and the applications would
  // start without a key, so stop instead of reporting success; --no-verify writes the entries for a key set later.
  if (link.auth === "key" && keyValue === undefined && !parsed.switches.has("--no-verify")) {
    console.error(
      `${keyEnv} is not set, so there is no key to check and the applications would start without one. Nothing was written.\n` +
        `Set ${keyEnv} to the agent's key and run this again, or add --no-verify to write the entries now and set the key later.`,
    );
    return 1;
  }
  if (link.auth === "key" && keyValue !== undefined && !parsed.switches.has("--no-verify")) {
    const check = await checkKey(options, keyValue);
    if (!check.ok && check.reason === "refused") {
      console.log(`${check.detail} Nothing was written.`);
      return 1;
    }
    console.log(check.ok ? describeKey(check) : `The key could not be checked: ${check.detail}`);
  }
  const chosen: InstallOptions = { ...options, ...(parsed.switches.has("--write-key") && keyValue !== undefined ? { key: keyValue } : {}) };

  if (found.length === 0) {
    console.log(`No supported agent host was found on this machine (${HOSTS.join(", ")}).\nName one with --hosts <name> to write its config anyway. ${OTHER_HOSTS_NOTE}`);
    return 0;
  }
  const plan = install(environment, { ...chosen, dryRun: true });
  console.log("Plan:");
  for (const step of plan) console.log(describeStep(step));
  const pending = plan.some((step) => step.status === "would-write");
  if (parsed.switches.has("--dry-run")) return 0;
  if (pending && !parsed.switches.has("--yes")) {
    console.log("\nNothing was written. Run again with --yes to make these changes, or in a terminal to choose.");
    return 0;
  }
  const steps = pending ? install(environment, chosen) : plan;
  if (pending) {
    console.log("\nDone:");
    for (const step of steps) console.log(describeStep(step, true));
  }
  // A step that is only a sign-in stands under "Sign in" below, not above.
  const manual = new Set(steps.filter((step) => step.status === "manual" && (step.next === undefined || step.snippet !== undefined)).map((step) => hostName(step.host)));
  if (manual.size > 0) console.log(`\nStill to do by hand, as shown above: ${[...manual].join(", ")}.`);
  for (const line of closingLines(steps, { options: chosen, keyInEnvironment: keyValue !== undefined })) console.log(line);
  return 0;
}

async function main(args: readonly string[]): Promise<number> {
  const parsed = parse(args);
  if (parsed.switches.has("--version")) {
    console.log(version());
    return 0;
  }
  if (parsed.switches.has("--help") || parsed.switches.has("-h")) {
    console.log(USAGE);
    return 0;
  }
  const [command, target] = parsed.positional;
  if (command === "help") {
    console.log(USAGE);
    return 0;
  }
  // The earlier form: `--write-configs <dir>`, and no command printing the links.
  const out = command === "write-configs" ? target : one(parsed, "--write-configs");
  if (command === "write-configs" || out !== undefined) {
    if (out === undefined) throw new Error("write-configs needs a directory.");
    const options = linkOptions(parsed);
    const hosts = parseHosts(parsed) ?? HOSTS;
    writeConfigs(out, options, hosts);
    console.log(`wrote ${out}`);
    const note = hosts.includes("cursor") ? cursorKeyNote(options) : undefined;
    if (note !== undefined) console.error(note);
    return 0;
  }
  if (command === undefined || command === "links") {
    const options = linkOptions(parsed);
    console.log(JSON.stringify(options.auth === "oauth" ? oauthInstallAssets(options) : installAssets(options), null, 2));
    if (options.auth !== "oauth") {
      console.error("VS Code with a key: use vscode.config, in .mcp.json or ~/.copilot/mcp-config.json. Its default agent does not load the entry that vscode.link and vscode.command add to the user's mcp.json.");
      const note = cursorKeyNote(options);
      if (note !== undefined) console.error(note);
    }
    return 0;
  }
  if (command === "install") return runInstall(parsed);
  throw new Error(`Unknown command: ${command}`);
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof Cancelled) {
      console.error(`\n${error.message}`);
      process.exitCode = 130;
      return;
    }
    console.error(error instanceof Error ? error.message : String(error));
    console.error(`\n${USAGE}`);
    process.exitCode = 2;
  },
);
