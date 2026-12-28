/**
 * Release mode over a waved Terraform estate, run for real (chant#5677): two
 * roots in two environments, a release cut from a merge, and that release
 * promoted into each environment through its waves by `tofu` or `terraform`.
 *
 * The roots use `terraform_data`, which is built into both binaries, with
 * state in a directory of the test, so nothing downloads a provider or
 * reaches a cloud. Skipped when neither binary is on the PATH.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ReleaseModeEstate } from "@intentius/chant-test-utils/release-mode-harness";
import { terraformPlugin } from "../plugin";
import { releaseTargets } from "../release-targets";

function which(bin: string): boolean {
  try {
    execFileSync(bin, ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const BINARY = which("tofu") ? "tofu" : which("terraform") ? "terraform" : undefined;

const ROOTS = ["live/dev/net", "live/dev/app", "live/prod/net", "live/prod/app"];
const root = (state: string) => `terraform {
  backend "local" {
    path = "${state}"
  }
}

variable "value" {
  default = "v1"
}

resource "terraform_data" "it" {
  input = var.value
}
`;

describe.skipIf(!BINARY)(`release mode over a waved estate of ${BINARY ?? "terraform"} roots`, { timeout: 60_000 }, () => {
  let estate: ReleaseModeEstate;
  const stateFile = (r: string) => join(estate.dir, "state", `${r.replaceAll("/", "-")}.tfstate`);
  const applied = (r: string): string | undefined => {
    if (!existsSync(stateFile(r))) return undefined;
    return (JSON.parse(readFileSync(stateFile(r), "utf-8")) as { resources: { instances: { attributes: { input: { value: string } } }[] }[] }).resources[0]?.instances[0]?.attributes.input.value;
  };
  /** An apply made outside chant. */
  const drift = (r: string) => {
    const cwd = join(estate.dir, r);
    execFileSync(BINARY!, ["init", "-input=false"], { cwd, stdio: "ignore" });
    execFileSync(BINARY!, ["apply", "-input=false", "-auto-approve", "-var", "value=by-hand"], { cwd, stdio: "ignore" });
  };

  beforeAll(() => {
    const map = releaseTargets({ environments: ["dev", "prod"], units: ROOTS });
    expect(map.components.map((c) => c.component)).toEqual(["live-app", "live-net"]);
    estate = ReleaseModeEstate.create(
      {
        plugin: terraformPlugin,
        map,
        components: ["live-net", "live-app"],
        files: (dir) => ({
          "chant.config.json": JSON.stringify({ lexicons: ["terraform"], environments: ["dev", "prod"], terraform: { binary: BINARY } }),
          "estate.component.ts": `import { phase, type Component } from "@intentius/chant/components";
export const net: Component = { name: "live-net", dependsOn: [], deploy: [phase("Apply", [{ kind: "terraform-apply", root: "live-net", noRollback: "local state" }])] };
export const app: Component = { name: "live-app", dependsOn: ["live-net"], deploy: [phase("Apply", [{ kind: "terraform-apply", root: "live-app", noRollback: "local state" }])] };
`,
          ...Object.fromEntries(ROOTS.map((r) => [`${r}/main.tf`, root(join(dir, "state", `${r.replaceAll("/", "-")}.tfstate`))])),
        }),
        step: { kind: "terraform-apply", root: "{target}", dir: "{target}" },
        ignore: ["state/", ".terraform/", ".terraform.lock.hcl", "*.tfplan"],
      },
      { through: "waves", first: true, approval: "promotion" },
    );
    estate.cut("1.0.0");
  }, 60_000);
  afterAll(() => estate?.dispose());

  test("the release applies to dev's roots, and prod's are as they were", async () => {
    expect(ROOTS.map(applied)).toEqual([undefined, undefined, undefined, undefined]);
    expect(await estate.promote("dev", "1.0.0"), estate.said).toBe(0);
    expect(ROOTS.map(applied)).toEqual(["v1", "v1", undefined, undefined]);
  });

  test("the promotion to prod plans prod's roots and waits for an approval of those plans", async () => {
    expect(await estate.promote("prod", "1.0.0"), estate.said).toBe(3);
    expect(applied("live/prod/net")).toBeUndefined();
    expect(await estate.approve(), estate.said).toBe(true);
  });

  test("a root changed since the approval stops the promotion with exit 4, before any wave", async () => {
    drift("live/prod/app");
    expect(await estate.promote("prod", "1.0.0"), estate.said).toBe(4);
    expect(estate.said).toContain("pipeline-plan-moved");
    expect(applied("live/prod/net")).toBeUndefined();
    expect(applied("live/prod/app")).toBe("by-hand");
  });

  test("the approval of the plans made now applies the release to prod's roots", async () => {
    expect(await estate.approve(), estate.said).toBe(true);
    expect(await estate.promote("prod", "1.0.0"), estate.said).toBe(0);
    expect(ROOTS.map(applied)).toEqual(["v1", "v1", "v1", "v1"]);
  });
});
