/**
 * chant #1984 — the enumerated set of modules that may reach the network, and
 * the scanner that keeps the enumeration honest.
 *
 * The problem this module exists to solve is drift. A prose audit of "what
 * does chant talk to" answers the question once and is wrong after the next
 * PR that adds a `fetch`. So the catalogue is not prose: it is
 * {@link EGRESS_CATALOGUE}, checked from three sides by
 * `test/no-egress.e2e.test.ts`.
 *
 *  1. **Closure.** {@link scanEgressSites} walks `packages/`, `lexicons/`,
 *     `scripts/` and `ops/` for modules that name a network primitive. Every
 *     file it finds must be in the catalogue and every catalogue entry must
 *     still be found, so an added `fetch` fails CI and a removed one fails CI
 *     too — the list can neither grow silently nor rot.
 *  2. **Accuracy.** Each entry declares which primitives it reaches for, and
 *     the scan must agree. An entry that says `fetch` and has quietly moved to
 *     a raw socket fails.
 *  3. **Publication.** {@link renderEgressCatalogueBlock} renders the docs
 *     table, and the committed page must match byte for byte. The page cannot
 *     drift from the catalogue because it is generated from it
 *     (`scripts/generate-egress-catalogue.ts`).
 *
 * What the catalogue rows are: modules that call a network primitive
 * *directly*. Indirection is deliberately not a row — `chant vendor` and every
 * lexicon's `spec/fetch.ts` reach the network through
 * `packages/core/src/codegen/fetch.ts`, which is the row, and the callers are
 * named in that row's reason. Rows-are-primitives is what makes the set
 * mechanically closed; a transitive-callers list would be a second thing to
 * maintain by hand, which is the failure mode this file exists to avoid.
 *
 * Same shape as `examples/fold-coverage.ts` (chant #1062): one render
 * function, one guard test asserting the committed doc matches it, and one
 * script that rewrites the doc on purpose.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";

// ── Phases ───────────────────────────────────────────────────────────────────

/**
 * Which chant phase reaches a catalogued module. The phase, not the file, is
 * what an adopter asking "can I run this air-gapped" actually needs.
 */
export type EgressPhaseId = "apply" | "emulator" | "codegen" | "include" | "template" | "upgrade" | "provenance" | "org" | "import" | "ci" | "audit" | "maintenance";

export interface EgressPhase {
  id: EgressPhaseId;
  /** Heading used for this phase's section in the generated docs table. */
  label: string;
  /** What reaches it, and why that is not a hidden dependency. */
  summary: string;
}

export const EGRESS_PHASES: readonly EgressPhase[] = [
  {
    id: "apply",
    label: "Reading and changing an estate",
    summary:
      "`chant lifecycle diff --live`, `plan`, `snapshot`, `apply`, `converge`, `chant search --live`, `chant import --live`, `chant workspace graph --live`, `chant workspace check --live`, `chant run` and every component verb talk to the substrate they manage. The two workspace commands do it through each member's own `chant graph --live`, so they reach what that member's lexicon reaches, and they are the only workspace commands that reach an account (`chant workspace check` without `--live` reads files only; `chant workspace graph` also fetches the pinned revision of a `repo` member, listed under its own heading). This is the provider API, not a chant service — the same endpoint a console session or an SDK call would use, with the same credentials.",
  },
  {
    id: "emulator",
    label: "Local emulators",
    summary:
      "`chant emulator up` pulls a container image and then polls the container it just started on localhost. The poll is loopback traffic; the image pull is the container runtime's, and is the only egress in the phase.",
  },
  {
    id: "codegen",
    label: "Code generation",
    summary:
      "`chant dev generate`, `chant dev pinned-upgrade` and `chant vendor` fetch upstream schemas. Every lexicon's `spec/fetch.ts` runs here and nowhere else: the generated types and the committed spec snapshot are what a build reads, so a machine that never runs codegen never needs the endpoints below. `chant dev pinned-upgrade` is the one command here that queries `api.github.com`, and it is a lexicon-maintainer command — it moves a pin in a lexicon's own source, and nothing on an adopter's build, lint or apply path calls it.",
  },
  {
    id: "include",
    label: "Including a pinned URL in a build",
    summary:
      "A `k8sInclude` whose `source` is an `http(s)` URL is fetched by `chant build` the first time the build sees its digest. The bytes must match the declared `sha256` digest. They are cached under it in `~/.chant/includes/` (moved by `CHANT_INCLUDE_CACHE_ROOT`). Every later build reads the cache and reaches nothing. A project with no URL include, or with its includes already cached, builds offline.",
  },
  {
    id: "template",
    label: "Starting a project from a template",
    summary:
      "`chant init --from <repo>@<ref>` fetches one commit of a template repository, and nothing else in `chant init` reaches a network. `chant init --template <name>` renders a lexicon's templates from the installed package and reaches nothing, and `chant init --from <dir>` copies a template directory already on disk and reaches nothing (#2647). The fetch is a `git` child process, so it is listed below as a shell-out rather than as a module.",
  },
  {
    id: "upgrade",
    label: "Upgrading a project from its template",
    summary:
      "`chant workspace upgrade <scope>` fetches the target version of a git template, and the commit the scope was made from, to rebuild the merge base. Everything after the fetch runs offline in a local worktree. A vendor scope is read from its source as `chant vendor pull` reads it, and a scope made from a directory reads the `--to` directory from disk and reaches nothing. The `proposeWorkspaceUpgrade` activity stages the same upgrade, then pushes a proposal branch and opens or edits a pull request. `chant workspace adopt-lineage` and `chant workspace hash-index` list a template's tags and fetch the versions they compare, and `chant workspace versions --available` lists the tags of each git template. Every step is a `git` or `gh` child process, listed below as shell-outs.",
  },
  {
    id: "provenance",
    label: "Following a squash merge",
    summary:
      "`chant workspace graph --intent`, `graph --intent --record` and `chant workspace runs` read git history locally and reach nothing, unless `--follow-squash` is given. Then a squash commit's pull request head is fetched from `origin` when the clone lacks it, once per pull request, into `refs/chant/pull/<n>/head` where later reads find it (#3035). Its row is in the shell-out table below, since git does the fetching.",
  },
  {
    id: "org",
    label: "Reading another repository's workspace",
    summary:
      "`chant workspace graph` on a workspace with members of kind `repo` fetches each one's pinned revision from the URL it names, into the user's cache directory, and runs that repository's own `chant workspace graph` there (#3168). A revision already in the cache is not fetched again, and a URL that is a local path or a local bare repository reaches nothing. `chant workspace check` never fetches: `--forge-repos` reads the forge's repository list from a file a warden writes. The fetch is a `git` child process, listed below as a shell-out.",
  },
  {
    id: "import",
    label: "Importing structure from another tool",
    summary:
      "`chant workspace init --from tfc` and `--from spacelift` read the organization or account the user names, with the token the user supplies, and only read: GET requests to the Terraform Cloud API and one GraphQL query to Spacelift. `--input <export.json>` reads an exported file instead and reaches nothing, and `--from backstage` reads `catalog-info.yaml` files on disk (#3178).",
  },
  {
    id: "audit",
    label: "Auditing a remote repository",
    summary:
      "`chant audit <url>` reads someone else's repository over a git host's API. Auditing a local path reaches nothing.",
  },
  {
    id: "ci",
    label: "Tagging the commits that passed CI",
    summary:
      "`chant ci tick` reads each recent commit's check runs from the forge, then fetches the branch and the `ci/*` tags from `origin` and pushes the tags it makes (#3573). It runs in the generated CI file, not on a developer's path. `chant ci last-green` and `chant ci list` read local tags only and reach nothing, except that `chant ci list --forge github` reads the check runs of the commits that have no tag. A tick from chant runs (#4044) asks the forge for nothing and fetches `chant/lifecycle` instead.",
  },
  {
    id: "maintenance",
    label: "Repository maintenance",
    summary:
      "Freshness checks that run in this repository's own CI, against `api.github.com`. Nothing here sits on a path an adopter runs — no CLI command reaches these modules.",
  },
];

// ── Phases with no egress at all ─────────────────────────────────────────────

export interface OfflinePhase {
  /** The command, as a reader would type it. */
  command: string;
  /** What it does without a network. */
  note: string;
  /**
   * Whether `test/no-egress.e2e.test.ts` drives this command over the corpus with
   * the network primitives replaced by throwing stubs. A `false` here is a
   * claim from the static scan alone and says so in the generated page.
   */
  guarded: boolean;
}

/**
 * The offline half. Every entry with `guarded: true` is executed by
 * `test/no-egress.e2e.test.ts` against a real corpus project, with
 * `net.Socket.prototype.connect` and `globalThis.fetch` replaced by throwing
 * stubs — so the claim is tested, not asserted.
 */
export const OFFLINE_PHASES: readonly OfflinePhase[] = [
  {
    command: "chant build",
    note: "Discovery, evaluation and serialization. No network in process, except a `k8sInclude` URL whose digest is not yet cached (see above). One declaration puts a network-reaching child on this path — `HelmRender` with a `repo`, which renders the chart at synthesis time; see the shell-outs below.",
    guarded: true,
  },
  {
    command: "chant build --fold",
    note: "The same, with modules reduced to values instead of executed. No network in process.",
    guarded: true,
  },
  {
    command: "chant build --sandbox",
    note: "Project code is evaluated in a child process instead. Neither process reaches the network.",
    guarded: true,
  },
  {
    command: "chant lint",
    note: "Declarative rules and post-synth checks, over the built documents. No network in process.",
    guarded: true,
  },
  {
    command: "chant scenario check",
    note: "Scenarios are evaluated against a fixture snapshot, which is what replaces the live read. A scenario whose `given` is `snapshot(env)` rather than a file first runs `git fetch` for the lifecycle branch — see the shell-outs below.",
    guarded: true,
  },
  {
    command: "chant search",
    note: "Answers from the declared graph. `--live` and `--at` are the flags that read an estate, and they land in the apply phase above.",
    guarded: true,
  },
  {
    command: "chant graph, describe, list",
    note: "Projections of the same built graph. `--live` again is the opt-in.",
    guarded: false,
  },
];

// ── Shell-outs on the offline paths ──────────────────────────────────────────

export interface ShellOut {
  /** What was spawned — a binary for `spawn`/`exec`, a module for `fork`. */
  binary: string;
  /** Which offline command spawns it. */
  from: string;
  /** What it is for, and whether it can reach a network. */
  note: string;
  /**
   * Whether this spawn happens on every run of the phase.
   *
   * A conditional shell-out depends on something outside the repository — the
   * binary being on `PATH`, a warm cache, a project declaring the feature that
   * needs it — so the guard permits it without requiring it. Marking it here
   * rather than leaving it implicit is what keeps the guard's outcome the same
   * on a runner that has the tool and one that does not: the unconditional
   * entries are the ones the guard insists it observed, so it can still never
   * pass vacuously.
   */
  conditional?: true;
  /** Whether the spawned process can itself reach a network. */
  reachesNetwork: boolean;
}

/**
 * The child processes the offline phases spawn. A guard that intercepts
 * in-process primitives says nothing about a child, so these are enumerated
 * rather than covered — the acceptance criterion in #1984 is that the test
 * names them rather than implying total coverage.
 *
 * `test/no-egress.e2e.test.ts` records every spawn the guarded phases make and
 * fails on a binary that is not listed here, so this list is closed the same
 * way the catalogue is.
 */
export const OFFLINE_SHELL_OUTS: readonly ShellOut[] = [
  {
    binary: "git",
    from: "chant lint",
    note: "`git check-ignore --stdin`, to drop ignored paths from the file scan. Local repository read; no remote.",
    reachesNetwork: false,
  },
  {
    binary: "child.mjs",
    from: "chant build --sandbox, chant lint --sandbox",
    note: "The esbuild-bundled sandbox child, forked under `process.execPath` with `--permission` and a closed environment (`PATH`, plus `CHANT_ENV` for the config child). Node's Permission Model has no network flag, so the child is bounded by what the bundle contains rather than by a kernel gate — see [Sandboxed Execution](/chant/architecture/sandbox/).",
    reachesNetwork: false,
  },
  {
    binary: "git",
    from: "chant scenario check",
    note: "`git remote` then `git fetch <remote> chant/lifecycle`, and only when a scenario's `given` is `snapshot(env)` rather than a fixture file. This one does reach the configured git remote — the same remote the repository is already cloned from.",
    conditional: true,
    reachesNetwork: true,
  },
  // This guard's first finding, fixed as chant #2035: the unpinned render
  // cache now honours `CHANT_HELM_RENDER_ROOT` (the same root as the pinned
  // render store), so a hermetic build can be handed a pre-rendered chart,
  // and the differential corpus no longer builds the network-reaching
  // fixture the helm lexicon's own example suite always skipped. The
  // shell-out itself remains: a consumer project declaring a repo-fetching
  // `HelmRender` still renders on first synth.
  {
    binary: "helm",
    from: "chant build, on a project declaring HelmRender",
    note: "`helm version`, then `helm template <name> <chart> --include-crds [--repo <url> --version <v>]`. A `HelmRender` composite resolves at synthesis time, so a project that declares one puts a chart render on its build path. With `repo` set, helm fetches the chart from that repository — **this is the one build-path shell-out that reaches a network**, on first synth only: the rendered manifests are cached under the render root (`CHANT_HELM_RENDER_ROOT`, default `~/.chant/helm-renders/`) and every later build reads the cache. A project declaring no `HelmRender` never spawns it.",
    conditional: true,
    reachesNetwork: true,
  },
];

// ── Shell-outs that reach the network on purpose ─────────────────────────────

export interface NetworkShellOut {
  /** The binary spawned. */
  binary: string;
  /** Its subcommand, which the module must pass as a literal argument. */
  subcommand: string;
  /** The command a reader types. */
  command: string;
  /** The module that spawns it, repo-relative with forward slashes. */
  file: string;
  phase: EgressPhaseId;
  destination: string;
  why: string;
}

/**
 * Child processes that a command spawns in order to reach a network. The scan
 * below finds in-process primitives only, so these are listed by hand, and
 * `test/no-egress.e2e.test.ts` checks that each module still spawns what its
 * entry says.
 */
export const NETWORK_SHELL_OUTS: readonly NetworkShellOut[] = [
  {
    binary: "git",
    subcommand: "fetch",
    command: "chant ci tick",
    file: "packages/core/src/workspace/ci-green.ts",
    phase: "ci",
    destination: "the repository's `origin` remote",
    why: "`git fetch --no-tags --prune origin +refs/heads/<branch>:refs/remotes/origin/<branch> +refs/tags/ci/*:refs/tags/ci/*` brings the branch and the ci tags, pruning a ci tag deleted on the remote by hand, so the tick judges what the remote holds (#3573). Credentials are git's own, and `GIT_TERMINAL_PROMPT=0` stops it asking for any.",
  },
  {
    binary: "git",
    subcommand: "push",
    command: "chant ci tick",
    file: "packages/core/src/workspace/ci-green.ts",
    phase: "ci",
    destination: "the repository's `origin` remote",
    why: "`git push origin refs/tags/ci/green/<sha> ...` pushes the tags the tick made, never forced, so a tag that already exists there is refused rather than moved (#3573).",
  },
  {
    binary: "git",
    subcommand: "fetch",
    command: "chant ci tick --source runs, or with ci.green.source set to runs",
    file: "packages/core/src/lifecycle/git.ts",
    phase: "ci",
    destination: "the repository's `origin` remote, or its first remote when there is no `origin`",
    why: "`git fetch <remote> chant/lifecycle:chant/lifecycle`, never forced, brings the run ledger whose signed Op runs the tick judges (#4044). A local branch ahead of the remote is kept, and one that has diverged stops the tick.",
  },
  {
    binary: "git",
    subcommand: "fetch",
    command: "chant workspace graph --intent --follow-squash, chant workspace graph --intent --record --follow-squash and chant workspace runs --follow-squash",
    file: "packages/core/src/workspace/squash.ts",
    phase: "provenance",
    destination: "the clone's `origin` remote, GitHub or Forgejo, which keeps each pull request's head at `refs/pull/<n>/head`. A local repository reaches nothing",
    why: "`git fetch --no-tags origin +refs/pull/<n>/head:refs/chant/pull/<n>/head` for each squash whose pull request head the clone lacks, in one fetch, so the walk can read the pull request's original commits (#3035). Credentials are git's own, `GIT_TERMINAL_PROMPT=0` stops it asking for any, and the fetch times out after a minute. Without `--follow-squash` it never runs.",
  },
  {
    binary: "git",
    subcommand: "fetch",
    command: "chant workspace graph and chant workspace train, for a member of kind repo",
    file: "packages/core/src/workspace/repo-ref.ts",
    phase: "org",
    destination: "the URL the repo member names, a forge or any git remote. A local path reaches nothing",
    why: "`git fetch origin <rev>` into a clone in the user's cache directory, and a fetch of every branch and tag when the server refuses a commit by id, so the member's pinned revision can be read through that repository's own `chant workspace graph` (#3168). Only when the cache lacks the revision. `chant workspace train` also runs `git fetch --no-tags origin +refs/heads/chant/lifecycle:refs/heads/chant/lifecycle` into the same clone on every read, so that repository's own `chant release list` reads its releases there (#5119). Credentials are git's own, `GIT_TERMINAL_PROMPT=0` stops it asking for any, and each fetch times out after two minutes.",
  },
  {
    binary: "git",
    subcommand: "fetch",
    command: "chant init --from <repo>@<ref>",
    file: "packages/core/src/workspace/lineage-init.ts",
    phase: "template",
    destination: "the repository named in `--from`: a git URL, `git@host:path`, or `https://github.com/<owner>/<name>.git` for `owner/name`. A local path reaches nothing",
    why: "`git fetch --depth 1 <repo> <ref>` into a scratch repository that is deleted afterwards. The commit and tree it resolves are the content address the lineage lock records (#2540). Credentials are git's own, and `GIT_TERMINAL_PROMPT=0` stops it asking for any.",
  },
  {
    binary: "git",
    subcommand: "fetch",
    command: "chant workspace upgrade <scope>",
    file: "packages/core/src/workspace/lineage-upgrade.ts",
    phase: "upgrade",
    destination: "the template repository the lineage lock records for the scope (`source.url`), or the one `--source` names when the upgrade moves the scope to another template. A local repository reaches nothing",
    why: "`git fetch --depth 1 <url> <ref>` for the target version, then `git fetch --depth 1 <url> <commit>` for the commit the scope was made from, into a scratch repository deleted afterwards. The second fetch rebuilds the merge base, always from the scope's recorded source; when a server refuses it, the upgrade goes on without a base for edited files. Credentials are git's own, and `GIT_TERMINAL_PROMPT=0` stops it asking for any (#2550, #2551).",
  },
  {
    binary: "git",
    subcommand: "ls-remote",
    command: "chant workspace adopt-lineage --from <repo>, chant workspace hash-index --from <repo> and chant workspace versions --available",
    file: "packages/core/src/workspace/lineage-hash-index.ts",
    phase: "upgrade",
    destination: "the template repository named in `--from`, or for `versions --available` the one each family's lock records. A local repository reaches nothing",
    why: "`git ls-remote --tags <url>` lists the template's tags and the commit each names, so a cached hash index is reused only for tags that still name the same commit, and `versions` can say how many versions are newer than each lock (#2551).",
  },
  {
    binary: "git",
    subcommand: "fetch",
    command: "chant workspace adopt-lineage --from <repo> and chant workspace hash-index --from <repo>",
    file: "packages/core/src/workspace/lineage-hash-index.ts",
    phase: "upgrade",
    destination: "the template repository named in `--from`. A local repository reaches nothing",
    why: "`git fetch --depth 1 --no-tags <url> refs/tags/<tag>...` for the version tags the index has to compute, or `git fetch --depth 1 <url> <ref>` for the one ref `--from <repo>@<ref>` names, then a cached winner's tag again to re-check it, into a scratch repository deleted afterwards. Credentials are git's own, and `GIT_TERMINAL_PROMPT=0` stops it asking for any (#2551).",
  },
  {
    binary: "git",
    subcommand: "push",
    command: "an Op step running the proposeWorkspaceUpgrade activity, in branch or pull-request mode",
    file: "packages/core/src/op/activities/propose-upgrade.ts",
    phase: "upgrade",
    destination: "the repository's own remote (`origin` unless the step names another)",
    why: "`git push --force <remote> <commit>:refs/heads/<branch>`, only for the proposal branch (default `chant/upgrade/<scope>`). The activity refuses the default branch, the base branch and the checked-out branch (#2550).",
  },
  {
    binary: "aws",
    subcommand: "s3",
    command: "chant components pr-plan --report-url s3://..., chant components pr-apply --report-url s3://..., chant ci run --report-url s3://... and chant ci runs --report-url s3://...",
    file: "packages/core/src/pr-report-url.ts",
    phase: "ci",
    destination: "the S3 bucket `--report-url` names, at the endpoint and region the AWS CLI reads from the job's environment",
    why: "`aws s3 cp - s3://<bucket>/<prefix>/<pr>/<commit>/<file>` copies the stage's report, its change set and, with `--events-json`, its run events, the events again as each wave and component settles, so a reader outside CI can fetch them (#4007). Credentials are the CLI's own; chant passes none and prints none. `chant ci run` also keeps `<prefix>/runs/index.json`, the index of the runner's jobs (#4098): `aws s3 cp s3://<bucket>/<prefix>/runs/index.json -` reads it and `aws s3 cp -` writes it back after each job, and `chant ci runs` reads it. A `file://` URL reaches nothing, and without `--report-url` it never runs.",
  },
  {
    binary: "docker",
    subcommand: "run",
    command: "npm run generate in lexicons/sql after a ClickHouse pin move, or with --force",
    file: "lexicons/sql/src/core/container.ts",
    phase: "codegen",
    destination: "the container registry, for `clickhouse/clickhouse-server` at the pinned tag and digest when the image is not already local",
    why: "`docker run` starts the pinned server on a random loopback port so generation can read its catalog, and the container is removed afterwards. The pull is the only egress; the catalog read itself is loopback.",
  },
  {
    binary: "gh",
    subcommand: "pr",
    command: "an Op step running the proposeWorkspaceUpgrade activity, in pull-request mode",
    file: "packages/core/src/op/activities/propose-upgrade.ts",
    phase: "upgrade",
    destination: "the forge that hosts the remote, through the GitHub CLI and its own credentials",
    why: "`gh pr list` to find the scope's open pull request, then `gh pr create` or `gh pr edit` with the staged summary and the patch digest (#2550). On a Forgejo or GitLab job the same calls go over REST through `pr-forge.ts` instead (#3798).",
  },
  {
    binary: "grype",
    subcommand: "db",
    command: "chant release publish --yes, when the publish scans (release.scan or the supply-chain group)",
    file: "packages/core/src/lifecycle/publish-scan.ts",
    phase: "apply",
    destination: "grype's vulnerability database server",
    why: "The scan before the stage runs `grype sbom:<file> -o json` on each SBOM, and grype downloads its database on first use and when its copy is stale; `grype db status -o json` then reads the database's version for the publish record. With `release.scan.db` set, grype reads the database in that directory and downloads nothing. Update checks are turned off, and syft, which makes an image's SBOM from its local archive, reaches nothing.",
  },
  {
    binary: "trivy",
    subcommand: "sbom",
    command: "chant release publish --yes, when the publish scans with vulnPolicy.scanner: \"trivy\"",
    file: "packages/core/src/lifecycle/publish-scan.ts",
    phase: "apply",
    destination: "trivy's vulnerability database registry",
    why: "`trivy sbom --format json <file>` downloads trivy's database on first use. With `release.scan.db` set it runs with `--cache-dir <db> --skip-db-update` and downloads nothing.",
  },
];

// ── The catalogue ────────────────────────────────────────────────────────────

/**
 * A network primitive, as {@link scanEgressSites} labels it. `node:*` means a
 * client-side symbol from that builtin — `createServer` is not one, which is
 * why an in-process fake server is not a catalogue entry.
 */
export type EgressPrimitive =
  | "fetch"
  | "node:http"
  | "node:https"
  | "node:net"
  | "node:tls"
  | "node:dns"
  | "http-client-package"
  /** A database driver that opens its own sockets (`pg`). */
  | "database-client-package"
  /** A provider's SDK that makes its own requests to that provider's API (`e2b`). */
  | "sdk-client-package";

export interface EgressSite {
  /** Repo-relative path, forward slashes. */
  file: string;
  /** Primitives this module reaches for. Must equal what the scanner finds. */
  primitives: readonly EgressPrimitive[];
  phase: EgressPhaseId;
  /** Where it dials. */
  destination: string;
  /** Why this egress exists, in one sentence. */
  why: string;
}

/**
 * Every module in `packages/`, `lexicons/`, `scripts/` and `ops/` that calls a
 * network primitive directly.
 *
 * Adding a row is the deliberate, reviewed act #1984 asks for. Adding a fetch
 * without a row fails `test/no-egress.e2e.test.ts`.
 */
export const EGRESS_CATALOGUE: readonly EgressSite[] = [
  // ── import ─────────────────────────────────────────────────────────────────
  {
    file: "packages/core/src/workspace/import-fetch.ts",
    primitives: ["fetch"],
    phase: "import",
    destination: "the Terraform Cloud (or Terraform Enterprise) API for the named organization, or the Spacelift GraphQL endpoint the user passes",
    why: "`chant workspace init --from tfc|spacelift` reads workspaces, projects, variables keys, run triggers and policy sets (or stacks, dependencies and policies) with the user's token; read-only, and the transport is injectable so a test never opens a connection (#3178).",
  },
  // ── apply ──────────────────────────────────────────────────────────────────
  {
    file: "packages/core/src/components/verbs/cloud-executor.ts",
    primitives: ["node:net"],
    phase: "apply",
    destination: "a declared cluster member's bolt port",
    why: "The agnostic `wait-cluster-healthy` verb probes each member's port to decide quorum; injectable, so a test never opens a socket.",
  },
  {
    file: "packages/core/src/components/verbs/wait-verify.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the endpoint a component declares",
    why: "`wait-endpoint` and `health-gate` poll the deployed thing they were pointed at; the fetcher is injectable for the same reason.",
  },
  {
    file: "lexicons/aws/src/api/read-client.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "AWS Cloud Control and CloudFormation, or `AWS_ENDPOINT_URL`",
    why: "The aws lexicon's read transport, signed with SigV4 and retargetable at a local emulator; there is no AWS SDK in the tree.",
  },
  {
    file: "lexicons/aws/src/api/credential-chain.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the AWS IAM Identity Center portal (`portal.sso.<region>.amazonaws.com`) and SSO OIDC (`oidc.<region>.amazonaws.com`)",
    why: "`chant lifecycle whoami` resolves an SSO profile as the AWS CLI does (#3954): it refreshes an expired cached session token through OIDC when it can, then trades the token for role credentials. A `credential_process` profile runs the configured command, which may reach whatever it reaches.",
  },
  {
    file: "lexicons/aws/src/health.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Route 53 (GetHealthCheckStatus) and ECS (DescribeServices), or `AWS_ENDPOINT_URL`",
    why: "`chant lifecycle health` (#4177) reads whether a declared health check passes and a service runs its desired count, signed with SigV4.",
  },
  {
    file: "lexicons/aws/src/ecs-tasks.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "ECS (DescribeServices, ListTasks and DescribeTasks), or `AWS_ENDPOINT_URL`",
    why: "`chant graph --live` on an aws project reads each declared ECS service's tasks as runtime nodes owned by the service (#5448), signed with SigV4. Read only, and capped per service.",
  },
  {
    file: "lexicons/aws/src/op/activities/aws-apply.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "AWS Cloud Control, or `AWS_ENDPOINT_URL`",
    why: "`awsApply` writes the change set the plan produced, over the same transport the read client uses.",
  },
  {
    file: "packages/core/src/cloud-lister/transport.ts",
    primitives: ["node:http", "node:https"],
    phase: "apply",
    destination: "AWS Cloud Control, Azure Resource Graph, GCP Cloud Asset Inventory or a Kubernetes API server, or the `--endpoint` a run names",
    why: "`chant index` (#4532) lists one scope through its inventory API. The transport sends only the five allowlisted reads, and pins every call to the run's endpoint when it names one.",
  },
  {
    file: "packages/core/src/lifecycle/snapshot-store-s3.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the bucket the `s3` index store names: the configured `endpoint` (`snapshots.endpoint` or `CHANT_SNAPSHOT_S3_ENDPOINT`, an emulator or MinIO) when there is one, else `s3.<region>.amazonaws.com`",
    why: "Only a project whose `snapshots` store is `s3` (#4519) reaches it, when a snapshot or an index version is written, read or listed. Requests are signed with SigV4 by hand, with no AWS SDK. Against an endpoint the store refuses unless credentials are explicit (`snapshots.credentials` or `CHANT_SNAPSHOT_S3_*`) and never reads the default AWS chain, so an emulator run cannot sign with a real account's keys. The default `git-ref` store and the `local` and `none` stores open no connection.",
  },
  {
    file: "packages/core/src/lifecycle/snapshot-store.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the `s3` store's bucket, through `packages/core/src/lifecycle/snapshot-store-s3.ts`",
    why: "Opens the store a project chooses (#4519) and hands an injected `fetch` to the s3 medium; it opens no connection of its own. The `git-ref` store's `git fetch` and `git push` of `refs/chant/snapshots` are child processes, not in-process egress.",
  },
  {
    file: "lexicons/terraform/src/report.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the address `chant terraform report --to <url>` names, such as a demo's emulator bucket (`http://floci:4566/<bucket>/<prefix>`)",
    why: "`httpStore` sends unsigned `GET` and `PUT` of a run report, its change set and the index rows under that base. It signs nothing, so it cannot write to AWS S3 or any store that asks for credentials. `--out <dir>` writes files instead and reaches nothing.",
  },
  {
    file: "lexicons/terraform/src/state/root-states.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "each root's state backend, through `lexicons/terraform/src/state/object-store.ts`",
    why: "`RootStates` takes every lock, pulls each state, writes it back and keeps an unwritten one beside it for a composed run, handing an injected `fetch` to the state stores; it opens no connection of its own.",
  },
  {
    file: "lexicons/aws/src/receipt-store.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "AWS SSM Parameter Store, or `AWS_ENDPOINT_URL_SSM`",
    why: "Effect receipts are read before an effect step and written after it succeeds; the store is the aws implementation of core's injectable receipt seam.",
  },
  {
    file: "lexicons/aws/src/agentcore/trace-fetch.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Bedrock AgentCore",
    why: "`awsAgentCoreFetchTrace` pulls a session history and renders it as replay-trace text for a later cedar policy replay.",
  },
  {
    file: "lexicons/azure/src/api/read-client.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Azure Resource Manager, or a declared endpoint override",
    why: "The azure lexicon's read transport for observation and live import.",
  },
  {
    file: "lexicons/azure/src/components/arm-deploy.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Azure Resource Manager, or the environment's declared endpoint",
    why: "The `arm-deploy` component step (#4273) reads each template resource to plan it and applies through `azApply`; its HTTP is injectable for tests.",
  },
  {
    file: "lexicons/azure/src/health.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Azure Resource Manager (containerApps and their revisions), or a declared endpoint override",
    why: "`chant lifecycle health` (#4177) reads a container app's active revisions and their running state.",
  },
  {
    file: "lexicons/azure/src/op/activities/az-apply.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Azure Resource Manager, or a declared endpoint override",
    why: "`azApply` performs ARM resource CRUD for the native local applier and for real subscriptions alike.",
  },
  {
    file: "lexicons/gcp/src/api/read-client.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Google Cloud REST APIs, or a declared endpoint override",
    why: "The gcp lexicon's read transport, resolving Config Connector kinds to their underlying REST resources.",
  },
  {
    file: "lexicons/gcp/src/op/activities/gcp-apply.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Google Cloud REST APIs, or a declared endpoint override",
    why: "`gcpApply` performs the REST calls a Config Connector manifest implies.",
  },
  {
    file: "lexicons/gcp/src/components/gcp-apply.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Google Cloud REST APIs, or the environment's declared endpoint",
    why: "The `gcp-apply` component step (#4273) reads each declared resource to plan it and applies through `gcpApply`; its HTTP is injectable for tests.",
  },
  {
    file: "lexicons/gcp/src/health.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Google Cloud REST APIs (backend service health, IAM policies), or a declared endpoint override",
    why: "`chant lifecycle health` (#4239) reads a backend service's group health and whether an IAM member holds its role.",
  },
  {
    file: "lexicons/gcp/src/components/wait-gcp.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Google Cloud REST APIs (long-running operations, Cloud Run services), or a declared endpoint override",
    why: "The `wait-for-operation` and `wait-cloud-run-ready` steps (#3143) poll until an operation is done or a service serves its latest revision; the http is injectable, so tests need no network.",
  },
  {
    file: "lexicons/gcp/src/describe-stack-status.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Google Cloud REST APIs (the list endpoints of every kind the applier manages), or `GCP_ENDPOINT_URL`",
    why: "Stack status for the gcp lexicon (#3142) lists chant-owned resources to decide whether a stack is present; the http is injectable.",
  },
  {
    file: "lexicons/cpln/src/api.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the Control Plane API, or a declared endpoint",
    why: "The cpln lexicon's read transport, injectable through `CplnHttp` so tests need no network.",
  },
  {
    file: "lexicons/docker/src/import/engine.ts",
    primitives: ["node:http"],
    phase: "apply",
    destination: "the local Docker Engine socket (`/var/run/docker.sock`), or the unix:// or plain tcp:// endpoint `DOCKER_HOST` names",
    why: "`chant import --live` for the docker lexicon (#4388) reads containers, networks and volumes through read-only GETs on the Engine API; the client is injectable, so tests need no daemon.",
  },
  {
    file: "lexicons/grafana/src/api/client.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the Grafana HTTP API named by `grafana.profiles.<env>` or `GRAFANA_URL`",
    why: "The grafana lexicon's transport for `lifecycle diff --live` and `import --from`, injectable through `GrafanaHttp` so tests need no network.",
  },
  {
    file: "lexicons/fly/src/op/activities/fly-apply.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the Fly Machines API, or `FLY_API_HOSTNAME` (the mudflaps emulator)",
    why: "`flyApply` creates, updates and destroys Machines; pointing it at the emulator is how the Fly tutorials run offline.",
  },
  {
    file: "lexicons/fly/src/op/activities/machine-release.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the app's own health endpoint, at the URL a release step is given",
    why: "`flyMachineVerify` checks that a released Machine's app answers its health endpoint with that release (#2736). The Machines API calls go through fly-apply.ts's client.",
  },
  {
    file: "lexicons/fly/src/components/fly-release.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the app's own health endpoint, through `flyMachineVerify`",
    why: "The `fly-release` and `fly-rollback` capabilities hand an injectable `fetch` to `flyMachineVerify`, so tests reach no network (#2736).",
  },
  {
    file: "lexicons/fly/src/op/activities/machines-local.ts",
    primitives: ["node:net"],
    phase: "emulator",
    destination: "127.0.0.1 only: a free port for a Machine's service, and a connect that waits for it to listen",
    why: "The opt-in running mode of the local Machines API runs each started Machine on this host and publishes its service on a loopback port (#2831). Only tests and a local runner reach it.",
  },
  {
    file: "lexicons/fly/src/op/activities/sprites.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the Sprites API, or `SPRITES_BASE_URL`",
    why: "Sprite lifecycle activities — create, exec, destroy — for the Sprites Ops.",
  },
  {
    file: "lexicons/fly/src/op/activities/sprite-service-converge.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "a box service's own health URL, as the Op declares it",
    why: "`spriteServicesObserve` probes each declared service's health URL for a ConvergeOp, and `spriteServiceRestart` waits for it after a restart (#2778). The Sprites API calls go through sprite-services.ts.",
  },
  {
    file: "lexicons/fly/src/op/activities/sprite-fs.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the Sprites filesystem API, or `SPRITES_BASE_URL`",
    why: "Stages an input file into a sprite and reads a result out, without shelling it through `spriteExec`.",
  },
  {
    file: "lexicons/fountain/src/op/activities/fountain-apply.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the fountain control-plane API, or a declared endpoint",
    why: "`fountainApply` performs the lexicon's resource CRUD.",
  },
  {
    file: "lexicons/fountain/src/op/runtime.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the fountain control-plane API, or a declared endpoint",
    why: "`chant run <op> --on fountain` posts the run to a steward's conversation and tails its SSE stream.",
  },
  {
    file: "lexicons/e2b/src/op/sandbox.ts",
    primitives: ["sdk-client-package"],
    phase: "apply",
    destination: "the E2B API at `api.<domain>` and a steward sandbox's own hosts under `<domain>`: hosted E2B, or the `domain` an `e2b.profiles.<env>` (or `E2B_DOMAIN`) names, such as loam",
    why: "`chant run <op> --on e2b` (#3986) finds, makes, wakes and pauses a steward's sandbox and runs the op in it, through the `e2b` SDK, which is imported on first use. runtime.ts drives it through the injectable `StewardSandboxes` seam, so its tests hand in a fake and reach no network.",
  },
  {
    file: "lexicons/render/src/op/activities/render-apply.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the Render API",
    why: "`renderApply` performs the lexicon's resource CRUD.",
  },
  {
    file: "lexicons/k8s/src/op/activities/argo.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "an Argo CD server's API",
    why: "The Argo sync/wait activities drive an installed Argo CD rather than reimplementing it.",
  },
  {
    file: "lexicons/cedar/src/avp/client.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Amazon Verified Permissions",
    why: "The AVP read transport, hand-rolled over the AWS JSON protocol for the same reason the aws lexicon is: no AWS SDK in a vendor-neutral lexicon's dependency tree.",
  },
  {
    file: "packages/core/src/op/activities/http-check.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "whatever URL the Op step declares",
    why: "`httpCheck` is a generic probe step — the URL is the caller's, and the activity has no default of its own.",
  },
  {
    file: "packages/core/src/op/decide-backend.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "a Jev-compatible `POST /v1/systemone` server a backend declares",
    why: "The `decide` activity asks a decision point's model decider. It runs only as an Op step: no chant read calls a model (ws-052).",
  },
  {
    file: "packages/core/src/op/activities/workflow-audit.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "`api.github.com`, or a declared GitHub host",
    why: "The workflow-audit activity resolves an action reference to a commit so a pipeline can assert what it actually ran.",
  },
  {
    file: "packages/core/src/pr-forge.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge that hosts the pull request: `api.github.com` or `$GITHUB_API_URL`, a Forgejo instance's API, or a GitLab instance's API",
    why: "The pull-request loop (#3183): `chant components pr-plan --forge` keeps one note on the pull request and sets a commit status, and `pr-apply` lists approving reviews and finds the pull request that merged a commit. `reconcilePr`'s `comment` and `issue` finding modes post through the GitHub and Forgejo clients too (#3757). terragucci and SQL Yodeler import it from `@intentius/chant/pr-forge` for their own notes, statuses and tracking issues (#3759). On a Forgejo or GitLab job, `reconcilePr`'s `pull-request` mode, `lexiconUpgrade`, rollback and `proposeWorkspaceUpgrade` find, open, edit and label their pull request through it, since `gh pr` speaks a GraphQL API Forgejo does not serve (#3798). `chant ci serve` polls the open pull requests into the target branch and the branch's head through the GitHub and Forgejo clients (#4095). `chant ci run` and `chant ci serve` set a `chant/pr-plan` or `chant/pr-apply` commit status for each job through `setCommitStatus`, `POST /repos/{owner}/{repo}/statuses/{sha}`, when the environment holds a forge token, and `--no-status` turns it off (#4097). `chant release candidates --forge-issues` and `chant workspace graph --intent --forge-issues` ask it which issues each pull request closes, once per pull request, through `packages/core/src/workspace/forge-work.ts` (#4649). Only those paths reach it, and each client takes an injected `fetch`, so no test opens a socket.",
  },
  {
    file: "packages/core/src/pr-forge-azure-devops.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the Azure DevOps organization that hosts the pull request: `$SYSTEM_COLLECTIONURI`, and `vssps.dev.azure.com` for its identities",
    why: "The pull-request loop's client on Azure DevOps (#5350), which posts the plan note and status and reads reviewers and threads as `pr-forge.ts` does elsewhere. It takes an injected `fetch`, so no test opens a socket.",
  },
  {
    file: "packages/core/src/pipeline/soak-checks.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the URLs a pipeline's soak checks name: an `http` check's URL, and a `prometheus` check's server at `/api/v1/query`",
    why: "The soak's check readers (#5326) call the `fetch` their caller hands them, `soak-sources.ts`'s in a job and a fake in every test, for `http` and `prometheus` checks.",
  },
  {
    file: "packages/core/src/pipeline/soak-sources.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the URLs a pipeline's soak checks name: an `http` check's URL, and a `prometheus` check's server at `/api/v1/query`",
    why: "A soak (#5326) reads its `http` and `prometheus` checks when `chant components promote` promotes out of a stage that soaks, and when a wave's job follows a wave that soaks. Only a pipeline that declares such a check reaches it, and the readers in `soak-checks.ts` take an injected `fetch`, so no test opens a socket.",
  },
  {
    file: "packages/core/src/product/viewer.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "127.0.0.1: the port of the behold process it started",
    why: "A CI product's `view` command polls the behold it started until it answers, then opens the browser. The poll is loopback traffic; `npx` fetches the pinned behold from the npm registry in a child process. The `fetch` is injectable.",
  },
  {
    file: "packages/core/src/workspace/forge-work.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge `origin` points at, or the CI job's: `api.github.com` or a GitHub Enterprise Server's API, a Forgejo instance's API, or a GitLab instance's API",
    why: "`chant release candidates --forge-issues` and `chant workspace graph --intent --forge-issues` ask which issues each squash-merged pull request closes (#4649), once per pull request, through `pr-forge.ts`'s clients, and pass them the caller's `fetch`. Without the flag it never runs, and without a token it calls nothing.",
  },
  {
    file: "packages/core/src/op/activities/reconcile.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge a reconcile finding is posted to: `api.github.com` or `$GITHUB_API_URL`, a Forgejo instance's API, or `$CI_API_V4_URL` on GitLab",
    why: "`reconcilePr`'s `comment` and `issue` finding modes keep one pull request comment, merge request note or issue (#2256, #2292, #3757): GitLab over its REST API here, GitHub and Forgejo through `pr-forge.ts`'s clients. Only an Op step in one of those modes reaches it.",
  },
  {
    file: "packages/core/src/op/activities/forge-pull-request.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge a Forgejo or GitLab job runs on: a Forgejo instance's API, or `$CI_API_V4_URL` on GitLab",
    why: "Picks the `pr-forge.ts` client that `reconcilePr`'s `pull-request` mode, `lexiconUpgrade`, rollback and `proposeWorkspaceUpgrade` open their pull request through on Forgejo and GitLab, where `gh pr` cannot (#3798), and passes it the caller's `fetch`. GitHub, and a run outside CI, keep `gh`.",
  },
  {
    file: "packages/core/src/gate-resume-run.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge that runs the job waiting at a gate: `$GITHUB_API_URL`, a Forgejo instance's API, or `$CI_API_V4_URL` on GitLab, as the pending fact recorded it",
    why: "Gate resume (#3683): `chant approve --resume` and `chant run resume` read the waiting run's state and re-run it (GitHub), retry its job (GitLab) or dispatch its workflow (Forgejo). Only those two commands reach it, and the client takes an injected `fetch`, so no unit test opens a socket.",
  },
  {
    file: "packages/core/src/cli/handlers/gate-resume.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the same forge as `packages/core/src/gate-resume-run.ts`, through it",
    why: "The handlers of `chant approve --resume` and `chant run resume` (#3683) pass an injected `fetch` through to `resumeGateRun`; they open no connection of their own.",
  },
  {
    file: "packages/core/src/notify.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the URLs the environment variables named by an Op waves spec's `notify` hold: a Slack or Microsoft Teams incoming webhook, or the team's own webhook",
    why: "Notify (#3761): `chant run wave` posts an event when a wave waits for an approval, refuses a moved plan or fails, and products built on chant send the same event. Only a spec with `notify` reaches it, a failed delivery never changes the exit code, and `sendNotify` takes an injected `fetch`, so no unit test opens a socket.",
  },
  {
    file: "packages/core/src/op/gate-review.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge that hosts the merged pull request: `$GITHUB_API_URL`, a Forgejo instance's API, or `$CI_API_V4_URL` on GitLab",
    why: "A `pr-review` wave gate (#3684): `chant run wave` finds the pull request that merged the applied commit and reads its reviews, its author and the reviewers' access. Only a wave whose approval mode is `pr-review` reaches it, and the client takes an injected `fetch`, so no unit test opens a socket.",
  },
  {
    file: "packages/core/src/workspace/ci-green-forge.ts",
    primitives: ["fetch"],
    phase: "ci",
    destination: "`api.github.com`, or `$GITHUB_API_URL` for GitHub Enterprise Server",
    why: "`chant ci tick` lists every check run on each commit within `ci.green`'s window, to judge its phases by each run's latest attempt (#3573). The client takes an injected `fetch`, so no test opens a socket.",
  },
  {
    file: "packages/core/src/lifecycle/release-publish.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the registries and forges a member's `release.publish` declares",
    why: "`chant release publish --yes` (#4047, #4048) hands the global `fetch` to the OCI and forge targets as their default HTTP client. It only names the default; the requests are the targets'. Tests inject a fake `fetch`.",
  },
  {
    file: "packages/core/src/lifecycle/publish-targets.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the registries and forges a member's `release.publish` declares, and the CI job's OIDC token endpoint",
    why: "The default HTTP client of every `chant release publish --yes` target: the global `fetch`, which sends an idempotent request again when the connection fails. A test injects its own `fetch`, which is used as it is.",
  },
  {
    file: "packages/core/src/lifecycle/release-verify.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the npm registry of a release's packages, `registry.npmjs.org` by default",
    why: "`chant release verify` reads the signatures from the local `chant/lifecycle` branch, and reads each npm package's provenance from its registry, with a 30s timeout. `fetch` is injectable.",
  },
  {
    file: "packages/core/src/lifecycle/publish-oci.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "an OCI registry a `release.publish` target names (GHCR, Docker Hub, any registry API v2)",
    why: "`chant release publish --yes` pushes a release's images by digest and, at the reveal, moves their tags (#4047, #4048). Tests run against a registry fake on 127.0.0.1.",
  },
  {
    file: "packages/core/src/lifecycle/publish-forge.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the GitHub, GitLab or Forgejo API a `release.publish` forge target names",
    why: "`chant release publish --yes` uploads a release's assets to a draft release and publishes it at the reveal (#4047, #4048). Tests inject a recording `fetch`.",
  },
  {
    file: "packages/core/src/op/activities/pipeline-audit.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "a GitLab instance's API",
    why: "The pipeline-audit activity reads project and pipeline metadata for the same governance question on GitLab.",
  },
  {
    file: "lexicons/prometheus/src/api/client.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "a Mimir, Cortex or Loki ruler, a plain Prometheus, or an Alertmanager, at the target a profile declares",
    why: "The prometheus lexicon's transport (#3371): `lifecycle diff --live`, `import --from` and the ruler ApplyOp target all read and write through it, with the declared tenant and credentials. It takes an injected `PromHttp`, so tests need no network.",
  },
  {
    file: "lexicons/prometheus/src/op/activities/rules-loaded.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "a Prometheus at the declared URL, `$PROMETHEUS_URL`, or `http://localhost:9090`",
    why: "`rulesLoadedObserve` reads `/api/v1/rules` so a ConvergeOp can see whether each declared rule group is loaded and healthy (#3369).",
  },
  {
    file: "lexicons/prometheus/src/op/activities/rule-audit.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "a Prometheus at the declared URL, `$PROMETHEUS_URL`, or `http://localhost:9090`",
    why: "`ruleAudit`, the activity behind RuleAuditOp, reads rule health and alerts and queries each rule selector to find series nothing writes (#3369).",
  },
  {
    file: "lexicons/prometheus/src/op/activities/silence.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "an Alertmanager at the declared URL, `$ALERTMANAGER_URL`, or `http://localhost:9093`",
    why: "`alertmanagerSilence` and `alertmanagerUnsilence` create and expire the silence an Op step holds over a change (#3369).",
  },
  {
    file: "lexicons/otel/src/op/activities/collector-health.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "a running collector's own health_check, zpages and metrics endpoints, or the hosts an Op step names in their place",
    why: "`collectorHealthObserve` probes the endpoints a collector's config declares so a ConvergeOp can tell whether it is up (#3369).",
  },
  {
    file: "lexicons/otel/src/op/activities/github.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "`api.github.com` release lists",
    why: "CollectorAuditOp reads the collector and semantic-conventions release lists here (#3369). The sticky issue that CollectorAuditOp and RuleAuditOp keep, and the proposal pull request, go through `git` and `gh` child processes.",
  },
  {
    file: "lexicons/otel/src/op/activities/collector-audit.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "`raw.githubusercontent.com`, for each built-in component's `metadata.yaml` in the collector repositories",
    why: "`collectorAudit`, the activity behind CollectorAuditOp, compares component stability at the pinned and the newest collector release (#3369). The release lists come through github.ts.",
  },

  {
    file: "packages/core/src/behaviour-http.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the behaviour engine an operator named in CHANT_BEHAVIOUR_ENGINE, where that address is an http or https URL",
    why: "The first behaviour-engine adapter (#2359): `chant graph --live --overlay` POSTs the resource graph a lexicon rendered and reads back per-entity cost, headroom and resilience. Not a provider API and not a chant service — a third party the operator chose, and the only row here that dials one. Unset, nothing is dialled and the overlay refuses by name; the transport is injectable, so no test opens a socket.",
  },
  {
    file: "scripts/api-call-proxy.mjs",
    primitives: ["node:http"],
    phase: "emulator",
    destination: "the local floci emulator, on TARGET_PORT (default 4691), from a proxy bound to loopback",
    why: "chant#2403's counting reverse proxy. The scale bench's cost number has to be measured rather than asserted, so `test/scale-estate.sh` points AWS_ENDPOINT_URL at this and it forwards each AWS Query POST to floci unchanged while counting it by `Action`. Loopback to loopback: it dials the emulator a developer already started, never a network chant does not control, and nothing on an adopter's path runs it.",
  },
  {
    file: "lexicons/terraform/src/engine-timings.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the product's own OTLP collector, when `forward` is set; otherwise a receiver on a loopback port that the run opens itself",
    why: "`engineTimings` collects the engine's OTLP trace exports on loopback to time each root's init, plan and apply. With `forward`, each batch is also posted unchanged to the collector the product names, through the global `fetch` or an injected one.",
  },
  {
    file: "lexicons/terraform/src/estate-migration.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "each root's state backend, through `lexicons/terraform/src/state/store.ts`",
    why: "Migrations into and between choudoufu estates read and write state through the stores in `state/`. The module declares the `fetch` option and passes it down to them; it opens no connection of its own.",
  },
  {
    file: "packages/core/src/lifecycle/release-catalog-read.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "`catalog/index.json` under the registry's root, at the host or base URL the caller passes",
    why: "Reads a registry's release catalog with the token the caller passes for that host, through the global `fetch` unless the caller injects one.",
  },
  {
    file: "packages/core/src/rollout/forge.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API of each repository a rollout moves, through `pr-forge.ts` and `pr-forge-reads.ts`",
    why: "A rollout reads and opens its waves' pull requests. The module declares the `fetch` option and passes it to the forge clients; it opens no connection of its own.",
  },
  {
    file: "lexicons/terraform/src/registry/edge/edge.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the registry's origin: the public bucket endpoint, website endpoint or test server whose base URL the edge function is given",
    why: "`originFiles` reads the registry's files for the edge function in front of a bucket-hosted registry, one GET per file, through the global `fetch` unless one is injected.",
  },
  {
    file: "lexicons/terraform/src/registry/edge/token-source.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "AWS Systems Manager Parameter Store or Secrets Manager in the function's region, signed with the execution role's credentials",
    why: "The Lambda@Edge function reads its accepted tokens from SSM or Secrets Manager at cold start and again after `cacheSeconds`. Requests are signed with Web Crypto, and the function answers 503 while the store holds no token.",
  },
  {
    file: "lexicons/terraform/src/registry/reader.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the module registry host being read, and the download location it returns for a tarball",
    why: "Reads a registry the way the CLIs do: service discovery, the versions list, a version's download location and the tarball bytes, each with the host's `TF_TOKEN_<host>` token in the `Authorization` header.",
  },
  {
    file: "lexicons/terraform/src/registry/targets/fake-artifactory.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "none: an in-memory function that answers for one fixed host, so nothing leaves the process",
    why: "A stand-in for JFrog Artifactory, shaped as a `fetch` function, for the module target's tests (and a product's). The scanner reads its `fetch` property as egress; the module dials nothing.",
  },
  {
    file: "lexicons/terraform/src/registry/targets/fake-gitlab.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "none: an in-memory function that answers for one fixed host, so nothing leaves the process",
    why: "A stand-in for GitLab's Terraform module registry, shaped as a `fetch` function, for the module target's tests (and a product's). The scanner reads its `fetch` property as egress; the module dials nothing.",
  },
  {
    file: "lexicons/terraform/src/registry/targets/fake-hcp.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "none: an in-memory function that answers for one fixed host, so nothing leaves the process",
    why: "A stand-in for HCP Terraform's private module registry, shaped as a `fetch` function, for the module target's tests (and a product's). The scanner reads its `fetch` property as egress; the module dials nothing.",
  },
  {
    file: "lexicons/terraform/src/registry/targets/fake-nexus.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "none: an in-memory function that answers for one fixed host, so nothing leaves the process",
    why: "A stand-in for a Sonatype Nexus hosted Terraform repository, shaped as a `fetch` function, for the module target's tests (and a product's). The scanner reads its `fetch` property as egress; the module dials nothing.",
  },
  {
    file: "lexicons/terraform/src/registry/targets/gitlab.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the GitLab API root the declaration names, else `CI_API_V4_URL`, else `https://gitlab.com/api/v4`",
    why: "The GitLab module target uploads a module version with `PUT /projects/:id/packages/terraform/modules/:name/:system/:version/file`, then reads it back through the registry reader.",
  },
  {
    file: "lexicons/terraform/src/registry/targets/hcp.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "HCP Terraform at `app.terraform.io`, or the Terraform Enterprise host the declaration names, and the upload URL its API returns",
    why: "The HCP module target makes the three registry-modules API calls that create the module, create the version and upload the archive, then reads the version back for the reveal and for `held`.",
  },
  {
    file: "lexicons/terraform/src/registry/targets/hosted.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the Artifactory or Nexus host the module target is configured with",
    why: "`defaultRegistryFetch` is the transport the Artifactory and Nexus module targets use for their archive GETs and the wait for a version to be listed.",
  },
  {
    file: "lexicons/terraform/src/registry/targets/module-target.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the host of the module registry a target publishes to",
    why: "`defaultPublishFetch` is the transport every module target uses when a caller injects none. The calls are the targets'.",
  },
  {
    file: "lexicons/terraform/src/state-migration.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "each root's state backend (S3-compatible, GCS or Azure Blob), through `lexicons/terraform/src/state/store.ts`",
    why: "A state migration between roots reads, writes and restores state through the stores in `state/`. The module declares the `fetch` option and passes it down; it opens no connection of its own.",
  },
  {
    file: "lexicons/terraform/src/state-ops.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "each root's state backend, or the GitLab-managed state endpoint, through the state stores",
    why: "The state-lock release, a migration's writes and an ephemeral copy's plan build their lock and version sources from the stores in `state/`, handing them the `fetch` option; the module opens no connection of its own.",
  },
  {
    file: "lexicons/terraform/src/state/source.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the HCP Terraform or Terraform Enterprise host a `remote` backend or `cloud` block names, at `https://<host>/.well-known/terraform.json` and the `tfe.v2` base it gives",
    why: "A backend move reads a workspace's current state version and downloads its state over the TFE API, with the token Terraform uses for that host. `tfeClient` defaults to the global `fetch`.",
  },
  {
    file: "lexicons/terraform/src/state/versions.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "each root's state backend (S3-compatible, GCS or Azure Blob), through the object-store clients",
    why: "Reads a root's state by version for state export and for an audit of every version a store keeps. The module declares the `fetch` option and passes it to the clients.",
  },
  {
    file: "packages/core/src/ci-comment-commands.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API the job runs on: `api.github.com` or `$GITHUB_API_URL`, a Forgejo instance's API, or `$CI_API_V4_URL` on GitLab",
    why: "The comment job lists every `/<product>` comment on a pull request and posts the replies for the ones no other job takes. It uses the global `fetch` unless a caller injects one.",
  },
  {
    file: "packages/core/src/ci-estate.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the OTLP endpoint in `OTEL_EXPORTER_OTLP_ENDPOINT` or `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT`, and the report store `ci.reportUrl` names",
    why: "The estate page and delivery metrics send gauges through `sendOtlpGauges` and write the report files to the store. The module declares the `fetch` option and passes it on.",
  },
  {
    file: "packages/core/src/ci-evidence-from-job.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API the job runs on, to read the wave job's record, and the signer's endpoints (see `workspace/trust/check-evidence.ts`)",
    why: "`chant ci evidence sign --from-job` reads the named job's steps from the forge before it signs a check. The module declares the `fetch` option and hands it to the forge reads and the signer.",
  },
  {
    file: "packages/core/src/ci-image.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the release hosts of the tools a CI product installs: `github.com` release downloads, `releases.hashicorp.com`, and `awscli.amazonaws.com`",
    why: "`installCiTool` downloads one engine release into the tool cache and checks its sha256 before use. The fetch stage of a generated image carries the same download as a one-line Node script.",
  },
  {
    file: "packages/core/src/ci-job-guard.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the GitHub OIDC token endpoint in `ACTIONS_ID_TOKEN_REQUEST_URL`, and the forge API for the job's own record",
    why: "The apply-job guard requests a token for its own audience to read the job's `environment` claim, and asks the forge what the job sees, before any other token is traded.",
  },
  {
    file: "packages/core/src/ci-merge-request-job.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the GitLab API the pipeline runs on (`CI_API_V4_URL`), and the storage it sends an artifact's download to",
    why: "`chant ci merge-request-job` and `chant commit start` start a merge request pipeline, play its job, wait for it and download its artifact.",
  },
  {
    file: "packages/core/src/ci-note-commands.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the GitLab API the pipeline runs on (`CI_API_V4_URL`)",
    why: "The note poll lists the merge requests updated in the last day, reads their notes and posts one reply per note addressed to the product.",
  },
  {
    file: "packages/core/src/cli/handlers/ci-check-job.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the endpoints `chant ci check-job` passes to the apply-job guard: the OIDC token endpoint and the forge API",
    why: "`chant ci check-job` runs the guard from a product's own jobs. It supplies the global `fetch` as the default transport.",
  },
  {
    file: "packages/core/src/cli/handlers/ci-forge-check.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge, the clouds and Pulumi Cloud the workspace's `ci.identity.cloud` names",
    why: "`chant ci forge-check` hands the global `fetch` to the forge check. Every request passes the read-only filter first.",
  },
  {
    file: "packages/core/src/components/check-hooks.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "none: the module declares a `fetch` option that decides whether the local-evidence notes ref is fetched, and the fetch is a git child process",
    why: "The check moment runs `ci.hooks.check`. Its `fetch` option is a boolean for `refs/notes/chant/local-evidence`; the scanner reads that property name as the global.",
  },
  {
    file: "packages/core/src/control/dispatch.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the control repository's forge: `repository_dispatch` on GitHub, a pipeline trigger on GitLab, a workflow dispatch on Forgejo",
    why: "A member repository sends one dispatch to the control repository after its apply on the default branch succeeds, with a token scoped to that call.",
  },
  {
    file: "packages/core/src/control/reconcile.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "each project's forge API, through `restClient`, to list and open the pull request that carries the reconciled pipeline",
    why: "Reconcile opens or updates one pull request per project whose pipeline differs from the control repository's entries. The module declares the `fetch` option and passes it to the forge clients.",
  },
  {
    file: "packages/core/src/control/train.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the member repository's forge: a `<product>-train` dispatch with a token for that one repository",
    why: "A release train across repositories dispatches into each member in turn and continues when the member answers.",
  },
  {
    file: "packages/core/src/forge-check/check.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API the job runs on: `api.github.com` or `$GITHUB_API_URL`, a Forgejo instance's API, or `$CI_API_V4_URL` on GitLab, plus the cloud and Pulumi endpoints the contract names",
    why: "The forge check reads the live forge, clouds and Pulumi Cloud against the contract, one row per setting. Its `fetch` is the read-only wrapper from `forge-check/read-only.ts`.",
  },
  {
    file: "packages/core/src/forge-check/forge.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API the job runs on: `api.github.com` or `$GITHUB_API_URL`, a Forgejo instance's API, or `$CI_API_V4_URL` on GitLab",
    why: "Reads repository, branch protection, environment, runner and variable settings with GET requests, and reports a setting the token cannot read as `unknown`.",
  },
  {
    file: "packages/core/src/forge-check/pulumi.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "Pulumi Cloud's REST API at the `apiUrl` the contract names, with `PULUMI_ACCESS_TOKEN`",
    why: "Two GETs per organization read the registered OIDC issuers and each issuer's authorization policies, to compare them with the contract.",
  },
  {
    file: "packages/core/src/forge-check/read-only.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "whatever endpoint the wrapped request names; the wrapper refuses every request except GET, HEAD and the AWS reads in `READ_ACTIONS`",
    why: "Every request of the forge check passes `assertReadOnly` before it is sent, so the check cannot write to a forge, a cloud or Pulumi Cloud.",
  },
  {
    file: "packages/core/src/forge-check/trust.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "AWS IAM (`GetRole`, signed with Signature Version 4), Google Cloud's IAM and workload identity endpoints, and Microsoft Graph, each with the credentials in the environment",
    why: "Reads the trust of each role, workload identity provider and app registration against the contract. A cloud with no credentials gets `not-checked` rows and no request.",
  },
  {
    file: "packages/core/src/forge-check/types.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "none: the module holds the type of the `fetch` the check is given",
    why: "The rows and result types of the forge check. The scanner reads the `fetch: ForgeFetch` property of `ForgeCheckDeps` as the global.",
  },
  {
    file: "packages/core/src/lifecycle/publish-cargo.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "crates.io and its sparse index at `index.crates.io`, or the Cargo registry the declaration names",
    why: "The cargo target reads which crate versions a registry already holds and trades the OIDC token for a publish token; `cargo publish` itself is a child process.",
  },
  {
    file: "packages/core/src/lifecycle/publish-git-ssh.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "GitHub's `GET /meta` at the API root, for the host keys it pins; the repository itself is reached by git over SSH",
    why: "A target that pushes with a deploy key reads the host keys GitHub lists before ssh runs with `StrictHostKeyChecking=yes`. The module declares the `fetch` option and passes it on.",
  },
  {
    file: "packages/core/src/lifecycle/publish-helm.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the OCI registry or classic chart repository a `release.publish` Helm target names",
    why: "The Helm target pushes a chart as an image manifest to an OCI registry, or lists it in a chart repository's `index.yaml`.",
  },
  {
    file: "packages/core/src/lifecycle/publish-index.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the GitHub API of the index repository a `release.publish` target names, such as krew-index, winget-pkgs or a scoop bucket",
    why: "The index-repository target commits rendered manifests to a repository the publisher may push to, or proposes them in a pull request on one it may not.",
  },
  {
    file: "packages/core/src/lifecycle/publish-marketplace.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "`marketplace.visualstudio.com` or `open-vsx.org`",
    why: "The editor marketplace target checks whether a version is already published at the stage and uploads the `.vsix` at the reveal.",
  },
  {
    file: "packages/core/src/lifecycle/publish-maven.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the Central Portal at `central.sonatype.com`, and `repo1.maven.org` to read what Central holds",
    why: "The Maven Central target uploads a bundle with `POST /api/v1/publisher/upload` and checks the deployment's state.",
  },
  {
    file: "packages/core/src/lifecycle/publish-mcp-registry.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "`registry.modelcontextprotocol.io`",
    why: "The MCP Registry target exchanges the GitHub Actions OIDC token for a registry token at `/v0.1/auth/github-oidc` and publishes `server.json`, after every other target has revealed.",
  },
  {
    file: "packages/core/src/lifecycle/publish-nuget.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "`www.nuget.org` and `api.nuget.org`, or the feed whose push URL the declaration names",
    why: "The NuGet target reads the feed's flat container for versions it holds, trades the OIDC token for a key, and pushes each `.nupkg` with `PUT`.",
  },
  {
    file: "packages/core/src/lifecycle/publish-pypi.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "`pypi.org`, `test.pypi.org`, or the index whose upload URL the declaration names",
    why: "The PyPI target reads which files the index serves, trades the OIDC token for an upload token, and uploads wheels and sdists with their attestations.",
  },
  {
    file: "packages/core/src/lifecycle/publish-rubygems.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "`rubygems.org`, or the host the declaration names",
    why: "The RubyGems target reads `/api/v1/versions/<name>.json` for versions the host lists, then pushes each gem with `POST /api/v1/gems`.",
  },
  {
    file: "packages/core/src/lifecycle/publish-tauri.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the GitHub API of the repository that holds the rolling updater release",
    why: "The Tauri updater target replaces the rolling release's bundles and `latest.json` under a fixed tag.",
  },
  {
    file: "packages/core/src/lifecycle/release-doctor.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "each registry or forge a `release.publish` target declares, such as `registry.npmjs.org`, `crates.io` and the forge API",
    why: "`chant release doctor` asks each target whether a publish from this environment can succeed, with read requests and token trades that change nothing on a registry.",
  },
  {
    file: "packages/core/src/lifecycle/lifecycle-protection.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API (GitHub, GitLab or Forgejo) of the repository a release is cut in",
    why: "`chant release doctor` reads the rulesets, branch protection or protected branches that apply to `chant/lifecycle`, and reports a branch that allows a force push or a deletion (#5469). Read only.",
  },
  {
    file: "packages/core/src/lifecycle/image-repin.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the registry each pinned image names (Docker Hub, GHCR, `cgr.dev` or any registry API v2), and Wolfi's package index (`packages.wolfi.dev/os/<arch>/APKINDEX.tar.gz`)",
    why: "`chant release images --repin` asks each registry, with a pull-only token, which digest a pinned image's tag names now, and moves the pin in the file (#5457). When a file holds a Wolfi package pin it reads Wolfi's x86_64 and aarch64 indexes once each and moves the version (#5445). It pushes nothing.",
  },
  {
    file: "packages/core/src/lifecycle/release-evidence.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the registry of each image a release published",
    why: "`chant release evidence --referrers` reads an image's referrers (the layer SBOM, scan findings, attestations and signatures) with a pull-only token (#5465). Without `--referrers` the export reads no registry.",
  },
  {
    file: "packages/core/src/lifecycle/release-rescan.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the registry of each image a release published",
    why: "`chant release scan` fetches the SBOMs a release's publish recorded, by the referrer's digest, with the credentials the publish used, and scans them again (#5466). It pushes nothing.",
  },
  {
    file: "packages/core/src/workspace/ci-serve-release.ts",
    primitives: ["fetch"],
    phase: "ci",
    destination: "`github.com`, the release files of the tools chant pins (cosign, goreleaser, nfpm, grype and syft)",
    why: "`chant ci serve --release` downloads a pinned tool the publish job's steps need when the host has none, refuses it unless its SHA-256 is the pinned one, and caches it (#5462). A host that has the tools reaches nothing here.",
  },
  {
    file: "packages/core/src/lifecycle/release-green.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API that holds the commit's checks: `api.github.com`, a Forgejo instance, or a GitLab instance",
    why: "The `forge-checks` green gate reads the check runs and statuses of the commit a release is cut from.",
  },
  {
    file: "packages/core/src/lifecycle/resource-lock.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API the job runs on: `api.github.com` or `$GITHUB_API_URL`, a Forgejo instance's API, or `$CI_API_V4_URL` on GitLab",
    why: "`forgeLockLiveness` asks the forge whether the run that holds a row lease is still alive, so a stale lease can be taken over.",
  },
  {
    file: "packages/core/src/notify-relay-repo.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API of the repository the relay serves, and the workflow dispatch endpoint for the agent",
    why: "`chant notify relay --repo` reads the token's reach with a few GETs before it serves, and can dispatch the agent workflow.",
  },
  {
    file: "packages/core/src/notify-relay.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the `response_url` of a Slack interaction, accepted only when it starts with one of Slack's prefixes",
    why: "After an Approve or Decline click, the relay posts the answer back into the channel. A delivery that fails is logged.",
  },
  {
    file: "packages/core/src/object-store/common.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the bucket endpoint of the S3-compatible, Google Cloud Storage or Azure Blob client that uses it",
    why: "`defaultFetch` is the transport the object-store clients use when nothing is injected. The requests are the clients'.",
  },
  {
    file: "packages/core/src/op/op-waves-evidence.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the signer's endpoints when `CHANT_RUNNER_IDENTITY=oidc` (see `workspace/trust/check-evidence.ts`); the evidence note is pushed by git",
    why: "A wave job signs its `plan` and `policy` checks. The module declares the `fetch` option and hands it to `runnerEvidenceSigner`.",
  },
  {
    file: "packages/core/src/op/op-waves-follow-on.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the workflow dispatch endpoint of the forge the pipeline runs on",
    why: "In a split pipeline, the record job starts the waves workflow again for the next wave once every wave of the run applied.",
  },
  {
    file: "packages/core/src/otlp-metrics.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the endpoint in `OTEL_EXPORTER_OTLP_ENDPOINT` (with `/v1/metrics` added) or `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT`",
    why: "Sends the estate's delivery gauges as OTLP/JSON. Off when no endpoint is set or `OTEL_SDK_DISABLED=true`.",
  },
  {
    file: "packages/core/src/otlp.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the endpoint in `OTEL_EXPORTER_OTLP_ENDPOINT` (with `/v1/traces` added) or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`",
    why: "Sends a run's events as one OTLP/JSON trace when the run settles. Off when no endpoint is set.",
  },
  {
    file: "packages/core/src/policy-engine.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "`github.com` release downloads for conftest and OPA",
    why: "Fetches the policy engine's binary once at a pinned release, checks it against the sha256 chant records, and keeps it in the cache directory. Without a pin it fetches nothing.",
  },
  {
    file: "packages/core/src/pr-forge-base.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API the job runs on: `api.github.com` or `$GITHUB_API_URL`, a Forgejo instance's API, or `$CI_API_V4_URL` on GitLab",
    why: "Reads the branch a pull request merges into, for the commit job's base merge.",
  },
  {
    file: "packages/core/src/pr-forge-reads.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API the job runs on: `api.github.com` or `$GITHUB_API_URL`, a Forgejo instance's API, or `$CI_API_V4_URL` on GitLab",
    why: "The reads a product asks of a forge: users, pull requests, notes, check runs, commits, workflow runs, jobs and artifacts. They share the options of the clients in `pr-forge.ts`.",
  },
  {
    file: "packages/core/src/state-unlock.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge API the job runs on: `api.github.com` or `$GITHUB_API_URL`, a Forgejo instance's API, or `$CI_API_V4_URL` on GitLab",
    why: "A stale state lock is released only while no run of the repository that may hold it is alive; the forge's run list says which are.",
  },
  {
    file: "packages/core/src/workspace/trust/check-evidence.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "the forge's OIDC token endpoint, and the Fulcio and RFC 3161 timestamp endpoints that `.chant/trust.json` names under `keyless`",
    why: "Keyless runner evidence trades the job's OIDC token for a certificate and a timestamp, then signs the check statement. The notes ref is fetched from `origin` by a git child process.",
  },
  {
    file: "packages/core/src/workspace/trust/keyless-fixture.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "none: one in-memory `fetch` plays the forge token service, Fulcio and a timestamp authority",
    why: "Test support for keyless statements. The scanner reads its `fetch: typeof fetch` property as the global; nothing leaves the process.",
  },

  // ── emulator ───────────────────────────────────────────────────────────────
  {
    file: "packages/core/src/op/emulator-lifecycle.ts",
    primitives: ["fetch", "node:net"],
    phase: "emulator",
    destination: "the just-started emulator container on localhost, and 127.0.0.1 ports",
    why: "The shared boot loop polls the container's health endpoint until it answers, and `hostPortInUse` opens a connect to 127.0.0.1 to see whether a host port is taken before a container is bound to it; loopback only, and the image pull it depends on is the container runtime's.",
  },
  {
    file: "lexicons/sql/src/op/activities/clickhouse-emulator.ts",
    primitives: ["fetch"],
    phase: "emulator",
    destination: "the ClickHouse emulator's HTTP endpoint, as `chant emulator status` prints it",
    why: "The identity probe asks the server for its UUID and version (#3673) so a server of another origin on the same port is told apart from the emulator; the endpoint is the container `chant emulator up` started, on localhost.",
  },
  {
    file: "packages/core/src/e2e-harness/bucket.ts",
    primitives: ["fetch"],
    phase: "emulator",
    destination: "the harness's floci S3 emulator, path-style over http on localhost",
    why: "The e2e harness creates, writes, lists and deletes objects in one bucket so a test can read the reports chant writes under `--report-url`.",
  },
  {
    file: "packages/core/src/e2e-harness/forgejo.ts",
    primitives: ["fetch"],
    phase: "emulator",
    destination: "the harness's own Forgejo instance, at its REST API on localhost",
    why: "The e2e harness acts on one repository as the author, the reviewer and the admin: pushes, pull requests, approvals, comments, issues and workflow runs.",
  },

  // ── include ────────────────────────────────────────────────────────────────
  {
    file: "lexicons/k8s/src/include/resolve.ts",
    primitives: ["fetch"],
    phase: "include",
    destination: "the URL a `k8sInclude` declares as its `source`",
    why: "Fetches a pinned multi-document YAML at `buildRoots()` when no cached copy matches its `sha256` digest. Bytes that do not match the digest fail the build and are not cached; matching bytes are cached by digest, so later builds are offline (chant #3566).",
  },
  // ── codegen ────────────────────────────────────────────────────────────────
  {
    file: "packages/core/src/codegen/fetch.ts",
    primitives: ["fetch"],
    phase: "codegen",
    destination: "the upstream schema URL a caller passes",
    why: "`fetchWithCache`/`fetchWithRetry` — the single transport under every lexicon's `spec/fetch.ts`, the k8s CRD loader, `chant vendor` and `chant dev pinned-upgrade`. Caches to disk, bounds each attempt, and falls back to the committed snapshot when the endpoint is unreachable.",
  },
  {
    file: "packages/core/src/project-codegen.ts",
    primitives: ["fetch"],
    phase: "codegen",
    destination: "the URL sources a project declares in `chant.config.ts`, through the lexicon's `ProjectCodegen.generate`",
    why: "`chant generate` (#3566) hands an injectable `fetch` to a lexicon's project codegen (the k8s CRD and Helm values generators), which fetch through `packages/core/src/codegen/fetch.ts` when none is given. A build only compares the inputs' digest with the committed stamp and never fetches.",
  },
  {
    file: "lexicons/aws/src/spec/fetch.ts",
    primitives: ["fetch"],
    phase: "codegen",
    destination: "the CloudFormation resource specification and Cloud Control schema endpoints",
    why: "The aws spec fetch follows redirects itself rather than going through the shared cache helper; run by `chant dev generate`, never by a build.",
  },
  {
    file: "lexicons/k8s/src/crd/oci-chart.ts",
    primitives: ["fetch"],
    phase: "codegen",
    destination: "the OCI registry of a `type: \"helm\"` CRD source (today `ghcr.io`, for the KubeMicroVM operator chart at its pinned version and layer digest)",
    why: "Pulls a chart's content layer over the registry API so k8s generation reads chart-only CRDs without needing `helm` on PATH (chant #3300). The bare `fetch` is the anonymous-token probe, which expects a 401; the token, manifest and blob go through `fetchWithRetry`. Run by `npm run generate`, never by a build.",
  },
  {
    file: "lexicons/aws/scripts/refresh-enum-overlay.ts",
    primitives: ["fetch"],
    phase: "codegen",
    destination: "`raw.githubusercontent.com`, for the botocore service models the overlay's own entries name",
    why: "Diffs the curated enum overlay (chant #1497) against the botocore shapes its values were read from, and with `--write` restamps them. A maintainer command, reached only by hand or by `just refresh-enum-overlay`; generate, bundle, validate, build and the test suite all read the committed `src/codegen/enum-overlay.json` and reach nothing.",
  },
  {
    file: "lexicons/cpln/src/spec/snapshot-cli.ts",
    primitives: ["fetch"],
    phase: "codegen",
    destination: "the Control Plane OpenAPI document",
    why: "`just snapshot` refreshes the committed offline spec snapshot; run on a networked machine on purpose, and the snapshot is what everything else reads.",
  },
  {
    file: "lexicons/grafana/src/spec/fetch-cli.ts",
    primitives: ["fetch"],
    phase: "codegen",
    destination: "`raw.githubusercontent.com`, for the grafana-foundation-sdk JSON Schemas at the pinned commit",
    why: "`just fetch-schemas` re-downloads the vendored Grafana schemas when bumping `GRAFANA_SCHEMA_PIN`; a maintainer command. Generate, bundle, validate, build and the tests read the committed files under `src/spec/schemas/` and reach nothing.",
  },
  {
    file: "lexicons/grafana/src/spec/fetch-units-cli.ts",
    primitives: ["fetch"],
    phase: "codegen",
    destination: "`raw.githubusercontent.com`, for Grafana's `valueFormats/categories.ts` at the tag in `GRAFANA_UNITS_SOURCE`",
    why: "`just fetch-units` re-extracts the unit ids GRAF115 accepts when moving to a newer Grafana; a maintainer command. Build, lint and the tests read the committed `src/spec/units.gen.ts` and reach nothing.",
  },
  {
    file: "lexicons/sql/src/clickhouse/http.ts",
    primitives: ["fetch"],
    phase: "apply",
    destination: "a ClickHouse server's HTTP interface: the one `sql.profiles.<env>` (or `CLICKHOUSE_URL`) binds the environment to, and on a ClickHouse pin move the pinned `clickhouse/clickhouse-server` container generation starts on a loopback port",
    why: "The sql lexicon's only client. `describeResources` reads `system.databases` and `system.tables`, and `chant import --from` adds `SHOW CREATE` per object; all reads. `clickhouseApply` (the `clickhouse` ApplyOp target) writes: the `CREATE`, `ALTER` and, under a prune, `DROP` statements a build's classified changes need, and reads `system.mutations` while a background rewrite runs. Generation reads the pinned server's `system.*` catalog only when the pin moves or `npm run generate -- --force` asks; every other generate, bundle, validate and build reads the committed snapshot and reaches nothing.",
  },
  {
    file: "lexicons/sql/src/postgres/live/client.ts",
    primitives: ["database-client-package"],
    phase: "apply",
    destination: "a Postgres server: the one `sql.profiles.<env>` (a `postgres://` URL) or `POSTGRES_URL` binds the environment to",
    why: "The Postgres dialect's client, node-postgres (`pg`), loaded only when a Postgres server is read. `describeResources`, `observeResourcesDeep` and `chant import --from` read the catalog (`pg_catalog`, and `pg_get_*def()` for each object's statement); all reads, in a session with an empty `search_path`. A ClickHouse-only project never loads it.",
  },
  {
    file: "lexicons/azure/scripts/fetch-quickstart-templates.ts",
    primitives: ["fetch"],
    phase: "codegen",
    destination: "the Azure quickstart-templates repository",
    why: "Builds the ARM fixture corpus the azure serializer is tested against; a maintainer script, not part of the lexicon's published surface.",
  },

  // ── audit ──────────────────────────────────────────────────────────────────
  {
    file: "packages/core/src/audit/fetch.ts",
    primitives: ["fetch"],
    phase: "audit",
    destination: "an allowlisted git host's API — GitHub, GitLab or Forgejo",
    why: "The only audit module that touches the network: `chant audit <url>` pulls candidate files so the auditor can run on a URL. Hosts are allowlisted, redirects refused, and file count, size, bytes and time all capped.",
  },

  // ── maintenance ────────────────────────────────────────────────────────────
  {
    file: "packages/core/src/op/emulator-freshness.ts",
    primitives: ["fetch"],
    phase: "maintenance",
    destination: "`api.github.com` release metadata",
    why: "Reports how far behind an emulator's pinned image is. Advisory, never gating, and reached only from `scripts/check-emulator-freshness.ts` — no CLI command calls it.",
  },
  {
    file: "packages/core/src/workspace/conformance/broker.ts",
    primitives: ["fetch"],
    phase: "maintenance",
    destination: "the broker under test, at the base URL its `start(env)` returns",
    why: "The broker conformance suite (#3164) makes each check's request to the broker a maintainer points it at, as a box would. No CLI command or build, lint or apply path imports it; only a broker's own test run does, and chant's own test dials a loopback stand-in.",
  },
  {
    file: "scripts/dogwood-freshness.ts",
    primitives: ["fetch"],
    phase: "maintenance",
    destination: "`api.github.com` commit and tree metadata",
    why: "Compares the committed dogwood pin against upstream for `scripts/check-dogwood-freshness.ts`. The transport is injectable, which is why the comparison half is unit-tested without a network.",
  },
  {
    file: "scripts/generate-gcp-searchable-types.ts",
    primitives: ["fetch"],
    phase: "maintenance",
    destination: "the published Cloud Asset Inventory asset types page on `cloud.google.com`",
    why: "Regenerates `packages/core/src/cloud-lister/gcp-searchable-types.ts`, the asset types Cloud Asset search serves, which the Google Cloud lister names one by one in its coverage. Run by hand with `npm run generate:gcp-searchable-types`; never by a CLI command or a test.",
  },
  {
    file: "scripts/prior-art-sweep.ts",
    primitives: ["fetch"],
    phase: "maintenance",
    destination: "the rule indexes of the tools the audit rules credit: `raw.githubusercontent.com`, `api.github.com` directory listings, and a few tools' own docs sites (checkov.io, PSRule for Azure, the Bicep linter page)",
    why: "Diffs each credited tool's published rule list against `scripts/prior-art/snapshot.json` so a rule that appears or disappears upstream, or a credit whose upstream id no longer resolves, is reported. Run by the monthly `prior-art-sweep` workflow and by hand; never by a CLI command or a test.",
  },
];

// ── The scanner ──────────────────────────────────────────────────────────────

/** Trees the scan covers. Everything shipped, plus this repository's own tooling. */
export const EGRESS_SCAN_ROOTS = ["packages", "lexicons", "scripts", "ops"] as const;

/**
 * Directories the scan does not descend into.
 *
 * `examples` is excluded because those trees are consumer application code —
 * an example's own webhook relay or Solr query client is the example's, not
 * chant's, and cataloguing them would bury the rows that matter. `generated`
 * and `dist` are build output. Test files are excluded by extension below, for
 * the same reason: a test is not a path an adopter runs, and a recording
 * fetch mock in one would read as a network caller. `e2e` holds the helpers
 * the `*.e2e.test.ts` files share (chant #2956: the grafana lexicon's
 * container helpers, which poll the containers they start on localhost), and
 * is skipped for the same reason as the test files themselves.
 *
 * Dot-directories are skipped too (chant #3176). Round-trip and init tests
 * create throwaway projects such as `.roundtrip-tmp-*` and `.init-template-*`
 * inside a package and delete them when done, and a scan that ran in parallel
 * failed on a file deleted between listing and reading. No shipped code lives
 * in a dot-directory under the scan roots.
 */
export const EGRESS_SCAN_SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "generated",
  "examples",
  "__fixtures__",
  "__snapshots__",
  "coverage",
  ".git",
  "e2e",
]);

/** Client-side symbols per builtin. `createServer` is deliberately absent. */
const BUILTIN_EGRESS_SYMBOLS: Record<string, { primitive: EgressPrimitive; symbols: Set<string> | "any" }> = {
  "node:http": { primitive: "node:http", symbols: new Set(["request", "get", "Agent", "ClientRequest"]) },
  "node:https": { primitive: "node:https", symbols: new Set(["request", "get", "Agent", "ClientRequest"]) },
  "node:net": { primitive: "node:net", symbols: new Set(["connect", "createConnection", "Socket"]) },
  "node:tls": { primitive: "node:tls", symbols: new Set(["connect", "TLSSocket"]) },
  "node:dns": { primitive: "node:dns", symbols: "any" },
  "node:dns/promises": { primitive: "node:dns", symbols: "any" },
};

/** Third-party HTTP clients. None are dependencies today; importing one is the point of the check. */
const HTTP_CLIENT_PACKAGES = new Set(["undici", "axios", "got", "node-fetch", "ky", "superagent", "phin", "needle"]);
const DATABASE_CLIENT_PACKAGES = new Set(["pg"]);
const SDK_CLIENT_PACKAGES = new Set(["e2b"]);
/** A dynamic `import("pkg")`, the way a lexicon loads a driver or an SDK only when it is used. */
const DYNAMIC_IMPORT = /\bimport\(\s*["']([^"']+)["']\s*\)/g;

export interface ScannedSite {
  file: string;
  primitives: EgressPrimitive[];
}

function walk(dir: string, out: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || EGRESS_SCAN_SKIP_DIRS.has(entry.name)) continue;
      walk(full, out);
    } else if (/\.(m?ts|mjs)$/.test(entry.name) && !/\.d\.ts$/.test(entry.name) && !/\.test\.m?ts$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Tokens after which a `/` divides; after anything else it opens a regular expression. */
const ENDS_EXPRESSION = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.Identifier,
  ts.SyntaxKind.PrivateIdentifier,
  ts.SyntaxKind.ThisKeyword,
  ts.SyntaxKind.SuperKeyword,
  ts.SyntaxKind.TrueKeyword,
  ts.SyntaxKind.FalseKeyword,
  ts.SyntaxKind.NullKeyword,
  ts.SyntaxKind.NumericLiteral,
  ts.SyntaxKind.BigIntLiteral,
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.RegularExpressionLiteral,
  ts.SyntaxKind.CloseParenToken,
  ts.SyntaxKind.CloseBracketToken,
  ts.SyntaxKind.CloseBraceToken,
  ts.SyntaxKind.PlusPlusToken,
  ts.SyntaxKind.MinusMinusToken,
]);

const LITERAL_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.RegularExpressionLiteral,
]);

/**
 * The source with its comments removed and, with `blank`, each string,
 * template piece and regular expression replaced by `""`. TypeScript's own
 * scanner reads it, so a `/*` inside a string (`'+refs/heads/*:refs/...'`), a
 * quote inside a regular expression and a template nested in a template's
 * `${}` are read as the code means them, which no regex pass manages.
 */
function scrub(source: string, blank: boolean): string {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source);
  const templateBraces: number[] = [];
  let braces = 0;
  let previous = ts.SyntaxKind.Unknown;
  let out = "";
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if ((kind === ts.SyntaxKind.SlashToken || kind === ts.SyntaxKind.SlashEqualsToken) && !ENDS_EXPRESSION.has(previous)) {
      kind = scanner.reScanSlashToken();
    } else if (kind === ts.SyntaxKind.OpenBraceToken) {
      braces++;
    } else if (kind === ts.SyntaxKind.CloseBraceToken) {
      if (templateBraces.length > 0 && templateBraces[templateBraces.length - 1] === braces) {
        templateBraces.pop();
        kind = scanner.reScanTemplateToken(false);
      } else {
        braces--;
      }
    }
    if (kind === ts.SyntaxKind.TemplateHead || kind === ts.SyntaxKind.TemplateMiddle) templateBraces.push(braces);

    if (kind === ts.SyntaxKind.SingleLineCommentTrivia || kind === ts.SyntaxKind.MultiLineCommentTrivia) {
      out += scanner.getTokenText().replace(/[^\n]/g, "");
      continue;
    }
    out += blank && LITERAL_KINDS.has(kind) ? '""' : scanner.getTokenText();
    if (kind !== ts.SyntaxKind.WhitespaceTrivia && kind !== ts.SyntaxKind.NewLineTrivia) previous = kind;
  }
  return out;
}

/** Comments removed; string and template contents preserved (import specifiers live there). */
function stripComments(source: string): string {
  return scrub(source, false);
}

/**
 * Comments, strings, template literals and regular expressions blanked. Init
 * templates and docs embed `fetch(...)` as string content; without this the
 * scan would report the module that *describes* a fetch alongside the one
 * that performs it.
 */
function blankLiterals(source: string): string {
  return scrub(source, true);
}

/**
 * The global `fetch` used as a VALUE: `fetch(url)`, `?? fetch`, `= fetch`.
 * `typeof fetch` is excluded: a parameter typed as a fetch is indirection, and
 * the value still comes from whoever called it.
 *
 * So is `fetch` as the name of something being declared: a method
 * (`async fetch() {}`, the git-backed snapshot stores' `fetch()` that runs
 * `git fetch`), an object literal's key (`fetch: async () => {}`), a class
 * field, a parameter or a binding. Those name a member, not the global; the
 * regex this replaced counted them and listed the snapshot stores and a test
 * harness's fake as network callers. Reading the syntax tree tells the two
 * apart where a regex over the text cannot.
 *
 * An options type's `fetch?: X` still counts. That is how a module says it
 * takes an injectable fetch and hands it on, and the catalogue keeps a row
 * for each such pass-through (`gate-resume.ts`, `fly-release.ts`) naming the
 * module that dials.
 */
function usesGlobalFetch(source: string): boolean {
  const file = ts.createSourceFile("scan.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (ts.isIdentifier(node) && node.text === "fetch" && isValueReference(node)) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function isValueReference(id: ts.Identifier): boolean {
  const parent = id.parent;
  // `globalThis.fetch` is the global; `this.medium.fetch` and `opts.fetch` are not.
  if (ts.isPropertyAccessExpression(parent) && parent.name === id) {
    return ts.isIdentifier(parent.expression) && parent.expression.text === "globalThis";
  }
  if (ts.isQualifiedName(parent) || ts.isTypeQueryNode(parent) || ts.isTypeOfExpression(parent)) return false;
  if (ts.isBindingElement(parent) && (parent.name === id || parent.propertyName === id)) return false;
  if (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isImportSpecifier(parent) ||
      ts.isEnumMember(parent)) &&
    parent.name === id
  ) {
    return false;
  }
  return true;
}

const IMPORT_STATEMENT = /import\s+([\s\S]*?)\s+from\s*["']([^"']+)["']|import\s*["']([^"']+)["']/g;

interface ImportBindings {
  named: string[];
  /** Namespace or default binding, if any — `import net from "node:net"`. */
  object?: string;
}

function parseImportClause(clause: string): ImportBindings {
  const bindings: ImportBindings = { named: [] };
  const braced = clause.match(/\{([\s\S]*)\}/);
  if (braced) {
    for (const part of braced[1].split(",")) {
      const name = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim();
      if (name) bindings.named.push(name);
    }
  }
  const outside = clause.replace(/\{[\s\S]*\}/, "").replace(/^type\s+/, "");
  const nsMatch = outside.match(/\*\s+as\s+([\w$]+)/);
  if (nsMatch) bindings.object = nsMatch[1];
  else {
    const defaultMatch = outside.match(/^\s*([\w$]+)\s*,?\s*$/);
    if (defaultMatch) bindings.object = defaultMatch[1];
  }
  return bindings;
}

/** The network primitives one module's source reaches for. */
export function egressPrimitivesIn(source: string): EgressPrimitive[] {
  const found = new Set<EgressPrimitive>();
  const code = blankLiterals(source);
  const withStrings = stripComments(source);

  if (usesGlobalFetch(source)) found.add("fetch");

  for (const match of withStrings.matchAll(DYNAMIC_IMPORT)) {
    if (DATABASE_CLIENT_PACKAGES.has(match[1]!)) found.add("database-client-package");
    if (SDK_CLIENT_PACKAGES.has(match[1]!)) found.add("sdk-client-package");
  }

  for (const match of withStrings.matchAll(IMPORT_STATEMENT)) {
    const specifier = match[2] ?? match[3];
    if (!specifier) continue;
    if (DATABASE_CLIENT_PACKAGES.has(specifier)) {
      found.add("database-client-package");
      continue;
    }
    if (SDK_CLIENT_PACKAGES.has(specifier)) {
      found.add("sdk-client-package");
      continue;
    }

    const bare = specifier.replace(/^node:/, "");
    if (HTTP_CLIENT_PACKAGES.has(bare) || HTTP_CLIENT_PACKAGES.has(specifier)) {
      found.add("http-client-package");
      continue;
    }

    const builtin = BUILTIN_EGRESS_SYMBOLS[specifier];
    if (!builtin) continue;
    if (builtin.symbols === "any") {
      found.add(builtin.primitive);
      continue;
    }
    const clause = match[1];
    if (clause === undefined) continue;
    const { named, object } = parseImportClause(clause);
    if (named.some((n) => (builtin.symbols as Set<string>).has(n))) {
      found.add(builtin.primitive);
      continue;
    }
    // A namespace or default import only counts when a client symbol is
    // actually reached through it — `http.createServer(...)` listens, it does
    // not dial.
    if (object) {
      for (const symbol of builtin.symbols as Set<string>) {
        if (new RegExp(`\\b${object}\\s*\\.\\s*${symbol}\\b`).test(code)) {
          found.add(builtin.primitive);
          break;
        }
      }
    }
  }

  return [...found].sort();
}

/** Every module under {@link EGRESS_SCAN_ROOTS} that reaches a network primitive. */
export function scanEgressSites(repoRoot: string): ScannedSite[] {
  const sites: ScannedSite[] = [];
  for (const root of EGRESS_SCAN_ROOTS) {
    for (const file of walk(join(repoRoot, root))) {
      let code: string;
      try {
        code = readFileSync(file, "utf-8");
      } catch (error) {
        // Deleted since the walk listed it, by a test cleaning up in parallel.
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw error;
      }
      const primitives = egressPrimitivesIn(code);
      if (primitives.length > 0) {
        sites.push({ file: relative(repoRoot, file).split(sep).join("/"), primitives });
      }
    }
  }
  return sites.sort((a, b) => a.file.localeCompare(b.file));
}

// ── The generated docs block ─────────────────────────────────────────────────

// MDX parses `<` as the start of a tag, so an HTML comment fails to parse
// where this block lives. `{/* … */}` is MDX's own comment form.
export const EGRESS_CATALOGUE_START = "{/* GENERATED:egress-catalogue:start */}";
export const EGRESS_CATALOGUE_END = "{/* GENERATED:egress-catalogue:end */}";

/** Escape a table cell so a pipe in a reason never breaks the row. */
function cell(text: string): string {
  return text.replace(/\|/g, "\\|");
}

/** The whole marker-delimited section: the offline table, the shell-outs, and the catalogue by phase. */
export function renderEgressCatalogueBlock(): string {
  const lines: string[] = [EGRESS_CATALOGUE_START, ""];

  lines.push("## Phases with no egress", "");
  lines.push(
    "A guarded row is executed by `test/no-egress.e2e.test.ts` over every project in the example corpus, with `net.Socket.prototype.connect` and `globalThis.fetch` replaced by throwing stubs. Adding a network call to one of these paths fails that test.",
    "",
  );
  lines.push("| Command | Behaviour | Guarded by test |", "|---|---|---|");
  for (const phase of OFFLINE_PHASES) {
    lines.push(`| \`${cell(phase.command)}\` | ${cell(phase.note)} | ${phase.guarded ? "yes" : "static scan only"} |`);
  }
  lines.push("");

  lines.push("## Shell-outs on those paths", "");
  lines.push(
    "An in-process guard says nothing about a child process, so the offline phases' shell-outs are enumerated instead. The guard records every spawn and fails on a binary that is not listed here.",
    "",
    "**Reaches a network** is the column to read. Two of these do, and both are conditional — they need a declaration or a flag that a project either has or does not. Nothing else spawned on an offline path leaves the machine.",
    "",
  );
  lines.push("| Binary | Spawned by | Reaches a network | What it does |", "|---|---|---|---|");
  for (const shellOut of OFFLINE_SHELL_OUTS) {
    const reach = shellOut.reachesNetwork ? (shellOut.conditional ? "yes, conditionally" : "yes") : "no";
    lines.push(
      `| \`${cell(shellOut.binary)}\` | \`${cell(shellOut.from)}\` | ${reach} | ${cell(shellOut.note)} |`,
    );
  }
  lines.push("");

  lines.push("## Phases that do reach the network", "");
  for (const phase of EGRESS_PHASES) {
    const sites = EGRESS_CATALOGUE.filter((site) => site.phase === phase.id);
    const shellOuts = NETWORK_SHELL_OUTS.filter((shellOut) => shellOut.phase === phase.id);
    lines.push(`### ${phase.label}`, "", phase.summary, "");
    if (sites.length > 0) {
      lines.push("| Module | Primitive | Destination | Why |", "|---|---|---|---|");
      for (const site of sites) {
        lines.push(
          `| \`${cell(site.file)}\` | ${site.primitives.map((p) => `\`${cell(p)}\``).join(", ")} | ${cell(site.destination)} | ${cell(site.why)} |`,
        );
      }
      lines.push("");
    }
    if (shellOuts.length > 0) {
      lines.push("| Command | Spawns | Module | Destination | Why |", "|---|---|---|---|---|");
      for (const shellOut of shellOuts) {
        lines.push(
          `| \`${cell(shellOut.command)}\` | \`${cell(`${shellOut.binary} ${shellOut.subcommand}`)}\` | \`${cell(shellOut.file)}\` | ${cell(shellOut.destination)} | ${cell(shellOut.why)} |`,
        );
      }
      lines.push("");
    }
  }

  lines.push(
    `**${EGRESS_CATALOGUE.length} modules** across ${EGRESS_SCAN_ROOTS.map((root) => `\`${root}/\``).join(", ")} call a network primitive directly. Every other module that reaches the network does so through one of them, or through a child process listed on this page.`,
  );
  lines.push("", EGRESS_CATALOGUE_END);
  return lines.join("\n");
}

/** Extract the current marker-delimited block (markers included) from a doc's raw text. */
export function extractEgressCatalogueBlock(doc: string): string {
  const start = doc.indexOf(EGRESS_CATALOGUE_START);
  const end = doc.indexOf(EGRESS_CATALOGUE_END);
  if (start === -1 || end === -1) {
    throw new Error(
      `egress-catalogue markers not found — expected both "${EGRESS_CATALOGUE_START}" and "${EGRESS_CATALOGUE_END}" in the doc`,
    );
  }
  return doc.slice(start, end + EGRESS_CATALOGUE_END.length);
}

/** Replace the marker-delimited block in `doc` with a freshly rendered one. */
export function replaceEgressCatalogueBlock(doc: string): string {
  return doc.replace(extractEgressCatalogueBlock(doc), renderEgressCatalogueBlock());
}

/**
 * Every doc that publishes the catalogue, relative to the repo root. The list
 * is the contract: the generator refreshes each entry and the guard asserts
 * each entry, so a second page stating the same thing cannot go stale beside
 * the generated one.
 */
export const EGRESS_CATALOGUE_DOCS = ["docs/src/content/docs/reference/network-egress.mdx"] as const;
