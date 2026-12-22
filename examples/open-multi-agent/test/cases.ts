/** What the store must do on any deployment: `store.test.ts` runs this in memory, `engine.test.ts` on an engine. */
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";

import type { Mirabase } from "@mirabase/sdk/developer";
import type { MemoryStore } from "@open-multi-agent/core";
import { describe, expect, test } from "vitest";

import { MirabaseStore } from "../mirabase-store.ts";
import { runMemoryStoreContractSuite } from "./memory-store-contract.ts";

/** A client for the test Space. `wrap` sees every request of that client before it is sent. */
export type Connect = (wrap?: (send: typeof fetch) => typeof fetch) => Mirabase;

const newRoot = () => `/open-multi-agent/${randomUUID()}`;

export function storeCases(name: string, connect: Connect): void {
  let root = "";
  const reopen = async () => new MirabaseStore({ client: connect(), root });
  const create = () => {
    root = newRoot();
    return reopen();
  };
  runMemoryStoreContractSuite(name, create, { reopen });

  describe(`${name} keys and values`, () => {
    test("every string is a key of its own, and list() returns it exactly", async () => {
      const keys = [
        "researcher/findings", "task:7:result", "__oma_approval__/apr_1", "__oma_checkpoint__/run-1/latest",
        "", " ", ".", "..", "/", "a/b", "a//b", "a/b/", "/a/b", "a%2Fb", "a/B", "a\\b", "a\nb", "a?b=c&d#e", "constructor",
        "\u00e9", "e\u0301", "\ufb01", "fi", "\u7814\u7a76/\u53d1\u73b0", "\u{1f600}", "\u0000", "\ud800", "\ud801",
        "x".repeat(5000), `${"x".repeat(5000)}y`,
      ];
      const store = await create();
      for (const key of keys) await store.set(key, `value of ${key}`);
      expect((await store.list()).map((entry) => entry.key).sort()).toEqual([...keys].sort());
      for (const key of keys) expect((await store.get(key))?.value).toBe(`value of ${key}`);
    });

    test("every string is a value", async () => {
      const store = await create();
      for (const value of ["", "\u0000", "\ud800 \udc00", "\ufeffa\r\n\u2028", '{"key":"other"}', "\u{1f600}".repeat(750_000)]) {
        await store.set("key", value);
        expect((await store.get("key"))?.value === value, inspect(value.slice(0, 20))).toBe(true);
      }
    });

    test("list() is in the order of creation", async () => {
      const store = await create();
      for (const key of ["b", "c", "a"]) {
        await store.set(key, "1");
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      await store.set("b", "2");
      expect((await store.list()).map((entry) => entry.key)).toEqual(["b", "c", "a"]);
    });
  });

  describe(`${name} when another writer comes between the read and the write`, () => {
    /** A store whose first write is held back until `other` has done its work. */
    const interrupted = async (other: (store: MemoryStore) => Promise<unknown>) => {
      const store = await create();
      await store.set("key", "old", { by: "first" });
      let held = false;
      const client = connect((send) => async (url, init) => {
        if (init?.method === "PUT" && !held) {
          held = true;
          await other(store);
        }
        return send(url, init);
      });
      return { store, late: new MirabaseStore({ client, root }) };
    };

    test("compareAndSet looks again: the same value is replaced, another one is not", async () => {
      const same = await interrupted((store) => store.set("key", "old", { by: "other" }));
      expect(await same.late.compareAndSet("key", "old", "new")).toBe(true);
      expect((await same.store.get("key"))?.value).toBe("new");

      const changed = await interrupted((store) => store.set("key", "theirs"));
      expect(await changed.late.compareAndSet("key", "old", "new")).toBe(false);
      expect((await changed.store.get("key"))?.value).toBe("theirs");

      const deleted = await interrupted((store) => store.delete("key"));
      expect(await deleted.late.compareAndSet("key", "old", "new")).toBe(false);
      expect(await deleted.store.get("key")).toBeNull();

      const created = await interrupted((store) => store.set("other key", "theirs"));
      expect(await created.late.compareAndSet("other key", null, "new")).toBe(false);
      expect((await created.store.get("other key"))?.value).toBe("theirs");
    });

    test("set writes after the other writer and keeps the date of creation", async () => {
      const { store, late } = await interrupted((store) => store.set("key", "theirs"));
      const created = (await store.get("key"))?.createdAt;
      await late.set("key", "new");
      expect(await store.get("key")).toEqual({ key: "key", value: "new", createdAt: created });
    });
  });

  test(`${name}: many writers on one key all finish, and one of 20 creates wins`, async () => {
    const store = await create();
    const created = await Promise.all(Array.from({ length: 20 }, (_, i) => store.compareAndSet!("key", null, `${i}`)));
    expect(created.filter(Boolean)).toHaveLength(1);
    expect((await store.get("key"))?.value).toBe(`${created.indexOf(true)}`);
    const { createdAt } = (await store.get("key"))!;
    await Promise.all(Array.from({ length: 10 }, (_, i) => store.set("key", `set ${i}`)));
    expect(await store.get("key")).toMatchObject({ value: expect.stringMatching(/^set \d$/u), createdAt });
  });

  test(`${name}: list() reads only the files that changed since the last time`, async () => {
    const requests: string[] = [];
    const other = await create();
    for (const key of ["a", "b", "c"]) await other.set(key, "1");
    const client = connect((send) => (url, init) => {
      requests.push(new URL(String(url)).pathname.split("/").at(-1)!);
      return send(url, init);
    });
    const store = new MirabaseStore({ client, root });
    const list = async () => {
      requests.length = 0;
      return Object.fromEntries((await store.list()).map(({ key, value }) => [key, value]));
    };
    expect(await list()).toEqual({ a: "1", b: "1", c: "1" });
    expect(requests).toEqual(["tree", "files", "files", "files"]);
    expect(await list()).toEqual({ a: "1", b: "1", c: "1" });
    expect(requests).toEqual(["tree"]);
    await other.set("b", "2");
    await other.delete("c");
    expect(await list()).toEqual({ a: "1", b: "2" });
    expect(requests).toEqual(["tree", "files"]);
  });

  test(`${name}: a store below another one's root is separate`, async () => {
    const outer = await create();
    const inner = new MirabaseStore({ client: connect(), root: `${root}/inner.mht` });
    await outer.set("key", "outer");
    await inner.set("key", "inner");
    expect((await outer.list()).map(({ value }) => value)).toEqual(["outer"]);
    await outer.clear();
    expect((await inner.list()).map(({ value }) => value)).toEqual(["inner"]);
  });

  test(`${name}: a Space that does not exist is an error, not an empty store`, async () => {
    const store = new MirabaseStore({ client: connect().space("col_0000000000000000"), root: newRoot() });
    for (const call of [
      () => store.get("key"), () => store.set("key", "value"), () => store.setWithExpiry("key", "value", 1),
      () => store.compareAndSet("key", null, "value"), () => store.list(), () => store.delete("key"), () => store.clear(),
    ]) {
      await expect(call()).rejects.toMatchObject({ status: 404 });
    }
  });
}
