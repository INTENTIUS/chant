/**
 * The member reader of `../workspace-member.ts` with its path operations and
 * helm runner passed in, so it runs on Node and in a browser. Nothing here
 * imports a Node built-in; `../browser.test.ts` bundles it for the browser to
 * hold that.
 */
import { loadAll } from "js-yaml";
import type { Declarable } from "@intentius/chant/declarable";
import { addRenderedEntity, renderedManifestEntity } from "@intentius/chant-lexicon-k8s/kustomize/rendered-entity";
import type { ReaderPath } from "@intentius/chant-lexicon-k8s/portable/host";

export interface HelmMemberConfig {
  /** The chart directory, absolute. */
  dir: string;
  /** Names the entities (`<label>/deploymentWeb`): the member's name. */
  label?: string;
}

/** What the read found, carried on the graph's `meta.helmMember`. */
export interface HelmMemberReport {
  rendered: boolean;
  /** Why nothing was read; set with `rendered: false`. */
  reason?: string;
  objects: number;
}

/** Runs the helm binary with these arguments. Injectable so tests need no binary. */
export type HelmRunner = (args: string[]) => Promise<{ stdout: string }>;

/** The exact render argv: the release is named for the chart directory. */
export function helmTemplateArgs(path: ReaderPath, dir: string): string[] {
  return ["template", path.basename(dir) || "release", dir];
}

function isMissingBinary(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | undefined)?.code === "ENOENT" || /ENOENT|command not found/.test(err instanceof Error ? err.message : String(err));
}

export async function readHelmMember(
  path: ReaderPath,
  opts: {
    member: HelmMemberConfig;
    run: HelmRunner;
    /** Says why in place of the default words when there is no binary to run. */
    missingBinaryReason?: (dir: string) => string;
  },
): Promise<{ entities: Map<string, Declarable>; warnings: string[]; report: HelmMemberReport }> {
  const { member } = opts;
  const label = member.label ?? path.basename(member.dir);
  const entities = new Map<string, Declarable>();
  const warnings: string[] = [];

  let stdout: string;
  try {
    ({ stdout } = await opts.run(helmTemplateArgs(path, member.dir)));
  } catch (err) {
    if (!isMissingBinary(err)) throw err;
    const reason = opts.missingBinaryReason?.(member.dir) ?? `Cannot render chart "${member.dir}": the \`helm\` binary was not found on PATH. Install helm and retry.`;
    warnings.push(`helm-chart member "${label}" was not rendered: ${reason}`);
    return { entities, warnings, report: { rendered: false, reason, objects: 0 } };
  }

  for (const doc of loadAll(stdout)) {
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) continue;
    const entity = renderedManifestEntity(doc as Record<string, unknown>, label);
    if (!entity) {
      warnings.push(`helm-chart member "${label}" rendered a document without apiVersion/kind; skipped`);
      continue;
    }
    addRenderedEntity(entities, label, entity);
  }
  return { entities, warnings, report: { rendered: true, objects: entities.size } };
}
