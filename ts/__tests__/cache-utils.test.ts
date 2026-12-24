import { describe, expect, it } from "vitest";

import { pruneMapToSize, setBoundedMapEntry } from "../cache-utils.js";

describe("cache utilities", () => {
  it("evicts the oldest entry before inserting beyond a fixed capacity", () => {
    const cache = new Map<string, number>([
      ["first", 1],
      ["second", 2],
    ]);

    setBoundedMapEntry(cache, "third", 3, 2);

    expect(Array.from(cache.entries())).toEqual([
      ["second", 2],
      ["third", 3],
    ]);
  });

  it("updates existing entries without evicting another key", () => {
    const cache = new Map<string, number>([
      ["first", 1],
      ["second", 2],
    ]);

    setBoundedMapEntry(cache, "first", 10, 2);

    expect(Array.from(cache.entries())).toEqual([
      ["first", 10],
      ["second", 2],
    ]);
  });

  it("prunes oldest entries to the requested retained size", () => {
    const cache = new Map<number, number>();
    for (let index = 0; index < 6; index++) {
      cache.set(index, index);
    }

    pruneMapToSize(cache, 5, 2);

    expect(Array.from(cache.keys())).toEqual([4, 5]);
  });

  it("does not prune at the maximum size", () => {
    const cache = new Map([
      ["first", 1],
      ["second", 2],
    ]);

    pruneMapToSize(cache, 2);

    expect(Array.from(cache.keys())).toEqual(["first", "second"]);
  });
});
