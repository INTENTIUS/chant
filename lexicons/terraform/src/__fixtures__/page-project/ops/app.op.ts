import { TerraformApplyOp, TerraformWatchOp } from "@intentius/chant-lexicon-terraform";

export const { op: apply } = TerraformApplyOp({ name: "app-apply", root: "app" });
export const { op: watch } = TerraformWatchOp({ name: "app-watch", root: "app", findingMode: "issue" });
