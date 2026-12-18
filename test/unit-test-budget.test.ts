import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_UNIT_TEST_BUDGET_MS,
  SLOW_FILE_BUDGET_MS,
  MAX_STARVATION_FACTOR,
  SLOW_UNIT_TEST_FILES,
  budgetFactor,
  budgetVerdict,
  probeStarvation,
  starvationFactor,
  loadFactor,
  overBudgetMessage,
  unitTestBudgetForFile,
  unitTestBudgetMs,
} from "./unit-test-budget";

const repoRoot = resolve(import.meta.dirname, "..");

describe("the unit-test budget (chant #2817)", () => {
  test("is 5s unless CHANT_UNIT_TEST_BUDGET_MS says otherwise, and 0 turns it off", () => {
    expect(DEFAULT_UNIT_TEST_BUDGET_MS).toBe(5_000);
    expect(unitTestBudgetMs({})).toBe(5_000);
    expect(unitTestBudgetMs({ CHANT_UNIT_TEST_BUDGET_MS: "" })).toBe(5_000);
    expect(unitTestBudgetMs({ CHANT_UNIT_TEST_BUDGET_MS: "30000" })).toBe(30_000);
    expect(unitTestBudgetMs({ CHANT_UNIT_TEST_BUDGET_MS: "0" })).toBe(0);
  });

  test("refuses a value that is not a whole number of milliseconds", () => {
    expect(() => unitTestBudgetMs({ CHANT_UNIT_TEST_BUDGET_MS: "15s" })).toThrow(/whole number of milliseconds/);
  });

  test("the failure names the test, its time, the budget and where a slow test goes", () => {
    const message = overBudgetMessage("builds the world", 21_340, 5_000);
    expect(message).toContain('"builds the world" took 21.3s, over the 5s unit-test budget (chant #2817).');
    expect(message).toContain("*.e2e.test.ts");
    expect(message).toContain("just test-e2e");
  });
});

describe("the per-file budget for the named slow files (chant #4472)", () => {
  const slow = "packages/core/src/workspace/ci-green.test.ts";

  test("every listed file is a unit test in packages/core or the terraform lexicon's components, listed once", () => {
    expect(SLOW_UNIT_TEST_FILES.length).toBeGreaterThan(0);
    expect(new Set(SLOW_UNIT_TEST_FILES).size).toBe(SLOW_UNIT_TEST_FILES.length);
    for (const file of SLOW_UNIT_TEST_FILES) {
      expect(file).toMatch(
        /^(packages\/core\/src\/((workspace|lifecycle|op|graph-schema|cli\/handlers)\/)?[a-z-]+|lexicons\/terraform\/src\/components\/[a-z.-]+)\.test\.ts$/,
      );
      expect(file).not.toMatch(/\.e2e\.test\.ts$/);
      expect(existsSync(join(repoRoot, file)), file).toBe(true);
    }
  });

  test("a listed file gets its higher budget and every other file keeps 5s", () => {
    expect(SLOW_FILE_BUDGET_MS).toBe(15_000);
    for (const file of SLOW_UNIT_TEST_FILES) expect(unitTestBudgetForFile(file, DEFAULT_UNIT_TEST_BUDGET_MS)).toBe(15_000);
    expect(unitTestBudgetForFile("packages/core/src/workspace/ci-green.e2e.test.ts", DEFAULT_UNIT_TEST_BUDGET_MS)).toBe(5_000);
    expect(unitTestBudgetForFile("packages/core/src/workspace/projects.test.ts", DEFAULT_UNIT_TEST_BUDGET_MS)).toBe(5_000);
    expect(unitTestBudgetForFile("test/unit-test-budget.test.ts", DEFAULT_UNIT_TEST_BUDGET_MS)).toBe(5_000);
    expect(unitTestBudgetForFile(undefined, DEFAULT_UNIT_TEST_BUDGET_MS)).toBe(5_000);
    expect(unitTestBudgetForFile(slow.replaceAll("/", "\\"), DEFAULT_UNIT_TEST_BUDGET_MS)).toBe(15_000);
  });

  test("CHANT_UNIT_TEST_BUDGET_MS raises a listed file's budget only above 15s, and 0 turns every budget off", () => {
    expect(unitTestBudgetForFile(slow, 30_000)).toBe(30_000);
    expect(unitTestBudgetForFile(slow, 1_000)).toBe(15_000);
    expect(unitTestBudgetForFile("test/unit-test-budget.test.ts", 1_000)).toBe(1_000);
    expect(unitTestBudgetForFile(slow, 0)).toBe(0);
    expect(unitTestBudgetForFile("test/unit-test-budget.test.ts", 0)).toBe(0);
  });

  test("the failure in a listed file names the file and its budget", () => {
    const message = overBudgetMessage("signs the release", 16_200, 15_000, slow);
    expect(message).toContain(`"signs the release" took 16.2s, over the 15s unit-test budget of its file, ${slow} (chant #2817, #4472).`);
    expect(overBudgetMessage("quick", 6_000, 5_000, "test/unit-test-budget.test.ts")).toContain("over the 5s unit-test budget (chant #2817).");
  });
});

describe("the budget scales with machine load (#5221)", () => {
  test("the factor is the load over the cores, never below 1", () => {
    expect(loadFactor(45, 18)).toBe(2.5);
    expect(loadFactor(18, 18)).toBe(1);
    expect(loadFactor(3, 4)).toBe(1);
    expect(loadFactor(0, 4)).toBe(1);
  });

  test("a value that is not a load or a core count gives 1", () => {
    expect(loadFactor(Number.NaN, 4)).toBe(1);
    expect(loadFactor(10, 0)).toBe(1);
    expect(loadFactor(Number.POSITIVE_INFINITY, 4)).toBe(1);
  });

  test("the failure says the scaled budget when the load raised it, and says nothing at or under 1", () => {
    const loaded = overBudgetMessage("builds the world", 21_340, 5_000, undefined, { loadavg: 45, cpus: 18 });
    expect(loaded).toContain("over the 5s unit-test budget, scaled to 12.5s for load 45 on 18 cores (chant #2817).");
    const idle = overBudgetMessage("builds the world", 21_340, 5_000, undefined, { loadavg: 4, cpus: 18 });
    expect(idle).toContain("over the 5s unit-test budget (chant #2817).");
    expect(idle).not.toContain("scaled");
  });

  test("a named slow file's message gives the scaling too", () => {
    const file = "packages/core/src/workspace/ci-green.test.ts";
    expect(overBudgetMessage("t", 40_000, 15_000, file, { loadavg: 36, cpus: 18 })).toContain(`of its file, ${file}, scaled to 30s for load 36 on 18 cores`);
  });
});

describe("the budget scales with CPU starvation that has just begun (#5658)", () => {
  test("the factor is wall time over CPU time of a busy loop, never below 1", () => {
    expect(starvationFactor(20, 20)).toBe(1);
    expect(starvationFactor(10, 20)).toBe(2);
    expect(starvationFactor(25, 20)).toBe(1);
    expect(starvationFactor(8, 20)).toBe(2.5);
  });

  test("it is capped, and a reading that is not a pair of times gives 1", () => {
    expect(MAX_STARVATION_FACTOR).toBe(4);
    expect(starvationFactor(1, 20)).toBe(4);
    expect(starvationFactor(0, 20)).toBe(4);
    expect(starvationFactor(Number.NaN, 20)).toBe(1);
    expect(starvationFactor(5, 0)).toBe(1);
    expect(starvationFactor(-1, 20)).toBe(1);
    expect(starvationFactor(5, Number.POSITIVE_INFINITY)).toBe(1);
  });

  test("the budget scales by the larger of the load factor and the starvation factor", () => {
    expect(budgetFactor({ loadavg: 4, cpus: 18 })).toBe(1);
    expect(budgetFactor({ loadavg: 4, cpus: 18, starvation: 1 })).toBe(1);
    expect(budgetFactor({ loadavg: 4, cpus: 18, starvation: 2.4 })).toBe(2.4);
    expect(budgetFactor({ loadavg: 45, cpus: 18, starvation: 1.2 })).toBe(2.5);
    expect(budgetFactor({ loadavg: 45, cpus: 18, starvation: 2.4 })).toBe(2.5);
    expect(budgetFactor({ loadavg: 4, cpus: 18, starvation: Number.NaN })).toBe(1);
  });

  test("the probe reads between 1 and the cap, in about its own spin time", () => {
    const t0 = performance.now();
    const factor = probeStarvation(5, 2);
    expect(performance.now() - t0).toBeLessThan(2_000);
    expect(factor).toBeGreaterThanOrEqual(1);
    expect(factor).toBeLessThanOrEqual(MAX_STARVATION_FACTOR);
  });

  test("the failure says it scaled for CPU contention when that raised the budget", () => {
    const message = overBudgetMessage("builds the world", 21_340, 5_000, undefined, { loadavg: 4, cpus: 18, starvation: 2.5 });
    expect(message).toContain("over the 5s unit-test budget, scaled to 12.5s for CPU contention (a busy loop got 40% of a core; load 4 on 18 cores) (chant #2817).");
  });

  test("the failure keeps the load wording when the load factor is the larger", () => {
    const message = overBudgetMessage("t", 21_340, 5_000, undefined, { loadavg: 45, cpus: 18, starvation: 1.5 });
    expect(message).toContain("scaled to 12.5s for load 45 on 18 cores (chant #2817).");
    expect(message).not.toContain("CPU contention");
    expect(overBudgetMessage("t", 21_340, 5_000, undefined, { loadavg: 4, cpus: 18, starvation: 1 })).not.toContain("scaled");
  });
});

describe("the hook's verdict on one finished test (#5658)", () => {
  const base = { name: "builds the world", file: "test/example.test.ts", baseMs: 5_000, loadavg: 4, cpus: 18 };
  const neverProbed = (): number => {
    throw new Error("a test within its budget must not pay for the probe");
  };

  test("a test over the scaled budget is reported with its name, time and budget, and a listed file's name", () => {
    const message = budgetVerdict({ ...base, elapsedMs: 21_340, probe: () => 1 });
    expect(message).toContain('"builds the world" took 21.3s, over the 5s unit-test budget');
    const slow = "packages/core/src/workspace/ci-green.test.ts";
    expect(budgetVerdict({ ...base, file: slow, baseMs: 15_000, elapsedMs: 21_340, probe: () => 1 })).toContain(slow);
  });

  test("a test under the budget is not reported and does not run the probe", () => {
    expect(budgetVerdict({ ...base, elapsedMs: 4_900, probe: neverProbed })).toBeUndefined();
    expect(budgetVerdict({ ...base, elapsedMs: 5_000, probe: neverProbed })).toBeUndefined();
  });

  test("a test over the plain budget but under the load-scaled one is not reported and does not run the probe", () => {
    expect(budgetVerdict({ ...base, loadavg: 45, elapsedMs: 12_000, probe: neverProbed })).toBeUndefined();
  });

  test("a test over the plain budget is forgiven when the probe finds the process starved, and reported when it does not", () => {
    expect(budgetVerdict({ ...base, elapsedMs: 15_000, probe: () => 4 })).toBeUndefined();
    const message = budgetVerdict({ ...base, elapsedMs: 15_000, probe: () => 2.4 });
    expect(message).toContain("took 15.0s, over the 5s unit-test budget, scaled to 12s for CPU contention");
  });

  test("a budget of 0 turns the hook off", () => {
    expect(budgetVerdict({ ...base, baseMs: 0, elapsedMs: 999_000, probe: neverProbed })).toBeUndefined();
  });

  test("the verdict runs no real probe when it is given one, so the test stays fast", () => {
    const t0 = performance.now();
    budgetVerdict({ ...base, elapsedMs: 21_340, probe: () => 1 });
    expect(performance.now() - t0).toBeLessThan(50);
  });
});
