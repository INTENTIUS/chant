import { cpus, totalmem } from "node:os";
import { configDefaults, defineConfig } from "vitest/config";
import { defaultClientConditions, defaultServerConditions } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

/**
 * Per-fork heap ceiling, derived from the host rather than hardcoded so the
 * same value suits a 4-core CI runner and an 18-core workstation.
 *
 * Vitest gives every fork its own V8 heap with no ceiling by default. On
 * 2026-07-25 a runaway run put fourteen forks at ~4.6GB each (~66GB on a 64GB
 * machine); the kernel's OOM killer took out ~300 system daemons and the
 * desktop session with them. A ceiling turns that into a failed test — the
 * fork dies with a heap error naming the suite — instead of a dead machine.
 *
 * Budget half of physical memory across the widest the pool can open, so even
 * a fully saturated run commits at most ~50% of RAM. The 1.5GB floor keeps
 * headroom over the suite's real high-water mark (~1.3GB in the heaviest
 * lexicon workers, which load the 15MB azure and 11MB aws generated barrels);
 * raise it if a legitimate test starts hitting the ceiling.
 *
 * Scope: this bounds the V8 heap only. Buffers and ArrayBuffers are external
 * and still allocate freely, so this is a guard against runaway object graphs
 * (AST walks, module graphs, accumulating fixtures), not a total memory cap.
 */
const forkHeapMb = Math.max(
  1536,
  Math.min(4096, Math.floor(((totalmem() / 1024 / 1024) * 0.5) / Math.max(cpus().length, 1))),
);

/**
 * Vitest is on the 4.x line for chant #1693. Vitest 3.x gave the worker side
 * of the worker<->host RPC birpc's hardcoded 60s call timeout, so when a
 * saturated CI runner was slow to drain "onTaskUpdate" during teardown the
 * worker threw `[vitest-worker]: Timeout calling "onTaskUpdate"` after every
 * test had passed and the job went red. vitest-dev/vitest#8297 (shipped in
 * 4.0.0-beta.4) sets that timeout to -1; there is no 3.x option to raise it.
 */
/**
 * The suite is two vitest projects (chant #2817).
 *
 * `unit` is everything below, minus `*.e2e.test.ts`. Pull request CI runs it
 * as shards, and each of its tests has a time budget (`test/unit-test-budget.setup.ts`,
 * 5s by default): a test that takes longer fails with a message naming the
 * budget. One slow test sets the length of its whole shard, and every PR
 * waits on the slowest shard.
 *
 * `e2e` is every `*.e2e.test.ts` under packages/, lexicons/ and test/, the
 * top-level examples/*.e2e.test.ts corpus walkers, and the testing-harness and
 * agent-observability examples. These spawn the CLI, run tsc, build every
 * example in the corpus, boot containers, or build and release whole
 * projects. Pull requests never run them. release-suites.yml runs them on
 * main on a schedule (or when a person starts it), and its `suites` check is
 * a required ci.green phase, so `just release` only tags a commit they passed
 * (#3793). Locally `just test-e2e`. `just test` and `just check` run the unit
 * project alone.
 *
 * A test over the budget either gets faster or moves: split it into a sibling
 * `<name>.e2e.test.ts` (or rename the file, when the whole file is end to end,
 * or when it spawns the CLI or tsc, or builds projects).
 * `npx vitest run` runs both projects; `--project unit` or `--project e2e`
 * picks one.
 */
export const UNIT_INCLUDE = [
  // The top-level examples/ tree is not globbed wholesale: its fargate docker
  // e2e/volume suites need Docker and are not CI tests.
  "packages/**/*.test.ts",
  "lexicons/**/*.test.ts",
  // Repo tooling in scripts/ was covered by nothing until #1688's dogwood
  // freshness check arrived with pure comparison logic worth testing. A
  // test here must be hermetic like any other in this suite — the network
  // layer it covers is injectable for exactly that reason.
  "scripts/**/*.test.ts",
  // The alert-triage app ships colocated unit tests for its triage
  // activities. (examples/ is not globbed wholesale — fargate's docker
  // e2e/volume suites need Docker and aren't CI unit tests.)
  "examples/alert-triage/**/*.test.ts",
  // chant #4092 — the fan-out demo's step and cycle schemas. Pure validation.
  "examples/fan-out-estate/demo/schemas/*.test.ts",
  // chant #4091 - the fan-out demo's driver: one cycle in process, with fakes
  // for the forge, the bucket and chant. No container, no socket.
  "examples/fan-out-estate/demo/*.test.ts",
  // chant #4093 - the example's generated pull-request workflow, regenerated and compared.
  "examples/fan-out-estate/chant-pr-workflow.test.ts",
  // chant #2904 — the agent-observability example's build checks and its demo
  // agent's spans. No Docker, no cluster; the k3d run is in E2E_INCLUDE below.
  "examples/agent-observability/test/*.test.ts",
  "test/no-consumer-apps.test.ts",
  // chant #1996 — unit coverage for discoverCorpus() itself: a
  // lexicons/*/examples/* fixture's own declared lexicons, not just the
  // directory it lives under. No build, just what the corpus entries came
  // back as.
  "examples/differential-corpus.test.ts",
  // chant #2347 — the adversarial corpus entry's own test: which of its
  // files fold, which fall back, and which of those the taint fixpoint
  // moved. The fold differential (E2E_INCLUDE) builds the same entry and
  // compares bytes; it cannot say which file did what, which for this entry
  // is the whole claim.
  "examples/fold-adversarial/*.test.ts",
  // chant #1074 — the k8s API client boundary gate: nothing on the build
  // path may statically import (or, when built for real, load) the
  // optional Kubernetes client package. No Docker, no cluster.
  "examples/k8s-client-boundary.test.ts",
  "examples/readme-counts.test.ts",
  // chant #4215 — the example gates' static checks: the allowlist and the
  // contributing page against examples/, and the fold lists against the corpus.
  // Reads files only; the builds stay in the e2e gates.
  "examples/static-gates.test.ts",
  // chant #1224 — the testing-harness worked example's survival fixture. It
  // is gated on the env vars the outer suite sets and skips cleanly in a
  // plain run. The worked example itself is in E2E_INCLUDE below.
  "examples/testing-harness-aws/fixtures/failing-suite.test.ts",
  // chant #1419 — unit tests for the missing-artifacts guard below.
  "test/lexicon-artifacts.test.ts",
  // chant #2404 — the behaviour coverage page against the contributed rows.
  "test/behaviour-coverage.test.ts",
  // chant #2657 — the chant and hud boundary (ws-052): the owner roster in
  // docs/data/boundary.yaml against the code's closed lists. Reads source
  // only. Its sibling, the no-listener guard, scans every source file and is
  // test/no-listener.e2e.test.ts; chant.yml's check job runs both by path.
  "test/boundary-roster.test.ts",
  // chant #2555, ws-064: reference/decision-kind.mdx states the decision
  // kind's keys, states and ranks as docs/design/decisions/decision.kind.mjs
  // has them. Reads source only.
  "test/decision-kind-doc.test.ts",
  // chant #2817 — the per-test budget's own value and message. The run that
  // shows a slow test failing on it is test/unit-test-budget.e2e.test.ts.
  "test/unit-test-budget.test.ts",
  // chant #2915 — the smoke Dockerfiles pack every workspace dependency of
  // the tarballs they pack. Reads the Dockerfiles and package.json files only.
  "test/smoke-tarball-deps.test.ts",
  // One rule for every generated job that runs a pull request's code: no kept
  // checkout token, no write scope, no forge token in a step. YAML in memory only.
  "test/change-code-jobs.test.ts",
  // chant #4328 — no job that runs a pull request's code holds a forge token
  // or the runner key, over the github, forgejo and gitlab generators at once.
  // Generates YAML in memory only.
  "test/pr-pipeline-secrets.test.ts",
  // Only the applying job of a generated pipeline can read what starts an op runtime's machine, on each forge and delivery.
  "test/start-credential-jobs.test.ts",
  // chant #5118 — the pull request preset's bar, scored over the labelled
  // findings in test/pr-preset-replay/corpus.json. Reads that file only; the
  // replay that reruns chant over the saved corpus is its e2e sibling.
  "test/pr-preset-replay/bar.test.ts",
];

/**
 * The end-to-end files: out of the pull request shards. `just test-e2e` runs
 * them locally, and release-suites.yml runs them on main before a release can
 * tag the commit (its `suites` check is a required ci.green phase).
 */
export const E2E_INCLUDE = [
  "packages/**/*.e2e.test.ts",
  "lexicons/**/*.e2e.test.ts",
  // Under test/: the level-0 goldens (#2526, the real CLI over example
  // copies), the reference workspace (#2543, its members' build, lint and
  // test), the no-egress guard (#1984, `chant build` and `chant lint` over
  // the corpus) and the no-listener guard (#2657).
  "test/**/*.e2e.test.ts",
  // The corpus walkers, each building every directory discoverCorpus()
  // (examples/differential-corpus.ts) finds: the cross-lexicon examples
  // (examples.e2e.test.ts), the fold-vs-run differential (#1025, also
  // `just fold-differential`), what foldProject() needs (#2422), the JSON
  // entity-boundary differential (#1045), the sandboxed-run differential
  // (#1045, also `just sandbox-differential`), the sandbox execution
  // boundary (#1093) and the root-examples build-and-lint gate (#2249). No
  // Docker, no network. A plain glob, so fargate's deeper Docker suites
  // stay out.
  "examples/*.e2e.test.ts",
  // chant #1224 — the testing-harness worked example. Gated on
  // CHANT_HARNESS_E2E and skips cleanly in a plain run; Docker and Floci come
  // into play only via `just testing-harness-e2e`.
  "examples/testing-harness-aws/harness.e2e.test.ts",
  // chant #2904 — the agent-observability stack on k3d. Skips cleanly without
  // Docker, k3d and kubectl, which CI does not install.
  "examples/agent-observability/test/*.e2e.test.ts",
];

export default defineConfig({
  plugins: [tsconfigPaths({ ignoreConfigErrors: true })],
  // The packages' `exports` name `src/*.ts` under `@intentius/chant-source`, a
  // condition no tool sets by default, so only this repository resolves source
  // (#5130 left `development` on src/, which an installed package lacks).
  // The names Vite adds on its own come after it.
  resolve: { conditions: ["@intentius/chant-source", ...defaultClientConditions] },
  ssr: { resolve: { conditions: ["@intentius/chant-source", ...defaultServerConditions] } },
  test: {
    // chant #1419 — a fresh clone has no lexicon src/generated/ or
    // dist/meta.json, and lexicon tests fail against their absence with
    // module-not-found and plain assertion errors. `just test` builds them
    // first (_ensure-gen); a direct `npx vitest run` gets one failure here
    // naming the lexicons and the command instead. The check is a few
    // hundred stat calls (~10ms); generation itself is ~55s cold, too slow
    // to run implicitly.
    // chant #2864: each run gets its own TMPDIR, removed when the run ends,
    // so tsx's cache and leftover temp directories stay bounded.
    globalSetup: ["test/lexicon-artifacts.setup.ts", "test/per-run-tmpdir.setup.ts"],
    environment: "node",
    // Vitest 4 moved the per-worker node flags from poolOptions.forks.execArgv
    // to this top-level key; the default pool is still forks.
    execArgv: [`--max-old-space-size=${forkHeapMb}`],
    // 20s rather than the 5s default. The heaviest tests here do real work on
    // disk — build.test.ts's discovery, the CLI end-to-end cases — and sharing
    // a machine with the rest of the fork pool they have been seen past 5s
    // while still making progress. 20s absorbs that without masking a
    // genuinely hung test for long.
    testTimeout: 20_000,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: UNIT_INCLUDE,
          // The build fixtures under cli/commands/__fixtures__ hold a test file the build must skip (#4794); it is not a test.
          exclude: [...configDefaults.exclude, "**/*.e2e.test.ts", "packages/core/src/cli/commands/__fixtures__/**"],
          // The per-test budget (chant #2817). CHANT_UNIT_TEST_BUDGET_MS
          // overrides the 5s default; 0 turns it off, for a debugger. The
          // named slow git/signing files in packages/core get 15s (#4472,
          // SLOW_UNIT_TEST_FILES in test/unit-test-budget.ts).
          // The AWS isolation setup (chant #3958) keeps the developer's
          // ~/.aws and AWS_* credentials away from the read transport's
          // credential chain.
          setupFiles: ["test/unit-test-budget.setup.ts", "test/aws-credential-isolation.setup.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "e2e",
          include: E2E_INCLUDE,
        },
      },
    ],
  },
});
