/**
 * An ECS container that passes a secret-looking variable in plaintext
 * `Environment`: WAW046 (CloudFormation). Each environment entry of each
 * container is judged; a name containing password, secret, token, api key or
 * credential, in any case, fails.
 */
import { describeRule } from "../../rule-description";

/** `word` matched in any case, as the `i` flag matches ASCII letters. */
const anyCase = (word: string) => word.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
/** `/password|secret|token|api[_-]?key|credential/i`, written for `regex_match`, which takes no flags. */
const SECRET_NAME = [anyCase("password"), anyCase("secret"), anyCase("token"), `${anyCase("api")}[_-]?${anyCase("key")}`, anyCase("credential")].join("|");

export const ecsPlaintextSecret = describeRule({
  key: "aws/ecs-plaintext-secret",
  cloud: "aws",
  each: ["containers", "environment"],
  require: { not: { attr: "name", op: "regex_match", value: SECRET_NAME } },
  faces: {
    cloudformation: {
      id: "WAW046",
      description: "ECS container passes a secret-looking value via plaintext Environment instead of Secrets",
      level: "error",
      resources: [
        {
          type: "AWS::ECS::TaskDefinition",
          attrs: { containers: { list: "ContainerDefinitions", attrs: { containerName: "Name", environment: { list: "Environment", attrs: { name: "Name" } } } } },
        },
      ],
      unknown: "pass",
      message: (m) => {
        const container = m.value("containerName");
        return `TaskDefinition "${m.name}" container "${typeof container === "string" ? container : "<unnamed>"}" passes "${m.value("name") as string}" via plaintext Environment — use Secrets (Secrets Manager/SSM) instead`;
      },
    },
  },
});
