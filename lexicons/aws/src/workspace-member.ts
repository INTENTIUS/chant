/**
 * Reading a cloudformation workspace member into the graph (#3179).
 *
 * `chant workspace graph` writes a reader project for a member of kind
 * `cloudformation`, with `aws.member` in its config (see `workspace-kinds.json`).
 * The plugin's `buildRoots` hook calls {@link readCloudFormationMember}: each
 * CloudFormation template directly in the member's directory is parsed with the
 * import parser's YAML schema (short-form tags included), and every resource
 * becomes a node keyed `<label>/<LogicalId>`.
 *
 * Edges come from what the template says: `Ref`, `Fn::GetAtt` and the `${...}`
 * references in `Fn::Sub`, wherever they sit in a resource's properties, plus
 * `DependsOn`. Parameters, pseudo parameters and names that are not a resource
 * of the same template (`AWS::Region`, an `Fn::ImportValue`) draw no edge.
 * Nothing runs and no AWS call is made.
 *
 * A `cdk` member is read the same way from the cloud assembly its app already
 * synthesized (`cdk.out`, or the `output` its cdk.json names): the assembly's
 * `*.template.json` files are CloudFormation templates, and core's CDK
 * assembly reader says whether the directory is one. chant does not run the
 * app. With no assembly there is nothing to read, and the report says
 * `synthesized: false` with the reason.
 *
 * A `cloudformation` member can also name deployed stacks (#5455): a
 * `cloudformation-stacks.json` in its directory, `{ "stacks": ["<name>"],
 * "region": "<region>" }`. For a stack another pipeline deployed, whose
 * template is not in the repository, {@link readDeployedStacks} reads the
 * template CloudFormation holds (`GetTemplate`, the processed stage, so a
 * transform's resources are in it), the resources with their physical ids
 * (`DescribeStackResources`) and the outputs (`DescribeStacks`). The template
 * goes through the same reader as a file, so the edges are the same ones.
 * The three calls only read; a stack that cannot be read is named in a warning
 * and in `meta.awsMember.stacks`, with the credentials and region the read
 * needs, and does not fail the graph.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { Declarable } from "@intentius/chant/declarable";
import { liveReadKey, memoLiveRead } from "@intentius/chant/live-read-session";
import { AwsReadError, cfnQuery, describeStackResources, xmlLeaves, xmlMembers, type AwsReadClientOptions } from "./api/read-client";
import type { ReaderHost } from "./member-host";
import {
  STACKS_FILE,
  parseTemplate,
  readCloudFormationMemberOn,
  readStacksFileOn,
  type AwsMemberConfig,
  type AwsMemberReport,
  type DeployedStack,
  type DeployedStackReport,
  type StacksFile,
} from "./member-read";

export { STACKS_FILE };
export type { AwsMemberConfig, AwsMemberReport, DeployedResource, DeployedStack, DeployedStackReport, StacksFile, Template } from "./member-read";

const nodeHost: ReaderHost = { fs, path };

export function readCloudFormationMember(opts: { member: AwsMemberConfig; deployed?: DeployedStack[]; stackReports?: DeployedStackReport[] }): {
  entities: Map<string, Declarable>;
  warnings: string[];
  report: AwsMemberReport;
} {
  return readCloudFormationMemberOn(nodeHost, opts);
}

/**
 * The member's `cloudformation-stacks.json`, or undefined when it has none.
 * A file that is not `{ "stacks": [string, ...], "region"?: string }` is an
 * error with the reason, so the member is not silently read as empty.
 */
export function readStacksFile(dir: string): StacksFile | undefined {
  return readStacksFileOn(nodeHost, dir);
}

/** The error codes that mean the credentials, not the stack, are the trouble. */
const CREDENTIAL_CODES = new Set([
  "MissingAuthenticationToken",
  "InvalidClientTokenId",
  "ExpiredToken",
  "ExpiredTokenException",
  "AccessDenied",
  "AccessDeniedException",
  "UnrecognizedClientException",
  "SignatureDoesNotMatch",
  "IncompleteSignature",
]);

const NEEDS =
  "the read needs AWS credentials that allow cloudformation:DescribeStacks, cloudformation:DescribeStackResources and cloudformation:GetTemplate (set AWS_PROFILE, or AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY) and the stack's region";

/** Test seam: the read options the plugin's `buildRoots` reads deployed stacks with (a fake `http`, an endpoint). */
let stackReadOptions: AwsReadClientOptions = {};
export function setStackReadOptions(options: AwsReadClientOptions): void {
  stackReadOptions = options;
}

/**
 * Read each stack the member's `cloudformation-stacks.json` names: its
 * template, resources and outputs. Read only, three CloudFormation calls per
 * stack. One stack that cannot be read is a warning and a `read: false` entry
 * with the reason, and the rest are still read.
 */
export async function readDeployedStacks(
  member: AwsMemberConfig,
  options: AwsReadClientOptions = stackReadOptions,
): Promise<{ deployed: DeployedStack[]; reports: DeployedStackReport[]; warnings: string[] } | undefined> {
  if (member.kind === "cdk") return undefined;
  const file = readStacksFile(member.dir);
  if (!file) return undefined;
  const label = member.label ?? path.basename(member.dir);
  const env = options.env ?? process.env;
  const region = file.region ?? env.AWS_REGION ?? env.AWS_DEFAULT_REGION;
  const deployed: DeployedStack[] = [];
  const reports: DeployedStackReport[] = [];
  const warnings: string[] = [];
  for (const name of file.stacks) {
    const report: DeployedStackReport = { name, ...(region ? { region } : {}), read: false, resources: [], outputs: {} };
    reports.push(report);
    if (!region) {
      report.reason = `no region: name one in ${STACKS_FILE} ("region") or set AWS_REGION`;
      warnings.push(`cloudformation member "${label}": stack "${name}" was not read: ${report.reason}`);
      continue;
    }
    try {
      const client: AwsReadClientOptions = { ...options, region };
      // One command reads a stack once (#2498): the graph's lint pass builds
      // the project too, and both builds call buildRoots.
      const { described, template, resources } = await memoLiveRead(
        liveReadKey("aws-cfn-stack", { name, region, endpoint: options.endpoint ?? null }),
        async () => {
          const described = await cfnQuery("DescribeStacks", { StackName: name }, client);
          report.status = /<StackStatus>([^<]*)<\/StackStatus>/.exec(described)?.[1];
          const body = xmlLeaves(await cfnQuery("GetTemplate", { StackName: name, TemplateStage: "Processed" }, client)).TemplateBody;
          const template = body ? parseTemplate(body) : undefined;
          if (!template) throw new Error(`the template CloudFormation holds for ${name} is not one chant can read`);
          return { described, template, resources: await describeStackResources(name, client) };
        },
      );
      report.status = /<StackStatus>([^<]*)<\/StackStatus>/.exec(described)?.[1];
      for (const m of xmlMembers(described, "Outputs")) if (m.OutputKey) report.outputs[m.OutputKey] = m.OutputValue ?? "";
      report.read = true;
      deployed.push({ name, template, resources, report });
    } catch (e) {
      const err = e as Error;
      const code = err instanceof AwsReadError ? err.code : undefined;
      const needsCredentials = err instanceof AwsReadError && (CREDENTIAL_CODES.has(code ?? "") || err.status === 401 || err.status === 403);
      report.reason =
        code === "ValidationError" && /does not exist/i.test(err.message)
          ? `no stack named ${name} in ${region}`
          : needsCredentials
            ? `${err.message.replace(/[.\s]+$/, "")}; ${NEEDS}`
            : err.message;
      warnings.push(`cloudformation member "${label}": stack "${name}" in ${region} was not read: ${report.reason}`);
    }
  }
  return { deployed, reports, warnings };
}

export { lastMemberReport, setLastMemberReport } from "./member-report";
