/**
 * Whether a face of a converted Checkov rule agrees with the policy's own
 * fixture (#5679). Used by the fixture replay (`scripts/checkov/replay.ts`),
 * which decides what ships, and by the set's tests, which replay the shipped
 * rules' fixtures from the repository.
 *
 * Agreement: every address the fixture's `expected.yaml` lists under `fail`
 * is judged a failure, and every address under `pass` is judged a pass. An
 * address the face does not judge, or reports as not determined, disagrees.
 */
import type { PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import type { PlanVerdict } from "@intentius/chant/plan-policy";

export interface Expected {
  pass: string[];
  fail: string[];
}

/** Read Checkov's `expected.yaml`: top-level `pass:` and `fail:` lists of quoted or bare addresses. Other keys are ignored. */
export function parseExpected(text: string): Expected {
  const out: Expected = { pass: [], fail: [] };
  let list: string[] | undefined;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trimEnd();
    if (line.trim() === "") continue;
    const key = /^([A-Za-z_]+):\s*$/.exec(line);
    if (key) {
      list = key[1] === "pass" ? out.pass : key[1] === "fail" ? out.fail : undefined;
      continue;
    }
    const item = /^\s*-\s*["']?([^"']+)["']?\s*$/.exec(line);
    if (item && list) list.push(item[1]!);
  }
  return out;
}

export type Judgement = "pass" | "fail" | "not determined";

/** What a face said about each address it judged. */
export type Judged = Map<string, Judgement>;

function merge(into: Judged, address: string, j: Judgement): void {
  const rank: Record<Judgement, number> = { pass: 0, "not determined": 1, fail: 2 };
  const was = into.get(address);
  if (was === undefined || rank[j] > rank[was]) into.set(address, j);
}

/** The address a resource instance belongs to: `aws_s3_bucket.b[0]` is `aws_s3_bucket.b`. */
export function baseAddress(address: string): string {
  return address.replace(/\[[^\]]*\]$/, "");
}

/** Source-face judgements: every judged address passes unless a diagnostic names it. */
export function sourceJudged(addresses: Iterable<string>, diagnostics: readonly PostSynthDiagnostic[]): Judged {
  const out: Judged = new Map();
  for (const a of addresses) merge(out, a, "pass");
  for (const d of diagnostics) {
    const m = /^(?:Not determined: )?"([^"]+)"/.exec(d.message);
    if (!m) continue;
    merge(out, m[1]!, d.severity === "info" ? "not determined" : "fail");
  }
  return out;
}

/** Plan-face judgements over the addresses the plan holds. */
export function planJudged(addresses: Iterable<string>, verdict: PlanVerdict): Judged {
  const out: Judged = new Map();
  for (const a of addresses) merge(out, baseAddress(a), "pass");
  for (const f of [...verdict.denials, ...verdict.warnings]) {
    if (!f.resource) continue;
    merge(out, baseAddress(f.resource), f.message.startsWith("Not determined at plan time:") ? "not determined" : "fail");
  }
  return out;
}

/** The disagreements of one face with the fixture, one sentence each; empty when it agrees. */
export function disagreements(expected: Expected, judged: Judged): string[] {
  const out: string[] = [];
  for (const [want, list] of [
    ["fail", expected.fail],
    ["pass", expected.pass],
  ] as const) {
    for (const a of list) {
      const got = judged.get(a);
      if (got === undefined) out.push(`${a} is expected to ${want} and is not judged`);
      else if (got !== want) out.push(`${a} is expected to ${want} and ${got === "not determined" ? "is not determined" : got === "fail" ? "fails" : "passes"}`);
    }
  }
  return out;
}
