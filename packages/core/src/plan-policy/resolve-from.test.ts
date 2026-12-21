/** `chant plan policy --resolve-from <dir>`: a fallback for `@intentius/chant*` packages only. Every policy is written into a temp directory. */
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { runPolicyCommand } from "./testing";

const REPO_MODULES = resolve(import.meta.dirname, "..", "..", "..", "..", "node_modules");

function tmp(prefix: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), `chant-rf-${prefix}-`)));
}

function write(dir: string, files: Record<string, string>): string {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(resolve(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

/** A directory holding a `node_modules` that is the repo's. */
function installDir(): string {
  const dir = tmp("install");
  symlinkSync(REPO_MODULES, join(dir, "node_modules"), "dir");
  return dir;
}

const POLICY = (from: string) =>
  `import { policy, deny } from ${JSON.stringify(from)};\nexport default policy(() => deny("resolved"));\n`;
const CORE_PP = "@intentius/chant/plan-policy";

describe("plan policy --resolve-from", () => {
  it("resolves a chant package from the directory when the policy's folders have none", async () => {
    const dir = write(tmp("proj"), { "policy/p.ts": POLICY(CORE_PP) });
    const without = await runPolicyCommand({ policies: join(dir, "policy"), plan: {} });
    expect(without.exitCode).toBe(1);
    expect(without.stderr).toContain(`Could not resolve "${CORE_PP}"`);
    const result = await runPolicyCommand({ policies: join(dir, "policy"), plan: {}, resolveFrom: installDir() });
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout).denials).toEqual([{ rule: "p", resource: "", message: "resolved" }]);
  }, 30_000);

  it("resolves a lexicon's plan-policy entry, as behold needs", async () => {
    const dir = write(tmp("lex"), { "policy/p.ts": `import { policy } from ${JSON.stringify(CORE_PP)};\nimport * as lex from "@intentius/chant-lexicon-terraform/plan-policy";\nexport default policy(() => []);\nvoid lex;\n` });
    const result = await runPolicyCommand({ policies: join(dir, "policy"), plan: {}, resolveFrom: installDir() });
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  }, 30_000);

  it("prefers the project's own copy", async () => {
    const dir = write(tmp("own"), {
      "node_modules/@intentius/chant/package.json": JSON.stringify({ name: "@intentius/chant", exports: { "./plan-policy": "./pp.mjs" } }),
      "node_modules/@intentius/chant/pp.mjs": `export function policy() { throw new Error("project copy"); }\nexport const deny = () => [];\n`,
      "policy/p.ts": POLICY(CORE_PP),
    });
    const result = await runPolicyCommand({ policies: join(dir, "policy"), plan: {}, resolveFrom: installDir() });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("project copy");
  }, 30_000);

  it("does not serve any other package name", async () => {
    const install = installDir();
    const dir = write(tmp("other"), { "policy/p.ts": `import ts from "semver";\nimport { policy } from ${JSON.stringify(CORE_PP)};\nexport default policy(() => []);\nvoid ts;\n` });
    const result = await runPolicyCommand({ policies: join(dir, "policy"), plan: {}, resolveFrom: install });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`Could not resolve "semver"`);
  }, 30_000);

  it("errors on a directory that does not exist, naming it", async () => {
    const dir = write(tmp("bad"), { "policy/p.ts": POLICY(CORE_PP) });
    const missing = join(tmp("gone"), "nope");
    const result = await runPolicyCommand({ policies: join(dir, "policy"), plan: {}, resolveFrom: missing });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(missing);
  });

  it("errors on a directory that lacks the package, naming both", async () => {
    const dir = write(tmp("lack"), { "policy/p.ts": POLICY(CORE_PP) });
    const empty = tmp("empty");
    const result = await runPolicyCommand({ policies: join(dir, "policy"), plan: {}, resolveFrom: empty });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("@intentius/chant");
    expect(result.stderr).toContain(empty);
  }, 30_000);
});
