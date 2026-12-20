/**
 * TF220: ECS container has no log configuration. The Terraform port of
 * WAW048, in the `aws` rule set (#5679).
 *
 * A container in `aws_ecs_task_definition.container_definitions` with no
 * `logConfiguration` sends its output nowhere ECS keeps. The key is the ECS
 * ContainerDefinition field `logConfiguration`
 * (https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_ContainerDefinition.html).
 * `container_definitions` is read on source as `./ecs-containers.ts` says.
 * The plan policy `TF220` is in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`; the catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { containerCheck, field } from "./ecs-containers";

export const tf220: PostSynthCheck = {
  id: "TF220",
  description: "ECS container has no log configuration",
  auditOptIn: true,
  ruleSet: "aws",
  check: containerCheck("TF220", "warning", "TF220 does not evaluate expressions, so it cannot tell whether the container has a log configuration.", (c, label) => {
    const l = field(c, "logConfiguration");
    if (l.kind === "unknown") return { kind: "unknown", why: l.why };
    if (l.kind === "absent") {
      return { kind: "fail", message: `${label} has no \`logConfiguration\`, so ECS keeps none of its output. Add one, for example \`logDriver = "awslogs"\` with a log group.` };
    }
    return { kind: "pass" };
  }),
};
