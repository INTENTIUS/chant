/**
 * The hand-written plan policies of the `aws` rule set (#5679): rules a rule
 * description cannot state, because they read JSON held in a string or
 * relate several resources. Re-exported from `./aws.ts`; their source checks
 * are `tf2NN.ts` under `../lint/post-synth/`.
 *
 * Every value is read after `r.isKnown(path)`. A value the plan knows only
 * after apply fails at the rule's own level (`deny` for an `error` rule,
 * `warn` otherwise) when it decides the answer, with a message that starts
 * `Not determined at plan time:`; a known fact that settles the answer still
 * settles it.
 *
 * Like `../plan-policy.ts`, this module imports only that module, so the
 * policies bundle into the sandboxed policy child.
 */
import { deny, policy, warn, type PlanFinding, type ResourceChange, type TerraformPlan } from "../plan-policy";

type Level = typeof deny;

function containersOf(r: ResourceChange): { kind: "containers"; list: Array<Record<string, unknown>> } | { kind: "unknown"; why: string } {
  if (!r.isKnown("container_definitions")) return { kind: "unknown", why: "`container_definitions` is known only after apply" };
  const raw = r.after.container_definitions;
  if (typeof raw !== "string") return { kind: "containers", list: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: "unknown", why: "`container_definitions` is not valid JSON" };
  }
  if (!Array.isArray(parsed)) return { kind: "containers", list: [] };
  return { kind: "containers", list: parsed.filter((c): c is Record<string, unknown> => typeof c === "object" && c !== null && !Array.isArray(c)) };
}

function label(c: Record<string, unknown>, index: number): string {
  return typeof c.name === "string" ? `container "${c.name}"` : `container ${index + 1}`;
}

/** A per-container plan policy over `aws_ecs_task_definition.container_definitions`. */
function containerPolicy(id: string, level: Level, tail: string, judge: (c: Record<string, unknown>, label: string) => string | undefined) {
  return policy(id, (plan: TerraformPlan) => {
    const out: PlanFinding[] = [];
    for (const r of plan.resources("aws_ecs_task_definition")) {
      const read = containersOf(r);
      if (read.kind === "unknown") {
        out.push(level(`Not determined at plan time: ${r.address}: ${read.why}, ${tail}`, r));
        continue;
      }
      read.list.forEach((c, i) => {
        const message = judge(c, label(c, i));
        if (message) out.push(level(`${r.address} ${message}`, r));
      });
    }
    return out;
  });
}

/** TF212, the port of WAW047: a container with `privileged: true`. */
export const TF212 = containerPolicy("TF212", deny, "so TF212 cannot tell whether a container runs privileged. Make the value known at plan time.", (c, l) =>
  c.privileged === true ? `${l} plans \`privileged = true\`, which gives it root access to the host. Remove it.` : undefined,
);

/** TF220, the port of WAW048: a container with no `logConfiguration`. */
export const TF220 = containerPolicy("TF220", warn, "so TF220 cannot tell whether every container has a log configuration. Make the value known at plan time.", (c, l) =>
  c.logConfiguration === undefined || c.logConfiguration === null ? `${l} plans no \`logConfiguration\`, so ECS keeps none of its output. Add one.` : undefined,
);
