import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ParsedArgs } from "../registry";

const discoverOpsMock = vi.fn();
// Default: no steward owns anything discovered, so `stewardTurnGate` (#2750)
// is a no-op for every test that doesn't explicitly set up a steward — a
// `mockResolvedValueOnce` in those tests overrides it for one call and this
// default is what every other call sees.
const discoverStewardsMock = vi.fn().mockResolvedValue({ stewards: new Map(), errors: [], conflicts: [] });
const acquireStewardTurnMock = vi.fn();
const holdBesideLeaseMock = vi.fn();
const releaseLeaseMock = vi.fn();
const loadChantConfigMock = vi.fn();
const writeFileSyncMock = vi.fn();
const mkdirSyncMock = vi.fn();
const runComponentsMock = vi.fn();
const listComponentsMock = vi.fn();
const maybeRecordAutoReleaseMock = vi.fn();
const maybePersistBuildManifestMock = vi.fn();
const loadPluginsMock = vi.fn();
const recordGateApprovalMock = vi.fn();

const { memoryGateLedgerPort } = await vi.importActual<typeof import("../../op/gate")>("../../op/gate");
let gateLedger = memoryGateLedgerPort();

vi.mock("../../op/discover", () => ({
  discoverOps: () => discoverOpsMock(),
  discoverStewards: () => discoverStewardsMock(),
}));
vi.mock("../../op/operator", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../op/operator")>();
  return { ...actual, acquireStewardTurn: (...args: unknown[]) => acquireStewardTurnMock(...args) };
});
vi.mock("../../op/steward-beside", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../op/steward-beside")>();
  return { ...actual, holdBesideLease: (...args: unknown[]) => holdBesideLeaseMock(...args) };
});
vi.mock("../../lifecycle/lease", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lifecycle/lease")>();
  return { ...actual, releaseLease: (...args: unknown[]) => releaseLeaseMock(...args) };
});
vi.mock("../../config", async () => {
  const actual = await vi.importActual<typeof import("../../config")>("../../config");
  return { ...actual, loadChantConfig: (...args: unknown[]) => loadChantConfigMock(...args) };
});
vi.mock("../../components/auto-release", async () => ({
  ...(await vi.importActual<typeof import("../../components/auto-release")>("../../components/auto-release")),
  maybeRecordAutoRelease: (...args: unknown[]) => maybeRecordAutoReleaseMock(...args),
}));
vi.mock("../../components/manifest-persistence", () => ({
  maybePersistBuildManifest: (...args: unknown[]) => maybePersistBuildManifestMock(...args),
}));
vi.mock("node:fs", async () => {
  const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
  return {
    ...actual,
    writeFileSync: (...args: unknown[]) => writeFileSyncMock(...args),
    mkdirSync: (...args: unknown[]) => mkdirSyncMock(...args),
  };
});
vi.mock("../../components/cli-support", () => ({
  isComponentList: (selector: string) => selector.includes(","),
  runComponents: (...args: unknown[]) => runComponentsMock(...args),
  listComponents: (...args: unknown[]) => listComponentsMock(...args),
}));
vi.mock("../plugins", () => ({
  loadPlugins: (...args: unknown[]) => loadPluginsMock(...args),
}));
vi.mock("./operator", () => ({
  recordGateApproval: (...args: unknown[]) => recordGateApprovalMock(...args),
}));
// The gate ledger a local run consults (#2119) is the `chant/lifecycle` orphan
// branch by default. Point it at memory here: these tests exercise the CLI's
// gate handling, and a unit test must never write a fact to the real repo.
vi.mock("../../op/gate", async () => {
  const actual = await vi.importActual<typeof import("../../op/gate")>("../../op/gate");
  return { ...actual, gitGateLedgerPort: () => gateLedger, gateIsSealed: async (gate: string) => sealedGates.has(gate) };
});
const sealedGates = new Set<string>();
// The local runtime appends each run's record to that same branch (#2118).
// Real behavior in a project, and exactly what this suite must not do in
// chant's own checkout, since the append is against `process.cwd()`. Only the
// write and the read-back are stubbed — `buildRunRecord` stays real, so
// `--json` is still asserted against the record the executor actually built.
vi.mock("../../lifecycle/run-ledger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lifecycle/run-ledger")>();
  return {
    ...actual,
    appendRunRecord: async (input: Parameters<typeof actual.appendRunRecord>[0]) => ({
      commit: "0".repeat(40),
      record: { version: 1 as const, ...input, id: input.id ?? "test-run-id" },
    }),
    readRunLedger: async () => ({ records: [], malformed: 0 }),
  };
});

const { runOpList, runOpStatus, runOpLog, runOpSignalRenamed, runOpApprove, runOpCancel, runOp, runOpComponents } =
  await import("./run");
const { checkRunEventLines } = await import("../../workspace/__fixtures__/run-event-check");

function makeArgs(overrides: Partial<ParsedArgs> = {}): ParsedArgs {
  return {
    command: "run", path: ".",
    format: "", fix: false, watch: false, verbose: false, help: false, live: false,
    ...overrides,
  };
}

function makeOp(name: string, depends: string[] = []): [string, { config: { name: string; phases: unknown[]; depends?: string[]; overview: string } }] {
  return [name, { config: { name, phases: [], depends, overview: `${name} overview` } }];
}

function makeStdoutSpy() {
  const buf: string[] = [];
  vi.spyOn(console, "log").mockImplementation((s: string) => { buf.push(s); });
  return buf;
}

function makeStderrSpy() {
  const buf: string[] = [];
  vi.spyOn(console, "error").mockImplementation((s: string) => { buf.push(s); });
  return buf;
}

describe("runOpSignalRenamed", () => {
  test("`run signal` points at `run approve` and never sends anything", async () => {
    const stderr = makeStderrSpy();
    const exit = await runOpSignalRenamed({
      args: makeArgs({ extraPositional: "alb-deploy", extraPositional2: "gate-dns" }),
      plugins: [], serializers: [],
    });
    expect(exit).toBe(1);
    const out = stderr.join("\n");
    expect(out).toContain("`chant run signal` is now `chant run approve`");
    expect(out).toContain("chant run approve alb-deploy gate-dns");
  });
});

describe("runOpCancel", () => {
  beforeEach(() => {
    discoverOpsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: {} });
    loadPluginsMock.mockReset().mockResolvedValue([]);
  });

  test("missing op name -> exit 1", async () => {
    const stderr = makeStderrSpy();
    const exit = await runOpCancel({ args: makeArgs({ extraPositional: undefined }), plugins: [], serializers: [] });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("Op name is required");
  });

  test("requires --force -> exit 1 without it", async () => {
    const stderr = makeStderrSpy();
    const exit = await runOpCancel({
      args: makeArgs({ extraPositional: "alb-deploy", force: false }),
      plugins: [], serializers: [],
    });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("--force");
  });
});

// ── runOp (the main `chant run <name>` command) ───────────────────────

describe("runOp", () => {
  beforeEach(() => {
    discoverOpsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: {} });
    loadPluginsMock.mockReset().mockResolvedValue([]);
  });

  test("path defaults to '.' → exit 1 with hint", async () => {
    const stderr = makeStderrSpy();
    const exit = await runOp({ args: makeArgs({ path: "." }), plugins: [], serializers: [] });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("Op name is required");
  });

  test("unknown op name → exit 1 + lists available", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("alb-deploy"), makeOp("infra")]), errors: [] });
    const stderr = makeStderrSpy();
    const exit = await runOp({ args: makeArgs({ path: "missing" }), plugins: [], serializers: [] });
    expect(exit).toBe(1);
    const out = stderr.join("\n");
    expect(out).toContain('Op "missing" not found');
    expect(out).toContain("alb-deploy");
    expect(out).toContain("infra");
  });

  test("unknown op + zero discovered ops → exit 1 with create-one hint", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map(), errors: [] });
    const stderr = makeStderrSpy();
    const exit = await runOp({ args: makeArgs({ path: "missing" }), plugins: [], serializers: [] });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("No *.op.ts files found");
  });

});

// ── local mode dispatcher + guards ──────────────────────────────────────────

function localOp(name: string, steps: unknown[]) {
  return [name, { config: { name, overview: `${name} overview`, phases: [{ name: "Phase", steps }] } }] as const;
}

describe("runOp dispatcher", () => {
  beforeEach(() => {
    discoverOpsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: {} });
    loadPluginsMock.mockReset().mockResolvedValue([]);
  });

  test("no --on → the built-in local runtime runs the Op in this process", async () => {
    discoverOpsMock.mockResolvedValue({
      ops: new Map([localOp("hello", [{ kind: "activity", fn: "shellCmd", args: { cmd: "true" } }])]),
      errors: [],
    });
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const exit = await runOp({ args: makeArgs({ path: "hello" }), plugins: [], serializers: [] });
    expect(exit).toBe(0);
    expect(loadPluginsMock).not.toHaveBeenCalled();
    stderrWrite.mockRestore();
  });

  test("--work on an Op with no work lease → exit 1, nothing run (#2748)", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    const stderr = makeStderrSpy();
    const exit = await runOp({ args: makeArgs({ path: "hello", work: "W-1" }), plugins: [], serializers: [] });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain('--work W-1: Op "hello" declares no work lease');
  });

  test("an Op whose work lease leaves the item to the run, run without --work → exit 1 naming the flag (#2748)", async () => {
    discoverOpsMock.mockResolvedValue({
      ops: new Map([["leased", { config: { name: "leased", overview: "leased", phases: [], workLease: {} } }]]),
      errors: [],
    });
    const stderr = makeStderrSpy();
    const exit = await runOp({ args: makeArgs({ path: "leased", holder: "me" }), plugins: [], serializers: [] });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("chant run leased --work <id>");
  });

  test("--report → exit 1 naming the removal, nothing run (#2116)", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    const stderr = makeStderrSpy();
    const exit = await runOp({ args: makeArgs({ path: "hello", report: true }), plugins: [], serializers: [] });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("#2116 removed");
    expect(discoverOpsMock).not.toHaveBeenCalled();
  });

  test("gate in local mode → exit 3 and the approve line (#2119)", async () => {
    gateLedger = memoryGateLedgerPort();
    discoverOpsMock.mockResolvedValue({
      ops: new Map([localOp("gated", [{ kind: "gate", gate: "approve-prod" }])]),
      errors: [],
    });
    // `renderHuman` writes straight to process.stderr, not through console.error.
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const exit = await runOp({ args: makeArgs({ path: "gated" }), plugins: [], serializers: [] });
    expect(exit).toBe(3);
    const out = stderrWrite.mock.calls.map((c) => String(c[0])).join("");
    stderrWrite.mockRestore();
    expect(out).toContain('is gated on "approve-prod"');
    expect(out).toContain("chant approve gated approve-prod");
    expect(out).not.toContain("--sign");
    expect(gateLedger.appended).toHaveLength(1);
  });

  test("gate in local mode on a sealed gate: the approve line carries --sign (#3521)", async () => {
    gateLedger = memoryGateLedgerPort();
    sealedGates.add("approve-prod");
    discoverOpsMock.mockResolvedValue({
      ops: new Map([localOp("gated", [{ kind: "gate", gate: "approve-prod" }])]),
      errors: [],
    });
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      expect(await runOp({ args: makeArgs({ path: "gated" }), plugins: [], serializers: [] })).toBe(3);
      const out = stderrWrite.mock.calls.map((c) => String(c[0])).join("");
      expect(out).toContain("approve : chant approve gated approve-prod --sign");
    } finally {
      stderrWrite.mockRestore();
      sealedGates.clear();
    }
  });

  test("an approved gate lets the run through and exits 0", async () => {
    gateLedger = memoryGateLedgerPort({
      pending: [{
        version: 1, kind: "pending", op: "gated", gate: "approve-prod",
        timestamp: "2026-09-05T10:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z",
      }],
      resolutions: [{
        version: 1, op: "gated", gate: "approve-prod",
        resolvedBy: "alex", timestamp: "2026-09-05T11:00:00.000Z",
      }],
    });
    discoverOpsMock.mockResolvedValue({
      ops: new Map([localOp("gated", [
        { kind: "gate", gate: "approve-prod" },
        { kind: "activity", fn: "shellCmd", args: { cmd: "true" } },
      ])]),
      errors: [],
    });
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const exit = await runOp({ args: makeArgs({ path: "gated" }), plugins: [], serializers: [] });
    expect(exit).toBe(0);
    expect(stderrWrite.mock.calls.map((c) => String(c[0])).join("")).toContain("[approved] alex");
    stderrWrite.mockRestore();
  });

  test("--json → the run's ledger record on stdout (#2118)", async () => {
    discoverOpsMock.mockResolvedValue({
      ops: new Map([localOp("hello", [{ kind: "activity", fn: "shellCmd", args: { cmd: "true" } }])]),
      errors: [],
    });
    const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const exit = await runOp({ args: makeArgs({ path: "hello", json: true }), plugins: [], serializers: [] });
    expect(exit).toBe(0);
    const printed = stdoutWrite.mock.calls.map((c) => String(c[0])).join("");
    const parsed = JSON.parse(printed.trim());
    expect(parsed.op).toBe("hello");
    expect(parsed.version).toBe(1);
    expect(parsed.status).toBe("ok");
    expect(parsed.phases[0].steps[0]).toMatchObject({ fn: "shellCmd", status: "ok" });
    vi.restoreAllMocks();
  });
});

/**
 * chant #2750 — an Op a declared steward lists is one of its turns, not a
 * run beside one: `chant run <op>` for such an Op takes the steward's turn
 * lease (in the local form) or is redirected to the steward's thread (on
 * fountain), rather than running unaware of a turn already in progress.
 *
 * `acquireStewardTurn` and `releaseLease` are stubbed here (mocked above):
 * the point of these tests is the CLI's own decision and its message, not
 * the lease's git plumbing, which `op/steward.test.ts` and
 * `lifecycle/lease.test.ts` already cover against a real repo.
 */
describe("runOp: a steward's turn (#2750)", () => {
  function stewardOwning(opName: string, name: string, form: "local" | "fountain" = "local") {
    return {
      stewards: new Map([[name, {
        declaration: {
          kind: "Chant::Steward", name, ops: [{ name: opName, phases: [] }],
          form: { default: form, environments: {} }, capabilities: [], vault: null,
        },
        filePath: "ops/steward.op.ts", exportName: "steward",
      }]]),
      errors: [], conflicts: [],
    };
  }

  beforeEach(() => {
    discoverOpsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: {} });
    loadPluginsMock.mockReset().mockResolvedValue([]);
    acquireStewardTurnMock.mockReset();
    releaseLeaseMock.mockReset().mockResolvedValue(true);
  });

  test("local form, the turn is free: takes it, runs, and releases it once the run is over", async () => {
    discoverOpsMock.mockResolvedValue({
      ops: new Map([localOp("release", [{ kind: "activity", fn: "shellCmd", args: { cmd: "true" } }])]),
      errors: [],
    });
    discoverStewardsMock.mockResolvedValueOnce(stewardOwning("release", "box-steward"));
    acquireStewardTurnMock.mockResolvedValue({
      acquired: true,
      lease: { op: "_turns/box-steward", holder: "h", token: "t1", acquiredAt: "x", expiresAt: "y" },
    });
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const exit = await runOp({ args: makeArgs({ path: "release" }), plugins: [], serializers: [] });
    stderrWrite.mockRestore();

    expect(exit).toBe(0);
    expect(acquireStewardTurnMock).toHaveBeenCalledTimes(1);
    expect(acquireStewardTurnMock.mock.calls[0]?.[0]).toBe("box-steward");
    expect(releaseLeaseMock).toHaveBeenCalledTimes(1);
    expect(releaseLeaseMock).toHaveBeenCalledWith("_turns/box-steward", expect.any(String), "t1");
  });

  test("local form, a turn is already in progress: refused, naming the steward and holder, nothing runs", async () => {
    discoverOpsMock.mockResolvedValue({
      ops: new Map([localOp("release", [{ kind: "activity", fn: "shellCmd", args: { cmd: "true" } }])]),
      errors: [],
    });
    discoverStewardsMock.mockResolvedValueOnce(stewardOwning("release", "box-steward"));
    acquireStewardTurnMock.mockResolvedValue({
      acquired: false,
      reason: "held",
      heldBy: { op: "_turns/box-steward", holder: "other-host:123:abcd", token: "t0", acquiredAt: "x", expiresAt: "y" },
    });
    const stderr = makeStderrSpy();
    const exit = await runOp({ args: makeArgs({ path: "release" }), plugins: [], serializers: [] });

    expect(exit).toBe(1);
    const out = stderr.join("\n");
    expect(out).toContain('steward "box-steward"');
    expect(out).toContain("other-host:123:abcd");
    expect(out).toContain("chant operator status --steward box-steward");
    expect(releaseLeaseMock).not.toHaveBeenCalled();
  });

  test("fountain form without --on fountain: refused, naming the redirect, no turn lease touched", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("release", [])]), errors: [] });
    discoverStewardsMock.mockResolvedValueOnce(stewardOwning("release", "box-steward", "fountain"));
    const stderr = makeStderrSpy();
    const exit = await runOp({ args: makeArgs({ path: "release" }), plugins: [], serializers: [] });

    expect(exit).toBe(1);
    const out = stderr.join("\n");
    expect(out).toContain('steward "box-steward"');
    expect(out).toContain("chant run release --on fountain");
    expect(acquireStewardTurnMock).not.toHaveBeenCalled();
  });

  test("fountain form with --on fountain: the local turn-lease check is skipped and the fountain runtime runs it", async () => {
    const runtime = {
      name: "fountain",
      start: vi.fn(async (op: { name: string }) => ({
        op: op.name,
        runId: "f-1",
        result: async () => ({ op: op.name, runId: "f-1", state: "completed" as const, startedAt: "t", endedAt: "t" }),
      })),
      status: vi.fn(), log: vi.fn(), list: vi.fn(), cancel: vi.fn(),
    };
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("release", [])]), errors: [] });
    discoverStewardsMock.mockResolvedValueOnce(stewardOwning("release", "box-steward", "fountain"));
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["fountain"] } });
    makeStdoutSpy();
    const exit = await runOp({
      args: makeArgs({ path: "release", on: "fountain" }),
      plugins: [{ name: "fountain", opRuntime: runtime } as never], serializers: [],
    });

    expect(exit).toBe(0);
    expect(runtime.start).toHaveBeenCalledTimes(1);
    expect(acquireStewardTurnMock).not.toHaveBeenCalled();
  });

  test("fountain form with run.on: fountain and no flag: runs on fountain like --on fountain (#2523)", async () => {
    const runtime = {
      name: "fountain",
      start: vi.fn(async (op: { name: string }) => ({
        op: op.name,
        runId: "f-1",
        result: async () => ({ op: op.name, runId: "f-1", state: "completed" as const, startedAt: "t", endedAt: "t" }),
      })),
      status: vi.fn(), log: vi.fn(), list: vi.fn(), cancel: vi.fn(),
    };
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("release", [])]), errors: [] });
    discoverStewardsMock.mockResolvedValueOnce(stewardOwning("release", "box-steward", "fountain"));
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["fountain"], run: { on: "fountain" } } });
    makeStdoutSpy();
    const exit = await runOp({
      args: makeArgs({ path: "release" }),
      plugins: [{ name: "fountain", opRuntime: runtime } as never], serializers: [],
    });

    expect(exit).toBe(0);
    expect(runtime.start).toHaveBeenCalledTimes(1);
    expect(acquireStewardTurnMock).not.toHaveBeenCalled();
  });

  // #3555: a runtime that carries the work item (fountain) is handed what the
  // caller named, and nothing else; one that does not refuses --work by name.
  function leasedOp(name: string) {
    return [name, { config: { name, overview: `${name} overview`, phases: [], workLease: {} } }] as const;
  }

  test("--work on a runtime that carries work: start gets the item and holder the caller named (#3555)", async () => {
    const runtime = {
      name: "fountain",
      carriesWork: true,
      start: vi.fn(async (op: { name: string }, _opts: { work?: { item?: string; holder?: string } }) => ({
        op: op.name,
        runId: "f-1",
        result: async () => ({ op: op.name, runId: "f-1", state: "completed" as const, startedAt: "t", endedAt: "t" }),
      })),
      status: vi.fn(), log: vi.fn(), list: vi.fn(), cancel: vi.fn(),
    };
    discoverOpsMock.mockResolvedValue({ ops: new Map([leasedOp("leased")]), errors: [] });
    discoverStewardsMock.mockResolvedValueOnce(stewardOwning("leased", "box-steward", "fountain"));
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["fountain"] } });
    makeStdoutSpy();
    const exit = await runOp({
      args: makeArgs({ path: "leased", on: "fountain", work: "ISSUE-7" }),
      plugins: [{ name: "fountain", opRuntime: runtime } as never], serializers: [],
    });

    expect(exit).toBe(0);
    expect(runtime.start).toHaveBeenCalledTimes(1);
    expect(runtime.start.mock.calls[0][1].work).toEqual({ item: "ISSUE-7" });
  });

  test("--work on a runtime that does not carry work: exit 1 naming the runtime, nothing started (#3555)", async () => {
    const runtime = {
      name: "fountain",
      start: vi.fn(),
      status: vi.fn(), log: vi.fn(), list: vi.fn(), cancel: vi.fn(),
    };
    discoverOpsMock.mockResolvedValue({ ops: new Map([leasedOp("leased")]), errors: [] });
    discoverStewardsMock.mockResolvedValueOnce(stewardOwning("leased", "box-steward", "fountain"));
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["fountain"] } });
    const stderr = makeStderrSpy();
    const exit = await runOp({
      args: makeArgs({ path: "leased", on: "fountain", work: "ISSUE-7" }),
      plugins: [{ name: "fountain", opRuntime: runtime } as never], serializers: [],
    });

    expect(exit).toBe(1);
    expect(runtime.start).not.toHaveBeenCalled();
    expect(stderr.join("\n")).toContain('--work and --holder run on the local runtime; "fountain" takes the work lease');
  });

  test("local form, the turn lease's own acquire throws (a stale .lock): refused as a lease error, not an uncaught exception, and nothing runs", async () => {
    discoverOpsMock.mockResolvedValue({
      ops: new Map([localOp("release", [{ kind: "activity", fn: "shellCmd", args: { cmd: "true" } }])]),
      errors: [],
    });
    discoverStewardsMock.mockResolvedValueOnce(stewardOwning("release", "box-steward"));
    acquireStewardTurnMock.mockRejectedValue(new Error("cannot lock ref 'refs/chant/lease/_turns/box-steward': File exists"));
    const stderr = makeStderrSpy();

    const exit = await runOp({ args: makeArgs({ path: "release" }), plugins: [], serializers: [] });

    expect(exit).toBe(1);
    const out = stderr.join("\n");
    expect(out).toContain('steward "box-steward"');
    expect(out).toContain("cannot lock ref");
    expect(releaseLeaseMock).not.toHaveBeenCalled();
  });
});

/**
 * chant #2861: `chant run <op>` for an Op a steward runs beside its turns
 * takes the Op's own lease, as `--holder`, and never the steward's turn.
 * `holdBesideLease` is stubbed; `op/steward-beside.test.ts` runs it against a
 * real repo.
 */
describe("runOp: an Op beside a steward's turns (#2861)", () => {
  function stewardBeside(opName: string, name: string) {
    return {
      stewards: new Map([[name, {
        declaration: {
          kind: "Chant::Steward", name, ops: [{ name: "converge", phases: [] }, { name: opName, phases: [] }],
          beside: [{ op: opName, ready: null }],
          form: { default: "local", environments: {} }, capabilities: [], vault: null,
        },
        filePath: "ops/steward.op.ts", exportName: "steward",
      }]]),
      errors: [], conflicts: [],
    };
  }

  beforeEach(() => {
    discoverOpsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: {} });
    loadPluginsMock.mockReset().mockResolvedValue([]);
    acquireStewardTurnMock.mockReset();
    holdBesideLeaseMock.mockReset();
    releaseLeaseMock.mockReset().mockResolvedValue(true);
  });

  test("takes the Op's lease as --holder, not the turn, runs, and releases it once the run is over", async () => {
    discoverOpsMock.mockResolvedValue({
      ops: new Map([localOp("dispatch", [{ kind: "activity", fn: "shellCmd", args: { cmd: "true" } }])]),
      errors: [],
    });
    discoverStewardsMock.mockResolvedValueOnce(stewardBeside("dispatch", "box-steward"));
    const release = vi.fn(async () => {});
    holdBesideLeaseMock.mockResolvedValue({ acquired: true, lease: { op: "dispatch", holder: "h", token: "t1", acquiredAt: "x", expiresAt: "y" }, release });
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const exit = await runOp({ args: makeArgs({ path: "dispatch", holder: "box-steward/dispatch@op1" }), plugins: [], serializers: [] });
    stderrWrite.mockRestore();

    expect(exit).toBe(0);
    expect(acquireStewardTurnMock).not.toHaveBeenCalled();
    expect(holdBesideLeaseMock).toHaveBeenCalledWith("dispatch", "box-steward/dispatch@op1");
    expect(release).toHaveBeenCalledTimes(1);
  });

  test("a run of it in progress: refused, naming the holder, nothing runs", async () => {
    discoverOpsMock.mockResolvedValue({
      ops: new Map([localOp("dispatch", [{ kind: "activity", fn: "shellCmd", args: { cmd: "true" } }])]),
      errors: [],
    });
    discoverStewardsMock.mockResolvedValueOnce(stewardBeside("dispatch", "box-steward"));
    holdBesideLeaseMock.mockResolvedValue({ acquired: false, heldBy: "box-steward/dispatch@op1" });
    const stderr = makeStderrSpy();
    const exit = await runOp({ args: makeArgs({ path: "dispatch" }), plugins: [], serializers: [] });

    expect(exit).toBe(1);
    const out = stderr.join("\n");
    expect(out).toContain(`runs beside steward "box-steward"'s turns`);
    expect(out).toContain("box-steward/dispatch@op1");
    expect(acquireStewardTurnMock).not.toHaveBeenCalled();
  });
});

/**
 * chant #2243 — a gated run's exit code is the one thing `--gated-exit`
 * remaps, and the gate is reported where CI can see it without opening a log.
 *
 * The motivating shape is a push-to-main terraform apply: GitHub Actions has
 * no neutral conclusion for a `run:` step, so exit 3 paints the branch red on
 * every merge until someone approves. `--gated-exit 0` says a pending
 * approval is not a broken build; nothing else about the run changes, and a
 * failure is still a failure.
 */
describe("runOp: --gated-exit (#2243)", () => {
  const gateStep = { kind: "gate", gate: "approve-prod" };

  function summaryFile(): string {
    return join(mkdtempSync(join(tmpdir(), "chant-gated-exit-")), "summary.md");
  }

  beforeEach(() => {
    discoverOpsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: {} });
    loadPluginsMock.mockReset().mockResolvedValue([]);
    gateLedger = memoryGateLedgerPort();
    delete process.env.GITHUB_STEP_SUMMARY;
  });

  afterEach(() => {
    delete process.env.GITHUB_STEP_SUMMARY;
    vi.restoreAllMocks();
  });

  test("unmapped: without the flag a gated run still exits 3", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("gated", [gateStep])]), errors: [] });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const exit = await runOp({ args: makeArgs({ path: "gated" }), plugins: [], serializers: [] });
    expect(exit).toBe(3);
  });

  test("mapped: --gated-exit 0 exits 0 and writes the gate to GITHUB_STEP_SUMMARY", async () => {
    const file = summaryFile();
    process.env.GITHUB_STEP_SUMMARY = file;
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("gated", [gateStep])]), errors: [] });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const stderr = makeStderrSpy();

    const exit = await runOp({
      args: makeArgs({ path: "gated", gatedExit: 0 }),
      plugins: [], serializers: [],
    });

    expect(exit).toBe(0);
    // The run genuinely stopped: the pending fact is on the ledger, and
    // nothing after the gate ran.
    expect(gateLedger.appended).toHaveLength(1);
    const summary = readFileSync(file, "utf8");
    expect(summary).toContain("approve-prod");
    expect(summary).toContain("chant approve gated approve-prod");
    expect(summary).toContain("_gates/gated.jsonl");
    // A green run that applied nothing says so on stderr too.
    expect(stderr.join("\n")).toContain("exiting 0");
  });

  test("mapped: the --json payload still reports the gate, not a success", async () => {
    const file = summaryFile();
    process.env.GITHUB_STEP_SUMMARY = file;
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("gated", [gateStep])]), errors: [] });
    const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    makeStderrSpy();

    const exit = await runOp({
      args: makeArgs({ path: "gated", gatedExit: 0, json: true }),
      plugins: [], serializers: [],
    });

    expect(exit).toBe(0);
    const parsed = JSON.parse(stdoutWrite.mock.calls.map((c) => String(c[0])).join("").trim());
    expect(parsed.status).toBe("gated");
    expect(parsed.gate).toMatchObject({ name: "approve-prod" });
    expect(parsed.approve).toBe("chant approve gated approve-prod");
    // The summary is written whether or not stdout is machine-readable.
    expect(readFileSync(file, "utf8")).toContain("chant approve gated approve-prod");
  });

  test("a sealed gate: the --json approve field and the summary carry --sign (#3521)", async () => {
    const file = summaryFile();
    process.env.GITHUB_STEP_SUMMARY = file;
    sealedGates.add("approve-prod");
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("gated", [gateStep])]), errors: [] });
    const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    makeStderrSpy();

    try {
      await runOp({ args: makeArgs({ path: "gated", gatedExit: 0, json: true }), plugins: [], serializers: [] });
      const parsed = JSON.parse(stdoutWrite.mock.calls.map((c) => String(c[0])).join("").trim());
      expect(parsed.approve).toBe("chant approve gated approve-prod --sign");
      expect(readFileSync(file, "utf8")).toContain("chant approve gated approve-prod --sign --approver <you>");
    } finally {
      sealedGates.clear();
    }
  });

  test("a run that fails for any other reason is still red under the flag", async () => {
    discoverOpsMock.mockResolvedValue({
      // atMostOnce: one attempt. The default profile retries twice with 5s and
      // 10s backoff, which put this test at 15s for waits it does not test (#2817).
      ops: new Map([localOp("broken", [{ kind: "activity", fn: "shellCmd", profile: "atMostOnce", args: { cmd: "exit 7" } }])]),
      errors: [],
    });
    const file = summaryFile();
    process.env.GITHUB_STEP_SUMMARY = file;
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const exit = await runOp({
      args: makeArgs({ path: "broken", gatedExit: 0 }),
      plugins: [], serializers: [],
    });

    expect(exit).toBe(1);
    // Nothing is pending, so nothing is reported as pending.
    expect(existsSync(file)).toBe(false);
  });

  test("a value that is not an exit status is refused before the Op runs", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("gated", [gateStep])]), errors: [] });
    const stderr = makeStderrSpy();
    const exit = await runOp({
      args: makeArgs({ path: "gated", gatedExit: 300 }),
      plugins: [], serializers: [],
    });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("--gated-exit expects a whole number from 0 to 255");
    expect(discoverOpsMock).not.toHaveBeenCalled();
  });

  test("no GITHUB_STEP_SUMMARY, no file: the variable is the whole forge coupling", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("gated", [gateStep])]), errors: [] });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const exit = await runOp({
      args: makeArgs({ path: "gated", gatedExit: 0 }),
      plugins: [], serializers: [],
    });
    expect(exit).toBe(0);
    expect(process.env.GITHUB_STEP_SUMMARY).toBeUndefined();
  });
});

/**
 * chant #2003 — `--sandbox` is a global flag and `../main.ts` arms the
 * process-wide policy latch off it for every command, so `chant run <op>
 * --sandbox` on an Op with a `policyGate` step used to reach `loadPolicyChecks`
 * mid-run and show the user a message written for a chant maintainer ("This is
 * a chant bug"). At the CLI level, not on `loadPolicyChecks`: the defect was
 * that the combination got that far, not what the refusal says.
 */
describe("runOp: --sandbox with a policyGate step (chant #2003)", () => {
  const policyGateOp = (name: string) =>
    localOp(name, [{ kind: "activity", fn: "policyGate", args: { path: "." } }]);

  beforeEach(() => {
    discoverOpsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: { lexicons: ["stub"] } });
    loadPluginsMock.mockReset().mockResolvedValue([]);
  });

  test("refuses before any phase runs, naming the combination", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([policyGateOp("gate")]), errors: [] });
    const stderr = makeStderrSpy();

    const exit = await runOp({ args: makeArgs({ path: "gate", sandbox: true }), plugins: [], serializers: [] });

    expect(exit).toBe(1);
    const out = stderr.join("\n");
    expect(out).toContain("policyGate");
    expect(out).toContain("--sandbox");
    // The message the user used to get instead.
    expect(out).not.toContain("This is a chant bug");
  });

  test("a policyGate nested in an effect step is found too", async () => {
    discoverOpsMock.mockResolvedValue({
      ops: new Map([
        localOp("gate", [
          { kind: "effect", steps: [{ kind: "activity", fn: "policyGate", args: { path: "." } }] },
        ]),
      ]),
      errors: [],
    });
    const stderr = makeStderrSpy();

    const exit = await runOp({ args: makeArgs({ path: "gate", sandbox: true }), plugins: [], serializers: [] });

    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("policyGate");
  });

  test("without --sandbox the same Op is not refused", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([policyGateOp("gate")]), errors: [] });
    const start = vi.fn(async () => ({
      op: "gate",
      runId: "stub-1",
      result: async () => ({ op: "gate", runId: "stub-1", state: "completed", startedAt: "2026-01-01T00:00:00.000Z" }),
    }));
    makeStdoutSpy();
    const stderr = makeStderrSpy();

    // On a stub runtime, so reaching `start` proves the pre-flight let it
    // through without the policyGate itself having to run here.
    const exit = await runOp({
      args: makeArgs({ path: "gate", on: "stub" }),
      plugins: [{ name: "stub", opRuntime: { name: "stub", start } } as never], serializers: [],
    });

    expect(exit).toBe(0);
    expect(start).toHaveBeenCalledTimes(1);
    expect(stderr.join("\n")).not.toContain("policyGate");
  });

  // #2192 — `--profile` is core's flag and the runtime's meaning. The handler
  // only has to hand it over; fountain's own tests cover what it does with it.
  test("--profile reaches the hosting runtime's start options", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("prod-apply")]), errors: [] });
    const start = vi.fn(async () => ({
      op: "prod-apply",
      runId: "stub-1",
      result: async () => ({ op: "prod-apply", runId: "stub-1", state: "completed", startedAt: "2026-01-01T00:00:00.000Z" }),
    }));
    makeStdoutSpy();
    makeStderrSpy();

    const exit = await runOp({
      args: makeArgs({ path: "prod-apply", on: "stub", profile: "staging" }),
      plugins: [{ name: "stub", opRuntime: { name: "stub", start } } as never], serializers: [],
    });

    expect(exit).toBe(0);
    expect(start).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ profile: "staging" }));
  });

  test("--json, --key and --events-json are refused by name on a runtime that cannot do them, and nothing starts", async () => {
    const start = vi.fn(async (_op: unknown, _opts: Record<string, unknown>) => ({ op: "prod-apply", runId: "s", result: async () => ({ op: "prod-apply", runId: "s", state: "completed" as const, startedAt: "2026-01-01T00:00:00.000Z" }) }));
    const run = (args: Record<string, unknown>, runtime: Record<string, unknown> = {}) => {
      discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("prod-apply")]), errors: [] });
      return runOp({ args: makeArgs({ path: "prod-apply", on: "stub", ...args }), plugins: [{ name: "stub", opRuntime: { name: "stub", start, ...runtime } } as never], serializers: [] });
    };
    makeStdoutSpy();
    const stderr = makeStderrSpy();
    expect(await run({ json: true })).toBe(1);
    expect(stderr.join("\n")).toContain('--json prints the record of a run on the local runtime; the "stub" runtime does not hand it over');
    expect(await run({ key: "runner.pem" })).toBe(1);
    expect(stderr.join("\n")).toContain('--key signs a run on the local runtime; the "stub" runtime writes the record where it executes the run');
    expect(await run({ eventsJson: true })).toBe(1);
    expect(stderr.join("\n")).toContain('the "stub" runtime writes no run events, so --events-json would print nothing');
    expect(start).not.toHaveBeenCalled();

    expect(await run({ eventsJson: true }, { writesRunEvents: true })).toBe(0);
    expect(start.mock.calls[0][1]).toHaveProperty("runEvents");
  });

  test("without --profile the runtime is left to its own default", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("prod-apply")]), errors: [] });
    let seen: Record<string, unknown> | undefined;
    const start = vi.fn(async (_op: unknown, opts: Record<string, unknown>) => {
      seen = opts;
      return {
        op: "prod-apply",
        runId: "stub-1",
        result: async () => ({ op: "prod-apply", runId: "stub-1", state: "completed", startedAt: "2026-01-01T00:00:00.000Z" }),
      };
    });
    makeStdoutSpy();
    makeStderrSpy();

    await runOp({
      args: makeArgs({ path: "prod-apply", on: "stub" }),
      plugins: [{ name: "stub", opRuntime: { name: "stub", start } } as never], serializers: [],
    });

    expect(seen).toBeDefined();
    expect(seen).not.toHaveProperty("profile");
  });

  // #3521: a hosted runtime that reports only a gate name gets a hint whose
  // approve command names `--sign` when the workspace seals that gate.
  describe("a runtime that reports a gated state with only the gate name (#3521)", () => {
    async function runGatedOnStub(): Promise<string> {
      discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("prod-apply")]), errors: [] });
      const start = vi.fn(async () => ({
        op: "prod-apply",
        runId: "stub-1",
        result: async () => ({
          op: "prod-apply", runId: "stub-1", state: "gated", startedAt: "2026-01-01T00:00:00.000Z",
          gate: { name: "approve-prod", since: "2026-01-01T00:00:00.000Z" },
        }),
      }));
      makeStdoutSpy();
      const stderr = makeStderrSpy();
      const exit = await runOp({
        args: makeArgs({ path: "prod-apply", on: "stub" }),
        plugins: [{ name: "stub", opRuntime: { name: "stub", start } } as never], serializers: [],
      });
      expect(exit).toBe(3);
      return stderr.join("\n");
    }

    test("unsealed gate: the hint's approve command has no --sign", async () => {
      const out = await runGatedOnStub();
      expect(out).toContain("Record the resolution with: chant approve prod-apply approve-prod");
      expect(out).not.toContain("--sign");
    });

    test("sealed gate: the hint's approve command ends in --sign", async () => {
      sealedGates.add("approve-prod");
      try {
        expect(await runGatedOnStub()).toContain("Record the resolution with: chant approve prod-apply approve-prod --sign");
      } finally {
        sealedGates.clear();
      }
    });
  });

  test("--sandbox on an Op with no policyGate step is untouched", async () => {
    discoverOpsMock.mockResolvedValue({
      ops: new Map([localOp("hello", [{ kind: "activity", fn: "shellCmd", args: { cmd: "true" } }])]),
      errors: [],
    });
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const exit = await runOp({ args: makeArgs({ path: "hello", sandbox: true }), plugins: [], serializers: [] });

    expect(exit).toBe(0);
    stderrWrite.mockRestore();
  });
});

/**
 * #2116 — `run list/status/log/cancel --components` reported a component's
 * durable run state. Nothing keeps one any more, so each refuses with a line
 * that says so and points at the command that still answers. The Op-path
 * counterparts run on the resolved runtime, covered below.
 */
describe("run <sub> --components refuses (#2116)", () => {
  const cases: Array<[string, (ctx: { args: ParsedArgs; plugins: never[]; serializers: never[] }) => Promise<number>]> = [
    ["list", runOpList],
    ["status", runOpStatus],
    ["log", runOpLog],
    ["cancel", runOpCancel],
  ];

  test.each(cases)("run %s --components -> exit 1 naming the removal", async (_name, handler) => {
    const stderr = makeStderrSpy();
    const exit = await handler({
      args: makeArgs({ components: true, force: true, extraPositional: "x", extraPositional2: "y" }),
      plugins: [], serializers: [],
    });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("durable run state, which #2116 removed");
  });

  test("run list --components points at `chant list --components`", async () => {
    const stderr = makeStderrSpy();
    const exit = await runOpList({ args: makeArgs({ components: true }), plugins: [], serializers: [] });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("chant list --components");
    expect(listComponentsMock).not.toHaveBeenCalled();
  });
});

// ── the runtime seam (#2121) ────────────────────────────────────────────────

describe("run subcommands on the resolved runtime", () => {
  function makeStubRuntime(overrides: Record<string, unknown> = {}) {
    return {
      name: "stub",
      start: vi.fn(async (op: { name: string }) => ({
        op: op.name,
        runId: "stub-1",
        result: async () => ({
          op: op.name, runId: "stub-1", state: "completed", startedAt: "2026-01-01T00:00:00.000Z",
          endedAt: "2026-01-01T00:00:05.000Z",
        }),
      })),
      status: vi.fn(async (op: string) => ({
        op, runId: "stub-1", state: "running", startedAt: "2026-01-01T00:00:00.000Z",
      })),
      // A provider's `log` returns run-ledger records (#2118), newest first.
      log: vi.fn(async (op: string) => [
        {
          version: 1, id: "stub-1", op, env: "staging", status: "ok",
          started: "2026-01-01T00:00:00.000Z", ended: "2026-01-01T00:00:05.000Z",
          labels: {}, outcomes: {}, phases: [],
        },
      ]),
      list: vi.fn(async (ops: Array<{ name: string }>) =>
        new Map(ops.map((o) => [o.name, { op: o.name, runId: "stub-1", state: "completed", startedAt: "2026-01-01T00:00:00.000Z" }]))),
      cancel: vi.fn(async () => undefined),
      ...overrides,
    };
  }

  function stubPlugin(runtime: unknown) {
    return { name: "stub", opRuntime: runtime } as never;
  }

  beforeEach(() => {
    discoverOpsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: { lexicons: ["stub"] } });
    loadPluginsMock.mockReset().mockResolvedValue([]);
  });

  test("--on stub reaches the stub lexicon's start", async () => {
    const runtime = makeStubRuntime();
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    makeStdoutSpy();
    const exit = await runOp({
      args: makeArgs({ path: "hello", on: "stub" }),
      plugins: [stubPlugin(runtime)], serializers: [],
    });
    expect(exit).toBe(0);
    expect(runtime.start).toHaveBeenCalledTimes(1);
    expect((runtime.start.mock.calls[0][0] as { name: string }).name).toBe("hello");
  });

  test("--param reaches the runtime's start as params (#3539)", async () => {
    const runtime = makeStubRuntime();
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    makeStdoutSpy();
    const exit = await runOp({
      args: makeArgs({ path: "hello", on: "stub", env: "staging", param: ["agent=ops-bot", "tier=gold plus"] }),
      plugins: [stubPlugin(runtime)], serializers: [],
    });
    expect(exit).toBe(0);
    expect((runtime.start.mock.calls[0] as unknown[])[1]).toMatchObject({
      env: "staging",
      params: { agent: "ops-bot", tier: "gold plus" },
    });
  });

  test("no --param hands start no params", async () => {
    const runtime = makeStubRuntime();
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    makeStdoutSpy();
    await runOp({ args: makeArgs({ path: "hello", on: "stub" }), plugins: [stubPlugin(runtime)], serializers: [] });
    expect((runtime.start.mock.calls[0] as unknown[])[1]).not.toHaveProperty("params");
  });

  test("run status/log/list/cancel --on stub reach their methods", async () => {
    const runtime = makeStubRuntime();
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    makeStdoutSpy();
    makeStderrSpy();
    const ctx = (over: Partial<ParsedArgs>) => ({
      args: makeArgs({ on: "stub", ...over }),
      plugins: [stubPlugin(runtime)], serializers: [],
    });

    expect(await runOpStatus(ctx({ extraPositional: "hello" }))).toBe(0);
    expect(await runOpLog(ctx({ extraPositional: "hello" }))).toBe(0);
    expect(await runOpList(ctx({}))).toBe(0);
    expect(await runOpCancel(ctx({ extraPositional: "hello", force: true }))).toBe(0);

    expect(runtime.status).toHaveBeenCalledWith("hello", undefined);
    expect(runtime.log).toHaveBeenCalledWith("hello", undefined);
    expect(runtime.list).toHaveBeenCalledTimes(1);
    expect(runtime.cancel).toHaveBeenCalledWith("hello", { force: true });

    // --profile reaches each of them, so a run started under a profile is found under it.
    expect(await runOpStatus(ctx({ extraPositional: "hello", profile: "prod" }))).toBe(0);
    expect(await runOpLog(ctx({ extraPositional: "hello", limit: 3, profile: "prod" }))).toBe(0);
    expect(await runOpList(ctx({ profile: "prod" }))).toBe(0);
    expect(await runOpCancel(ctx({ extraPositional: "hello", force: true, profile: "prod" }))).toBe(0);
    expect(runtime.status).toHaveBeenLastCalledWith("hello", { profile: "prod" });
    expect(runtime.log).toHaveBeenLastCalledWith("hello", { limit: 3, profile: "prod" });
    expect(runtime.list).toHaveBeenLastCalledWith([expect.objectContaining({ name: "hello" })], { profile: "prod" });
    expect(runtime.cancel).toHaveBeenLastCalledWith("hello", { force: true, profile: "prod" });
  });

  test("--on nope → exit 1 naming the configured lexicons", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["aws", "k8s"] } });
    const stderr = makeStderrSpy();
    const exit = await runOp({
      args: makeArgs({ path: "hello", on: "nope" }),
      plugins: [], serializers: [],
    });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("is not a configured lexicon");
    expect(stderr.join("\n")).toContain("aws, k8s");
  });

  test("--on a lexicon with no opRuntime → exit 1 naming the lexicon", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    const stderr = makeStderrSpy();
    const exit = await runOp({
      args: makeArgs({ path: "hello", on: "plain" }),
      plugins: [{ name: "plain" } as never], serializers: [],
    });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain('lexicon "plain" does not host Op runs');
  });

  test("run.on in chant.config.ts is the default runtime when --on is not given (#2523)", async () => {
    const runtime = makeStubRuntime();
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["stub"], run: { on: "stub" } } });
    makeStdoutSpy();
    makeStderrSpy();
    const ctx = (over: Partial<ParsedArgs>) => ({ args: makeArgs(over), plugins: [stubPlugin(runtime)], serializers: [] });

    expect(await runOp(ctx({ path: "hello" }))).toBe(0);
    expect(await runOpStatus(ctx({ extraPositional: "hello" }))).toBe(0);
    expect(await runOpLog(ctx({ extraPositional: "hello" }))).toBe(0);
    expect(await runOpList(ctx({}))).toBe(0);
    expect(runtime.start).toHaveBeenCalledTimes(1);
    expect(runtime.status).toHaveBeenCalledWith("hello", undefined);
    expect(runtime.log).toHaveBeenCalledTimes(1);
    expect(runtime.list).toHaveBeenCalledTimes(1);
  });

  test("--on local overrides run.on and runs on the built-in runtime (#2523)", async () => {
    const runtime = makeStubRuntime();
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["stub"], run: { on: "stub" } } });
    makeStdoutSpy();
    makeStderrSpy();
    await runOpList({ args: makeArgs({ on: "local" }), plugins: [stubPlugin(runtime)], serializers: [] });
    expect(runtime.list).not.toHaveBeenCalled();
  });

  test("run.on naming an unconfigured lexicon gets --on's refusal, naming run.on (#2523)", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["aws"], run: { on: "nope" } } });
    const stderr = makeStderrSpy();
    const exit = await runOp({ args: makeArgs({ path: "hello" }), plugins: [], serializers: [] });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain('run.on "nope" in chant.config.ts: "nope" is not a configured lexicon');
    expect(stderr.join("\n")).toContain("Configured lexicons: aws");
    expect(stderr.join("\n")).toContain("--on local");
  });

  test("an explicit --on wins over run.on (#2523)", async () => {
    const chosen = makeStubRuntime();
    const other = makeStubRuntime();
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["stub", "other"], run: { on: "other" } } });
    makeStdoutSpy();
    makeStderrSpy();
    const plugins = [stubPlugin(chosen), { name: "other", opRuntime: other } as never];
    expect(await runOpList({ args: makeArgs({ on: "stub" }), plugins, serializers: [] })).toBe(0);
    expect(chosen.list).toHaveBeenCalledTimes(1);
    expect(other.list).not.toHaveBeenCalled();
  });

  test("run.on: local selects the built-in runtime (#2523)", async () => {
    const runtime = makeStubRuntime();
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["stub"], run: { on: "local" } } });
    makeStdoutSpy();
    makeStderrSpy();
    await runOpList({ args: makeArgs({}), plugins: [stubPlugin(runtime)], serializers: [] });
    expect(runtime.list).not.toHaveBeenCalled();
  });

  test("an invalid run block is refused, not run locally (#2523)", async () => {
    const { InvalidChantConfigError } = await vi.importActual<typeof import("../../config")>("../../config");
    const runtime = makeStubRuntime();
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    loadChantConfigMock.mockRejectedValue(
      new InvalidChantConfigError("Invalid chant config in /p/chant.config.ts: run.on: Expected string, received number", "run"),
    );
    const stderr = makeStderrSpy();
    makeStdoutSpy();
    expect(await runOpList({ args: makeArgs({}), plugins: [stubPlugin(runtime)], serializers: [] })).toBe(1);
    expect(stderr.join("\n")).toContain("Invalid chant config in /p/chant.config.ts: run.on");
    expect(runtime.list).not.toHaveBeenCalled();
    // --on local still runs: the flag needs nothing from the config.
    expect(await runOpList({ args: makeArgs({ on: "local" }), plugins: [stubPlugin(runtime)], serializers: [] })).toBe(0);
  });

  test("run.on naming a lexicon with no opRuntime gets --on's refusal, naming run.on (#2523)", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["plain"], run: { on: "plain" } } });
    const stderr = makeStderrSpy();
    const exit = await runOp({ args: makeArgs({ path: "hello" }), plugins: [{ name: "plain" } as never], serializers: [] });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain('run.on "plain" in chant.config.ts: lexicon "plain" does not host Op runs');
  });

  test("--components on a runtime that cannot host them → one line, exit 1", async () => {
    const runtime = makeStubRuntime();
    const stderr = makeStderrSpy();
    const exit = await runOpComponents({
      args: makeArgs({ path: "search-service", components: true, on: "stub" }),
      plugins: [stubPlugin(runtime)], serializers: [],
    });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain('--components is not supported on the "stub" runtime');
    expect(runComponentsMock).not.toHaveBeenCalled();
  });
});

describe("runOpApprove", () => {
  beforeEach(() => {
    recordGateApprovalMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: { lexicons: ["stub"] } });
    loadPluginsMock.mockReset().mockResolvedValue([]);
  });

  test("missing op or gate name → exit 1, nothing recorded", async () => {
    const stderr = makeStderrSpy();
    const exit = await runOpApprove({
      args: makeArgs({ extraPositional: "alb-deploy" }),
      plugins: [], serializers: [],
    });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("chant run approve <op> <gate>");
    expect(recordGateApprovalMock).not.toHaveBeenCalled();
  });

  test("writes the resolution, then calls the provider's resolveGate", async () => {
    const record = { version: 1, op: "alb-deploy", gate: "release", resolvedBy: "alex", timestamp: "2026-01-01T00:00:00.000Z" };
    recordGateApprovalMock.mockResolvedValue({ ok: true, record });
    const resolveGate = vi.fn(async () => undefined);
    const stderr = makeStderrSpy();

    const exit = await runOpApprove({
      args: makeArgs({ on: "stub", extraPositional: "alb-deploy", extraPositional2: "release", approver: "alex" }),
      plugins: [{ name: "stub", opRuntime: { name: "stub", resolveGate } } as never], serializers: [],
    });

    expect(exit).toBe(0);
    expect(recordGateApprovalMock).toHaveBeenCalledWith("alb-deploy", "release", {
      actor: "alex", note: undefined, url: undefined,
    });
    expect(resolveGate).toHaveBeenCalledWith("alb-deploy", "release", record);
    expect(stderr.join("\n")).toContain('Runtime "stub" was notified');
  });

  test("--env on the approve line reaches resolveGate (#3539)", async () => {
    const record = { version: 1, op: "alb-deploy", gate: "release", resolvedBy: "alex", timestamp: "2026-01-01T00:00:00.000Z" };
    recordGateApprovalMock.mockResolvedValue({ ok: true, record });
    const resolveGate = vi.fn(async () => undefined);
    makeStderrSpy();

    const exit = await runOpApprove({
      args: makeArgs({ on: "stub", extraPositional: "alb-deploy", extraPositional2: "release", approver: "alex", env: "prod" }),
      plugins: [{ name: "stub", opRuntime: { name: "stub", resolveGate } } as never], serializers: [],
    });

    expect(exit).toBe(0);
    expect(resolveGate).toHaveBeenCalledWith("alb-deploy", "release", record, { env: "prod" });
  });

  test("a provider with no resolveGate still records the fact and exits 0", async () => {
    const record = { version: 1, op: "alb-deploy", gate: "release", resolvedBy: "ci", timestamp: "2026-01-01T00:00:00.000Z" };
    recordGateApprovalMock.mockResolvedValue({ ok: true, record });
    const stderr = makeStderrSpy();

    const exit = await runOpApprove({
      args: makeArgs({ extraPositional: "alb-deploy", extraPositional2: "release" }),
      plugins: [], serializers: [],
    });

    expect(exit).toBe(0);
    expect(recordGateApprovalMock).toHaveBeenCalledTimes(1);
    expect(stderr.join("\n")).toContain("when the op next runs");
  });

  test("a refused ledger write → exit 1 without waking the runtime", async () => {
    recordGateApprovalMock.mockResolvedValue({ ok: false });
    const resolveGate = vi.fn(async () => undefined);
    const exit = await runOpApprove({
      args: makeArgs({ on: "stub", extraPositional: "alb-deploy", extraPositional2: "release" }),
      plugins: [{ name: "stub", opRuntime: { name: "stub", resolveGate } } as never], serializers: [],
    });
    expect(exit).toBe(1);
    expect(resolveGate).not.toHaveBeenCalled();
  });
});

// ── chant run --components <name|all> (#585) ────────────────────────────────

describe("runOp dispatcher: --components routes to runOpComponents", () => {
  beforeEach(() => {
    runComponentsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: {} });
    maybeRecordAutoReleaseMock.mockReset().mockResolvedValue({ recorded: false, reason: "no-digest" });
    maybePersistBuildManifestMock.mockReset().mockResolvedValue({ persisted: false, reason: "no-manifest" });
  });

  test("runOp with --components dispatches to runComponents, not Op discovery", async () => {
    discoverOpsMock.mockReset();
    runComponentsMock.mockResolvedValue({ success: true, selected: ["svc"], run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" } });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const exit = await runOp({ args: makeArgs({ path: "svc", components: true }), plugins: [], serializers: [] });

    expect(exit).toBe(0);
    expect(runComponentsMock).toHaveBeenCalledWith(expect.any(String), "svc", { env: undefined, componentOutputs: {}, buildParams: [], rowLease: { take: expect.any(Function) } });
    expect(discoverOpsMock).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  test("a list selector prints the resolved order and the added dependencies before running (#3950)", async () => {
    discoverOpsMock.mockReset();
    const stderr = makeStderrSpy();
    let printedBeforeRun = "";
    runComponentsMock.mockImplementation(async (_path: string, _selector: string, options: { onPlan?: (plan: unknown) => void }) => {
      options.onPlan?.({ order: ["db", "api", "web"], waves: [["db"], ["api", "web"]], added: ["db"] });
      printedBeforeRun = stderr.join("\n");
      return { success: true, selected: ["db", "api", "web"], run: { order: ["db", "api", "web"], waves: [["db"], ["api", "web"]], results: [], ok: true, status: "ok" } };
    });

    const exit = await runOp({ args: makeArgs({ path: "api,web", components: true }), plugins: [], serializers: [] });

    expect(exit).toBe(0);
    expect(runComponentsMock).toHaveBeenCalledWith(expect.any(String), "api,web", expect.objectContaining({ onPlan: expect.any(Function) }));
    expect(printedBeforeRun).toContain("run order: db, then api + web");
    expect(printedBeforeRun).toContain("added as dependencies: db");
    vi.restoreAllMocks();
  });

  // chant #1116 — the component driver never checked --report, so it was
  // silently ignored and the command fell through to a real dispatch.
  // Hard-error instead, before runComponents is ever reached.
  test("--report combined with --components → exit 1 before any dispatch, no fall-through (#1116)", async () => {
    discoverOpsMock.mockReset();
    const stderr = makeStderrSpy();

    const exit = await runOp({ args: makeArgs({ path: "svc", components: true, report: true }), plugins: [], serializers: [] });

    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("not supported with --components");
    expect(stderr.join("\n")).toContain("#1116");
    expect(discoverOpsMock).not.toHaveBeenCalled();
    expect(runComponentsMock).not.toHaveBeenCalled();
  });

  // Plain --components (no --report) must be unaffected: it still reaches a
  // real dispatch through runComponents — mocked here, never a real cloud call.
  test("plain --components (no --report) still dispatches to runComponents (#1116 regression guard)", async () => {
    discoverOpsMock.mockReset();
    runComponentsMock.mockResolvedValue({ success: true, selected: ["svc"], run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" } });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const exit = await runOp({ args: makeArgs({ path: "svc", components: true, report: false }), plugins: [], serializers: [] });

    expect(exit).toBe(0);
    expect(runComponentsMock).toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

// #3521: a gated component's approve line and mismatch line name `--sign` on
// a sealed gate and leave it off otherwise.
describe("runOp --components gate hints (#3521)", () => {
  beforeEach(() => {
    runComponentsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: {} });
    maybeRecordAutoReleaseMock.mockReset().mockResolvedValue({ recorded: false, reason: "no-digest" });
    maybePersistBuildManifestMock.mockReset().mockResolvedValue({ persisted: false, reason: "no-manifest" });
  });

  async function runGatedComponent(): Promise<string> {
    runComponentsMock.mockResolvedValue({
      success: false,
      selected: ["svc"],
      gated: {
        component: "svc",
        gate: {
          version: 1, kind: "pending", op: "svc", gate: "approve-prod", environment: "prod",
          timestamp: "2026-09-05T10:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z",
        },
        mismatch: { approved: "sha256:aaa", planned: "sha256:bbb", resolvedBy: "alex", timestamp: "2026-09-05T11:00:00.000Z", environment: "prod" },
      },
    });
    const stderr = makeStderrSpy();
    expect(await runOp({ args: makeArgs({ path: "svc", components: true }), plugins: [], serializers: [] })).toBe(3);
    return stderr.join("\n");
  }

  test("unsealed gate: the approve line and the mismatch line carry no --sign", async () => {
    const out = await runGatedComponent();
    expect(out).toContain("approve : chant approve svc approve-prod --env prod");
    expect(out).toContain("needs a fresh one: chant approve svc approve-prod --env prod");
    expect(out).not.toContain("--sign");
  });

  test("sealed gate: the approve line and the mismatch line end in --sign", async () => {
    sealedGates.add("approve-prod");
    try {
      const out = await runGatedComponent();
      expect(out).toContain("approve : chant approve svc approve-prod --env prod --sign");
      expect(out).toContain("needs a fresh one: chant approve svc approve-prod --env prod --plan sha256:bbb --sign");
    } finally {
      sealedGates.clear();
    }
  });
});

describe("runOpComponents", () => {
  beforeEach(() => {
    runComponentsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: {} });
    maybeRecordAutoReleaseMock.mockReset().mockResolvedValue({ recorded: false, reason: "no-digest" });
    maybePersistBuildManifestMock.mockReset().mockResolvedValue({ persisted: false, reason: "no-manifest" });
  });

  test("no component name → exit 1 with hint", async () => {
    const stderr = makeStderrSpy();
    const exit = await runOpComponents({ args: makeArgs({ path: "." }), plugins: [], serializers: [] });
    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain("Component name is required");
    expect(runComponentsMock).not.toHaveBeenCalled();
  });

  // ── build-time parameters (chant #1108) — resolved BEFORE dispatch ────────

  describe("build-time parameters", () => {
    test("chant.config.ts's declared buildParams resolve and log before dispatching to runComponents", async () => {
      loadChantConfigMock.mockResolvedValue({
        config: { buildParams: { tier: { type: "string", default: "light" } } },
      });
      runComponentsMock.mockResolvedValue({
        success: true,
        selected: ["svc"],
        run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
      });
      const stderr = makeStderrSpy();

      const exit = await runOpComponents({ args: makeArgs({ path: "svc" }), plugins: [], serializers: [] });

      expect(exit).toBe(0);
      expect(runComponentsMock).toHaveBeenCalledWith(expect.any(String), "svc", expect.objectContaining({
        buildParams: [{ name: "tier", value: "light", source: "default" }],
      }));
      // The echo is a one-line count (#1424); the provenance forwarded above
      // is where the value is asserted.
      expect(stderr.join("\n")).toContain("1 build parameter resolved (1 default)");
    });

    test("--param overrides a declared default and is threaded through to runComponents", async () => {
      loadChantConfigMock.mockResolvedValue({
        config: { buildParams: { tier: { type: "string", default: "light" } } },
      });
      runComponentsMock.mockResolvedValue({
        success: true,
        selected: ["svc"],
        run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
      });
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);
      const stderr = makeStderrSpy();

      const exit = await runOpComponents({
        args: makeArgs({ path: "svc", param: ["tier=production"] }),
        plugins: [],
        serializers: [],
      });

      expect(exit).toBe(0);
      expect(runComponentsMock).toHaveBeenCalledWith(expect.any(String), "svc", expect.objectContaining({
        buildParams: [{ name: "tier", value: "production", source: "cli" }],
      }));
      expect(stderr.join("\n")).toContain("1 build parameter resolved (1 from cli)");
      vi.restoreAllMocks();
    });

    test("an unresolved required build-time parameter → exit 1 with a formatted error naming it, never reaches runComponents (the previously-{} probe, now a hard stop instead)", async () => {
      loadChantConfigMock.mockResolvedValue({
        config: { buildParams: { tier: { type: "string" } } },
      });
      const stderr = makeStderrSpy();

      const exit = await runOpComponents({ args: makeArgs({ path: "svc" }), plugins: [], serializers: [] });

      expect(exit).toBe(1);
      expect(stderr.join("\n")).toMatch(/"tier"/);
      expect(runComponentsMock).not.toHaveBeenCalled();
    });

    test("an enum violation on --param → exit 1 with a formatted error, never reaches runComponents", async () => {
      loadChantConfigMock.mockResolvedValue({
        config: { buildParams: { tier: { type: "string", enum: ["light", "production"] } } },
      });
      const stderr = makeStderrSpy();

      const exit = await runOpComponents({
        args: makeArgs({ path: "svc", param: ["tier=bogus"] }),
        plugins: [],
        serializers: [],
      });

      expect(exit).toBe(1);
      expect(stderr.join("\n")).toMatch(/"tier"/);
      expect(stderr.join("\n")).toMatch(/bogus/);
      expect(runComponentsMock).not.toHaveBeenCalled();
    });
  });

  test("happy path: single component, human output, exit 0", async () => {
    runComponentsMock.mockResolvedValue({
      success: true,
      selected: ["svc"],
      run: {
        order: ["svc"],
        waves: [["svc"]],
        results: [{ component: "svc", ok: true, status: "ok", records: [{ component: "svc", phase: "Apply", kind: "cfn-deploy", status: "ok", durationMs: 5 }] }],
        ok: true,
        status: "ok",
      },
    });
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const exit = await runOpComponents({ args: makeArgs({ path: "svc" }), plugins: [], serializers: [] });

    expect(exit).toBe(0);
    expect(runComponentsMock).toHaveBeenCalledWith(expect.any(String), "svc", { env: undefined, componentOutputs: {}, buildParams: [], rowLease: { take: expect.any(Function) } });
    const printed = stderrWrite.mock.calls.map((c) => String(c[0])).join("");
    expect(printed).toContain("interpret run completed");
    vi.restoreAllMocks();
  });

  test("threads --env through to runComponents", async () => {
    runComponentsMock.mockResolvedValue({ success: true, selected: ["svc"], run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" } });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await runOpComponents({ args: makeArgs({ path: "svc", env: "staging" }), plugins: [], serializers: [] });

    expect(runComponentsMock).toHaveBeenCalledWith(expect.any(String), "svc", { env: "staging", componentOutputs: {}, buildParams: [], rowLease: { take: expect.any(Function) } });
    vi.restoreAllMocks();
  });

  test("--json emits the DriverRunResult as JSON on stdout", async () => {
    const run = { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" };
    runComponentsMock.mockResolvedValue({ success: true, selected: ["svc"], run });
    const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    const exit = await runOpComponents({ args: makeArgs({ path: "svc", json: true }), plugins: [], serializers: [] });

    expect(exit).toBe(0);
    const printed = stdoutWrite.mock.calls.map((c) => String(c[0])).join("");
    expect(JSON.parse(printed.trim())).toEqual(run);
    vi.restoreAllMocks();
  });

  // ── --progress-json (M3, behold roadmap) ──────────────────────────────────

  test("--progress-json streams NDJSON progress events to stdout as runComponents emits them", async () => {
    runComponentsMock.mockImplementation(
      async (_path: string, _selector: string, options: { onProgress?: (e: unknown) => void }) => {
        options.onProgress?.({ type: "run-start", waves: [["svc"]] });
        options.onProgress?.({ type: "run-done", status: "ok" });
        return {
          success: true,
          selected: ["svc"],
          run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
        };
      },
    );
    const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const exit = await runOpComponents({
      args: makeArgs({ path: "svc", progressJson: true }),
      plugins: [],
      serializers: [],
    });

    expect(exit).toBe(0);
    const lines = stdoutWrite.mock.calls.map((c) => String(c[0])).filter((s) => s.trim().length > 0);
    expect(lines.map((l) => JSON.parse(l))).toEqual([
      { type: "run-start", waves: [["svc"]] },
      { type: "run-done", status: "ok" },
    ]);
    // Every line is a single, complete JSON object — real NDJSON, not one big blob.
    for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
    vi.restoreAllMocks();
  });

  test("--events-json streams the run-event stream as runComponents emits it, and ends one that never reached a component (#4041)", async () => {
    runComponentsMock.mockImplementation(
      async (_path: string, _selector: string, options: { onRunEvent?: (b: unknown) => void }) => {
        options.onRunEvent?.({ type: "run-start", waves: [["svc"]] });
        options.onRunEvent?.({ type: "run-settle", status: "ok", durationMs: null });
        return {
          success: true,
          selected: ["svc"],
          run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
        };
      },
    );
    const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    expect(await runOpComponents({ args: makeArgs({ path: "svc", eventsJson: true }), plugins: [], serializers: [] })).toBe(0);
    const events = checkRunEventLines(stdoutWrite.mock.calls.map((c) => String(c[0])));
    expect(events[0]).toMatchObject({ type: "run-start", kind: "component", name: "svc", waves: [["svc"]] });
    expect(events.at(-1)).toMatchObject({ type: "run-settle", status: "ok" });

    stdoutWrite.mockClear();
    runComponentsMock.mockReset().mockResolvedValue({ success: false, selected: [], error: "no component named svc" });
    expect(await runOpComponents({ args: makeArgs({ path: "svc", eventsJson: true }), plugins: [], serializers: [] })).toBe(1);
    const failed = checkRunEventLines(stdoutWrite.mock.calls.map((c) => String(c[0])));
    expect(failed.map((e) => e.type)).toEqual(["run-start", "run-settle"]);
    expect(failed.at(-1)).toMatchObject({ status: "failed", error: "no component named svc" });
    vi.restoreAllMocks();
  });

  test("without --progress-json, runComponents receives onProgress: undefined and nothing streams", async () => {
    runComponentsMock.mockResolvedValue({
      success: true,
      selected: ["svc"],
      run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
    });
    const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await runOpComponents({ args: makeArgs({ path: "svc" }), plugins: [], serializers: [] });

    expect(runComponentsMock).toHaveBeenCalledWith(expect.any(String), "svc", {
      env: undefined,
      componentOutputs: {},
      onProgress: undefined,
      buildParams: [],
      // In a git work tree the run leases its rows (#4594).
      rowLease: { take: expect.any(Function) },
    });
    expect(stdoutWrite).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  test("all: dispatches the 'all' selector and renders every component", async () => {
    runComponentsMock.mockResolvedValue({
      success: true,
      selected: ["shared-alb", "search-service"],
      run: {
        order: ["shared-alb", "search-service"],
        waves: [["shared-alb"], ["search-service"]],
        results: [
          { component: "shared-alb", ok: true, status: "ok", records: [] },
          { component: "search-service", ok: true, status: "ok", records: [] },
        ],
        ok: true,
        status: "ok",
      },
    });
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const exit = await runOpComponents({ args: makeArgs({ path: "all" }), plugins: [], serializers: [] });

    expect(exit).toBe(0);
    expect(runComponentsMock).toHaveBeenCalledWith(expect.any(String), "all", { env: undefined, componentOutputs: {}, buildParams: [], rowLease: { take: expect.any(Function) } });
    const printed = stderrWrite.mock.calls.map((c) => String(c[0])).join("");
    expect(printed).toContain("shared-alb");
    expect(printed).toContain("search-service");
    vi.restoreAllMocks();
  });

  test("a failed component run → exit 1", async () => {
    runComponentsMock.mockResolvedValue({
      success: false,
      selected: ["svc"],
      run: {
        order: ["svc"],
        waves: [["svc"]],
        results: [{ component: "svc", ok: false, status: "fail", records: [{ component: "svc", phase: "Apply", kind: "cfn-deploy", status: "fail", durationMs: 5, error: "boom" }] }],
        ok: false,
        status: "fail",
        failedComponent: "svc",
      },
    });
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const exit = await runOpComponents({ args: makeArgs({ path: "svc" }), plugins: [], serializers: [] });

    expect(exit).toBe(1);
    const printed = stderrWrite.mock.calls.map((c) => String(c[0])).join("");
    expect(printed).toContain("interpret run failed");
    vi.restoreAllMocks();
  });

  test("unknown component → exit 1 with the runComponents error message", async () => {
    runComponentsMock.mockResolvedValue({ success: false, selected: [], error: 'Component "missing" not found. Known components: svc' });
    const stderr = makeStderrSpy();

    const exit = await runOpComponents({ args: makeArgs({ path: "missing" }), plugins: [], serializers: [] });

    expect(exit).toBe(1);
    expect(stderr.join("\n")).toContain('Component "missing" not found');
  });

  test("a gate in the component → exit 3 and the approve line (#2119)", async () => {
    runComponentsMock.mockResolvedValue({
      success: false,
      selected: ["svc"],
      gated: {
        component: "svc",
        gate: {
          version: 1, kind: "pending", op: "svc", gate: "release-approval",
          timestamp: "2026-09-05T12:00:00.000Z", expiresAt: "2026-09-07T12:00:00.000Z",
        },
      },
    });
    const stderr = makeStderrSpy();

    const exit = await runOpComponents({ args: makeArgs({ path: "svc" }), plugins: [], serializers: [] });

    expect(exit).toBe(3);
    const out = stderr.join("\n");
    expect(out).toContain('gated on "release-approval"');
    expect(out).toContain("chant approve svc release-approval");
    expect(out).toContain("expires : 2026-09-07T12:00:00.000Z");
  });

  // ── auto-release recording post-run (#597) ────────────────────────────────

  describe("auto-release recording", () => {
    test("a successful run → maybeRecordAutoRelease is called once per successful component, with the run's records", async () => {
      runComponentsMock.mockResolvedValue({
        success: true,
        selected: ["svc"],
        run: {
          order: ["svc"],
          waves: [["svc"]],
          results: [{ component: "svc", ok: true, status: "ok", records: [{ component: "svc", phase: "Publish", kind: "publish-image", status: "ok", durationMs: 5, output: { digest: "sha256:abc" } }] }],
          ok: true,
          status: "ok",
        },
      });
      maybeRecordAutoReleaseMock.mockResolvedValue({ recorded: true, commit: "a".repeat(40), record: { version: 1, component: "svc", env: "staging", digest: "sha256:abc", gitSha: "x", runId: "local-1", timestamp: "t", actor: "a" } });
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);

      const exit = await runOpComponents({ args: makeArgs({ path: "svc", env: "staging" }), plugins: [], serializers: [] });

      expect(exit).toBe(0);
      expect(maybeRecordAutoReleaseMock).toHaveBeenCalledTimes(1);
      const [runInfo, options] = maybeRecordAutoReleaseMock.mock.calls[0];
      expect(runInfo).toMatchObject({ component: "svc", env: "staging", success: true });
      expect(runInfo.records).toEqual([{ component: "svc", phase: "Publish", kind: "publish-image", status: "ok", durationMs: 5, output: { digest: "sha256:abc" } }]);
      expect(options).toMatchObject({ disabled: false });
      vi.restoreAllMocks();
    });

    test("a failed run → maybeRecordAutoRelease is never called (failed components write nothing)", async () => {
      runComponentsMock.mockResolvedValue({
        success: false,
        selected: ["svc"],
        run: {
          order: ["svc"],
          waves: [["svc"]],
          results: [{ component: "svc", ok: false, status: "fail", records: [{ component: "svc", phase: "Apply", kind: "cfn-deploy", status: "fail", durationMs: 5, error: "boom" }] }],
          ok: false,
          status: "fail",
          failedComponent: "svc",
        },
      });
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);

      const exit = await runOpComponents({ args: makeArgs({ path: "svc" }), plugins: [], serializers: [] });

      expect(exit).toBe(1);
      expect(maybeRecordAutoReleaseMock).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    });

    test("--no-release-record → maybeRecordAutoRelease is called with disabled: true", async () => {
      runComponentsMock.mockResolvedValue({
        success: true,
        selected: ["svc"],
        run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
      });
      maybeRecordAutoReleaseMock.mockResolvedValue({ recorded: false, reason: "opted-out" });
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);

      const exit = await runOpComponents({ args: makeArgs({ path: "svc", noReleaseRecord: true }), plugins: [], serializers: [] });

      expect(exit).toBe(0);
      expect(maybeRecordAutoReleaseMock).toHaveBeenCalledTimes(1);
      const [, options] = maybeRecordAutoReleaseMock.mock.calls[0];
      expect(options).toMatchObject({ disabled: true });
      vi.restoreAllMocks();
    });

    test("chant.config.ts release.autoRecord: false → disabled without the CLI flag", async () => {
      runComponentsMock.mockResolvedValue({
        success: true,
        selected: ["svc"],
        run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
      });
      loadChantConfigMock.mockResolvedValue({ config: { release: { autoRecord: false } } });
      maybeRecordAutoReleaseMock.mockResolvedValue({ recorded: false, reason: "opted-out" });
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);

      await runOpComponents({ args: makeArgs({ path: "svc" }), plugins: [], serializers: [] });

      const [, options] = maybeRecordAutoReleaseMock.mock.calls[0];
      expect(options).toMatchObject({ disabled: true });
      vi.restoreAllMocks();
    });

    test("--digest-file writes <component>=<digest> for each release the run recorded (#2602)", async () => {
      runComponentsMock.mockResolvedValue({
        success: true,
        selected: ["svc", "infra"],
        run: {
          order: ["svc", "infra"],
          waves: [["svc", "infra"]],
          results: [
            { component: "svc", ok: true, status: "ok", records: [] },
            { component: "infra", ok: true, status: "ok", records: [] },
          ],
          ok: true,
          status: "ok",
        },
      });
      maybeRecordAutoReleaseMock.mockImplementation(async (info: { component: string }) =>
        info.component === "svc"
          ? { recorded: true, commit: "a".repeat(40), record: { version: 1, component: "svc", env: "staging", digest: "sha256:abc", gitSha: "x", runId: "local-1", timestamp: "t", actor: "a" } }
          : { recorded: false, reason: "no-digest" });
      writeFileSyncMock.mockClear();
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);

      const exit = await runOpComponents({ args: makeArgs({ path: "all", env: "staging", digestFile: "out/svc.digest" }), plugins: [], serializers: [] });

      expect(exit).toBe(0);
      const call = writeFileSyncMock.mock.calls.find(([path]) => String(path).endsWith("out/svc.digest"));
      expect(call?.[1]).toBe("svc=sha256:abc\n");
      vi.restoreAllMocks();
    });

    test("--digest-file is written empty when nothing was recorded (#2602)", async () => {
      runComponentsMock.mockResolvedValue({
        success: true,
        selected: ["svc"],
        run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
      });
      maybeRecordAutoReleaseMock.mockResolvedValue({ recorded: false, reason: "opted-out" });
      writeFileSyncMock.mockClear();
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);

      await runOpComponents({ args: makeArgs({ path: "svc", digestFile: "svc.digest" }), plugins: [], serializers: [] });

      const call = writeFileSyncMock.mock.calls.find(([path]) => String(path).endsWith("svc.digest"));
      expect(call?.[1]).toBe("");
      vi.restoreAllMocks();
    });

    test("a release-write error is surfaced as a warning but does not change the exit code", async () => {
      runComponentsMock.mockResolvedValue({
        success: true,
        selected: ["svc"],
        run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
      });
      maybeRecordAutoReleaseMock.mockResolvedValue({ recorded: false, reason: "error", error: "ledger push failed" });
      const stderr = makeStderrSpy();
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);

      const exit = await runOpComponents({ args: makeArgs({ path: "svc" }), plugins: [], serializers: [] });

      expect(exit).toBe(0);
      expect(stderr.join("\n")).toContain("ledger push failed");
      vi.restoreAllMocks();
    });
  });

  // ── build-manifest persistence post-run (#609) ──────────────────────────────

  describe("build-manifest persistence", () => {
    test("a successful run → maybePersistBuildManifest is called once per successful component, with the run's records", async () => {
      const buildOutput = { archivePath: "image.tar", digest: "sha256:abc", manifest: { version: 1, component: "svc", createdAt: "t", contents: [], manifestDigest: "sha256:manifestabc" } };
      runComponentsMock.mockResolvedValue({
        success: true,
        selected: ["svc"],
        run: {
          order: ["svc"],
          waves: [["svc"]],
          results: [{ component: "svc", ok: true, records: [{ component: "svc", phase: "Build", kind: "docker-build", status: "ok", durationMs: 5, output: buildOutput }] }],
          ok: true,
          status: "ok",
        },
      });
      maybePersistBuildManifestMock.mockResolvedValue({ persisted: true, commit: "a".repeat(40), manifestDigest: "sha256:manifestabc" });
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);

      const exit = await runOpComponents({ args: makeArgs({ path: "svc", env: "staging" }), plugins: [], serializers: [] });

      expect(exit).toBe(0);
      expect(maybePersistBuildManifestMock).toHaveBeenCalledTimes(1);
      const [runInfo, options] = maybePersistBuildManifestMock.mock.calls[0];
      expect(runInfo).toMatchObject({ success: true });
      expect(runInfo.records).toEqual([{ component: "svc", phase: "Build", kind: "docker-build", status: "ok", durationMs: 5, output: buildOutput }]);
      expect(options).toMatchObject({ disabled: false });
      vi.restoreAllMocks();
    });

    test("a failed run → maybePersistBuildManifest is never called (failed/dry-run deploys persist nothing)", async () => {
      runComponentsMock.mockResolvedValue({
        success: false,
        selected: ["svc"],
        run: {
          order: ["svc"],
          waves: [["svc"]],
          results: [{ component: "svc", ok: false, status: "fail", records: [{ component: "svc", phase: "Apply", kind: "cfn-deploy", status: "fail", durationMs: 5, error: "boom" }] }],
          ok: false,
          status: "fail",
          failedComponent: "svc",
        },
      });
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);

      const exit = await runOpComponents({ args: makeArgs({ path: "svc" }), plugins: [], serializers: [] });

      expect(exit).toBe(1);
      expect(maybePersistBuildManifestMock).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    });

    test("--no-release-record also disables manifest persistence (shared opt-out)", async () => {
      runComponentsMock.mockResolvedValue({
        success: true,
        selected: ["svc"],
        run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
      });
      maybePersistBuildManifestMock.mockResolvedValue({ persisted: false, reason: "opted-out" });
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);

      const exit = await runOpComponents({ args: makeArgs({ path: "svc", noReleaseRecord: true }), plugins: [], serializers: [] });

      expect(exit).toBe(0);
      expect(maybePersistBuildManifestMock).toHaveBeenCalledTimes(1);
      const [, options] = maybePersistBuildManifestMock.mock.calls[0];
      expect(options).toMatchObject({ disabled: true });
      vi.restoreAllMocks();
    });

    test("a manifest-write error is surfaced as a warning but does not change the exit code", async () => {
      runComponentsMock.mockResolvedValue({
        success: true,
        selected: ["svc"],
        run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
      });
      maybePersistBuildManifestMock.mockResolvedValue({ persisted: false, reason: "error", error: "manifest push failed" });
      const stderr = makeStderrSpy();
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);

      const exit = await runOpComponents({ args: makeArgs({ path: "svc" }), plugins: [], serializers: [] });

      expect(exit).toBe(0);
      expect(stderr.join("\n")).toContain("manifest push failed");
      vi.restoreAllMocks();
    });
  });
});

/**
 * chant #3675 — a completed run that found drift exits 0 unless asked to
 * fail: `--fail-on-drift` on the command line, or `failOn: "drift"` on the Op.
 * The drift arrives the way a WatchOp's does, as a `Drift` outcome attribute.
 */
describe("runOp: --fail-on-drift (#3675)", () => {
  function driftOp(name: string, drifted: boolean, extra: Record<string, unknown> = {}) {
    const step = {
      kind: "activity",
      fn: "shellCmd",
      args: { cmd: `echo '{"drifted":${drifted}}'`, json: true },
      outcomeAttribute: { name: "Drift", from: "json.drifted" },
    };
    const [opName, discovered] = localOp(name, [step]);
    return [opName, { config: { ...discovered.config, ...extra } }] as const;
  }

  beforeEach(() => {
    discoverOpsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: {} });
    loadPluginsMock.mockReset().mockResolvedValue([]);
  });

  afterEach(() => vi.restoreAllMocks());

  test("drift without the flag or failOn still exits 0", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([driftOp("watch", true)]), errors: [] });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    expect(await runOp({ args: makeArgs({ path: "watch" }), plugins: [], serializers: [] })).toBe(0);
  });

  test("--fail-on-drift exits 2 when the Drift outcome is true, and says why", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([driftOp("watch", true)]), errors: [] });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const stderr = makeStderrSpy();
    expect(await runOp({ args: makeArgs({ path: "watch", failOnDrift: true }), plugins: [], serializers: [] })).toBe(2);
    expect(stderr.join("\n")).toContain("exiting 2 because --fail-on-drift");
  });

  test("--fail-on-drift exits 0 when the run found no drift", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([driftOp("watch", false)]), errors: [] });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    expect(await runOp({ args: makeArgs({ path: "watch", failOnDrift: true }), plugins: [], serializers: [] })).toBe(0);
  });

  test("an Op declaring failOn: \"drift\" exits 2 with no flag", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([driftOp("watch", true, { failOn: "drift" })]), errors: [] });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    expect(await runOp({ args: makeArgs({ path: "watch" }), plugins: [], serializers: [] })).toBe(2);
  });

  /** `watch` on a runtime that starts a machine per run, whose machine left a record. */
  async function onMachine(drifted: boolean, args: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<number> {
    const { createMachinePerRunRuntime } = await import("../../op/host/machine-runtime");
    const { fakeRunMachineHost, memoryRunLedger } = await import("../../op/host/fake");
    const host = fakeRunMachineHost({
      onStart: (m) => {
        m.print(`${JSON.stringify({
          version: 1, id: m.spec.run.runId, op: "watch", env: "local", started: "2026-12-01T10:00:00.000Z", ended: "2026-12-01T10:01:00.000Z", status: "ok", labels: {},
          outcomes: { Drift: drifted }, phases: [{ name: "Watch", status: "ok", steps: [{ fn: "lifecycleDiff", status: "ok", durationMs: 1, outcome: { name: "Drift", value: drifted } }] }],
        })}\n`);
        m.end({ kind: "exited", exitCode: 0 });
      },
    });
    const git: Record<string, string> = { "remote get-url origin": "https://github.com/acme/infra.git", "rev-parse HEAD": "0".repeat(40) };
    const opRuntime = createMachinePerRunRuntime({ name: "box", config: {}, env: {}, ledger: memoryRunLedger(), stderr: () => {}, git: async (a) => git[a.join(" ")] ?? "", resolve: () => ({ host }) });
    discoverOpsMock.mockResolvedValue({ ops: new Map([driftOp("watch", drifted, extra)]), errors: [] });
    makeStdoutSpy();
    makeStderrSpy();
    return runOp({ args: makeArgs({ path: "watch", on: "box", ...args }), plugins: [{ name: "box", opRuntime } as never], serializers: [] });
  }

  test("both ask for exit 2 on a hosted runtime too, and only for drift", async () => {
    expect(await onMachine(true, { failOnDrift: true })).toBe(2);
    expect(await onMachine(true, {}, { failOn: "drift" })).toBe(2);
    expect(await onMachine(true, {})).toBe(0);
    expect(await onMachine(false, { failOnDrift: true })).toBe(0);
  });

  test("the hosted runtime is told, so the machine's exit code says it when the record does not arrive", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([driftOp("watch", true)]), errors: [] });
    makeStdoutSpy();
    makeStderrSpy();
    const start = vi.fn(async (_op: unknown, _opts: Record<string, unknown>) => ({ op: "watch", runId: "r", result: async () => ({ op: "watch", runId: "r", state: "completed" as const, startedAt: "2026-01-01T00:00:00.000Z", drift: true as const }) }));
    const plugins = [{ name: "stub", opRuntime: { name: "stub", start } } as never];
    expect(await runOp({ args: makeArgs({ path: "watch", on: "stub", failOnDrift: true }), plugins, serializers: [] })).toBe(2);
    expect(start.mock.calls[0][1]).toMatchObject({ failOnDrift: true });
    expect(await runOp({ args: makeArgs({ path: "watch", on: "stub" }), plugins, serializers: [] })).toBe(0);
    expect(start.mock.calls[1][1]).not.toHaveProperty("failOnDrift");
  });
});

/**
 * chant #3955 — `--no-record` runs every step and records nothing on
 * `chant/lifecycle`. The run says so before it starts and after it ends, a
 * gate fails rather than recording a pending fact nobody could approve, and
 * a runtime that would record elsewhere is refused.
 */
describe("runOp on a machine started for the run (#5716)", () => {
  afterEach(() => {
    delete process.env.CHANT_HOSTED_RUN_ID;
    vi.restoreAllMocks();
  });

  /** A runtime that keeps what `start` was handed, and the variable as an op would see it. */
  function capture(name: string) {
    const seen: { runId?: string; env?: string } = {};
    const start = vi.fn(async (op: { name: string }, opts: { runId?: string }) => {
      seen.runId = opts.runId;
      seen.env = process.env.CHANT_HOSTED_RUN_ID;
      return { op: op.name, runId: "r", result: async () => ({ op: op.name, runId: "r", state: "failed" as const, startedAt: "", error: "gone", failure: { code: "machine-lost", reason: "gone" } }) };
    });
    return { seen, plugin: { name, opRuntime: { name, start } } as never };
  }

  test("the local run takes the machine's run id, and an op that runs chant again does not", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("hello", [{ kind: "activity", fn: "shellCmd", profile: "atMostOnce", args: { cmd: 'test -z "$CHANT_HOSTED_RUN_ID"' } }])]), errors: [] });
    loadChantConfigMock.mockResolvedValue({ config: {} });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const out: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => { out.push(String(chunk)); return true; });
    process.env.CHANT_HOSTED_RUN_ID = "run-on-m-1";

    const exit = await runOp({ args: makeArgs({ path: "hello", noRecord: true, json: true }), plugins: [], serializers: [] });

    expect(exit).toBe(0);
    expect(JSON.parse(out.join(""))).toMatchObject({ id: "run-on-m-1", status: "ok" });
    expect(process.env.CHANT_HOSTED_RUN_ID).toBeUndefined();
  });

  test("a hosted runtime names its own runs, and a lost machine is printed by its code", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("hello", [])]), errors: [] });
    const { seen, plugin } = capture("stub");
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line) => void lines.push(String(line)));
    process.env.CHANT_HOSTED_RUN_ID = "run-on-m-1";

    const exit = await runOp({ args: makeArgs({ path: "hello", on: "stub" }), plugins: [plugin], serializers: [] });

    expect(exit).toBe(1);
    expect(seen).toEqual({ runId: undefined, env: undefined });
    expect(lines).toContain("  Failure     : machine-lost");
  });
});

describe("runOp --no-record (#3955)", () => {
  const START = "not recording (--no-record)";
  const END = "not recorded (--no-record): nothing went on chant/lifecycle and nothing was pushed";

  beforeEach(() => {
    discoverOpsMock.mockReset();
    loadChantConfigMock.mockReset().mockResolvedValue({ config: {} });
    loadPluginsMock.mockReset().mockResolvedValue([]);
    runComponentsMock.mockReset();
    maybeRecordAutoReleaseMock.mockReset();
    maybePersistBuildManifestMock.mockReset().mockResolvedValue({ persisted: false, reason: "no-manifest" });
    gateLedger = memoryGateLedgerPort();
    delete process.env.CHANT_NO_RECORD;
  });

  afterEach(() => {
    delete process.env.CHANT_NO_RECORD;
    vi.restoreAllMocks();
  });

  test("an Op runs, the run says at its start and end that nothing was recorded, and the flag does not outlive it", async () => {
    let during: string | undefined;
    discoverOpsMock.mockImplementation(async () => {
      during = process.env.CHANT_NO_RECORD;
      return { ops: new Map([localOp("hello", [{ kind: "activity", fn: "shellCmd", profile: "atMostOnce", args: { cmd: "true" } }])]), errors: [] };
    });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const stderr = makeStderrSpy();

    const exit = await runOp({ args: makeArgs({ path: "hello", noRecord: true }), plugins: [], serializers: [] });

    expect(exit).toBe(0);
    expect(during).toBe("1");
    expect(process.env.CHANT_NO_RECORD).toBeUndefined();
    expect(stderr[0]).toContain(START);
    expect(stderr.at(-1)).toContain(END);
  });

  test("a gate fails the run and leaves no pending fact, and the end line still prints", async () => {
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("gated", [{ kind: "gate", gate: "approve-prod" }])]), errors: [] });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const stderr = makeStderrSpy();

    const exit = await runOp({ args: makeArgs({ path: "gated", noRecord: true, gatedExit: 0 }), plugins: [], serializers: [] });

    // A failure, not a gated stop: --gated-exit cannot turn it green.
    expect(exit).toBe(1);
    expect(gateLedger.appended).toHaveLength(0);
    expect(stderr.at(-1)).toContain(END);
  });

  test("CHANT_NO_RECORD does the same without the flag, names itself, and stays set", async () => {
    process.env.CHANT_NO_RECORD = "1";
    discoverOpsMock.mockResolvedValue({ ops: new Map([localOp("hello", [])]), errors: [] });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const stderr = makeStderrSpy();

    const exit = await runOp({ args: makeArgs({ path: "hello" }), plugins: [], serializers: [] });

    expect(exit).toBe(0);
    expect(stderr[0]).toContain("not recording (CHANT_NO_RECORD=1)");
    expect(process.env.CHANT_NO_RECORD).toBe("1");
  });

  test("a runtime other than local is refused before the run starts", async () => {
    const start = vi.fn();
    loadChantConfigMock.mockResolvedValue({ config: { lexicons: ["stub"] } });
    discoverOpsMock.mockResolvedValue({ ops: new Map([makeOp("hello")]), errors: [] });
    const stderr = makeStderrSpy();

    const exit = await runOp({
      args: makeArgs({ path: "hello", on: "stub", noRecord: true }),
      plugins: [{ name: "stub", opRuntime: { name: "stub", start } } as never], serializers: [],
    });

    expect(exit).toBe(1);
    expect(start).not.toHaveBeenCalled();
    expect(stderr.join("\n")).toContain('--no-record runs on the local runtime; the "stub" runtime records the run where it executes it');
  });

  test("--components records no release and persists no manifest", async () => {
    runComponentsMock.mockResolvedValue({
      success: true,
      selected: ["svc"],
      run: { order: ["svc"], waves: [["svc"]], results: [{ component: "svc", ok: true, status: "ok", records: [] }], ok: true, status: "ok" },
    });
    maybeRecordAutoReleaseMock.mockResolvedValue({ recorded: false, reason: "opted-out" });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const stderr = makeStderrSpy();

    const exit = await runOpComponents({ args: makeArgs({ path: "svc", noRecord: true }), plugins: [], serializers: [] });

    expect(exit).toBe(0);
    expect(maybeRecordAutoReleaseMock.mock.calls[0][1]).toMatchObject({ disabled: true });
    expect(maybePersistBuildManifestMock.mock.calls[0][1]).toMatchObject({ disabled: true });
    expect(stderr[0]).toContain(START);
    expect(stderr.at(-1)).toContain(END);
  });
});
