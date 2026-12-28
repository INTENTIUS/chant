/**
 * A wave that applies on an op runtime, on GitHub and Forgejo: the deciding
 * job holds the plan identity, and the applying job holds only what starts
 * the machine. A wave without `runtime` renders as the goldens hold it.
 */
import { describe, expect, test } from "vitest";
import type { OpWave, OpWavesSpec } from "@intentius/chant/op/op-waves";
import { buildGithubOpWavesDoc } from "./generate-op-waves-pipeline";

const role = (name: string) => ({ aws: { role: `arn:aws:iam::1:role/${name}`, audience: "sts.amazonaws.com" } }) as unknown as OpWave["cloud"];
const spec = (w: Partial<OpWave>): OpWavesSpec => ({
  name: "tf-apply",
  op: "tf-apply",
  plan: ["tool", "plan", "{target}", "--out", "{plan}"],
  apply: ["tool", "apply", "{target}", "--plan", "{plan}"],
  waves: [{ name: "prod", runs: [{ target: "a" }], environment: { name: "production" }, cloud: role("plan"), idTokens: { TOOL_TOKEN: "tool.example" }, ...w }],
});
type Job = { env: Record<string, string>; permissions?: Record<string, string>; environment?: unknown; needs?: string[]; steps: unknown[] };
const jobsOf = (w: Partial<OpWave>) => buildGithubOpWavesDoc(spec(w), { specFile: "w.json" }).doc.jobsDoc as Record<string, Job>;

describe("a wave with a runtime, before merge", () => {
  const split = (w: Partial<OpWave>) => buildGithubOpWavesDoc(spec(w), { specFile: "w.json", beforeMerge: { merge: "manual" } }).doc.jobsDoc as Record<string, Job & { if?: string }>;

  test("the applying job stays at the default branch, holds no identity and a token that reads, and waits for the gate", () => {
    const jobs = split({ runtime: { name: "fly", profile: "prod", variables: { FLY_API_TOKEN: "${{ secrets.FLY_API_TOKEN }}" } } });
    expect(Object.keys(jobs)).toEqual(["wave-1-prod-plan", "wave-1-prod-gate", "wave-1-prod-share-1", "wave-1-prod-record", "before-merge-done"]);
    const start = jobs["wave-1-prod-share-1"]!;
    expect(start.needs).toEqual(["wave-1-prod-gate"]);
    expect(start.if).toContain("needs.wave-1-prod-gate.result == 'success'");
    expect(start.permissions).toEqual({ contents: "read" });
    expect(start.environment).toEqual({ name: "production" });
    const text = JSON.stringify(start);
    expect(text).toContain("--on fly --profile prod --share 1 --phase apply");
    expect(text).not.toMatch(/role\/|CHANT_FORGE_TOKEN: |git checkout -q --detach|TOOL_TOKEN_AUDIENCE/);
    const command = (start.steps as { env?: object; run?: string }[]).find((s) => s.run?.includes("--phase apply"))!;
    expect(command.env).toEqual({ CHANT_GIT_READ_TOKEN: "${{ github.token }}" });
    // The runtime's token is in that job alone, and the plan job, which runs the change, holds the plan identity.
    for (const other of ["wave-1-prod-plan", "wave-1-prod-gate", "wave-1-prod-record"]) expect(JSON.stringify(jobs[other])).not.toContain("FLY_API_TOKEN");
    expect(JSON.stringify(jobs["wave-1-prod-plan"])).toContain("role/plan");
  });

  test("without one, the plan job trades for the plan identity and the applying job for the apply identity", () => {
    const jobs = split({ cloud: role("apply"), planCloud: role("plan") });
    expect(JSON.stringify(jobs["wave-1-prod-plan"])).toContain("role/plan");
    expect(JSON.stringify(jobs["wave-1-prod-plan"])).not.toContain("role/apply");
    expect(JSON.stringify(jobs["wave-1-prod"])).toContain("role/apply");
    expect(jobs["wave-1-prod"]!.needs).toEqual(["wave-1-prod-gate"]);
    expect(() => split({ cloud: role("apply") })).toThrow(/Name the plan identity in `planCloud`/);
  });

  test("a product whose login is in its own lines gives the plan job lines of its own", () => {
    const waveJobs = { prod: { before: [{ name: "Log in", run: ["login apply"] }], prelude: ["as apply"], plan: { before: [{ name: "Log in", run: ["login plan"] }], prelude: ["as plan"] } } };
    const jobs = buildGithubOpWavesDoc(spec({ cloud: undefined, idTokens: { T: "apply" }, planIdTokens: { T: "plan" } }), { specFile: "w.json", beforeMerge: { merge: "manual" }, waveJobs }).doc.jobsDoc as Record<string, Job>;
    const plan = JSON.stringify(jobs["wave-1-prod-plan"]);
    expect(plan).toMatch(/login plan.*as plan/);
    expect(plan).not.toMatch(/login apply|as apply/);
    expect(jobs["wave-1-prod-plan"]!.env.T_AUDIENCE).toBe("plan");
    expect(jobs["wave-1-prod"]!.env.T_AUDIENCE).toBe("apply");
    expect(JSON.stringify(jobs["wave-1-prod"])).toMatch(/login apply.*as apply/);
  });
});

test("the credential that starts a machine is in the applying jobs alone, behind the wave's environment, whichever way it is given", () => {
  const w: Partial<OpWave> = { runs: [{ target: "a" }, { target: "b" }], shares: 2, planEnvironment: { name: "production-plan" }, runtime: { name: "aws", cloud: role("start"), variables: { FLY_API_TOKEN: "${{ secrets.FLY_API_TOKEN }}" } } };
  for (const merge of [undefined, "manual", "auto"] as const) {
    const { doc } = buildGithubOpWavesDoc(spec(w), { specFile: "w.json", ...(merge ? { beforeMerge: { merge } } : {}) });
    const jobs = doc.jobsDoc as Record<string, Job & { if?: string }>;
    const holds = Object.entries(jobs).filter(([, j]) => /FLY_API_TOKEN|role\/start/.test(JSON.stringify(j)));
    expect(holds.map(([name]) => name)).toEqual(["wave-1-prod-share-1", "wave-1-prod-share-2"]);
    for (const [, job] of holds) {
      expect(job.environment).toEqual({ name: "production" });
      expect(job.needs).toEqual([merge ? "wave-1-prod-gate" : "wave-1-prod-decide"]);
      // It never has the change's code: before a merge the commit is fetched and stays unchecked out.
      if (merge) expect(JSON.stringify(job.steps)).not.toContain("git checkout -q --detach");
    }
    // The one job that runs unapproved code is not in that environment.
    if (merge) expect(jobs["wave-1-prod-plan"]!.environment).toEqual({ name: "production-plan" });
    expect(Object.keys(doc.on as object)).not.toContain("pull_request");
  }
});

describe("a wave with a runtime", () => {
  const variables = { FLY_API_TOKEN: "${{ secrets.FLY_API_TOKEN }}", CHANT_GIT_TOKEN: "${{ github.token }}" };

  test("the applying job starts the run in the wave's environment, with the runtime's variables and no identity", () => {
    const jobs = jobsOf({ runtime: { name: "fly", profile: "prod", variables } });
    const decide = jobs["wave-1-prod-decide"]!;
    const apply = jobs["wave-1-prod-share-1"]!;
    expect(apply.needs).toEqual(["wave-1-prod-decide"]);
    expect(apply.environment).toEqual(decide.environment);
    expect(apply.env).toMatchObject(variables);
    expect(JSON.stringify(apply.steps)).toContain("run wave --spec w.json --wave 1 --on fly --profile prod --share 1");
    expect(JSON.stringify(apply)).not.toContain("role/plan");
    expect(apply.permissions).toBeUndefined();
    expect(apply.env).not.toHaveProperty("TOOL_TOKEN_AUDIENCE");
    expect(JSON.stringify(decide)).toContain("role/plan");
    expect(JSON.stringify(decide)).not.toContain("FLY_API_TOKEN");
  });

  test("a runtime in a cloud gives the applying job the identity that starts the machine", () => {
    const apply = jobsOf({ runtime: { name: "aws", cloud: role("start") } })["wave-1-prod-share-1"]!;
    expect(apply.permissions).toMatchObject({ "id-token": "write" });
    expect(JSON.stringify(apply)).toContain("role/start");
    expect(JSON.stringify(apply)).not.toContain("role/plan");
  });
});
