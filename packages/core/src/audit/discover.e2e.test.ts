import { describe, test, expect } from "vitest";
import { fileURLToPath } from "url";
import { classifyFiles, discoverByDetection, hintLexiconForFile, isCandidatePath, loadAuditPlugins, unclaimedFiles } from "./discover";
import type { AuditInput } from "./core";

const fixture = (name: string) => fileURLToPath(new URL(`../cli/commands/__fixtures__/${name}`, import.meta.url));

/** Compare on (lexicon, path) pairs — content normalization differs in spelling, not target. */
const targets = (inputs: AuditInput[]) => inputs.map((i) => `${i.lexicon}:${i.path}`).sort();

describe("discoverByDetection (unified, detectTemplate-driven)", () => {
  test("detects Kubernetes manifests", async () => {
    const plugins = await loadAuditPlugins();
    expect(targets(discoverByDetection(fixture("audit-k8s"), plugins))).toEqual(["k8s:manifests/deploy.yaml"]);
  });

  test("detects Docker artifacts (nested Dockerfile by name + compose by content)", async () => {
    const plugins = await loadAuditPlugins();
    expect(targets(discoverByDetection(fixture("audit-docker"), plugins))).toEqual([
      "docker:app/Dockerfile",
      "docker:docker-compose.yml",
    ]);
  });

  test("detects CloudFormation (JSON + YAML), normalizing to JSON", async () => {
    const plugins = await loadAuditPlugins();
    const found = discoverByDetection(fixture("audit-aws"), plugins);
    expect(targets(found)).toEqual(["aws:stack.yaml", "aws:template.json"]);
    // YAML template is normalized to a JSON string the aws checks can JSON.parse.
    expect(() => JSON.parse(found.find((f) => f.path === "stack.yaml")!.content)).not.toThrow();
  });

  test("detects Azure ARM templates", async () => {
    const plugins = await loadAuditPlugins();
    expect(targets(discoverByDetection(fixture("audit-azure"), plugins))).toEqual(["azure:azuredeploy.json"]);
  });

  test("gcp wins over k8s for Config Connector resources (no double-audit)", async () => {
    const plugins = await loadAuditPlugins();
    const found = discoverByDetection(fixture("audit-gcp"), plugins);
    expect(targets(found)).toEqual(["gcp:bucket.yaml", "gcp:firewall.yaml"]);
    expect(found.some((i) => i.lexicon === "k8s")).toBe(false);
  });

  test("fountain wins over k8s in a mixed repo — each manifest classifies to its own lexicon (#1566)", async () => {
    const plugins = await loadAuditPlugins();
    const found = discoverByDetection(fixture("audit-fountain"), plugins);
    expect(targets(found)).toEqual(["fountain:agents/fleet.yaml", "k8s:k8s/deploy.yaml"]);
  });

  test("a multi-document fountain file classifies as one fountain input (no document dropped)", async () => {
    const plugins = await loadAuditPlugins();
    const found = discoverByDetection(fixture("audit-fountain"), plugins);
    const fountain = found.find((i) => i.lexicon === "fountain")!;
    // All three documents ride along in the input's content.
    expect(fountain.content.match(/apiVersion: fountain\.dev\/v1/g)).toHaveLength(3);
  });

  test("without the fountain plugin, fountain YAML falls to k8s (not-installed convention)", () => {
    const files = [{ path: "fleet.yaml", content: "apiVersion: fountain.dev/v1\nkind: Environment\nmetadata:\n  name: dev\n" }];
    const k8s = { name: "k8s", detectTemplate: (d: unknown) => !!d && typeof d === "object" && "apiVersion" in (d as object) && "kind" in (d as object) };
    expect(classifyFiles(files, [k8s]).map((i) => i.lexicon)).toEqual(["k8s"]);
    // with a fountain plugin present, fountain claims it first
    const fountain = { name: "fountain", detectTemplate: (d: unknown) => (d as { apiVersion?: unknown })?.apiVersion === "fountain.dev/v1" };
    expect(classifyFiles(files, [k8s, fountain]).map((i) => i.lexicon)).toEqual(["fountain"]);
  });

  test("detects a Helm chart as a bundle, not loose manifests", async () => {
    const plugins = await loadAuditPlugins();
    const found = discoverByDetection(fixture("audit-helm"), plugins);
    const helm = found.filter((i) => i.lexicon === "helm");
    expect(helm).toHaveLength(1);
    expect(helm[0].path).toBe("mychart");
    expect(helm[0].files!["Chart.yaml"]).toContain("name: mychart");
    expect(helm[0].files!["templates/deployment.yaml"]).toContain("privileged");
    // chart-internal templates are NOT also picked up as loose k8s manifests.
    expect(found.some((i) => i.lexicon === "k8s")).toBe(false);
  });

  test("detects CI workflows by path (github)", async () => {
    const plugins = await loadAuditPlugins();
    const found = discoverByDetection(fixture("audit-repo"), plugins);
    expect(targets(found)).toEqual(["github:.github/workflows/ci.yml"]);
  });

  test("scopes detection to the provided plugins (k8s omitted → no k8s findings)", async () => {
    const plugins = await loadAuditPlugins(["github", "gitlab", "forgejo", "docker", "aws", "azure", "gcp", "helm"]);
    expect(discoverByDetection(fixture("audit-k8s"), plugins).some((i) => i.lexicon === "k8s")).toBe(false);
  });

  test("loadAuditPlugins skips an uninstalled lexicon instead of throwing", async () => {
    const plugins = await loadAuditPlugins(["github", "definitely-not-a-real-lexicon"]);
    expect(plugins.map((p) => p.name)).toEqual(["github"]);
  });

  test("loadAuditPlugins skips a lexicon whose package is not installed, quietly", async () => {
    const plugins = await loadAuditPlugins(["github", "not-a-lexicon"]);
    expect(plugins.map((p) => p.name)).toEqual(["github"]);
  });

  describe("Terraform directories as bundles, modeled on classifyHelm", () => {
    // No real @intentius/chant-lexicon-terraform package exists yet (#2085), so
    // these tests supply a bare stand-in plugin rather than loadAuditPlugins().
    const terraform = { name: "terraform" };

    test("a directory with two .tf files, and a nested subdirectory with its own .tf file, classify as two separate terraform inputs", () => {
      const found = discoverByDetection(fixture("audit-terraform"), [terraform]);
      const tf = found.filter((i) => i.lexicon === "terraform");
      expect(targets(tf)).toEqual(["terraform:infra", "terraform:infra/modules/foo"]);
      const root = tf.find((i) => i.path === "infra")!;
      expect(Object.keys(root.files!).sort()).toEqual(["main.tf", "variables.tf"]);
      const nested = tf.find((i) => i.path === "infra/modules/foo")!;
      expect(Object.keys(nested.files!).sort()).toEqual(["main.tf"]);
    });

    test("a bundle's content is the whole root module in filename order, each file behind a `# file:` marker", () => {
      const found = discoverByDetection(fixture("audit-terraform"), [terraform]);
      const root = found.find((i) => i.lexicon === "terraform" && i.path === "infra")!;
      expect(root.content).toContain("# file: main.tf\nresource \"null_resource\" \"root\" {}");
      expect(root.content).toContain("# file: variables.tf\nvariable \"region\"");
      expect(root.content.indexOf("# file: main.tf")).toBeLessThan(root.content.indexOf("# file: variables.tf"));
    });

    test(".terraform/ contributes no bundle (walkFiles already skips dot-directories outside WALK_DOT_DIRS)", () => {
      const found = discoverByDetection(fixture("audit-terraform"), [terraform]);
      expect(found.some((i) => i.path.includes(".terraform"))).toBe(false);
    });

    test("terragrunt.hcl and root.hcl join the terraform bundle, and a unit's source path does not make a module of its target (#3417)", () => {
      const files = [
        { path: "live/app/terragrunt.hcl", content: 'terraform {\n  source = "../../modules/app"\n}\n' },
        { path: "root.hcl", content: "remote_state {\n}\n" },
        { path: "modules/app/main.tf", content: 'resource "x" "y" {}\n' },
      ];
      const found = classifyFiles(files, [terraform], { baseDir: "/repo" });
      expect(targets(found)).toEqual(["terraform:.", "terraform:live/app", "terraform:modules/app"]);
      expect(found.find((i) => i.path === "live/app")!.content).toContain("# file: terragrunt.hcl");
    });

    test(".tf.json, .tofu and .tofu.json files join the terraform bundle beside .tf (chant#4457)", () => {
      const files = [
        { path: "app/main.tf", content: 'resource "x" "a" {}\n' },
        { path: "app/extra.tf.json", content: '{"resource": {"x": {"b": {}}}}\n' },
        { path: "app/tofu.tofu", content: 'resource "x" "c" {}\n' },
        { path: "app/tofu.tofu.json", content: '{"resource": {"x": {"d": {}}}}\n' },
      ];
      const found = classifyFiles(files, [terraform]);
      expect(targets(found)).toEqual(["terraform:app"]);
      expect(Object.keys(found[0]!.files!).sort()).toEqual(["extra.tf.json", "main.tf", "tofu.tofu", "tofu.tofu.json"]);
      expect(hintLexiconForFile("app/extra.tf.json", "{}")).toBe("terraform");
      expect(hintLexiconForFile("app/tofu.tofu", "")).toBe("terraform");
    });

    test("without the terraform plugin, .tf files are classified into nothing (skipped, same as an unloaded helm)", () => {
      const found = discoverByDetection(fixture("audit-terraform"), []);
      expect(found).toEqual([]);
    });
  });
});

describe("a Pulumi project is one input: Pulumi.yaml and the stack-export.json beside it (#5712)", () => {
  const pulumi = { name: "pulumi" };
  const files = [
    { path: "infra/Pulumi.yaml", content: "name: app\nruntime: nodejs\n" },
    { path: "infra/Pulumi.dev.yaml", content: "config: {}\n" },
    { path: "infra/stack-export.json", content: '{"version":3,"deployment":{}}' },
    { path: "Pulumi.yaml", content: "name: root\nruntime: go\n" },
    { path: "other/stack-export.json", content: "{}" },
  ];

  test("each project's directory, with the files the checks read", () => {
    const found = classifyFiles(files, [pulumi], { baseDir: "/repo" });
    expect(targets(found)).toEqual(["pulumi:.", "pulumi:infra"]);
    const infra = found.find((i) => i.path === "infra")!;
    expect(Object.keys(infra.files!)).toEqual(["Pulumi.yaml", "stack-export.json"]);
    expect(infra.dir).toBe("/repo/infra");
    expect(Object.keys(found.find((i) => i.path === ".")!.files!)).toEqual(["Pulumi.yaml"]);
  });

  test("without the pulumi plugin the files are nobody's, and the hint names the lexicon", () => {
    expect(classifyFiles(files, [])).toEqual([]);
    expect(unclaimedFiles(files, [], []).map((u) => `${u.path} ${u.lexicon}`)).toEqual(["infra/Pulumi.yaml pulumi", "Pulumi.yaml pulumi"]);
  });
});

describe("lexicon hints for unclaimed files (#1623)", () => {
  test("a build file is a Dockerfile under every name docker and its neighbours accept (#5085)", () => {
    for (const name of [
      "Dockerfile", "Dockerfile.dev", "Dockerfile-test", "Dockerfile_prod", "app.Dockerfile", "app.dockerfile",
      "Containerfile", "Containerfile.dev", "Containerfile-x", "app.Containerfile", "dockerfile",
    ]) {
      expect(isCandidatePath(`apps/${name}`), name).toBe(true);
      expect(hintLexiconForFile(`apps/${name}`, ""), name).toBe("docker");
    }
    for (const name of ["Dockerfiles", "MyDockerfile", "docker-compose.txt", "Dockerfile2"]) {
      expect(hintLexiconForFile(`apps/${name}`, ""), name).toBeUndefined();
    }
  });

  test("hintLexiconForFile guesses by path, name, and cheap content markers", () => {
    expect(hintLexiconForFile(".github/workflows/ci.yml", "on: push\n")).toBe("github");
    expect(hintLexiconForFile(".forgejo/workflows/ci.yml", "on: push\n")).toBe("forgejo");
    expect(hintLexiconForFile(".gitlab-ci.yml", "build:\n  script: [echo]\n")).toBe("gitlab");
    expect(hintLexiconForFile("app/Dockerfile", "FROM x\n")).toBe("docker");
    expect(hintLexiconForFile("charts/x/Chart.yaml", "name: x\n")).toBe("helm");
    expect(hintLexiconForFile("infra/main.tf", "resource {}\n")).toBe("terraform");
    expect(hintLexiconForFile("site/Pulumi.yaml", "name: site\nruntime: nodejs\n")).toBe("pulumi");
    expect(hintLexiconForFile("site/Pulumi.dev.yaml", "config: {}\n")).toBeUndefined();
    expect(hintLexiconForFile("k8s/deploy.yaml", "apiVersion: apps/v1\nkind: Deployment\n")).toBe("k8s");
    expect(hintLexiconForFile("agents/fleet.yaml", "apiVersion: fountain.dev/v1\nkind: Environment\n")).toBe("fountain");
    expect(hintLexiconForFile("gcp/bucket.yaml", "apiVersion: storage.cnrm.cloud.google.com/v1beta1\nkind: StorageBucket\n")).toBe("gcp");
    expect(hintLexiconForFile("cfn/stack.yaml", "AWSTemplateFormatVersion: '2010-09-09'\nResources: {}\n")).toBe("aws");
    expect(hintLexiconForFile("cfn/stack.json", '{"Resources":{"B":{"Type":"AWS::S3::Bucket"}}}')).toBe("aws");
    expect(hintLexiconForFile("arm/azuredeploy.json", '{"$schema":"https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#"}')).toBe("azure");
    expect(hintLexiconForFile("docker-compose.yml", "services:\n  web:\n    image: x\n")).toBe("docker");
    expect(hintLexiconForFile("package.json", '{"name":"x"}')).toBeUndefined();
    expect(hintLexiconForFile("config.yaml", "foo: bar\n")).toBeUndefined();
  });

  test("unclaimedFiles reports only files whose guessed lexicon is absent", () => {
    const files = [
      { path: ".github/workflows/ci.yml", content: "on: push\n" },
      { path: "k8s/deploy.yaml", content: "apiVersion: v1\nkind: Pod\n" },
      { path: "odd.yaml", content: "apiVersion: v1\nkind: Pod\n" },
      { path: "main.tf", content: "" },
      { path: "README.json", content: "{}" },
    ];
    const github = { name: "github" };
    const k8s = { name: "k8s", detectTemplate: () => true };
    // github loaded and claimed its file; k8s absent, so both manifests are unclaimed; tf always surfaces.
    const inputs = classifyFiles(files, [github]);
    expect(unclaimedFiles(files, inputs, [github])).toEqual([
      { path: "k8s/deploy.yaml", lexicon: "k8s" },
      { path: "odd.yaml", lexicon: "k8s" },
      { path: "main.tf", lexicon: "terraform" },
    ]);
    // With k8s loaded, its files are claimed and drop out; only terraform remains.
    const inputs2 = classifyFiles(files, [github, k8s]);
    expect(unclaimedFiles(files, inputs2, [github, k8s])).toEqual([{ path: "main.tf", lexicon: "terraform" }]);
    // Zero plugins: everything that looks like something is unclaimed.
    expect(unclaimedFiles(files, [], []).map((u) => u.lexicon)).toEqual(["github", "k8s", "k8s", "terraform"]);
  });

  test("helm bundles claim their whole chart directory", () => {
    const files = [
      { path: "chart/Chart.yaml", content: "name: c\nversion: 1.0.0\n" },
      { path: "chart/templates/deploy.yaml", content: "apiVersion: v1\nkind: Pod\n" },
    ];
    const helm = { name: "helm", detectTemplate: () => true };
    const inputs = classifyFiles(files, [helm]);
    expect(inputs).toHaveLength(1);
    expect(unclaimedFiles(files, inputs, [helm])).toEqual([]);
  });
});
