import { Composite, mergeDefaults } from "@intentius/chant/composite";
import type { Value } from "@intentius/chant/types";
import {
  CodeBuildProject,
  CodeBuildProject_Artifacts,
  CodeBuildProject_CloudWatchLogsConfig,
  CodeBuildProject_Environment,
  CodeBuildProject_LogsConfig,
  CodeBuildProject_Source,
  LogGroup,
  Role,
  Role_Policy,
} from "../generated";

export interface CodeBuildOpRunnerProps {
  /** The project's name, which a profile under `aws.profiles` names as its `project`. */
  name: Value<string>;
  /** Default `aws/codebuild/standard:8.0`. A run needs bash, git and Node in it. */
  image?: Value<string>;
  /** Default `BUILD_GENERAL1_SMALL`. */
  computeType?: string;
  /** Default 60. */
  timeoutMinutes?: number;
  /** ARNs of the Secrets Manager secrets a profile names; grants `secretsmanager:GetSecretValue` on each. */
  secretArns?: Value<string>[];
  /** ARNs of the Systems Manager parameters a profile names; grants `ssm:GetParameters` on each. */
  parameterArns?: Value<string>[];
  /** CloudWatch Logs retention for the project's log group. Default 30. */
  logRetentionDays?: number;
  /** What the ops may do in the account. */
  ManagedPolicyArns?: string[];
  Policies?: InstanceType<typeof Role_Policy>[];
  defaults?: {
    role?: Partial<ConstructorParameters<typeof Role>[0]>;
    logGroup?: Partial<ConstructorParameters<typeof LogGroup>[0]>;
    project?: Partial<ConstructorParameters<typeof CodeBuildProject>[0]>;
  };
}

const codeBuildTrustPolicy = {
  Version: "2012-10-17" as const,
  Statement: [{ Effect: "Allow" as const, Principal: { Service: "codebuild.amazonaws.com" }, Action: "sts:AssumeRole" }],
};

/** What a build of the project does when it is started by hand. `chant run` sends its own buildspec. */
const IDLE_BUILDSPEC = "version: 0.2\nphases:\n  build:\n    commands:\n      - echo \"chant run <op> --on aws starts the builds of this project\"\n";

/** A CodeBuild project for `chant run <op> --on aws`, with the service role its runs act as and a log group. */
export const CodeBuildOpRunner = Composite((props: CodeBuildOpRunnerProps) => {
  const { defaults } = props;

  const logGroup = new LogGroup(mergeDefaults({
    RetentionInDays: props.logRetentionDays ?? 30,
  }, defaults?.logGroup));

  const statements = [
    { Effect: "Allow" as const, Action: ["logs:CreateLogStream", "logs:PutLogEvents"], Resource: [logGroup.Arn] as Value<string>[] },
    ...(props.secretArns?.length ? [{ Effect: "Allow" as const, Action: ["secretsmanager:GetSecretValue"], Resource: props.secretArns }] : []),
    ...(props.parameterArns?.length ? [{ Effect: "Allow" as const, Action: ["ssm:GetParameters"], Resource: props.parameterArns }] : []),
  ];

  const runPolicy = new Role_Policy({
    PolicyName: "RunBuilds",
    PolicyDocument: { Version: "2012-10-17" as const, Statement: statements },
  });

  const role = new Role(mergeDefaults({
    AssumeRolePolicyDocument: codeBuildTrustPolicy,
    ManagedPolicyArns: props.ManagedPolicyArns,
    Policies: [runPolicy, ...(props.Policies ?? [])],
  }, defaults?.role));

  const project = new CodeBuildProject(mergeDefaults({
    Name: props.name,
    ServiceRole: role.Arn,
    Source: new CodeBuildProject_Source({ Type: "NO_SOURCE", BuildSpec: IDLE_BUILDSPEC }),
    Artifacts: new CodeBuildProject_Artifacts({ Type: "NO_ARTIFACTS" }),
    Environment: new CodeBuildProject_Environment({
      Type: "LINUX_CONTAINER",
      ComputeType: props.computeType ?? "BUILD_GENERAL1_SMALL",
      Image: props.image ?? "aws/codebuild/standard:8.0",
    }),
    LogsConfig: new CodeBuildProject_LogsConfig({
      CloudWatchLogs: new CodeBuildProject_CloudWatchLogsConfig({ Status: "ENABLED", GroupName: logGroup }),
    }),
    TimeoutInMinutes: props.timeoutMinutes ?? 60,
  }, defaults?.project));

  return { role, logGroup, project };
}, "CodeBuildOpRunner");
