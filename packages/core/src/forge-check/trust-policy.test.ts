/** The trust policy writer both CI products print from (#5715). */

import { describe, expect, test } from "vitest";
import type { ForgeKind } from "../pr-forge";
import { jobToken, pipelineContract, type ForgeCheckRepository } from "./contract";
import { compareTrust, trustJobs } from "./trust";
import { applyTrustNotice } from "./apply-trust";
import { awsTrustPolicy, contractTrust, gcpCondition } from "./trust-policy";

const REPO: ForgeCheckRepository = { host: "git.example.com", path: "acme/infra", defaultBranch: "main", ownerId: "7", repoId: "42" };
const AWS = "sts.amazonaws.com";
const ROLE = (name: string): string => `arn:aws:iam::123456789012:role/${name}`;
const GCP = "projects/1/locations/global/workloadIdentityPools/p/providers/forge";

const contractOf = (forge: ForgeKind, repository = REPO) =>
  pipelineContract({
    forge,
    repository,
    pipelines: [
      {
        name: "prod",
        forgeEnvironment: "production",
        identity: {
          plan: { aws: { role: ROLE("plan"), region: "eu-west-1", audience: AWS }, gcp: { provider: GCP, serviceAccount: "plan@p.iam.gserviceaccount.com", audience: "gcp" }, pulumi: { organization: "acme", token: "team:readers", audience: "urn:pulumi:org:acme" } },
          apply: { aws: { role: ROLE("apply"), region: "eu-west-1", audience: AWS }, azure: { clientId: "app-1", tenantId: "t", audience: "api://AzureADTokenExchange" } },
        },
      },
    ],
  });

describe("awsTrustPolicy", () => {
  test("a statement per subject and audience, once each, in the role's own account and partition", () => {
    const token = jobToken("github", { ...REPO, host: "github.com" }, { on: "branch" });
    const policy = JSON.parse(awsTrustPolicy([{ token, audience: AWS }, { token, audience: AWS }], "arn:aws-us-gov:iam::210987654321:role/x")) as { Statement: unknown[] };
    expect(policy.Statement).toEqual([
      {
        Effect: "Allow",
        Principal: { Federated: "arn:aws-us-gov:iam::210987654321:oidc-provider/token.actions.githubusercontent.com" },
        Action: "sts:AssumeRoleWithWebIdentity",
        Condition: { StringEquals: { "token.actions.githubusercontent.com:aud": AWS, "token.actions.githubusercontent.com:sub": "repo:acme@7/infra@42:ref:refs/heads/main" } },
      },
    ]);
  });

  test("a role that is not known, null or left out, leaves the account to fill in", () => {
    const token = jobToken("github", REPO, { on: "pull-request" });
    for (const role of [null, undefined]) expect(awsTrustPolicy([{ token, audience: AWS }], role)).toContain("arn:aws:iam::<account-id>:oidc-provider/");
  });

  test("a subject that is no pattern is compared whole, so a star in it widens nothing", () => {
    const token = { ...jobToken("github", REPO, { on: "branch" }), subject: "repo:acme/infra:ref:refs/heads/*" };
    const [st] = (JSON.parse(awsTrustPolicy([{ token, audience: AWS }])) as { Statement: Array<{ Condition: Record<string, unknown> }> }).Statement;
    expect(Object.keys(st!.Condition)).toEqual(["StringEquals"]);
  });
});

describe("gcpCondition", () => {
  test("no job is a condition nothing meets, never the empty one that admits every token", () => {
    expect(gcpCondition([])).toBe("false");
  });

  test("GitLab's environment must be the job's, protected, on a protected ref", () => {
    expect(gcpCondition([jobToken("gitlab", REPO, { on: "branch", forgeEnvironment: "production" })])).toBe(
      "assertion.sub == 'project_path:acme/infra:ref_type:branch:ref:main' && assertion.environment == 'production' && assertion.environment_protected == 'true' && assertion.ref_protected == 'true'",
    );
  });
});

describe("contractTrust", () => {
  test.each(["github", "gitlab", "forgejo"] as const)("on %s, each role's policy is what the forge check expects of it, and names no other role's job", (forge) => {
    const contract = contractOf(forge);
    const trust = contractTrust(contract);
    expect(trust.aws.map((r) => [r.role, r.jobs])).toEqual([
      [ROLE("plan"), ["prod plan", "prod record"]],
      [ROLE("apply"), ["prod apply"]],
    ]);
    for (const r of trust.aws) {
      const jobs = trustJobs(r.policy);
      expect(jobs.map((j) => j.sub)).toEqual(contract.jobs.filter((j) => j.aws?.roles.includes(r.role)).map((j) => j.token.subject));
      expect(compareTrust(JSON.parse(r.policy), jobs, "123456789012").problems).toEqual([]);
    }
    expect(trust.placeholders).toEqual([]);
  });

  test("the other clouds: one condition per provider, a credential per subject, a grant per Pulumi token", () => {
    const trust = contractTrust(contractOf("github"));
    const base = "repo:acme/infra";
    expect(trust.gcp).toEqual([
      { provider: GCP, audiences: ["gcp"], jobs: ["prod plan", "prod record"], condition: `(assertion.sub == '${base}:pull_request') || (assertion.sub == '${base}:ref:refs/heads/main')`, mapping: { "google.subject": "assertion.sub", "attribute.chant_stage": "'plan'" }, bindings: [{ serviceAccount: "plan@p.iam.gserviceaccount.com", members: [`principalSet://iam.googleapis.com/${GCP.replace("/providers/forge", "")}/attribute.chant_stage/plan`] }] },
    ]);
    const issuer = "https://git.example.com/_services/token";
    expect(trust.azure).toEqual([{ clientId: "app-1", jobs: ["prod apply"], credentials: [{ issuer, subject: `${base}:environment:production`, expression: null, audiences: ["api://AzureADTokenExchange"] }] }]);
    expect(trust.pulumi).toEqual([
      {
        organization: "acme",
        token: "team:readers",
        jobs: ["prod plan", "prod record"],
        allow: [`${base}:pull_request`, `${base}:ref:refs/heads/main`].map((sub) => ({ issuer, sub, aud: "urn:pulumi:org:acme" })),
      },
    ]);
  });

  test("Forgejo's ids that were not read are named, and stay in the subject so the policy admits nothing yet", () => {
    const { ownerId: _o, repoId: _r, ...unread } = REPO;
    const trust = contractTrust(contractOf("forgejo", unread));
    expect(trust.placeholders).toEqual(["owner-id", "repo-id"]);
    expect(trust.aws[0]!.policy).toContain("repo:acme-<owner-id>/infra-<repo-id>:pull_request");
  });
});

describe("the apply identity's own trust", () => {
  const SA = (n: string): string => `${n}@p.iam.gserviceaccount.com`;
  const spec = (n: string) => ({ aws: { role: ROLE(n), region: "eu-west-1", audience: AWS }, gcp: { provider: GCP, serviceAccount: SA(n), audience: "gcp" }, azure: { clientId: n, tenantId: "t", audience: "api://AzureADTokenExchange" } });
  const full = (forge: ForgeKind, host = REPO.host) =>
    pipelineContract({ forge, repository: { ...REPO, host }, words: { product: "plywood" }, pipelines: [{ name: "prod", identity: { plan: spec("plan"), apply: spec("apply") }, review: { plan: spec("plan"), apply: spec("review") } }] });
  // The conditions written here are the part of CEL that reads as JavaScript.
  const stage = (mapping: string, assertion: Record<string, string>): string => new Function("assertion", `return ${mapping}`)(assertion) as string;

  test("GitHub: the environment's subject, from the default branch alone", () => {
    const { trust } = applyTrustNotice(full("github", "github.com"))!;
    const eq = (role: string) => (JSON.parse(trust.aws.find((r) => r.role === ROLE(role))!.policy) as { Statement: Array<{ Condition: unknown }> }).Statement.map((s) => s.Condition);
    const key = "token.actions.githubusercontent.com";
    expect(eq("apply")).toEqual([{ StringEquals: { [`${key}:aud`]: AWS, [`${key}:sub`]: "repo:acme@7/infra@42:environment:plywood-apply",[`${key}:ref`]: "refs/heads/main" } }]);
    expect(eq("review")).toEqual([{ StringEquals: { [`${key}:aud`]: AWS, [`${key}:sub`]: "repo:acme@7/infra@42:environment:plywood-review", [`${key}:ref`]: "refs/heads/main" } }]);
  });

  test("github.com: with the ids unread the notice has both forms of the subject and the command that says which applies; with them read, the one", () => {
    const { ownerId: _o, repoId: _r, ...unread } = { ...REPO, host: "github.com" };
    const notice = (repository: ForgeCheckRepository) => applyTrustNotice(pipelineContract({ forge: "github", repository, pipelines: [{ name: "prod", identity: { plan: spec("plan"), apply: spec("apply") } }] }))!;
    const { text, trust } = notice(unread);
    expect(trust.aws[0]!.policy).toContain("repo:acme/infra:environment:chant-apply");
    expect(text).toContain("repo:acme@<owner-id>/infra@<repo-id> for one created, renamed or transferred after that day");
    expect(text).toContain("gh api repos/acme/infra/actions/oidc/customization/sub --jq .sub_claim_prefix");
    expect(notice({ ...REPO, host: "github.com" }).text).not.toContain("one of two forms");
    expect(notice({ ...unread, host: "ghe.example.com" }).text).not.toContain("one of two forms");
  });

  test("GitHub Enterprise Server: AWS has no ref condition for it, and the notice asks for the environment's branch rule", () => {
    const notice = applyTrustNotice(full("github"))!;
    expect(notice.trust.aws[0]!.policy).not.toContain(":ref\"");
    expect(notice.text).toContain("limit their deployment branches to main. That rule is what keeps another branch's workflow");
  });

  test.each(["gitlab", "forgejo"] as const)("%s: the apply audience, on AWS and Azure", (forge) => {
    const { trust, text } = applyTrustNotice(full(forge))!;
    expect(trust.aws.map((r) => r.policy).join()).not.toContain(`:aud":"${AWS}"`);
    expect(trust.aws[0]!.policy).toContain(`:aud":"${AWS}/apply"`);
    expect(trust.azure[0]!.credentials[0]!.audiences).toEqual(["api://AzureADTokenExchange/apply"]);
    expect(text).toContain(`Add ${AWS}/apply, ${AWS}/review to the client IDs`);
  });

  test.each(["github", "gitlab", "forgejo"] as const)("%s: GCP's mapping gives each job its stage, and each service account one stage", (forge) => {
    const contract = full(forge);
    const [gcp] = contractTrust(contract).gcp;
    for (const j of contract.jobs) {
      const want = j.review ? "review" : j.identity;
      expect(stage(gcp!.mapping["attribute.chant_stage"]!, { sub: j.token.subject.replace("*", "topic"), aud: j.gcp!.audience, ...j.token.claims }), j.name).toBe(want);
    }
    expect(gcp!.bindings).toEqual(["plan", "apply", "review"].map((n) => ({ serviceAccount: SA(n), members: [`principalSet://iam.googleapis.com/${GCP.replace("/providers/forge", "")}/attribute.chant_stage/${n}`] })));
  });

  test.each([
    ["github", "Create the GitHub environment chant-apply, limit its deployment branches to main, add it there as environment secret, and delete the repository"],
    ["gitlab", "Scope it to the environment chant-apply, protected and masked"],
    ["forgejo", "Forgejo keeps it as a repository secret, which the workflow of any branch pushed to this repository can read"],
  ] as const)("%s: a secret that starts a machine moves to the applying job's environment, with or without a cloud identity", (forge, step) => {
    const token = pipelineContract({ forge, repository: REPO, pipelines: [], startSecrets: [{ names: ["FLY_API_TOKEN"] }, { names: [] }] });
    const notice = applyTrustNotice(token)!;
    expect(notice.text).toContain(`FLY_API_TOKEN starts the machine that applies.`);
    expect(notice.text).toContain(step);
    expect(notice.text).not.toContain("OIDC");
    expect(applyTrustNotice({ ...full(forge), startSecrets: [{ names: ["A", "B"], environment: "production" }] })!.text).toMatch(/^A, B start the machine[\s\S]*OIDC/);
    expect(token.gitlabSecrets).toEqual(forge === "gitlab" ? ["CHANT_FORGE_TOKEN", "FLY_API_TOKEN"] : undefined);
  });

  test("the notice says when the config confirmed it, and is undefined with no apply identity", () => {
    expect(applyTrustNotice(full("gitlab"), { applyTrust: "separate" })!.confirmed).toBe(true);
    expect(applyTrustNotice(full("gitlab"))!.confirmed).toBe(false);
    expect(applyTrustNotice(full("gitlab"), { key: "ci.identity.applyTrust" })!.text).toContain('set ci.identity.applyTrust to "separate"');
    expect(applyTrustNotice({ ...full("gitlab"), jobs: [] })).toBeUndefined();
  });
});
