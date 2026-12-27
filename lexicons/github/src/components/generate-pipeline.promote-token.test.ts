/**
 * The forge token of a promote job (#5677): a wave approved by a pull
 * request's review, or a rule on the change's author, is read from the forge
 * in the promote's step, so that step holds the job's token and the job asks
 * for the scopes it reads with, and no others.
 */
import { describe, expect, test } from "vitest";
import { reviewSourceFromEnv } from "@intentius/chant/op/gate-review";
import { asPipelineSpec } from "@intentius/chant/pipeline";
import { generatePipeline } from "@intentius/chant/pipeline/generate";
import { parseYAML } from "@intentius/chant/yaml";
import { githubPlugin } from "../plugin";
import { forgejoPlugin } from "../../../forgejo/src/plugin";

const PLUGINS = { github: githubPlugin, forgejo: forgejoPlugin } as const;

/** dev, then prod with `gate`; `dev` soaks with `soak`. */
const spec = (gate: Record<string, unknown>, soak?: unknown, defaults: Record<string, unknown> = {}) =>
  asPipelineSpec({
    name: "shop",
    defaults: { op: "shop", step: { kind: "pulumi-up", stack: "{target}" }, ...defaults },
    stages: [
      { name: "dev", ...(soak ? { soak } : {}), waves: [{ name: "a", runs: [{ target: "dev" }] }] },
      { name: "prod", gate, waves: [{ name: "a", runs: [{ target: "prod" }] }] },
    ],
  } as never);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function promoteJob(forge: keyof typeof PLUGINS, s: ReturnType<typeof spec>): Promise<any> {
  const out = await generatePipeline(s, forge, {}, PLUGINS[forge] as never);
  expect(out.error).toBeUndefined();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (parseYAML(out.files!.find((f) => f.name === "shop-promote.yml")!.yaml) as any).jobs["promote-prod"];
}

/** The promote step's environment in a run, the job's token filled in. */
const inRun = (job: { steps: { env?: Record<string, string> }[] }): Record<string, string> => ({
  GITHUB_REPOSITORY: "acme/shop",
  GITHUB_SERVER_URL: "https://code.example",
  ...Object.fromEntries(Object.entries(job.steps.at(-1)!.env ?? {}).map(([k, v]) => [k, v.replace("${{ github.token }}", "t")])),
});

describe.each(["github", "forgejo"] as const)("a promote job on %s", (forge) => {
  test("a stage approved by a pull request's review can read it", async () => {
    const job = await promoteJob(forge, spec({ approval: "pr-review" }));
    expect(() => reviewSourceFromEnv(inRun(job))).not.toThrow();
    // Forgejo's runner reads no permissions.
    expect(job.permissions).toEqual(forge === "github" ? { contents: "write", "pull-requests": "read" } : undefined);
  });

  test("so can one whose rules leave the author out, in a group too", async () => {
    const quorum = [{ any: [{ count: 1, roles: ["sre"], notAuthor: true }, { count: 2 }] }];
    expect((await promoteJob(forge, spec({ quorum }))).steps.at(-1).env.GITHUB_TOKEN).toBe("${{ github.token }}");
  });

  test("a stage approved on the ledger holds no token, and could read no review", async () => {
    const job = await promoteJob(forge, spec({ approval: "ledger" }));
    expect(() => reviewSourceFromEnv(inRun(job))).toThrow("pull-requests: read");
    expect(job.steps.at(-1).env).toEqual({ CHANT_PROMOTE_RELEASE: "${{ inputs.release }}" });
    expect(job.permissions).toBeUndefined();
  });

  test("a drift soak reads the issue, and nothing of pull requests", async () => {
    const job = await promoteJob(forge, spec({}, { duration: "1h", checks: [{ name: "drift", kind: "drift" }] }));
    expect(job.steps.at(-1).env.GITHUB_TOKEN).toBe("${{ github.token }}");
    expect(job.permissions).toEqual(forge === "github" ? { contents: "write", issues: "read" } : undefined);
  });
});
