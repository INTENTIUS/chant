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

  test("an ambiguous or wrongly named target is one problem, with nothing that only follows from it", () => {
    expect(hook({ environments, units: ["shop/dev", "shop/prod-east", "shop/prod-west"] }).problems).toEqual([expect.stringContaining("name one under targets.prod.shop")]);
    expect(hook({ environments, units: ["shop/dev", "shop/prod"], targets: { prod: { shop: "live" } } }).problems).toEqual([expect.stringContaining("targets.prod.shop is live, which is not a stack of shop")]);
    // A stack of no environment, and an environment with no stack at all, are still said beside it.
    expect(hook({ environments: ["dev", "qa", "prod"], units: ["shop/dev", "shop/prod-east", "shop/prod-west", "shop/old"] }).problems).toEqual([
      "shop has no stack in environment qa",
      expect.stringContaining("shop is shop/prod-east and shop/prod-west"),
      "shop/old is no environment's stack",
      expect.stringContaining("environment qa has no stack"),
    ]);
  });

  test("the problems name the product's own key", () => {
    const targetKey = (env: string, component?: string) => ["environments", env, "targets", ...(component ? [component] : [])].join(".");
    expect(hook({ environments, units: ["shop/dev", "shop/prod-east", "shop/prod-west"], targetKey }).problems).toEqual([expect.stringMatching(/name one under environments\.prod\.targets\.shop$/)]);
    expect(hook({ environments, units: ["shop/dev", "shop/prod"], targets: { prod: { web: "prod", shop: "live" }, qa: {} }, targetKey }).problems).toEqual([
      expect.stringMatching(/^environments\.prod\.targets\.web names a component/),
      expect.stringMatching(/^environments\.qa\.targets names environment qa/),
      expect.stringMatching(/^environments\.prod\.targets\.shop is live/),
    ]);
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
