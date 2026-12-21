import { describe, test, expect } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { commandRegistry, helpText, parseArgs, waitForStreamDrain } from "./main";
import { resolveCommand, type CommandDef, type ParsedArgs } from "./registry";

describe("parseArgs", () => {
  // #2377 — the level reaches the engine verbatim, so parsing must not
  // normalise it, and an empty one must not read as "predict at nothing".
  test("takes --traffic as an opaque level, and refuses an empty one", () => {
    expect(parseArgs(["graph", "--live", "--overlay"]).traffic).toBeUndefined();
    expect(parseArgs(["graph", "--live", "--overlay", "--traffic", "100 rps, p50"]).traffic).toBe("100 rps, p50");
    // Spacing, casing and punctuation are the engine's to interpret.
    expect(parseArgs(["graph", "--traffic", "1000rps p99"]).traffic).toBe("1000rps p99");
    expect(() => parseArgs(["graph", "--traffic"])).toThrow(/--traffic needs a level/);
  });

  test("--before-script is repeatable and keeps its order; --image takes a reference (#4002)", () => {
    const args = parseArgs(["build", "--components", "--generate", "forgejo", "--image", "node:22-bookworm", "--before-script", "npm ci", "--before-script", "-x"]);
    expect(args.image).toBe("node:22-bookworm");
    expect(args.beforeScript).toEqual(["npm ci", "-x"]);
    expect(() => parseArgs(["build", "--before-script"])).toThrow(/--before-script needs a shell line/);
  });

  test("--skip-undeclarable reaches live import (#3911)", () => {
    expect(parseArgs(["import", "--from", "prod"]).skipUndeclarable).toBeUndefined();
    expect(parseArgs(["import", "--from", "prod", "--skip-undeclarable"]).skipUndeclarable).toBe(true);
  });

  test("import --index takes a selection: --type, --name, repeatable --tag, --select, --all (#4524)", () => {
    const args = parseArgs(["import", "--index", "i.json", "--type", "AWS::S3::Bucket,AWS::IAM::Role", "--tag", "team=a", "--tag", "env=prod", "--select", "ids.json", "--all"]);
    expect(args).toMatchObject({ command: "import", index: "i.json", selectType: "AWS::S3::Bucket,AWS::IAM::Role", selectTags: ["team=a", "env=prod"], selectAddress: "ids.json", all: true });
    expect(() => parseArgs(["import", "--index", "i.json", "--tag", "team"])).toThrow(/--tag needs key=value/);
  });

  test("--fold and --no-fold set the tri-state fold option (#1134)", () => {
    expect(parseArgs(["build", "src"]).fold).toBeUndefined();
    expect(parseArgs(["build", "src", "--fold"]).fold).toBe(true);
    expect(parseArgs(["build", "src", "--no-fold"]).fold).toBe(false);
  });

  // #2192 — #2130 deleted `-p/--profile` with the Temporal runtime, on the
  // belief nothing outside it read the flag. #2124 had already documented it
  // for fountain, so the flag is back and reaches the runtime seam.
  test("-p/--profile carries the runtime's connection profile (#2124)", () => {
    expect(parseArgs(["run", "prod-apply", "--on", "fountain"]).profile).toBeUndefined();
    expect(parseArgs(["run", "prod-apply", "--on", "fountain", "--profile", "staging"]).profile).toBe("staging");
    expect(parseArgs(["run", "prod-apply", "--on", "fountain", "-p", "staging"]).profile).toBe("staging");
    // The joined form `splitJoinedFlags` rewrites into two tokens.
    expect(parseArgs(["run", "prod-apply", "--profile=staging"]).profile).toBe("staging");
  });

  test("--namespace carries the live read's namespace default (#1629)", () => {
    expect(parseArgs(["graph", "--live", "--env", "prod"]).namespace).toBeUndefined();
    expect(parseArgs(["graph", "--live", "--env", "prod", "--namespace", "app-b"]).namespace).toBe("app-b");
    expect(parseArgs(["lifecycle", "diff", "prod", "--live", "--namespace", "app-b"]).namespace).toBe("app-b");
    // A missing value would otherwise swallow the next flag and read from a
    // namespace called `--overlay`.
    expect(() => parseArgs(["graph", "--live", "--namespace"])).toThrow(/--namespace needs a namespace/);
    expect(() => parseArgs(["graph", "--live", "--namespace", "--overlay"])).toThrow(/--namespace needs a namespace/);
  });

  test("parses command as first positional arg", () => {
    const result = parseArgs(["build"]);
    expect(result.command).toBe("build");
    expect(result.path).toBe(".");
    expect(result.help).toBe(false);
  });

  test("parses path as second positional arg (defaults to '.')", () => {
    const result = parseArgs(["build", "./infra"]);
    expect(result.command).toBe("build");
    expect(result.path).toBe("./infra");
  });

  test("defaults path to '.' when not provided", () => {
    const result = parseArgs(["build"]);
    expect(result.path).toBe(".");
  });

  test("parses --help flag", () => {
    const result = parseArgs(["--help"]);
    expect(result.help).toBe(true);
  });

  test("parses -h flag", () => {
    const result = parseArgs(["-h"]);
    expect(result.help).toBe(true);
  });

  test("parses --version and -V (#2701)", () => {
    expect(parseArgs(["--version"]).version).toBe(true);
    expect(parseArgs(["-V"]).version).toBe(true);
    expect(parseArgs(["build"]).version).toBeUndefined();
    expect(() => parseArgs(["--version=1"])).toThrow();
  });

  test("parses --output with value", () => {
    const result = parseArgs(["build", "--output", "stack.json"]);
    expect(result.output).toBe("stack.json");
    expect(result.command).toBe("build");
  });

  test("parses -o with value", () => {
    const result = parseArgs(["build", "-o", "stack.json"]);
    expect(result.output).toBe("stack.json");
  });

  test("parses --format with json value", () => {
    const result = parseArgs(["build", "--format", "json"]);
    expect(result.format).toBe("json");
  });

  test("parses --format with yaml value", () => {
    const result = parseArgs(["build", "--format", "yaml"]);
    expect(result.format).toBe("yaml");
  });

  test("parses -f with json value", () => {
    const result = parseArgs(["build", "-f", "json"]);
    expect(result.format).toBe("json");
  });

  test("parses -f with yaml value", () => {
    const result = parseArgs(["build", "-f", "yaml"]);
    expect(result.format).toBe("yaml");
  });

  test("accepts any format value (validation done per-command)", () => {
    const result = parseArgs(["build", "--format", "xml"]);
    expect(result.format).toBe("xml"); // format is passed as-is to main
  });

  test("accepts invalid format values (validation done per-command)", () => {
    const result = parseArgs(["build", "-f", "invalid"]);
    expect(result.format).toBe("invalid"); // format is passed as-is to main
  });

  test("parses graph --detail as a number", () => {
    const result = parseArgs(["graph", "--format", "ir", "--detail", "1"]);
    expect(result.detail).toBe(1);
  });

  test("parses graph --lens with a kind:target value", () => {
    const result = parseArgs(["graph", "--format", "ir", "--lens", "blast:vpc"]);
    expect(result.lens).toBe("blast:vpc");
  });

  test("parses graph --up and --down flags", () => {
    const result = parseArgs(["graph", "--lens", "blast:vpc", "--up", "--down"]);
    expect(result.up).toBe(true);
    expect(result.down).toBe(true);
  });

  test("parses graph --components --format ir --projection <lexicon>", () => {
    const result = parseArgs(["graph", "--components", "--format", "ir", "--projection", "gitlab"]);
    expect(result.components).toBe(true);
    expect(result.projection).toBe("gitlab");
  });

  test("combines multiple options", () => {
    const result = parseArgs([
      "build",
      "./infra",
      "--output",
      "stack.json",
      "--format",
      "yaml",
      "--help",
    ]);
    expect(result.command).toBe("build");
    expect(result.path).toBe("./infra");
    expect(result.output).toBe("stack.json");
    expect(result.format).toBe("yaml");
    expect(result.help).toBe(true);
  });

  test("handles options in different order", () => {
    const result = parseArgs([
      "--output",
      "stack.json",
      "build",
      "--format",
      "yaml",
      "./infra",
    ]);
    expect(result.command).toBe("build");
    expect(result.path).toBe("./infra");
    expect(result.output).toBe("stack.json");
    expect(result.format).toBe("yaml");
  });

  test("handles empty args array", () => {
    const result = parseArgs([]);
    expect(result.command).toBe("");
    expect(result.path).toBe(".");
    expect(result.output).toBe(undefined);
    expect(result.format).toBe(""); // no format specified, defaults applied per-command in main()
    expect(result.help).toBe(false);
  });

  test("throws on an unknown bare flag instead of silently ignoring it (chant #1127)", () => {
    // Was "ignores unknown flags" — pinned the old silent-drop as intended
    // behavior. #1127 flips it: an unrecognized `--flag` is a hard error.
    expect(() => parseArgs(["build", "--unknown", "value"])).toThrow(/Unknown flag: --unknown/);
  });

  test("unknown flag error points at --help", () => {
    expect(() => parseArgs(["build", "--unknown"])).toThrow(/--help/);
  });

  test("throws on an unknown joined flag (--unknown=value)", () => {
    expect(() => parseArgs(["build", "--unknown=value"])).toThrow(/Unknown flag: --unknown/);
  });

  test("an unknown short flag is refused like an unknown long one (#4369)", () => {
    // Was "unknown short flags are still silently ignored": `-x` vanished and
    // the next token became the path. #4369 refuses it with the #1127 message.
    expect(() => parseArgs(["build", "-x", "value"])).toThrow(/Unknown flag: -x\nRun "chant --help"/);
    expect(() => parseArgs(["search", "kind:X", "-q"])).toThrow(/Unknown flag: -q/);
  });

  test("a search query that opens with -> is the positional, not a dropped flag (#4369)", () => {
    expect(parseArgs(["search", "->kind:Bucket"]).path).toBe("->kind:Bucket");
    const explained = parseArgs(["search", "->kind:Bucket", "--explain"]);
    expect(explained.path).toBe("->kind:Bucket");
    expect(explained.explain).toBe(true);
    expect(parseArgs(["search", "--explain", "->*[via=subnet_id]kind:aws_vpc"]).path).toBe("->*[via=subnet_id]kind:aws_vpc");
    // Unchanged: the in-edge spelling and a leading space always worked.
    expect(parseArgs(["search", "<-kind:Bucket"]).path).toBe("<-kind:Bucket");
    expect(parseArgs(["search", " ->kind:Bucket"]).path).toBe(" ->kind:Bucket");
    // A known short flag still parses as one.
    expect(parseArgs(["search", "->kind:Bucket", "-v"]).verbose).toBe(true);
  });

  test("-- ends flag parsing: what follows is positional, unsplit (#4369)", () => {
    const r = parseArgs(["search", "--json", "--", "-kind:X", "--explain"]);
    expect(r.path).toBe("-kind:X");
    expect(r.extraPositional).toBe("--explain");
    expect(r.explain).toBeUndefined();
    expect(r.json).toBe(true);
    expect(parseArgs(["search", "--", "--x=y"]).path).toBe("--x=y");
  });

  test("parses --watch flag", () => {
    const result = parseArgs(["build", "--watch"]);
    expect(result.watch).toBe(true);
    expect(result.command).toBe("build");
  });

  test("parses -w flag", () => {
    const result = parseArgs(["build", "-w"]);
    expect(result.watch).toBe(true);
  });

  test("watch defaults to false", () => {
    const result = parseArgs(["build"]);
    expect(result.watch).toBe(false);
  });

  test("combines --watch with other options", () => {
    const result = parseArgs(["build", "./infra", "--watch", "--format", "yaml"]);
    expect(result.watch).toBe(true);
    expect(result.command).toBe("build");
    expect(result.path).toBe("./infra");
    expect(result.format).toBe("yaml");
  });

  test("parses --watch with lint command", () => {
    const result = parseArgs(["lint", "./infra/", "-w"]);
    expect(result.watch).toBe(true);
    expect(result.command).toBe("lint");
    expect(result.path).toBe("./infra/");
  });

  test("parses extraPositional as third positional arg", () => {
    const result = parseArgs(["init", "lexicon", "k8s"]);
    expect(result.command).toBe("init");
    expect(result.path).toBe("lexicon");
    expect(result.extraPositional).toBe("k8s");
  });

  test("parses extraPositional2 as fourth positional arg", () => {
    const result = parseArgs(["init", "lexicon", "k8s", "./my-path"]);
    expect(result.command).toBe("init");
    expect(result.path).toBe("lexicon");
    expect(result.extraPositional).toBe("k8s");
    expect(result.extraPositional2).toBe("./my-path");
  });

  test("extraPositional2 is undefined when only 3 positional args", () => {
    const result = parseArgs(["dev", "generate", "."]);
    expect(result.command).toBe("dev");
    expect(result.path).toBe("generate");
    expect(result.extraPositional).toBe(".");
    expect(result.extraPositional2).toBe(undefined);
  });

  test("positionals keeps every positional after the command, for workspace box listing set <member> (#3308)", () => {
    const result = parseArgs(["workspace", "box", "listing", "set", "app", "--from", "-", "--cover", "c.png", "--cover-path", "app/c.png"]);
    expect(result.positionals).toEqual(["box", "listing", "set", "app"]);
    expect(result).toMatchObject({ path: "box", extraPositional: "listing", migrateFrom: "-", cover: "c.png", coverPath: "app/c.png" });
    expect(() => parseArgs(["workspace", "box", "listing", "set", "app", "--cover"])).toThrow(/--cover needs/);
  });

  test("workspace wip takes --label and --branch, with its verb and snapshot as positionals (#3172)", () => {
    const save = parseArgs(["workspace", "wip", "save", "--label", "turn:3", "--by", "github:alex", "--json"]);
    expect(save).toMatchObject({ positionals: ["wip", "save"], label: "turn:3", by: "github:alex", json: true });
    expect(resolveCommand(save, commandRegistry)?.def.name).toBe("workspace wip");
    expect(parseArgs(["workspace", "wip", "restore", "abc123"]).positionals).toEqual(["wip", "restore", "abc123"]);
    expect(parseArgs(["workspace", "wip", "--branch", "chant/work/W-1", "--json"])).toMatchObject({ branch: "chant/work/W-1", json: true });
    expect(() => parseArgs(["workspace", "wip", "save", "--label"])).toThrow(/--label needs/);
    expect(() => parseArgs(["workspace", "wip", "--branch"])).toThrow(/--branch needs/);
  });

  // ── components release/status flags (#568) ──────────────────────────────

  test("parses --component, --digest, --git-sha, --run-id, --actor for components release", () => {
    const result = parseArgs([
      "components", "release", "prod",
      "--component", "search-service",
      "--digest", "sha256:abc123",
      "--git-sha", "deadbeef",
      "--run-id", "run-1",
      "--actor", "alice",
    ]);
    expect(result.command).toBe("components");
    expect(result.path).toBe("release");
    expect(result.extraPositional).toBe("prod");
    expect(result.component).toBe("search-service");
    expect(result.digest).toBe("sha256:abc123");
    expect(result.gitSha).toBe("deadbeef");
    expect(result.runId).toBe("run-1");
    expect(result.actor).toBe("alice");
  });

  test("parses --release-plan for components release, distinct from --plan (#2300)'s approval-digest flag (ws-055, #2733)", () => {
    const result = parseArgs([
      "components", "release", "prod",
      "--component", "search-service",
      "--release-plan", "plan.json",
      "--actor", "alice",
    ]);
    expect(result.releasePlanFile).toBe("plan.json");
    expect(result.digest).toBeUndefined();
    expect(result.plan).toBeUndefined();
  });

  test("--digest repeats for components promote, and --digest-file is parsed (#2602)", () => {
    const promote = parseArgs([
      "components", "promote", "--from", "staging", "--to", "prod",
      "--digest", "api=sha256:a", "--digest", "web=sha256:w",
    ]);
    expect(promote.digests).toEqual(["api=sha256:a", "web=sha256:w"]);
    expect(promote.digest).toBe("web=sha256:w");

    const run = parseArgs(["run", "--components", "api", "--env", "staging", "--digest-file", "api.digest"]);
    expect(run.digestFile).toBe("api.digest");
  });

  test("parses --compare-to and --live for components status", () => {
    const result = parseArgs(["components", "status", "prod", "--compare-to", "staging", "--live", "--json"]);
    expect(result.command).toBe("components");
    expect(result.path).toBe("status");
    expect(result.extraPositional).toBe("prod");
    expect(result.compareTo).toBe("staging");
    expect(result.live).toBe(true);
    expect(result.json).toBe(true);
  });

  test("parses --op, --since and --limit for operator log (#2029)", () => {
    const result = parseArgs([
      "operator", "log", "--env", "staging", "--op", "staging-converge",
      "--since", "2026-01-01T00:00:00Z", "--limit", "20", "--json",
    ]);
    expect(result.command).toBe("operator");
    expect(result.path).toBe("log");
    expect(result.env).toBe("staging");
    expect(result.op).toBe("staging-converge");
    expect(result.since).toBe("2026-01-01T00:00:00Z");
    expect(result.limit).toBe(20);
    expect(result.json).toBe(true);
  });

  test("parses --url for approve (#2028)", () => {
    const result = parseArgs(["approve", "fountain-apply", "rollout-gate", "--url", "https://github.com/org/repo/pull/1"]);
    expect(result.url).toBe("https://github.com/org/repo/pull/1");
  });

  test("parses the ref gate's --ref, --hook, --git-dir and --ledger (#4867)", () => {
    const result = parseArgs(["workspace", "ref-gate", "install", "--hook", "pre-receive", "--git-dir", "/srv/x.git", "--ref", "refs/heads/main", "--ledger", "l.jsonl"]);
    expect(result).toMatchObject({ hook: "pre-receive", gitDir: "/srv/x.git", ref: "refs/heads/main", ledger: "l.jsonl" });
    expect(() => parseArgs(["workspace", "ref-gate", "check", "--ref"])).toThrow(/--ref needs a value/);
  });

  test("parses --rule (repeated) and --reason for an override (#3760)", () => {
    const result = parseArgs(["approve", "policy-override", "prod", "--rule", "no-drop", "--rule", "no-lock", "--reason", "the table is empty"]);
    expect(result.rules).toEqual(["no-drop", "no-lock"]);
    expect(result.reason).toBe("the table is empty");
    expect(() => parseArgs(["approve", "policy-override", "prod", "--rule"])).toThrow(/--rule needs a rule id/);
    expect(() => parseArgs(["approve", "policy-override", "prod", "--reason"])).toThrow(/--reason needs the text/);
  });

  // ── --no-release-record (#597) ───────────────────────────────────────────

  test("emulator up --image/--network/--setting/--loopback parse, and a missing value is refused (#3952)", () => {
    const a = parseArgs([
      "emulator", "up", "--image", "floci/floci:1.6.0", "--network", "loom",
      "--setting", "FLOCI_A=1", "--setting", "FLOCI_B=2", "--loopback",
    ]);
    expect(a.image).toBe("floci/floci:1.6.0");
    expect(a.network).toBe("loom");
    expect(a.setting).toEqual(["FLOCI_A=1", "FLOCI_B=2"]);
    expect(a.loopback).toBe(true);
    expect(parseArgs(["emulator", "up", "--setting=FLOCI_A=1"]).setting).toEqual(["FLOCI_A=1"]);
    expect(() => parseArgs(["emulator", "up", "--image"])).toThrow(/--image needs an image reference/);
    expect(() => parseArgs(["emulator", "up", "--network", "--json"])).toThrow(/--network needs a Docker network name/);
    expect(() => parseArgs(["emulator", "up", "--setting"])).toThrow(/--setting needs a value/);
    expect(() => parseArgs(["emulator", "up", "--loopback=yes"])).toThrow();
  });

  test("--promote-to <env> sets promoteTo, and a missing value is refused (#2575)", () => {
    expect(parseArgs(["build", "--components", "--generate", "github", "--promote-to", "prod"]).promoteTo).toBe("prod");
    expect(() => parseArgs(["build", "--components", "--generate", "github", "--promote-to"])).toThrow(/--promote-to needs an environment/);
    expect(() => parseArgs(["build", "--promote-to", "--env", "x"])).toThrow(/--promote-to needs an environment/);
  });

  test("--promote-to outside build --components --generate is refused, naming the flags it needs (#2603)", () => {
    const needs = /--promote-to needs build --components --generate <lexicon>/;
    expect(() => parseArgs(["build", "--promote-to", "prod"])).toThrow(needs);
    expect(() => parseArgs(["build", "--components", "--promote-to", "prod"])).toThrow(needs);
    expect(() => parseArgs(["build", "--generate", "github", "--promote-to", "prod"])).toThrow(needs);
    expect(() => parseArgs(["run", "--components", "all", "--generate", "github", "--promote-to", "prod"])).toThrow(needs);
    expect(() => parseArgs(["components", "promote", "--from", "staging", "--promote-to", "prod"])).toThrow(needs);
    // Flag order does not matter: the check runs once the whole line is parsed.
    expect(parseArgs(["build", "--promote-to", "prod", "--generate", "gitlab", "--components"]).promoteTo).toBe("prod");
  });

  test("parses --no-release-record for run --components", () => {
    const result = parseArgs(["run", "--components", "search-service", "--env", "staging", "--no-release-record"]);
    expect(result.components).toBe(true);
    expect(result.env).toBe("staging");
    expect(result.noReleaseRecord).toBe(true);
  });

  test("--no-release-record is undefined (not false) when omitted", () => {
    const result = parseArgs(["run", "--components", "search-service"]);
    expect(result.noReleaseRecord).toBeUndefined();
  });

  test("parses --no-record for run <op> and run --components, apart from --no-release-record (#3955)", () => {
    expect(parseArgs(["run", "smoke", "--no-record"])).toMatchObject({ path: "smoke", noRecord: true });
    const components = parseArgs(["run", "--components", "svc", "--no-record"]);
    expect(components).toMatchObject({ components: true, noRecord: true });
    expect(components.noReleaseRecord).toBeUndefined();
    expect(parseArgs(["run", "smoke"]).noRecord).toBeUndefined();
  });

  // ── --progress-json (M3, behold roadmap) ─────────────────────────────────

  test("parses --progress-json for run --components", () => {
    const result = parseArgs(["run", "--components", "search-service", "--env", "staging", "--progress-json"]);
    expect(result.components).toBe(true);
    expect(result.env).toBe("staging");
    expect(result.progressJson).toBe(true);
  });

  test("--progress-json is undefined (not false) when omitted", () => {
    const result = parseArgs(["run", "--components", "search-service"]);
    expect(result.progressJson).toBeUndefined();
  });

  // ── --param / --params-file (chant #1064) ────────────────────────────────

  test("parses a single --param as a one-element array", () => {
    const result = parseArgs(["build", "src", "--param", "tier=production"]);
    expect(result.param).toEqual(["tier=production"]);
  });

  test("repeated --param accumulates in order", () => {
    const result = parseArgs(["build", "src", "--param", "tier=production", "--param", "env=staging"]);
    expect(result.param).toEqual(["tier=production", "env=staging"]);
  });

  test("--param is undefined when omitted", () => {
    const result = parseArgs(["build", "src"]);
    expect(result.param).toBeUndefined();
  });

  test("parses --params-file with a path", () => {
    const result = parseArgs(["build", "src", "--params-file", "./params.json"]);
    expect(result.paramsFile).toBe("./params.json");
  });

  test("plain --param name=value is unaffected", () => {
    const result = parseArgs(["build", "src", "--param", "tier=production"]);
    expect(result.param).toEqual(["tier=production"]);
  });

  // ── generic --flag=value joined form (chant #1127) ────────────────────────
  // #1118 taught this parser to hard-error `--param=name=value` specifically,
  // because it was the one flag known (from #1118's investigation) to sit
  // behind a silent drop. #1127's audit found the drop was general — every
  // value-taking flag shares it — so the fix is general too: split any
  // `--flag=value` token at its first `=` and re-dispatch as `--flag` +
  // `value`, the exact shape every branch below already handles. This
  // supersedes #1118's `--param=` hard error entirely: the joined form is now
  // just as valid as the space-separated one, for every flag, not a rejected
  // special case for one flag.

  test("--param=name=value now works instead of throwing — joined form matches the space-separated form", () => {
    const result = parseArgs(["build", "src", "--param=tier=production"]);
    expect(result.param).toEqual(["tier=production"]);
  });

  test("--env=value joined form works", () => {
    const result = parseArgs(["build", "src", "--env=staging"]);
    expect(result.env).toBe("staging");
  });

  test("--format=value joined form works", () => {
    const result = parseArgs(["build", "src", "--format=yaml"]);
    expect(result.format).toBe("yaml");
  });

  test("--lexicon=value joined form works", () => {
    const result = parseArgs(["build", "src", "--lexicon=aws"]);
    expect(result.lexicon).toBe("aws");
  });

  test("repeated --param=name=value (joined) accumulates in order, same as space-separated", () => {
    const result = parseArgs(["build", "src", "--param=tier=production", "--param=env=staging"]);
    expect(result.param).toEqual(["tier=production", "env=staging"]);
  });

  test("joined form only splits on the FIRST '=' — a value containing '=' is preserved whole", () => {
    // --param's own value shape is `name=value`, so `--param=tier=production`
    // must split into flag `--param` + value `tier=production`, not further
    // fragment on the second `=`.
    const result = parseArgs(["build", "src", "--param=tier=production=east"]);
    expect(result.param).toEqual(["tier=production=east"]);
  });

  test("joined form works mixed with space-separated flags in the same invocation", () => {
    const result = parseArgs(["build", "src", "--env=prod", "--format", "json", "--lexicon=k8s"]);
    expect(result.env).toBe("prod");
    expect(result.format).toBe("json");
    expect(result.lexicon).toBe("k8s");
  });

  // ── boolean-only flag given a joined value (chant #1127) ──────────────────
  // Decision: reject it. A boolean flag (--fold, --watch, --json, ...) has no
  // value slot — its branch just sets a field to `true` and never consumes a
  // following token. Silently coercing "true"/"false" would need to invent
  // parsing rules (what about "1", "yes", mixed case?) for a form none of
  // this CLI's flags need; silently dropping the value and reinterpreting it
  // as the next positional (a path, a component name, ...) is exactly the
  // silent misparse #1127 closes. So it errors, naming the flag as boolean.

  test("a boolean flag given a joined value throws, naming the flag as boolean", () => {
    expect(() => parseArgs(["build", "src", "--fold=true"])).toThrow(/--fold is a boolean flag/);
  });

  test("boolean-with-value error does not silently reinterpret the value as a positional", () => {
    expect(() => parseArgs(["build", "src", "--watch=false"])).toThrow(/--watch is a boolean flag/);
  });

  test("--json=1 (another boolean flag) also throws", () => {
    expect(() => parseArgs(["run", "myop", "--json=1"])).toThrow(/--json is a boolean flag/);
  });

  test("--fold-rank has the same context-sensitive bare-vs-path behavior as --report (#1083)", () => {
    // Bare --fold-rank is the boolean (print the ranked report); --fold-rank
    // <path> is the collapsed-format export destination.
    const bare = parseArgs(["build", "src", "--fold", "--fold-rank"]);
    expect(bare.foldRank).toBe(true);
    expect(bare.foldRankCollapsedFile).toBeUndefined();

    const withPath = parseArgs(["build", "src", "--fold", "--fold-rank", "out.collapsed"]);
    expect(withPath.foldRankCollapsedFile).toBe("out.collapsed");
    expect(withPath.foldRank).toBeUndefined();

    // A following flag (not a path) keeps the bare-boolean reading.
    const beforeFlag = parseArgs(["build", "src", "--fold-rank", "--verbose"]);
    expect(beforeFlag.foldRank).toBe(true);
    expect(beforeFlag.verbose).toBe(true);
  });

  test("--fold-rank=<path> (joined form) resolves the same as the space-separated one", () => {
    const result = parseArgs(["build", "src", "--fold-rank=out.collapsed"]);
    expect(result.foldRankCollapsedFile).toBe("out.collapsed");
    expect(result.foldRank).toBeUndefined();
  });

  test("--report keeps its context-sensitive bare-vs-value behavior when joined", () => {
    // --report is deliberately not in the boolean-reject set: bare --report is
    // a boolean (`run`), but --report <path> is a SARIF destination (migrate).
    // The joined form should resolve the same way the space-separated one does.
    const result = parseArgs(["migrate", "wf.yml", "--report=out.sarif"]);
    expect(result.reportFile).toBe("out.sarif");
    expect(result.report).toBeUndefined();
  });
});

// ── resolveCommand tests ──────────────────────────────────────────

describe("resolveCommand", () => {
  const noop = async () => 0;

  const testRegistry: CommandDef[] = [
    { name: "build", handler: noop },
    { name: "dev generate", requiresPlugins: true, handler: noop },
    { name: "dev publish", requiresPlugins: true, handler: noop },
    { name: "serve lsp", handler: noop },
    { name: "init", handler: noop },
    { name: "init lexicon", handler: noop },
    { name: "dev", handler: noop },
    { name: "lifecycle plan", handler: noop },
    { name: "lifecycle", handler: noop },
    { name: "components status", handler: noop },
    { name: "components release", handler: noop },
    { name: "components", handler: noop },
  ];

  function makeArgs(overrides: Partial<ParsedArgs>): ParsedArgs {
    return {
      command: "",
      path: ".",
      format: "",
      fix: false,
      watch: false,
      verbose: false,
      help: false,
      live: false,
      ...overrides,
    };
  }

  test("resolves simple command", () => {
    const result = resolveCommand(makeArgs({ command: "build" }), testRegistry);
    expect(result).not.toBeNull();
    expect(result!.def.name).toBe("build");
    expect(result!.compound).toBe(false);
  });

  test("resolves compound command (dev generate)", () => {
    const result = resolveCommand(makeArgs({ command: "dev", path: "generate" }), testRegistry);
    expect(result).not.toBeNull();
    expect(result!.def.name).toBe("dev generate");
    expect(result!.compound).toBe(true);
  });

  test("resolves compound command (serve lsp)", () => {
    const result = resolveCommand(makeArgs({ command: "serve", path: "lsp" }), testRegistry);
    expect(result).not.toBeNull();
    expect(result!.def.name).toBe("serve lsp");
    expect(result!.compound).toBe(true);
  });

  test("resolves compound command (init lexicon)", () => {
    const result = resolveCommand(makeArgs({ command: "init", path: "lexicon" }), testRegistry);
    expect(result).not.toBeNull();
    expect(result!.def.name).toBe("init lexicon");
    expect(result!.compound).toBe(true);
  });

  test("falls back to simple when compound doesn't match", () => {
    const result = resolveCommand(makeArgs({ command: "dev", path: "unknown" }), testRegistry);
    expect(result).not.toBeNull();
    expect(result!.def.name).toBe("dev");
    expect(result!.compound).toBe(false);
  });

  test("resolves init without lexicon subcommand", () => {
    const result = resolveCommand(makeArgs({ command: "init", path: "." }), testRegistry);
    expect(result).not.toBeNull();
    expect(result!.def.name).toBe("init");
    expect(result!.compound).toBe(false);
  });

  test("returns null for unknown command", () => {
    const result = resolveCommand(makeArgs({ command: "foobar" }), testRegistry);
    expect(result).toBeNull();
  });

  test("compound takes priority over simple match", () => {
    const result = resolveCommand(makeArgs({ command: "dev", path: "generate" }), testRegistry);
    expect(result!.def.name).toBe("dev generate");
    expect(result!.compound).toBe(true);
  });

  test("`lc` is an alias for `lifecycle` (compound)", () => {
    const result = resolveCommand(makeArgs({ command: "lc", path: "plan" }), testRegistry);
    expect(result!.def.name).toBe("lifecycle plan");
    expect(result!.compound).toBe(true);
  });

  test("`lc` is an alias for `lifecycle` (simple)", () => {
    const result = resolveCommand(makeArgs({ command: "lc" }), testRegistry);
    expect(result!.def.name).toBe("lifecycle");
    expect(result!.compound).toBe(false);
  });

  test("`sync` is an alias for `update` (#3988)", () => {
    const result = resolveCommand(makeArgs({ command: "sync" }), [...testRegistry, { name: "update", handler: noop }]);
    expect(result!.def.name).toBe("update");
    expect(result!.compound).toBe(false);
  });

  test("`sync <path>` resolves to `update` with the path kept (#3988)", () => {
    const result = resolveCommand(makeArgs({ command: "sync", path: "./proj" }), [...testRegistry, { name: "update", handler: noop }]);
    expect(result!.def.name).toBe("update");
    expect(result!.compound).toBe(false);
  });

  test("resolves components status as compound command", () => {
    const result = resolveCommand(makeArgs({ command: "components", path: "status" }), testRegistry);
    expect(result!.def.name).toBe("components status");
    expect(result!.compound).toBe(true);
  });

  test("resolves components release as compound command", () => {
    const result = resolveCommand(makeArgs({ command: "components", path: "release" }), testRegistry);
    expect(result!.def.name).toBe("components release");
    expect(result!.compound).toBe(true);
  });

  test("falls back to unknown components subcommand handler", () => {
    const result = resolveCommand(makeArgs({ command: "components", path: "bogus" }), testRegistry);
    expect(result!.def.name).toBe("components");
    expect(result!.compound).toBe(false);
  });

  test("resolves run status as compound command", () => {
    const registry: CommandDef[] = [
      { name: "run list", handler: noop },
      { name: "run status", handler: noop },
      { name: "run signal", handler: noop },
      { name: "run cancel", handler: noop },
      { name: "run log", handler: noop },
      { name: "run", handler: noop },
    ];
    const result = resolveCommand(makeArgs({ command: "run", path: "status" }), registry);
    expect(result!.def.name).toBe("run status");
    expect(result!.compound).toBe(true);
  });

  test("resolves run <name> as simple command", () => {
    const registry: CommandDef[] = [
      { name: "run list", handler: noop },
      { name: "run status", handler: noop },
      { name: "run", handler: noop },
    ];
    const result = resolveCommand(makeArgs({ command: "run", path: "alb-deploy" }), registry);
    expect(result!.def.name).toBe("run");
    expect(result!.compound).toBe(false);
  });
});

describe("--temporal, removed in #2116", () => {
  // #2204 removed the bridge that caught the flag ahead of the parser and
  // exited 2. Both spellings now take the same route any other unrecognised
  // flag takes, and nothing in the CLI knows the word.
  test("both spellings fail as an unknown flag, like any other unrecognised flag", () => {
    expect(() => parseArgs(["run", "alb-deploy", "--temporal"])).toThrow(/Unknown flag: --temporal/);
    expect(() => parseArgs(["run", "alb-deploy", "--temporal=true"])).toThrow(/Unknown flag: --temporal/);
    // The message and the throw match what an invented flag gets.
    expect(() => parseArgs(["run", "alb-deploy", "--nonesuch"])).toThrow(/Unknown flag: --nonesuch/);
  });
});

describe("parseArgs — run flags", () => {
  test("parses --report flag", () => {
    const result = parseArgs(["run", "alb-deploy", "--report"]);
    expect(result.command).toBe("run");
    expect(result.path).toBe("alb-deploy");
    expect(result.report).toBe(true);
  });

  test("report is undefined when not provided", () => {
    const result = parseArgs(["run", "alb-deploy"]);
    expect(result.report).toBe(undefined);
  });

  test("run signal parses op name and signal into positionals", () => {
    const result = parseArgs(["run", "signal", "alb-deploy", "gate-dns"]);
    expect(result.command).toBe("run");
    expect(result.path).toBe("signal");
    expect(result.extraPositional).toBe("alb-deploy");
    expect(result.extraPositional2).toBe("gate-dns");
  });
});

describe("workspace records (#2546)", () => {
  test("parses --kind, --current, --at and --json", () => {
    const args = parseArgs(["workspace", "records", "--kind", "docs/k.kind.mjs", "--current", "--at", "HEAD~1", "--json"]);
    expect(args).toMatchObject({ command: "workspace", path: "records", kind: "docs/k.kind.mjs", current: true, at: "HEAD~1", json: true });
    expect(parseArgs(["workspace", "records", "--kind=docs/k.kind.mjs"]).kind).toBe("docs/k.kind.mjs");
    expect(parseArgs(["workspace", "records"]).current).toBeUndefined();
    expect(() => parseArgs(["workspace", "records", "--kind"])).toThrow(/--kind needs a kind file/);
    expect(() => parseArgs(["workspace", "records", "--kind", "--json"])).toThrow(/--kind needs a kind file/);
  });

  test("resolves to the records command, and anything else under workspace to its fallback", () => {
    expect(resolveCommand(parseArgs(["workspace", "records", "--kind", "k.mjs"]), commandRegistry)?.def.name).toBe("workspace records");
    expect(resolveCommand(parseArgs(["workspace", "no-such-subcommand"]), commandRegistry)?.def.name).toBe("workspace");
  });

  // #2525 rule 5: the workspace code loads only when a workspace command runs.
  // The level-0 goldens catch it at run time; this catches it in review.
  test("main.ts never imports workspace code statically", () => {
    const source = readFileSync(join(import.meta.dirname, "main.ts"), "utf-8");
    expect(source).not.toMatch(/^import[^;]*from\s+["'][^"']*workspace/m);
    expect(source).toMatch(/await import\("\.\.\/workspace\/records-cli"\)/);
  });
});

describe("workspace graph --composites (#2662)", () => {
  test("parses as a boolean on workspace graph", () => {
    const args = parseArgs(["workspace", "graph", "--composites", "--at", "HEAD", "--json"]);
    expect(args).toMatchObject({ command: "workspace", path: "graph", composites: true, at: "HEAD", json: true });
    expect(() => parseArgs(["workspace", "graph", "--composites=yes"])).toThrow();
    expect(resolveCommand(args, commandRegistry)?.def.name).toBe("workspace graph");
  });
});

describe("workspace graph --intent (#2651)", () => {
  test("parses the region and every --kind, in order", () => {
    const args = parseArgs(["workspace", "graph", "--intent", "app/server.mjs:3-7", "--kind", "a.kind.mjs", "--kind", "b.kind.mjs", "--at", "HEAD", "--json"]);
    expect(args).toMatchObject({ command: "workspace", path: "graph", intent: "app/server.mjs:3-7", kinds: ["a.kind.mjs", "b.kind.mjs"], kind: "b.kind.mjs", at: "HEAD", json: true });
    expect(parseArgs(["workspace", "graph", "--intent=app"]).intent).toBe("app");
    expect(() => parseArgs(["workspace", "graph", "--intent"])).toThrow(/--intent needs a region/);
    expect(() => parseArgs(["workspace", "graph", "--intent", "--json"])).toThrow(/--intent needs a region/);
    expect(resolveCommand(args, commandRegistry)?.def.name).toBe("workspace graph");
  });
});

describe("workspace check --changes (#2773)", () => {
  test("parses the range, the work item and the severity", () => {
    const args = parseArgs(["workspace", "check", "--changes", "main..HEAD", "--work", "W-001", "--severity", "fail", "--json"]);
    expect(args).toMatchObject({ command: "workspace", path: "check", changes: "main..HEAD", work: "W-001", severity: "fail", json: true });
    expect(() => parseArgs(["workspace", "check", "--changes"])).toThrow(/--changes needs a range/);
    expect(() => parseArgs(["workspace", "check", "--changes", "main", "--severity"])).toThrow(/--severity needs off, warn or fail/);
    expect(resolveCommand(args, commandRegistry)?.def.name).toBe("workspace check");
  });
});

describe("workspace init and ls (#2534)", () => {
  test("resolve to their commands in the one workspace group, with the directory as extra positional", () => {
    const ls = parseArgs(["workspace", "ls", "examples", "--at", "HEAD", "--json"]);
    expect(ls).toMatchObject({ command: "workspace", path: "ls", extraPositional: "examples", at: "HEAD", json: true });
    expect(resolveCommand(ls, commandRegistry)?.def.name).toBe("workspace ls");
    const init = parseArgs(["workspace", "init", "--name", "acme", "--yes"]);
    expect(init).toMatchObject({ command: "workspace", path: "init", selectName: "acme", yes: true });
    expect(resolveCommand(init, commandRegistry)?.def.name).toBe("workspace init");
    expect(commandRegistry.filter((c) => c.name === "workspace" || c.name.startsWith("workspace ")).map((c) => c.name).sort()).toEqual([
      "workspace",
      "workspace admit",
      "workspace adopt-lineage",
      "workspace agent",
      "workspace audit",
      "workspace box",
      "workspace build",
      "workspace check",
      "workspace drift",
      "workspace evidence",
      "workspace exit",
      "workspace export",
      "workspace graph",
      "workspace hash-index",
      "workspace host",
      "workspace import",
      "workspace init",
      "workspace lineage",
      "workspace lint",
      "workspace lock",
      "workspace ls",
      "workspace member",
      "workspace member-run",
      "workspace metrics",
      "workspace patch",
      "workspace pin",
      "workspace points",
      "workspace promote",
      "workspace records",
      "workspace ref-gate",
      "workspace run",
      "workspace runs",
      "workspace search",
      "workspace signers",
      "workspace state",
      "workspace status",
      "workspace train",
      "workspace trust",
      "workspace upgrade",
      "workspace verify",
      "workspace versions",
      "workspace wip",
      "workspace work",
    ]);
  });

  test("run and train take their targets and flags (#2554)", () => {
    const run = parseArgs(["workspace", "run", "api/deploy", "web/deploy", "--gate", "release", "--env", "prod"]);
    expect(run).toMatchObject({ command: "workspace", path: "run", positionals: ["run", "api/deploy", "web/deploy"], gate: "release", env: "prod" });
    expect(resolveCommand(run, commandRegistry)?.def.name).toBe("workspace run");
    expect(parseArgs(["workspace", "run", "--dependents-of", "network", "--op", "deploy"])).toMatchObject({ dependentsOf: "network", op: "deploy" });
    expect(() => parseArgs(["workspace", "run", "--dependents-of"])).toThrow(/--dependents-of needs a member/);
    const train = parseArgs(["workspace", "train", "prod", "--pin", "api=v2", "--pin", "web=v1"]);
    expect(train).toMatchObject({ positionals: ["train", "prod"], pins: ["api=v2", "web=v1"] });
    expect(resolveCommand(train, commandRegistry)?.def.name).toBe("workspace train");
    expect(() => parseArgs(["workspace", "train", "prod", "--pin", "api"])).toThrow(/--pin needs a member and a release/);
    // #4037: a train's promote, and a member's promote that only plans.
    expect(parseArgs(["workspace", "train", "promote", "prod", "train-1", "--gate", "train-prod"])).toMatchObject({ positionals: ["train", "promote", "prod", "train-1"], gate: "train-prod" });
    expect(parseArgs(["components", "promote", "--to", "prod", "--release", "v1", "--plan-only"])).toMatchObject({ release: "v1", planOnly: true });
    // #5119: a train's promote across repositories, moved on from a member's answer.
    expect(parseArgs(["workspace", "train", "promote", "prod", "train-1", "--continue", "--json"])).toMatchObject({ positionals: ["train", "promote", "prod", "train-1"], continueTrain: true, json: true });
    expect(parseArgs(["workspace", "lint", "--cross-root", "--format", "json"])).toMatchObject({ path: "lint", crossRoot: true, format: "json" });
  });

  test("adopt-lineage, hash-index, versions and upgrade --source take their flags (#2551)", () => {
    const adopt = parseArgs(["workspace", "adopt-lineage", "app", "--from", "acme/starter#svc", "--tags", "v*", "--index", "i.json", "--param", "name=x", "--dry-run"]);
    expect(adopt).toMatchObject({ command: "workspace", path: "adopt-lineage", extraPositional: "app", migrateFrom: "acme/starter#svc", tags: "v*", index: "i.json", param: ["name=x"], dryRun: true });
    expect(resolveCommand(adopt, commandRegistry)?.def.name).toBe("workspace adopt-lineage");
    expect(parseArgs(["workspace", "versions", "--available", "--template", "x"])).toMatchObject({ path: "versions", available: true, template: "x" });
    expect(parseArgs(["workspace", "upgrade", "--source", "acme/upstream", "--to", "v2.0.0"])).toMatchObject({ source: "acme/upstream", migrateTo: "v2.0.0" });
    expect(() => parseArgs(["workspace", "adopt-lineage", "--tags"])).toThrow(/--tags needs a tag glob/);
    expect(() => parseArgs(["workspace", "upgrade", "--source", "--to"])).toThrow(/--source needs a template/);
  });

  test("export, import and admit take their arguments (#2552)", () => {
    const exp = parseArgs(["workspace", "export", "app,design", "--to", "out", "--param", "domain=example.com", "--dry-run", "--json"]);
    expect(exp).toMatchObject({ command: "workspace", path: "export", extraPositional: "app,design", migrateTo: "out", param: ["domain=example.com"], dryRun: true, json: true });
    expect(resolveCommand(exp, commandRegistry)?.def.name).toBe("workspace export");
    const imp = parseArgs(["workspace", "import", "../copy", "--remove"]);
    expect(imp).toMatchObject({ path: "import", extraPositional: "../copy", remove: true });
    expect(resolveCommand(imp, commandRegistry)?.def.name).toBe("workspace import");
    const admit = parseArgs(["workspace", "admit", "ret-0123456789ab", "--note", "returned from the studio"]);
    expect(admit).toMatchObject({ path: "admit", extraPositional: "ret-0123456789ab", note: "returned from the studio" });
    expect(resolveCommand(admit, commandRegistry)?.def.name).toBe("workspace admit");
  });

  test("workspace work takes its verb, id and lease flags (#2732)", () => {
    const claim = parseArgs(["workspace", "work", "claim", "W-001", "--holder", "a", "--ttl", "60", "--json"]);
    expect(claim).toMatchObject({ command: "workspace", path: "work", extraPositional: "claim", extraPositional2: "W-001", holder: "a", ttl: "60", json: true });
    expect(resolveCommand(claim, commandRegistry)?.def.name).toBe("workspace work");
    expect(parseArgs(["workspace", "work", "release", "W-001", "--holder=a", "--token", "t", "--outcome", "done"])).toMatchObject({ holder: "a", token: "t", outcome: "done" });
    expect(() => parseArgs(["workspace", "work", "claim", "W-001", "--holder"])).toThrow(/--holder needs a value/);
  });

  test("graph --intent takes --record in place of a region", () => {
    expect(parseArgs(["workspace", "graph", "--intent", "--record", "studio-008", "--json"])).toMatchObject({ intent: "", record: "studio-008", json: true });
    expect(parseArgs(["workspace", "graph", "--intent", "app/server.mjs"])).toMatchObject({ intent: "app/server.mjs" });
    expect(() => parseArgs(["workspace", "graph", "--intent", "--json"])).toThrow(/--intent needs a region/);
    expect(() => parseArgs(["workspace", "graph", "--intent", "--record"])).toThrow(/--record needs a record id/);
  });

  test("patch takes a range, --path and --max-bytes", () => {
    const patch = parseArgs(["workspace", "patch", "main...chant/work/W-001", "--path", "app", "--path", "docs/a.md", "--max-bytes", "4096", "--json"]);
    expect(patch).toMatchObject({ command: "workspace", path: "patch", extraPositional: "main...chant/work/W-001", paths: ["app", "docs/a.md"], maxBytes: 4096, json: true });
    expect(resolveCommand(patch, commandRegistry)?.def.name).toBe("workspace patch");
    expect(() => parseArgs(["workspace", "patch", "HEAD", "--max-bytes", "0"])).toThrow(/--max-bytes needs a whole number/);
    expect(parseArgs(["workspace", "patch", "--worktree", "--path", "docs/a.md", "--json"])).toMatchObject({ command: "workspace", path: "patch", worktree: true, paths: ["docs/a.md"], json: true });
  });

  test("run takes --work <id> for an Op with a work lease (#2748)", () => {
    expect(parseArgs(["run", "dispatch", "--work", "W-001", "--holder", "box/dispatch@h"])).toMatchObject({ command: "run", path: "dispatch", work: "W-001", holder: "box/dispatch@h" });
    expect(() => parseArgs(["run", "dispatch", "--work"])).toThrow(/--work needs a work item id/);
    expect(parseArgs(["plan", "policy", "--resolve-from", "/x", "p"])).toMatchObject({ resolveFrom: "/x" });
    expect(parseArgs(["plan", "policy", "--resolve-from=/x", "p"])).toMatchObject({ resolveFrom: "/x" });
    expect(() => parseArgs(["plan", "policy", "--resolve-from"])).toThrow(/--resolve-from needs a directory/);
  });

  test("load their modules only when they run", () => {
    const source = readFileSync(join(import.meta.dirname, "main.ts"), "utf-8");
    expect(source).toMatch(/await import\("\.\.\/workspace\/init"\)/);
    expect(source).toMatch(/await import\("\.\.\/workspace\/ls"\)/);
  });
});

describe("workspace points (ws-058, #2739)", () => {
  test("ask and answer take their flags, and --by repeats", () => {
    const ask = parseArgs(["workspace", "points", "ask", "slice-tier", "--inputs", "in.json", "--response", "r.json", "--subject", "W-001", "--dry-run"]);
    expect(ask).toMatchObject({ path: "points", extraPositional: "ask", extraPositional2: "slice-tier", inputs: "in.json", response: "r.json", subject: "W-001", dryRun: true });
    expect(resolveCommand(ask, commandRegistry)?.def.name).toBe("workspace points");
    expect(parseArgs(["workspace", "points", "ask", "p", "--inputs", "-"]).inputs).toBe("-");
    const answer = parseArgs(["workspace", "points", "answer", "slice-tier-0123456789ab", "--answer", "medium", "--by", "alice", "--by", "bob"]);
    expect(answer).toMatchObject({ extraPositional: "answer", answer: "medium", bys: ["alice", "bob"] });
    expect(parseArgs(["workspace", "points", "--open", "--json"])).toMatchObject({ open: true, json: true });
    expect(() => parseArgs(["workspace", "points", "ask", "p", "--response", "--json"])).toThrow(/--response needs a JSON file/);
    // #3815: --store ledger holds the question on chant/lifecycle.
    expect(parseArgs(["workspace", "points", "ask", "p", "--inputs", "-", "--store", "ledger"]).store).toBe("ledger");
    expect(() => parseArgs(["workspace", "points", "ask", "p", "--store", "git"])).toThrow(/--store is tree .* or ledger/);
  });
});

describe("workspace status (#2544)", () => {
  test("takes the environment as extra positional, a directory after it, and --compare-to", () => {
    const status = parseArgs(["workspace", "status", "staging", "apps", "--compare-to", "prod", "--json"]);
    expect(status).toMatchObject({ command: "workspace", path: "status", extraPositional: "staging", extraPositional2: "apps", compareTo: "prod", json: true });
    expect(resolveCommand(status, commandRegistry)?.def.name).toBe("workspace status");
    // --compare-to --live parses, so the command can say live isn't read yet.
    expect(parseArgs(["workspace", "status", "prod", "--compare-to", "--live"]).compareTo).toBe("--live");
  });

  test("loads its module only when it runs", () => {
    const source = readFileSync(join(import.meta.dirname, "main.ts"), "utf-8");
    expect(source).toMatch(/await import\("\.\.\/workspace\/status"\)/);
  });
});

describe("waitForStreamDrain", () => {
  // Minimal writable stub — just the surface waitForStreamDrain reads.
  function fakeStream(len: number): NodeJS.WriteStream & { writableLength: number } {
    const s = new EventEmitter() as unknown as NodeJS.WriteStream & { writableLength: number };
    s.writableLength = len;
    (s as { writableEnded: boolean }).writableEnded = false;
    (s as { destroyed: boolean }).destroyed = false;
    return s;
  }

  test("resolves immediately when nothing is buffered (e.g. a TTY)", async () => {
    await expect(waitForStreamDrain(fakeStream(0))).resolves.toBeUndefined();
  });

  test("waits through drains until the buffer is actually empty", async () => {
    const s = fakeStream(1000);
    let done = false;
    const p = waitForStreamDrain(s).then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    // A drain while still buffered must NOT resolve (large one-shot write, kernel
    // took a slice, more remains) — it re-arms.
    s.emit("drain");
    await Promise.resolve();
    expect(done).toBe(false);
    // Fully flushed now.
    s.writableLength = 0;
    s.emit("drain");
    await p;
    expect(done).toBe(true);
  });

  test("resolves on error so a reader that closed early (EPIPE) can't hang exit", async () => {
    const s = fakeStream(500);
    const p = waitForStreamDrain(s);
    s.emit("error", new Error("EPIPE"));
    await expect(p).resolves.toBeUndefined();
  });

  test("resolves on close as well", async () => {
    const s = fakeStream(500);
    const p = waitForStreamDrain(s);
    s.emit("close");
    await expect(p).resolves.toBeUndefined();
  });
});

describe("per-member commands and the root refusal (#2537)", () => {
  test("--root-only is a boolean, and --member repeats and splits on commas", () => {
    expect(parseArgs(["build", "--root-only"]).rootOnly).toBe(true);
    expect(parseArgs(["lint", "src"]).rootOnly).toBeUndefined();
    expect(() => parseArgs(["build", "--root-only=yes"])).toThrow();
    const args = parseArgs(["workspace", "lint", "--member", "api,web", "--member", "examples", "--format", "sarif"]);
    expect(args).toMatchObject({ command: "workspace", path: "lint", members: ["api", "web", "examples"], format: "sarif" });
    expect(() => parseArgs(["workspace", "build", "--member"])).toThrow(/--member needs a member or group name/);
  });

  test("workspace build, lint, audit and graph resolve to their commands", () => {
    for (const verb of ["build", "lint", "audit", "graph"]) {
      expect(resolveCommand(parseArgs(["workspace", verb, "some/dir"]), commandRegistry)?.def.name).toBe(`workspace ${verb}`);
    }
  });

  test("the refusal and the per-member code load only when used", () => {
    const source = readFileSync(join(import.meta.dirname, "main.ts"), "utf-8");
    expect(source).toMatch(/await import\("\.\.\/workspace\/root-refusal"\)/);
    expect(source).toMatch(/await import\("\.\.\/workspace\/member-commands"\)/);
    expect(source).toMatch(/await import\("\.\.\/workspace\/member-run"\)/);
  });
});

describe("chant workspace check --generated (#2641)", () => {
  test("is a boolean flag, distinct from --generate <lexicon>", () => {
    expect(parseArgs(["workspace", "check", "--generated", "--json"])).toMatchObject({ command: "workspace", path: "check", generated: true, json: true });
    expect(parseArgs(["workspace", "check"]).generated).toBeUndefined();
    expect(parseArgs(["build", "--generate", "github"]).generated).toBeUndefined();
    expect(() => parseArgs(["workspace", "check", "--generated=yes"])).toThrow();
  });
});

describe("chant --help", () => {
  test("lists every top-level command in the registry", () => {
    const help = helpText().slice(0, helpText().indexOf("Options:"));
    const listed = new Set([...help.matchAll(/^ {2}([a-z][a-z0-9-]*)\b/gm)].map((m) => m[1]));
    const commands = new Set(commandRegistry.map((def) => def.name.split(" ")[0]));
    expect([...commands].filter((name) => !listed.has(name))).toEqual([]);
  });

  test("names `sync` as the alias of `update` (#3988)", () => {
    const help = helpText().slice(0, helpText().indexOf("Options:"));
    expect(help).toMatch(/^ {2}update \(alias: sync\)/m);
  });
});
