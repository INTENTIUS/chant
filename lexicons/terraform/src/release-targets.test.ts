import { describe, expect, test } from "vitest";
import { releaseTargetOf, releaseTargetRun, wavesPerStage, type ReleaseTargetsHook } from "@intentius/chant/pipeline";
import { releaseTargets } from "./release-targets";

const hook: ReleaseTargetsHook = releaseTargets;
const environments = ["dev", "prod"];

describe("the root a release applies in each environment (chant#5677)", () => {
  test("a root's component is its path without the environment", () => {
    const got = hook({ environments, units: ["live/dev/network", "live/prod/network", "dev/app", "prod/app"] });
    expect(got.problems).toEqual([]);
    expect(got.components).toEqual([
      { component: "app", byEnvironment: { dev: "dev/app", prod: "prod/app" } },
      { component: "live-network", byEnvironment: { dev: "live/dev/network", prod: "live/prod/network" } },
    ]);
    expect(releaseTargetOf(got, "app", "prod")).toBe("prod/app");
  });

  test("the config says the environment of a root whose path does not", () => {
    const got = hook({ environments, units: ["sandbox/net", "live/net"], environmentOf: (r) => (r.startsWith("live") ? "prod" : "dev"), targets: {} });
    expect(got.components.map((c) => c.component)).toEqual(["live-net", "sandbox-net"]);
    expect(got.problems).toEqual([]);
  });

  test("a root one environment alone has is a note, and two roots of one component are a problem", () => {
    expect(hook({ environments, units: ["dev/net", "prod/net", "prod/waf"] })).toMatchObject({ problems: [], notes: ["waf has no root in environment dev"] });
    expect(hook({ environments, units: ["dev/net", "prod/net", "net/prod"] }).problems[0]).toContain("net is net/prod and prod/net in environment prod");
    expect(hook({ environments, units: ["dev/net"] }).problems).toEqual([expect.stringContaining("environment prod has no root")]);
  });

  test("a stage's waves take its own roots, and record under the component", () => {
    const map = hook({ environments, units: ["dev/net", "prod/net", "dev/app", "prod/app"] });
    const waves = [
      { name: "w1", runs: [{ target: "dev/net" }, { target: "prod/net" }] },
      { name: "w2", runs: [{ target: "dev/app", dependsOn: ["dev/net"] }, { target: "prod/app", dependsOn: ["prod/net"] }] },
    ];
    expect(wavesPerStage({ stages: environments, waves, run: releaseTargetRun(map), empty: "drop" }).prod).toEqual([
      { name: "w1", runs: [{ target: "prod/net", release: { env: "prod", component: "net" } }] },
      { name: "w2", runs: [{ target: "prod/app", dependsOn: ["prod/net"], release: { env: "prod", component: "app" } }] },
    ]);
  });
});
