import { describe, expect, test } from "vitest";
import type { DriverComponent } from "@intentius/chant/components/driver";
import { parseYAMLDocument } from "@intentius/chant/yaml";
import { generateAzureDevOpsPipeline } from "./generate-pipeline";
import { ADO_NOTE_COMMANDS_CRON, ADO_ON_PULL_REQUEST, ADO_ON_PUSH, ADO_ON_SCHEDULE, generateAzureDevOpsProductPipeline } from "./generate-pr-pipeline";

const components: DriverComponent[] = [
  { name: "network", dependsOn: [], deploy: [] },
  { name: "api", dependsOn: ["network"], deploy: [] },
];

type Job = { job: string; condition?: string; dependsOn?: string[]; variables?: Record<string, string>; steps: Array<{ checkout?: string; persistCredentials?: boolean; script?: string; env?: Record<string, string>; task?: string }> };
type Doc = { trigger: unknown; pr: unknown; schedules?: Array<{ cron: string; always: boolean; branches: unknown }>; variables: Record<string, string>; jobs: Job[] };

const jobOf = (doc: Doc, name: string): Job => doc.jobs.find((j) => j.job === name)!;
const scriptOf = (job: Job): string => job.steps.map((s) => s.script ?? "").join("\n");

describe("chant build --components --pr-loop --generate azure-devops", () => {
  test("plans in the build validation run with no token, posts the note from the target's tip, records on a push", async () => {
    const result = generateAzureDevOpsPipeline(components, { env: "prod", prLoop: { branch: "main" } });
    expect(result.stages).toEqual(["plan", "plan_note", "record"]);
    const doc = parseYAMLDocument(result.yaml) as Doc;
    expect(doc.trigger).toEqual({ branches: { include: ["main"] } });
    expect(doc.pr).toBe("none");
    expect(doc.schedules).toBeUndefined();
    expect(doc.variables).toEqual({ CHANT_ENV: "prod" });

    const plan = jobOf(doc, "plan");
    expect(plan.condition).toBe(ADO_ON_PULL_REQUEST);
    expect(plan.steps[0]).toEqual({ checkout: "self", fetchDepth: 0 });
    expect(scriptOf(plan)).toContain('BASE_SHA="$(git rev-parse --verify "HEAD^1^{commit}")" && export BASE_SHA');
    expect(scriptOf(plan)).toContain("chant ci run plan --in-place --no-push");
    // The plan runs the pull request's code: no token in any of its steps.
    expect(result.yaml.split("- job: plan_note")[0]).not.toContain("System.AccessToken");

    const note = jobOf(doc, "plan_note");
    expect(note.dependsOn).toEqual(["plan"]);
    expect(note.condition).toBe(`and(always(), ${ADO_ON_PULL_REQUEST})`);
    expect(note.variables).toEqual({ PLAN_RESULT: "$[ dependencies.plan.result ]" });
    expect(scriptOf(note)).toContain('git checkout --quiet --detach "HEAD^1"');
    const post = note.steps.find((s) => s.script?.includes("pr-post"))!;
    expect(post.env).toEqual({ PR_NUMBER: "$(System.PullRequest.PullRequestId)", HEAD_SHA: "$(System.PullRequest.SourceCommitId)", SYSTEM_ACCESSTOKEN: "$(System.AccessToken)" });
    expect(post.script).toContain('--forge azure-devops --result "$PLAN_RESULT"');

    const record = jobOf(doc, "record");
    expect(record.condition).toBe(ADO_ON_PUSH);
    expect(record.steps[0]).toEqual({ checkout: "self", fetchDepth: 0, persistCredentials: true });
    const run = record.steps.find((s) => s.script?.includes("chant ci run record"))!;
    expect(run.env).toEqual({ CHANT_RUNNER_KEY: "$(CHANT_RUNNER_KEY)", SYSTEM_ACCESSTOKEN: "$(System.AccessToken)" });
    // An unset runner key variable reaches the step unset, not as the text $(CHANT_RUNNER_KEY).
    expect(run.script).toContain("for v in CHANT_RUNNER_KEY; do");
    await expect(result.yaml).toMatchFileSnapshot("./__golden__/pr-loop.azure-devops.yml");
  });

  test("with staleNotes and noteCommands: the stale marking on a push and the comment poll on a schedule", async () => {
    const result = generateAzureDevOpsPipeline(components, { env: "prod", prLoop: { staleNotes: true, noteCommands: true } });
    expect(result.stages).toEqual(["plan", "plan_note", "record", "stale_notes", "note_commands"]);
    const doc = parseYAMLDocument(result.yaml) as Doc;
    expect(doc.schedules).toEqual([{ cron: ADO_NOTE_COMMANDS_CRON, displayName: "Answer comment commands", branches: { include: ["main"] }, always: true }]);
    expect(jobOf(doc, "stale_notes").condition).toBe(ADO_ON_PUSH);
    expect(scriptOf(jobOf(doc, "stale_notes"))).toContain('chant components pr-post --stale --tip "$TIP_SHA" --env prod --forge azure-devops');
    const notes = jobOf(doc, "note_commands");
    expect(notes.condition).toBe(ADO_ON_SCHEDULE);
    expect(notes.steps[0]).toEqual({ checkout: "self", fetchDepth: 0, persistCredentials: true });
    expect(scriptOf(notes)).toContain("chant components pr-notes --forge azure-devops");
    // The note job reads the target's tip as the commit its note was posted against.
    expect(scriptOf(jobOf(doc, "plan_note"))).toContain('TIP_SHA="$(git rev-parse HEAD)" && export TIP_SHA');
    await expect(result.yaml).toMatchFileSnapshot("./__golden__/pr-loop-notes.azure-devops.yml");
  });

  test("refuses each loop option that has no Azure Pipelines form, by name", () => {
    for (const [key, value] of [
      ["applyOnMerge", true],
      ["applyBeforeMerge", true],
      ["locks", "plan"],
      ["previewComment", true],
      ["identity", { plan: { aws: { roleArn: "arn:aws:iam::1:role/r" } } }],
    ] as const) {
      expect(() => generateAzureDevOpsPipeline(components, { env: "prod", prLoop: { [key]: value } }), key).toThrow(new RegExp(`--generate azure-devops: ${key}`));
    }
  });
});

describe("generateAzureDevOpsProductPipeline", () => {
  const words = { product: "plywood", bin: "plywood", commands: { plan: "plan" as const } };

  test("the product's pipeline: its words in the commands, the stale marking and the comment poll", async () => {
    const result = generateAzureDevOpsProductPipeline("prod", { words, staleNotes: true, noteCommands: true, branch: "trunk", beforeScript: ["npm ci"] });
    expect(result.jobNames).toEqual(["plan", "plan_note", "record", "stale_notes", "note_commands"]);
    expect(result.jobs.comments).toEqual({ plan: "/plywood plan" });
    const doc = result.doc as Doc;
    expect(doc.trigger).toEqual({ branches: { include: ["trunk"] } });
    expect(scriptOf(jobOf(doc, "plan"))).toContain("plywood ci run plan --chant \"plywood\" --in-place --no-push");
    expect(scriptOf(jobOf(doc, "note_commands"))).toContain("plywood components pr-notes --forge azure-devops");
    expect(scriptOf(jobOf(doc, "record"))).toContain("npm ci");
    await expect(result.yaml).toMatchFileSnapshot("./__golden__/product-pipeline.azure-devops.yml");
  });

  test("names the poll job, and refuses the product options with no Azure Pipelines form by name", () => {
    expect(generateAzureDevOpsProductPipeline("prod", { words, noteCommands: true, noteCommandsJob: { jobName: "plywood_notes" } }).jobNames).toContain("plywood_notes");
    expect(() => generateAzureDevOpsProductPipeline("prod", { words, noteCommands: true, noteCommandsJob: { stage: "x" } })).toThrow(/stage and schedule name a GitLab stage/);
    expect(() => generateAzureDevOpsProductPipeline("prod", { words, commentJob: true })).toThrow(/--generate azure-devops: the product pipeline's commentJob has no Azure Pipelines form/);
    expect(() => generateAzureDevOpsProductPipeline("prod", { words, applyBeforeMerge: true })).toThrow(/--generate azure-devops: the product pipeline.s applyBeforeMerge/);
    expect(() => generateAzureDevOpsProductPipeline("prod", { words, checkJob: true })).toThrow(/checkJob has no Azure Pipelines form/);
  });
});
