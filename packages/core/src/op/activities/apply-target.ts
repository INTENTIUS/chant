/**
 * What `ApplyOp` reads about an apply target when it is built, apart from the
 * activity in `./apply.ts`, which runs commands. `./apply.ts` re-exports
 * everything here.
 */

import type { ApplyTarget } from "./apply";

/**
 * Sensible default build output per target. kubectl takes a directory (all
 * manifests), so `dist`; kustomize's "output" is the kustomization DIRECTORY
 * the render reads. The file targets take the file their lexicon's build
 * conventionally emits: `template.json` for CloudFormation/ARM, `dist/gcp.yaml`
 * (the CNRM manifest) for gcp, `dist/fly.json` (the serialized plan) for fly,
 * `dist/grafana.json` (the index the grafana serializer writes, with the
 * dashboard files beside it) for grafana, `dist/schema.json` (the sql
 * lexicon's build output) for clickhouse and postgres, `dist/rules.yml` (the
 * rule file, with `alertmanager.yml` beside it) for ruler. Pure — exported for
 * testing.
 */
export function defaultOutput(target: ApplyTarget): string {
  switch (target) {
    case "kubectl":
    case "kustomize":
      return "dist";
    case "gcp":
      return "dist/gcp.yaml";
    case "fly":
      return "dist/fly.json";
    case "ruler":
      return "dist/rules.yml";
    case "grafana":
      return "dist/grafana.json";
    case "clickhouse":
    case "postgres":
      return "dist/schema.json";
    default:
      return "template.json";
  }
}

/**
 * Whether a target has a mapped native rollback for {@link compensateApply} to
 * run without an explicit `compensate.command`. `cloudformation` is the only
 * one today — the aws lexicon's `rollbackStack`. This is the totality
 * predicate `ApplyOp` checks at build time (#1449): a target outside it with
 * no command has nothing a compensation could run, so the op refuses to build
 * with compensation on rather than warn at rollback time.
 */
export function hasNativeRollback(target: ApplyTarget): boolean {
  return target === "cloudformation" || target === "ruler";
}
