/** The store on an in-memory API. No engine and no key are needed. */
import { inspect } from "node:util";

import { Mirabase } from "@mirabase/sdk/developer";
import { afterEach, describe, expect, test, vi } from "vitest";

import { MirabaseStore } from "../mirabase-store.ts";
import { type Connect, storeCases } from "./cases.ts";
import { filesApi, SPACE } from "./files-api.ts";

const api = filesApi();
/** The SDK's waits before a retry are skipped: eight of them take about 20 seconds. */
const sleep = async () => undefined;
const connect: Connect = (wrap = (send) => send) =>
  new Mirabase({ baseUrl: "http://127.0.0.1:4010", apiKey: "not-a-key", spaceId: SPACE, fetch: wrap(api), sleep });

storeCases("in memory", connect);

describe("limits", () => {
  afterEach(() => vi.restoreAllMocks());

  /** A client whose first `times` writes meet a Space that is busy with another write. */
  const busyFor = (times: number) =>
    connect((send) => async (url, init) => {
      if (init?.method !== "PUT" || times-- <= 0) return send(url, init);
      const error = { code: "space_busy", status: 409, message: "another write holds this Space", retryable: true };
      return Response.json({ error }, { status: 409, headers: { "retry-after": "0" } });
    });

  test("a busy Space is tried again, and reported when it stays busy", async () => {
    const store = new MirabaseStore({ client: busyFor(5), root: "/busy" });
    expect(await store.compareAndSet("key", null, "value")).toBe(true);
    const stuck = new MirabaseStore({ client: busyFor(Infinity), root: "/busy" });
    await expect(stuck.compareAndSet("key", "value", "new")).rejects.toMatchObject({ code: "space_busy", status: 409 });
  });

  test("a key that never stops changing is an error", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const other = new MirabaseStore({ client: connect(), root: "/contended" });
    let writes = 0;
    const client = connect((send) => async (url, init) => {
      if (init?.method === "PUT") await other.set("key", `${(writes += 1)}`);
      return send(url, init);
    });
    const store = new MirabaseStore({ client, root: "/contended" });
    await expect(store.set("key", "value")).rejects.toThrow('Could not write "key": other writers changed it first 20 times');
  });

  test("list() and clear() work beyond one page and one delete request", async () => {
    const store = new MirabaseStore({ client: connect(), root: "/many" });
    await Promise.all(Array.from({ length: 201 }, (_, i) => store.set(`key ${i}`, "value")));
    expect(await store.list()).toHaveLength(201);
    await store.clear();
    expect(await store.list()).toEqual([]);
  });
});

test("an entry that another process deletes while it is read is absent", async () => {
  await new MirabaseStore({ client: connect(), root: "/deleted" }).set("key", "value");
  // Mirabase still finds the path, and then no longer the version it led to.
  const client = connect((send) => async (url, init) => {
    if (!String(url).includes("/files?")) return send(url, init);
    const error = { code: "not_found", field: "version", status: 404, message: "Version not found", retryable: false };
    return Response.json({ error }, { status: 404 });
  });
  const store = new MirabaseStore({ client, root: "/deleted" });
  expect(await store.get("key")).toBeNull();
  expect(await store.list()).toEqual([]);
  expect(await store.compareAndSet("key", "value", "new")).toBe(false);
});

test("compareAndSet without an expected value writes nothing", async () => {
  const store = new MirabaseStore({ client: connect(), root: "/no-expected-value" });
  await store.set("key", "theirs");
  expect(await store.compareAndSet("key", undefined as unknown as null, "mine")).toBe(false);
  expect((await store.get("key"))?.value).toBe("theirs");
});

test("a file that holds no entry is named in the error", async () => {
  await connect().files.write("/damaged/by-hand.mht", "{", { createOnly: true });
  await expect(new MirabaseStore({ client: connect(), root: "/damaged" }).list()).rejects.toThrow("/damaged/by-hand.mht");
});

test("the root is an absolute path", () => {
  for (const root of ["", "/", "relative", "/a/"]) expect(() => new MirabaseStore({ client: connect(), root })).toThrow("root must");
});

test("a store that is logged or serialised shows its root, and neither the client nor the entries", async () => {
  const store = new MirabaseStore({ client: connect(), root: "/logged" });
  await store.set("key", "value");
  await store.list();
  expect(inspect(store, { depth: Infinity, showHidden: true })).toBe("MirabaseStore { root: '/logged' }");
  expect(JSON.stringify(store)).toBe('{"root":"/logged"}');
});
