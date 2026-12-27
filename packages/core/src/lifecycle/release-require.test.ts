/**
 * The consumer's check of signed releases: the config that governs, the pins
 * a publisher's catalog refuses, and the failures that refuse rather than
 * pass.
 */
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { buildProvenanceStatement } from "../components/verbs/sign";
import { IN_TOTO_PAYLOAD_TYPE, loadRunnerKey, signEnvelope } from "../workspace/trust/dsse";
import { buildReleaseCatalog, type CatalogStatusInput } from "./release-catalog";
import { catalogPublisher, describeRefusal, governingRequire, requireReleases, type PackageUse } from "./release-require";

const BUILD = "https://acme.test/release/v1";
const newKey = () => loadRunnerKey(generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }) as string);
const ours = newKey();
const theirs = newKey();
const COMMIT = "1".repeat(40);
const digestOf = (n: number) => `sha256:${String(n).repeat(64)}`;

function envelope(said: { version: string; digest: string; names?: string[]; package?: string; buildType?: string }, key = ours) {
  const name = said.package ?? "net";
  const statement = buildProvenanceStatement({
    imageRef: `${name}@${said.digest}`,
    provenance: { sourceRef: COMMIT, artifactDigest: said.digest },
    builderId: "https://acme.test/publish",
    buildType: said.buildType ?? BUILD,
    externalParameters: { package: name, version: said.version, names: said.names ?? ["@acme/net"] },
  });
  return signEnvelope(IN_TOTO_PAYLOAD_TYPE, Buffer.from(JSON.stringify(statement)), key.key, key.publicKey);
}

function catalog(versions: Record<string, unknown>, statuses: CatalogStatusInput[] = []) {
  const list = Object.entries(versions);
  return buildReleaseCatalog(
    {
      releases: list.map(([releaseVersion], i) => ({ version: 1 as const, component: "net", env: "packages", digest: digestOf(i + 1), gitSha: COMMIT, runId: "r", timestamp: `2026-10-0${i + 1}T00:00:00.000Z`, actor: "ci", releaseVersion })),
      statuses,
      fields: [
        { component: "net", engine: "fake", fields: { address: "@acme/net" } },
        ...list.flatMap(([version, attestation]) => (attestation ? [{ component: "net", version, engine: "fake", fields: { attestation } }] : [])),
      ],
    },
    { generatedAt: "2026-10-06T00:00:00.000Z" },
  );
}

const pin = (version: string | null, name = "@acme/net"): PackageUse => ({ file: "package.json", package: name, version });
const publisher = (c: ReturnType<typeof catalog> | null, reads: { n: number } = { n: 0 }) =>
  catalogPublisher({ name: "https://registry.test", engine: "fake", catalog: async () => (reads.n++, c), signers: [{ principal: "acme", key: ours.publicKey }], buildType: BUILD, matches: (use, names) => names.includes(use.package) });

describe("requireReleases over a catalog", () => {
  const c = catalog(
    {
      "1.0.0": envelope({ version: "1.0.0", digest: digestOf(1) }),
      "1.1.0": undefined,
      "1.2.0": envelope({ version: "1.2.0", digest: digestOf(3) }, theirs),
      "1.3.0": envelope({ version: "1.0.0", digest: digestOf(1) }),
      "1.4.0": envelope({ version: "1.4.0", digest: digestOf(9) }),
      "1.5.0": envelope({ version: "1.5.0", digest: digestOf(6), names: ["@acme/other"] }),
      "1.6.0": envelope({ version: "1.6.0", digest: digestOf(7), buildType: "https://acme.test/other" }),
      "1.7.0": envelope({ version: "1.7.0", digest: digestOf(8) }),
    },
    [{ component: "net", digest: digestOf(8), status: "yanked", reason: "leaks", replacement: "1.0.0", actor: "ops", timestamp: "2026-10-05T00:00:00.000Z" }],
  );

  test("a signed release at an exact version passes, and a package of nobody listed is reported", async () => {
    const reads = { n: 0 };
    const got = await requireReleases([pin("1.0.0"), pin("v1.0.0"), pin("4.0.0", "left-pad")], [publisher(c, reads)]);
    expect(got).toMatchObject({ ok: true, refused: [], unlisted: [{ package: "left-pad" }] });
    expect(got.verified).toHaveLength(2);
    expect(reads.n).toBe(1);
  });

  test.each<[string | null, string]>([
    ["1.1.0", "it is not signed"],
    ["1.2.0", "no signature verifies against"],
    ["1.3.0", "its signed statement is for net 1.0.0"],
    ["1.4.0", "names another release"],
    ["1.5.0", "does not name the package the project uses"],
    ["1.6.0", "is not a package release's"],
    ["1.7.0", "the version is yanked (leaks); move to 1.0.0"],
    ["9.9.9", "lists no such version"],
    [null, "it names no exact version"],
  ])("refuses %s", async (version, why) => {
    const got = await requireReleases([pin(version)], [publisher(c)]);
    expect(got.ok).toBe(false);
    expect(got.refused[0]!.reason).toContain(why);
    expect(describeRefusal(got.refused[0]!, "packages.require: attested")).toMatch(/^package\.json: @acme\/net.*; packages\.require: attested takes a signed release at an exact version$/);
  });

  test("a registry with no catalog, or one that cannot be read, refuses", async () => {
    expect((await requireReleases([pin("1.0.0")], [publisher(null)])).refused[0]!.reason).toBe("the release could not be checked: https://registry.test has no release catalog");
    const down = catalogPublisher({ name: "r", engine: "fake", catalog: async () => Promise.reject(new Error("unreachable")), signers: [], buildType: BUILD, matches: () => true });
    expect((await requireReleases([pin("1.0.0")], [down])).ok).toBe(false);
  });

  test("a second entry for the version has to verify too", async () => {
    const twice = { name: "r", releases: async () => [{ version: "1.0.0", problem: () => undefined }, { version: "1.0.0", problem: () => "it is not signed" }] };
    expect((await requireReleases([pin("1.0.0")], [twice])).refused).toMatchObject([{ reason: "it is not signed" }]);
  });
});

describe("governingRequire", () => {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@test", "-c", "commit.gpgsign=false", ...args], { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const read = (repo: string, base?: string) => governingRequire({ repo, ...(base ? { base } : {}), configs: ["acme.yml", "acme.yaml"], parse: (t) => t.trim(), requires: (c) => c === "require" });
  function repo(config: string) {
    const dir = mkdtempSync(join(tmpdir(), "chant-require-"));
    git(dir, "init", "-q", "-b", "main");
    writeFileSync(join(dir, "acme.yml"), `${config}\n`);
    writeFileSync(join(dir, "key.pub"), "base key\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "first");
    return { dir, base: git(dir, "rev-parse", "HEAD") };
  }

  test("the base's setting and keys hold over a pull request that drops them", () => {
    const { dir, base } = repo("require");
    writeFileSync(join(dir, "acme.yml"), "off\n");
    writeFileSync(join(dir, "key.pub"), "my key\n");
    const got = read(dir, base);
    expect(got).toMatchObject({ from: "base", required: true });
    expect(got.read("key.pub")).toBe("base key\n");
    // A config under another name does not hide the base's.
    git(dir, "mv", "acme.yml", "acme.yaml");
    expect(read(dir, base).from).toBe("base");
  });

  test("a base commit with no files has no setting, so the checkout governs", () => {
    const dir = mkdtempSync(join(tmpdir(), "chant-require-"));
    git(dir, "init", "-q", "-b", "main");
    git(dir, "commit", "-q", "--allow-empty", "-m", "start");
    const base = git(dir, "rev-parse", "HEAD");
    expect(read(dir, base)).toMatchObject({ from: "checkout", config: undefined, required: false });
    writeFileSync(join(dir, "acme.yml"), "require\n");
    expect(read(dir, base)).toMatchObject({ from: "checkout", required: true });
  });

  test("a pull request may turn it on, and a base the checkout lacks throws", () => {
    const { dir, base } = repo("off");
    expect(read(dir, base).required).toBe(false);
    writeFileSync(join(dir, "acme.yml"), "require\n");
    expect(read(dir, base)).toMatchObject({ from: "checkout", required: true });
    expect(read(dir)).toMatchObject({ from: "checkout", required: true });
    expect(() => read(dir, "f".repeat(40))).toThrow("this checkout has no commit");
  });
});
