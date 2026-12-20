/**
 * A Lambda function on a deprecated runtime, or one nearing end of life:
 * WAW011 (CloudFormation). A deprecated runtime is an error, one nearing end
 * of life a warning. {@link lambdaRuntimeStatus} is the table; the aws
 * lexicon's generator writes it into the lexicon too.
 */
import { describeRule } from "../../rule-description";

/** Lambda runtimes by status: `deprecated` or `approaching_eol`. */
export const lambdaRuntimeStatus: Readonly<Record<string, "deprecated" | "approaching_eol">> = {
  "nodejs14.x": "deprecated",
  "nodejs16.x": "deprecated",
  "nodejs18.x": "approaching_eol",
  "python3.7": "deprecated",
  "python3.8": "deprecated",
  "python3.9": "approaching_eol",
  "dotnet6": "deprecated",
  "java8": "deprecated",
  "ruby2.7": "deprecated",
};

const listed = Object.keys(lambdaRuntimeStatus);
const deprecated = listed.filter((r) => lambdaRuntimeStatus[r] === "deprecated");

export const lambdaDeprecatedRuntime = describeRule({
  key: "aws/lambda-deprecated-runtime",
  cloud: "aws",
  require: { attr: "runtime", op: "not_within", value: listed },
  faces: {
    cloudformation: {
      id: "WAW011",
      description: "Deprecated Lambda runtime — flags deprecated or approaching-EOL Lambda runtimes",
      level: "warning",
      levels: [{ when: { attr: "runtime", op: "within", value: deprecated }, level: "error" }],
      resources: [{ type: "AWS::Lambda::Function", attrs: { runtime: "Runtime" } }],
      unknown: "pass",
      message: (m) => {
        const runtime = m.value("runtime") as string;
        const label = deprecated.includes(runtime) ? "deprecated" : "approaching end-of-life";
        return `Lambda "${m.name}" uses ${label} runtime "${runtime}"`;
      },
    },
  },
});
