/**
 * TF212: ECS container runs privileged. The Terraform port of WAW047, in the
 * `aws` rule set (#5679).
 *
 * A container in `aws_ecs_task_definition.container_definitions` with
 * `privileged` set to `true` gets root on the host. The key is the ECS
 * ContainerDefinition field `privileged`, a boolean
 * (https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_ContainerDefinition.html).
 * `container_definitions` is "a single valid JSON document"
 * (https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/ecs_task_definition),
 * read on source as `./ecs-containers.ts` says. The plan policy `TF212` is in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`; the catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { containerCheck, field } from "./ecs-containers";

export const tf212: PostSynthCheck = {
  id: "TF212",
  description: "ECS container runs privileged",
  auditOptIn: true,
  ruleSet: "aws",
  check: containerCheck("TF212", "error", "TF212 does not evaluate expressions, so it cannot tell whether the container runs privileged.", (c, label) => {
    const p = field(c, "privileged");
    if (p.kind === "unknown") return { kind: "unknown", why: p.why };
    if (p.kind === "value" && p.value === true) {
      return { kind: "fail", message: `${label} sets \`privileged = true\`, which gives it root access to the host. Remove it, and add only the Linux capabilities the container needs.` };
    }
    return { kind: "pass" };
  }),
};
