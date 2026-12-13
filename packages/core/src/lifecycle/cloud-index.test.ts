// chant#4532: `chant index <substrate>` and `indexCloud`, moved from behold#1026.
// The refusal of every action flag, the default store location, the pipeline
// (typeListing, deriveEdges, a stamped write) over a fake lister, and that
// nothing is written outside the store. Nothing here opens a socket: the lister
// is faked, or the real one runs over a fake fetcher.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeFetcher, json, refusingChains } from "../cloud-lister/fakes";
import type { ParsedArgs } from "../cli/registry";
import {
  ACTION_FLAGS,
  CLOUD_INDEX_FLOOR,
  chantUserStoreDir,
  findChantProject,
  indexCloud,
  IndexUsageError,
  listCloud,
  parseIndexArgs,
  planIndexStore,
  runCloudIndex,
  scopeAndTarget,
  type CloudScope,
  type IndexStore,
  type ListingResult,
  type RunCloudIndexOptions,
  type StorePlan,
  type SubstrateTarget,
} from "./cloud-index";
import { indexDocumentDigest, type IndexDocument } from "./index-document";
import { createSnapshotStore } from "./snapshot-store";

const ACCOUNT = "000000000000";
const ENDPOINT = "http://localhost:4566";
const EMULATOR_ENV = { AWS_ACCESS_KEY_ID: "test", AWS_SECRET_ACCESS_KEY: "test" };

function listing(scope: CloudScope, startedAt: string): ListingResult {
  const at = startedAt;
  const res = (listedType: string, nativeId: string, properties: Record<string, unknown>) => {
    const location = listedType.startsWith("AWS::IAM::") ? "global" : "us-east-1";
    return {
      id: `aws/${scope.scopeId}/${location}/${listedType}/${nativeId}`,
      listedType,
      location,
      nativeId,
      cloudIds: [{ kind: "import-id" as const, value: nativeId }],
      tags: {},
      properties,
      observedAt: at,
      facts: { cloudIds: [{ kind: "import-id" as const, value: nativeId }], observedAt: at },
    };
  };
  return {
    listing: "v1",
    source: { name: "chant-lister", version: "test" },
    scope,
    startedAt: at,
    completedAt: at,
    resources: [
      res("AWS::S3::Bucket", "web-assets", { BucketName: "web-assets", Arn: "arn:aws:s3:::web-assets" }),
      res("AWS::IAM::Role", "app-role", { RoleName: "app-role", Arn: `arn:aws:iam::${scope.scopeId}:role/app-role` }),
    ],
    coverage: [
      { listedType: "AWS::IAM::Role", location: "global", verdict: "listed" },
      { listedType: "AWS::S3::Bucket", location: "us-east-1", verdict: "listed" },
    ],
    notes: [],
  };
}

/** A lister that records what it was asked and answers {@link listing}, one second later each call. */
function fakeLister(start = "2026-10-26T12:00:00.000Z") {
  const calls: Array<{ scope: CloudScope; target: SubstrateTarget }> = [];
  let t = Date.parse(start);
  return {
    calls,
    list: async (scope: CloudScope, target: SubstrateTarget) => {
      calls.push({ scope, target });
      const at = new Date(t).toISOString();
      t += 1000;
      return listing(scope, at);
    },
  };
}

/** A store that keeps writes in memory, and records each plan it was opened for. */
function fakeStore() {
  const writes: IndexDocument[] = [];
  const opened: StorePlan[] = [];
  const store: IndexStore = {
    kind: "local",
    where: "fake-store",
    writable: true,
    async writeIndex(doc) {
      writes.push(doc);
      const name = `${doc.stamp.observedAt.replace(/[-:]|\.\d{3}/g, "")}-${doc.stamp.digest.slice(0, 12)}.json`;
      return { written: true, path: `${doc.stamp.scopeKey}/${name}` };
    },
    async listIndex() {
      return [];
    },
  };
  return {
    writes,
    opened,
    openStore: async (plan: StorePlan) => {
      opened.push(plan);
      return store;
    },
  };
}

function tempTree() {
  const root = mkdtempSync(join(tmpdir(), "chant-index-"));
  const cwd = join(root, "cwd");
  const home = join(root, "home");
  const xdg = join(root, "xdg");
  for (const d of [cwd, home, xdg]) mkdirSync(d, { recursive: true });
  return { root, cwd, home, xdg };
}

/** Every file under `root`, relative and sorted. */
function files(root: string, rel = ""): string[] {
  const out: string[] = [];
  for (const n of readdirSync(join(root, rel)).sort()) {
    const r = rel ? join(rel, n) : n;
    if (statSync(join(root, r)).isDirectory()) out.push(...files(root, r));
    else out.push(r);
  }
  return out;
}

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, stdout: (s: string) => void out.push(s), stderr: (s: string) => void err.push(s) };
}

const noLexicons: RunCloudIndexOptions["lexicons"] = async () => ({ lexicons: [] });

describe("the floor", () => {
  it("names 0.124.54, where it shipped", () => {
    expect(CLOUD_INDEX_FLOOR).toBe("0.124.54");
  });
});

describe("chant index refuses every action flag", () => {
  it("names the flag, wherever it sits and in either form", () => {
    for (const flag of ACTION_FLAGS) {
      for (const argv of [["aws", flag], [flag, "aws"], ["aws", "--account", ACCOUNT, `${flag}=1`]]) {
        let caught: unknown;
        try {
          parseIndexArgs(argv);
        } catch (e) {
          caught = e;
        }
        expect(caught, `${argv.join(" ")}`).toBeInstanceOf(IndexUsageError);
        expect((caught as IndexUsageError).actionFlag).toBe(flag);
        expect((caught as Error).message).toMatch(/read-only/);
      }
    }
  });

  it("the action flags include every action verb", () => {
    for (const f of ["--apply", "--deploy", "--destroy", "--rollback", "--op", "--approve", "--enable-api", "--yes"]) expect(ACTION_FLAGS).toContain(f);
  });

  it("stops before the lister or the store is touched", async () => {
    const t = tempTree();
    const store = fakeStore();
    const lister = fakeLister();
    const io = capture();
    let lexiconLookups = 0;
    for (const flag of ACTION_FLAGS) {
      const code = await runCloudIndex(["aws", "--account", ACCOUNT, "--regions", "us-east-1", flag], {
        cwd: t.cwd,
        home: t.home,
        env: { ...EMULATOR_ENV, XDG_DATA_HOME: t.xdg },
        stdout: io.stdout,
        stderr: io.stderr,
        list: lister.list,
        openStore: store.openStore,
        lexicons: async () => {
          lexiconLookups++;
          return { lexicons: [] };
        },
      });
      expect(code, flag).toBe(2);
    }
    expect(store.opened).toEqual([]);
    expect(lexiconLookups).toBe(0);
    expect(lister.calls).toEqual([]);
    expect(store.writes).toEqual([]);
    expect(io.out).toEqual([]);
    expect(io.err.join("")).toMatch(/chant index is read-only and refuses --apply/);
    expect(files(t.root)).toEqual([]);
  });

  it("the registry entry refuses an action flag core's parser kept", async () => {
    const { runIndexCommand } = await import("../cli/handlers/index-cloud");
    const args = { command: "index", path: "aws", positionals: ["aws"], format: "", fix: false, watch: false, verbose: false, help: false, live: false, yes: true } as unknown as ParsedArgs;
    const code = await runIndexCommand({ args, plugins: [], serializers: [] });
    expect(code).toBe(2);
  });

  it("an unknown flag is a usage error, not a pass", () => {
    expect(() => parseIndexArgs(["aws", "--frobnicate"])).toThrow(/unknown argument/);
    expect(() => parseIndexArgs(["--account", ACCOUNT])).toThrow(/needs a substrate/);
    expect(() => parseIndexArgs(["digitalocean"])).toThrow(/unknown substrate/);
  });

  it("names the caller's command", () => {
    expect(() => parseIndexArgs(["aws", "--apply"], "behold index")).toThrow(/^behold index is read-only and refuses --apply/);
  });
});

describe("chant index over a fake lister", () => {
  it("lists the scope asked for, types it, derives edges and writes one version", async () => {
    const t = tempTree();
    const store = fakeStore();
    const lister = fakeLister();
    const io = capture();
    const code = await runCloudIndex(
      ["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1,eu-west-1", "--types", "AWS::S3::Bucket,AWS::IAM::Role", "--tag", "team=web"],
      { cwd: t.cwd, home: t.home, env: { ...EMULATOR_ENV, XDG_DATA_HOME: t.xdg }, stdout: io.stdout, stderr: io.stderr, list: lister.list, openStore: store.openStore, lexicons: noLexicons },
    );
    expect(io.err).toEqual([]);
    expect(code).toBe(0);
    expect(lister.calls).toHaveLength(1);
    expect(lister.calls[0].scope).toEqual({
      substrate: "aws",
      scopeId: ACCOUNT,
      locations: ["us-east-1", "eu-west-1"],
      types: ["AWS::S3::Bucket", "AWS::IAM::Role"],
      tagFilter: { team: "web" },
    });
    expect(lister.calls[0].target).toEqual({ substrate: "aws", aws: { endpoint: ENDPOINT, credentials: { accessKeyId: "test", secretAccessKey: "test" } } });
    // The default store is the per-user one (no project, no --store).
    expect(store.opened).toEqual([{ kind: "user", dir: join(t.xdg, "chant") }]);
    expect(store.writes).toHaveLength(1);
    const doc = store.writes[0];
    // chant's typeListing ran: path-style ids, kept as unknown kind with no lexicon.
    expect(doc.graph.nodes.map((n) => n.id).sort()).toEqual([`aws/${ACCOUNT}/global/AWS::IAM::Role/app-role`, `aws/${ACCOUNT}/us-east-1/AWS::S3::Bucket/web-assets`]);
    expect(doc.graph.nodes.every((n) => n.unmappedKind === true)).toBe(true);
    expect(doc.stamp.source).toMatchObject({ kind: "cloud", name: "chant-lister" });
    const text = io.out.join("");
    expect(text).toMatch(/2 nodes \(0 typed, 2 of unknown kind\), 0 derived edges/);
    expect(text).toMatch(/^chant index: wrote \d{8}T\d{6}Z-[0-9a-f]{12}\.json under cloud\/aws\/000000000000\/\S+ in fake-store$/m);
  });

  it("a second run writes a second version", async () => {
    const t = tempTree();
    const store = fakeStore();
    const lister = fakeLister();
    const opts: RunCloudIndexOptions = { cwd: t.cwd, home: t.home, env: { ...EMULATOR_ENV, XDG_DATA_HOME: t.xdg }, stdout: () => {}, stderr: () => {}, list: lister.list, openStore: store.openStore, lexicons: noLexicons };
    expect(await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1"], opts)).toBe(0);
    expect(await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1"], opts)).toBe(0);
    expect(store.writes.map((d) => d.stamp.observedAt)).toEqual(["2026-10-26T12:00:00.000Z", "2026-10-26T12:00:01.000Z"]);
  });

  it("--json prints one object with the verdict fields", async () => {
    const t = tempTree();
    const store = fakeStore();
    const io = capture();
    const code = await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1", "--json"], {
      cwd: t.cwd,
      home: t.home,
      env: { ...EMULATOR_ENV, XDG_DATA_HOME: t.xdg },
      stdout: io.stdout,
      stderr: io.stderr,
      list: fakeLister().list,
      openStore: store.openStore,
      lexicons: noLexicons,
    });
    expect(code).toBe(0);
    const summary = JSON.parse(io.out.join(""));
    expect(summary).toMatchObject({ substrate: "aws", scopeId: ACCOUNT, written: true, nodes: 2, coverage: { listed: 2, notObserved: 0 } });
  });

  const withNotes = (notes: ListingResult["notes"]) => async (scope: CloudScope, target: SubstrateTarget) => ({ ...listing(scope, "2026-10-26T12:00:00.000Z"), notes });
  const runWithNotes = async (notes: ListingResult["notes"], extra: string[] = []) => {
    const t = tempTree();
    const io = capture();
    const code = await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1", ...extra], {
      cwd: t.cwd,
      home: t.home,
      env: { ...EMULATOR_ENV, XDG_DATA_HOME: t.xdg },
      stdout: io.stdout,
      stderr: io.stderr,
      list: withNotes(notes),
      openStore: fakeStore().openStore,
      lexicons: noLexicons,
    });
    expect(code).toBe(0);
    return io.out.join("");
  };
  const disabled = {
    code: "api-disabled" as const,
    message: "Cloud Asset API is disabled on project p, so nothing was listed for it.",
    command: "gcloud services enable cloudasset.googleapis.com --project=p",
  };

  it("prints the command a note carries, and keeps it in --json", async () => {
    const text = await runWithNotes([disabled]);
    expect(text).toContain("  note: Cloud Asset API is disabled on project p");
    expect(text).toContain("    run: gcloud services enable cloudasset.googleapis.com --project=p\n");
    const summary = JSON.parse(await runWithNotes([disabled], ["--json"]));
    expect(summary.notes).toContain(disabled.message);
    expect(summary.noteDetails).toContainEqual({ kind: "api-disabled", message: disabled.message, command: disabled.command });
  });

  it("prints a long run of one kind as one line with a count, and keeps every note in --json", async () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ code: "no-lister" as const, message: `no lister for type ${i}` }));
    const text = await runWithNotes([disabled, ...many]);
    expect(text.match(/note: \d+ no-lister notes/g)).toHaveLength(1);
    expect(text).not.toContain("no lister for type 3");
    expect(text).toContain("note: 6 no-lister notes, for example: no lister for type 0");
    expect(text).toContain("run: gcloud services enable");
    const summary = JSON.parse(await runWithNotes([disabled, ...many], ["--json"]));
    expect(summary.noteDetails.filter((n: { kind?: string }) => n.kind === "no-lister")).toHaveLength(6);
  });

  it("with an endpoint and no static credentials it is refused, and no SDK chain is asked", async () => {
    const t = tempTree();
    const store = fakeStore();
    const chains = refusingChains();
    const fake = fakeFetcher(() => undefined);
    const io = capture();
    const code = await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1"], {
      cwd: t.cwd,
      home: t.home,
      env: { XDG_DATA_HOME: t.xdg },
      stdout: io.stdout,
      stderr: io.stderr,
      listOptions: { fetcher: fake.fetcher, chains, retryDelays: [] },
      openStore: store.openStore,
      lexicons: noLexicons,
    });
    expect(code).toBe(2);
    expect(io.err.join("")).toMatch(/needs static credentials/);
    expect(chains.count).toEqual({ aws: 0, azure: 0, gcp: 0 });
    expect(fake.calls).toEqual([]);
    expect(store.writes).toEqual([]);
  });

  it("the command itself writes nothing: with a fake store the tree is unchanged", async () => {
    const t = tempTree();
    const store = fakeStore();
    await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1"], {
      cwd: t.cwd,
      home: t.home,
      env: { ...EMULATOR_ENV, XDG_DATA_HOME: t.xdg },
      stdout: () => {},
      stderr: () => {},
      list: fakeLister().list,
      openStore: store.openStore,
      lexicons: noLexicons,
    });
    expect(store.writes).toHaveLength(1);
    expect(files(t.root)).toEqual([]);
  });

  it("a read-only store is refused before anything is listed", async () => {
    const lister = fakeLister();
    const io = capture();
    const ro: IndexStore = { kind: "orphan-branch", where: "chant/lifecycle", writable: false, writeIndex: async () => ({ written: false }), listIndex: async () => [] };
    const code = await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1"], {
      env: EMULATOR_ENV,
      stdout: io.stdout,
      stderr: io.stderr,
      list: lister.list,
      openStore: async () => ro,
      lexicons: noLexicons,
    });
    expect(code).toBe(2);
    expect(lister.calls).toEqual([]);
    expect(io.err.join("")).toMatch(/read-only/);
  });
});

describe("indexCloud, the library function", () => {
  it("runs list, typeListing, deriveEdges and one write, and returns all three", async () => {
    const store = fakeStore();
    const lister = fakeLister();
    const scope: CloudScope = { substrate: "aws", scopeId: ACCOUNT, locations: ["us-east-1"], types: "*" };
    const target: SubstrateTarget = { substrate: "aws", aws: { endpoint: ENDPOINT, credentials: { accessKeyId: "test", secretAccessKey: "test" } } };
    const s = await store.openStore({ kind: "user", dir: "/unused" });
    const r = await indexCloud({ scope, target, store: s, lexicons: [], version: "9.9.9" }, { list: lister.list });
    expect(lister.calls).toEqual([{ scope, target }]);
    expect(r.listing.resources).toHaveLength(2);
    expect(r.doc.stamp.scopeKey.startsWith(`cloud/aws/${ACCOUNT}/`)).toBe(true);
    expect(r.write.written).toBe(true);
    expect(store.writes).toEqual([r.doc]);
  });

  it("types through a lexicon's listedTypes and runs its catalog", async () => {
    const store = fakeStore();
    const s = await store.openStore({ kind: "user", dir: "/unused" });
    // A lexicon whose kind for every AWS type is the type itself, with an empty catalog.
    const lexicon = {
      name: "aws",
      listedTypes: { substrate: "aws" as const, kindFor: (t: string) => t },
      referenceCatalog: { identities: [], refs: [] },
    };
    const r = await indexCloud(
      {
        scope: { substrate: "aws", scopeId: ACCOUNT, locations: ["us-east-1"], types: "*" },
        target: { substrate: "aws", aws: { endpoint: ENDPOINT, credentials: { accessKeyId: "test", secretAccessKey: "test" } } },
        store: s,
        lexicons: [lexicon],
      },
      { list: fakeLister().list },
    );
    expect(r.doc.graph.nodes.map((n) => n.kind).sort()).toEqual(["AWS::IAM::Role", "AWS::S3::Bucket"]);
    expect(r.doc.graph.nodes.some((n) => n.unmappedKind === true)).toBe(false);
    // Whatever a catalog draws is derived; an empty one draws nothing.
    expect(r.doc.graph.edges).toEqual([]);
  });

  it("a store whose write throws is an IndexWriteError, after the listing", async () => {
    const { IndexWriteError } = await import("./cloud-index");
    const boom: IndexStore = { kind: "local", where: "x", writable: true, writeIndex: async () => { throw new Error("disk full"); }, listIndex: async () => [] };
    await expect(
      indexCloud(
        { scope: { substrate: "aws", scopeId: ACCOUNT, locations: ["us-east-1"], types: "*" }, target: { substrate: "aws", aws: { endpoint: ENDPOINT, credentials: { accessKeyId: "t", secretAccessKey: "t" } } }, store: boom, lexicons: [] },
        { list: fakeLister().list },
      ),
    ).rejects.toBeInstanceOf(IndexWriteError);
  });
});

describe("declared types with no listed counterpart", () => {
  const scope: CloudScope = { substrate: "aws", scopeId: ACCOUNT, locations: ["us-east-1"], types: "*" };
  const target: SubstrateTarget = { substrate: "aws", aws: { endpoint: ENDPOINT, credentials: { accessKeyId: "test", secretAccessKey: "test" } } };
  const declared = [
    { type: "aws_route53_record", reason: "no listed type answers for it" },
    { type: "aws_iam_role_policy_attachment", reason: "an attachment has no listed object" },
    { type: "aws_route53_record", reason: "a second reason is dropped" },
    { type: "AWS::S3::Bucket", reason: "a type the coverage already holds is left out" },
    { type: " ", reason: "an empty name is left out" },
  ];

  it("are written into the version's coverage after the read's own entries, sorted, once each, and the digest covers them", async () => {
    const store = fakeStore();
    const s = await store.openStore({ kind: "user", dir: "/unused" });
    const plain = await indexCloud({ scope, target, store: s, lexicons: [] }, { list: fakeLister().list });
    const r = await indexCloud({ scope, target, store: s, lexicons: [], declaredUnlisted: declared }, { list: fakeLister().list });
    expect(r.doc.coverage.slice(0, 2)).toEqual(plain.doc.coverage);
    expect(r.doc.coverage.slice(2)).toEqual([
      { listedType: "aws_iam_role_policy_attachment", location: "*", verdict: "unsupported-kind", detail: "an attachment has no listed object", declaredType: "aws_iam_role_policy_attachment" },
      { listedType: "aws_route53_record", location: "*", verdict: "unsupported-kind", detail: "no listed type answers for it", declaredType: "aws_route53_record" },
    ]);
    expect(r.doc.stamp.digest).toBe(indexDocumentDigest(r.doc));
    expect(r.doc.stamp.digest).not.toBe(plain.doc.stamp.digest);
    expect(store.writes.at(-1)).toEqual(r.doc);
  });

  it("chant index counts them apart from what was not observed and names them", async () => {
    const t = tempTree();
    const base = { cwd: t.cwd, home: t.home, env: { ...EMULATOR_ENV, XDG_DATA_HOME: t.xdg }, stderr: () => {}, list: fakeLister().list, openStore: fakeStore().openStore, lexicons: noLexicons, declaredUnlisted: declared };
    const json = capture();
    expect(await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1", "--json"], { ...base, stdout: json.stdout })).toBe(0);
    expect(JSON.parse(json.out.join(""))).toMatchObject({ coverage: { listed: 2, notObserved: 0, declaredUnlisted: 2 } });
    const text = capture();
    expect(await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1"], { ...base, list: fakeLister().list, stdout: text.stdout })).toBe(0);
    expect(text.out.join("")).toContain("not covered: 2 declared types with no listed counterpart: aws_iam_role_policy_attachment, aws_route53_record\n");
  });

  it("with none given, the coverage is the read's alone", async () => {
    const store = fakeStore();
    const s = await store.openStore({ kind: "user", dir: "/unused" });
    const r = await indexCloud({ scope, target, store: s, lexicons: [], declaredUnlisted: [] }, { list: fakeLister().list });
    expect(r.doc.coverage.every((c) => c.declaredType === undefined)).toBe(true);
  });
});

describe("scope and target from flags and the environment", () => {
  const deps = { cwd: "/w", home: "/h" };
  it("aws takes its region from AWS_REGION and its endpoint from AWS_ENDPOINT_URL", () => {
    const { scope, target } = scopeAndTarget(parseIndexArgs(["aws", "--account", ACCOUNT]), { ...deps, env: { ...EMULATOR_ENV, AWS_REGION: "us-west-2", AWS_ENDPOINT_URL: ENDPOINT } });
    expect(scope).toEqual({ substrate: "aws", scopeId: ACCOUNT, locations: ["us-west-2"], types: "*" });
    expect(target).toEqual({ substrate: "aws", aws: { endpoint: ENDPOINT, credentials: { accessKeyId: "test", secretAccessKey: "test" } } });
  });
  it("azure and gcp read chant's token variables", () => {
    const az = scopeAndTarget(parseIndexArgs(["azure", "--subscription", "s", "--endpoint", "https://localhost:4577"]), { ...deps, env: { CHANT_AZURE_TOKEN: "a" } });
    expect(az.target).toEqual({ substrate: "azure", azure: { endpoint: "https://localhost:4577", token: "a" } });
    const g = scopeAndTarget(parseIndexArgs(["gcp", "--project", "p", "--endpoint", "http://localhost:4588/cloudasset"]), { ...deps, env: { CHANT_GCP_TOKEN: "g" } });
    expect(g.target).toEqual({ substrate: "gcp", gcp: { endpoint: "http://localhost:4588/cloudasset", token: "g" } });
  });
  it("gcp --anonymous sends no token, and needs an endpoint", () => {
    const { target } = scopeAndTarget(parseIndexArgs(["gcp", "--project", "plc-corpus", "--endpoint", "http://localhost:4588/cloudasset", "--anonymous"]), { ...deps, env: {} });
    expect(target).toEqual({ substrate: "gcp", gcp: { endpoint: "http://localhost:4588/cloudasset", token: null } });
    expect(() => parseIndexArgs(["gcp", "--project", "p", "--anonymous"])).toThrow(/needs --endpoint/);
  });
  it("needs a scope id, and skips TLS checks only on loopback", () => {
    expect(() => scopeAndTarget(parseIndexArgs(["azure"]), { ...deps, env: {} })).toThrow(/--subscription/);
    expect(() => scopeAndTarget(parseIndexArgs(["azure", "--subscription", "s", "--endpoint", "https://management.azure.com", "--insecure-skip-verify"]), { ...deps, env: {} })).toThrow(/loopback/);
  });
});

describe("the default store location (behold#1025 Q4)", () => {
  it("is chant's per-user data directory", () => {
    expect(chantUserStoreDir({ XDG_DATA_HOME: "/x" }, "/h")).toBe(join("/x", "chant"));
    expect(chantUserStoreDir({}, "/h")).toBe(join("/h", ".local", "share", "chant"));
    expect(chantUserStoreDir({ XDG_DATA_HOME: "relative" }, "/h")).toBe(join("/h", ".local", "share", "chant"));
    expect(chantUserStoreDir({ CHANT_INDEX_DIR: "/d/index" }, "/h")).toBe("/d");
    expect(() => chantUserStoreDir({ CHANT_INDEX_DIR: "/d/elsewhere" }, "/h")).toThrow(/must end in \/index/);
  });

  it("is used with no project and no --store, wherever the command runs", () => {
    const none = () => false;
    const dflt = () => chantUserStoreDir({ XDG_DATA_HOME: "/x" }, "/h");
    expect(planIndexStore({ cwd: "/a/b", env: {}, defaultStoreDir: dflt, exists: none })).toEqual({ kind: "user", dir: join("/x", "chant") });
    expect(planIndexStore({ cwd: "/elsewhere", env: {}, defaultStoreDir: dflt, exists: none })).toEqual({ kind: "user", dir: join("/x", "chant") });
  });

  it("is the caller's when it passes one (behold's userIndexDir parent)", async () => {
    const store = fakeStore();
    await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1"], {
      command: "behold index",
      defaultStoreDir: () => "/x/behold",
      env: EMULATOR_ENV,
      cwd: "/",
      exists: () => false,
      stdout: () => {},
      stderr: () => {},
      list: fakeLister().list,
      openStore: store.openStore,
      lexicons: noLexicons,
    });
    expect(store.opened).toEqual([{ kind: "user", dir: "/x/behold" }]);
  });

  it("stays in the per-user store inside a chant project, and gives way to --store", () => {
    const exists = (p: string) => p === join("/proj", "chant.config.ts");
    const dflt = () => "/unused";
    expect(findChantProject(join("/proj", "sub"), exists)).toBe("/proj");
    // A checkout with a chant config: no --store means the per-user store, never the project's git-ref.
    expect(planIndexStore({ cwd: join("/proj", "sub"), env: {}, defaultStoreDir: () => "/u/chant", exists })).toEqual({ kind: "user", dir: "/u/chant" });
    expect(planIndexStore({ store: "project", cwd: join("/proj", "sub"), env: {}, defaultStoreDir: dflt, exists })).toEqual({ kind: "project", projectDir: "/proj" });
    expect(() => planIndexStore({ store: "project", cwd: "/w", env: {}, defaultStoreDir: dflt, exists })).toThrow(/needs a chant project/);
    const local = planIndexStore({ store: "local:out", cwd: "/w", env: {}, defaultStoreDir: dflt, exists });
    expect(local).toMatchObject({ kind: "spec", configured: { store: "local" }, env: { CHANT_SNAPSHOT_STORE: "local", CHANT_SNAPSHOT_STORE_DIR: join("/w", "out") } });
    const s3 = planIndexStore({ store: "s3://bucket/some/prefix/", cwd: "/w", env: {}, defaultStoreDir: dflt });
    expect(s3).toMatchObject({ kind: "spec", env: { CHANT_SNAPSHOT_STORE: "s3", CHANT_SNAPSHOT_S3_BUCKET: "bucket", CHANT_SNAPSHOT_S3_PREFIX: "some/prefix" } });
    expect(planIndexStore({ store: "git-ref:refs/x", cwd: "/w", env: {}, defaultStoreDir: dflt })).toMatchObject({ configured: { store: "git-ref", ref: "refs/x" } });
    expect(() => planIndexStore({ store: "orphan-branch", cwd: "/w", env: {}, defaultStoreDir: dflt })).toThrow(/read-only/);
    expect(() => planIndexStore({ store: "ftp://x", cwd: "/w", env: {}, defaultStoreDir: dflt })).toThrow(/not a store spec/);
  });
});

describe("chant index with the real local store", () => {
  it("writes only under the per-user store, and two runs give two versions under one scope.json", async () => {
    const t = tempTree();
    const lister = fakeLister();
    const env = { ...EMULATOR_ENV, XDG_DATA_HOME: t.xdg };
    const opts: RunCloudIndexOptions = { cwd: t.cwd, home: t.home, env, stdout: () => {}, stderr: () => {}, list: lister.list, lexicons: noLexicons, exists: () => false };
    const argv = ["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1", "--types", "AWS::S3::Bucket,AWS::IAM::Role"];
    expect(await runCloudIndex(argv, opts)).toBe(0);
    expect(await runCloudIndex(argv, opts)).toBe(0);

    const all = files(t.root);
    const storeIndex = relative(t.root, join(t.xdg, "chant", "index")) + sep;
    expect(all.length).toBeGreaterThan(0);
    for (const f of all) expect(f.startsWith(storeIndex), f).toBe(true);
    expect(files(t.cwd)).toEqual([]);
    expect(files(t.home)).toEqual([]);

    const versions = all.filter((f) => /\d{8}T\d{6}Z-[0-9a-f]{12}\.json$/.test(f));
    expect(versions).toHaveLength(2);
    expect(all.filter((f) => f.endsWith(`${sep}scope.json`))).toHaveLength(1);
    expect(versions.every((v) => v.includes(`${sep}cloud${sep}aws${sep}${ACCOUNT}${sep}`))).toBe(true);

    const store = createSnapshotStore({ store: "local", dir: join(t.xdg, "chant") }, { cwd: t.cwd });
    const scopeKey = relative(storeIndex, versions[0]).split(sep).slice(0, -1).join("/");
    expect(await store.listIndex(scopeKey)).toHaveLength(2);
  });
});

describe("a missing lexicon", () => {
  it("is stored as a note with its install command and printed with it", async () => {
    const store = fakeStore();
    const lines: string[] = [];
    const code = await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1"], {
      env: EMULATOR_ENV,
      cwd: "/",
      exists: () => false,
      stdout: (s) => lines.push(s),
      stderr: () => {},
      list: fakeLister().list,
      openStore: store.openStore,
      lexicons: async () => ({ lexicons: [], note: "@intentius/chant-lexicon-aws is not installed beside chant", command: "npm install @intentius/chant-lexicon-aws" }),
    });
    expect(code).toBe(0);
    expect(store.writes[0].notes?.[0]).toEqual({ kind: "no-lexicon", message: "@intentius/chant-lexicon-aws is not installed beside chant", command: "npm install @intentius/chant-lexicon-aws" });
    expect(lines.join("")).toContain("    run: npm install @intentius/chant-lexicon-aws\n");
  });
});

describe("the run summary", () => {
  const runJson = async (argv: string[], lexicons: RunCloudIndexOptions["lexicons"]) => {
    const store = fakeStore();
    const lines: string[] = [];
    await runCloudIndex([...argv, "--json"], { env: EMULATOR_ENV, cwd: "/", exists: () => false, stdout: (s) => lines.push(s), stderr: () => {}, list: fakeLister().list, openStore: store.openStore, lexicons });
    return { summary: JSON.parse(lines.join("")), stored: store.writes[0] };
  };
  const base = ["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1"];

  it("folds a missing lexicon and its unmapped types into one note, and keeps every type in the stored version", async () => {
    const { summary, stored } = await runJson(base, async () => ({ lexicons: [], note: "@intentius/chant-lexicon-aws is not installed beside chant", command: "npm install @intentius/chant-lexicon-aws" }));
    expect(summary.noteDetails).toEqual([
      { kind: "no-lexicon", message: "@intentius/chant-lexicon-aws is not installed beside chant (2 objects of 2 types kept as unknown kind; each type is in the stored version's notes)", command: "npm install @intentius/chant-lexicon-aws" },
    ]);
    expect(stored.notes!.filter((n) => n.kind === "unmapped-type").map((n) => n.listedType)).toEqual(["AWS::IAM::Role", "AWS::S3::Bucket"]);
  });

  it("folds unmapped types into one note with a count when the lexicon is there", async () => {
    const { summary } = await runJson(base, noLexicons);
    expect(summary.noteDetails).toEqual([{ kind: "unmapped-type", message: expect.stringMatching(/^no lexicon kind maps 2 objects of 2 types \(AWS::IAM::Role, AWS::S3::Bucket\)/) }]);
  });

  it("counts the named types apart from every object", async () => {
    const named = await runJson([...base, "--types", "AWS::S3::Bucket"], noLexicons);
    expect(named.summary).toMatchObject({ nodes: 2, types: ["AWS::S3::Bucket"], matchingNodes: 1, byListedType: { "AWS::IAM::Role": 1, "AWS::S3::Bucket": 1 } });
    const every = await runJson(base, noLexicons);
    expect(every.summary).toMatchObject({ nodes: 2, types: "*", matchingNodes: 2 });
  });
});

describe("chant index inside a git checkout that is a chant project", () => {
  it("writes the per-user store and leaves the repository's refs alone", async () => {
    const t = tempTree();
    const git = (...args: string[]) => execFileSync("git", ["-C", t.cwd, ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } });
    git("init", "-q");
    writeFileSync(join(t.cwd, "chant.config.json"), "{}\n");
    const env = { ...EMULATOR_ENV, XDG_DATA_HOME: t.xdg };
    const code = await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1"], {
      cwd: t.cwd,
      home: t.home,
      env,
      stdout: () => {},
      stderr: () => {},
      list: fakeLister().list,
      lexicons: noLexicons,
    });
    expect(code).toBe(0);
    expect(git("for-each-ref").trim()).toBe("");
    expect(files(t.xdg).some((f) => f.startsWith(join("chant", "index") + sep))).toBe(true);
  });
});

describe("the real lister through the command", () => {
  it("lists over a fake fetcher with static credentials and sends only reads", async () => {
    const store = fakeStore();
    const fake = fakeFetcher(() => json(200, { TypeName: "AWS::S3::Bucket", ResourceDescriptions: [] }));
    const chains = refusingChains();
    const code = await runCloudIndex(["aws", "--endpoint", ENDPOINT, "--account", ACCOUNT, "--regions", "us-east-1", "--types", "AWS::S3::Bucket"], {
      env: EMULATOR_ENV,
      cwd: "/",
      exists: () => false,
      stdout: () => {},
      stderr: () => {},
      listOptions: { fetcher: fake.fetcher, chains, retryDelays: [] },
      openStore: store.openStore,
      lexicons: noLexicons,
    });
    expect(code).toBe(0);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].headers["x-amz-target"] ?? fake.calls[0].headers["X-Amz-Target"]).toBe("CloudApiService.ListResources");
    expect(chains.count).toEqual({ aws: 0, azure: 0, gcp: 0 });
    expect(store.writes).toHaveLength(1);
  });
});

// listCloud is the lister's own export, re-exported for library callers.
it("re-exports the lister", () => {
  expect(typeof listCloud).toBe("function");
});
