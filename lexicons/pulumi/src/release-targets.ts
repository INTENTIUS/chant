/**
 * `./release-targets` for Pulumi (chant#5677): the stack each project of a
 * release is in an environment.
 *
 * A target is `<project>/<stack>`, and the project is the component. The
 * stack named after the environment is its target (`shop/staging`), else the
 * one whose name starts with it before `-`, `_` or `.` (`shop/prod-east` for
 * `prod`). A project has one stack in every environment, and every stack is
 * one environment's: a config names the target where the names do not say.
 */
import { mapReleaseTargets, type ReleaseTargets, type ReleaseTargetsInput } from "@intentius/chant/pipeline";

/** The stack of each project in each environment. */
export function releaseTargets(input: ReleaseTargetsInput): ReleaseTargets {
  return mapReleaseTargets(input, {
    noun: "stack",
    complete: true,
    place(unit, environments, given) {
      const at = unit.lastIndexOf("/");
      const component = at > 0 ? unit.slice(0, at) : unit;
      const stack = unit.slice(at + 1);
      if (given !== undefined) return { component, environment: given, exact: stack === given };
      if (environments.includes(stack)) return { component, environment: stack, exact: true };
      const head = stack.split(/[-_.]/)[0]!;
      return { component, ...(environments.includes(head) ? { environment: head } : {}) };
    },
  });
}
