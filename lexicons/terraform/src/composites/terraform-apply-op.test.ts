/**
 * TerraformApplyOp composite tests (#2086) — the phase names, the gate, the
 * plan-to-apply reference, and the compensation refusal. A live root builds
 * the same four phases (#2106 follow-up), and what is particular to it is
 * below, in its own describe block.
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, test, expect } from "vitest";
import {
  isGated,
  isStepOutputRef,
  runOpLocally,
  memoryGateLedgerPort,
  type ActivityStep,
  type GateStep,
  type OpConfig,
  type StepDefinition,
} from "@intentius/chant/op";
import { TerraformApplyOp } from "./terraform-apply-op";

/** The Op's declared config, which is what `chant build` serializes. */
function props(config: Parameters<typeof TerraformApplyOp>[0]): OpConfig {
  return (TerraformApplyOp(config).op as unknown as { props: OpConfig }).props;
}

const phaseNames = (op: OpConfig): string[] => op.phases.map((p) => p.name);
const isActivity = (s: StepDefinition): s is ActivityStep => s.kind === "activity";
const isGate = (s: StepDefinition): s is GateStep => s.kind === "gate";

describe("TerraformApplyOp phases (#2086)", () => {
  test("default gate mode is on-destroy: Init, Plan, Gate, Apply", () => {
    expect(phaseNames(props({ name: "app-apply", root: "app" }))).toEqual([
      "Init",
      "Plan",
      "Gate",
      "Apply",
    ]);
  });

  test('gate: "always" builds the same four phases', () => {
    expect(phaseNames(props({ name: "app-apply", root: "app", gate: "always" }))).toEqual([
      "Init",
      "Plan",
      "Gate",
      "Apply",
    ]);
  });

  test('gate: "never" emits no Gate phase, which is what makes the Op runnable locally', () => {
    const op = props({ name: "app-apply", root: "app", gate: "never" });
    expect(phaseNames(op)).toEqual(["Init", "Plan", "Apply"]);
    expect(op.phases.flatMap((p) => p.steps).some(isGate)).toBe(false);
  });

  test("each phase runs the activity it is named for, with the root threaded through", () => {
    const op = props({ name: "app-apply", root: "app", gate: "never" });
    const fns = op.phases.flatMap((p) => p.steps.filter(isActivity)).map((s) => s.fn);
    expect(fns).toEqual(["terraformInit", "terraformPlan", "terraformApply"]);
    for (const step of op.phases.flatMap((p) => p.steps.filter(isActivity))) {
      expect(step.args?.root).toBe("app");
    }
  });

  test("Init and Apply carry longInfra; the gate's show step is fastIdempotent", () => {
    const op = props({ name: "app-apply", root: "app" });
    const byPhase = Object.fromEntries(op.phases.map((p) => [p.name, p.steps.filter(isActivity)]));
    expect(byPhase.Init[0].profile).toBe("longInfra");
    expect(byPhase.Plan[0].profile).toBe("longInfra");
    expect(byPhase.Gate[0].profile).toBe("fastIdempotent");
    expect(byPhase.Apply[0].profile).toBe("longInfra");
  });
});

describe("TerraformApplyOp gate (#2086)", () => {
  test("signal name defaults to approve-<name>", () => {
    const op = props({ name: "prod-apply", root: "app" });
    const gate = op.phases.find((p) => p.name === "Gate")!.steps.find(isGate)!;
    expect(gate.gate).toBe("approve-prod-apply");
  });

  // #2202: `gate` on this config already means the gate MODE, so the gate's
  // name is `gateName` here. `signalName` is read through 0.59.0.
  test("the deprecated `signalName` option still names the gate", () => {
    const op = props({ name: "prod-apply", root: "app", signalName: "approve-terraform" });
    const gate = op.phases.find((p) => p.name === "Gate")!.steps.find(isGate)!;
    expect(gate.gate).toBe("approve-terraform");
  });

  test("an explicit gateName, timeout and description win", () => {
    const op = props({
      name: "prod-apply",
      root: "app",
      gateName: "approve-terraform",
      gateTimeout: "72h",
      gateDescription: "Change window only",
    });
    const gate = op.phases.find((p) => p.name === "Gate")!.steps.find(isGate)!;
    expect(gate).toMatchObject({
      gate: "approve-terraform",
      timeout: "72h",
      description: "Change window only",
    });
  });

  test("the Gate phase reports the plan's destroy count before it waits", () => {
    // GateStep has no condition field, so "on-destroy" cannot branch at build
    // time. The approver is told instead: a `show` of the saved plan runs
    // first and surfaces `destroys` as a run outcome.
    const op = props({ name: "prod-apply", root: "app" });
    const steps = op.phases.find((p) => p.name === "Gate")!.steps;
    const show = steps[0] as ActivityStep;
    expect(show.fn).toBe("terraformShow");
    expect(show.outcomeAttribute).toEqual({ name: "Destroys", from: "destroys" });
    expect(steps[1].kind).toBe("gate");
    expect(isStepOutputRef(show.args?.planFile)).toBe(true);
  });
});

describe("TerraformApplyOp root path outcome (#4482)", () => {
  test("Init publishes the root's workspace path as TerraformRootPath", () => {
    const op = props({ name: "app-apply", root: "app", gate: "never" });
    const init = op.phases.find((p) => p.name === "Init")!.steps[0] as ActivityStep;
    expect(init.fn).toBe("terraformInit");
    expect(init.outcomeAttribute).toEqual({ name: "TerraformRootPath", from: "rootPath" });
  });
});

describe("TerraformApplyOp plan-to-apply reference (#2086)", () => {
  test("Plan surfaces `changed`, and Apply applies that step's own plan file", () => {
    const op = props({ name: "app-apply", root: "app", gate: "never" });
    const plan = op.phases.find((p) => p.name === "Plan")!.steps[0] as ActivityStep;
    const apply = op.phases.find((p) => p.name === "Apply")!.steps[0] as ActivityStep;

    expect(plan.id).toBe("plan");
    expect(plan.outcomeAttribute).toEqual({ name: "Changed", from: "changed" });
    expect(plan.args?.planFile).toBe("chant.tfplan");

    const ref = apply.args?.planFile;
    expect(isStepOutputRef(ref)).toBe(true);
    expect(ref).toMatchObject({ step: "plan", path: "planFile" });
  });

  test("an explicit planFile is what Plan writes and Apply reads back by reference", () => {
    const op = props({ name: "app-apply", root: "app", gate: "never", planFile: "prod.tfplan" });
    const plan = op.phases.find((p) => p.name === "Plan")!.steps[0] as ActivityStep;
    expect(plan.args?.planFile).toBe("prod.tfplan");
  });

  test("upgrade is opt-in on the Init step", () => {
    const withUpgrade = props({ name: "a", root: "app", gate: "never", upgrade: true });
    const without = props({ name: "a", root: "app", gate: "never" });
    expect((withUpgrade.phases[0].steps[0] as ActivityStep).args).toEqual({ root: "app", upgrade: true });
    expect((without.phases[0].steps[0] as ActivityStep).args).toEqual({ root: "app" });
  });
});

describe("TerraformApplyOp compensation — total or refused (#2086)", () => {
  test("compensate: true throws at build time, naming the Op and terraform's lack of rollback", () => {
    expect(() => TerraformApplyOp({ name: "prod-apply", root: "app", compensate: true })).toThrow(
      /TerraformApplyOp "prod-apply".*no automatic rollback/s,
    );
  });

  test("an object without a command is refused the same way", () => {
    expect(() => TerraformApplyOp({ name: "prod-apply", root: "app", compensate: {} })).toThrow(
      /TerraformApplyOp "prod-apply"/,
    );
  });

  test("compensate: false and the default build no onFailure phase", () => {
    expect(props({ name: "a", root: "app", compensate: false }).onFailure).toBeUndefined();
    expect(props({ name: "a", root: "app" }).onFailure).toBeUndefined();
  });

  test("compensate: { command } builds an onFailure Rollback phase running that command", () => {
    const op = props({
      name: "a",
      root: "app",
      compensate: { command: "terraform apply -input=false rollback.tfplan" },
    });
    expect(op.onFailure?.map((p) => p.name)).toEqual(["Rollback"]);
    expect(op.onFailure![0].steps[0]).toMatchObject({
      kind: "activity",
      fn: "shellCmd",
      args: { cmd: "terraform apply -input=false rollback.tfplan" },
    });
  });

  test("compensate: { command, image } runs the rollback in that image (#4015)", () => {
    const image = `hashicorp/terraform:1.9@sha256:${"a".repeat(64)}`;
    const op = props({ name: "a", root: "app", compensate: { command: "terraform apply rollback.tfplan", image } });
    expect(op.onFailure![0].steps[0]).toMatchObject({ fn: "shellCmd", args: { cmd: "terraform apply rollback.tfplan", image } });
  });
});

describe("TerraformApplyOp on the local executor (#2086, gate-as-fact #2119)", () => {
  test("a gated Op stops at the gate and records the pending fact, naming the signal", async () => {
    const op = props({ name: "prod-apply", root: "app" });
    const ran: string[] = [];
    const stub = (fn: string) => [fn, async () => { ran.push(fn); return {}; }] as const;
    const activities = new Map(
      ["terraformInit", "terraformPlan", "terraformShow", "terraformApply"].map(stub),
    );
    const gates = memoryGateLedgerPort();
    const result = await runOpLocally(op, activities, {}, undefined, { gates, now: "2026-09-05T12:00:00.000Z" });

    expect(result.status).toBe("gated");
    expect(result.gate?.op).toBe("prod-apply");
    expect(result.gate?.gate).toBe(op.phases.flatMap((p) => p.steps).find(isGate)?.gate);
    expect(gates.appended).toHaveLength(1);
    // Init, Plan and the pre-gate `show` ran; Apply is behind the gate and did not.
    expect(ran).toEqual(["terraformInit", "terraformPlan", "terraformShow"]);
  });

  test('gate: "never" means there is no gate to stop at', () => {
    expect(isGated(props({ name: "prod-apply", root: "app", gate: "never" }))).toBe(false);
    expect(isGated(props({ name: "prod-apply", root: "app" }))).toBe(true);
  });
});

describe("TerraformApplyOp Op metadata (#2086)", () => {
  test("labels name the root, and no task queue rides on the Op (#2118)", () => {
    const op = props({ name: "app-apply", root: "app" });
    expect(op.name).toBe("app-apply");
    expect(op.labels).toEqual({ Apply: "true", TerraformRoot: "app" });
    expect(op).not.toHaveProperty("taskQueue");
  });
});

// ── Live root (#2106) ────────────────────────────────────────────────────────

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A throwaway project whose one root is live, stock, or live with a policy block, per `policy`. */
function project(policy?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "chant-tf-apply-op-live-"));
  dirs.push(dir);
  mkdirSync(join(dir, "root"), { recursive: true });
  writeFileSync(
    join(dir, "root", "main.tf"),
    [
      "terraform {",
      "  live {",
      '    estate = "fixture-estate"',
      ...(policy ? ["    policy {", `      ${policy}`, "    }"] : []),
      "  }",
      "}",
      "",
      'resource "null_resource" "x" {}',
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(dir, "chant.config.json"),
    JSON.stringify({ terraform: { binary: "choudoufu", roots: { estate: { dir: "./root" } } } }),
  );
  return dir;
}

describe("TerraformApplyOp on a live root (#2106 follow-up)", () => {
  test("the same Init, Plan, Gate, Apply as a stock root, with the plan file paired through", () => {
    const dir = project();
    const op = props({ name: "estate-apply", root: "estate", cwd: dir });
    expect(phaseNames(op)).toEqual(["Init", "Plan", "Gate", "Apply"]);

    const activitySteps = op.phases.flatMap((p) => p.steps.filter(isActivity));
    expect(activitySteps.map((s) => s.fn)).toEqual([
      "terraformInit",
      "terraformPlan",
      "terraformShow",
      "terraformApply",
    ]);

    const plan = op.phases.find((p) => p.name === "Plan")!.steps[0] as ActivityStep;
    expect(plan.args?.planFile).toBe("chant.tfplan");

    // The Apply step names the Plan step's own output, never a literal path:
    // on a live root that reference is the approval artifact itself.
    const apply = op.phases.find((p) => p.name === "Apply")!.steps[0] as ActivityStep;
    expect(isStepOutputRef(apply.args?.planFile)).toBe(true);
    expect(apply.args?.planFile).toMatchObject({ step: "plan", path: "planFile" });
  });

  test("no choudoufuLivePlan step anywhere: the watch and adopt Ops still use it, this one does not", () => {
    const dir = project();
    const op = props({ name: "estate-apply", root: "estate", cwd: dir });
    const fns = op.phases.flatMap((p) => p.steps.filter(isActivity)).map((s) => s.fn);
    expect(fns).not.toContain("choudoufuLivePlan");
  });

  test('gate: "never" drops the Gate phase, leaving Init, Plan, Apply', () => {
    const dir = project();
    const op = props({ name: "estate-apply", root: "estate", cwd: dir, gate: "never" });
    expect(phaseNames(op)).toEqual(["Init", "Plan", "Apply"]);
    expect(op.phases.flatMap((p) => p.steps).some(isGate)).toBe(false);
  });

  test("Plan reports Changed; the Gate's show step reports Destroys off the saved plan", () => {
    const dir = project();
    const op = props({ name: "estate-apply", root: "estate", cwd: dir });
    const plan = op.phases.find((p) => p.name === "Plan")!.steps[0] as ActivityStep;
    expect(plan.outcomeAttribute).toEqual({ name: "Changed", from: "changed" });

    const gateSteps = op.phases.find((p) => p.name === "Gate")!.steps;
    const show = gateSteps[0] as ActivityStep;
    expect(show.fn).toBe("terraformShow");
    expect(show.outcomeAttribute).toEqual({ name: "Destroys", from: "destroys" });
    expect(gateSteps[1].kind).toBe("gate");
  });

  test("the gate description tells the approver what the exit-3 refusal does", () => {
    const dir = project();
    const op = props({ name: "estate-apply", root: "estate", cwd: dir });
    const gateStep = op.phases.find((p) => p.name === "Gate")!.steps.find(isGate)!;
    expect(gateStep.description).toContain("live root");
    expect(gateStep.description).toContain("exit status 3");
    expect(gateStep.description).toContain("choudoufu #878");
  });

  test("a stock root's gate description says nothing about a live re-plan", () => {
    const dir = mkdtempSync(join(tmpdir(), "chant-tf-apply-op-live-"));
    dirs.push(dir);
    mkdirSync(join(dir, "root"), { recursive: true });
    writeFileSync(join(dir, "root", "main.tf"), 'resource "null_resource" "x" {}\n');
    writeFileSync(
      join(dir, "chant.config.json"),
      JSON.stringify({ terraform: { binary: "terraform", roots: { estate: { dir: "./root" } } } }),
    );
    const op = props({ name: "estate-apply", root: "estate", cwd: dir });
    const gateStep = op.phases.find((p) => p.name === "Gate")!.steps.find(isGate)!;
    expect(gateStep.description).not.toContain("exit status 3");
    expect(gateStep.description).not.toContain("live root");
  });

  test("refuses to build when the root's policy sets undeclared_untagged = \"delete\"", () => {
    const dir = project('undeclared_untagged = "delete"');
    expect(() => TerraformApplyOp({ name: "estate-apply", root: "estate", cwd: dir })).toThrow(
      /TerraformApplyOp "estate-apply".*undeclared_untagged = "delete"/s,
    );
  });

  test("builds when undeclared_untagged = \"delete\" carries a scope block inside the policy", () => {
    const dir = project('undeclared_untagged = "delete"\n      scope {\n        services = ["ec2"]\n      }');
    expect(() => TerraformApplyOp({ name: "estate-apply", root: "estate", cwd: dir })).not.toThrow();
  });

  const withLiveBody = (liveBody: string): string => {
    const dir = project();
    writeFileSync(
      join(dir, "root", "main.tf"),
      ["terraform {", "  live {", '    estate = "fixture-estate"', liveBody, "  }", "}", "", 'resource "null_resource" "x" {}', ""].join("\n"),
    );
    return dir;
  };
  const refuses = (dir: string): void =>
    expect(() => TerraformApplyOp({ name: "estate-apply", root: "estate", cwd: dir })).toThrow(/undeclared_untagged = "delete"/);

  test("refuses an empty scope block and empty lists, as TF027 does", () => {
    refuses(project('undeclared_untagged = "delete"\n      scope {}'));
    refuses(project('undeclared_untagged = "delete"\n      scope {\n        services = []\n        regions = []\n      }'));
  });

  test("refuses a scope block beside the policy block, as TF027 does", () => {
    refuses(withLiveBody('    policy {\n      undeclared_untagged = "delete"\n    }\n    scope {\n      services = ["ec2"]\n    }'));
  });

  test("refuses a commented-out scope block, as TF027 does", () => {
    refuses(project('undeclared_untagged = "delete"\n      # scope {\n      #   services = ["ec2"]\n      # }'));
    refuses(project('undeclared_untagged = "delete"\n      /* scope {\n        services = ["ec2"]\n      } */'));
  });

  test("refuses two scope blocks in the policy, as TF027 does", () => {
    refuses(project('undeclared_untagged = "delete"\n      scope {}\n      scope {\n        services = ["ec2"]\n      }'));
    refuses(project('undeclared_untagged = "delete"\n      scope {\n        services = ["ec2"]\n      }\n      scope {}'));
  });

  test("refuses a scope whose lists hold only empty strings, as TF027 does", () => {
    refuses(project('undeclared_untagged = "delete"\n      scope {\n        services = [""]\n      }'));
  });

  test("builds fine when the root's policy sets undeclared_untagged to something else", () => {
    const dir = project('undeclared_untagged = "report"');
    expect(() => TerraformApplyOp({ name: "estate-apply", root: "estate", cwd: dir })).not.toThrow();
  });

  test("a choudoufu root with no declared estate builds the same phases and skips the policy read", () => {
    const dir = mkdtempSync(join(tmpdir(), "chant-tf-apply-op-live-"));
    dirs.push(dir);
    mkdirSync(join(dir, "root"), { recursive: true });
    writeFileSync(join(dir, "root", "main.tf"), 'resource "null_resource" "x" {}\n');
    writeFileSync(
      join(dir, "chant.config.json"),
      JSON.stringify({ terraform: { binary: "choudoufu", roots: { estate: { dir: "./root" } } } }),
    );

    const op = props({ name: "estate-apply", root: "estate", cwd: dir, gate: "never" });
    const fns = op.phases.flatMap((p) => p.steps.filter(isActivity)).map((s) => s.fn);
    expect(fns).toEqual(["terraformInit", "terraformPlan", "terraformApply"]);
  });
});

/**
 * #2300 — the gate binds the plan. The Plan step publishes `planDigest` and
 * the Gate step references it, so the resolution `chant approve` writes names
 * the plan it approves. Before this, INTENTIUS/choudoufu#1026 approved,
 * renamed a resource in the root, re-ran, and watched the apply proceed.
 */
describe("TerraformApplyOp binds the gate to the plan (#2300)", () => {
  test("the gate step references the Plan step's own digest", () => {
    const op = props({ name: "app-apply", root: "app" });
    const gate = op.phases.find((p) => p.name === "Gate")!.steps.find(isGate)!;
    expect(isStepOutputRef(gate.plan)).toBe(true);
    expect(gate.plan).toMatchObject({ step: "plan", path: "planDigest" });
  });

  test("a run records the plan on the pending fact it leaves behind", async () => {
    const op = props({ name: "prod-apply", root: "app" });
    const digest = `sha256:${"c".repeat(64)}`;
    const activities = new Map<string, (args: Record<string, unknown>) => Promise<unknown>>([
      ["terraformInit", async () => ({})],
      ["terraformPlan", async () => ({ planFile: "chant.tfplan", planDigest: digest })],
      ["terraformShow", async () => ({})],
      ["terraformApply", async () => ({})],
    ]);
    const gates = memoryGateLedgerPort();
    const result = await runOpLocally(op, activities, {}, undefined, { gates, now: "2026-09-09T12:00:00.000Z" });

    expect(result.status).toBe("gated");
    expect(result.gate?.planDigest).toBe(digest);
    expect(gates.appended[0].planDigest).toBe(digest);
  });
});
