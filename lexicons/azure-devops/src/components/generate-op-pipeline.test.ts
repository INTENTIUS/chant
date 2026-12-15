import { describe, expect, test } from "vitest";
import { parseYAMLDocument } from "@intentius/chant/yaml";
import { generateAzureDevOpsOpPipeline } from "./generate-op-pipeline";

const CONNECTIONS = { aws: "3f2504e0-4f89-11d3-9a0c-0305e82c3301", azure: "6ba7b810-9dad-11d1-80b4-00c04fd430c8" };

describe("chant run --generate azure-devops: one pipeline per Op", () => {
  test("a cron Op gets a schedules: trigger with always, and no push or PR trigger", async () => {
    const { files, jobs } = generateAzureDevOpsOpPipeline([{ name: "drift-check", trigger: { kind: "cron", schedule: "17 4 * * *" } }]);
    expect(files.map((f) => f.name)).toEqual(["drift-check.yml"]);
    expect(jobs).toEqual([{ jobName: "drift_check", op: "drift-check", trigger: { kind: "cron", schedule: "17 4 * * *" }, findingMode: "report" }]);
    const doc = parseYAMLDocument(files[0]!.yaml) as Record<string, unknown>;
    expect(doc.trigger).toBe("none");
    expect(doc.pr).toBe("none");
    expect(doc.schedules).toEqual([{ cron: "17 4 * * *", displayName: "chant drift-check", branches: { include: ["main"] }, always: true }]);
    await expect(files[0]!.yaml).toMatchFileSnapshot("./__golden__/op-cron.azure-devops.yml");
  });

  test("a push Op runs on its branches, a pull_request Op from a branch policy, each in its own file", async () => {
    const { files } = generateAzureDevOpsOpPipeline(
      [
        { name: "apply", trigger: { kind: "push", branches: ["main", "release"] }, environment: { name: "prod" }, variables: { TF_TOKEN: "$(TF_TOKEN)" }, runner: ["linux-pool", "docker"] },
        { name: "plan", trigger: { kind: "pull_request", branches: ["main"] }, setup: [{ name: "Install tools", run: "npm ci" }] },
      ],
      { variables: { CHANT_LOG: "info" } },
    );
    expect(files.map((f) => f.name)).toEqual(["apply.yml", "plan.yml"]);
    const apply = parseYAMLDocument(files[0]!.yaml) as { trigger: unknown; jobs: Array<Record<string, unknown>> };
    expect(apply.trigger).toEqual({ branches: { include: ["main", "release"] } });
    expect(apply.jobs[0]).toMatchObject({ deployment: "apply", environment: "prod", pool: { name: "linux-pool", demands: ["docker"] } });
    expect(files[1]!.yaml).toContain("add it as the build validation of the branch policy on main");
    // A pull request's code runs in the plan job, so git keeps no token for it.
    expect((parseYAMLDocument(files[1]!.yaml) as { jobs: Array<{ steps: unknown[] }> }).jobs[0]!.steps[0]).toEqual({ checkout: "self", fetchDepth: 0 });
    await expect(files[0]!.yaml).toMatchFileSnapshot("./__golden__/op-push.azure-devops.yml");
    await expect(files[1]!.yaml).toMatchFileSnapshot("./__golden__/op-pull-request.azure-devops.yml");
  });

  test("a workspace member's Op is named after the member, filtered to its paths and run in its directory", async () => {
    const { files } = generateAzureDevOpsOpPipeline([{ name: "apply", trigger: { kind: "push" }, artifacts: [{ name: "report", paths: ["out/report.json"] }] }], {
      member: { name: "billing", dir: "services/billing", fileDir: ".azure-pipelines" },
    });
    expect(files[0]!.name).toBe("billing-apply.yml");
    const doc = parseYAMLDocument(files[0]!.yaml) as { trigger: { paths: unknown } };
    expect(doc.trigger.paths).toEqual({ include: ["services/billing", ".azure-pipelines/billing-apply.yml"] });
    expect(files[0]!.yaml).toContain("workingDirectory: '$(Build.SourcesDirectory)/services/billing'");
    expect(files[0]!.yaml).toContain("services/billing/out/report.json");
    await expect(files[0]!.yaml).toMatchFileSnapshot("./__golden__/op-member.azure-devops.yml");
  });

  test("a cloud Op requests the pipeline's OIDC token for each service connection and trades it before chant runs", async () => {
    const cloud = {
      aws: { role: "arn:aws:iam::111111111111:role/drift", region: "us-east-1", audience: "sts.amazonaws.com" },
      azure: { clientId: "11111111-2222-3333-4444-555555555555", tenantId: "contoso.onmicrosoft.com", audience: "api://AzureADTokenExchange" },
    };
    const { files } = generateAzureDevOpsOpPipeline([{ name: "drift", trigger: { kind: "cron", schedule: "0 * * * *" }, cloud }], { azureDevOps: { serviceConnections: CONNECTIONS } });
    const yaml = files[0]!.yaml;
    expect(yaml).toContain(`serviceConnectionId="+encodeURIComponent(id)`);
    expect(yaml).toContain(`CHANT_ID_TOKEN_AWS="$(cd / && node -e`);
    expect(yaml).toContain(`' ${CONNECTIONS.aws})"; export CHANT_ID_TOKEN_AWS`);
    expect(yaml).toContain(`' ${CONNECTIONS.azure})"; export CHANT_ID_TOKEN_AZURE`);
    expect(yaml).toMatch(/unset SYSTEM_ACCESSTOKEN SYSTEM_OIDCREQUESTURI .*CHANT_ID_TOKEN_AWS/);
    expect(yaml).toContain("SYSTEM_ACCESSTOKEN: '$(System.AccessToken)'");
    // The trade comes before chant runs.
    expect(yaml.indexOf("CHANT_CLOUD_TRADE_VARS=")).toBeLessThan(yaml.indexOf("\n          chant run drift\n"));
    await expect(yaml).toMatchFileSnapshot("./__golden__/op-cloud.azure-devops.yml");
  });

  test("refuses what has no Azure Pipelines form, by name", () => {
    expect(() => generateAzureDevOpsOpPipeline([{ name: "x", trigger: { kind: "cron", schedule: "0 * * * *" }, findingMode: "issue" }])).toThrow(/findingMode "issue".*use findingMode "report"/);
    expect(() => generateAzureDevOpsOpPipeline([{ name: "x", schedule: "0 * * * *", permissions: { "id-token": "write" } }])).toThrow(/sets permissions/);
    expect(() => generateAzureDevOpsOpPipeline([{ name: "x", schedule: "0 * * * *", setup: [{ uses: "actions/setup-node@v4" }] }])).toThrow(/a GitHub action/);
    expect(() => generateAzureDevOpsOpPipeline([{ name: "x", schedule: "0 * * * *", runner: { group: "big" } }])).toThrow(/runner group big/);
    expect(() => generateAzureDevOpsOpPipeline([{ name: "x", trigger: { kind: "push", build: "newest" } }])).toThrow(/build "newest"/);
    expect(() => generateAzureDevOpsOpPipeline([{ name: "x", trigger: { kind: "pull_request" }, cloud: { aws: { role: "r", region: "us-east-1", audience: "a" } } }], { azureDevOps: { serviceConnections: CONNECTIONS } })).toThrow(/cloud on a pull_request trigger/);
    expect(() => generateAzureDevOpsOpPipeline([{ name: "x", schedule: "0 * * * *", cloud: { gcp: { serviceAccount: "sa@p.iam.gserviceaccount.com", provider: "projects/1/locations/global/workloadIdentityPools/p/providers/ado", audience: "x" } } }])).toThrow(/serviceConnections names no service connection for gcp/);
  });
});
