/**
 * The component that stands for a workspace member (#4455). Apart from the verb
 * that reads the outputs (`./member-outputs.ts`, which re-exports this), so a
 * page can evaluate a source file that declares one. No Node import.
 */

import type { Component } from "../component";

/** The step kind. */
export const MEMBER_OUTPUTS_KIND = "member-outputs";

/**
 * A component in the consumer's project that stands for workspace member
 * `member` (#4455): one step reading its outputs. Named after the member, so
 * `stackOutput(member, "<output>")` reads them and `dependsOn: [member]`
 * orders the consumer after it.
 */
export function memberOutputsComponent(member: string, options: { cwd?: string } = {}): Component {
  return {
    name: member,
    archetype: "infra",
    dependsOn: [],
    deploy: [{ phase: "Outputs", steps: [{ kind: MEMBER_OUTPUTS_KIND, member, ...(options.cwd ? { cwd: options.cwd } : {}) }] }],
  };
}
