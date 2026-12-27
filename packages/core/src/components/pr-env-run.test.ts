/**
 * Running a pull request's environment over an adapter (#4330): the gate,
 * the records, the ownership check and the sweep come from chant, and the
 * plan, apply and teardown from the adapter, as terragucci supplies them for
 * Terraform roots under suffixed state keys. Test values only.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { ObservationLexicon, TeardownCandidate } from "../lexicon";
import { resolvePrEnvCloudIdentity } from "../ci-identity";
import {
  PR_ENV_TEARDOWN_ENV,
  commandTeardownAdapter,
  prEnvCheck,
  prEnvDown,
  prEnvHeadApproval,
  prEnvHeadApprovalDigest,
  prEnvSweep,
  prEnvUp,
  readTeardownEnumeration,
  type PrEnvAdapter,
  type PrEnvApproval,
  type PrEnvPorts,
} from "./pr-env-run";
import { handedPrEnvReport, livePrEnvironments, prEnvironmentSite, prEnvStatusState, renderPrEnvNote, type PrEnvRecord, type PrEnvReport, type PrEnvTeardownAdapter } from "./pr-environment";

const HEAD = "b".repeat(40);
const NOW = new Date("2026-10-23T10:00:00.000Z");

/** In-memory ports: the records, a gate that answers as told, and what was published. */
function ports(approval: PrEnvApproval = { status: "pending" }, records: PrEnvRecord[] = [], state?: Record<number, "open" | "closed" | "merged">): PrEnvPorts & { records: PrEnvRecord[]; published: PrEnvReport[]; asked: string[] } {
  const published: PrEnvReport[] = [];
  const asked: string[] = [];
  return {
    records,
    published,
    asked,
    async readRecords() {
      return [...records];
    },
    async appendRecord(r) {
      records.push(r);
    },
    async decideGate(input) {
      asked.push(`${input.op} ${input.gate} ${input.digest}`);
      return approval;
    },
    async publish(r) {
      published.push(r);
    },
    ...(state ? { pullRequestState: async (pr: number) => state[pr] ?? "open" } : {}),
  };
}

/** A Terraform-like adapter: two roots, each copied under a state key suffixed -pr-<n>. */
function roots(opts: { changes?: number; failPlan?: boolean } = {}): PrEnvAdapter & { applied: string[] } {
  const applied: string[] = [];
  const changes = opts.changes ?? 2;
  return {
    applied,
    async plan(target) {
      return {
        digest: "sha256:set",
        empty: changes === 0,
        ...(opts.failPlan ? { failed: true, message: "network: plan failed" } : {}),
        rows: ["network", "app"].map((root) => ({ component: root, status: "planned", create: changes, update: 0, replace: 0, delete: 0, location: `s3://state-test/${root}/terraform-${target.env}.tfstate` })),
      };
    },
    async apply(target, { planned }) {
      applied.push(...planned.rows.map((r) => r.component));
      return {
        status: "applied",
        rows: planned.rows.map((r) => ({ ...r, status: "applied" })),
        locations: Object.fromEntries(planned.rows.map((r) => [r.component, r.location!])),
      };
    },
  };
}

const UP = { pr: 7, head: HEAD, template: "staging", ttl: "72h", stack: "shop", now: () => NOW };

describe("up", () => {
  test("a non-empty plan waits for an approval of its digest and applies nothing", async () => {
    const p = ports();
    const adapter = roots();
    const r = await prEnvUp({ ...UP, adapter, ports: p });
    expect(r.exit).toBe(3);
    expect(r.report.status).toBe("waiting");
    expect(p.asked).toEqual(["pr-7 pr-env sha256:set"]);
    expect(adapter.applied).toEqual([]);
    expect(p.records).toEqual([]);
    expect(renderPrEnvNote(r.report)).toContain("chant approve pr-7 pr-env --plan sha256:set");
  });

  test("an approved plan applies, and the record keeps each root's location for the teardown", async () => {
    const p = ports({ status: "approved", approvedBy: ["reviewer"] });
    const r = await prEnvUp({ ...UP, adapter: roots(), ports: p, actor: "octo" });
    expect(r.exit).toBe(0);
    expect(r.record).toMatchObject({ kind: "up", env: "pr-7", marker: { stack: "shop", env: "pr-7" }, components: ["network", "app"], approvedBy: ["reviewer"], expiresAt: "2026-10-26T10:00:00.000Z", releaseTarget: false });
    expect(livePrEnvironments(p.records).get("pr-7")?.locations).toEqual({ network: "s3://state-test/network/terraform-pr-7.tfstate", app: "s3://state-test/app/terraform-pr-7.tfstate" });
    expect(p.published.map((x) => x.status)).toEqual(["applied"]);
    expect(renderPrEnvNote(r.report)).toContain("s3://state-test/app/terraform-pr-7.tfstate");
  });

  test("an approval that names the head is asked for by a digest of the head and the plan, which the note prints", async () => {
    const p = ports();
    const r = await prEnvUp({ ...UP, approval: "head", adapter: roots(), ports: p });
    const named = prEnvHeadApprovalDigest(HEAD, "sha256:set");
    expect(p.asked).toEqual([`pr-7 pr-env ${named}`]);
    expect(r.report).toMatchObject({ status: "waiting", digest: "sha256:set", approvalDigest: named });
    expect(renderPrEnvNote(r.report)).toContain(`chant approve pr-7 pr-env --plan ${named} `);
    // The post job checks the report as data and keeps the digest the note prints.
    const handed = handedPrEnvReport(JSON.parse(JSON.stringify(r.report)), { pr: 7, head: HEAD });
    expect("report" in handed && handed.report.approvalDigest).toBe(named);
  });

  test("the plan's own digest approves nothing under it, and neither does the approval of another head with the same plan", async () => {
    for (const standing of ["sha256:set", prEnvHeadApprovalDigest("c".repeat(40), "sha256:set")]) {
      const p = { ...ports(), decideGate: async (i: { digest: string }): Promise<PrEnvApproval> => ({ status: i.digest === standing ? "approved" : "changed" }) };
      const adapter = roots();
      expect((await prEnvUp({ ...UP, approval: "head", adapter, ports: p })).report.status).toBe("changed");
      expect(adapter.applied).toEqual([]);
    }
  });

  test("a plan job and an apply job share one approval: the plan job applies nothing, and the apply job asks before it runs the change", async () => {
    const named = prEnvHeadApprovalDigest(HEAD, "sha256:set");
    const p = { ...ports(), decideGate: async (i: { op: string; digest: string }): Promise<PrEnvApproval> => (i.op === "pr-7" && i.digest === named ? { status: "approved", approvedBy: ["reviewer"] } : { status: "pending" }) };
    const planJob = roots();
    const planned = await prEnvUp({ ...UP, approval: "head", planOnly: true, adapter: planJob, ports: p });
    expect([planned.exit, planned.report.status, planned.record]).toEqual([0, "ready", undefined]);
    expect(planJob.applied).toEqual([]);
    expect(p.records).toEqual([]);
    // The digest is the plan job's word; the head is the forge's.
    expect(await prEnvHeadApproval({ pr: 7, head: HEAD, planDigest: planned.report.digest, ports: p })).toEqual({ status: "approved", approvedBy: ["reviewer"] });
    expect((await prEnvHeadApproval({ pr: 7, head: "c".repeat(40), planDigest: planned.report.digest, ports: p })).status).toBe("pending");
    expect((await prEnvHeadApproval({ pr: 7, head: HEAD, planDigest: "sha256:other", ports: p })).status).toBe("pending");
    const applyJob = roots();
    expect((await prEnvUp({ ...UP, approval: "head", adapter: applyJob, ports: p })).record).toMatchObject({ commit: HEAD, planDigest: "sha256:set", approvedBy: ["reviewer"] });
    expect(applyJob.applied).toEqual(["network", "app"]);
  });

  describe("the check between the plan job and the apply job", () => {
    const named = prEnvHeadApprovalDigest(HEAD, "sha256:set");
    const approving = (digest: string) => ({ decideGate: async (i: { digest: string }): Promise<PrEnvApproval> => (i.digest === digest ? { status: "approved", approvedBy: ["reviewer"] } : { status: "pending" }) });
    const planReport = async (changes?: number) => {
      const r = await prEnvUp({ ...UP, approval: "head", planOnly: true, adapter: roots(changes === undefined ? {} : { changes }), ports: ports() });
      return { exit: r.exit, report: JSON.parse(JSON.stringify(r.report)) as Record<string, unknown> };
    };

    test("waits with exit 3 until a person approves that head with that plan, while the plan job is green", async () => {
      const { exit, report } = await planReport();
      expect([exit, report.status]).toEqual([0, "waiting"]);
      expect(await prEnvCheck({ pr: 7, head: HEAD, report, ports: approving("none") })).toMatchObject({ approved: false, exit: 3, message: expect.stringContaining(named) });
      expect(await prEnvCheck({ pr: 7, head: HEAD, report, ports: approving(named) })).toMatchObject({ approved: true, exit: 0 });
      // An approval of the plan alone, or of another head, starts nothing.
      expect((await prEnvCheck({ pr: 7, head: HEAD, report, ports: approving("sha256:set") })).approved).toBe(false);
      expect((await prEnvCheck({ pr: 7, head: "c".repeat(40), report, ports: approving(named) })).approved).toBe(false);
    });

    test("the plan job's word starts no apply: a report that says ready or approved is still asked about", async () => {
      const { report } = await planReport();
      for (const forged of [{ ...report, status: "ready" }, { ...report, status: "ready", approvedBy: ["reviewer"] }, { ...report, approvalDigest: "sha256:other" }]) {
        expect((await prEnvCheck({ pr: 7, head: HEAD, report: forged, ports: approving("none") })).approved).toBe(false);
      }
    });

    test("an empty plan and a change that reaches nothing end green and start no apply, and no usable report fails", async () => {
      expect(await prEnvCheck({ pr: 7, head: HEAD, report: (await planReport(0)).report, ports: approving("none") })).toMatchObject({ approved: false, exit: 0 });
      const { report } = await planReport();
      expect(await prEnvCheck({ pr: 7, head: HEAD, report: { ...report, status: "nothing" }, ports: approving("none") })).toMatchObject({ approved: false, exit: 0 });
      for (const bad of [undefined, { ...report, pr: 8, env: "pr-8" }, { ...report, status: "plan-failed" }]) expect(await prEnvCheck({ pr: 7, head: HEAD, report: bad, ports: approving(named) })).toMatchObject({ approved: false, exit: 1 });
    });

    test("the status of a plan that changes nothing is a success, and of an approved one pending until it applied", () => {
      expect(prEnvStatusState({ status: "ready" })).toBe("success");
      expect(prEnvStatusState({ status: "ready", approvedBy: ["reviewer"] })).toBe("pending");
    });
  });

  test("an approval names a full commit sha", () => {
    expect(() => prEnvHeadApprovalDigest("main", "sha256:set")).toThrow(/full commit sha/);
    expect(() => prEnvHeadApprovalDigest(HEAD, "")).toThrow(/plan digest/);
  });

  test("an empty plan applies at once, with no approval asked", async () => {
    const p = ports();
    const r = await prEnvUp({ ...UP, adapter: roots({ changes: 0 }), ports: p });
    expect(r.exit).toBe(0);
    expect(p.asked).toEqual([]);
    expect(p.records).toHaveLength(1);
  });

  test("a failed plan applies nothing and keeps no record", async () => {
    const p = ports({ status: "approved" });
    const adapter = roots({ failPlan: true });
    const r = await prEnvUp({ ...UP, adapter, ports: p });
    expect(r.exit).toBe(1);
    expect(r.report.status).toBe("plan-failed");
    expect(adapter.applied).toEqual([]);
    expect(p.records).toEqual([]);
  });

  test("an apply that stopped before anything applied keeps no record", async () => {
    const p = ports({ status: "approved" });
    const adapter: PrEnvAdapter = { ...roots(), apply: async (_t, { planned }) => ({ status: "stopped", rows: planned.rows, message: "the before-apply hook failed" }) };
    const r = await prEnvUp({ ...UP, adapter, ports: p });
    expect(r.exit).toBe(1);
    expect(p.records).toEqual([]);
  });

  test("an apply whose rows another run holds is refused with exit 5 and keeps no record (#4594)", async () => {
    const p = ports({ status: "approved" });
    const message = "run 4711 (https://forge.example/runs/4711) is applying net: aws_vpc.main, so nothing of pr-12 was applied";
    const adapter: PrEnvAdapter = { ...roots(), apply: async (_t, { planned }) => ({ status: "stopped", held: true, rows: planned.rows, message }) };
    const r = await prEnvUp({ ...UP, adapter, ports: p });
    expect(r.exit).toBe(5);
    expect(r.report).toMatchObject({ status: "refused", message });
    expect(p.records).toEqual([]);
  });

  test("a later round whose rows another run holds exits 5, and what applied before it is kept as live (#4594)", async () => {
    const p = ports({ status: "approved" });
    const adapter: PrEnvAdapter = { ...roots(), apply: async (_t, { planned }) => ({ status: "waiting", held: true, rows: planned.rows, message: "run 4711 is applying app: aws_lb.web" }) };
    const r = await prEnvUp({ ...UP, adapter, ports: p });
    expect(r.exit).toBe(5);
    expect(p.records).toHaveLength(1);
    expect(p.records[0]).toMatchObject({ kind: "up", result: "failed" });
  });
});

/** A teardown adapter over the roots the record names: each root's copy, with the marker its key's suffix says. */
function destroyer(opts: { foreign?: boolean } = {}): PrEnvTeardownAdapter & { destroyed: string[] } {
  const destroyed: string[] = [];
  return {
    name: "terragucci",
    lexicons: ["terraform"],
    destroyed,
    async owned({ live, marker }) {
      const candidates: TeardownCandidate[] = Object.entries(live.locations ?? {}).map(([root, location]) => ({ name: root, type: "Terraform::Root", physicalId: location, marker: { stack: marker.stack, env: /-(pr-[0-9]+)\.tfstate$/.exec(location)?.[1] ?? "" } }));
      if (opts.foreign) candidates.push({ name: "shared", type: "Terraform::Root", physicalId: "s3://state-test/shared/terraform.tfstate", marker: { stack: "shop", env: "staging" } });
      return { candidates };
    },
    async teardown({ candidates }) {
      destroyed.push(...candidates.map((c) => c.name));
      return { outcomes: candidates.map((c) => ({ name: c.name, outcome: "deleted" as const })) };
    },
  };
}

/** The terraform lexicon as it stands: it reads resources and has no teardown execution. */
const terraformLexicon = {
  name: "terraform",
  async teardownOwned() {
    return { candidates: [{ name: "aws_s3_bucket.assets", type: "aws_s3_bucket", marker: { stack: "shop", env: "pr-7" } }] };
  },
} as unknown as ObservationLexicon;

async function applied(): Promise<PrEnvRecord[]> {
  const p = ports({ status: "approved", approvedBy: ["reviewer"] });
  await prEnvUp({ ...UP, adapter: roots(), ports: p });
  return p.records;
}

describe("down through a product's teardown adapter", () => {
  test("tears down every root's copy, and the terraform lexicon it covers does not leave the environment incomplete", async () => {
    const p = ports(undefined, await applied());
    const d = destroyer();
    const r = await prEnvDown({ pr: 7, reason: "closed", ports: p, plugins: [terraformLexicon], adapters: [d], commit: "c".repeat(40), now: () => NOW });
    expect(r.exit).toBe(0);
    expect(r.report.status).toBe("destroyed");
    expect(d.destroyed.sort()).toEqual(["app", "network"]);
    expect(livePrEnvironments(p.records).has("pr-7")).toBe(false);
  });

  test("a candidate whose marker is another environment's never reaches the adapter's teardown", async () => {
    const p = ports(undefined, await applied());
    const d = destroyer({ foreign: true });
    const r = await prEnvDown({ pr: 7, reason: "closed", ports: p, adapters: [d], commit: "c".repeat(40) });
    expect(d.destroyed).not.toContain("shared");
    expect(r.report.status).toBe("destroyed");
  });

  test("without the adapter, the terraform lexicon's candidates are skipped and the environment stays live", async () => {
    const p = ports(undefined, await applied());
    const r = await prEnvDown({ pr: 7, reason: "closed", ports: p, plugins: [terraformLexicon], commit: "c".repeat(40) });
    expect(r.exit).toBe(1);
    expect(r.report.status).toBe("incomplete");
    expect(livePrEnvironments(p.records).get("pr-7")?.teardownIncomplete).toBe(true);
  });

  test("another pull request's down reads nothing and deletes nothing", async () => {
    const records = await applied();
    const p = ports(undefined, records);
    const d = destroyer();
    const live = livePrEnvironments(records).get("pr-7")!;
    const r = await prEnvDown({ pr: 8, reason: "closed", ports: p, adapters: [d], live, commit: "c".repeat(40) });
    expect(r.report.status).toBe("refused");
    expect(d.destroyed).toEqual([]);
  });
});

describe("sweep", () => {
  test("tears down an expired environment and one whose pull request closed, and keeps an open one", async () => {
    const records = await applied();
    const other = (pr: number, expiresAt: string): PrEnvRecord => ({ ...records[0]!, pr, env: `pr-${pr}`, marker: { stack: "shop", env: `pr-${pr}` }, expiresAt });
    records.push(other(8, "2026-10-30T10:00:00.000Z"), other(9, "2026-10-30T10:00:00.000Z"));
    const p = ports(undefined, records, { 8: "merged", 9: "open" });
    const d = destroyer();
    const r = await prEnvSweep({ ports: p, adapters: [d], commit: "c".repeat(40), now: () => new Date("2026-10-27T10:00:00.000Z") });
    expect(r.results.map((x) => [x.report.env, x.record?.reason])).toEqual([["pr-7", "expired"], ["pr-8", "closed"]]);
    expect([...livePrEnvironments(p.records).keys()]).toEqual(["pr-9"]);
  });
});

describe("a teardown command (ci.prEnvironment.teardown)", () => {
  test("runs the owned and teardown stages without the forge's tokens, and reads their answers as data", async () => {
    const live = livePrEnvironments(await applied()).get("pr-7")!;
    const calls: { argv: string[]; env: Record<string, string> }[] = [];
    const adapter = commandTeardownAdapter(
      { command: ["./teardown.sh", "{stage}", "{env}"], lexicons: ["terraform"] },
      {
        cwd: "/tmp",
        env: { PATH: "/bin", GITHUB_TOKEN: "test-token", CHANT_FORGE_TOKEN: "test-token" },
        exec: (argv, _cwd, env) => {
          calls.push({ argv, env });
          const stage = env[PR_ENV_TEARDOWN_ENV.stage];
          const located = JSON.parse(readFileSync(env[PR_ENV_TEARDOWN_ENV.live]!, "utf-8")) as { locations: Record<string, string> };
          const answer =
            stage === "owned"
              ? { candidates: Object.keys(located.locations).map((root) => ({ name: root, type: "Terraform::Root", marker: { stack: env[PR_ENV_TEARDOWN_ENV.stack], env: env[PR_ENV_TEARDOWN_ENV.env] } })) }
              : { outcomes: (JSON.parse(readFileSync(env[PR_ENV_TEARDOWN_ENV.candidates]!, "utf-8")) as TeardownCandidate[]).map((c) => ({ name: c.name, outcome: "deleted" })) };
          writeFileSync(env[PR_ENV_TEARDOWN_ENV.result]!, JSON.stringify(answer));
          return 0;
        },
      },
    );
    const p = ports(undefined, [{ ...livePrRecord(live) }]);
    const r = await prEnvDown({ pr: 7, reason: "closed", ports: p, plugins: [terraformLexicon], adapters: [adapter], live, commit: "c".repeat(40) });
    expect(r.report.status).toBe("destroyed");
    expect(calls.map((c) => c.argv)).toEqual([["./teardown.sh", "owned", "pr-7"], ["./teardown.sh", "teardown", "pr-7"]]);
    for (const c of calls) {
      expect(c.env.GITHUB_TOKEN).toBeUndefined();
      expect(c.env.CHANT_FORGE_TOKEN).toBeUndefined();
      expect(c.env.PATH).toBe("/bin");
      expect(c.env[PR_ENV_TEARDOWN_ENV.commit]).toBe(HEAD);
    }
  });

  test("a failed owned stage is a hole, so the environment stays live", async () => {
    const live = livePrEnvironments(await applied()).get("pr-7")!;
    const adapter = commandTeardownAdapter({ command: ["false"] }, { cwd: "/tmp", env: {}, exec: () => 2 });
    const r = await prEnvDown({ pr: 7, reason: "closed", ports: ports(), adapters: [adapter], live, commit: "c".repeat(40) });
    expect(r.report.status).toBe("incomplete");
  });

  test("a candidate with no marker read back is refused", () => {
    expect(() => readTeardownEnumeration({ candidates: [{ name: "app", type: "Terraform::Root" }] })).toThrow(/marker/);
  });
});

describe("a component's site in pr-<n>", () => {
  const declared = [
    { name: "staging", runtime: "fly", url: "https://shop-{env}.test.invalid", domain: "staging.test.invalid", lifecycle: "git@test.invalid:shop-staging.git" },
  ];

  test("the template's runtime and lifecycle carry over, a URL naming {env} is filled in, and a literal domain is left out", () => {
    expect(prEnvironmentSite(declared, "staging", "pr-7")).toEqual({ name: "pr-7", runtime: "fly", url: "https://shop-pr-7.test.invalid", lifecycle: "git@test.invalid:shop-staging.git" });
  });

  test("an entry the component declares for the environment itself wins, and no template entry means no site", () => {
    expect(prEnvironmentSite([...declared, { name: "pr-7", url: "https://seven.test.invalid" }], "staging", "pr-7")).toEqual({ name: "pr-7", url: "https://seven.test.invalid" });
    expect(prEnvironmentSite(declared, "prod", "pr-7")).toBeUndefined();
  });
});

function livePrRecord(live: ReturnType<typeof livePrEnvironments> extends Map<string, infer L> ? L : never): PrEnvRecord {
  return { version: 1, kind: "up", pr: live.pr, env: live.env, template: live.template, marker: live.marker, commit: live.commit, components: live.components, ...(live.locations ? { locations: live.locations } : {}), planDigest: "sha256:set", result: "applied", by: "octo", timestamp: live.applied, expiresAt: live.expiresAt, releaseTarget: false };
}

describe("the cloud identity of the environment's jobs (#4330)", () => {
  const aws = (rules: Array<{ environments?: string[]; plan: string; apply: string }>) => ({ aws: { endpoint: "http://localhost:4566", rules } });

  test("is the apply identity of the first rule that names the pull request environments", () => {
    expect(resolvePrEnvCloudIdentity(aws([{ environments: ["pr-*"], plan: "pr-plan", apply: "pr-apply" }]), undefined, "plan")?.aws?.role).toBe("pr-plan");
    const spec = resolvePrEnvCloudIdentity(aws([{ environments: ["prod"], plan: "prod-plan", apply: "prod-apply" }, { environments: ["pr-*"], plan: "pr-plan", apply: "pr-apply" }]));
    expect(spec?.aws).toMatchObject({ role: "pr-apply" });
  });

  test("a rule with no environments, which covers every one, is never handed to the change's code", () => {
    expect(resolvePrEnvCloudIdentity(aws([{ plan: "any-plan", apply: "any-apply" }]))).toBeUndefined();
  });
});
