/**
 * The workspace declaration, `chant.workspace.json` or `.jsonc` (#2524 D1, D2;
 * ws-051 for example groups).
 *
 * Every read goes through {@link parseDeclaration}: the text is parsed with
 * positions, the declared `minReader` is checked, the result is validated
 * against the JSON Schema shipped beside this file, and then the rules JSON
 * Schema can't say are checked in code: unique names, and the placement rules.
 * Any failure is a {@link WorkspaceReadError} naming the file, line and
 * column. A declaration never reads as empty.
 *
 * Group matches depend on the tree, so their placement is checked when they
 * are expanded ({@link resolveGroups}).
 *
 * Everything under `workspace/` loads only when a `chant workspace` command
 * runs. The level-0 goldens (#2526) fail if a level-0 command loads it.
 */

import schema from "./declaration.schema.json" with { type: "json" };
import { loadAjv2020 } from "./ajv2020";
import { readChantPackageVersion } from "../package-version";
import { parseReportUrl } from "../pr-report-url";
import { notifyConfigProblem } from "../notify";
import { cloudIdentityProblems } from "../ci-identity";
import { assertPrLoopHooks } from "../op/op-waves";
import { quorumProblems } from "../op/gate-quorum";
import { gateBaseApprovalProblems } from "../op/gate-approval";
import { assertGatePolicySettings } from "../gate-policy";
import { costEstimateProblems } from "../cost-estimate";
import {
  parseDeclarationWith, readDeclarationWith, type Declaration, type DeclarationHost, type DeclarationValidate,
  type ReadOptions, type SettingsChecks,
} from "./declaration-core";
import type { WorkspaceTree } from "./tree-path";

export {
  DECLARATION_SCHEMA_ID, DECLARATION_FILES, DECLARATION_SCHEMA_VERSION, RESERVED_NAMES, NAME_PATTERN,
  WORKSPACE_ERROR_CODES, type WorkspaceErrorCode, type ErrorLocation, WorkspaceReadError, type Suppression,
  type CheckSeverity, type ChangeSeverity, type ChangesPolicy, PRINCIPAL_CLASSES, type CorePrincipalClass,
  type PrincipalClass, WRITE_VERBS, type WriteVerb, type ClassScope, type ProtectedPath, type WriteScope,
  type SignedGate, type IdentityPolicy, type AgentDeclaration, type CiSkipped, type CiBuild, type CiPhase,
  greenBranches, type CiNotify, DEFAULT_CI_WINDOW, type CiGreen, type CiMergeQueue, MERGE_QUEUE_MAX_RETRIES,
  DEFAULT_QUARANTINE_MAX_DAYS, type CiQuarantine, type CiQuarantineEntry, type CiLane, laneTagPrefixes, laneOf,
  type CiSource, type CiWorkflow, type CiLocks, type CiLockGrain, type CiDeclaration, type CiPrEnvironment,
  DEFAULT_PR_ENVIRONMENT_TTL, type MemberRole, type GeneratedFile, type LinkDeclaration, DIAGRAM_TOOLS,
  type DiagramTool, type DiagramRenderer, type DiagramDeclaration, type RecordKindDeclaration, type BoxCapability,
  type BoxDeclaration, DEFAULT_SHIP_GATE, DEFAULT_SHIP_ENV, type BoxShip, REPLICATE_REF_CLASSES,
  type ReplicateRefClass, REPLICATE_TRIGGERS, type ReplicateTrigger, DEFAULT_REPLICATE_REMOTE, type BoxReplicate,
  FACTORY_CHECK_KINDS, type FactoryCheckKind, type BoxFactory, type FactoryTier, type FactoryPublish,
  DEFAULT_PUBLISH_BRANCH_PREFIX, type BoxListing, type BoxService, type BoxIsolationDeclaration, type Host,
  DEFAULT_STATE_ROOT, type Member, type Group, type Entry, type Pin, type RepoRef, repoMemberDir, type Declaration,
  CHANT_PACKAGE, compareVersions, type ReadOptions, pinnedChant, type DeclarationHost, type DeclarationValidate,
  type SettingsChecks, parseDeclarationWith, extensionsAt, quarantineDay, boxServicesProblem, declaredRecordKinds,
  declaredDiagrams, isInside, readDeclarationWith, findDeclarationDir, type ResolvedGroup, resolveGroups, ownerOf,
  rootExclusions,
} from "./declaration-core";

let readerVersionCache: string | undefined;

/**
 * The version of the chant doing the reading. Read as a file, not through
 * `require`: discovery reads the declaration on every walk under a workspace
 * root (#2527), and a CJS require of `package.json` took about a minute per
 * call in a vitest worker once a build had run in it, where a file read takes
 * well under a millisecond.
 */
export function readerVersion(): string {
  readerVersionCache ??= readChantPackageVersion();
  return readerVersionCache;
}

let compiled: DeclarationValidate | undefined;
function validator(): DeclarationValidate {
  if (compiled) return compiled;
  const Ajv = loadAjv2020() as new (opts: object) => { compile(s: object): DeclarationValidate };
  compiled = new Ajv({ allErrors: true, strict: true }).compile(schema);
  return compiled;
}

const SETTINGS: SettingsChecks = {
  quorumProblems,
  gateBaseApprovalProblems,
  assertPrLoopHooks,
  assertGatePolicySettings,
  costEstimateProblems,
  cloudIdentityProblems,
  parseReportUrl,
  notifyConfigProblem,
};

/** This chant's host. The schema compiles on the first validation, not before: text that doesn't parse needs no ajv. */
function host(reader: string): DeclarationHost {
  return {
    reader,
    get validate() {
      return validator();
    },
    settings: SETTINGS,
  };
}

/**
 * Parse and check a declaration's text. `file` is the name used in messages
 * and decides the dialect: a name ending in `.jsonc` allows comments and
 * trailing commas.
 */
export function parseDeclaration(text: string, file: string, reader: string = readerVersion(), options: ReadOptions = {}): Declaration {
  return parseDeclarationWith(host(reader), text, file, options);
}

/**
 * Read the declaration in directory `dir` of `tree`. Throws
 * `declaration-missing` when neither name is there and
 * `declaration-ambiguous` when both are.
 */
export function readDeclaration(tree: WorkspaceTree, dir = "", options: ReadOptions = {}): Declaration {
  return readDeclarationWith(host(readerVersion()), tree, dir, options);
}
