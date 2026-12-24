/**
 * The installer's conversation in a terminal: which applications, which sign-in method, the key (hidden, checked
 * against the server before anything is written), what to do with entries that are already there; then the changes,
 * the commands a host's own CLI needs, and where each application signs in. The terminal, the network and the
 * programs it may start are passed in, so the whole conversation runs in tests.
 *
 * The key is never printed: not in a question, not in a plan, not in a command shown to the person.
 */
import { checkKey, describeKey, type Fetch, isCloud, offersSignIn } from "./auth.js";
import { apiBase, type Auth, connectorSteps, HOSTS, type Host, type McpLinkOptions } from "./index.js";
import {
  CONSENT_NOTE,
  cursorKeyNote,
  detectHosts,
  findHost,
  hostName,
  type InstallEnvironment,
  type InstallOptions,
  type InstallStep,
  install,
  keyOnlyNote,
  namedVariable,
  OAUTH_HOSTS,
  OTHER_HOSTS_NOTE,
} from "./install.js";

export interface Prompter {
  /** Asks a question and returns the answer as typed. */
  ask(question: string): Promise<string>;
  /** Asks for a secret without showing what is typed. */
  secret(question: string): Promise<string>;
  print(text: string): void;
}

export interface Runner {
  /** Whether a program of this name is on the PATH. */
  has(command: string): boolean;
  /** Runs a program with the terminal attached; resolves to its exit code. */
  run(argv: readonly string[]): Promise<number>;
}

const LABEL: Record<InstallStep["status"], string> = {
  written: "updated",
  unchanged: "already set",
  "would-write": "will update",
  manual: "manual step",
  skipped: "skipped",
};

/**
 * One step for the plan or the report. Steps never carry the key, so neither does this. `brief` leaves out the
 * snippet and note of a manual step, for a report that follows the plan that showed them.
 */
export function describeStep(step: InstallStep, brief = false): string {
  const change = step.change ?? (step.existing === true ? "replaces the current entry" : undefined);
  const what = change !== undefined && (step.status === "would-write" || step.status === "manual") ? ` (${change})` : "";
  const lines = [`  ${hostName(step.host)}: ${LABEL[step.status]}${what}${step.file === undefined ? "" : `  ${step.file}`}`];
  if (brief && step.status === "manual") return `${lines[0] ?? ""} (shown in the plan)`;
  if (step.note !== undefined) lines.push(...step.note.split("\n").map((line) => `    ${line}`));
  if (step.snippet !== undefined) lines.push(...step.snippet.trimEnd().split("\n").map((line) => `      ${line}`));
  return lines.join("\n");
}

/** What a run ends with: where each application signs in, the connector steps, and what the key still needs. */
export interface Closing {
  readonly options: InstallOptions;
  /** With a key: whether the variable is set in this shell. */
  readonly keyInEnvironment: boolean;
  /** Hosts whose sign-in already ran here. */
  readonly signedIn?: ReadonlySet<Host> | undefined;
  /** Hosts whose own command already took the key here, so they read no variable. */
  readonly stored?: ReadonlySet<Host> | undefined;
}

export function closingLines(steps: readonly InstallStep[], closing: Closing): string[] {
  const { options } = closing;
  const lines: string[] = [];
  if (options.auth === "oauth") {
    const next = steps.filter((step) => step.next !== undefined && step.status !== "skipped" && closing.signedIn?.has(step.host) !== true);
    const seen = new Set<string>();
    const unique = next.filter((step) => !seen.has(step.host) && seen.add(step.host));
    if (unique.length > 0) {
      lines.push("", "Sign in:");
      for (const step of unique) lines.push(`  ${hostName(step.host)}: ${step.next ?? ""}`);
    }
    lines.push("", CONSENT_NOTE);
    if (isCloud(options) && options.project !== true) {
      const connector = connectorSteps(options);
      lines.push("", `Claude (web, desktop and mobile) and ChatGPT connect with the address ${connector.url}:`);
      lines.push("  Claude:", ...connector.claude.map((step, index) => `    ${String(index + 1)}. ${step}`));
      lines.push("  ChatGPT:", ...connector.chatgpt.map((step, index) => `    ${String(index + 1)}. ${step}`));
    }
    lines.push("", "Each application signs in on its own. The console lists each connection under Connected agents, where its access can be changed or revoked.");
    return lines;
  }
  const keyEnv = options.keyEnv ?? "MIRABASE_API_KEY";
  // Claude Desktop reads no variable: its own step says what to do with the key.
  const readers = steps.filter((step) => step.status !== "skipped" && step.host !== "claude-desktop" && step.holdsKey !== true && closing.stored?.has(step.host) !== true);
  // When Cursor does not pass the variable on, its own step says what to set and what to do next.
  const readsVariable = readers.some((step) => step.host !== "cursor" || cursorKeyNote(options) === undefined);
  if (options.key !== undefined) {
    lines.push("", "Restart each application so it reads the new configuration.");
  } else if (readers.length > 0 && !closing.keyInEnvironment) {
    lines.push("", `${keyEnv} is not set in this shell. Set ${keyEnv} in the environment each application starts in, then restart the application.`);
  } else if (readsVariable) {
    lines.push("", `Start each application from an environment where ${keyEnv} is set (an application opened from the Dock or the Start menu does not see a variable that is set only in this shell), then restart it.`);
  }
  lines.push("", "Give each agent its own key: run the installer once per application, each with its own variable (for example --hosts cursor --auth key --key-env CURSOR_MIRABASE_AUTH).");
  return lines;
}

function yes(answer: string, fallback: boolean): boolean {
  const value = answer.trim().toLowerCase();
  if (value === "") return fallback;
  return value === "y" || value === "yes";
}

async function confirm(prompter: Prompter, question: string, fallback: boolean): Promise<boolean> {
  return yes(await prompter.ask(`${question} ${fallback ? "[Y/n]" : "[y/N]"} `), fallback);
}

async function choose(prompter: Prompter, question: string, choices: readonly string[], fallback: number): Promise<number> {
  for (;;) {
    prompter.print(question);
    choices.forEach((choice, index) => prompter.print(`  ${String(index + 1)}. ${choice}`));
    const answer = (await prompter.ask(`Select ${choices.map((_, index) => String(index + 1)).join(" or ")} [${String(fallback + 1)}]: `)).trim();
    if (answer === "") return fallback;
    const index = Number(answer) - 1;
    if (Number.isInteger(index) && index >= 0 && index < choices.length) return index;
    prompter.print(`Enter a number from 1 to ${String(choices.length)}.`);
  }
}

/** The applications to connect: the ones found are selected; numbers, names or `all` change the selection. */
export async function chooseHosts(prompter: Prompter, found: readonly Host[]): Promise<Host[]> {
  for (;;) {
    prompter.print("Applications (x: found on this computer):");
    HOSTS.forEach((host, index) => {
      const mark = found.includes(host) ? "x" : " ";
      const only = OAUTH_HOSTS.includes(host) ? "" : " (API key only)";
      prompter.print(`  ${String(index + 1)}. [${mark}] ${hostName(host)}${only}`);
    });
    const answer = (await prompter.ask(`Select the applications to connect (numbers separated by commas, or all) [${found.length > 0 ? "the ones marked x" : "none"}]: `)).trim().toLowerCase();
    if (answer === "") {
      if (found.length > 0) return [...found];
      prompter.print(`No application was found on this computer. Enter the numbers of the ones to connect. ${OTHER_HOSTS_NOTE}`);
      continue;
    }
    if (answer === "all") return [...HOSTS];
    const picked: Host[] = [];
    let valid = true;
    for (const part of answer.split(/[\s,]+/u).filter((item) => item !== "")) {
      const index = Number(part) - 1;
      const host = Number.isInteger(index) ? HOSTS[index] : findHost(part);
      if (host === undefined) valid = false;
      else if (!picked.includes(host)) picked.push(host);
    }
    if (valid && picked.length > 0) return HOSTS.filter((host) => picked.includes(host));
    prompter.print(`Enter numbers from 1 to ${String(HOSTS.length)}, separated by commas.`);
  }
}

export interface Session {
  readonly environment: InstallEnvironment;
  /** The options given on the command line; `hosts` and `auth` there skip their questions. */
  readonly options: InstallOptions;
  readonly prompter: Prompter;
  readonly runner: Runner;
  readonly fetcher?: Fetch | undefined;
}

/** What a hidden answer has collected so far, and where it is inside a terminal escape sequence. */
export interface SecretInput {
  value: string;
  escape: "none" | "esc" | "csi" | "ss3";
}

/**
 * Line editing for a hidden answer, one chunk of raw terminal input at a time: Enter ends it, Ctrl-C and Ctrl-D cancel
 * it, Backspace and Ctrl-U edit it. Escape sequences (arrow keys, function keys, the markers of a bracketed paste) and
 * other control characters are dropped whole, so none of their printable bytes end up in the answer.
 */
export function secretKeys(state: SecretInput, chunk: string): "more" | "enter" | "cancel" {
  for (const character of chunk) {
    if (state.escape === "esc") {
      state.escape = character === "[" ? "csi" : character === "O" ? "ss3" : "none";
      continue;
    }
    if (state.escape === "csi") {
      // Parameter and intermediate bytes run until a final byte from @ to ~.
      if (character >= "@" && character <= "~") state.escape = "none";
      continue;
    }
    if (state.escape === "ss3") {
      state.escape = "none";
      continue;
    }
    if (character === "\r" || character === "\n") return "enter";
    if (character === "\u0003" || character === "\u0004") return "cancel";
    if (character === "\u001b") state.escape = "esc";
    else if (character === "\u009b") state.escape = "csi";
    else if (character === "\u007f" || character === "\b") state.value = state.value.slice(0, -1);
    else if (character === "\u0015") state.value = "";
    else if (character >= " " && !(character >= "\u0080" && character <= "\u009f")) state.value += character;
  }
  // A terminal sends a key's whole sequence at once, so an Escape at the end of a chunk was the Escape key itself.
  if (state.escape === "esc") state.escape = "none";
  return "more";
}

/** Hosts that read the key from a file this installer writes, and so could get the key itself. */
const FILE_KEY_HOSTS: readonly Host[] = ["codex", "cursor", "windsurf", "vscode", "claude-desktop", "deepseek-harness"];

interface KeyChoice {
  readonly value: string;
  readonly inline: boolean;
}

async function obtainKey(session: Session, options: McpLinkOptions, hosts: readonly Host[]): Promise<KeyChoice | undefined> {
  const { prompter, environment } = session;
  const keyEnv = options.keyEnv ?? "MIRABASE_API_KEY";
  let fromEnvironment = environment.env[keyEnv] !== undefined && environment.env[keyEnv] !== "";
  let value = fromEnvironment ? (environment.env[keyEnv] as string) : "";
  if (fromEnvironment) prompter.print(`Using the key in ${keyEnv}.`);
  for (let attempt = 0; ; attempt += 1) {
    if (!fromEnvironment) {
      value = (await prompter.secret("API key (input hidden): ")).trim();
      if (value === "") {
        prompter.print("No key was entered. Nothing was written.");
        return undefined;
      }
    }
    const check = await checkKey(options, value, session.fetcher);
    if (check.ok) {
      prompter.print(describeKey(check));
      break;
    }
    prompter.print(check.detail);
    if (check.reason === "unreachable") {
      if (await confirm(prompter, "The key could not be checked. Continue without checking it?", false)) break;
      return undefined;
    }
    if (attempt >= 2) {
      prompter.print("Nothing was written.");
      return undefined;
    }
    prompter.print("Enter another key, or press Enter to stop.");
    fromEnvironment = false;
  }
  const project = session.options.project === true;
  const fileHosts = hosts.filter((host) => FILE_KEY_HOSTS.includes(host));
  let inline = false;
  if (!project && fileHosts.length > 0) {
    // Claude Desktop reads no variable, so for it alone the only question is whether to write the key.
    const where = fileHosts.every((host) => host === "claude-desktop")
      ? 1
      : await choose(
          prompter,
          "Where the applications read the key:",
          [`From the environment variable ${namedVariable(hosts, options)} (no file holds the key)`, "From each application's configuration file (the key is stored there in plain text)"],
          0,
        );
    if (where === 1) {
      prompter.print(
        `The key will be stored in plain text in the configuration of ${fileHosts.map(hostName).join(", ")}. Anyone who can read those files can use it; revoke the key in the console if a file is copied.`,
      );
      inline = await confirm(prompter, "Write the key into these files?", false);
    }
  }
  if (!inline && !fromEnvironment && hosts.some((host) => host !== "claude-desktop")) {
    prompter.print(`The configuration names ${namedVariable(hosts, options)}. Set ${keyEnv} to this key in the environment each application starts in, for example in your shell profile.`);
  }
  return { value, inline };
}

/** Runs the whole conversation. Resolves to the exit code. */
export async function interactiveInstall(session: Session): Promise<number> {
  const { prompter, runner, environment } = session;
  const given = session.options;
  prompter.print(`Connect the agent applications on this computer to Mirabase (${apiBase(given)}).`);
  prompter.print("");

  const hosts = given.hosts ?? (await chooseHosts(prompter, detectHosts(environment)));
  prompter.print("");

  let auth: Auth | undefined = given.auth;
  // Nothing to choose when every application here takes a key only: sign-in would write nothing.
  if (auth !== "key" && hosts.every((host) => !OAUTH_HOSTS.includes(host))) {
    if (auth === "oauth") {
      prompter.print(`${keyOnlyNote(hosts)} Run again with --auth key.`);
      return 2;
    }
    prompter.print(keyOnlyNote(hosts));
    auth = "key";
  }
  if (auth !== "key") {
    const offered = await offersSignIn(given, session.fetcher);
    if (!offered) {
      if (auth === "oauth") {
        prompter.print(`${apiBase(given)} does not offer sign-in: a self-hosted server accepts API keys only. Run again with --auth key.`);
        return 2;
      }
      prompter.print("This server accepts API keys only.");
      auth = "key";
    }
  }
  if (auth === undefined) {
    const index = await choose(
      prompter,
      "Sign-in method:",
      ["Sign in with OAuth (browser): each application signs in, and you choose its Spaces and permissions", "Use an API key"],
      // A person who names the key's variable has a key.
      given.keyEnv === undefined ? 0 : 1,
    );
    auth = index === 0 ? "oauth" : "key";
    prompter.print("");
  }

  let key: KeyChoice | undefined;
  if (auth === "key") {
    key = await obtainKey(session, given, hosts);
    if (key === undefined) return 1;
    prompter.print("");
  }

  const base: InstallOptions = { ...given, auth, hosts, ...(key?.inline === true ? { key: key.value } : {}) };
  const plan = install(environment, { ...base, dryRun: true });
  prompter.print("Plan:");
  for (const step of plan) prompter.print(describeStep(step));
  prompter.print("");

  // A dry run ends with the plan: the questions below only matter for a run that writes.
  if (given.dryRun === true) {
    prompter.print("Dry run: nothing was written.");
    return 0;
  }

  // An entry that is already there and differs: the person decides, per application. A file two of them share (a
  // repository's `.mcp.json`) is asked about once.
  const kept = new Set<Host>();
  const answered = new Map<string | undefined, boolean>();
  for (const step of plan) {
    if (step.existing !== true || kept.has(step.host) || !(step.status === "would-write" || step.status === "manual")) continue;
    const verb = step.change === undefined ? "Replace" : "Update";
    const replace = answered.get(step.file) ?? (await confirm(prompter, `${hostName(step.host)} already has an entry named ${given.name ?? "mirabase"}. ${verb} it?`, true));
    answered.set(step.file, replace);
    if (!replace) kept.add(step.host);
  }
  const chosen = hosts.filter((host) => !kept.has(host));
  const pending = plan.some((step) => !kept.has(step.host) && step.status === "would-write");
  if (pending && !(await confirm(prompter, "Write these changes?", true))) {
    prompter.print("Nothing was written.");
    return 0;
  }

  const steps = chosen.length === 0 ? [] : install(environment, { ...base, hosts: chosen });
  prompter.print("");
  prompter.print("Done:");
  for (const step of steps) prompter.print(describeStep(step, true));
  for (const host of kept) prompter.print(`  ${hostName(host)}: kept the current entry`);

  // Commands a host's own CLI needs (Claude Code). With a key, `$VAR` in an argument stands for the key.
  const keyEnv = given.keyEnv ?? "MIRABASE_API_KEY";
  const stored = new Set<Host>();
  for (const step of steps) {
    if (step.commands === undefined) continue;
    const program = step.commands[0]?.[0] ?? "";
    if (!runner.has(program)) {
      const why = environment.platform === "win32" ? `this installer does not start ${program} on Windows. Run the command above yourself.` : `${program} was not found on the PATH. Run the command above once it is installed.`;
      prompter.print(`\n${hostName(step.host)}: ${why}`);
      continue;
    }
    // The key goes on the command line, as it does in the command shown: `claude mcp add` takes the header only as an
    // argument, so other users of this computer can see it in the process list while the command runs.
    const where = auth === "key" ? " The key is passed on its command line, and Claude Code keeps it in ~/.claude.json." : "";
    if (!(await confirm(prompter, `\nRun the ${hostName(step.host)} command now?${where}`, true))) continue;
    let failed = false;
    for (const argv of step.commands) {
      const filled = argv.map((arg) => (key === undefined ? arg : arg.replaceAll(`$${keyEnv}`, key.value)));
      const code = await runner.run(filled);
      if (code !== 0) {
        prompter.print(`The command ended with exit code ${String(code)}. Run the command above yourself.`);
        failed = true;
        break;
      }
    }
    if (failed) continue;
    prompter.print(`${hostName(step.host)}: added.`);
    if (auth === "key") stored.add(step.host);
  }

  // Sign-in a host can start from here (Codex).
  const signedIn = new Set<Host>();
  for (const step of steps) {
    if (step.login === undefined || step.status === "skipped" || step.status === "manual") continue;
    const program = step.login[0] ?? "";
    if (!runner.has(program)) continue;
    if (!(await confirm(prompter, `\nSign in to ${hostName(step.host)} now (${step.login.join(" ")})?`, true))) continue;
    const code = await runner.run(step.login);
    if (code === 0) signedIn.add(step.host);
    else prompter.print(`The sign-in ended with exit code ${String(code)}. Run ${step.login.join(" ")} later.`);
  }

  const keyInEnvironment = environment.env[keyEnv] !== undefined && environment.env[keyEnv] !== "";
  for (const line of closingLines(steps, { options: base, keyInEnvironment, signedIn, stored })) prompter.print(line);
  return 0;
}
