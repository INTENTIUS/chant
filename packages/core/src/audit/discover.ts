/**
 * Discovery over a disk: `./discover-core.ts`'s walk and classifier, with
 * Node's file system, git's ignore list and the installed lexicon plugins.
 */

import { readFileSync, statSync } from "fs";
import { walkDiscovery } from "../discovery/walk";
import type { LexiconPlugin } from "../lexicon";
import { findProjectConfig } from "../project-root";
import type { AuditInput } from "./audit-files";
import {
  AUDIT_LEXICONS, classifyFiles, MAX_FILE_BYTES, walkCandidatesWith, type CandidateHost, type CandidateWalk, type CandidateWalkOptions,
  type DetectPlugin, type RepoFile,
} from "./discover-core";

export * from "./discover-core";

/**
 * Load the plugins used for detection. Each is loaded in isolation (no
 * cross-lexicon conflict aggregation — detection only reads `detectTemplate`),
 * and a lexicon that isn't installed is skipped rather than failing the audit.
 * `init()` is intentionally not called: `detectTemplate` is a pure function of
 * its input and needs no plugin setup.
 */
export async function loadAuditPlugins(names: readonly string[] = AUDIT_LEXICONS): Promise<LexiconPlugin[]> {
  // Lazy import: a top-level `cli/plugins` import would pull the root barrel
  // (index.ts -> lint/parser -> the TypeScript compiler) into anyone importing
  // `classifyFiles`, crashing edge runtimes. Edge callers build detectors from
  // static `detect` imports and never call this. See #408/#426.
  const { loadPlugin } = await import("../cli/plugins");
  const plugins: LexiconPlugin[] = [];
  for (const name of names) {
    try {
      plugins.push(await loadPlugin(name));
    } catch {
      // lexicon package not installed — its files simply won't be detected
    }
  }
  return plugins;
}

function readSafe(full: string): string | undefined {
  try {
    if (statSync(full).size > MAX_FILE_BYTES) return undefined;
    return readFileSync(full, "utf-8");
  } catch {
    return undefined;
  }
}

const nodeHost: CandidateHost = { walk: walkDiscovery, projectConfig: findProjectConfig, read: readSafe };

/** {@link walkCandidatesWith} over the disk. */
export function walkCandidates(root: string, opts: CandidateWalkOptions = {}): CandidateWalk {
  return walkCandidatesWith(nodeHost, root, opts);
}

/** The walk half of `discoverByDetection`: candidate files read into memory, paths relative to the root. */
export function collectCandidates(root: string): RepoFile[] {
  return walkCandidates(root).files;
}

/**
 * Local discovery: one filesystem walk, candidate-filtered, read into memory,
 * then handed to the shared `classifyFiles`. Detection is skipped for any
 * lexicon whose plugin isn't provided, so a caller can scope discovery.
 */
export function discoverByDetection(root: string, plugins: DetectPlugin[]): AuditInput[] {
  return classifyFiles(collectCandidates(root), plugins, { baseDir: root });
}
