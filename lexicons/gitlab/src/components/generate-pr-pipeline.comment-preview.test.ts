/**
 * The preview comment on GitLab (#4620). The note poll answers it with a new
 * pipeline of the merge request (@intentius/chant/ci-note-commands), so the
 * file has no job of its own for it, and none of the target branch's pipeline
 * runs the merge request's code to plan.
 */

import { expect, test } from "vitest";
import { parseYAML } from "@intentius/chant/yaml";
import type { DriverComponent } from "@intentius/chant/components/driver";
import { generateGitlabPipeline } from "./generate-pipeline";

const ESTATE: DriverComponent[] = [{ name: "net", dependsOn: [], deploy: [{ phase: "Apply", steps: [{ kind: "terraform-apply", root: "net" }] }] }];
const WORDS = { product: "plywood", stages: { plan: "preview", apply: "up" }, commands: { preview: "plan" as const }, bin: "npx --no-install plywood" };

test("previewComment renders the pipeline it renders without it", () => {
  const yaml = (prLoop: object) => generateGitlabPipeline(ESTATE, { env: "prod", prLoop: { words: WORDS, ...prLoop } }).yaml;
  expect(yaml({ previewComment: true })).toBe(yaml({}));
  expect(Object.keys(parseYAML(yaml({ previewComment: true })) as object)).not.toContain("comment-preview");
});
