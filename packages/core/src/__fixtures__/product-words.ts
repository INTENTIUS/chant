/**
 * The words terragucci and plywood pass (chant#4550's design table), for
 * tests. The product contract's fixture (../product/conformance/__fixtures__)
 * declares both products with these. What an open ruling may change is read
 * from the contract, so landing one moves it here too.
 */
import { heldValue, PRODUCT_CONTRACT, type CiProduct } from "../product/contract";

/** The contract's value for `product`: the settled one, else today's. */
function held<T>(id: string, product: CiProduct): T {
  const ruled = PRODUCT_CONTRACT.find((c) => c.id === id)?.default;
  if (!ruled) throw new Error(`the product contract holds no default for ${id}`);
  return heldValue(ruled, product) as T;
}
const approval = (product: CiProduct) => held<"per-wave" | "pull-request">("stage.merge approval coverage", product);

export const PLYWOOD = {
  product: "plywood",
  stages: { plan: "preview", apply: "up" },
  verbs: { plan: ["preview", "previewed"] as [string, string], apply: ["update", "updated"] as [string, string] },
  noun: ["stack", "stacks"] as [string, string],
  commands: { preview: "plan" as const, up: "apply" as const, lock: "lock" as const, unlock: "unlock" as const },
  approve: "plywood approve {gate} --plan {digest} {sign}",
  override: "plywood override {gate} --rule {rule} --reason <text>",
  reject: "plywood reject {op} {gate} --plan {digest} --reason {reason} {sign}",
  op: "pulumi-up",
  prGate: "up",
  gateName: "wave-{k}",
  approval: approval("plywood"),
  bin: "npx --no-install plywood",
};
export const TERRAGUCCI = {
  product: "terragucci",
  noun: ["root", "roots"] as [string, string],
  commands: { plan: "plan" as const, apply: "apply" as const, lock: "lock" as const, unlock: "unlock" as const, agent: "agent" as const },
  aliases: [
    { from: "atlantis plan", command: "plan" as const, when: "TG_ATLANTIS_COMMENTS" },
    { from: "atlantis apply", command: "apply" as const, when: "TG_ATLANTIS_COMMENTS" },
  ],
  approve: "terragucci approve {gate} --plan {digest} {sign}",
  override: 'terragucci override {target} --rule {rule} --reason "<why>" {sign}',
  reject: "terragucci reject {op} {gate} --plan {digest} --reason {reason} {sign}",
  op: "tf-apply",
  gateName: "wave-{k}",
  approval: approval("terragucci"),
  adoptMarkers: ["<!-- terragucci:waves -->"],
  notify: { wave: held<string>("verb.wave label", "terragucci") },
};

/** sql-yodeler's words (its src/ci-words.ts at integration/ci-products), for the note's probe (#4601). */
export const YODEL = {
  product: "yodel",
  stages: { plan: "plan", apply: "apply", record: "record", check: "check", drift: "drift", lock: "lock", approval: "approval", control: "control" },
  verbs: { plan: ["plan", "planned"] as [string, string], apply: ["apply", "applied"] as [string, string] },
  noun: ["environment", "environments"] as [string, string],
  commands: {},
  approve: "yodel approve {target} --plan {digest} {sign}",
  override: "yodel override {target} --rule {rule} --reason <text>",
  op: "yodel-apply",
  gateName: "yodel-apply-wave-{k}",
  approval: approval("sql-yodeler"),
  bin: "yodel chant",
};

/** terragucci's plan note words (#4810), as its report/views.ts writes them. */
export const TERRAGUCCI_NOTE = {
  footer: '<sub><img src="https://intentius.io/terragucci/brand/taco-small.png" width="26" height="16" alt=""> Posted by [terragucci](https://intentius.io/terragucci/)</sub>',
  artifact: "terragucci-report",
  noReport: "Planned in [this run]({run}), which keeps no report artifact; with `reports` set, the note links the report in the bucket.",
  marker: "terragucci:waves",
  anchors: { member: "root-{id}", group: "group-{id}" },
  overrideKey: "policy.override",
  approvalRulesKey: "approval_rules",
  applyStage: "tf-apply",
};
