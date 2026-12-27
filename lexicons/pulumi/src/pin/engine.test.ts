/** Core's rollout walk over Pulumi projects: a npm pin with its lock file, a Python one, and a range left out. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { runRollout, type RolloutForge } from "@intentius/chant/rollout";
import { pulumiPins, spawnPinExec, type PinExec } from "./index";

test("a rollout moves a package and its lock file, and lists a project on a range", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chant-pulumi-rollout-"));
  const files: Record<string, string> = {
    "package-lock.json": "{}",
    "live/a/package.json": '{ "dependencies": { "@acme/net": "1.2.0" } }\n',
    "live/b/requirements.txt": "acme-net==1.2.0\n",
    "live/c/package.json": '{ "dependencies": { "@acme/net": "^1.2.0" } }\n',
    "live/d/Pulumi.yaml": "name: d\nruntime: yaml\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  const ran: string[] = [];
  const exec: PinExec = (argv, cwd) => {
    ran.push(argv[0]!);
    writeFileSync(join(cwd, "package-lock.json"), '{"moved":true}');
    return { status: 0, output: "" };
  };
  const pushed: Record<string, readonly string[]> = {};
  const forge: RolloutForge = {
    defaultBranch: async () => "main",
    findPullRequest: async () => null,
    createPullRequest: async () => "https://forge/1",
    commitChecks: async () => [],
    listPullRequests: async () => [],
  };
  const project = { key: "p", forge, roots: ["live/a", "live/b", "live/c", "live/d"], dir, base: "main", head: "h", push: (branch: string, list: readonly string[]) => void (pushed[branch] = list) };
  const r = await runRollout({ kind: "package", name: "@acme/net", to: "1.3.0", engine: pulumiPins({ exec }), projects: [project], mode: "apply" });
  expect(r.status).toBe("opened");
  expect(r.roots.map((s) => [s.root, s.state])).toEqual([["live/a", "from"], ["live/c", "refused"]]);
  expect(r.tips.map((t) => [t.root, t.rule])).toEqual([["live/c", "rollout-exact-pin"]]);
  expect(pushed).toEqual({ "chant/rollout/acme-net-1.3.0/wave-1": ["live/a/package.json", "package-lock.json"] });
  expect(ran).toEqual(["npm"]);
  expect(readFileSync(join(dir, "live/a/package.json"), "utf-8")).toContain('"@acme/net": "1.3.0"');

  const py = await runRollout({ kind: "package", name: "acme_net", to: "1.3.0", engine: pulumiPins({ exec }), projects: [project] });
  expect([py.status, py.waves[0]!.parts[0]!.files]).toEqual(["would-open", ["live/b/requirements.txt"]]);
});

test("spawnPinExec gives a failed command's status and what it said", () => {
  expect(spawnPinExec()(["git", "not-a-command"], tmpdir())).toMatchObject({ status: 1, output: expect.stringContaining("not-a-command") });
  expect(spawnPinExec()(["no-such-program-here"], tmpdir()).status).toBeNull();
});
