/**
 * The cloud identities a generated pull-request pipeline takes (#4296): the
 * workspace declaration's `ci.identity.cloud`, resolved for the pipeline's
 * environment and member (../ci-identity.ts). Read from the working tree of
 * the workspace that holds `cwd`, as `ci.reportUrl` is (./ci-report-url.ts).
 * A directory outside a workspace reads nothing.
 */

import { relative, resolve, sep } from "node:path";
import { findWorkspaceRoot } from "../project-root";
import type { PrEnvIdentityMode } from "../ci-jobs";
import { resolveCloudIdentity, resolvePrEnvCloudIdentity, resolveTargetCloudIdentity, type CloudTradeSpec, type PipelineCloudIdentity, type TargetNames } from "../ci-identity";

/** The plan and apply identities of the pipeline for `env` and `member`, or undefined. */
export async function declaredCloudIdentity(cwd: string, env: string, member?: string): Promise<PipelineCloudIdentity | undefined> {
  const found = findWorkspaceRoot(cwd);
  if (!found) return undefined;
  const [{ readDeclaration, WorkspaceReadError }, { workingTree }] = await Promise.all([import("./declaration"), import("./tree")]);
  try {
    return resolveCloudIdentity(readDeclaration(workingTree(found.dir)).ci?.identity?.cloud, env, member);
  } catch (err) {
    if (!(err instanceof WorkspaceReadError)) throw err;
    throw Object.assign(new Error(`${err.describe()} [${err.code}]`), { code: err.code });
  }
}

/** What `ci.identity.cloud` and `ci.prEnvironment.identity` give a pull request environment's jobs. */
export interface DeclaredPrEnvIdentity {
  /** The trade env-plan takes (`resolvePrEnvCloudIdentity`). */
  plan?: CloudTradeSpec;
  /** The trade env-up, env-down and env-sweep take. */
  apply?: CloudTradeSpec;
  /** `ci.prEnvironment.identity`, when the declaration sets one. */
  mode?: PrEnvIdentityMode;
}

/** The trades a pull request environment's jobs take for `member` (#4330, `resolvePrEnvCloudIdentity`), or undefined outside a workspace. */
export async function declaredPrEnvCloudIdentity(cwd: string, member?: string): Promise<DeclaredPrEnvIdentity | undefined> {
  const found = findWorkspaceRoot(cwd);
  if (!found) return undefined;
  const [{ readDeclaration, WorkspaceReadError }, { workingTree }] = await Promise.all([import("./declaration"), import("./tree")]);
  try {
    const ci = readDeclaration(workingTree(found.dir)).ci;
    const [plan, apply] = (["plan", "apply"] as const).map((which) => resolvePrEnvCloudIdentity(ci?.identity?.cloud, member, which));
    const mode = ci?.prEnvironment?.identity;
    return { ...(plan ? { plan } : {}), ...(apply ? { apply } : {}), ...(mode ? { mode } : {}) };
  } catch (err) {
    if (!(err instanceof WorkspaceReadError)) throw err;
    throw Object.assign(new Error(`${err.describe()} [${err.code}]`), { code: err.code });
  }
}

/** A target-to-identity lookup, as {@link declaredTargetCloudIdentity} returns it. */
export type TargetCloudIdentityLookup = (target: TargetNames) => PipelineCloudIdentity | undefined;

/**
 * The plan and apply identities of each target (#4332,
 * `resolveTargetCloudIdentity`) for `env` and the member whose directory
 * holds `cwd`, as one lookup that reads the declaration once. Undefined
 * outside a workspace. A target is one name or several (a Terraform root's
 * key and its directory): a rule covers it when any name matches, and the
 * first rule that does wins. A lexicon that runs several targets in one process,
 * such as `terraform-apply`'s group (#4447), compares them with it.
 */
export async function declaredTargetCloudIdentity(cwd: string, env: string): Promise<TargetCloudIdentityLookup | undefined> {
  const found = findWorkspaceRoot(cwd);
  if (!found) return undefined;
  const [{ readDeclaration, WorkspaceReadError }, { workingTree }, { memberHolding }] = await Promise.all([import("./declaration"), import("./tree"), import("./record-assets")]);
  try {
    const declaration = readDeclaration(workingTree(found.dir));
    const decl = declaration.ci?.identity?.cloud;
    const rel = relative(found.dir, resolve(cwd));
    const posix = sep === "/" ? rel : rel.split(sep).join("/");
    const member = rel.startsWith("..") ? null : memberHolding(posix === "" ? "." : posix, declaration.members ?? []);
    return (target) => resolveTargetCloudIdentity(decl, env, member ?? undefined, target);
  } catch (err) {
    if (!(err instanceof WorkspaceReadError)) throw err;
    throw Object.assign(new Error(`${err.describe()} [${err.code}]`), { code: err.code });
  }
}

/** The workspace declaration's `ci.environmentSets` (#5348), or undefined outside a workspace or when unset. */
export async function declaredEnvironmentSets(cwd: string): Promise<import("../components/environment-sets").EnvironmentSets | undefined> {
  const found = findWorkspaceRoot(cwd);
  if (!found) return undefined;
  const [{ readDeclaration, WorkspaceReadError }, { workingTree }] = await Promise.all([import("./declaration"), import("./tree")]);
  try {
    return readDeclaration(workingTree(found.dir)).ci?.environmentSets;
  } catch (err) {
    if (!(err instanceof WorkspaceReadError)) throw err;
    throw Object.assign(new Error(`${err.describe()} [${err.code}]`), { code: err.code });
  }
}

/** The workspace declaration's `ci.identity.cloud` (#4296), or undefined outside a workspace or when unset. */
export async function declaredCloudIdentityDeclaration(cwd: string): Promise<import("../ci-identity").CloudIdentityDeclaration | undefined> {
  const found = findWorkspaceRoot(cwd);
  if (!found) return undefined;
  const [{ readDeclaration, WorkspaceReadError }, { workingTree }] = await Promise.all([import("./declaration"), import("./tree")]);
  try {
    return readDeclaration(workingTree(found.dir)).ci?.identity?.cloud;
  } catch (err) {
    if (!(err instanceof WorkspaceReadError)) throw err;
    throw Object.assign(new Error(`${err.describe()} [${err.code}]`), { code: err.code });
  }
}
