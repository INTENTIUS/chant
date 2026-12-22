/**
 * Per-container source checks over `aws_ecs_task_definition`'s
 * `container_definitions` (#5679), shared by TF212 and TF220.
 *
 * `container_definitions` is a JSON string. `readContainerDefinitions`
 * (`./tf032.ts`) reads a literal `jsonencode([...])` or a heredoc without
 * interpolation as structure, leaving each expression in it as an unknown
 * leaf; anything else is not determined. A container the reader cannot see,
 * or whose field the rule needs is an expression, is one `info` diagnostic
 * starting `Not determined:`; a container that proves the condition is one
 * finding at the rule's level.
 *
 * It exports no check, so the barrel lists nothing from it.
 */
import type { PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { RESOURCE_TYPE } from "../../hcl/portable/parse";
import { hasUnknownKeys, isUnknown } from "../../hcl/jsonencode";
import { blocksOfType } from "./blocks";
import { finding, notDetermined } from "./flat-attributes";
import { readContainerDefinitions } from "./tf032";

/** What one container comes to. */
export type ContainerVerdict = { kind: "pass" } | { kind: "fail"; message: string } | { kind: "unknown"; why: string };

/** A field of a container read from literal structure: a value, absent, or an expression. */
export type Field = { kind: "value"; value: unknown } | { kind: "absent" } | { kind: "unknown"; why: string };

/** Read `key` on a container. A missing key on an object that dropped a member with an expression key is unknown. */
export function field(container: Record<string, unknown>, key: string): Field {
  const v = container[key];
  if (isUnknown(v)) return { kind: "unknown", why: `\`${key}\` is ${v.reason}` };
  if (v === undefined) return hasUnknownKeys(container) ? { kind: "unknown", why: `a key of the container is an expression, so \`${key}\` may be set` } : { kind: "absent" };
  if (v === null) return { kind: "absent" };
  return { kind: "value", value: v };
}

/** A container's display name: its literal `name`, else its 1-based position. */
export function containerLabel(container: Record<string, unknown>, index: number): string {
  return typeof container.name === "string" ? `container "${container.name}"` : `container ${index + 1}`;
}

/**
 * The source check of a per-container rule. `judge` sees each readable
 * container; `tail` is the sentence after a `Not determined:` reason.
 */
export function containerCheck(
  id: string,
  level: "error" | "warning",
  tail: string,
  judge: (container: Record<string, unknown>, label: string) => ContainerVerdict,
): (ctx: PostSynthContext) => PostSynthDiagnostic[] {
  return (ctx) => {
    const out: PostSynthDiagnostic[] = [];
    for (const block of blocksOfType(ctx, RESOURCE_TYPE)) {
      if (!block.address.startsWith("aws_ecs_task_definition.")) continue;
      const read = readContainerDefinitions(block.body);
      if (read.kind === "absent") continue;
      if (read.kind === "not-determined") {
        out.push(notDetermined(id, block, `\`container_definitions\` cannot be read: ${read.reason}`, tail));
        continue;
      }
      // Not a list: the provider rejects it at plan, and there is no container to judge.
      if (!Array.isArray(read.containers)) continue;
      read.containers.forEach((container, index) => {
        if (isUnknown(container)) {
          out.push(notDetermined(id, block, `container ${index + 1} of \`container_definitions\` is ${container.reason}`, tail));
          return;
        }
        if (typeof container !== "object" || container === null || Array.isArray(container)) return;
        const c = container as Record<string, unknown>;
        const label = containerLabel(c, index);
        const v = judge(c, label);
        if (v.kind === "fail") out.push(finding(id, level, block, v.message));
        else if (v.kind === "unknown") out.push(notDetermined(id, block, `${label}: ${v.why}`, tail));
      });
    }
    return out;
  };
}
