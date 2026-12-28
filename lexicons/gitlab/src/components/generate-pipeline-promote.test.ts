import { describe, expect, test } from "vitest";
import { parseYAML } from "@intentius/chant/yaml";
import type { PipelinePromoteInput } from "@intentius/chant/lexicon";
import { generateGitlabPipelinePromote } from "./generate-pipeline-promote";
import { gitlabPlugin } from "../plugin";

const input: PipelinePromoteInput = {
  pipeline: "shop",
  stages: [
    { name: "staging", environment: { name: "staging" } },
    { name: "prod", environment: { name: "prod", url: "https://shop.example" } },
  ],
  bin: "npx --no-install plywood",
};

const yaml = (i: PipelinePromoteInput) => generateGitlabPipelinePromote(i)[0]!.yaml;

describe("gitlab pipeline promote", () => {
  test("golden", async () => {
    await expect(yaml(input)).toMatchFileSnapshot("./__golden__/pipeline-promote.gitlab.yml");
  });

  test("file name and one job per stage", () => {
    const files = generateGitlabPipelinePromote(input);
    expect(files.map((f) => f.name)).toEqual(["shop-promote.gitlab-ci.yml"]);
    expect(files[0]!.yaml).toContain("promote-staging:");
    expect(files[0]!.yaml).toContain("promote-prod:");
  });

  test("bin and default bin", () => {
    expect(yaml(input)).toContain('npx --no-install plywood components promote --to prod --release "$CHANT_PROMOTE_RELEASE"');
    expect(yaml({ ...input, bin: undefined })).toContain('chant components promote --to staging --release "$CHANT_PROMOTE_RELEASE"');
  });

  test("runner", () => {
    expect(yaml({ ...input, runner: "big-box" })).toContain("big-box");
  });

  test("a stage's own runner, for its promote and its recheck", () => {
    const own = (runner: NonNullable<PipelinePromoteInput["runner"]>) => yaml({ ...input, runner: "shared", recheck: { schedule: "0 * * * *" }, stages: [input.stages[0]!, { ...input.stages[1]!, runner }] });
    const doc = parseYAML(own(["self-hosted", "prod"])) as Record<string, { tags?: string[] }>;
    expect(doc["promote-staging"]!.tags).toEqual(["shared"]);
    expect(doc["promote-prod"]!.tags).toEqual(["self-hosted", "prod"]);
    expect(doc["recheck-prod"]!.tags).toEqual(["self-hosted", "prod"]);
    expect(() => own({ group: "prod" })).toThrow(/stage "prod" runner is the runner group/);
  });

  test("environment", () => {
    const out = yaml(input);
    expect(out).toContain("environment:");
    expect(out).toContain("https://shop.example");
  });

  test("refuses no stages and a bad name", () => {
    expect(() => yaml({ ...input, stages: [] })).toThrow(/no stages/);
    expect(() => yaml({ ...input, stages: [{ name: "Prod" }] })).toThrow(/not a valid name/);
  });

  test("recheck (#5326): a recheck job per stage on scheduled pipelines, golden", async () => {
    const out = yaml({ ...input, recheck: { schedule: "0 * * * *" } });
    await expect(out).toMatchFileSnapshot("./__golden__/pipeline-promote-recheck.gitlab.yml");
    expect(out).toContain("recheck-staging:");
    expect(out.split(`- if: '$CI_PIPELINE_SOURCE == "schedule" && $CHANT_NOTE_COMMANDS != "1" && $CHANT_PLAN_NOTES != "1" && $CHANT_APPROVAL_STATUS != "1" && $CHANT_REVIEW_NOTES != "1" && $CHANT_SCHEDULED_OP == null'`)).toHaveLength(input.stages.length + 1);
    expect(out).toContain("components promote --to prod --pending --checkout-release");
    expect(yaml(input)).not.toContain("recheck-");
  });

  test("the note poll's schedule, whose variables may hold a team token, starts no recheck job, and a product names its own", () => {
    const out = yaml({ ...input, recheck: { schedule: "0 * * * *" }, noteSchedule: { variable: "TERRAGUCCI_SCHEDULE", value: "comments" } });
    const scheduled = out.split("\n").filter((l) => l.includes('"schedule"') && l.includes("if:"));
    expect(scheduled).toHaveLength(input.stages.length);
    // The product names every scheduled job of its own with the variable (resume, rollouts, ephemeral), so none of their schedules starts a recheck.
    for (const line of scheduled) {
      expect(line).toContain("&& $TERRAGUCCI_SCHEDULE == null");
      expect(line).not.toContain("$TERRAGUCCI_SCHEDULE !=");
      expect(line).toContain('&& $CHANT_PLAN_NOTES != "1"');
    }
    expect(() => yaml({ ...input, noteSchedule: { variable: "A B", value: "1" } })).toThrow(/note poll's schedule/);
  });

  test("recheckSchedule: the recheck jobs run on that one schedule alone", () => {
    const at = { ...input, recheck: { schedule: "0 * * * *" }, noteSchedule: { variable: "TERRAGUCCI_SCHEDULE", value: "comments" } };
    const doc = parseYAML(yaml({ ...at, recheckSchedule: { variable: "TERRAGUCCI_SCHEDULE", value: "recheck" } })) as Record<string, { rules: Array<{ if: string }> }>;
    for (const name of ["recheck-staging", "recheck-prod"]) expect(doc[name]!.rules, name).toEqual([{ if: '$CI_PIPELINE_SOURCE == "schedule" && $TERRAGUCCI_SCHEDULE == "recheck"' }]);
    expect(() => yaml({ ...at, recheckSchedule: { variable: "A B", value: "1" } })).toThrow(/recheck's schedule/);
  });

  test("afterCheckout: each promote and recheck job runs the line on the release's commit; without it the file is as before", () => {
    const recheck = { schedule: "0 * * * *" };
    const out = yaml({ ...input, recheck, afterCheckout: "npm ci && npx cdktf synth --output 'out dir'" });
    const flag = `--after-checkout 'npm ci && npx cdktf synth --output '\\''out dir'\\'''`;
    expect(out.split("--after-checkout").length - 1).toBe(input.stages.length * 2);
    expect(out).toContain(`--pending --checkout-release ${flag}`);
    expect(out.replaceAll(` ${flag}`, "")).toBe(yaml({ ...input, recheck }));
    expect(() => yaml({ ...input, afterCheckout: "a\nb" })).toThrow(/one shell line/);
  });

  test("the plugin exposes it", () => {
    expect(gitlabPlugin.generatePipelinePromote!(input)).toHaveLength(1);
  });
});

// #5339: with agentFacts, the promote and recheck jobs record failed verifies and soaks for the verify-failed agent.
describe("gitlab pipeline promote: the verify-failed facts", () => {
  test("each job's variables hold CHANT_AGENT_FACTS=verify-failed and the relay key; without agentFacts, nothing", () => {
    const doc = parseYAML(yaml({ ...input, recheck: { schedule: "0 * * * *" }, agentFacts: { relayKeyEnv: "OPS_RELAY" } })) as unknown as Record<string, { variables?: Record<string, string> }>;
    for (const name of ["promote-staging", "promote-prod", "recheck-staging", "recheck-prod"]) {
      expect(doc[name]!.variables, name).toMatchObject({ CHANT_AGENT_FACTS: "verify-failed", CHANT_RELAY_KEY: "$OPS_RELAY" });
    }
    expect(yaml(input)).not.toContain("CHANT_AGENT_FACTS");
  });
});

// #5427: a stage whose command requests the forge's OIDC token itself, with no cloud trade.
describe("gitlab pipeline promote: idTokens", () => {
  type Doc = Record<string, { id_tokens?: Record<string, { aud: string }>; script?: string[] }>;
  const doc = (i: PipelinePromoteInput) => parseYAML(yaml(i)) as unknown as Doc;

  test("the job declares them in id_tokens, with no trade", () => {
    const out = doc({ ...input, stages: [{ name: "staging", idTokens: { AWS_ID_TOKEN: "sts.amazonaws.com" } }, { name: "prod" }] });
    expect(out["promote-staging"]!.id_tokens).toEqual({ AWS_ID_TOKEN: { aud: "sts.amazonaws.com" } });
    expect(out["promote-staging"]!.script!.join("\n")).not.toContain("unset");
    expect(out["promote-prod"]!.id_tokens).toBeUndefined();
  });

  test("beside a trade, both are declared, and a name the trade declares is refused", () => {
    const cloud = { aws: { role: "arn:aws:iam::1:role/apply", region: "us-east-1", audience: "sts.amazonaws.com" } };
    const out = doc({ ...input, stages: [{ name: "staging", cloud, idTokens: { DB_TOKEN: "rds" } }] });
    expect(out["promote-staging"]!.id_tokens).toEqual({ CHANT_ID_TOKEN_AWS: { aud: "sts.amazonaws.com/apply" }, DB_TOKEN: { aud: "rds" } });
    expect(() => yaml({ ...input, stages: [{ name: "staging", cloud, idTokens: { CHANT_ID_TOKEN_AWS: "x" } }] })).toThrow(/declares for the stage's cloud trade/);
  });

  test("idTokens that are not { variable: audience } are refused", () => {
    expect(() => yaml({ ...input, stages: [{ name: "staging", idTokens: { "1BAD": "aud" } }] })).toThrow(/not a variable name/);
  });
});

// #5425: the product's image and install lines, as the wave jobs take them.
describe("gitlab pipeline promote: the product's image and install lines", () => {
  type Doc = Record<string, { image: string; script: string[] }>;

  test("every job runs in the image and installs before its command", () => {
    const doc = parseYAML(yaml({ ...input, recheck: { schedule: "0 * * * *" }, image: "ghcr.io/intentius/plunge:1", beforeScript: ["npm ci --ignore-scripts"] })) as unknown as Doc;
    for (const name of ["promote-staging", "promote-prod", "recheck-staging", "recheck-prod"]) {
      expect(doc[name]!.image, name).toBe("ghcr.io/intentius/plunge:1");
      const at = doc[name]!.script.indexOf("npm ci --ignore-scripts");
      expect(at, name).toBeGreaterThanOrEqual(0);
      expect(at, name).toBeLessThan(doc[name]!.script.findIndex((l) => l.includes("components promote")));
    }
  });

  test("the agent job takes them after the tokens are dropped", () => {
    const doc = parseYAML(yaml({ ...input, stages: [{ name: "staging", agentSteps: { keyEnvs: ["MODEL_KEY"] } }], image: "ghcr.io/intentius/plunge:1", beforeScript: ["npm ci --ignore-scripts"] })) as unknown as Doc;
    expect(doc["agent-staging"]!.image).toBe("ghcr.io/intentius/plunge:1");
    expect(doc["agent-staging"]!.script.indexOf("npm ci --ignore-scripts")).toBeGreaterThan(2);
  });

  test("with neither set, the file is the golden's", async () => {
    await expect(yaml({ ...input, image: undefined, beforeScript: undefined })).toMatchFileSnapshot("./__golden__/pipeline-promote.gitlab.yml");
  });
});
