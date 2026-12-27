import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { writePlannedFiles } from "../planned-files";
import { trustPlan, trustText, type TrustPlanInput } from "./trust-plan";

/** A temporary directory, left for the OS to clear. */
const dir = (): string => mkdtempSync(join(tmpdir(), "chant-trust-plan-"));
const checkout = (): string => {
  const d = dir();
  execFileSync("git", ["-C", d, "init", "-q"]);
  return d;
};
const trust = (d: string, text: string): void => {
  mkdirSync(join(d, ".chant"), { recursive: true });
  writeFileSync(join(d, ".chant/trust.json"), text);
};

const input: TrustPlanInput = {
  forge: "github",
  repository: "acme/infra",
  branch: "main",
  workflow: ".github/workflows/acme.yml",
  workflowName: "acme",
  config: "acme.yml",
  evidence: { identity: "oidc" },
  local: false,
  hooks: ["fmt", "lint"],
  checks: [{ check: "plan", command: "/acme plan on the pull request" }],
  chant: "npx chant",
  gate: "first",
  withoutGate: "stop",
  reformat: false,
};

describe("trustText", () => {
  test("the workflow's identity on the default branch", () => {
    const r = trustText(undefined, input);
    expect(JSON.parse(r.text)).toMatchObject({ schema: 1, roles: { runner: ["ci"] }, keyless: { identities: [{ subject: "https://github.com/acme/infra/.github/workflows/acme.yml@refs/heads/main" }] } });
    expect(r.notes.map((n) => n.kind)).toEqual(["trusted-root"]);
  });

  test("a note for each identity init cannot work out", () => {
    const { repository: _, ...none } = input;
    expect(trustText(undefined, none).notes.map((n) => n.kind)).toEqual(["no-repository", "trusted-root"]);
    const forgejo = trustText(undefined, { ...input, forge: "forgejo" });
    expect(forgejo.notes[0]).toMatchObject({ kind: "forgejo-identity", text: expect.stringMatching(/^add the acme workflow's keyless identity/) });
    expect(JSON.parse(forgejo.text)).toEqual({ schema: 1 });
  });

  test("local checks merge into the file's own", () => {
    const before = JSON.stringify({ schema: 1, local: { checks: [{ check: "fmt" }] } });
    const r = trustText(before, { ...input, evidence: {}, local: true });
    expect(JSON.parse(r.text).local.checks).toEqual([{ check: "fmt" }, { check: "lint" }]);
    expect(r.notes.map((n) => n.kind)).toEqual(["local-keys"]);
    expect(trustText(undefined, { ...input, evidence: {}, local: true, hooks: [] }).notes.map((n) => n.kind)).toEqual(["no-hooks"]);
  });

  test("a result chant cannot read names the product's config", () => {
    expect(() => trustText('{"schema":1,"bogus":1}', { ...input, evidence: {} })).toThrow(/with acme\.yml's evidence is not a trust config chant reads/);
  });
});

describe("trustPlan", () => {
  const keys = (d: string, over: Partial<TrustPlanInput> = {}) => Object.keys(JSON.parse(trustPlan(d, { ...input, ...over }).files[0]!.content));

  test("the gate's rule goes first or last, and both hold the same parts", () => {
    const d = checkout();
    expect(keys(d)).toEqual(["schema", "refs", "roles", "keyless"]);
    expect(keys(d, { gate: "last" })).toEqual(["schema", "roles", "keyless", "refs"]);
    const p = trustPlan(d, input);
    expect(p.files.map((f) => [f.status, f.mode, f.local])).toEqual([["created", undefined, undefined], ["created", 0o755, true]]);
    expect(p.files[1]!.content).toContain("exec npx chant workspace ref-gate pre-push");
  });

  test.each(["first", "last"] as const)("a second run changes nothing (gate %s)", (gate) => {
    const d = checkout();
    writePlannedFiles(trustPlan(d, { ...input, gate }).files);
    expect(trustPlan(d, { ...input, gate }).files.map((f) => f.status)).toEqual(["unchanged", "unchanged"]);
  });

  test.each(["first", "last"] as const)("a file that is right already is reformatted only when asked (gate %s)", (gate) => {
    const d = checkout();
    trust(d, JSON.stringify(JSON.parse(trustPlan(d, { ...input, gate }).files[0]!.content)));
    expect(trustPlan(d, { ...input, gate }).files[0]!.status).toBe("unchanged");
    expect(trustPlan(d, { ...input, gate, reformat: true }).files[0]!.status).toBe("updated");
  });

  test("outside a checkout: nothing, or the trust file with a note", () => {
    const d = dir();
    expect(trustPlan(d, input)).toMatchObject({ files: [], notes: [{ kind: "no-checkout" }] });
    const kept = trustPlan(d, { ...input, withoutGate: "trust-file" });
    expect(kept.files).toHaveLength(1);
    expect(kept.notes.map((n) => n.kind)).toEqual(["trusted-root", "gate-failed"]);
  });

  test("a gate that cannot be planned throws, or is a note", () => {
    const d = checkout();
    expect(() => trustPlan(d, { ...input, checks: [] })).toThrow(/at least one check/);
    expect(trustPlan(d, { ...input, checks: [], withoutGate: "trust-file" }).notes.at(-1)).toMatchObject({ kind: "gate-failed", text: expect.stringMatching(/^add the ref gate's rule and pre-push hook: /) });
  });
});
