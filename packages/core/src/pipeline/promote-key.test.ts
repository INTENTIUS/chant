/**
 * The pipeline's `promote` key (#5677): how it checks, the first stage taken
 * from its cut, the generated jobs, and the pull request binding, whose
 * approval has to cover each wave's plan in the target environment.
 */
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, test } from "vitest";
import { composeChangeSet, type ChangeSetDocument, type ChangeSetMember } from "../change-set";
import type { GateResolutionRecord } from "../lifecycle/gate-ledger";
import { memoryPromotionLogPort } from "../lifecycle/promotion-log";
import { memoryGateLedgerPort } from "../op/gate";
import { PRODUCT_CONTRACT } from "../product/contract";
import { runOpWave, type OpWaveExec } from "../op/op-waves-run";
import { generatePipeline } from "./generate";
import { pipelineFromConfig } from "./product";
import { pipelinePromoteSource } from "./promote";
import { asPipelineSpec, pipelineSpecProblems, PROMOTE_APPROVAL_DEFAULT, PROMOTE_APPROVALS, promoteApprovalOf, type PipelineDeclaration } from "./spec";
import { promotionPlanDigest, runStageWaves, stageRunSpec } from "./stage-waves";
import { stageWavesSpec } from "./stages";

const declaration = (over: Partial<PipelineDeclaration> = {}): PipelineDeclaration => ({
  name: "estate",
  defaults: { op: "estate", step: { kind: "terraform-apply", root: "{target}" } },
  stages: [
    { name: "dev", waves: [{ name: "dev", runs: [{ target: "dev/net" }] }] },
    { name: "prod", waves: [{ name: "prod", runs: [{ target: "prod/net" }] }] },
  ],
  ...over,
});

describe("the promote key", () => {
  test("it checks its values, and needs the step the waves apply through", () => {
    expect(pipelineSpecProblems(declaration({ promote: { through: "waves", first: true, approval: "per-wave" } }))).toEqual([]);
    expect(pipelineSpecProblems(declaration({ promote: { through: "components" } as never })).join()).toContain("promote.through is waves");
    expect(pipelineSpecProblems(declaration({ promote: { approval: "both" } as never })).join()).toContain("promote.approval is per-wave, pull-request, promotion");
    expect(pipelineSpecProblems(declaration({ promote: { gate: true } as never })).join()).toContain('promote has an unknown key "gate"');
    expect(pipelineSpecProblems(declaration({ defaults: { op: "estate" }, promote: { through: "waves" } })).join()).toContain("needs defaults.step");
    expect(pipelineSpecProblems(declaration({ promote: { approval: "pull-request" } })).join()).toContain("defaults.approvals.pullRequest");
  });

  test("one approval of the promotion is refused where a wave asks more than an approval", () => {
    const promote = { approval: "promotion" as const };
    const step = declaration().defaults!;
    expect(pipelineSpecProblems(declaration({ promote, defaults: { ...step, point: "go" } })).join()).toContain("decision point");
    expect(pipelineSpecProblems(declaration({ promote, defaults: { ...step, approvals: { involved: { exclude: true } } } as never })).join()).toContain("approvals.involved");
    const rest = declaration({ promote });
    rest.stages[1]!.waves[0] = { name: "prod", runs: [], discover: true, rest: true };
    expect(pipelineSpecProblems(rest).join()).toContain("rest");
  });

  test("an approval covers one wave's plan while the pipeline names no binding, as the contract says", () => {
    expect(PROMOTE_APPROVAL_DEFAULT).toBe("per-wave");
    expect(promoteApprovalOf(declaration())).toBe("per-wave");
    expect(promoteApprovalOf(declaration({ promote: { through: "waves" } }))).toBe("per-wave");
    for (const approval of PROMOTE_APPROVALS) expect(promoteApprovalOf(declaration({ promote: { approval } }))).toBe(approval);
    expect(PRODUCT_CONTRACT.find((c) => c.id === "stage.approval coverage")!.default).toEqual({ value: "per-wave" });
  });

  test("a product's config carries it into the declaration", () => {
    const made = pipelineFromConfig({ name: "estate", promotion: ["dev", "prod"], waves: Object.fromEntries(declaration().stages.map((s) => [s.name, s.waves])), defaults: declaration().defaults!, promote: { through: "waves", first: true } });
    expect(made.promote).toEqual({ through: "waves", first: true });
  });
});

describe("the first stage under promote.first", () => {
  const spec = asPipelineSpec(declaration({ promote: { through: "waves", first: true } }));

  test("it takes a release from its cut, and only from there", () => {
    expect(pipelinePromoteSource({ spec, to: "dev", now: new Date() })).toEqual({ from: "dev", skipped: [], first: true });
    expect(pipelinePromoteSource({ spec, to: "dev", from: "prod", now: new Date() })).toMatchObject({ exitCode: 1, code: "pipeline-from-not-upstream" });
    expect(pipelinePromoteSource({ spec: asPipelineSpec(declaration()), to: "dev", now: new Date() })).toMatchObject({ code: "promote-no-previous-environment" });
  });

  test("its waves cut no release, since the release is cut before it applies", () => {
    expect(stageWavesSpec(spec, "dev").waves[0]!.hooks).toBeUndefined();
    expect(stageWavesSpec(asPipelineSpec(declaration()), "dev").waves[0]!.hooks?.after?.apply?.[0]?.name).toBe("release-cut");
  });

  test("each stage has a promote job and the merge has no waves workflow", async () => {
    const seen: string[][] = [];
    const plugin = {
      generateOpWavesPipeline: () => ({ files: [{ name: "waves.yml", yaml: "" }], jobs: [] }),
      generatePipelinePromote: (input: { stages: { name: string }[] }) => {
        seen.push(input.stages.map((s) => s.name));
        return [{ name: "promote.yml", yaml: "" }];
      },
      generatePipelineReleaseCut: () => [{ name: "release.yml", yaml: "" }],
    } as never;
    expect((await generatePipeline(spec, "github", {}, plugin)).files?.map((f) => f.name)).toEqual(["release.yml", "promote.yml"]);
    expect((await generatePipeline(asPipelineSpec(declaration()), "github", {}, plugin)).files?.map((f) => f.name)).toEqual(["waves.yml", "promote.yml"]);
    expect(seen).toEqual([["dev", "prod"], ["prod"]]);
  });
});

describe("the pull request's approval of a promotion", () => {
  const digest = (n: string) => `sha256:${n.repeat(64)}`;
  const member = (planDigest: string): ChangeSetMember => ({ member: "prod/net", lexicon: "terraform", planner: "terraform", status: "planned", planDigest, holes: [] }) as ChangeSetMember;
  const creates = (...addresses: string[]) => addresses.map((address) => ({ member: "prod/net", address, type: "aws_vpc", action: "create", attributes: [] })) as unknown as ChangeSetDocument["entries"];
  const approved = composeChangeSet([{ member: member(digest("a")), entries: creates("aws_vpc.main") }]);
  const moved = composeChangeSet([{ member: member(digest("c")), entries: creates("aws_vpc.main", "aws_vpc.other") }]);
  const spec = asPipelineSpec(
    declaration({
      // The plan commands stand in for the step, whose plans carry the same change set.
      defaults: { ...declaration().defaults, approvals: { pullRequest: { gate: "up" } } },
      promote: { through: "waves", approval: "pull-request" },
    }),
  );
  const approval = { version: 1, kind: "resolution", op: "estate", gate: "up", resolvedBy: "github:alice", timestamp: "2026-12-20T01:00:00Z", planDigest: approved.digest, changeSet: approved.digest } as unknown as GateResolutionRecord;

  const promote = async (plans: ChangeSetDocument, resolutions: GateResolutionRecord[]) => {
    const cwd = mkdtempSync(join(tmpdir(), "promote-pr-"));
    const log = memoryPromotionLogPort();
    const { CapabilityRegistry } = await import("../components/capability");
    const ran: string[] = [];
    const capabilities = new CapabilityRegistry().register({
      kind: "terraform-apply",
      async plan() {
        return { member: "prod/net", planDigest: plans.members[0]!.planDigest!, artifact: {}, changeSet: { member: plans.members[0]!, entries: plans.entries } };
      },
      async run() {
        ran.push("prod/net");
        return {};
      },
    } as never);
    const exec: OpWaveExec = () => 0;
    const got = await runStageWaves({
      spec,
      stage: "prod",
      base: "HEAD",
      cwd,
      release: { releaseDigest: digest("e") },
      promotions: log,
      run: runOpWave,
      options: {
        capabilities,
        exec,
        gates: memoryGateLedgerPort({ resolutions }),
        releases: { record: async () => [] },
        changeSets: async (d: string) => (d === approved.digest ? approved : undefined),
        show: () => ({ sha: "b".repeat(40), text: JSON.stringify(stageRunSpec(spec, "prod")) }),
        lockGrain: "target",
        log: () => {},
      } as never,
    });
    return { got, ran, log };
  };

  test("plans it covers apply under it, read from the pipeline's op", async () => {
    const { got, ran, log } = await promote(approved, [approval]);
    expect(got.exitCode).toBe(0);
    expect(got.waves[0]!.result.decision).toMatchObject({ via: "pull-request", coveredBy: { digest: approved.digest } });
    expect(ran).toEqual(["prod/net"]);
    expect(log.lines).toMatchObject([{ kind: "wave", stage: "prod", releaseDigest: digest("e"), wave: 1 }]);
  });

  test("plans it no longer covers stop with exit 4", async () => {
    const { got, ran } = await promote(moved, [approval]);
    expect(got.exitCode).toBe(4);
    expect(got.waves[0]!.result.decision).toMatchObject({ status: "refused", refused: { reason: "moved", message: expect.stringContaining(approved.digest) } });
    expect(ran).toEqual([]);
  });

  test("with no approval of the pull request the wave waits", async () => {
    expect((await promote(moved, [])).got.exitCode).toBe(3);
  });
});

test("a promotion's digest names the pipeline, the stage, the release and each wave's plans", () => {
  const base = { op: "estate", stage: "prod", releaseDigest: "sha256:r", waves: [{ name: "net", digest: "sha256:1" }, { name: "app", digest: "sha256:2" }] };
  const of = promotionPlanDigest(base);
  expect(promotionPlanDigest(structuredClone(base))).toBe(of);
  for (const other of [{ ...base, stage: "dev" }, { ...base, releaseDigest: "sha256:s" }, { ...base, waves: [...base.waves].reverse() }, { ...base, waves: base.waves.slice(1) }]) expect(promotionPlanDigest(other)).not.toBe(of);
});
