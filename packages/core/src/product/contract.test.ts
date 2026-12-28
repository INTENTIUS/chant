import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { PLYWOOD, TERRAGUCCI } from "../__fixtures__/product-words";
import { PRODUCT_CONFIG_WORDS, resolveProductWords } from "../ci-product-words";
import { heldValue, PRODUCT_COMMAND_PROBES, PRODUCT_CONFIG_DEFAULTS, PRODUCT_CONFIG_ENGINE_CONCEPTS, PRODUCT_CONFIG_OPTIONAL, PRODUCT_CONTRACT, productAliases, rewriteProductArgv, ruling, value, type Capability } from "./contract";

const SOURCE = readFileSync(fileURLToPath(new URL("./contract.ts", import.meta.url)), "utf8");
const plywood = resolveProductWords(PLYWOOD);
const terragucci = resolveProductWords(TERRAGUCCI);

describe("the product contract's module (#5708)", () => {
  test("imports only types, and names no engine", () => {
    for (const line of SOURCE.split("\n").filter((l) => /^import\b/.test(l))) expect(line).toMatch(/^import type /);
    expect(SOURCE).not.toMatch(/terraform|opentofu|\btofu\b|pulumi|plunge|choudoufu/i);
  });

  test("a default or an engine concept is of a key the vocabulary holds", () => {
    const keys = PRODUCT_CONFIG_WORDS.map((w) => w.key);
    for (const key of [...Object.keys(PRODUCT_CONFIG_DEFAULTS), ...Object.keys(PRODUCT_CONFIG_ENGINE_CONCEPTS), ...Object.keys(PRODUCT_CONFIG_OPTIONAL)]) expect(keys).toContain(key);
  });
});

describe("a capability's id", () => {
  test("is its area and a name, and no two share one", () => {
    for (const c of PRODUCT_CONTRACT) expect(c.id, c.title).toMatch(new RegExp(`^${c.area}\\.\\S`));
    const ids = PRODUCT_CONTRACT.map((c) => c.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    expect(PRODUCT_CONTRACT.find((c) => c.id === "command.guard install")?.names).toMatchObject({ value: "guard install" });
  });
});

describe("the CI products page", () => {
  test("gives terragucci and plywood the delivery the contract gives them", () => {
    const page = readFileSync(fileURLToPath(new URL("../../../../docs/src/content/docs/concepts/ci-products.mdx", import.meta.url)), "utf8");
    const row = page.split("\n").find((l) => l.startsWith("| `applyMode` |"))!.split("|").map((c) => c.trim());
    const header = page.split("\n").find((l) => l.startsWith("| Slot |"))!.split("|").map((c) => c.trim());
    const mode = (product: "terragucci" | "plywood", config: Record<string, unknown>) => ({ merge: "on-merge", release: "release" })[heldValue(PRODUCT_CONFIG_DEFAULTS["apply.when"]!, product, config) as "merge" | "release"];
    for (const product of ["terragucci", "plywood"] as const) {
      expect(row[header.indexOf(product)]).toBe(`\`${mode(product, { promotion: ["dev"] })}\` with \`promotion\` set, else \`${mode(product, {})}\``);
    }
  });
});

describe("the commands the suite runs", () => {
  test("are commands of the contract, and none that serves or writes files", () => {
    const commands = PRODUCT_CONTRACT.filter((c) => c.area === "command" && c.of === undefined).map((c) => c.id);
    for (const id of Object.keys(PRODUCT_COMMAND_PROBES)) expect(commands).toContain(id);
    for (const id of ["init", "mcp", "view", "notify relay", "write ci", "control init", "guard install", "apply", "audit record", "publish"]) expect(PRODUCT_COMMAND_PROBES).not.toHaveProperty([`command.${id}`]);
  });
});

describe("delivery", () => {
  test("every product publishes, lists, requests and rolls out; what one engine forces names the concept", () => {
    const delivery = PRODUCT_CONTRACT.filter((c) => /^(command|config)\.(publish|packages|templates|request|rollout|registry|image recipe|provider|unit)/.test(c.id));
    const shared = delivery.filter((c) => !c.engineConcept).map((c) => c.id);
    expect(shared).toEqual(expect.arrayContaining(["command.publish", "command.packages", "command.packages yank", "command.templates", "command.request", "command.rollout", "config.packages require"]));
    expect(delivery.filter((c) => c.engineConcept).map((c) => c.id)).toEqual(["command.rollout --provider", "command.registry edge", "command.image recipe", "config.registry protocol", "config.provider mirror", "config.unit versions"]);
  });
});

describe("modules and packages", () => {
  test("are one capability in each engine's own word, settled, with no alias between them", () => {
    const words = PRODUCT_CONTRACT.filter((c) => /^(command|config)\.packages/.test(c.id) && c.of === undefined);
    expect(words.length).toBe(8);
    for (const c of words) {
      const [tg, pw] = [heldValue(c.names!, "terragucci")!, heldValue(c.names!, "plywood")!];
      expect(tg.startsWith("modules"), c.id).toBe(true);
      expect(pw, c.id).toBe(tg.replace("modules", "packages"));
      expect(c.names, c.id).not.toHaveProperty("waiting");
    }
    for (const [product, w] of [["terragucci", terragucci], ["plywood", plywood]] as const) expect(productAliases(product, w).filter((a) => a.id.includes("packages"))).toEqual([]);
  });
});

describe("when a change applies", () => {
  test("a release where promotion is set and the merge otherwise, with each selectable by name", () => {
    const entry = PRODUCT_CONFIG_DEFAULTS["apply.when"]!;
    for (const product of ["terragucci", "plywood", "sql-yodeler"] as const) {
      expect(heldValue(entry, product)).toBe("merge");
      expect(heldValue(entry, product, { environments: { dev: {} } })).toBe("merge");
      expect(heldValue(entry, product, { promotion: ["dev", "prod"] })).toBe("release");
    }
    expect(PRODUCT_CONFIG_WORDS.find((w) => w.key === "apply.when")!.values).toEqual(["merge", "pull-request", "release"]);
  });
});

describe("a default that depends on another key", () => {
  test("names a key of the vocabulary, with a config that sets it and leaves the default out", () => {
    for (const [key, ruled] of Object.entries(PRODUCT_CONFIG_DEFAULTS)) {
      if (!("where" in ruled) || !ruled.where) continue;
      expect(PRODUCT_CONFIG_WORDS.map((w) => w.key)).toContain(ruled.where.key);
      expect(ruled.where.config[ruled.where.key], key).toBeDefined();
      expect(ruled.where.config, key).not.toHaveProperty(key.split("."));
    }
  });
});

describe("a ruling", () => {
  test("holds a product to what it does today, and once made to the value", () => {
    const open = ruling("3",["apply", "plan"], { terragucci: "apply", plywood: "plan" });
    expect([heldValue(open, "terragucci"), heldValue(open, "plywood"), heldValue(open, "sql-yodeler")]).toEqual(["apply", "plan", undefined]);
    expect(heldValue(value("apply"), "plywood")).toBe("apply");
  });

  test("a name that lands is an alias of the older spelling, with no other edit", () => {
    const open = PRODUCT_CONTRACT.map((c): Capability => (c.id === "command.import" ? { ...c, names: ruling("3", ["import", "init --from"], { plywood: "init --from" }) } : c));
    expect(productAliases("plywood", plywood, open).some((a) => a.id === "command.import")).toBe(false);
    expect(productAliases("plywood", plywood).find((a) => a.id === "command.import")).toMatchObject({ kind: "command", old: "init --from", name: "import" });
  });
});

describe("the alias table", () => {
  test("lists each product's older spellings", () => {
    const rows = (product: "terragucci" | "plywood", words: typeof plywood) => productAliases(product, words).map((a) => [a.kind, a.command, a.old, a.name].filter(Boolean).join(" | "));
    expect(rows("terragucci", terragucci)).toEqual([
      "command | relay | notify relay",
      "command | control records put | control put",
      "command | control records import | control import",
      "command | control records retire | control retire",
      "command | control records list | control list",
      "command | reconcile | control reconcile",
      "flag | control reconcile | --mode apply | --apply",
      "flag | control reconcile | --mode dry-run",
      "command | stage tf-plan | plan",
      "command | stage tf-apply | apply",
      "command | stage tf-drift | drift",
      "command | ci check | check",
      "command | unlock-state | state unlock",
      "line | query | query --sql",
      "line | audit | audit record",
      "command | guard | guard install",
      "command | publish | release publish",
      "flag | rollout | --mode apply | --apply",
      "flag | rollout | --mode dry-run",
      "config | identity.plan_role | identity.plan.<cloud>",
      "json | exit | exitCode",
    ]);
    expect(rows("plywood", plywood)).toEqual([
      "flag | config check | --file | --config",
      "flag | config identities | --file | --config",
      "flag | config identities | --branch | --default-branch",
      "flag | forge check | --file | --config",
      "flag | forge check | --branch | --default-branch",
      "command | approve review | approve ephemeral",
      "flag | estate | --report-url | --bucket",
      "flag | control put | --file | --settings",
      "command | init --from | import",
      "command | export | state export",
      "command | cancel | state unlock",
      "line | query | query --sql",
      "line | audit record | query audit",
      "flag | query | --file | --config",
      "artifact | .gitlab-ci.yml | .gitlab/plywood.yml",
    ]);
  });

  test("reads an older command line as the new one, and says so", () => {
    const tg = productAliases("terragucci", terragucci);
    const pw = productAliases("plywood", plywood);
    expect(rewriteProductArgv(["relay", "--port", "8080"], tg)).toEqual({ argv: ["notify", "relay", "--port", "8080"], notices: ["'relay' is now 'notify relay'"] });
    expect(rewriteProductArgv(["control", "records", "put", "a/b/c"], tg).argv).toEqual(["control", "put", "a/b/c"]);
    expect(rewriteProductArgv(["forge", "check", "--branch=main"], pw)).toEqual({ argv: ["forge", "check", "--default-branch=main"], notices: ["--branch is now --default-branch"] });
    // A flag is an alias on its own command alone, and nothing after -- is read.
    expect(rewriteProductArgv(["control", "retire", "--file", "x.yml"], pw).notices).toEqual([]);
    expect(rewriteProductArgv(["config", "check", "--", "--file"], pw).notices).toEqual([]);
    expect(rewriteProductArgv(["notify", "relay"], tg)).toEqual({ argv: ["notify", "relay"], notices: [] });
  });

  test("the everyday commands are top-level in each engine's words, and terragucci's older lines read as them", () => {
    const names = (product: "terragucci" | "plywood") => ["plan", "apply", "drift", "check"].map((c) => heldValue(PRODUCT_CONTRACT.find((x) => x.id === `command.${c}`)!.names!, product));
    expect(names("terragucci")).toEqual(["plan", "apply", "drift", "check"]);
    expect(names("plywood")).toEqual(["preview", "up", "drift", "check"]);
    const tg = productAliases("terragucci", terragucci);
    const read = (line: string) => rewriteProductArgv(line.split(" "), tg).argv.join(" ");
    expect(rewriteProductArgv(["stage", "tf-plan", "envs/dev"], tg)).toEqual({ argv: ["plan", "envs/dev"], notices: ["'stage tf-plan' is now 'plan'"] });
    expect(read("stage tf-apply --wave 2")).toBe("apply --wave 2");
    expect(read("stage tf-drift")).toBe("drift");
    expect(read("ci check --base main")).toBe("check --base main");
    // Another op of `stage`, and `ci` with its own flag, stay as written.
    for (const line of ["stage tf-report", "ci --check", "ci evidence sign", "plan envs/dev"]) expect(read(line)).toBe(line);
  });

  test("terragucci's publish reads as release publish", () => {
    const tg = productAliases("terragucci", terragucci);
    expect(rewriteProductArgv(["publish", "--dry-run"], tg)).toEqual({ argv: ["release", "publish", "--dry-run"], notices: ["'publish' is now 'release publish'"] });
    for (const line of [["release", "publish"], ["release", "cut", "v1"], ["respond", "publish"], ["view", "--publish"]]) expect(rewriteProductArgv(line, tg)).toEqual({ argv: line, notices: [] });
  });

  test("terragucci's rollout --mode reads as --apply, or as neither flag for dry-run", () => {
    const tg = productAliases("terragucci", terragucci);
    const read = (line: string) => rewriteProductArgv(line.split(" "), tg).argv.join(" ");
    expect(rewriteProductArgv(["rollout", "vpc", "--mode", "apply"], tg)).toEqual({ argv: ["rollout", "vpc", "--apply"], notices: ["--mode apply is now --apply"] });
    expect(read("rollout vpc --mode=apply --from 1.0.0")).toBe("rollout vpc --apply --from 1.0.0");
    expect(read("rollout vpc --mode dry-run --from 1.0.0")).toBe("rollout vpc --from 1.0.0");
    expect(read("rollout --provider hashicorp/aws 6.0.0 --mode=dry-run")).toBe("rollout --provider hashicorp/aws 6.0.0");
    // Another value, another command and what follows -- stay as written.
    for (const line of ["rollout vpc --mode both", "rollout vpc --mode", "respond rollout --mode apply", "modules adopt x --mode apply", "rollout vpc -- --mode apply"]) expect(read(line)).toBe(line);
  });

  test("one product's flag reads as the shared one, on its own command alone", () => {
    const read = (product: "terragucci" | "plywood", line: string) => rewriteProductArgv(line.split(" "), productAliases(product, product === "terragucci" ? terragucci : plywood)).argv.join(" ");
    expect(read("terragucci", "reconcile --config c.yml --mode apply")).toBe("control reconcile --config c.yml --apply");
    expect(read("terragucci", "control reconcile --mode=dry-run --project a/b")).toBe("control reconcile --project a/b");
    // --project names a control repository's project there, beside --env, and is no older spelling of it.
    expect(read("terragucci", "config identities --project=a/b --env prod")).toBe("config identities --project=a/b --env prod");
    const flag = (id: string) => PRODUCT_CONTRACT.find((c) => c.id === `command.config identities ${id}`)!.names!;
    expect([heldValue(flag("project"), "terragucci"), heldValue(flag("project"), "plywood")]).toEqual(["--project", undefined]);
    expect([heldValue(flag("narrow"), "terragucci"), heldValue(flag("narrow"), "plywood")]).toEqual(["--env", "--env"]);
    expect(read("plywood", "estate --report-url s3://b/p")).toBe("estate --bucket s3://b/p");
    expect(read("plywood", "control put a/b --file x.yml")).toBe("control put a/b --settings x.yml");
    for (const line of ["mcp --report-url s3://b/p", "config identities --env prod", "estate --bucket s3://b"]) expect(read("plywood", line)).toBe(line);
  });

  test("init --from reads as import wherever the flag sits, and init alone stays the setup in both", () => {
    const pw = productAliases("plywood", plywood);
    const tg = productAliases("terragucci", terragucci);
    const read = (line: string) => rewriteProductArgv(line.split(" "), pw).argv.join(" ");
    expect(rewriteProductArgv(["init", "--from", "atlantis"], pw)).toEqual({ argv: ["import", "atlantis"], notices: ["'init --from' is now 'import'"] });
    expect(read("init --forge github --from=atlantis --dry-run")).toBe("import atlantis --forge github --dry-run");
    for (const line of ["init", "init --forge github", "init --from", "init -- --from x", "import atlantis", "ci --check"]) expect(read(line)).toBe(line);
    for (const line of ["init", "init --dry-run", "ci", "ci --check"]) expect(rewriteProductArgv(line.split(" "), tg)).toEqual({ argv: line.split(" "), notices: [] });
  });

  test("a state's commands sit under state, and a bare guard still installs", () => {
    const read = (product: "terragucci" | "plywood", line: string) => rewriteProductArgv(line.split(" "), productAliases(product, product === "terragucci" ? terragucci : plywood)).argv.join(" ");
    expect(read("terragucci", "unlock-state envs/dev --actor a")).toBe("state unlock envs/dev --actor a");
    expect(read("plywood", "cancel app/dev")).toBe("state unlock app/dev");
    expect(read("plywood", "export app/dev --out x.json")).toBe("state export app/dev --out x.json");
    expect(read("terragucci", "guard")).toBe("guard install");
    expect(read("terragucci", "guard --no-hook")).toBe("guard install --no-hook");
    for (const line of ["guard check tofu apply", "guard install --no-hook", "state unlock envs/dev"]) expect(read("terragucci", line)).toBe(line);
  });

  test("a bare statement on query reads as --sql with one notice in both, and a table stays a table", () => {
    for (const [product, w] of [["terragucci", terragucci], ["plywood", plywood]] as const) {
      const aliases = productAliases(product, w);
      const read = (...argv: string[]) => rewriteProductArgv(argv, aliases);
      const sql = "SELECT env, count(*) FROM runs GROUP BY env";
      expect(read("query", sql)).toEqual({ argv: ["query", "--sql", sql], notices: [`'query "<sql>"' is now 'query --sql "<sql>"'`] });
      expect(read("query", "--json", sql, "dir").argv).toEqual(["query", "--sql", sql, "--json", "dir"]);
      expect(read("query", "-- a comment\nwith x as (select 1) select * from x").argv[1]).toBe("--sql");
      // A statement that writes goes to the engine, which refuses it.
      expect(read("query", "DELETE FROM runs").argv[1]).toBe("--sql");
      for (const line of [["query", "gates", "--where", "op=tf-apply"], ["query", "gates", "--where", "what=select me"], ["query", "--sql", sql], ["query"]]) expect(read(...line)).toEqual({ argv: line, notices: [] });
    }
  });

  test("terragucci's writing audit reads as audit record, and a line that names a table or a reader's flag stays a read", () => {
    const tg = productAliases("terragucci", terragucci);
    const read = (line: string) => rewriteProductArgv(line.split(" "), tg);
    // Every flag terragucci's audit took, as a scheduled job has them. A line with none of them is ambiguous, and writes.
    for (const flags of ["", " --check", " --config terragucci.yml", " --out dist/audit", " --link-hours 48", " --bucket s3://b", " --bucket s3://b --bucket-endpoint http://minio:9000 --bucket-prefix infra", " --link-hours=48 --since 7d"]) {
      const got = read(`audit${flags}`);
      expect(got.argv.join(" "), flags).toBe(`audit record${flags}`);
      expect(got.notices, flags).toEqual(["'audit' is now 'audit record': it builds and stores the record. To print a table, name it first, such as audit approvals"]);
    }
    for (const line of ["audit approvals", "audit approvals --bucket s3://b", "audit --since 7d", "audit --json", "audit --where=op=tf-apply", "audit record", "audit record --check", "notify unrecorded --audit dist/audit"]) expect(read(line), line).toEqual({ argv: line.split(" "), notices: [] });
    // Read twice, as a bin that calls itself does, it is the same line.
    expect(rewriteProductArgv(read("audit").argv, tg)).toEqual({ argv: ["audit", "record"], notices: [] });
  });

  test("plywood's audit still reads, and an audit record line with a reader's flag reads the stored record", () => {
    const pw = productAliases("plywood", plywood);
    const read = (line: string) => rewriteProductArgv(line.split(" "), pw);
    for (const line of ["audit", "audit updates --stack shop/prod", "audit --since 7d --json", "audit record", "audit record --bucket s3://b", "audit record --check --json"]) expect(read(line), line).toEqual({ argv: line.split(" "), notices: [] });
    expect(read("audit record --since 2026-11-01")).toEqual({ argv: ["query", "audit", "--since", "2026-11-01"], notices: ["'audit record' is now 'query audit': audit record builds and stores the record"] });
    expect(read("audit record --bucket s3://b --json").argv.join(" ")).toBe("query audit --bucket s3://b --json");
    expect(read("audit record --file x.yml").argv.join(" ")).toBe("query audit --config x.yml");
  });

  test("approve review stays the approval of a stage named review", () => {
    const pw = productAliases("plywood", plywood);
    const line = ["approve", "review", "--plan", "sha256:1"];
    expect(rewriteProductArgv(line, pw)).toEqual({ argv: ["approve", "ephemeral", "--plan", "sha256:1"], notices: ["'approve review' is now 'approve ephemeral'"] });
    expect(rewriteProductArgv(line, pw, { stages: ["dev", "prod"] }).argv[1]).toBe("ephemeral");
    expect(rewriteProductArgv(line, pw, { stages: ["review", "prod"] })).toEqual({ argv: line, notices: [] });
    // The stages are read only when the line could name one.
    const stages = (): string[] => {
      throw new Error("read the config");
    };
    expect(rewriteProductArgv(["approve", "prod"], pw, { stages }).argv).toEqual(["approve", "prod"]);
  });
});
