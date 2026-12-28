import { describe, expect, test } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { assertOpWavesSpec, type OpWavesSpec } from "./op-waves";
import { recordOpWaveHeadPlans, runOpWave, type OpWaveExec, type OpWaveShowAtBase } from "./op-waves-run";
import { approvalStatusOf } from "./approval-status";
import type { HeadPlans } from "../lifecycle/wave-plans";
import { memoryGateLedgerPort, type GateLedgerPort } from "./gate";
import { composeChangeSet, type ChangeSetDocument, type ChangeSetMember } from "../change-set";
import type { GateResolutionRecord } from "../lifecycle/gate-ledger";
import { productWavesSpec } from "../components/product-pipeline";

// The pull request's approval as an op-waves approval source (#4550, ruling B):
// plywood's preset applies every wave its approved change set covers, and a wave
// whose plan moved waits at its own gate.

const digest = (n: string) => `sha256:${n.repeat(64)}`;
const member = (name: string, planDigest: string): ChangeSetMember =>
  ({ member: name, lexicon: "pulumi", planner: "pulumi", status: "planned", planDigest, holes: [] }) as ChangeSetMember;
const doc = (planDigest: string, entries: ChangeSetDocument["entries"] = []): ChangeSetDocument => composeChangeSet([{ member: member("shop-dev", planDigest), entries }]);
/** A plan that does more than the approved one: a new digest planning the same entries is still covered (planCoveredBy). */
const movedDoc = (planDigest: string): ChangeSetDocument =>
  doc(planDigest, [{ member: "shop-dev", lexicon: "pulumi", planner: "pulumi", address: "urn:shop-dev::bucket", type: "aws:s3/bucket:Bucket", action: "create", attributes: [] }] as unknown as ChangeSetDocument["entries"]);

const plywood = { product: "plywood", op: "pulumi-up", prGate: "up", gateName: "wave-{k}", approval: "pull-request" as const };
const spec: OpWavesSpec = productWavesSpec(
  {
    name: "waves",
    op: "pulumi-up",
    planWave: ["tool", "plan-wave", "{runs}", "{plans}"],
    applyWave: ["tool", "apply-wave", "{runs}", "{plans}"],
    waves: [{ name: "dev", runs: [{ target: "shop-dev" }] }],
  },
  plywood,
);

function harness(waveDoc: ChangeSetDocument) {
  const cwd = mkdtempSync(join(tmpdir(), "op-waves-pr-"));
  const exec: OpWaveExec = (argv, dir) => {
    if (argv[1] === "plan-wave") writeFileSync(join(dir, argv[3]!), JSON.stringify({ runs: [{ target: "shop-dev", planDigest: waveDoc.members[0]!.planDigest }], changeSet: waveDoc }));
    return 0;
  };
  const show: OpWaveShowAtBase = () => ({ sha: "b".repeat(40), text: JSON.stringify(spec) });
  return { cwd, exec, show, done: () => rmSync(cwd, { recursive: true, force: true }) };
}

const approval = (approved: ChangeSetDocument): GateResolutionRecord =>
  ({ version: 1, kind: "resolution", op: "pulumi-up", gate: "up", resolvedBy: "github:alice", timestamp: "2026-10-27T01:00:00Z", planDigest: approved.digest, changeSet: approved.digest }) as unknown as GateResolutionRecord;

const run = (h: ReturnType<typeof harness>, gates: GateLedgerPort, stored: ChangeSetDocument[]) =>
  runOpWave({
    spec,
    specFile: ".chant/op-waves/pulumi-up.spec.json",
    wave: 1,
    cwd: h.cwd,
    exec: h.exec,
    show: h.show,
    gates,
    now: "2026-10-27T02:00:00Z",
    changeSets: async (d) => stored.find((x) => x.digest === d),
    log: () => undefined,
  });

describe("the pull request's approval as an op-waves approval source (#4550)", () => {
  test("the words name the op, the wave gates and the pull request's gate", () => {
    expect(() => assertOpWavesSpec(spec)).not.toThrow();
    expect(spec.name).toBe("pulumi-up");
    expect(spec.gateName).toBe("wave-{k}");
    expect(spec.waves[0]!.approval).toBe("pull-request");
    expect(spec.approvals?.pullRequest).toEqual({ gate: "up" });
  });

  test("a wave whose plans the approved change set covers applies under it", async () => {
    const approved = doc(digest("a"));
    const h = harness(approved);
    try {
      const result = await run(h, memoryGateLedgerPort({ resolutions: [approval(approved)] }), [approved]);
      expect(result.exitCode).toBe(0);
      expect(result.decision).toMatchObject({ status: "approved", via: "pull-request", gate: "wave-1", coveredBy: { digest: approved.digest } });
    } finally {
      h.done();
    }
  });

  test("a wave whose plan moved waits at its own gate", async () => {
    const approved = doc(digest("a"));
    const moved = movedDoc(digest("c"));
    const h = harness(moved);
    try {
      const result = await run(h, memoryGateLedgerPort({ resolutions: [approval(approved)] }), [approved]);
      expect(result.exitCode).toBe(3);
      expect(result.decision?.status).toBe("waiting");
      expect(result.decision?.gate).toBe("wave-1");
      expect(result.decision?.coveredBy?.reason).toBeTruthy();
    } finally {
      h.done();
    }
  });

  test("with no approval at the pull request's gate the wave waits", async () => {
    const h = harness(doc(digest("a")));
    try {
      const result = await run(h, memoryGateLedgerPort(), []);
      expect(result.exitCode).toBe(3);
      expect(result.decision?.coveredBy?.reason).toMatch(/no approval stands at up/);
    } finally {
      h.done();
    }
  });
});

describe("who counts in the pull request's approval", () => {
  const approved = doc(digest("a"));
  const by = (who: string, at = "2026-10-27T01:00:00Z"): GateResolutionRecord => ({ ...approval(approved), resolvedBy: who, timestamp: at }) as GateResolutionRecord;
  const reviews = { mergedReview: async () => ({ pr: 7, head: "c".repeat(40), author: "github:alice", approvers: [], refused: [] }) };
  const runWith = async (approvals: Record<string, unknown>, resolutions: GateResolutionRecord[], commits: { sha: string; message: string }[] = []) => {
    const h = harness(approved);
    const ruled = { ...spec, approvals: { ...spec.approvals, ...approvals } } as OpWavesSpec;
    const lines: string[] = [];
    try {
      const result = await runOpWave({
        spec: ruled,
        specFile: ".chant/op-waves/pulumi-up.spec.json",
        wave: 1,
        cwd: h.cwd,
        exec: h.exec,
        show: () => ({ sha: "b".repeat(40), text: JSON.stringify(ruled) }),
        gates: memoryGateLedgerPort({ resolutions }),
        now: "2026-10-27T02:00:00Z",
        changeSets: async (d) => (d === approved.digest ? approved : undefined),
        head: "d".repeat(40),
        reviews: reviews as never,
        trust: () => ({ signers: [], roles: {} }) as never,
        commits: () => commits,
        log: (l) => void lines.push(l),
      });
      return { result, log: lines.join("\n") };
    } finally {
      h.done();
    }
  };

  test("an approval by the change's author, by someone who asked for a commit or by the agent does not count with involved.exclude", async () => {
    const involved = { involved: { agents: ["tg-bot"], exclude: true } };
    const own = await runWith(involved, [by("github:alice")]);
    expect(own.result.exitCode).toBe(3);
    expect(own.result.decision).toMatchObject({ status: "waiting", gate: "wave-1" });
    expect(own.log).toMatch(/github:alice wrote the change, so github:alice's approval does not count/);
    const asked = await runWith(involved, [by("github:carol")], [{ sha: "e".repeat(40), message: "fix\n\nRequested-by: carol\n" }]);
    expect(asked.result.exitCode).toBe(3);
    const other = await runWith(involved, [by("github:bob"), by("github:alice", "2026-10-27T01:30:00Z")]);
    expect(other.result.exitCode).toBe(0);
    expect(other.result.decision).toMatchObject({ status: "approved", via: "pull-request", approvedBy: "github:bob", coveredBy: { digest: approved.digest } });
  });

  test("a rule of two approvers takes two people's approvals of the pull request's plans", async () => {
    const quorum = { quorum: [{ targets: ["shop-*"], count: 2 }] };
    const one = await runWith(quorum, [by("github:bob"), by("github:bob", "2026-10-27T01:10:00Z")]);
    expect(one.result.exitCode).toBe(3);
    expect(one.result.decision?.coveredBy?.reason).toMatch(/approval rules/);
    const two = await runWith(quorum, [by("github:bob"), by("github:carol", "2026-10-27T01:10:00Z")]);
    expect(two.result.exitCode).toBe(0);
    expect(two.result.decision).toMatchObject({ via: "pull-request", approvedBy: "github:bob, github:carol" });
  });

  test("with involved.exclude and an author the forge does not name, the pull request's approval does not count", async () => {
    const read = reviews.mergedReview;
    reviews.mergedReview = async () => { throw new Error("403"); };
    try {
      const r = await runWith({ involved: { exclude: true } }, [by("github:bob")]);
      expect(r.result.exitCode).toBe(3);
      expect(r.result.decision?.coveredBy?.reason).toMatch(/the change's author is not known/);
    } finally {
      reviews.mergedReview = read;
    }
  });

  test("a role nobody proved keeps the wave waiting", async () => {
    const role = await runWith({ quorum: [{ targets: ["*"], count: 1, roles: ["platform"] }] }, [by("github:bob")]);
    expect(role.result.exitCode).toBe(3);
  });

  test("the approval status before the merge counts the same people", async () => {
    const statusOf = (approvals: Record<string, unknown>, resolutions: GateResolutionRecord[]) => {
      const ruled = { ...spec, approvals: { ...spec.approvals, ...approvals } } as OpWavesSpec;
      return approvalStatusOf({
        spec: ruled,
        specFile: ".chant/op-waves/pulumi-up.spec.json",
        forge: { kind: "github", prApproved: async () => { throw new Error("unused"); }, authors: async () => ["alice"] } as never,
        pr: 7,
        head: "c".repeat(40),
        base: "b".repeat(40),
        show: () => ({ sha: "b".repeat(40), text: JSON.stringify(ruled) }),
        readPlans: async () => ({ version: 1, name: "pulumi-up", head: "c".repeat(40), recordedAt: "t", waves: [{ wave: 1, name: "dev", digest: "x", changes: true, changeSet: approved.digest }] }) as unknown as HeadPlans,
        readResolutions: async (op) => (op === "pr-7" ? resolutions : []),
        changeSets: async (d) => (d === approved.digest ? approved : undefined),
        trust: () => ({ signers: [], roles: {} }) as never,
        commits: () => [],
        principal: (login) => (login.includes(":") ? login : `github:${login}`),
      });
    };
    const involved = { involved: { exclude: true } };
    expect(await statusOf(involved, [by("github:alice")])).toMatchObject({ state: "pending" });
    expect(await statusOf(involved, [by("github:bob")])).toMatchObject({ state: "success", approvers: ["github:bob"] });
    expect(await statusOf({ quorum: [{ targets: ["*"], count: 2 }] }, [by("github:bob")])).toMatchObject({ state: "pending", description: expect.stringMatching(/1 of 2/) });
  });
});

describe("planWave and applyWave run by the caller (#4588)", () => {
  test("waveExec runs both steps in process, and exec runs neither", async () => {
    const approved = doc(digest("a"));
    const h = harness(approved);
    const calls: string[] = [];
    try {
      const result = await runOpWave({
        spec,
        specFile: ".chant/op-waves/pulumi-up.spec.json",
        wave: 1,
        cwd: h.cwd,
        exec: () => {
          throw new Error("the steps must not spawn");
        },
        waveExec: async (argv, dir) => {
          calls.push(argv[1]!);
          return h.exec(argv, dir);
        },
        show: h.show,
        gates: memoryGateLedgerPort({ resolutions: [approval(approved)] }),
        now: "2026-10-27T02:00:00Z",
        changeSets: async (d) => (d === approved.digest ? approved : undefined),
        log: () => undefined,
      });
      expect(result.exitCode).toBe(0);
      expect(calls).toEqual(["plan-wave", "apply-wave"]);
      expect(result.applied).toEqual(["shop-dev"]);
    } finally {
      h.done();
    }
  });
});

describe("the approval status of a pull-request wave before merge (#4630, 2026-10-28 ruling)", () => {
  const HEAD = "c".repeat(40);
  const forge = { kind: "github" as const, async prApproved() { throw new Error("a pull-request wave reads no review"); } };

  async function recorded(waveDoc: ChangeSetDocument): Promise<{ plans: HeadPlans; stored: ChangeSetDocument[] }> {
    const h = harness(waveDoc);
    const stored: ChangeSetDocument[] = [];
    try {
      const plans = await recordOpWaveHeadPlans({ spec, cwd: h.cwd, exec: h.exec, head: HEAD, now: "t", write: async () => {}, storeChangeSet: async (d) => void stored.push(d) });
      return { plans, stored };
    } finally {
      h.done();
    }
  }

  const statusOf = (plans: HeadPlans, stored: ChangeSetDocument[], resolutions: Record<string, GateResolutionRecord[]>) =>
    approvalStatusOf({
      spec,
      specFile: ".chant/op-waves/pulumi-up.spec.json",
      forge,
      pr: 7,
      head: HEAD,
      base: "b".repeat(40),
      show: () => ({ sha: "b".repeat(40), text: JSON.stringify(spec) }),
      readPlans: async () => plans,
      readResolutions: async (op) => resolutions[op] ?? [],
      changeSets: async (d) => stored.find((x) => x.digest === d),
    });

  test("--record-plans keeps the wave's change set and stores it", async () => {
    const waveDoc = doc(digest("a"));
    const { plans, stored } = await recorded(waveDoc);
    expect(plans.waves[0]).toMatchObject({ wave: 1, changeSet: waveDoc.digest });
    expect(stored.map((d) => d.digest)).toEqual([waveDoc.digest]);
  });

  test("pending with no approval at the pull request's gate, success once the pull request's approval covers the wave", async () => {
    const approved = doc(digest("a"));
    const { plans, stored } = await recorded(approved);
    expect(await statusOf(plans, stored, {})).toMatchObject({ state: "pending", waits: [1], description: expect.stringContaining("gate up has no approval") });
    // The product's approve line records on the pull request's op.
    const onPr = { ...approval(approved), op: "pr-7" } as GateResolutionRecord;
    expect(await statusOf(plans, stored, { "pr-7": [onPr] })).toMatchObject({ state: "success", waits: [1], approvers: ["github:alice"] });
    // The spec's op, which the merged wave reads, counts as well.
    expect(await statusOf(plans, stored, { "pulumi-up": [approval(approved)] })).toMatchObject({ state: "success" });
  });

  test("an approval of another plan does not cover the head's, and a record with no change set is pending", async () => {
    const other = doc(digest("d"));
    const { plans, stored } = await recorded(movedDoc(digest("c")));
    const status = await statusOf(plans, [...stored, other], { "pr-7": [approval(other)] });
    expect(status.state).toBe("pending");
    const bare: HeadPlans = { ...plans, waves: plans.waves.map(({ changeSet: _c, ...w }) => w) };
    expect(await statusOf(bare, stored, {})).toMatchObject({ state: "pending", description: expect.stringContaining("carry no change set") });
  });

  test("a wave whose gate does not hold the head's plan is success without an approval", async () => {
    const never = { ...spec, waves: spec.waves.map((w) => ({ ...w, gate: "never" as const })) };
    const { plans, stored } = await recorded(doc(digest("a")));
    const status = await approvalStatusOf({
      spec: never,
      specFile: ".chant/op-waves/pulumi-up.spec.json",
      forge,
      pr: 7,
      head: HEAD,
      base: "b".repeat(40),
      show: () => ({ sha: "b".repeat(40), text: JSON.stringify(never) }),
      readPlans: async () => plans,
      readResolutions: async () => [],
      changeSets: async (d) => stored.find((x) => x.digest === d),
    });
    expect(status).toMatchObject({ state: "success", waits: [] });
  });
});
