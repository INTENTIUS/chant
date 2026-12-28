/** The parallelism limit (#4625). Written for the ci-products post-merge pass. */

import { describe, expect, test } from "vitest";
import { mapLimited, parallelismProblem } from "./parallelism";

describe("mapLimited", () => {
  test("never runs more than the limit at once, and keeps the order", async () => {
    let running = 0;
    let most = 0;
    const out = await mapLimited([5, 1, 4, 2, 3], 2, async (n) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, n));
      running--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(most).toBe(2);
  });

  test("no limit runs them all at once", async () => {
    let most = 0;
    let running = 0;
    await mapLimited([1, 2, 3], undefined, async () => {
      running++;
      most = Math.max(most, running);
      await Promise.resolve();
      running--;
    });
    expect(most).toBe(3);
  });

  test("a throw starts no more, waits for the running ones, then is rethrown (#5710)", async () => {
    const started: number[] = [];
    const finished: number[] = [];
    const run = mapLimited([0, 1, 2, 3, 4], 2, async (n) => {
      started.push(n);
      if (n === 0) throw new Error("first");
      await new Promise((r) => setTimeout(r, 5));
      finished.push(n);
      if (n === 1) throw new Error("second");
    });
    await expect(run).rejects.toThrow("first");
    expect(started).toEqual([0, 1]);
    expect(finished).toEqual([1]);
  });

  test("with no limit a throw still waits for the running ones", async () => {
    let finished = 0;
    const run = mapLimited([0, 1, 2], undefined, async (n) => {
      if (n === 0) throw new Error("x");
      await new Promise((r) => setTimeout(r, 5));
      finished++;
    });
    await expect(run).rejects.toThrow("x");
    expect(finished).toBe(2);
  });

  test("items start synchronously and in order, and no items is no work", async () => {
    const started: number[] = [];
    const run = mapLimited([1, 2, 3], undefined, async (n) => void started.push(n));
    expect(started).toEqual([1, 2, 3]);
    await run;
    expect(await mapLimited([], 4, async () => 1)).toEqual([]);
  });
});

test("parallelismProblem", () => {
  expect(parallelismProblem("parallelism", 4)).toBeUndefined();
  expect(parallelismProblem("parallelism", 0)).toMatch(/whole number of 1 or more/);
  expect(parallelismProblem("parallelism", 1.5)).toMatch(/whole number/);
});
