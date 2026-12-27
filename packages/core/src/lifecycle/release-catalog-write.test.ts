/** The catalog writer over a temp repository's ledger and a store in memory, for an engine that is not Terraform. */
import { afterEach, describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { clearMemberLedgerCache } from "./member-ledger";
import { parseReleaseCatalog } from "./release-catalog";
import { appendReleaseRecord } from "./release-ledger";
import { readComponentLedger, ReleaseCatalogWriteError, setComponentStatus, writeReleaseCatalog, type WriteReleaseCatalogOptions } from "./release-catalog-write";

const scratch: string[] = [];
afterEach(() => {
  clearMemberLedgerCache();
  for (const d of scratch.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "chant-catalog-write-")));
  scratch.push(d);
  return d;
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function commit(repo: string, files: Record<string, string>, message: string): string {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, f)), { recursive: true });
    writeFileSync(join(repo, f), text);
  }
  git(repo, "add", "packages");
  git(repo, "commit", "-q", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

function repository(): string {
  const repo = tmp();
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "t");
  git(repo, "config", "user.email", "t@t");
  return repo;
}

let clock = 0;
const release = (repo: string, component: string, version: string, gitSha: string) =>
  appendReleaseRecord(
    { component, env: "packages", digest: `sha256:${(++clock).toString(16).padStart(64, "0")}`, releaseVersion: version, gitSha, runId: "1", actor: "ana", timestamp: new Date(Date.UTC(2026, 0, 1, 0, clock)).toISOString() },
    { cwd: repo },
  );

function memory() {
  const objects = new Map<string, string>();
  const puts: string[] = [];
  return {
    objects,
    puts,
    store: {
      put: async (key: string, body: string) => void (puts.push(key), objects.set(key, body)),
      read: async (key: string) => (objects.has(key) ? { body: objects.get(key)! } : {}),
    },
  };
}

function writer(repo: string, store: WriteReleaseCatalogOptions["store"], over: Partial<WriteReleaseCatalogOptions> = {}) {
  const described: string[] = [];
  const run = () =>
    writeReleaseCatalog({
      repo,
      env: "packages",
      store,
      components: [{ name: "packages/network" }],
      engine: "pulumi",
      componentFields: () => ({ package: "@acme/network" }),
      describe: (dir, c, v) => {
        described.push(`${c.name}@${v.version}`);
        return { fields: { readme: readFileSync(join(dir, "README.md"), "utf-8") } };
      },
      ...over,
    });
  return { run, described };
}

describe("writeReleaseCatalog", () => {
  test("lists each recorded version with the engine's fields, and a second run writes nothing", async () => {
    const repo = repository();
    await release(repo, "packages/network", "0.1.0", commit(repo, { "packages/network/README.md": "one\n" }, "feat: the network package"));
    const mem = memory();
    const w = writer(repo, mem.store);
    const first = await w.run();
    expect(first.status).toBe("published");
    expect(first.written.at(-1)).toBe("catalog/index.json");
    const [c] = parseReleaseCatalog(mem.objects.get("catalog/index.json")!).components;
    expect(c).toMatchObject({ name: "packages/network", latest: "0.1.0", fields: { pulumi: { package: "@acme/network" } } });
    expect(c!.versions[0]).toMatchObject({ version: "0.1.0", fields: { pulumi: { readme: "one\n" } }, changelog: { entries: [{ kind: "feat", subject: "the network package" }] } });

    const before = mem.puts.length;
    expect(await w.run()).toMatchObject({ status: "unchanged", written: [] });
    expect(mem.puts).toHaveLength(before);
    expect(w.described).toEqual(["packages/network@0.1.0"]);
  });

  test("an earlier version keeps the details it was written with, and a later one takes its own commits", async () => {
    const repo = repository();
    await release(repo, "packages/network", "0.9.0", commit(repo, { "packages/network/README.md": "one\n" }, "feat: the network package"));
    const mem = memory();
    await writer(repo, mem.store).run();
    await release(repo, "packages/network", "0.10.0", commit(repo, { "packages/network/README.md": "two\n" }, "fix: the subnet"));
    const w = writer(repo, mem.store, { describe: () => ({ fields: { readme: "described again" }, notes: ["no schema"] }) });
    expect((await w.run()).detail).toContain("packages/network 0.10.0: no schema");
    const [c] = parseReleaseCatalog(mem.objects.get("catalog/index.json")!).components;
    expect(c!.versions.map((v) => [v.version, v.fields.pulumi!.readme, v.changelog.entries.map((e) => e.subject)])).toEqual([
      ["0.10.0", "described again", ["the subnet"]],
      ["0.9.0", "one\n", ["the network package"]],
    ]);
  });

  test("describe sees regular files only, in a directory that goes away", async () => {
    const repo = repository();
    commit(repo, { "packages/network/src/a.ts": "a", "packages/network/README.md": "one\n" }, "feat: files");
    symlinkSync("/etc/hosts", join(repo, "packages/network/hosts"));
    await release(repo, "packages/network", "0.1.0", commit(repo, {}, "feat: a link"));
    let seen = "";
    await writer(repo, memory().store, {
      describe: (dir) => {
        seen = dir;
        expect(lstatSync(join(dir, "src/a.ts")).isFile()).toBe(true);
        expect(existsSync(join(dir, "hosts"))).toBe(false);
        return { fields: {} };
      },
    }).run();
    expect(seen).not.toBe("");
    expect(existsSync(seen)).toBe(false);
  });

  test("a component not published here is left out, and a dry run reads and writes nothing", async () => {
    const repo = repository();
    await release(repo, "packages/other", "0.1.0", commit(repo, { "packages/other/README.md": "x\n" }, "feat: other"));
    const mem = memory();
    expect(await writer(repo, mem.store).run()).toMatchObject({ status: "unchanged", written: [] });
    expect((await writer(repo, mem.store, { dryRun: true }).run()).detail).toMatch(/^dry run/);
    expect(mem.puts).toEqual([]);
  });

  test("a ledger the remote cannot be read from is refused, so no version drops out", async () => {
    const repo = repository();
    await release(repo, "packages/network", "0.1.0", commit(repo, { "packages/network/README.md": "one\n" }, "feat: x"));
    git(repo, "remote", "add", "origin", join(repo, "no-such-remote"));
    await expect(writer(repo, memory().store).run()).rejects.toMatchObject({ code: "ledger-unreadable" });
  });
});

describe("setComponentStatus", () => {
  test("marks a recorded version, pushes the record, and the next catalog shows it", async () => {
    const repo = repository();
    const remote = tmp();
    git(remote, "init", "-q", "--bare");
    git(repo, "remote", "add", "origin", remote);
    const sha = commit(repo, { "packages/network/README.md": "one\n" }, "feat: x");
    await release(repo, "packages/network", "0.1.0", sha);
    await release(repo, "packages/network", "0.1.1", sha);
    const change = { repo, env: "packages", component: "packages/network", version: "0.1.0", actor: "ana" };
    const done = await setComponentStatus({ ...change, status: "yanked", reason: "drops the route table", replacement: "0.1.1" });
    expect(done.pushed).toBe(true);
    expect(git(remote, "show", "chant/lifecycle:packages/release-status.jsonl")).toContain("drops the route table");

    const mem = memory();
    await writer(repo, mem.store).run();
    const versions = parseReleaseCatalog(mem.objects.get("catalog/index.json")!).components[0]!.versions;
    expect(versions.find((v) => v.version === "0.1.0")!.status).toMatchObject({ state: "yanked", replacement: "0.1.1", actor: "ana" });

    expect((await setComponentStatus({ ...change, status: "active" })).record.status).toBe("active");
  });

  test("refuses a missing reason, an unrecorded version and a replacement that is not one, and records nothing", async () => {
    const repo = repository();
    await release(repo, "packages/network", "0.1.0", commit(repo, { "packages/network/README.md": "one\n" }, "feat: x"));
    const change = { repo, env: "packages", component: "packages/network", version: "0.1.0", actor: "ana", status: "deprecated" as const, reason: "old" };
    const code = (over: object) => setComponentStatus({ ...change, ...over }).then(() => undefined, (e: unknown) => (e as ReleaseCatalogWriteError).code);
    expect(await code({ reason: " " })).toBe("reason-required");
    expect(await code({ version: "9.9.9" })).toBe("unknown-release");
    expect(await code({ replacement: "0.1.0" })).toBe("unknown-replacement");
    expect(await code({ replacement: "0.2.0" })).toBe("unknown-replacement");
    expect((await readComponentLedger(repo, "packages")).statuses).toEqual([]);
  });
});
