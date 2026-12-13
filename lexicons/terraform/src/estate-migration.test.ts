/**
 * #4806: migrations into and between choudoufu estates, planned by the
 * lexicon and run by chant core's gated migration. choudoufu is faked over
 * an in-memory set of live resources, each carrying its estate marker:
 * `plan` of a root destroys each resource its estate holds that its code
 * (`resources.txt`) does not name and creates each one it names that no
 * resource of its estate is; `live-mv` retags; `live-import` ratifies and
 * stamps the resources of a state file. No binary, cloud or git is reached.
 */
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { fakeLedger } from "@intentius/chant/__fixtures__/gated-ledger";
import { runStateMigration } from "@intentius/chant/state-migration";
import { idsProofChanges, parseIdsReport, parseRatification, parseStateReport, planEstateMigration, PROGRESS_FLAG, stampFailures, stateProofChanges } from "./estate-migration";
import type { BinaryExec, StateFile } from "./state/exec";
import { MigrationError } from "./state-migration";

/** The usage line of an engine whose live-import takes `-json` for a run from a state. */
const STATE_JSON_USAGE = "Usage: choudoufu [global options] live-import [-state=PATH] [-estate=NAME] [-json] [-approve]\n";

/**
 * Live resources by address: the estate whose marker each carries, and its
 * live id. With `stateJson`, live-import's help names `-json` for a run from
 * a state and the run prints the JSON report, planning the root as if every
 * verified, declared instance were stamped (`"refuses"`: the help names it,
 * the run refuses it, as an engine before it does). `updates` are in-place
 * changes every plan shows; `barFailsAtWrite` is the reason `-approve` gives
 * for writing nothing.
 */
function fakeChoudoufu(opts: { failStamp?: boolean; progress?: boolean; undeclared?: string[]; stateJson?: true | "refuses"; updates?: string[]; barFailsAtWrite?: string } = {}) {
  const live = new Map<string, { estate: string | undefined; id: string }>();
  const calls: string[] = [];
  const plans = new Map<string, string[]>();
  const estateOf = (dir: string) => readFileSync(join(dir, "estate.txt"), "utf-8").trim();
  const codeOf = (dir: string) => readFileSync(join(dir, "resources.txt"), "utf-8").split("\n").filter(Boolean);
  const exec: BinaryExec = async (_bin, args, dir, _env, io) => {
    const name = dir.split("/").at(-1)!;
    calls.push(`${name}: ${args.join(" ")}`);
    const estate = estateOf(dir);
    if (args[0] === "init") return { code: 0, stdout: "", out: "" };
    if (args[0] === "live-mv" && args[1] === "-help") return { code: 0, stdout: "", out: opts.progress ? `  ${PROGRESS_FLAG}  one line per resource\n` : "" };
    if (args[0] === "live-import" && args[1] === "-help") return { code: 0, stdout: "", out: opts.stateJson ? STATE_JSON_USAGE : "" };
    if (args[0] === "plan") {
      const code = new Set(codeOf(dir));
      const mine = [...live].filter(([, v]) => v.estate === estate).map(([a]) => a);
      const changes = [...mine.filter((a) => !code.has(a)).map((a) => `${a}=delete`), ...[...code].filter((a) => live.get(a)?.estate !== estate).map((a) => `${a}=create`), ...(opts.updates ?? []).map((a) => `${a}=update`)];
      plans.set(args.find((a) => a.startsWith("-out="))!.slice(5), changes);
      return { code: 0, stdout: "", out: changes.length ? `Plan: ${changes.length} to change.` : "No changes." };
    }
    if (args[0] === "show") {
      const changes = plans.get(args.at(-1)!) ?? [];
      return { code: 0, stdout: JSON.stringify({ resource_changes: changes.map((c) => ({ address: c.split("=")[0], change: { actions: [c.split("=")[1]] } })) }), out: "" };
    }
    if (args[0] === "live-mv") {
      const from = args.find((a) => a.startsWith("-from-estate="))!.slice(13);
      const address = args.at(-1)!;
      const r = live.get(address);
      if (!r || r.estate !== from) return { code: 0, stdout: JSON.stringify({ refusal: { summary: "not found", detail: `${address} is not in estate ${from}` } }), out: "" };
      const dry = args.includes("-dry-run");
      if (!dry) {
        r.estate = estate;
        if (args.includes(PROGRESS_FLAG)) io?.stderr?.(JSON.stringify({ address, outcome: "moved" }));
      }
      return { code: 0, stdout: JSON.stringify({ resource: { live_id: r.id }, dry_run: dry, written: !dry }), out: "" };
    }
    if (args[0] === "live-import") {
      const st = JSON.parse(readFileSync(args.find((a) => a.startsWith("-state="))!.slice(7), "utf-8")) as StateFile;
      const rows = st.resources.map((r) => ({ address: `${r.type}.${r.name}`, live: live.get(`${r.type}.${r.name}`) }));
      const skipped = rows.filter((r) => opts.undeclared?.includes(r.address));
      const verified = rows.filter((r) => r.live && !skipped.includes(r));
      const missing = rows.filter((r) => !r.live && !skipped.includes(r));
      if (args.includes("-json")) {
        if (opts.stateJson !== true) return { code: 1, stdout: "", out: "Error: -json without -ids\n\n-json prints the report of a -ids or -pair-out run; the -state and -adopt reports are text only.\n" };
        const approve = args.includes("-approve");
        const held = new Set(verified.map((r) => r.address));
        const creates = codeOf(dir).filter((a) => !held.has(a) && live.get(a)?.estate !== estate).sort();
        const barHolds = creates.length === 0 && !(approve && opts.barFailsAtWrite);
        const barReason = creates.length ? `with every instance that would be stamped or recorded in place, the root's plan has ${creates.length} to create (${creates.join(", ")}).` : barHolds ? "" : opts.barFailsAtWrite!;
        const entries = rows.map((r) => ({
          address: r.address,
          type: r.address.split(".")[0],
          status: r.live ? "VERIFIED" : "MISSING",
          live_id: r.live?.id ?? "",
          detail: skipped.includes(r) ? `No resource block ${r.address} is declared in the root module. Nothing is written for it. The live read: every attribute matched.` : r.live ? "The live object matches." : "Not found.",
          drifted: [],
          undeclared: skipped.includes(r) ? "undeclared" : "",
          in_plan: held.has(r.address),
          future_field: 1,
        }));
        const doc: Record<string, unknown> = {
          live_import_state: "v1",
          estate,
          state_path: "import.tfstate",
          approve,
          bar_holds: barHolds,
          bar_reason: barReason,
          wrote: approve && barHolds,
          counts: { instances: rows.length, verified: verified.length + skipped.filter((r) => r.live).length, missing: missing.length, undeclared: skipped.length, eligible: verified.length },
          entries,
          plan: { ran: true, error: "", create: creates.length, update: opts.updates?.length ?? 0, delete: 0, replace: 0, creates, updates: opts.updates ?? [], deletes: [], replaces: [] },
        };
        if (approve && barHolds) {
          const stamped = { stamped: 0, already_stamped: 0, failed: 0, skipped: 0, recorded: 0, sensitivity_recorded: 0, already_recorded: 0 };
          for (const e of entries as Array<(typeof entries)[number] & { outcome?: string }>) {
            const obj = live.get(e.address);
            if (!held.has(e.address) || !obj) {
              e.outcome = "SKIPPED";
              stamped.skipped++;
            } else if (obj.estate === estate) {
              e.outcome = "ALREADY_STAMPED";
              stamped.already_stamped++;
            } else {
              obj.estate = estate;
              e.outcome = "STAMPED";
              stamped.stamped++;
            }
          }
          doc.stamped = stamped;
          doc.identities_recorded = 0;
        }
        return { code: 0, stdout: JSON.stringify(doc, null, 2), out: approve && !barHolds ? `${barReason}\nNothing was written.` : "" };
      }
      if (args.includes("-approve")) {
        if (opts.failStamp) return { code: 2, stdout: `Stamped 0: ${verified.length} failed, ${missing.length + skipped.length} skipped.\n`, out: "" };
        for (const r of verified) r.live!.estate = estate;
        return { code: 0, stdout: `Stamped ${verified.length}: 0 failed, ${missing.length + skipped.length} skipped.\n`, out: "" };
      }
      const out = [
        ...(skipped.length
          ? [
              `UNDECLARED (${skipped.length}) - the configuration here does not declare these addresses, or cannot say from configuration alone whether it does; nothing is written for them:`,
              ...skipped.flatMap((r) => [`  ${r.address}  ${r.address.split(".")[0]}  live id: ${r.live?.id ?? "-"} (VERIFIED)`, `    No resource block ${r.address} is declared in the root module. Nothing is written for it. The live read: every attribute matched.`]),
              "",
            ]
          : []),
        `VERIFIED (${verified.length}) - eligible for stamping`,
        ...verified.map((r) => `  ${r.address}  ${r.address.split(".")[0]}  live id: ${r.live!.id}`),
        "",
        ...(missing.length ? [`MISSING (${missing.length}) - not found`, ...missing.map((r) => `  ${r.address}  ${r.address.split(".")[0]}  live id: -`)] : []),
      ].join("\n");
      return { code: 0, stdout: out, out };
    }
    return { code: 1, stdout: "", out: `unexpected ${args.join(" ")}` };
  };
  return { exec, calls, live };
}

function root(repo: string, name: string, estate: string, code: string[]) {
  const dir = join(repo, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "estate.txt"), estate);
  writeFileSync(join(dir, "resources.txt"), code.join("\n"));
  return { root: name, dir, binary: "/usr/local/bin/choudoufu", estate, env: {} };
}

const gated = (ledger: ReturnType<typeof fakeLedger>, planned: Awaited<ReturnType<typeof planEstateMigration>>, name = "retag-queue") => ({ name, by: "ana", roots: planned.roots, engine: planned.engine, words: { op: "tf-migrate" }, rules: { mode: "ledger" as const }, ledger });

describe("planEstateMigration: a retag", () => {
  function setup(progress = false) {
    const repo = mkdtempSync(join(tmpdir(), "chant-estate-"));
    const bin = fakeChoudoufu({ progress });
    bin.live.set("aws_sqs_queue.jobs", { estate: "platform", id: "q-123" });
    bin.live.set("aws_s3_bucket.logs", { estate: "platform", id: "b-1" });
    const roots = [root(repo, "platform", "platform", ["aws_s3_bucket.logs"]), root(repo, "queues", "queues", ["aws_sqs_queue.jobs"])];
    return { repo, bin, roots, work: mkdtempSync(join(tmpdir(), "chant-estate-work-")) };
  }
  const moves = [{ from: "platform", to: "queues", addresses: ["aws_sqs_queue.jobs"] }];

  test("proves the retag with a dry run, waits for an approval, then retags and plans both roots clean", async () => {
    const { bin, roots, work } = setup(true);
    const lines: string[] = [];
    const verified: string[] = [];
    const planned = await planEstateMigration({ name: "retag-queue", moves, roots, work, exec: bin.exec, progress: (l) => (lines.push(l), true), verified: (r) => verified.push(r) });
    expect(planned.retags).toEqual([{ address: "aws_sqs_queue.jobs", from: "platform", to: "queues", from_estate: "platform", to_estate: "queues", live_id: "q-123", followers: [] }]);
    expect(planned.roots.map((r) => [r.root, r.location, r.proof.changes])).toEqual([["platform", "estate platform", []], ["queues", "estate queues", []]]);
    // A joining root is not planned before the retag.
    expect(bin.calls.filter((c) => c.startsWith("queues: plan"))).toEqual([]);
    const ledger = fakeLedger();
    expect((await runStateMigration(gated(ledger, planned))).status).toBe("waiting");
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBe("platform");
    ledger.approve("bo");
    const r = await runStateMigration(gated(ledger, planned));
    expect(r).toMatchObject({ status: "applied", exit: 0 });
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBe("queues");
    expect(lines).toEqual([JSON.stringify({ address: "aws_sqs_queue.jobs", outcome: "moved" })]);
    expect(verified).toEqual(["platform", "queues"]);
  });

  test("a resource the leaving root's plan does not destroy is refused at plan", async () => {
    const { bin, roots, work } = setup();
    await expect(planEstateMigration({ name: "m", moves: [{ from: "platform", to: "queues", addresses: ["aws_s3_bucket.logs"] }], roots, work, exec: bin.exec })).rejects.toThrow(/does not destroy it/);
  });

  test("a binary that is not choudoufu is refused", async () => {
    const { bin, roots, work } = setup();
    await expect(planEstateMigration({ name: "m", moves, roots: roots.map((r) => ({ ...r, binary: "tofu" })), work, exec: bin.exec })).rejects.toBeInstanceOf(MigrationError);
  });
});

describe("planEstateMigration: an adoption", () => {
  function setup(opts: { undeclared?: string[] } = {}) {
    const repo = mkdtempSync(join(tmpdir(), "chant-adopt-"));
    const bin = fakeChoudoufu(opts);
    bin.live.set("aws_sqs_queue.jobs", { estate: undefined, id: "q-9" });
    const r = root(repo, "app", "app", ["aws_sqs_queue.jobs"]);
    writeFileSync(join(r.dir, "old.tfstate"), JSON.stringify({ version: 4, serial: 3, lineage: "l", resources: [{ mode: "managed", type: "aws_sqs_queue", name: "jobs", instances: [] }] }));
    return { bin, roots: [r], dir: r.dir, work: mkdtempSync(join(tmpdir(), "chant-adopt-work-")) };
  }
  const backends = [{ root: "app", from: { backend: "local", config: { path: "old.tfstate" } } }];

  test("ratifies the old state, binds it as the source, stamps under approval and plans clean", async () => {
    const { bin, roots, work } = setup();
    const planned = await planEstateMigration({ name: "adopt-app", backends, roots, work, exec: bin.exec });
    expect(planned.change).toBe("adopt");
    expect(planned.stamps).toEqual([{ root: "app", estate: "app", address: "aws_sqs_queue.jobs", type: "aws_sqs_queue", status: "VERIFIED", live_id: "q-9" }]);
    expect(planned.roots[0]).toMatchObject({ location: "estate app", source: { location: "old.tfstate" }, proof: { changes: [], summary: "live-import: 1 of 1 resource instance verified" } });
    const ledger = fakeLedger();
    ledger.approve("bo");
    const r = await runStateMigration(gated(ledger, planned, "adopt-app"));
    expect(r.status).toBe("applied");
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBe("app");
    expect(ledger.details[0]).toMatchObject({ "app.source": "old.tfstate" });
  });

  test("an instance the engine lists as undeclared is a proof change, is not stamped, and is not a failed write", async () => {
    const { bin, roots, work } = setup({ undeclared: ["aws_sqs_queue.stale"] });
    bin.live.set("aws_sqs_queue.stale", { estate: undefined, id: "q-1" });
    writeFileSync(join(roots[0]!.dir, "old.tfstate"), JSON.stringify({ version: 4, serial: 3, lineage: "l", resources: [{ mode: "managed", type: "aws_sqs_queue", name: "jobs", instances: [] }, { mode: "managed", type: "aws_sqs_queue", name: "stale", instances: [] }] }));
    const planned = await planEstateMigration({ name: "adopt-app", backends, roots, work, exec: bin.exec });
    expect(planned.stamps.map((s) => s.address)).toEqual(["aws_sqs_queue.jobs"]);
    expect(planned.roots[0]!.proof).toEqual({
      changes: ["aws_sqs_queue.stale: undeclared, No resource block aws_sqs_queue.stale is declared in the root module."],
      summary: "live-import: 1 of 2 resource instances verified",
    });
    const ledger = fakeLedger();
    expect(await runStateMigration(gated(ledger, planned, "adopt-app"))).toMatchObject({ status: "proof-failed", failing: ["app"] });
    expect(ledger.writes).toEqual([]);
    expect(bin.live.get("aws_sqs_queue.stale")!.estate).toBeUndefined();
  });

  test("an old state written after the plan refuses the stamp", async () => {
    const { bin, roots, work, dir } = setup();
    const planned = await planEstateMigration({ name: "adopt-app", backends, roots, work, exec: bin.exec });
    writeFileSync(join(dir, "old.tfstate"), JSON.stringify({ version: 4, serial: 4, lineage: "l", resources: [] }));
    const ledger = fakeLedger();
    ledger.approve("bo");
    const r = await runStateMigration(gated(ledger, planned, "adopt-app"));
    expect(r).toMatchObject({ status: "moved", exit: 4 });
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBeUndefined();
  });

  test("a resource that does not verify fails the proof, and nothing is asked", async () => {
    const { bin, roots, work } = setup();
    bin.live.delete("aws_sqs_queue.jobs");
    const planned = await planEstateMigration({ name: "adopt-app", backends, roots, work, exec: bin.exec });
    const ledger = fakeLedger();
    expect(await runStateMigration(gated(ledger, planned, "adopt-app"))).toMatchObject({ status: "proof-failed", failing: ["app"] });
    expect(ledger.writes).toEqual([]);
  });
});

describe("planEstateMigration: a state write that exits 2", () => {
  test("names the failed resources from the report, not the exit status", async () => {
    const repo = mkdtempSync(join(tmpdir(), "chant-adopt-exit2-"));
    const bin = fakeChoudoufu({ failStamp: true });
    bin.live.set("aws_sqs_queue.jobs", { estate: undefined, id: "q-9" });
    const r0 = root(repo, "app", "app", ["aws_sqs_queue.jobs"]);
    writeFileSync(join(r0.dir, "old.tfstate"), JSON.stringify({ version: 4, serial: 3, lineage: "l", resources: [{ mode: "managed", type: "aws_sqs_queue", name: "jobs", instances: [] }] }));
    const backends = [{ root: "app", from: { backend: "local", config: { path: "old.tfstate" } } }];
    const planned = await planEstateMigration({ name: "adopt-app", backends, roots: [r0], work: mkdtempSync(join(tmpdir(), "chant-adopt-exit2-work-")), exec: bin.exec });
    const ledger = fakeLedger();
    ledger.approve("bo");
    const r = await runStateMigration({ ...gated(ledger, planned, "adopt-app"), detail: planned.detail });
    expect(r).toMatchObject({ status: "failed", exit: 1 });
    expect(r.status === "failed" && r.error).toMatch(/failed to stamp 1 resource in app/);
    expect(r.status === "failed" && r.error).not.toMatch(/exited 2|could not stamp/);
  });
});

describe("planEstateMigration: an adoption from a state the engine plans before the write", () => {
  function setup(opts: Parameters<typeof fakeChoudoufu>[0] = {}, code = ["aws_sqs_queue.jobs"]) {
    const repo = mkdtempSync(join(tmpdir(), "chant-adopt-planned-"));
    const bin = fakeChoudoufu({ stateJson: true, ...opts });
    bin.live.set("aws_sqs_queue.jobs", { estate: undefined, id: "q-9" });
    const r = root(repo, "app", "app", code);
    writeFileSync(join(r.dir, "old.tfstate"), JSON.stringify({ version: 4, serial: 3, lineage: "l", resources: [{ mode: "managed", type: "aws_sqs_queue", name: "jobs", instances: [] }] }));
    return { bin, roots: [r], dir: r.dir, work: mkdtempSync(join(tmpdir(), "chant-adopt-planned-work-")) };
  }
  const backends = [{ root: "app", from: { backend: "local", config: { path: "old.tfstate" } } }];
  const imports = (calls: string[]) => calls.filter((c) => c.startsWith("app: live-import") && !c.includes("-help"));

  test("a dry run whose plan shows a create never reaches the write", async () => {
    const { bin, roots, work } = setup({}, ["aws_sqs_queue.jobs", "aws_sqs_queue.extra"]);
    const planned = await planEstateMigration({ name: "adopt-app", backends, roots, work, exec: bin.exec });
    expect(planned.roots[0]!.proof.changes).toEqual(["aws_sqs_queue.extra: create"]);
    expect(planned.states.map((x) => [x.root, x.changes, x.updates])).toEqual([["app", ["aws_sqs_queue.extra: create"], []]]);
    expect(imports(bin.calls).every((c) => c.includes("-json"))).toBe(true);
    const ledger = fakeLedger();
    ledger.approve("bo");
    expect(await runStateMigration(gated(ledger, planned, "adopt-app"))).toMatchObject({ status: "proof-failed", failing: ["app"] });
    expect(bin.calls.some((c) => c.includes("-approve"))).toBe(false);
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBeUndefined();
  });

  test("in-place updates are listed in the proof's summary, written through, and allowed by the plan after the write", async () => {
    const { bin, roots, work } = setup({ updates: ["aws_sqs_queue.jobs"] });
    const planned = await planEstateMigration({ name: "adopt-app", backends, roots, work, exec: bin.exec });
    expect(planned.stamps).toEqual([{ root: "app", estate: "app", address: "aws_sqs_queue.jobs", type: "aws_sqs_queue", status: "VERIFIED", live_id: "q-9" }]);
    expect(planned.roots[0]).toMatchObject({ source: { location: "old.tfstate" }, proof: { changes: [], summary: "live-import: 1 of 1 resource instance verified; the plan updates 1 in place: aws_sqs_queue.jobs" } });
    const ledger = fakeLedger();
    ledger.approve("bo");
    const r = await runStateMigration({ ...gated(ledger, planned, "adopt-app"), detail: planned.detail });
    expect(r.status).toBe("applied");
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBe("app");
    const state = `-state=${join(work, "adopt-0.tfstate")}`;
    // Plan, the dry run made again under the write as the source, then the write.
    expect(imports(bin.calls)).toEqual([`app: live-import -no-color ${state} -estate=app -json`, `app: live-import -no-color ${state} -estate=app -json`, `app: live-import -no-color ${state} -estate=app -json -approve`]);
    expect(ledger.details[0]).toMatchObject({ "app.source": "old.tfstate", stamped: "app", "app.stamped": 1 });
    // The update the proof listed is allowed after the write: the root is not unverified.
    expect(ledger.details[0]!.unverified).toBeUndefined();
  });

  test("an undeclared instance is a proof change read from the report, and is not stamped", async () => {
    const { bin, roots, work } = setup({ undeclared: ["aws_sqs_queue.stale"] });
    bin.live.set("aws_sqs_queue.stale", { estate: undefined, id: "q-1" });
    writeFileSync(join(roots[0]!.dir, "old.tfstate"), JSON.stringify({ version: 4, serial: 3, lineage: "l", resources: [{ mode: "managed", type: "aws_sqs_queue", name: "jobs", instances: [] }, { mode: "managed", type: "aws_sqs_queue", name: "stale", instances: [] }] }));
    const planned = await planEstateMigration({ name: "adopt-app", backends, roots, work, exec: bin.exec });
    expect(planned.stamps.map((s) => s.address)).toEqual(["aws_sqs_queue.jobs"]);
    expect(planned.roots[0]!.proof).toEqual({ changes: ["aws_sqs_queue.stale: undeclared, No resource block aws_sqs_queue.stale is declared in the root module."], summary: "live-import: 1 of 2 resource instances verified" });
  });

  test("a bar that fails at the write ends the migration with the engine's reason", async () => {
    const reason = "with every instance that would be stamped or recorded in place, the root's plan has 1 to replace (aws_sqs_queue.jobs).";
    const { bin, roots, work } = setup({ barFailsAtWrite: reason });
    const planned = await planEstateMigration({ name: "adopt-app", backends, roots, work, exec: bin.exec });
    expect(planned.roots[0]!.proof.changes).toEqual([]);
    const ledger = fakeLedger();
    ledger.approve("bo");
    const r = await runStateMigration({ ...gated(ledger, planned, "adopt-app"), detail: planned.detail });
    expect(r).toMatchObject({ status: "failed", exit: 1 });
    const error = r.status === "failed" ? r.error : "";
    expect(error).toContain(`live-import wrote nothing in app: ${reason}; nothing was stamped`);
    expect(error).not.toMatch(/printed no stamp report/);
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBeUndefined();
    expect(ledger.details[0]!.stamped).toBeUndefined();
  });

  test("an engine whose help does not name -json for a state takes the text report, as before", async () => {
    const { bin, roots, work } = setup({ stateJson: undefined });
    const planned = await planEstateMigration({ name: "adopt-app", backends, roots, work, exec: bin.exec });
    expect(planned.states).toEqual([]);
    expect(planned.roots[0]!.proof).toEqual({ changes: [], summary: "live-import: 1 of 1 resource instance verified" });
    const ledger = fakeLedger();
    ledger.approve("bo");
    expect((await runStateMigration(gated(ledger, planned, "adopt-app"))).status).toBe("applied");
    expect(imports(bin.calls).some((c) => c.includes("-json"))).toBe(false);
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBe("app");
  });

  test("an engine that refuses -json with -state takes the text report, as before", async () => {
    const { bin, roots, work } = setup({ stateJson: "refuses" });
    const lines: string[] = [];
    const planned = await planEstateMigration({ name: "adopt-app", backends, roots, work, exec: bin.exec, log: (l) => lines.push(l) });
    expect(planned.states).toEqual([]);
    expect(planned.roots[0]!.proof).toEqual({ changes: [], summary: "live-import: 1 of 1 resource instance verified" });
    expect(lines).toContain("app: live-import takes no -json from a state here, so its text report is read and the root is not planned before the write");
    const ledger = fakeLedger();
    ledger.approve("bo");
    expect((await runStateMigration(gated(ledger, planned, "adopt-app"))).status).toBe("applied");
    // The one refused dry run, then the text dry run and the text write.
    expect(imports(bin.calls).map((c) => [c.includes("-json"), c.includes("-approve")])).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ]);
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBe("app");
  });
});

describe("live-import -state's JSON report", () => {
  const fixture = (name: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "__fixtures__", "live-import-state", name), "utf-8");
  const STALE = "No resource block aws_s3_bucket.stale is declared in the root module. A marker at an address no block declares is one the next plan would act on as undeclared, so it is never written.";

  test("parseStateReport reads the dry run's entries, counts, bar and plan", () => {
    const r = parseStateReport(fixture("dry-run.json"));
    expect(r).toMatchObject({ estate: "acme", state_path: "import.tfstate", approve: false, bar_holds: false, wrote: false, counts: { instances: 3, verified: 2, undeclared: 1, eligible: 2 } });
    expect(r.bar_reason).toMatch(/^with every instance that would be stamped or recorded in place, the root's plan has 1 to create \(aws_s3_bucket\.extra\)/);
    expect(r.stamped).toBeUndefined();
    expect(r.identities_recorded).toBeUndefined();
    expect(r.entries.map((e) => [e.address, e.status, e.live_id, e.undeclared, e.in_plan])).toEqual([
      ["aws_s3_bucket.logs", "VERIFIED", "acme-logs", "", true],
      ["aws_s3_bucket.stale", "VERIFIED", "acme-stale", "undeclared", false],
      ["aws_vpc.main", "VERIFIED", "vpc-0abc", "", true],
    ]);
    expect(r.plan).toEqual({ ran: true, error: "", creates: ["aws_s3_bucket.extra"], updates: [], deletes: [], replaces: [] });
    expect(stateProofChanges("acme", r)).toEqual({ changes: [`aws_s3_bucket.stale: undeclared, ${STALE}`, "aws_s3_bucket.extra: create"], updates: [] });
  });

  test("parseStateReport reads the write's outcomes and counts", () => {
    const r = parseStateReport(fixture("approve.json"));
    expect(r).toMatchObject({ approve: true, bar_holds: true, wrote: true, identities_recorded: 0 });
    expect(r.stamped).toEqual({ stamped: 2, already_stamped: 0, failed: 0, skipped: 1, recorded: 0, sensitivity_recorded: 0, already_recorded: 0 });
    expect(r.entries.map((e) => e.outcome)).toEqual(["STAMPED", "SKIPPED", "STAMPED"]);
    expect(r.entries[0]!.outcome_detail).toBe("Wrote tofu-estate and tofu-address.");
  });

  test("an undetermined entry, a declared one that does not verify, a plan that did not run and in-place updates", () => {
    const doc = JSON.parse(fixture("dry-run.json")) as { entries: Record<string, unknown>[]; plan: Record<string, unknown>; bar_holds: boolean; bar_reason: string; future?: unknown };
    doc.entries[1] = { ...doc.entries[1], undeclared: "undetermined", detail: "for_each cannot be expanded here. Nothing is written for it." };
    doc.entries[2] = { ...doc.entries[2], status: "MISSING", live_id: "" };
    // With no create the bar holds: the in-place update is one it allows.
    doc.plan = { ...doc.plan, creates: [], create: 0, updates: ["aws_s3_bucket.logs"], update: 1 };
    doc.bar_holds = true;
    doc.bar_reason = "";
    doc.future = { kept: false };
    const r = parseStateReport(`a warning first\n${JSON.stringify(doc)}`);
    expect(stateProofChanges("acme", r)).toEqual({ changes: ["aws_s3_bucket.stale: undetermined, for_each cannot be expanded here.", "aws_vpc.main: missing"], updates: ["aws_s3_bucket.logs"] });
    doc.plan = { ran: false, error: "the provider could not be configured" };
    expect(stateProofChanges("acme", parseStateReport(JSON.stringify(doc))).changes).toContain("acme: no plan was made, the provider could not be configured");
  });

  test("a report of another version, or none, is refused", () => {
    expect(() => parseStateReport(JSON.stringify({ live_import_state: "v2" }))).toThrow(MigrationError);
    expect(() => parseStateReport(JSON.stringify({ live_import_ids: "v1" }))).toThrow(MigrationError);
    expect(() => parseStateReport("VERIFIED (1) - eligible for stamping")).toThrow(MigrationError);
  });
});

describe("live-import's reports", () => {
  test("parseRatification and stampFailures read the report and the count line", () => {
    expect(parseRatification("VERIFIED (1) - eligible for stamping\n  a.b  a  live id: x\n\nMISSING (1) - gone\n  c.d  c  live id: -\n")).toEqual([
      { address: "a.b", type: "a", status: "VERIFIED", live_id: "x" },
      { address: "c.d", type: "c", status: "MISSING" },
    ]);
    expect(stampFailures("Stamped 3: 1 failed, 0 skipped.")).toBe(1);
    expect(stampFailures("0 resource(s) newly stamped, 0 already stamped, 0 newly recorded, 0 re-recorded for sensitivity only, 0 already recorded, 0 failed, 1 skipped.")).toBe(0);
    expect(stampFailures("nothing")).toBeUndefined();
  });
});

describe("live-import's UNDECLARED group", () => {
  // The text of choudoufu's views/live_import.go for an engine that checks the configuration (the -state report).
  const REPORT = [
    "",
    'Ratifying /work/prod.tfstate for estate "prod" against the live system. This was read-only: nothing was written.',
    "",
    "UNDECLARED (2) - the configuration here does not declare these addresses, or cannot say from configuration alone whether it does; nothing is written for them:",
    "  aws_s3_bucket.stale                        aws_s3_bucket            live id: stale-1 (VERIFIED)",
    "    No resource block aws_s3_bucket is declared in the root module. A marker at an address no block declares is one the next plan would act on as undeclared, so it is never written. Nothing is written for it. The live read: every attribute matched.",
    '  aws_sqs_queue.lots["a b"]                  aws_sqs_queue            live id: - (MISSING)',
    "    for_each cannot be expanded here. Nothing is written for it. The live read: the live system has no queue.",
    "",
    "VERIFIED (1) - verified against the live system:",
    "  aws_vpc.main                               aws_vpc                  live id: vpc-0a1b",
    "    every attribute matched the live system",
    "",
    "1 of 3 resource instance(s) are eligible for stamping (VERIFIED or DRIFTED).",
  ].join("\n");

  test("parseRatification reads the group with its live status and reason, and the others as before", () => {
    expect(parseRatification(REPORT)).toEqual([
      { address: "aws_s3_bucket.stale", type: "aws_s3_bucket", status: "UNDECLARED", live_id: "stale-1", live_status: "VERIFIED", reason: "No resource block aws_s3_bucket is declared in the root module. A marker at an address no block declares is one the next plan would act on as undeclared, so it is never written." },
      { address: 'aws_sqs_queue.lots["a b"]', type: "aws_sqs_queue", status: "UNDECLARED", live_status: "MISSING", reason: "for_each cannot be expanded here." },
      { address: "aws_vpc.main", type: "aws_vpc", status: "VERIFIED", live_id: "vpc-0a1b" },
    ]);
  });

  test("a report with no such group parses as it did", () => {
    expect(parseRatification(REPORT.split("\n").filter((_, i) => i < 3 || i > 8).join("\n"))).toEqual([{ address: "aws_vpc.main", type: "aws_vpc", status: "VERIFIED", live_id: "vpc-0a1b" }]);
  });
});

/**
 * choudoufu's `live-import -ids -json` over the same in-memory live system:
 * a pair whose address the root's code does not name is refused, one with no
 * live object is missing, and the rest are checked and carried by tags. The
 * dry run plans the root as if every checked pair were marked; `updates` are
 * in-place changes that plan shows and the plan after the write shows too,
 * and `after` is added to every plan made after a write.
 */
function fakeIds(opts: { exitWith?: { approve: boolean; code: number }; updates?: string[]; failStamp?: boolean; records?: string[] } = {}) {
  // Addresses whose record the engine has written: a record-carried pair is seeded in the record store, with no tag to write.
  const held = new Set<string>();
  const live = new Map<string, { estate: string | undefined; id: string }>();
  const calls: string[] = [];
  const after: string[] = [];
  const plans = new Map<string, string[]>();
  let wrote = false;
  const estateOf = (dir: string) => readFileSync(join(dir, "estate.txt"), "utf-8").trim();
  const codeOf = (dir: string) => readFileSync(join(dir, "resources.txt"), "utf-8").split("\n").filter(Boolean);
  const exec: BinaryExec = async (_bin, args, dir) => {
    const name = dir.split("/").at(-1)!;
    calls.push(`${name}: ${args.join(" ")}`);
    const estate = estateOf(dir);
    const code = new Set(codeOf(dir));
    if (args[0] === "init") return { code: 0, stdout: "", out: "" };
    if (args[1] === "-help") return { code: 0, stdout: "", out: "" };
    if (args[0] === "plan") {
      const changes = [...[...code].filter((a) => live.get(a)?.estate !== estate && !held.has(a)).map((a) => `${a}=create`), ...(opts.updates ?? []).map((a) => `${a}=update`), ...(wrote ? after : [])];
      plans.set(args.find((a) => a.startsWith("-out="))!.slice(5), changes);
      return { code: 0, stdout: "", out: changes.length ? `Plan: ${changes.length} to change.` : "No changes." };
    }
    if (args[0] === "show") {
      const changes = plans.get(args.at(-1)!) ?? [];
      return { code: 0, stdout: JSON.stringify({ resource_changes: changes.map((c) => ({ address: c.split("=")[0], change: { actions: [c.split("=")[1]] } })) }), out: "" };
    }
    if (args[0] === "live-import") {
      const file = args.find((a) => a.startsWith("-ids="))!.slice(5);
      const lines = readFileSync(file, "utf-8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { pairs?: string; address?: string; id?: string; from?: string });
      const approve = args.includes("-approve");
      const entries = lines
        .filter((l) => l.address)
        .map((l) => {
          const base = { address: l.address!, type: l.address!.split(".")[0], id: l.id!, from: l.from ?? "hand", identity: "", tags: {} as Record<string, string>, slot_note: "", future_field: { kept: false } };
          if (!code.has(l.address!)) return { ...base, status: "REFUSED", reason: `No resource block ${l.address} is declared in the root module.`, carrier: "" };
          if ((opts.records ?? []).includes(l.address!)) {
            const record = { kind: "object", store: "record_store", key: `tofu-records/${estate}/${l.address}`, value: l.id!, existing: held.has(l.address!) ? "same" : "none" };
            return { ...base, status: "UNTAGGABLE", reason: "Its identity is held in the estate's record store.", carrier: "record", record };
          }
          const obj = live.get(l.address!);
          if (!obj || obj.id !== l.id) return { ...base, status: "MISSING", reason: `The live system reports that ${l.id} does not exist.`, carrier: "" };
          return { ...base, status: "VERIFIED", reason: "The live object matches.", carrier: "tags", tags: { "tofu-address": l.address!, "tofu-estate": estate } };
        });
      const carried = new Set(entries.filter((e) => e.carrier === "tags" || e.carrier === "record").map((e) => e.address));
      const recordCarried = entries.filter((e) => e.carrier === "record");
      const creates = [...code].filter((a) => !carried.has(a) && live.get(a)?.estate !== estate).sort();
      const barHolds = creates.length === 0;
      const doc: Record<string, unknown> = {
        live_import_ids: "v1",
        estate,
        pairs_file: file,
        approve,
        bar_holds: barHolds,
        bar_reason: barHolds ? "" : `the root's plan has ${creates.length} to create (${creates.join(", ")})`,
        wrote: approve && barHolds,
        counts: { pairs: entries.length, refused: entries.filter((e) => e.status === "REFUSED").length, missing: entries.filter((e) => e.status === "MISSING").length, would_write: entries.filter((e) => e.carrier === "tags").length, record_carried: recordCarried.length, would_record: recordCarried.length, seeded: 0 },
        entries,
        plan: { ran: true, error: "", create: creates.length, update: opts.updates?.length ?? 0, delete: 0, replace: 0, creates, updates: opts.updates ?? [], deletes: [], replaces: [] },
      };
      if (approve && barHolds) {
        const stamped = { stamped: 0, already_stamped: 0, failed: 0, skipped: 0, recorded: 0, sensitivity_recorded: 0, already_recorded: 0 };
        for (const e of entries as Array<(typeof entries)[number] & { outcome?: string; tags_written?: Record<string, string> }>) {
          if (e.carrier === "record") {
            if (held.has(e.address)) {
              e.outcome = "ALREADY_RECORDED";
              stamped.already_recorded++;
            } else {
              held.add(e.address);
              e.outcome = "RECORDED";
              stamped.recorded++;
            }
            continue;
          }
          if (e.carrier !== "tags") continue;
          const obj = live.get(e.address)!;
          if (opts.failStamp) {
            e.outcome = "FAILED";
            stamped.failed++;
          } else if (obj.estate === estate) {
            e.outcome = "ALREADY_STAMPED";
            stamped.already_stamped++;
          } else {
            obj.estate = estate;
            e.outcome = "STAMPED";
            e.tags_written = e.tags;
            stamped.stamped++;
          }
        }
        doc.stamped = stamped;
        wrote = true;
      }
      // An engine that wrote with some FAILED outcomes exits 2 with the report complete.
      const failed = (doc.stamped as { failed: number } | undefined)?.failed ?? 0;
      const exit = opts.exitWith && opts.exitWith.approve === approve ? opts.exitWith.code : failed > 0 ? 2 : 0;
      return { code: exit, stdout: JSON.stringify(doc, null, 2), out: exit === 1 ? "Error: boom" : "" };
    }
    return { code: 1, stdout: "", out: `unexpected ${args.join(" ")}` };
  };
  return { exec, calls, live, after };
}

const pairsFile = (pairs: Array<{ address: string; id: string }>): string => [JSON.stringify({ pairs: "v1" }), ...pairs.map((p) => JSON.stringify({ ...p, from: "hand" }))].join("\n") + "\n";

describe("planEstateMigration: an adoption from a pairs file", () => {
  function setup(opts: Parameters<typeof fakeIds>[0] = {}, code = ["aws_sqs_queue.jobs"], pairs = [{ address: "aws_sqs_queue.jobs", id: "q-9" }]) {
    const repo = mkdtempSync(join(tmpdir(), "chant-pairs-"));
    const bin = fakeIds(opts);
    bin.live.set("aws_sqs_queue.jobs", { estate: undefined, id: "q-9" });
    const r = root(repo, "app", "app", code);
    writeFileSync(join(r.dir, "app.pairs"), pairsFile(pairs));
    return { bin, roots: [r], dir: r.dir, work: mkdtempSync(join(tmpdir(), "chant-pairs-work-")) };
  }
  const pairs = [{ root: "app", file: "app.pairs" }];

  test("runs live-import with an absolute -ids and no -state, without and then with -approve, and plans clean", async () => {
    const { bin, roots, work, dir } = setup({ updates: ["aws_sqs_queue.jobs"] });
    const lines: string[] = [];
    const planned = await planEstateMigration({ name: "adopt-app", pairs, roots, work, exec: bin.exec, log: (l) => lines.push(l) });
    expect(planned.change).toBe("adopt");
    expect(planned.pairs.map((p) => [p.root, p.file, p.location, p.changes, p.updates])).toEqual([["app", join(dir, "app.pairs"), "app.pairs", [], ["aws_sqs_queue.jobs"]]]);
    expect(planned.stamps).toEqual([{ root: "app", estate: "app", address: "aws_sqs_queue.jobs", type: "aws_sqs_queue", status: "VERIFIED", live_id: "q-9" }]);
    expect(planned.resources).toBe(1);
    // The in-place update the bar allows is listed in the proof, not a change of it.
    expect(planned.roots[0]).toMatchObject({ location: "estate app", source: { location: "app.pairs" }, proof: { changes: [], summary: "live-import -ids: 1 of 1 pair verified; the plan updates 1 in place: aws_sqs_queue.jobs" } });
    expect(planned.roots[0]!.source!.version_id).toBeUndefined();
    const ledger = fakeLedger();
    ledger.approve("bo");
    const r = await runStateMigration({ ...gated(ledger, planned, "adopt-app"), detail: planned.detail });
    expect(r.status).toBe("applied");
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBe("app");
    const imports = bin.calls.filter((c) => c.startsWith("app: live-import"));
    const ids = `-ids=${join(dir, "app.pairs")}`;
    // Plan, the source read again under the write, then the write.
    expect(imports).toEqual([`app: live-import -no-color ${ids} -estate=app -json`, `app: live-import -no-color ${ids} -estate=app -json`, `app: live-import -no-color ${ids} -estate=app -json -approve`]);
    expect(imports.some((c) => c.includes("-state"))).toBe(false);
    expect(lines).toContain("app: aws_sqs_queue.jobs (q-9) now carries tofu-address=aws_sqs_queue.jobs, tofu-estate=app");
    expect(ledger.details[0]).toMatchObject({ "app.source": "app.pairs", stamped: "app", "app.stamped": 1 });
    expect(ledger.details[0]!.unverified).toBeUndefined();
  });

  test("a record-carried pair the engine seeds is written like a tagged one, and a re-run answers already recorded", async () => {
    const two = [{ address: "aws_sqs_queue.jobs", id: "q-9" }, { address: "random_id.suffix", id: "q2rTkA" }];
    const { bin, roots, work } = setup({ records: ["random_id.suffix"] }, ["aws_sqs_queue.jobs", "random_id.suffix"], two);
    const lines: string[] = [];
    const planned = await planEstateMigration({ name: "adopt-app", pairs, roots, work, exec: bin.exec, log: (l) => lines.push(l) });
    // The dry run: the seeded record is a pair written, not a change of the proof.
    expect(planned.roots[0]!.proof).toEqual({ changes: [], summary: "live-import -ids: 2 of 2 pairs verified" });
    expect(planned.resources).toBe(2);
    expect(planned.pairs[0]!.report.entries[1]).toMatchObject({ carrier: "record", record: { store: "record_store", existing: "none" } });
    const ledger = fakeLedger();
    ledger.approve("bo");
    expect((await runStateMigration({ ...gated(ledger, planned, "adopt-app"), detail: planned.detail })).status).toBe("applied");
    expect(lines).toContain("app: aws_sqs_queue.jobs (q-9) now carries tofu-address=aws_sqs_queue.jobs, tofu-estate=app");
    expect(lines).toContain("app: random_id.suffix (q2rTkA) now has a record in record_store at tofu-records/app/random_id.suffix");
    expect(lines).toContain("app: 1 stamped into estate app, 0 already stamped, 1 recorded, 0 already recorded, 0 skipped");
    expect(ledger.details[0]).toMatchObject({ stamped: "app", "app.stamped": 2 });

    // Again: the record is in place, the engine answers ALREADY_RECORDED, and nothing is written.
    const again = await planEstateMigration({ name: "adopt-app", pairs, roots, work, exec: bin.exec, log: (l) => lines.push(l) });
    expect(again.pairs[0]!.report.entries[1]!.record).toMatchObject({ existing: "same" });
    expect(again.roots[0]!.proof.changes).toEqual([]);
    const next = fakeLedger();
    next.approve("bo");
    expect((await runStateMigration({ ...gated(next, again, "adopt-app"), detail: again.detail })).status).toBe("applied");
    expect(lines).toContain("app: random_id.suffix: already recorded in record_store at tofu-records/app/random_id.suffix");
    expect(lines).toContain("app: 0 stamped into estate app, 1 already stamped, 0 recorded, 1 already recorded, 0 skipped; nothing was written");
    expect(next.details[0]).toMatchObject({ stamped: "app", "app.stamped": 0 });
  });

  test("an instance of a directory run as several plans with -estate after the write; a root that names its estate plans with none", async () => {
    for (const instance of [true, false]) {
      const { bin, roots, work } = setup();
      const planned = await planEstateMigration({ name: "adopt-app", pairs, roots: roots.map((r) => ({ ...r, instance })), work, exec: bin.exec });
      const ledger = fakeLedger();
      ledger.approve("bo");
      expect((await runStateMigration(gated(ledger, planned, "adopt-app"))).status).toBe("applied");
      const plans = bin.calls.filter((c) => c.startsWith("app: plan"));
      expect(plans).toHaveLength(1);
      expect(plans[0]!.includes("-estate=app")).toBe(instance);
      expect(bin.calls.filter((c) => c.startsWith("app: live-import")).every((c) => c.includes("-estate=app"))).toBe(true);
    }
  });

  test("pairs beside moves or backends, or a root named twice, is refused", async () => {
    const { bin, roots, work } = setup();
    await expect(planEstateMigration({ name: "m", pairs, moves: [{ from: "app", to: "app", addresses: ["x.y"] }], roots, work, exec: bin.exec })).rejects.toBeInstanceOf(MigrationError);
    await expect(planEstateMigration({ name: "m", pairs, backends: [{ root: "app", from: { backend: "local", config: { path: "old.tfstate" } } }], roots, work, exec: bin.exec })).rejects.toBeInstanceOf(MigrationError);
    await expect(planEstateMigration({ name: "m", pairs: [...pairs, { root: "app", file: "other.pairs" }], roots, work, exec: bin.exec })).rejects.toThrow(/named twice/);
    expect(bin.calls.filter((c) => c.includes("live-import"))).toEqual([]);
  });

  test("a byte changed in the pairs file after the plan refuses the write, and asked again answers approval-moved", async () => {
    const { bin, roots, work, dir } = setup();
    const planned = await planEstateMigration({ name: "adopt-app", pairs, roots, work, exec: bin.exec });
    // Approved, then a byte of the file changes before the write: nothing is written.
    const approved = fakeLedger();
    approved.approve("bo");
    writeFileSync(join(dir, "app.pairs"), `${pairsFile([{ address: "aws_sqs_queue.jobs", id: "q-9" }])} `);
    expect(await runStateMigration(gated(approved, planned, "adopt-app"))).toMatchObject({ status: "moved", exit: 4 });
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBeUndefined();
    expect(bin.calls.some((c) => c.includes("-approve"))).toBe(false);

    // The request of the first plan waits and is approved; the plan of the changed file asks again.
    writeFileSync(join(dir, "app.pairs"), pairsFile([{ address: "aws_sqs_queue.jobs", id: "q-9" }]));
    const first = await planEstateMigration({ name: "adopt-app", pairs, roots, work, exec: bin.exec });
    const ledger = fakeLedger();
    const attachments = new Map<string, string>();
    const ask = ledger.requestGate;
    ledger.requestGate = async (i) => {
      const got = await ask(i);
      attachments.set(got.digest, i.attachment ?? "");
      return got;
    };
    const waiting = await runStateMigration(gated(ledger, first, "adopt-app"));
    expect(waiting.status).toBe("waiting");
    const read = ledger.readGatedRequests;
    ledger.readGatedRequests = async (op, o) => (await read(op, o)).map((g) => (g.digest === (waiting as { digest: string }).digest ? { ...g, approvals: [{ resolvedBy: "bo", timestamp: "2026-11-08T10:00:00Z" } as never] } : g));
    writeFileSync(join(dir, "app.pairs"), `${pairsFile([{ address: "aws_sqs_queue.jobs", id: "q-9" }])}\n`);
    const second = await planEstateMigration({ name: "adopt-app", pairs, roots, work, exec: bin.exec });
    const r = await runStateMigration({ ...gated(ledger, second, "adopt-app"), readAttachment: async (_op, d) => attachments.get(d) });
    expect(r).toMatchObject({ status: "approval-moved", exit: 4, approvedBy: "bo", moved: ["app"] });
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBeUndefined();
  });

  test("a refused pair and a missing one are changes of the proof, and nothing is asked", async () => {
    const { bin, roots, work } = setup({}, ["aws_sqs_queue.jobs", "aws_s3_bucket.logs"], [
      { address: "aws_sqs_queue.jobs", id: "q-9" },
      { address: "aws_s3_bucket.logs", id: "gone-1" },
      { address: "aws_s3_bucket.ghost", id: "ghost-1" },
    ]);
    const planned = await planEstateMigration({ name: "adopt-app", pairs, roots, work, exec: bin.exec });
    const changes = planned.roots[0]!.proof.changes;
    expect(changes).toContain("aws_s3_bucket.ghost: refused, No resource block aws_s3_bucket.ghost is declared in the root module.");
    expect(changes).toContain("aws_s3_bucket.logs: missing, The live system reports that gone-1 does not exist.");
    const ledger = fakeLedger();
    expect(await runStateMigration(gated(ledger, planned, "adopt-app"))).toMatchObject({ status: "proof-failed", failing: ["app"] });
    expect(ledger.writes).toEqual([]);
  });

  test("a nonzero failed count fails the write", async () => {
    const { bin, roots, work } = setup({ failStamp: true });
    const planned = await planEstateMigration({ name: "adopt-app", pairs, roots, work, exec: bin.exec });
    const ledger = fakeLedger();
    ledger.approve("bo");
    const r = await runStateMigration({ ...gated(ledger, planned, "adopt-app"), detail: planned.detail });
    expect(r).toMatchObject({ status: "failed", exit: 1 });
    expect(r.status === "failed" && r.error).toMatch(/failed to stamp 1 resource in app/);
    expect(ledger.details[0]).toMatchObject({ stamped: "app" });
  });

  test("exit 2 on the dry run is still fatal, and so is exit 1 on the write", async () => {
    const dry = setup({ exitWith: { approve: false, code: 2 } });
    await expect(planEstateMigration({ name: "adopt-app", pairs, roots: dry.roots, work: dry.work, exec: dry.bin.exec })).rejects.toThrow(/could not check the pairs of app/);
    const one = setup({ exitWith: { approve: true, code: 1 } });
    const planned = await planEstateMigration({ name: "adopt-app", pairs, roots: one.roots, work: one.work, exec: one.bin.exec });
    const ledger = fakeLedger();
    ledger.approve("bo");
    const r = await runStateMigration({ ...gated(ledger, planned, "adopt-app"), detail: planned.detail });
    expect(r).toMatchObject({ status: "failed", exit: 1 });
    expect(r.status === "failed" && r.error).toMatch(/could not stamp the pairs of app/);
  });

  test("a root whose dry-run plan shows a create never reaches the write", async () => {
    const { bin, roots, work } = setup({}, ["aws_sqs_queue.jobs", "aws_sqs_queue.unpaired"]);
    const planned = await planEstateMigration({ name: "adopt-app", pairs, roots, work, exec: bin.exec });
    expect(planned.roots[0]!.proof.changes).toEqual(["aws_sqs_queue.unpaired: create"]);
    const ledger = fakeLedger();
    ledger.approve("bo");
    expect(await runStateMigration(gated(ledger, planned, "adopt-app"))).toMatchObject({ status: "proof-failed", failing: ["app"] });
    expect(bin.calls.some((c) => c.includes("-approve"))).toBe(false);
  });

  test("a plan after the write that still differs fails the migration with its markers written, and a re-run verifies without writing again", async () => {
    const { bin, roots, work } = setup();
    const lines: string[] = [];
    const planned = await planEstateMigration({ name: "adopt-app", pairs, roots, work, exec: bin.exec, log: (l) => lines.push(l) });
    bin.after.push("aws_sqs_queue.jobs=update");
    const ledger = fakeLedger();
    ledger.approve("bo");
    const r = await runStateMigration({ ...gated(ledger, planned, "adopt-app"), detail: planned.detail });
    expect(r).toMatchObject({ status: "failed", exit: 1, error: "after the write, app plan changes" });
    // Nothing is rolled back: the marker stays, and the finished line names the root as stamped and unverified, with its plan.
    expect(bin.live.get("aws_sqs_queue.jobs")!.estate).toBe("app");
    expect(ledger.details[0]).toMatchObject({ result: "failed", stamped: "app", "app.stamped": 1, unverified: "app", "app.plan": "aws_sqs_queue.jobs: update" });
    expect(lines).toContain("app: aws_sqs_queue.jobs (q-9) now carries tofu-address=aws_sqs_queue.jobs, tofu-estate=app");

    // The same migration again, its pairs unchanged: the write finds every marker in place and writes none, and the root is planned again.
    bin.after.length = 0;
    const again = await planEstateMigration({ name: "adopt-app", pairs, roots, work, exec: bin.exec, log: (l) => lines.push(l) });
    expect(again.roots[0]!.source!.digest).toBe(planned.roots[0]!.source!.digest);
    const next = fakeLedger();
    next.approve("bo");
    const second = await runStateMigration({ ...gated(next, again, "adopt-app"), detail: again.detail });
    expect(second.status).toBe("applied");
    expect(lines).toContain("app: aws_sqs_queue.jobs: already stamped");
    expect(lines).toContain("app: 0 stamped into estate app, 1 already stamped, 0 skipped; nothing was written");
    expect(next.details[0]).toMatchObject({ stamped: "app", "app.stamped": 0 });
  });
});

describe("live-import -ids's JSON report", () => {
  const fixture = (name: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "__fixtures__", "live-import-ids", name), "utf-8");

  test("parseIdsReport reads the dry run's entries, refusals, counts and plan", () => {
    const r = parseIdsReport(fixture("dry-run.json"));
    expect(r).toMatchObject({ estate: "acme", approve: false, bar_holds: false, wrote: false, counts: { pairs: 7, refused: 1, missing: 1, would_write: 4, record_carried: 1, would_record: 0 } });
    expect(r.stamped).toBeUndefined();
    expect(r.entries.every((e) => e.record === null)).toBe(true);
    expect(r.entries.map((e) => [e.address, e.status, e.carrier])).toEqual([
      ["aws_s3_bucket.logs", "VERIFIED", "tags"],
      ["aws_vpc.main", "VERIFIED", "tags"],
      ["aws_vpc.pool[0]", "VERIFIED", "tags"],
      ["aws_vpc.pool[1]", "VERIFIED", "tags"],
      ['aws_s3_bucket.site["eu"]', "MISSING", ""],
      ["random_id.suffix", "UNTAGGABLE", "record"],
      ["aws_s3_bucket.ghost", "REFUSED", ""],
    ]);
    expect(r.entries[2]!.tags).toEqual({ "tofu-address": "aws_vpc.pool:0", "tofu-estate": "acme", "tofu-slot": "0" });
    expect(r.plan).toEqual({ ran: true, error: "", creates: ['aws_s3_bucket.site["eu"]', "random_id.suffix"], updates: ["aws_s3_bucket.logs"], deletes: [], replaces: [] });
    const proof = idsProofChanges("acme", r);
    expect(proof.changes).toEqual([
      `aws_s3_bucket.site["eu"]: missing, ${r.entries[4]!.reason}`,
      `random_id.suffix: not written, untaggable, ${r.entries[5]!.reason}`,
      `aws_s3_bucket.ghost: refused, ${r.entries[6]!.reason}`,
      'aws_s3_bucket.site["eu"]: create',
      "random_id.suffix: create",
    ]);
    expect(proof.updates).toEqual(["aws_s3_bucket.logs"]);
  });

  test("parseIdsReport reads the write's outcomes and counts", () => {
    const r = parseIdsReport(fixture("approve.json"));
    expect(r).toMatchObject({ approve: true, bar_holds: true, wrote: true, stamped: { stamped: 4, already_stamped: 0, failed: 0, skipped: 0 } });
    expect(r.entries[0]).toMatchObject({ outcome: "STAMPED", tags_written: { "tofu-address": "aws_s3_bucket.logs", "tofu-estate": "acme" } });
    expect(r.entries[4]!.outcome).toBeUndefined();
  });

  test("parseIdsReport reads a record-carried entry's record and the write's record counts", () => {
    const w = parseIdsReport(fixture("record-approve.json"));
    expect(w.counts).toMatchObject({ record_carried: 1, would_record: 1 });
    expect(w.stamped).toEqual({ stamped: 1, already_stamped: 0, failed: 0, skipped: 0, recorded: 1, sensitivity_recorded: 0, already_recorded: 0 });
    expect(w.entries[0]!.record).toBeNull();
    expect(w.entries[1]).toMatchObject({ carrier: "record", outcome: "RECORDED", record: { kind: "object", store: "record_store", key: "tofu-records/acme/random_id/cmFuZG9tX2lkLnN1ZmZpeA", value: "q2rTkA", existing: "none" } });
    // An engine that counts no records reads as zero of each.
    expect(parseIdsReport(fixture("approve.json")).stamped).toMatchObject({ recorded: 0, sensitivity_recorded: 0, already_recorded: 0 });
  });

  test("a record-carried entry with a record is written, one with none is not, and a conflicting record is refused", () => {
    const doc = JSON.parse(fixture("dry-run.json")) as { entries: Record<string, unknown>[]; plan: Record<string, unknown> };
    doc.plan = { ...doc.plan, creates: [], create: 0 };
    const seeded = { kind: "object", store: "record_store", key: "tofu-records/acme/random_id/x", value: "q2rTkA", existing: "none" };
    doc.entries[5] = { ...doc.entries[5], record: seeded };
    expect(idsProofChanges("acme", parseIdsReport(JSON.stringify(doc))).changes.some((c) => c.startsWith("random_id.suffix"))).toBe(false);
    doc.entries[5] = { ...doc.entries[5], record: { ...seeded, existing: "same" } };
    expect(idsProofChanges("acme", parseIdsReport(JSON.stringify(doc))).changes.some((c) => c.startsWith("random_id.suffix"))).toBe(false);
    doc.entries[5] = { ...doc.entries[5], record: null };
    expect(idsProofChanges("acme", parseIdsReport(JSON.stringify(doc))).changes).toContain(`random_id.suffix: not written, untaggable, ${String(doc.entries[5]!.reason)}`);
    doc.entries[5] = { ...doc.entries[5], status: "REFUSED", carrier: "", reason: "A different record is held.", record: null };
    expect(idsProofChanges("acme", parseIdsReport(JSON.stringify(doc))).changes).toContain("random_id.suffix: refused, A different record is held.");
  });

  test("fields, statuses and outcomes a later engine adds are read, not refused; an unknown status is a pair not written", () => {
    const doc = JSON.parse(fixture("dry-run.json")) as { entries: Record<string, unknown>[]; counts: Record<string, number>; plan: Record<string, unknown>; seeded?: unknown };
    doc.seeded = { records: 1 };
    doc.counts.record_seeded = 1;
    doc.entries[5] = { ...doc.entries[5], status: "RECORD_SEEDED", carrier: "record", outcome: "SEEDED", record: { kept: true } };
    doc.plan = { ...doc.plan, creates: [], create: 0 };
    const r = parseIdsReport(`warning on the way\n${JSON.stringify(doc)}`);
    expect(r.counts.record_seeded).toBe(1);
    expect(r.entries[5]).toMatchObject({ status: "RECORD_SEEDED", outcome: "SEEDED" });
    expect(idsProofChanges("acme", r).changes).toContain(`random_id.suffix: not written, record seeded, ${r.entries[5]!.reason}`);
  });

  test("a report of another version, or none, is refused", () => {
    expect(() => parseIdsReport(JSON.stringify({ live_import_ids: "v2" }))).toThrow(MigrationError);
    expect(() => parseIdsReport("Error: no pairs file")).toThrow(MigrationError);
  });
});
