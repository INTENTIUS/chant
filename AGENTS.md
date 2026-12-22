# For agents

Working in the INTENTIUS workspace, `../agents/shared.md` applies too. This file adds what is particular to chant.

## Setup and gate

- A fresh worktree needs `npm ci --ignore-scripts`, then `just _ensure-gen`. vitest fails fast with a message if the generated artifacts are missing.
- `just check` is the full suite (build, repo-wide typecheck, lint, unit tests, lexicon contract). The merge queue runs it. Locally, run the tests for what you changed; `../agents/shared.md` says when one full run is worth it. The core typecheck is slow: give it a 600s timeout.
- `npx tsx scripts/typecheck.ts` checks against `scripts/typecheck-baseline.json`. The baseline may only shrink.
- Docs changes also run `just docs-check`.
- Some tests write to the real git directory when run from a worktree. Use temp repos in tests, and check the main checkout's `git status` before and after.

## Merging

main takes changes through the merge queue (`ci.green.mergeQueue` in `chant.workspace.json`). Queue with `gh pr merge <n> --auto --squash` and stop.

Stacked pull requests: queue the base first. GitHub retargets the child to main when the base's branch is deleted after merge.

## Conflicts

Parallel branches collide in barrels, the audit catalog, generated docs pages and rules-count lines. Keep both sides, then regenerate: `npm run generate:fold-coverage`, and the audit rules page through the docs member's generator in `chant.workspace.json`.

## Generated workflows

`chant.yml`, `chant-ci-green.yml`, `chant-merge-queue.yml` and `chant-pull-request.yml` are written by `chant ci workflow` from `ci.green`. With `ci.green.mergeQueue.only` the suite runs once per change, in the merge queue: a pull request reports `check`, `test` and `typecheck` as skipped jobs, and main runs nothing on push but the tick. Edit `chant.workspace.json` and regenerate with the command in the files' first line. Never hand-edit them.

## Releases

`just release` dispatches `.github/workflows/publish.yml`, the release train generated from `release/chant.config.ts` (regenerate it with `chant release workflow` in `release/`; never hand-edit it). The train cuts every package that changed since its last release at the newest green main commit and publishes it core first. Agents do not run `just release`, `chant workspace train cut --yes` or `train publish`.
