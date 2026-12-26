/**
 * `./release-targets` for Terraform (chant#5677): the root each component of
 * a release is in an environment.
 *
 * A root belongs to the environment one of its path segments names
 * (`live/prod/network` to `prod`), or the one the product's config puts it
 * in, and its component is the path without that segment, in kebab case
 * (`live-network`). The same root layout in two environments is then one
 * component with a root in each. An environment may hold a root the others
 * lack, which is a note.
 */
import { mapReleaseTargets, type ReleaseTargets, type ReleaseTargetsInput } from "@intentius/chant/pipeline";

const segments = (root: string): string[] => root.split("/").filter((p) => p !== "" && p !== ".");

/** A root's component: its path without the segments that name `environment`, in kebab case. */
export function rootComponent(root: string, environment: string | undefined): string {
  const parts = segments(root);
  const kept = parts.filter((p) => p !== environment);
  return (kept.length > 0 ? kept : parts).join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "root";
}

/** The root of each component in each environment. */
export function releaseTargets(input: ReleaseTargetsInput): ReleaseTargets {
  return mapReleaseTargets(input, {
    noun: "root",
    complete: false,
    place(root, environments, given) {
      const environment = given ?? segments(root).find((p) => environments.includes(p));
      return { component: rootComponent(root, environment), ...(environment !== undefined ? { environment, exact: true } : {}) };
    },
  });
}
