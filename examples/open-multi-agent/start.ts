// Starts the researcher, the writer and the reviewer as three processes. They share nothing but the Space.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const run = `demo-${Date.now().toString(36)}`;
const start = (script: string, ...rest: string[]) =>
  spawn(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), run, ...rest], { stdio: "inherit" });

const processes = [start("researcher.ts"), start("writer.ts")];
if (process.argv.includes("--no-reviewer")) console.log(`Decide with: pnpm -C examples/open-multi-agent reviewer ${run}`);
else processes.push(start("reviewer.ts", "approve"));

for (const child of processes) {
  child.on("exit", (code) => {
    if (code === 0) return;
    process.exitCode = 1;
    for (const other of processes) other.kill();
  });
}
