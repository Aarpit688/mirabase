/** The store on a real engine: `MIRABASE_API_URL` and `MIRABASE_API_KEY` name it (see README.md). */
import { execFile, fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { Mirabase } from "@mirabase/sdk/developer";
import { createApprovalRequest, DurableApprovalLedger } from "@open-multi-agent/core";
import { afterAll, describe, expect, test, vi } from "vitest";

import { MirabaseStore } from "../mirabase-store.ts";
import { type Connect, storeCases } from "./cases.ts";
import type { Item, Outcome } from "./race.ts";

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

const owner = new Mirabase();
const space = await owner.spaces.create({ name: "Test: Open Multi-Agent store" });
afterAll(() => owner.spaces.delete(space.id));

const connect: Connect = (wrap = (send) => send) => new Mirabase({ spaceId: space.id, fetch: wrap(fetch) });
const client = connect();

storeCases("engine", connect);

describe("two processes", () => {
  /** Hands both processes the same five items at the same moment, batch after batch, and returns who won each item. */
  async function race(root: string, items: Item[]): Promise<string[]> {
    const script = fileURLToPath(new URL("race.ts", import.meta.url));
    const processes = ["a", "b"].map((name) => fork(script, [space.id, root, name]));
    const answers = () => Promise.all(processes.map(async (child) => (await once(child, "message"))[0] as Outcome));
    try {
      await answers();
      const winners: string[] = [];
      let refused = 0;
      for (let first = 0; first < items.length; first += 5) {
        const outcomes = answers();
        for (const child of processes) child.send(items.slice(first, first + 5));
        const [a, b] = (await outcomes) as [Outcome, Outcome];
        winners.push(...a.won.map((won, i) => `${won ? "a" : ""}${b.won[i] ? "b" : ""}`));
        refused = a.refused + b.refused;
      }
      const count = (name: string) => winners.filter((winner) => winner === name).length;
      console.log(`${root}: ${items.length} items, ${count("a")} won by a, ${count("b")} won by b, ${refused} writes refused`);
      // Without a refused write, one process was always done before the other began, and there was no race.
      expect(refused).toBeGreaterThan(0);
      return winners;
    } finally {
      for (const child of processes) child.kill();
    }
  }

  test("200 keys, half of them new: each goes to exactly one process and holds what that process wrote", async () => {
    const store = new MirabaseStore({ client, root: "/race/keys" });
    const items = Array.from({ length: 200 }, (_, i) => ({ key: `key ${i}`, expected: i < 100 ? null : "start" }));
    for (const { key, expected } of items) if (expected !== null) await store.set(key, expected);
    const winners = await race(store.root, items);
    expect(winners.filter((winner) => winner === "a" || winner === "b")).toHaveLength(200);
    const stored = new Map((await store.list()).map(({ key, value }) => [key, value]));
    expect(items.map(({ key }) => stored.get(key))).toEqual(winners);
  });

  test("two reviewers: each request gets one decision, and the other reviewer gets APPROVAL_CONFLICT", async () => {
    const store = new MirabaseStore({ client, root: "/race/approvals" });
    const ledger = new DurableApprovalLedger(store);
    const requests = Array.from({ length: 20 }, (_, i) =>
      createApprovalRequest({
        runId: "run-1",
        scope: "tool_call",
        boundary: `call-${i}`,
        content: {
          kind: "tool_call",
          toolName: "publish",
          rawInput: { i },
          input: { i },
          agentName: "writer",
          taskId: "task-1",
          toolCallId: `call-${i}`,
          consequential: true,
        },
      }),
    );
    for (const request of requests) await ledger.ensureRequest(request);
    const winners = await race(store.root, requests.map(({ id, requestHash }) => ({ requestId: id, requestHash })));
    const decisions = await Promise.all(requests.map(async ({ id }) => (await ledger.get(id))?.decision));
    expect(decisions.map((decision) => decision?.reviewer.id)).toEqual(winners);
    expect(decisions.map((decision) => decision?.decision)).toEqual(
      winners.map((winner) => (winner === "a" ? "approved" : "rejected")),
    );
  });
});

describe("an answer that is lost after the write was applied", () => {
  /** Gives `use` a store whose first write is applied, but whose answer never arrives. `meanwhile` runs in between. */
  async function lossy(root: string, meanwhile: () => Promise<unknown>, use: (store: MirabaseStore) => Promise<void>) {
    let lost = false;
    const unreliable = connect((send) => async (url, init) => {
      const answer = await send(url, init);
      if (lost || init?.method === "GET") return answer;
      lost = true;
      await meanwhile();
      throw new TypeError("fetch failed");
    });
    await use(new MirabaseStore({ client: unreliable, root }));
    expect(lost).toBe(true);
  }

  test("compareAndSet still says true, also when the entry has changed again since", async () => {
    const direct = new MirabaseStore({ client, root: "/lost/compare-and-set" });
    await direct.set("key", "old");
    await lossy(direct.root, async () => {}, async (store) => {
      expect(await store.compareAndSet("key", "old", "new")).toBe(true);
    });
    expect((await direct.get("key"))?.value).toBe("new");
    await lossy(direct.root, () => direct.compareAndSet("key", "newer", "newest"), async (store) => {
      expect(await store.compareAndSet("key", "new", "newer")).toBe(true);
    });
    expect((await direct.get("key"))?.value).toBe("newest");
  });

  test("set and delete are not applied a second time", async () => {
    const direct = new MirabaseStore({ client, root: "/lost/set" });
    await lossy(direct.root, () => direct.set("key", "theirs"), (store) => store.set("key", "mine"));
    expect((await direct.get("key"))?.value).toBe("theirs");
    await lossy(direct.root, () => direct.set("key", "written again"), (store) => store.delete("key"));
    expect((await direct.get("key"))?.value).toBe("written again");
  });
});

test("once processed, entries are not found by search, and a value that is too long to index stays", async () => {
  const store = new MirabaseStore({ client, root: "/not-indexed" });
  const processed = async () => {
    const [file] = await client.tree(store.root).toArray();
    return client.processing.wait(file!.version_id!, { allowNoContent: true });
  };
  const word = `w${randomUUID().replaceAll("-", "")}`;
  await store.set("key", `The code word is ${word}.`);
  await client.processing.wait(await client.files.write("/plain.md", `The code word is ${word}.`));
  expect(await processed()).toMatchObject({ state: "no_content" });
  const found = await client.search(word, { limit: 20 });
  expect(found.map(({ path }) => path)).toEqual(["/plain.md"]);

  // In a `.json` file, this value would be gone after processing, and the one before it would be back.
  const long = "x".repeat(2_000_001);
  await store.set("key", long);
  expect(await processed()).toMatchObject({ state: "no_content" });
  expect((await store.get("key"))?.value === long).toBe(true);
});

test("the example runs in three processes from the finding to the published note", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL("../start.ts", import.meta.url))]);
  expect(stdout).toMatch(/researcher .*found.*reviewer .*reads the request.*reviewer .*approved.*writer .*published.*writer .*finished/su);
  expect(new Set(stdout.match(/process \d+/gu)).size).toBe(3);
});
