import { describe, expect, test } from "vitest";
import { releaseTargetRun, wavesPerStage, type ReleaseTargetsHook } from "@intentius/chant/pipeline";
import { releaseTargets } from "./release-targets";

const hook: ReleaseTargetsHook = releaseTargets;
const environments = ["dev", "prod"];

describe("the stack a release applies in each environment (chant#5677)", () => {
  test("the stack named after the environment, else the one whose name starts with it", () => {
    const got = hook({ environments, units: ["shop/dev", "shop/prod", "api/dev-east", "api/prod-east"] });
    expect(got.problems).toEqual([]);
    expect(got.components).toEqual([
      { component: "api", byEnvironment: { dev: "api/dev-east", prod: "api/prod-east" } },
      { component: "shop", byEnvironment: { dev: "shop/dev", prod: "shop/prod" } },
    ]);
  });

  test("a target the config names wins, by its stack or its key", () => {
    const got = hook({ environments, units: ["shop/blue", "shop/green"], targets: { dev: { shop: "blue" }, prod: { shop: "shop/green" } } });
    expect(got).toEqual({ components: [{ component: "shop", byEnvironment: { dev: "shop/blue", prod: "shop/green" } }], problems: [], notes: [] });
  });

  test("a project with no stack or two in an environment, a stack no environment has, and one two share are problems", () => {
    expect(hook({ environments, units: ["shop/dev"] }).problems[0]).toBe("shop has no stack in environment prod");
    expect(hook({ environments, units: ["shop/dev", "shop/prod-east", "shop/prod-west"] }).problems[0]).toContain("shop is shop/prod-east and shop/prod-west in environment prod");
    expect(hook({ environments, units: ["shop/dev", "shop/prod", "shop/old"] }).problems).toEqual(["shop/old is no environment's stack"]);
    expect(hook({ environments, units: ["shop/dev"], targets: { prod: { shop: "dev" } } }).problems).toEqual([expect.stringContaining("shop/dev is the stack of dev and prod")]);
    expect(hook({ environments, units: ["shop/dev", "shop/prod"], targets: { prod: { web: "prod" }, qa: {} } }).problems).toEqual([expect.stringContaining("targets.prod.web names a component with no stack"), expect.stringContaining("environment qa")]);
  });

  test("waves written for the first environment move to each stage's stacks", () => {
    const map = hook({ environments, units: ["net/dev", "net/prod", "shop/dev", "shop/prod"] });
    const waves = [{ name: "w1", runs: [{ target: "net/dev" }] }, { name: "w2", runs: [{ target: "shop/dev", dependsOn: ["net/dev"] }] }];
    expect(wavesPerStage({ stages: environments, waves, run: releaseTargetRun(map, { moveFrom: "dev" }), empty: "keep" }).prod).toEqual([
      { name: "w1", runs: [{ target: "net/prod", release: { env: "prod", component: "net" } }] },
      { name: "w2", runs: [{ target: "shop/prod", dependsOn: ["net/prod"], release: { env: "prod", component: "shop" } }] },
    ]);
  });
});
