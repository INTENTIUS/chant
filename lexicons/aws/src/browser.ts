/**
 * `@intentius/chant-lexicon-aws/browser`: the cloudformation and cdk workspace
 * member reader with no Node import, for a page that reads a folder in the
 * browser.
 *
 * The caller hands over a read-only file system ({@link ReadOnlyFs}) and the
 * member, and gets back the entities, the warnings, the member report and the
 * graph IR `chant graph . --format ir --detail <n>` prints for the member's
 * reader project. The reader is the one the Node path runs (`./member-read.ts`).
 *
 * Steps of `chant graph` run here: the member read, `buildGraphIr`,
 * `withInstanceNodes`, the aws graph meta (`meta.awsMember`,
 * `meta.stateLocations`) and `applyDetail`.
 *
 * Steps not run:
 * - the lint pass, so there is no `meta.lint`: it builds and serializes the
 *   project and runs the post-synth checks, which run on Node;
 * - deployed stacks (`cloudformation-stacks.json`): a network read with
 *   credentials. The files' templates are returned, and each named stack is
 *   `read: false` in `meta.awsMember.stacks` with a warning;
 * - lexicon graph edges and workspace outputs: the aws plugin has neither hook;
 * - source discovery, Ops, `--lens`, `--traffic` and `--live`: a member's
 *   reader project has no source and no Ops, and the rest are flags.
 *
 * `./browser.test.ts` bundles this file for the browser and fails on any Node
 * built-in it reaches, and holds its result equal to the Node reader's.
 */
import type { Declarable } from "@intentius/chant/declarable";
import { applyDetail, type DetailLevel } from "@intentius/chant/graph-detail";
import { buildGraphIr, GRAPH_IR_VERSION, withInstanceNodes, type GraphIR } from "@intentius/chant/graph-ir";
import { posixReaderPath, type ReaderHost, type ReadOnlyFs } from "./member-host";
import { readCloudFormationMemberOn, readStacksFileOn, type AwsMemberConfig, type AwsMemberReport, type DeployedStackReport } from "./member-read";
import { awsStateLocations } from "./state-locations";

export { memoryFs, type ReadOnlyFs } from "./member-host";
export type { AwsMemberConfig, AwsMemberReport, DeployedStackReport } from "./member-read";
export type { GraphIR } from "@intentius/chant/graph-ir";
export { AWS_BROWSER_ENTRY_FLOOR } from "./chant-floors";

/** Why a browser read leaves a named deployed stack unread. */
const UNREAD_STACK = "deployed stacks are read by `chant graph` on the machine, not in the browser";

export interface ReadCloudFormationMemberGraphOptions {
  /** The folder, read-only. Every path the reader asks for is absolute. */
  fs: ReadOnlyFs;
  /** The member: `kind` (`cloudformation` by default), its absolute directory in `fs`, and its name. */
  member: AwsMemberConfig;
  /** `chant graph --detail`, 2 by default as there. */
  detail?: DetailLevel;
}

export interface CloudFormationMemberGraphRead {
  /** One entity per resource, keyed `<label>/<LogicalId>`. */
  entities: Map<string, Declarable>;
  /** What was not read, and why, one line each. */
  warnings: string[];
  /** What `meta.awsMember` carries; absent when the stacks file is malformed, as in `chant graph`. */
  report?: AwsMemberReport;
  /** The graph IR as `chant graph --format ir` prints it, without `meta.lint`. */
  ir: GraphIR & { version: number };
}

function read(host: ReaderHost, member: AwsMemberConfig): Omit<CloudFormationMemberGraphRead, "ir"> {
  let file: ReturnType<typeof readStacksFileOn>;
  try {
    file = member.kind === "cdk" ? undefined : readStacksFileOn(host, member.dir);
  } catch (e) {
    return { entities: new Map(), warnings: [`cloudformation member "${member.label ?? member.dir}" was not read: ${(e as Error).message}`] };
  }
  if (!file) return readCloudFormationMemberOn(host, { member });
  const label = member.label ?? host.path.basename(member.dir);
  const region = file.region;
  const stackReports: DeployedStackReport[] = file.stacks.map((name) => ({
    name,
    ...(region ? { region } : {}),
    read: false,
    reason: UNREAD_STACK,
    resources: [],
    outputs: {},
  }));
  const unread = file.stacks.map(
    (name) => `cloudformation member "${label}": stack "${name}"${region ? ` in ${region}` : ""} was not read: ${UNREAD_STACK}`,
  );
  const files = readCloudFormationMemberOn(host, { member, stackReports });
  return { entities: files.entities, warnings: [...unread, ...files.warnings], report: files.report };
}

/** Read a cloudformation or cdk member's templates and build its graph as `chant graph` does. */
export function readCloudFormationMemberGraph(opts: ReadCloudFormationMemberGraphOptions): CloudFormationMemberGraphRead {
  const { entities, warnings, report } = read({ fs: opts.fs, path: posixReaderPath }, opts.member);
  let ir: GraphIR = withInstanceNodes(buildGraphIr(entities, opts.member.dir), entities);
  if (report) ir = { ...ir, meta: { ...ir.meta, awsMember: report, stateLocations: awsStateLocations(report) } };
  ir = applyDetail(ir, opts.detail ?? 2);
  return { entities, warnings, ...(report ? { report } : {}), ir: { version: GRAPH_IR_VERSION, ...ir } };
}
