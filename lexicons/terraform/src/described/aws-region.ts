/**
 * Which resources of a plan share a Region (#5692): the `related` hook of an
 * aws plan rule whose description relates a resource to an account setting
 * kept per Region, such as TF208's `aws_ecr_registry_scanning_configuration`.
 *
 * Every AWS provider resource carries `region`, which defaults to the provider
 * configuration's Region
 * (https://registry.terraform.io/providers/hashicorp/aws/latest/docs/guides/enhanced-region-support).
 * A resource relates when both `region` values are known and equal, or both
 * absent (an older provider); it may relate when either is known only after
 * apply.
 *
 * Like `./plan.ts`, this module imports only `../plan-policy.ts`, so a plan
 * rule that uses it bundles into the sandboxed policy child.
 */
import type { ResourceChange, TerraformPlan } from "../plan-policy";

type RegionRead = { known: true; value: unknown } | { known: false };

function regionOf(r: ResourceChange): RegionRead {
  if (!r.isKnown("region")) return { known: false };
  const after = (r.raw.change as Record<string, unknown> | undefined)?.after as Record<string, unknown> | undefined;
  return { known: true, value: after?.region ?? undefined };
}

/** The resources of `types` in the plan on the same Region as `r`, and those that may be. */
export function sameRegionInPlan(types: string[], r: ResourceChange, plan: TerraformPlan): { resources: ResourceChange[]; maybe: ResourceChange[] } {
  const mine = regionOf(r);
  const resources: ResourceChange[] = [];
  const maybe: ResourceChange[] = [];
  for (const type of types) {
    for (const x of plan.resources(type)) {
      const theirs = regionOf(x);
      if (!mine.known || !theirs.known) maybe.push(x);
      else if (mine.value === theirs.value) resources.push(x);
    }
  }
  return { resources, maybe };
}
