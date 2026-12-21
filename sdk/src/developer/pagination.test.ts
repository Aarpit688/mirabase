import { describe, expect, test } from "vitest";
import { Paginator } from "./pagination.js";

function paged<T>(pages: readonly (readonly T[])[]) {
  let fetches = 0;
  const paginator = new Paginator<T>(async (cursor) => {
    const index = cursor === undefined ? 0 : Number(cursor);
    fetches += 1;
    const data = pages[index] ?? [];
    const next_cursor = index + 1 < pages.length ? String(index + 1) : undefined;
    return { data, next_cursor };
  });
  return { paginator, fetches: () => fetches };
}

describe("Paginator limit guards", () => {
  test("toArray returns empty without fetching for sub-1 fractional, -Infinity, or NaN limits", async () => {
    for (const limit of [0.5, Number.NEGATIVE_INFINITY, Number.NaN]) {
      const { paginator, fetches } = paged([[1, 2], [3, 4]]);
      await expect(paginator.toArray(limit)).resolves.toEqual([]);
      expect(fetches()).toBe(0);
    }
  });

  test("take returns empty without fetching for sub-1 fractional, -Infinity, or NaN counts", async () => {
    for (const count of [0.9, Number.NEGATIVE_INFINITY, Number.NaN]) {
      const { paginator, fetches } = paged([[1, 2], [3, 4]]);
      await expect(paginator.take(count)).resolves.toEqual([]);
      expect(fetches()).toBe(0);
    }
  });

  test("toArray and take round positive fractional limits down and stop without fetching extra pages", async () => {
    const first = paged([["a", "b"], ["c", "d"]]);
    await expect(first.paginator.toArray(2.7)).resolves.toEqual(["a", "b"]);
    expect(first.fetches()).toBe(1);

    const second = paged([["a", "b"], ["c", "d"]]);
    await expect(second.paginator.take(1.9)).resolves.toEqual(["a"]);
    expect(second.fetches()).toBe(1);
  });

  test("toArray with undefined or Infinity reads every page", async () => {
    const all = paged([[1, 2], [3]]);
    await expect(all.paginator.toArray()).resolves.toEqual([1, 2, 3]);
    expect(all.fetches()).toBe(2);

    const inf = paged([[1, 2], [3]]);
    await expect(inf.paginator.toArray(Number.POSITIVE_INFINITY)).resolves.toEqual([1, 2, 3]);
    expect(inf.fetches()).toBe(2);
  });

  test("take rejects missing or non-number counts and toArray rejects non-number limits without fetching", async () => {
    for (const bad of [undefined, null, "3", 3n]) {
      const { paginator, fetches } = paged([[1, 2], [3, 4]]);
      await expect(paginator.take(bad as unknown as number)).rejects.toThrow(TypeError);
      expect(fetches()).toBe(0);
    }
    for (const bad of [null, "3", 3n]) {
      const { paginator, fetches } = paged([[1, 2], [3, 4]]);
      await expect(paginator.toArray(bad as unknown as number)).rejects.toThrow(TypeError);
      expect(fetches()).toBe(0);
    }
  });
});
