/**
 * `.chant/trust.json` for a product's `evidence` setting (#5710), as its
 * init plans it. chant reads the file at base. Three parts go in:
 *
 *   refs      the ref gate's rule for the default branch, and the `pre-push`
 *             hook in this clone (`refGateInitPlan`)
 *   keyless   with `evidence.identity: "oidc"`, the signing workflow's
 *             identity on the default branch
 *   local     with local evidence, the check hooks by name, so a hook proven
 *             on a person's machine is skipped in CI
 *
 * A file already there is merged into: a rule, an identity or a local check
 * it has is kept. Nothing is written; the product folds the files into its
 * own plan. What is left for the person comes back as notes, each with its
 * kind, so a product words or drops one of its own accord.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { PipelineEvidence } from "../ci-evidence-jobs";
import { planFile, type PlannedFile } from "../planned-files";
import { refGateInitPlan, type RefGateInitCheck, type RefGateInitPlan } from "../ref-gate-init";
import { TRUST_CONFIG_PATH, trustConfigSchema, type TrustConfig } from "../workspace/trust/policy";
import { ciRunnerIdentity, DEFAULT_TRUSTED_ROOT_PATH, withRunnerIdentity } from "../workspace/trust/runner-identity";

export interface TrustTextInput {
  forge: "github" | "gitlab" | "forgejo";
  /** `owner/name`, or a GitLab project path. Absent, a note asks for the identity. */
  repository?: string;
  /** A self-hosted forge's base URL. */
  server?: string;
  /** The default branch, whose runs sign. */
  branch: string;
  /** The workflow file whose jobs sign, as the forge's certificate names it. */
  workflow: string;
  /** The product's config file, named in an error. */
  config: string;
  /** The workflow in a note: `the <workflowName> workflow's keyless identity`. */
  workflowName: string;
  evidence: PipelineEvidence;
  /** Whether evidence made on a person's machine stands in for a check. */
  local: boolean;
  /** The check hooks by name. */
  hooks: readonly string[];
}

export type TrustNoteKind =
  /** A Forgejo identity only the project can name. */
  | "forgejo-identity"
  /** No repository to name the identity by. */
  | "no-repository"
  /** Where sigstore's trusted root goes. */
  | "trusted-root"
  /** Local evidence needs each person's key. */
  | "local-keys"
  /** Local evidence is on and there is no check hook. */
  | "no-hooks"
  /** The directory is not a git checkout. */
  | "no-checkout"
  /** The ref gate's pieces could not be planned. */
  | "gate-failed"
  /** A note of `refGateInitPlan`'s. */
  | "gate";

export interface TrustNote {
  kind: TrustNoteKind;
  /** The text, starting in lower case where it is a clause of its own, so a product adds its prefix. */
  text: string;
}

/** The trust file's text for `input`'s identity and local checks, merged into `existing`. Throws when the result is not a trust config chant reads. */
export function trustText(existing: string | undefined, input: TrustTextInput): { text: string; notes: TrustNote[] } {
  const notes: TrustNote[] = [];
  const note = (kind: TrustNoteKind, text: string): void => void notes.push({ kind, text });
  const name = `the ${input.workflowName} workflow's keyless identity`;
  let text = existing;
  if (input.evidence.identity === "oidc") {
    if (input.forge === "forgejo") {
      note("forgejo-identity", `add ${name} to ${TRUST_CONFIG_PATH} (keyless.identities, with ci in roles.runner): a Forgejo job's certificate comes from the authority you run, so its issuer and subject are yours to name`);
    } else if (!input.repository) {
      note("no-repository", `add ${name} to ${TRUST_CONFIG_PATH}: init read no repository from the origin remote`);
    } else {
      const identity = ciRunnerIdentity({ forge: input.forge, repository: input.repository, workflow: input.workflow, ref: `refs/heads/${input.branch}`, ...(input.server ? { server: input.server } : {}) });
      text = withRunnerIdentity(text, identity);
    }
    note("trusted-root", `put sigstore's trusted_root.json at ${DEFAULT_TRUSTED_ROOT_PATH}, which ${TRUST_CONFIG_PATH} names under keyless.trustedRoot; until it is there, no keyless evidence verifies`);
  }
  const config: TrustConfig = text === undefined || text.trim() === "" ? { schema: 1 } : (JSON.parse(text) as TrustConfig);
  const next: TrustConfig = { ...config };
  if (input.local && input.hooks.length > 0) {
    const local = config.local ?? {};
    const named = new Set((local.checks ?? []).map((c) => c.check));
    next.local = { ...local, checks: [...(local.checks ?? []), ...input.hooks.filter((h) => !named.has(h)).map((check) => ({ check }))] };
    if (!local.keys?.length) note("local-keys", `add each person's ssh-ed25519 key under local.keys in ${TRUST_CONFIG_PATH}, so ${input.hooks.join(", ")} proven on their machine is skipped in CI`);
  } else if (input.local) {
    note("no-hooks", "evidence.local is set and chant.workspace.json names no check hook, so no check takes local evidence");
  }
  const parsed = trustConfigSchema.safeParse(next);
  if (!parsed.success) throw new Error(`${TRUST_CONFIG_PATH} with ${input.config}'s evidence is not a trust config chant reads: ${parsed.error.issues.map((i) => `${i.path.join(".") || "/"}: ${i.message}`).join("; ")}`);
  return { text: `${JSON.stringify(next, null, 2)}\n`, notes };
}

export interface TrustPlanInput extends TrustTextInput {
  /** The checks the ref gate's rule for the default branch needs. */
  checks: readonly RefGateInitCheck[];
  /** The command the `pre-push` hook runs for chant. */
  chant: string;
  /** Whether the gate's rule goes into the file before the identity and local checks, or after them. It sets the order of a new file's keys. */
  gate: "first" | "last";
  /**
   * With no ref gate to plan. `stop`: outside a git checkout nothing is
   * planned, with a note, and any other failure of the gate throws.
   * `trust-file`: the trust file is still planned, and a note says why the
   * gate is not.
   */
  withoutGate: "stop" | "trust-file";
  /** Whether a file whose content is already right is rewritten in this module's formatting. */
  reformat: boolean;
}

export interface TrustPlan {
  /** The trust file first, then the gate's hook. */
  files: PlannedFile[];
  notes: TrustNote[];
}

/** The root of the checkout `repo` is in, as git names it, or undefined outside one. */
function topOf(repo: string): string | undefined {
  const r = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: repo, encoding: "utf-8" });
  return r.status === 0 ? r.stdout.trim() || undefined : undefined;
}

/** The trust file and the `pre-push` hook for `input`, planned in the checkout `repo`. See the module comment. */
export function trustPlan(repo: string, input: TrustPlanInput): TrustPlan {
  const top = topOf(repo);
  if (!top && input.withoutGate === "stop") {
    return { files: [], notes: [{ kind: "no-checkout", text: `evidence is set and ${repo} is not a git checkout, so init wrote no ${TRUST_CONFIG_PATH}; run init again in the clone` }] };
  }
  const path = join(realpathSync(top ?? repo), TRUST_CONFIG_PATH);
  const existing = existsSync(path) ? readFileSync(path, "utf-8") : undefined;

  const failures: TrustNote[] = [];
  const gateOver = (text: string | undefined): RefGateInitPlan => {
    try {
      return refGateInitPlan(repo, {
        branch: input.branch,
        checks: input.checks,
        chant: input.chant,
        ...(input.evidence.runnerKeySecret ? { runnerKeySecret: input.evidence.runnerKeySecret } : {}),
        ...(text !== undefined ? { trustText: text } : {}),
      });
    } catch (e) {
      if (input.withoutGate === "stop") throw e;
      failures.push({ kind: "gate-failed", text: `add the ref gate's rule and pre-push hook: ${(e as Error).message}` });
      return { files: [], notes: [] };
    }
  };
  const trustOf = (gate: RefGateInitPlan): string | undefined => gate.files.find((f) => f.path === path)?.content;
  /** `text`, or `was` when only its formatting would change. */
  const kept = (text: string, was: string | undefined): string => (!input.reformat && was !== undefined && sameJson(text, was) ? was : text);

  let gate: RefGateInitPlan;
  let own: { text: string; notes: TrustNote[] };
  let content: string;
  if (input.gate === "first") {
    gate = gateOver(existing);
    own = trustText(trustOf(gate) ?? existing, input);
    content = kept(own.text, existing);
  } else {
    own = trustText(existing, input);
    const text = kept(own.text, existing);
    gate = gateOver(text);
    content = trustOf(gate) ?? text;
  }
  return {
    files: [
      planFile(path, content),
      ...gate.files.filter((f) => f.path !== path).map((f) => planFile(f.path, f.content, { ...(f.mode !== undefined ? { mode: f.mode } : {}), ...(f.local ? { local: true } : {}) })),
    ],
    notes: [...own.notes, ...failures, ...gate.notes.map((text): TrustNote => ({ kind: "gate", text }))],
  };
}

function sameJson(a: string, b: string): boolean {
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return false;
  }
}
