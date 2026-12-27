/**
 * `chant components pr-plan` sends the plan run's trace and names it in
 * pr-plan.json, which the note job links with its own URL template. Git, the
 * change signal, the derivation and the gate ledger are fakes, as in
 * pr-plan-targets.test.ts; the collector is a fake fetch.
 */
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { ParsedArgs } from "../registry";
import { configureOtlp, resetOtlp } from "../../otlp";
import { contract } from "../../workspace/__fixtures__/contract-repo";
import schema from "../../workspace/pr-report.schema.json";

const { expectValid } = contract(schema);

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);

vi.mock("../../workspace/security", async (original) => ({
  ...(await original<typeof import("../../workspace/security")>()),
  securityGroupsAt: () => new Set<string>(),
}));
vi.mock("../../components/pr-hooks", async (original) => ({
  ...(await original<typeof import("../../components/pr-hooks")>()),
  prLoopHooksAt: (_cwd: string, base: string) => ({ hooks: {}, base }),
}));
vi.mock("../../workspace/ci-locks", () => ({ ciLocksAt: () => null }));
vi.mock("../../components/pr-policy", async (original) => ({
  ...(await original<typeof import("../../components/pr-policy")>()),
  prLoopPolicyAt: (_cwd: string, base: string) => ({ base }),
  runPrPolicy: () => undefined,
}));
vi.mock("../../components/changed-files", () => ({ resolveCommit: async () => HEAD, resolveMergeBase: async () => BASE }));
vi.mock("../../config", async () => ({ ...(await vi.importActual<typeof import("../../config")>("../../config")), loadChantConfig: async () => ({ config: {} }) }));
vi.mock("./fan-out", () => ({ resolveChangedUnits: async () => ({ units: { changed: ["net"], indeterminate: [] } }) }));
vi.mock("./run", () => ({ GATED_EXIT_CODE: 3, autoReleaseRun: (id: string) => ({ runId: id, runOrigin: { forge: "local" } }), recordAutoReleasesForRun: async () => [] }));
let gateLedger: ReturnType<typeof import("../../op/gate").memoryGateLedgerPort>;
vi.mock("../../op/gate", async () => ({ ...(await vi.importActual<typeof import("../../op/gate")>("../../op/gate")), gitGateLedgerPort: () => gateLedger, gateIsSealed: async () => false }));

let breaks = false;
vi.mock("../../components/fan-out-support", async () => {
  const { CapabilityRegistry } = await import("../../components/capability");
  const { planFanOut } = await import("../../components/fan-out");
  const { computePlanDigest } = await import("../../lifecycle/plan-digest");
  const registry = new CapabilityRegistry();
  registry.register({
    kind: "root",
    async plan(_ctx: unknown, input: { root: string }) {
      if (breaks) throw new Error("no state");
      const planDigest = computePlanDigest("root", { root: input.root });
      return { member: input.root, planDigest, artifact: { planDigest }, changeSet: { member: { member: input.root, lexicon: "terraform", planner: "tofu", status: "planned", planDigest, holes: [] }, entries: [] } };
    },
    async outputs() { return {}; },
    async run() { return { outputs: {} }; },
  } as never);
  const components = [{ name: "net", dependsOn: [], deploy: [{ phase: "Apply", steps: [{ kind: "root", root: "net" }] }] }];
  return {
    fanOutRegistry: async () => registry,
    deriveFanOut: async () => ({ success: true, components, plan: planFanOut({ components: components as never, changed: ["net"] }), signal: { changed: ["net"], indeterminate: [], unclaimed: [] } }),
  };
});

const { memoryGateLedgerPort } = await import("../../op/gate");
const { runComponentsPrPlan } = await import("./pr");

let dir: string;
let errors: string[];
const ctx = () => ({ args: { command: "components", path: "pr-plan", format: "", fix: false, watch: false, verbose: false, help: false, live: false, base: "main", env: "prod", output: dir, pr: 12 } as ParsedArgs, plugins: [] }) as never;
const report = async () => JSON.parse(await readFile(join(dir, "pr-plan.json"), "utf8")) as { trace?: string; status: string };

type Body = { resourceSpans: Array<{ scopeSpans: Array<{ spans: Array<{ traceId: string; name: string; status: { code: number } }> }> }> };
let sent: Body[];
const collector = (status = 200) => async (_url: string, init: { body: string }) => {
  sent.push(JSON.parse(init.body) as Body);
  return new Response(status === 200 ? "{}" : "no", { status });
};
const configure = (status?: number) => configureOtlp({ prefix: "plywood", env: { OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.example" }, fetch: collector(status) as never, traceUrl: "https://trace.example/t/{trace_id}" });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "pr-plan-trace-"));
  errors = [];
  sent = [];
  breaks = false;
  gateLedger = memoryGateLedgerPort();
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  vi.spyOn(console, "error").mockImplementation((...m: unknown[]) => { errors.push(m.map(String).join(" ")); });
});

afterEach(() => {
  resetOtlp();
  vi.restoreAllMocks();
});

describe("pr-plan's trace", () => {
  test("the report names the trace the collector took, the log links it, and the schema takes the report", async () => {
    configure();
    expect(await runComponentsPrPlan(ctx())).toBe(0);
    const spans = sent[0]!.resourceSpans[0]!.scopeSpans[0]!.spans;
    const written = await report();
    expect(written.trace).toBe(spans[0]!.traceId);
    expect(written.trace).toMatch(/^[0-9a-f]{32}$/);
    expect(spans.map((s) => s.name)).toEqual(expect.arrayContaining(["component pr-plan pr-12", "plan", "gate:pr-apply"]));
    expect(errors.join("\n")).toContain(`https://trace.example/t/${written.trace}`);
    expectValid(written);
  });

  test("a failed plan is a failed trace, still named", async () => {
    breaks = true;
    configure();
    await runComponentsPrPlan(ctx());
    expect((await report()).status).toBe("plan-failed");
    expect(sent[0]!.resourceSpans[0]!.scopeSpans[0]!.spans[0]!.status.code).toBe(2);
    expect((await report()).trace).toBeDefined();
  });

  test("a trace the collector refuses is a warning, and the report names none", async () => {
    configure(503);
    expect(await runComponentsPrPlan(ctx())).toBe(0);
    expect((await report()).trace).toBeUndefined();
    expect(errors.join("\n")).toMatch(/the trace was not sent: .*503/);
  });

  test("a job that sends no traces writes the report as before", async () => {
    configureOtlp({ prefix: "plywood", env: {} });
    expect(await runComponentsPrPlan(ctx())).toBe(0);
    expect((await report()).trace).toBeUndefined();
  });
});
