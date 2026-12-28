/**
 * The one change a repository makes to its clouds when its apply jobs start
 * presenting a token of their own (../ci-apply-stage.ts): the apply
 * identity's trust asks for that token. With an op runtime a secret that
 * starts its machine moves into the applying job's environment too
 * (`startSecrets` of the contract). Pipelines render either way, and a
 * product prints {@link applyTrustNotice} from its `init`, `ci` and `config
 * check` until its config confirms the change with
 * `identity.applyTrust: "separate"`. The forge check has a row for it
 * (`ForgeCheckInput.applyTrust`), which fails until then.
 */

import { appliesInEnvironment } from "../ci-apply-stage";
import type { IdentityCloud } from "../ci-identity";
import { GITHUB_IMMUTABLE_SINCE, githubSubjectBase, type ForgeCheckContract, type ForgeCheckJob, type StartSecrets } from "./contract";
import { awsReadsRef, contractTrust, issuerKey, type ContractTrust } from "./trust-policy";
import type { CheckRow } from "./types";

/** The value that confirms the clouds hold the new trust. */
export const APPLY_TRUST_CONFIRMED = "separate";
/** The config key a product reads it from. chant's own is `ci.identity.applyTrust`. */
export const APPLY_TRUST_KEY = "identity.applyTrust";

/** One identity jobs of more than one stage take. */
export interface SharedIdentity {
  cloud: IdentityCloud;
  id: string;
  stages: string[];
}

export interface ApplyTrustNotice {
  /** The notice, ready to print: the reason, each step, and each trust in full. */
  text: string;
  /** Whether the config confirmed the new trust. */
  confirmed: boolean;
  /** The trust the apply identities need: the apply jobs' roles, providers, apps and Pulumi tokens. */
  trust: ContractTrust;
  /** Identities the apply shares with a plan or a pull request's environment, each of which needs one of its own. */
  shared: SharedIdentity[];
}

const idsOf = (j: ForgeCheckJob): Array<[IdentityCloud, string]> => [
  ...(j.aws?.roles ?? []).map((id): [IdentityCloud, string] => ["aws", id]),
  ...(j.gcp?.serviceAccounts ?? []).map((id): [IdentityCloud, string] => ["gcp", id]),
  ...(j.azure?.clientIds ?? []).map((id): [IdentityCloud, string] => ["azure", id]),
  ...(j.pulumi?.tokens ?? []).map((id): [IdentityCloud, string] => ["pulumi", id]),
];
const stageOf = (j: ForgeCheckJob): string => (j.review ? "review environment" : j.identity);

/** The identities jobs of more than one stage take, of those an apply job takes. */
export function sharedIdentities(contract: Pick<ForgeCheckContract, "jobs">): SharedIdentity[] {
  const by = new Map<string, SharedIdentity>();
  for (const j of contract.jobs) {
    for (const [cloud, id] of idsOf(j)) {
      const key = `${cloud} ${id}`;
      const have = by.get(key) ?? { cloud, id, stages: [] };
      if (!have.stages.includes(stageOf(j))) have.stages.push(stageOf(j));
      by.set(key, have);
    }
  }
  return [...by.values()].filter((s) => s.stages.length > 1);
}

/** The trust of the contract's apply identities. A GCP provider keeps the condition and mapping of every job it serves. */
export function applyTrustOf(contract: Pick<ForgeCheckContract, "jobs">): ContractTrust {
  const applies = contract.jobs.filter((j) => j.identity === "apply");
  const own = contractTrust({ jobs: applies });
  const all = contractTrust(contract);
  return { ...own, gcp: own.gcp.map((g) => ({ ...all.gcp.find((a) => a.provider === g.provider)!, bindings: g.bindings })) };
}

const pretty = (json: string): string => JSON.stringify(JSON.parse(json), null, 2);

/** The step that leaves what starts a machine to the applying job alone. */
function startSecretsStep({ forge, repository: { defaultBranch } }: ForgeCheckContract, { names, environment }: StartSecrets): string {
  const list = names.join(", ");
  const it = names.length > 1 ? "them" : "it";
  if (forge === "github") return `${list} start${names.length > 1 ? "" : "s"} the machine that applies. Create the GitHub environment ${environment}, limit its deployment branches to ${defaultBranch}, add ${it} there as environment secret${names.length > 1 ? "s" : ""}, and delete the repository and organization secret${names.length > 1 ? "s" : ""} of the same name.`;
  if (forge === "gitlab") return `${list} start${names.length > 1 ? "" : "s"} the machine that applies. Scope ${it} to the environment ${environment}, protected and masked, and protect that environment. Any other generated job that gets ${it} ends with exit 9.`;
  return `${list} start${names.length > 1 ? "" : "s"} the machine that applies. Forgejo keeps ${it} as a repository secret, which the workflow of any branch pushed to this repository can read, so leave push access to the people who may start an apply.`;
}

/**
 * The notice for a contract (`pipelineContract`), or undefined when none of
 * its jobs applies with a cloud identity or starts a machine with a secret. `applyTrust` is the config's
 * {@link APPLY_TRUST_KEY}; `key` spells it as the product's config does.
 */
export function applyTrustNotice(contract: ForgeCheckContract, o: { applyTrust?: string | null; key?: string } = {}): ApplyTrustNotice | undefined {
  const applies = contract.jobs.filter((j) => j.identity === "apply" && idsOf(j).length > 0);
  const starts = contract.startSecrets ?? [];
  if (applies.length === 0 && starts.length === 0) return undefined;
  const { forge } = contract;
  const branch = contract.repository.defaultBranch;
  const trust = applyTrustOf(contract);
  const shared = sharedIdentities(contract);
  const out: string[] = [];
  const envs = [...new Set(applies.flatMap((j) => (j.forgeEnvironment ? [j.forgeEnvironment] : [])))];
  const audiences = (cloud: "aws" | "azure"): string[] => [...new Set(applies.flatMap((j) => (j[cloud] ? [j[cloud]!.audience] : [])))];
  for (const s of starts) out.push(startSecretsStep(contract, s));
  if (applies.length > 0) out.push("Apply jobs present an OIDC token of their own. Update the trust of each apply identity once, so it accepts that token and refuses a plan job's.");
  if (appliesInEnvironment(forge) && envs.length > 0) {
    const byRef = applies.every((j) => awsReadsRef(issuerKey(j.token.issuer)) && !j.azure);
    out.push(`Create the GitHub environment${envs.length > 1 ? "s" : ""} ${envs.join(", ")} and limit ${envs.length > 1 ? "their" : "its"} deployment branches to ${branch}.${byRef ? "" : " That rule is what keeps another branch's workflow from presenting the environment's token to this cloud."}`);
  }
  if (forge !== "github" && audiences("aws").length > 0) out.push(`Add ${audiences("aws").join(", ")} to the client IDs (audiences) of the forge's OIDC provider in IAM, beside the plan's.`);
  for (const r of trust.aws) out.push(`AWS role ${r.role}, trust policy:\n${pretty(r.policy)}`);
  for (const g of trust.gcp) {
    out.push(
      [
        `GCP provider ${g.provider}:`,
        `  allowed audiences: ${g.audiences.join(", ")}`,
        ...Object.entries(g.mapping).map(([k, v]) => `  attribute mapping: ${k} = ${v}`),
        `  attribute condition: ${g.condition}`,
        ...g.bindings.map((b) => `  ${b.serviceAccount}: grant roles/iam.workloadIdentityUser to ${b.members.join(", ")}, and remove the pool's other members`),
      ].join("\n"),
    );
  }
  for (const a of trust.azure) out.push(`Azure app ${a.clientId}, federated credentials:\n${JSON.stringify(a.credentials, null, 2)}`);
  for (const p of trust.pulumi) out.push(`Pulumi organization ${p.organization}, policies for ${p.token}:\n${JSON.stringify(p.allow, null, 2)}`);
  const { repository } = contract;
  if (forge === "github" && repository.host.toLowerCase() === "github.com" && githubSubjectBase(repository) === `repo:${repository.path}`) {
    const [owner, name] = repository.path.split("/");
    out.push(
      [
        "GitHub writes a repository's subject in one of two forms:",
        `  repo:${repository.path}, as above, for a repository created by ${GITHUB_IMMUTABLE_SINCE} that kept its name and owner since and did not opt in to the other form`,
        `  repo:${owner}@<owner-id>/${name}@<repo-id> for one created, renamed or transferred after that day, or opted in: write this in place of repo:${repository.path} in each trust above`,
        `\`gh api repos/${repository.path}/actions/oidc/customization/sub --jq .sub_claim_prefix\` prints the form this repository has.`,
      ].join("\n"),
    );
  }
  for (const s of shared) out.push(`${s.id} serves ${s.stages.join(" and ")}. Give each an identity of its own.`);
  if (trust.placeholders.length > 0) out.push(`Fill in ${trust.placeholders.map((p) => `<${p}>`).join(", ")}.`);
  out.push(`Then set ${o.key ?? APPLY_TRUST_KEY} to "${APPLY_TRUST_CONFIRMED}" in the config.`);
  return { text: out.join("\n\n"), confirmed: o.applyTrust === APPLY_TRUST_CONFIRMED, trust, shared };
}

/** The forge check's rows: the config's confirmation, and each identity stages share. Empty when there is no notice. */
export function applyTrustRows(contract: ForgeCheckContract, applyTrust: string | null, key = APPLY_TRUST_KEY): CheckRow[] {
  const notice = applyTrustNotice(contract, { applyTrust, key });
  if (!notice) return [];
  return [
    { where: contract.forge, check: "apply-trust", subject: key, expected: APPLY_TRUST_CONFIRMED, found: applyTrust ?? "not set", status: notice.confirmed ? "match" : "mismatch" },
    ...notice.shared.map((s): CheckRow => ({ where: s.cloud, check: "separate-identity", subject: s.id, expected: "one stage", found: s.stages.join(", "), status: "mismatch" })),
  ];
}
