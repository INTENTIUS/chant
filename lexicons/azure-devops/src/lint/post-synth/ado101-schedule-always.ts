/**
 * ADO101: a schedule says whether it runs when nothing changed.
 *
 * A scheduled trigger without `always: true` runs only when the code or the
 * pipeline changed since its last successful scheduled run. A drift check or
 * a reconcile on a schedule exists to run when nothing changed in the
 * repository, so it would stop running quietly once the repository is still.
 * The check warns on each schedule that leaves `always` out; one that sets it
 * to `false` has said so.
 */

import type { PostSynthCheck, PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { pipelineProps } from "../../resources";

export const ado101: PostSynthCheck = {
  id: "ADO101",
  description: "A Pipeline's schedule without always runs only when the code changed",

  check(ctx: PostSynthContext): PostSynthDiagnostic[] {
    const diagnostics: PostSynthDiagnostic[] = [];
    for (const [name, entity] of ctx.entities) {
      const props = pipelineProps(entity);
      if (!props) continue;
      (props.schedules ?? []).forEach((s, i) => {
        if (s.always !== undefined) return;
        diagnostics.push({
          checkId: "ADO101",
          severity: "warning",
          message: `Pipeline "${name}" schedule ${i + 1} (${s.cron}) has no always, so Azure Pipelines skips it when nothing changed since its last successful run; set always: true, or always: false to keep that.`,
          entity: name,
          lexicon: "azure-devops",
        });
      });
    }
    return diagnostics;
  },
};
