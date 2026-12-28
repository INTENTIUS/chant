/**
 * Release mode over a Pulumi project, run for real (chant#5677): two
 * projects with a stack in two environments, a release cut from a merge, and
 * that release promoted into each environment through its waves by `pulumi`.
 *
 * The programs are YAML with a `Stash`, a resource the engine holds itself,
 * and the backend is a directory of the test, so nothing downloads a
 * provider or reaches a cloud. Skipped when `pulumi` is not on the PATH.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ReleaseModeEstate } from "@intentius/chant-test-utils/release-mode-harness";
import { pulumiPlugin } from "./plugin";
import { releaseTargets } from "./release-targets";

const PULUMI = (() => {
  try {
    execFileSync("pulumi", ["version"], { stdio: "ignore", env: { ...process.env, PULUMI_SKIP_UPDATE_CHECK: "true" } });
    return true;
  } catch {
    return false;
  }
})();

const STACKS = ["net/dev", "shop/dev", "net/prod", "shop/prod"];
const program = (project: string) => `name: ${project}
runtime: yaml
config:
  value:
    type: string
    default: v1
resources:
  it:
    type: pulumi:index:Stash
    properties:
      input: \${value}
`;

describe.skipIf(!PULUMI)("release mode over a Pulumi project", { timeout: 60_000 }, () => {
  let estate: ReleaseModeEstate;
  const pulumi = (project: string, ...args: string[]) => execFileSync("pulumi", [...args, "--non-interactive"], { cwd: join(estate.dir, project), encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
  const applied = (target: string): string | undefined => {
    const [project, stack] = target.split("/") as [string, string];
    const { deployment } = JSON.parse(pulumi(project, "stack", "export", "--stack", stack)) as { deployment: { resources?: { type: string; inputs?: { input?: string } }[] } };
    return deployment.resources?.find((r) => r.type === "pulumi:index:Stash")?.inputs?.input;
  };

  beforeAll(() => {
    const map = releaseTargets({ environments: ["dev", "prod"], units: STACKS });
    estate = ReleaseModeEstate.create(
      {
        plugin: pulumiPlugin,
        map,
        components: ["net", "shop"],
        files: () => ({
          "chant.config.json": JSON.stringify({ lexicons: ["pulumi"], environments: ["dev", "prod"] }),
          "estate.component.ts": `import { phase, type Component } from "@intentius/chant/components";
export const net: Component = { name: "net", dependsOn: [], deploy: [phase("Apply", [{ kind: "pulumi-up", dir: "net", stack: "dev", noRollback: "local state" }])] };
export const shop: Component = { name: "shop", dependsOn: ["net"], deploy: [phase("Apply", [{ kind: "pulumi-up", dir: "shop", stack: "dev", noRollback: "local state" }])] };
`,
          "net/Pulumi.yaml": program("net"),
          "shop/Pulumi.yaml": program("shop"),
        }),
        step: { kind: "pulumi-up" },
        input: (target) => ({ dir: target.split("/")[0], stack: target.split("/")[1] }),
        ignore: ["backend/", "home/"],
      },
      { through: "waves", first: true, approval: "promotion" },
    );
    mkdirSync(join(estate.dir, "backend"));
    Object.assign(process.env, { PULUMI_BACKEND_URL: `file://${join(estate.dir, "backend")}`, PULUMI_HOME: join(estate.dir, "home"), PULUMI_CONFIG_PASSPHRASE: "", PULUMI_SKIP_UPDATE_CHECK: "true" });
    for (const s of STACKS) pulumi(s.split("/")[0]!, "stack", "init", s.split("/")[1]!, "--no-select");
    estate.commit("the stacks");
    estate.cut("1.0.0");
  }, 60_000);
  afterAll(() => estate?.dispose());

  test("the release applies to dev's stacks, and prod's are as they were", async () => {
    expect(await estate.promote("dev", "1.0.0"), estate.said).toBe(0);
    expect(STACKS.map(applied)).toEqual(["v1", "v1", undefined, undefined]);
  });

  test("the promotion to prod previews prod's stacks and waits for an approval of those plans", async () => {
    expect(await estate.promote("prod", "1.0.0"), estate.said).toBe(3);
    expect(applied("net/prod")).toBeUndefined();
    expect(await estate.approve(), estate.said).toBe(true);
  });

  test("a stack changed since the approval stops the promotion with exit 4, before any wave", async () => {
    pulumi("shop", "up", "--yes", "--stack", "prod", "--config", "value=by-hand", "--config-file", join(estate.dir, "home", "by-hand.yaml"));
    expect(await estate.promote("prod", "1.0.0"), estate.said).toBe(4);
    expect(estate.said).toContain("pipeline-plan-moved");
    expect(applied("net/prod")).toBeUndefined();
    expect(applied("shop/prod")).toBe("by-hand");
  });

  test("the approval of the plans made now applies the release to prod's stacks", async () => {
    expect(await estate.approve(), estate.said).toBe(true);
    expect(await estate.promote("prod", "1.0.0"), estate.said).toBe(0);
    expect(STACKS.map(applied)).toEqual(["v1", "v1", "v1", "v1"]);
  });
});
