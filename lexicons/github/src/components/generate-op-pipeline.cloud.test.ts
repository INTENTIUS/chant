/**
 * #4631: cloud identities on a scheduled Op's job, traded before the
 * checkout, and an update on drift in a job of its own that alone holds
 * the update's identity.
 */
import { describe, expect, test } from "vitest";
import { parseYAML } from "@intentius/chant/yaml";
import type { ScheduledOpSpec } from "@intentius/chant/lexicon";
import { withProductWords } from "@intentius/chant/ci-product-words";
import { generateGithubOpPipeline } from "./generate-op-pipeline";

interface Step { id?: string; name?: string; uses?: string; run?: string; env?: Record<string, string> }
interface Job { needs?: string; if?: string; permissions?: Record<string, string>; outputs?: Record<string, string>; environment?: unknown; steps: Step[] }
interface Doc { permissions?: Record<string, string>; jobs: Record<string, Job> }

const PREVIEW = { aws: { role: "arn:aws:iam::1:role/preview", region: "us-east-1", audience: "sts.amazonaws.com" } };
const UPDATE = { aws: { role: "arn:aws:iam::1:role/update", region: "us-east-1", audience: "sts.amazonaws.com" } };
const DRIFT: ScheduledOpSpec = { name: "plywood-drift-dev", trigger: { kind: "cron", schedule: "0 6 * * *" }, findingMode: "issue", cloud: PREVIEW };

const gen = (spec: ScheduledOpSpec) => parseYAML(generateGithubOpPipeline([spec]).files[0]!.yaml) as unknown as Doc;

describe("a scheduled Op's cloud identities (#4631)", () => {
  test("the trade runs before the checkout, and every later run step drops the token request variables", () => {
    const doc = gen(DRIFT);
    const job = doc.jobs["plywood-drift-dev"]!;
    expect(job.steps[0]!.name).toBe("Trade the job's OIDC token for its cloud identities");
    expect(JSON.parse(job.steps[0]!.env!.CHANT_CLOUD_TRADE!)).toEqual(PREVIEW);
    expect(job.steps[1]!.uses).toMatch(/^actions\/checkout@/);
    for (const step of job.steps.slice(2)) if (step.run) expect(step.run).toMatch(/^unset ACTIONS_ID_TOKEN_REQUEST_TOKEN ACTIONS_ID_TOKEN_REQUEST_URL/);
  });

  test("the finding-mode's permissions stay; the job alone adds id-token: write", () => {
    const plain = gen({ ...DRIFT, cloud: undefined } as ScheduledOpSpec);
    const doc = gen(DRIFT);
    expect(doc.permissions).toEqual(plain.permissions);
    expect(doc.jobs["plywood-drift-dev"]!.permissions).toEqual({ ...plain.permissions, "id-token": "write" });
  });

  test("a malformed cloud and a cloud on a review split are refused", () => {
    expect(() => gen({ ...DRIFT, cloud: { aws: { region: "us-east-1" } } as never })).toThrow(/audience/);
    expect(() => gen({ name: "review", trigger: { kind: "pull_request" }, reviewAgent: true, cloud: PREVIEW })).toThrow(/no cloud identity/);
  });
});

describe("an update on drift (#4631)", () => {
  const spec: ScheduledOpSpec = { ...DRIFT, update: { command: "npx --no-install plywood up", cloud: UPDATE, environment: { name: "production" } } };
  const doc = gen(spec);
  const check = doc.jobs["plywood-drift-dev"]!;
  const update = doc.jobs["plywood-drift-dev-update"]!;

  test("the check says when it found drift, and holds only its own identity", () => {
    expect(check.outputs).toEqual({ drift: "${{ steps.drift-check.outputs.drift }}" });
    const run = check.steps.find((s) => s.id === "drift-check")!;
    expect(run.run).toContain('if [ "$code" -eq 2 ]; then echo "drift=true"');
    expect(JSON.stringify(check)).not.toContain("role/update");
  });

  test("the drift job exits 0 on drift, and a found job carries the red (terragucci#1528)", () => {
    const d = gen(spec);
    const run = d.jobs["plywood-drift-dev"]!.steps.find((s) => s.id === "drift-check")!.run!;
    expect(run).toContain('echo "drift=true" >>"$GITHUB_OUTPUT"; exit 0; fi');
    expect(run.trim().endsWith('exit "$code"')).toBe(true);
    const found = d.jobs["plywood-drift-dev-found"] as unknown as Job & { "runs-on": string };
    expect(found.needs).toBe("plywood-drift-dev");
    expect(found.if).toBe("needs.plywood-drift-dev.outputs.drift == 'true'");
    expect(found["runs-on"]).toBe("ubuntu-latest");
    expect(found.steps.at(-1)!.run).toMatch(/exit 2$/);
  });

  test("with driftExit: reported the run stays green on drift alone, with and without an update", () => {
    const d = gen({ ...spec, driftExit: "reported" });
    expect(Object.keys(d.jobs)).toEqual(["plywood-drift-dev", "plywood-drift-dev-update"]);
    const run = gen({ ...DRIFT, driftExit: "reported" }).jobs["plywood-drift-dev"]!.steps.at(-1)!.run!;
    expect(run).toContain('if [ "$code" -eq 2 ]; then echo "::notice::drift found and reported"; exit 0; fi');
    expect(run.trim().endsWith('exit "$code"')).toBe(true);
    // A pull request's check is not a scheduled read: drift there fails it.
    expect(gen({ ...DRIFT, trigger: { kind: "pull_request" }, driftExit: "reported" }).jobs["plywood-drift-dev"]!.steps.at(-1)!.run).not.toContain("exit 0");
  });

  test("a product's scheduled drift job is reported by default, chant's own Op fails its run", async () => {
    const last = (spec: ScheduledOpSpec) => gen(spec).jobs["plywood-drift-dev"]!.steps.at(-1)!.run!;
    await withProductWords({ product: "plywood" }, async () => {
      expect(last(DRIFT)).toContain("drift found and reported");
      expect(last({ ...DRIFT, driftExit: "failed" })).not.toContain("drift found and reported");
    });
    expect(last(DRIFT)).not.toContain("drift found and reported");
  });

  test("an update-less Op has no found job", () => {
    expect(gen(DRIFT).jobs["plywood-drift-dev-found"]).toBeUndefined();
  });

  test("the update job runs after a drift, trades for its own identity first, and runs the command", () => {
    expect(update.needs).toBe("plywood-drift-dev");
    expect(update.if).toBe("always() && needs.plywood-drift-dev.outputs.drift == 'true'");
    expect(update.permissions).toEqual({ contents: "read", "id-token": "write" });
    expect(update.environment).toEqual({ name: "production" });
    expect(JSON.parse(update.steps[0]!.env!.CHANT_CLOUD_TRADE!)).toEqual(UPDATE);
    expect(update.steps[1]!.uses).toMatch(/^actions\/checkout@/);
    expect(update.steps.at(-1)!.run).toMatch(/^unset .*\nnpx --no-install plywood up\n?$/);
  });

  test("an update on a push trigger, or with no command, is refused", () => {
    expect(() => gen({ name: "apply", trigger: { kind: "push" }, update: { command: "x" } })).toThrow(/cron or pull_request/);
    expect(() => gen({ ...DRIFT, update: { command: " " } })).toThrow(/command/);
  });
});

describe("contents: write on the update job (#4631, 2026-10-28 ruling)", () => {
  const plain = gen(DRIFT);
  const spec: ScheduledOpSpec = { ...DRIFT, update: { command: "npx --no-install plywood up", cloud: UPDATE, permissions: { contents: "write" } } };
  const doc = gen(spec);

  test("the update job may raise contents to write, so it records on chant/lifecycle", () => {
    expect(doc.jobs["plywood-drift-dev-update"]!.permissions).toEqual({ contents: "write", "id-token": "write" });
  });

  test("the drift check's job and the workflow keep their scopes", () => {
    expect(doc.permissions).toEqual(plain.permissions);
    expect(doc.jobs["plywood-drift-dev"]!.permissions).toEqual(plain.jobs["plywood-drift-dev"]!.permissions);
    expect(doc.jobs["plywood-drift-dev"]!.permissions!.contents).not.toBe("write");
  });

  test("the identity scoping stays: the check holds the preview identity, the update its own", () => {
    expect(JSON.stringify(doc.jobs["plywood-drift-dev"])).not.toContain("role/update");
    expect(JSON.parse(doc.jobs["plywood-drift-dev-update"]!.steps[0]!.env!.CHANT_CLOUD_TRADE!)).toEqual(UPDATE);
  });

  test("contents restated at read is still refused", () => {
    expect(() => gen({ ...DRIFT, update: { command: "x", permissions: { contents: "read" } } })).toThrow(/contents may only be raised to write/);
  });
});
