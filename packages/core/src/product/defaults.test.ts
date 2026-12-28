import { describe, expect, test } from "vitest";
import { PLYWOOD, TERRAGUCCI } from "../__fixtures__/product-words";
import { CLAUDE_SETTINGS_LOCAL, CLAUDE_SETTINGS_SHARED } from "../agent-guard";
import { PR_ENV_IDENTITY_DEFAULT, PR_ENV_IDENTITY_MODES } from "../ci-jobs";
import { CHANT_NOTIFY_WAVE_TEMPLATE, PRODUCT_APPROVAL_DEFAULT, PRODUCT_CONFIG_WORDS, resolveProductWords } from "../ci-product-words";
import type { ForgeKind } from "../pr-forge";
import { PRODUCT_CONFIG_DEFAULTS, PRODUCT_CONTRACT } from "./contract";
import { REVIEW_INSTRUCTIONS } from "../op/activities/review-agent";
import { MOVED_DEFAULT_IDS, movedProductDefaults, noticesBeforeWriting, olderProductDefault, productApprovalSource, productDefault, ruleLeavesOutAuthor } from "./defaults";

const words = { plywood: resolveProductWords(PLYWOOD), terragucci: resolveProductWords(TERRAGUCCI) };
const moved = (product: "plywood" | "terragucci", config: Record<string, unknown>, forge: ForgeKind = "github") => movedProductDefaults(config, { words: words[product], forge });
const one = (id: string, ...args: Parameters<typeof moved>) => moved(...args).find((m) => m.id === id);
const DRIFT = { drift: { schedule: "0 6 * * *" } };

describe("the shared defaults", () => {
  test("each default the contract says moved has a notice, and each notice a default that moved", () => {
    const ids = [
      ...PRODUCT_CONTRACT.flatMap((c) => (c.default && "moved" in c.default && c.default.moved ? [c.id] : [])),
      ...Object.entries(PRODUCT_CONFIG_DEFAULTS).flatMap(([key, d]) => ("moved" in d && d.moved ? [`config.${key}`] : [])),
    ];
    // The lookup is said by the `using` line of the run it changed (./config-lookup.ts).
    expect([...MOVED_DEFAULT_IDS].sort()).toEqual(ids.filter((id) => id !== "config.lookup").sort());
  });

  test("a default is read by its capability, and an unknown one is refused", () => {
    expect(productDefault("config.apply.when", "plywood", { promotion: ["dev"] })).toBe("release");
    expect(() => productDefault("config.none", "plywood")).toThrow(/no default for config.none/);
  });

  test("a config that uses nothing that moved has no notice", () => {
    for (const product of ["plywood", "terragucci"] as const) for (const m of moved(product, {})) expect(m.notice.startsWith(`${product}: `)).toBe(true);
  });
});

describe("apply.when", () => {
  test("is release with promotion, and both products' repositories that leave it out are told how to keep the merge", () => {
    const id = "config.apply.when";
    for (const product of ["plywood", "terragucci"] as const) {
      expect(one(id, product, { promotion: ["dev", "prod"] })).toMatchObject({
        key: "apply.when",
        from: "merge",
        to: "release",
        notice: `${product}: with promotion set, each environment is applied from a release, and a merge applies nothing; a merge applied the first environment. Write the CI files again to take it; set apply.when: merge to keep it`,
      });
      expect(one(id, product, {})).toBeUndefined();
      for (const when of ["merge", "release", "pull-request"]) expect(one(id, product, { promotion: ["dev", "prod"], apply: { when } })).toBeUndefined();
    }
  });
});

describe("noticesBeforeWriting", () => {
  const STAGED = { environments: { dev: {}, prod: {} }, promotion: ["dev", "prod"] };
  const before = (product: "plywood" | "terragucci", config: Record<string, unknown>, forge: ForgeKind = "github") => noticesBeforeWriting(config, { words: words[product], forge });
  const says = (notices: string[], text: string) => notices.filter((n) => n.includes(text)).length;

  test("says each default that moved for the config, once", () => {
    const plywood = before("plywood", { ephemeral: { template: "shop/dev" } });
    for (const text of ["waits for an approval of its own plan (per-wave)", "locks are taken at up", "taken down 24h"]) expect(says(plywood, text), text).toBe(1);
    expect(says(before("plywood", STAGED), "applied from a release")).toBe(1);
    const terragucci = before("terragucci", { ...STAGED, ...DRIFT, approval_rules: [{ count: 2 }] });
    for (const text of ["applied from a release", "the pull request's review (pr-review)", "one issue per target", "exits 2; it exited 0", "kept as an issue"]) expect(says(terragucci, text), text).toBe(1);
    expect(new Set(terragucci).size).toBe(terragucci.length);
  });

  test("reads a control repository's projects over its defaults, and names the projects of each notice", () => {
    const config = { defaults: { ...STAGED, apply: { merge: "manual" } }, projects: { a: {}, b: { apply: { when: "merge" } }, c: null } };
    const notices = before("terragucci", config);
    expect(notices.filter((n) => n.includes("applied from a release"))).toEqual([expect.stringMatching(/ \(projects: a, c\)$/)]);
    expect(notices.filter((n) => n.includes("orders the waves"))).toEqual([expect.stringMatching(/ \(projects: a, b, c\)$/)]);
  });

  test("takes the forge the config names over the one detected", () => {
    for (const forge of ["gitlab", { kind: "gitlab" }]) expect(says(before("plywood", { forge }), "locks are taken")).toBe(0);
    expect(says(before("plywood", { forge: "github" }, "gitlab"), "locks are taken")).toBe(1);
  });
});

describe("locks.when", () => {
  test("is the apply stage, and plywood's repositories are told in its own words, apart from GitLab's", () => {
    expect(productDefault("config.locks.when", "plywood")).toBe("apply");
    expect(one("config.locks.when", "plywood", {})!.notice).toBe("plywood: locks are taken at up, so an open pull request holds none; they were taken at preview; set locks.when: preview to keep it");
    expect(one("config.locks.when", "plywood", {}, "gitlab")).toBeUndefined();
    expect(one("config.locks.when", "plywood", { locks: { when: "preview" } })).toBeUndefined();
    expect(one("config.locks.when", "plywood", { locks: { grain: "stack" } })).toBeDefined();
    expect(one("config.locks.when", "terragucci", {})).toBeUndefined();
  });
});

describe("respond.drift", () => {
  test("is an issue, and terragucci's repositories with a schedule and no response are told", () => {
    expect(productDefault("config.respond.drift", "terragucci")).toBe("issue");
    expect(one("config.respond.drift", "terragucci", DRIFT)!.notice).toBe("terragucci: drift the scheduled check finds is kept as an issue; it opened a pull-request; set respond.drift: pull-request to keep it");
    expect(one("config.respond.drift", "terragucci", { ...DRIFT, respond: { drift: "off" } })).toBeUndefined();
    expect(one("config.respond.drift", "terragucci", {})).toBeUndefined();
    expect(one("config.respond.drift", "plywood", DRIFT)).toBeUndefined();
  });
});

describe("a merge's approval", () => {
  const id = "stage.merge approval coverage";
  test("covers one wave in a product that names nothing, and plywood's repositories that apply on merge are told", () => {
    expect(productDefault(id, "plywood")).toBe(PRODUCT_APPROVAL_DEFAULT);
    expect(resolveProductWords({ product: "acme" }).approval).toBe("per-wave");
    expect(resolveProductWords({ product: "acme", approval: "pull-request" }).approval).toBe("pull-request");
    expect(resolveProductWords({}).approval).toBe("pull-request");
    expect(one(id, "plywood", {})).toMatchObject({ key: "apply.approval", from: "pull-request", to: "per-wave", notice: expect.stringMatching(/; set apply.approval: pull-request to keep it$/) });
    expect(one(id, "plywood", { apply: { approval: "pull-request" } })).toBeUndefined();
    expect(one(id, "plywood", { apply: { when: "pull-request" } })).toBeUndefined();
    expect(one(id, "plywood", { promotion: ["dev", "prod"] })).toBeUndefined();
    expect(one(id, "terragucci", {})).toBeUndefined();
  });
});

describe("approval rules", () => {
  const RULES = { approval_rules: [{ count: 2 }] };

  test("with rules the pull request's review approves, and a rule leaves out the author unless it says otherwise", () => {
    expect(productApprovalSource(undefined)).toBe("ledger");
    expect(productApprovalSource([])).toBe("ledger");
    expect(productApprovalSource([{ count: 1 }])).toBe("pr-review");
    expect(productApprovalSource({ prod: { count: 1 } })).toBe("pr-review");
    expect([{}, { not_author: false }, { notAuthor: false }, { not_author: true }].map(ruleLeavesOutAuthor)).toEqual([true, false, false, true]);
  });

  test("terragucci's repositories with rules are told of both, each by what its config leaves out", () => {
    const ids = (config: Record<string, unknown>) => moved("terragucci", config).map((m) => m.id).filter((id) => id.includes("approval") && !id.includes("coverage"));
    const [source, author] = ["stage.approval source with rules", "config.approval_rules.<rule>.not_author"];
    expect(ids(RULES)).toEqual([source, author]);
    expect(ids({})).toEqual([]);
    expect(ids({ ...RULES, approval: "ledger" })).toEqual([author]);
    expect(ids({ ...RULES, runtime: "prow" })).toEqual([author]);
    expect(ids({ approval_rules: [{ count: 2, not_author: true }] })).toEqual([source]);
    expect(ids({ environments: { prod: { approval_rules: { a: { any: [{ count: 1 }] } } } } })).toEqual([source, author]);
    expect(one(author, "terragucci", RULES)!.notice).toContain("set not_author: false on a rule to count the author");
    expect(moved("plywood", RULES).filter((m) => m.id === source || m.id === author)).toEqual([]);
  });
});

describe("the unit of a drift issue", () => {
  test("is the target, and terragucci's repositories that keep an issue are told", () => {
    const id = "stage.drift issue per";
    expect(one(id, "terragucci", DRIFT)!.notice).toContain("one issue per target");
    // off turns the pull request off; the check keeps its issues.
    expect(one(id, "terragucci", { ...DRIFT, respond: { drift: "off" } })!.notice).toContain("one issue per target");
    expect(one(id, "terragucci", {})).toBeUndefined();
    expect(one(id, "plywood", DRIFT)).toBeUndefined();
  });
});

describe("the order of the waves", () => {
  test("is the environment's, and terragucci's repositories with more than one are told", () => {
    const id = "stage.wave order";
    expect(productDefault(id, "terragucci")).toBe("environment");
    expect(one(id, "terragucci", { environments: { dev: {}, prod: {} } })!.notice).toContain("orders the waves by environment, and by dependency inside each");
    expect(one(id, "terragucci", { environments: { dev: {} } })).toBeUndefined();
    expect(one(id, "plywood", { environments: { dev: {}, prod: {} } })).toBeUndefined();
  });
});

describe("a pull request environment's identity", () => {
  test("is the plan's until a person approves, in the contract, the generators and the vocabulary, and both products' repositories are told", () => {
    const id = "credential.ephemeral";
    expect(PR_ENV_IDENTITY_DEFAULT).toBe(productDefault(id, "plywood"));
    expect(PRODUCT_CONFIG_WORDS.find((w) => w.key === "ephemeral.identity")!.values).toEqual(PR_ENV_IDENTITY_MODES);
    for (const product of ["terragucci", "plywood"] as const) {
      expect(one(id, product, { ephemeral: { ttl: "24h" } })!.notice).toMatch(/set ephemeral\.identity: apply to keep it$/);
      expect(one(id, product, { ephemeral: { identity: "apply" } })).toBeUndefined();
      expect(one(id, product, {})).toBeUndefined();
    }
    expect(one(id, "plywood", { review_stacks: { ttl: "24h" } })).toBeDefined();
  });
});

describe("the plan of an apply before merge", () => {
  test("holds the plan identity, and both products' repositories that apply before a merge are told which role to grant", () => {
    const id = "credential.plan before merge";
    const EARLY = { identity: { aws: {} }, apply: { when: "pull-request" } };
    expect(productDefault(id, "terragucci")).toBe("plan");
    expect(one(id, "terragucci", EARLY)!.notice).toBe("terragucci: the plan of an apply before merge is made with the plan identity; it was made with the apply identity, which a job now takes only once that commit and its plan are approved. Write the CI files again; where the plan reads with a permission the apply role alone had, grant it to the role identity.plan names, or name another role there");
    expect(one(id, "plywood", EARLY)!.notice).toContain("made with the preview identity; it was made with the up identity");
    expect(one(id, "plywood", EARLY)!.notice).toContain("the role identity.preview names");
    for (const product of ["terragucci", "plywood"] as const) {
      expect(one(id, product, { identity: { aws: {} } })).toBeUndefined();
      expect(one(id, product, { apply: { when: "pull-request" } })).toBeUndefined();
    }
  });
});

describe("the small defaults the products share", () => {
  test("a pull request's environment lives 24h, and plywood's repositories that set no ttl are told", () => {
    const id = "config.ephemeral.ttl";
    for (const product of ["plywood", "terragucci"] as const) expect(productDefault(id, product)).toBe("24h");
    expect(one(id, "plywood", { ephemeral: {} })!.notice).toBe("plywood: a pull request's environment is taken down 24h after its last update; it stood for 72h; set ephemeral.ttl: 72h to keep it");
    expect(one(id, "plywood", { review_stacks: { ttl: "48h" } })).toBeUndefined();
    expect(one(id, "plywood", {})).toBeUndefined();
    expect(one(id, "terragucci", { ephemeral: {} })).toBeUndefined();
  });

  test("the review's instructions are read at .chant/review.md, and terragucci's older file still counts", () => {
    const id = "config.review instructions";
    expect(productDefault(id, "terragucci")).toBe(REVIEW_INSTRUCTIONS);
    expect(olderProductDefault(id, "terragucci")).toBe(".terragucci/review.md");
    expect(olderProductDefault(id, "plywood")).toBeUndefined();
    expect(one(id, "terragucci", { review: { agent: true } })!.notice).toContain(".terragucci/review.md, which still counts where .chant/review.md is missing");
    for (const review of [{ agent: false }, { agent: true, instructions: "docs/review.md" }]) expect(one(id, "terragucci", { review })).toBeUndefined();
    expect(one(id, "plywood", { review: { agent: true } })).toBeUndefined();
  });

  test("a message names a wave as chant does, and terragucci's repositories that notify are told", () => {
    const id = "verb.wave label";
    expect(productDefault(id, "terragucci")).toBe(CHANT_NOTIFY_WAVE_TEMPLATE);
    expect(one(id, "terragucci", { notify: { slack: "SLACK" } })).toMatchObject({ from: "wave {k}", to: "wave {k} ({name}) of {spec}" });
    expect(one(id, "terragucci", {})).toBeUndefined();
    expect(one(id, "plywood", { notify: { slack: "SLACK" } })).toBeUndefined();
  });

  test("no arguments exits 1, and plywood's repositories are told", () => {
    const id = "exit.no arguments";
    for (const product of ["plywood", "terragucci"] as const) expect(productDefault(id, product)).toBe(1);
    expect(one(id, "plywood", {})).toMatchObject({ from: 0, to: 1 });
    expect(one(id, "terragucci", {})).toBeUndefined();
  });
});

describe("config.lookup", () => {
  test("goes up to the repository's root in every product, and config check leaves it to the run it changes", () => {
    for (const product of ["plywood", "terragucci"] as const) expect(productDefault("config.lookup", product)).toBe("repository");
    expect(olderProductDefault("config.lookup", "terragucci")).toBe("directory");
    for (const product of ["plywood", "terragucci"] as const) expect(one("config.lookup", product, {})).toBeUndefined();
  });
});

describe("the audit commands", () => {
  test("audit reads and audit record writes in every product, and repositories with a reports bucket are told which one moved", () => {
    const reports = { reports: { bucket: "s3://b" } };
    for (const product of ["plywood", "terragucci"] as const) {
      expect([productDefault("command.audit", product), productDefault("command.audit record", product)]).toEqual(["reads", "writes"]);
      expect(moved(product, {}).filter((m) => m.id.startsWith("command."))).toEqual([]);
    }
    expect(moved("terragucci", reports).filter((m) => m.id.startsWith("command.")).map((m) => [m.id, m.notice])).toEqual([
      ["command.audit", "terragucci: audit reads the trail and stores nothing; audit record builds the record and stores it; a step that runs audit with no table still writes the record, and says so. Change it to audit record"],
    ]);
    expect(moved("plywood", reports).filter((m) => m.id.startsWith("command.")).map((m) => m.id)).toEqual(["command.audit record"]);
    // plywood's older key for the bucket counts too.
    expect(one("command.audit record", "plywood", { reports: { url: "s3://b" } })).toBeDefined();
  });
});

describe("exit.guard", () => {
  test("is 1 in every product, and a checkout with terragucci's guard is told", () => {
    for (const product of ["plywood", "terragucci"] as const) expect(productDefault("exit.guard", product)).toBe(1);
    expect(movedProductDefaults({}, { words: words.terragucci, guard: true }).map((m) => [m.id, m.from, m.to])).toContainEqual(["exit.guard", 3, 1]);
    expect(movedProductDefaults({}, { words: words.terragucci }).some((m) => m.id === "exit.guard")).toBe(false);
    expect(movedProductDefaults({}, { words: words.plywood, guard: true }).some((m) => m.id === "exit.guard")).toBe(false);
  });
});

describe("artifact.agent guard", () => {
  test("is the committed settings file, and a checkout terragucci guards is told", () => {
    const id = "artifact.agent guard";
    for (const product of ["plywood", "terragucci"] as const) expect(productDefault(id, product)).toBe(CLAUDE_SETTINGS_SHARED);
    expect(olderProductDefault(id, "terragucci")).toBe(CLAUDE_SETTINGS_LOCAL);
    const told = (product: "plywood" | "terragucci", guard?: boolean) => movedProductDefaults({}, { words: words[product], ...(guard ? { guard } : {}) }).find((m) => m.id === id)?.notice;
    expect(told("terragucci", true)).toContain(".claude/settings.local.json, on this checkout alone, and a hook there still guards it");
    expect([told("terragucci"), told("plywood", true)]).toEqual([undefined, undefined]);
  });

  test("with the files that hold the hook, both notices are for one in the local file alone", () => {
    const ids = (guard: string[]) => movedProductDefaults({}, { words: words.terragucci, guard }).map((m) => m.id).filter((id) => id.includes("guard"));
    expect(ids([CLAUDE_SETTINGS_LOCAL])).toEqual(["exit.guard", "artifact.agent guard"]);
    for (const files of [[], [CLAUDE_SETTINGS_SHARED], [CLAUDE_SETTINGS_SHARED, CLAUDE_SETTINGS_LOCAL]]) expect(ids(files)).toEqual([]);
  });
});

describe("exit.drift", () => {
  test("is 2 in every product, and terragucci's repositories with a schedule are told", () => {
    for (const product of ["plywood", "terragucci"] as const) expect(productDefault("exit.drift", product)).toBe(2);
    expect(one("exit.drift", "terragucci", DRIFT)).toMatchObject({ from: 0, to: 2, notice: expect.stringContaining("exits 2; it exited 0") });
    expect(one("exit.drift", "terragucci", { drift: "0 6 * * *" })).toBeDefined();
    expect(one("exit.drift", "terragucci", {})).toBeUndefined();
    expect(one("exit.drift", "plywood", DRIFT)).toBeUndefined();
  });

  test("a scheduled drift job that finds drift passes, and plywood's repositories with a schedule are told", () => {
    for (const product of ["plywood", "terragucci"] as const) expect(productDefault("stage.drift", product)).toBe("success");
    expect(one("stage.drift", "plywood", DRIFT)).toMatchObject({ from: "failure", to: "success", notice: "plywood: a scheduled drift job that finds drift ends in success; it ended in failure. The job reports the drift and stays green, and the command exits 2, so an alert that waited for a failed job has to watch the report" });
    expect(one("stage.drift", "plywood", {})).toBeUndefined();
    // terragucci's job passed on drift before, too, except the run that opened an issue for the agent.
    expect(one("stage.drift", "terragucci", DRIFT)).toBeUndefined();
    expect(one("stage.drift", "terragucci", { ...DRIFT, agent: { drift: false } })).toBeUndefined();
    expect(one("stage.drift", "terragucci", { agent: { drift: true } })).toBeUndefined();
    expect(one("stage.drift", "terragucci", { ...DRIFT, agent: { drift: true } })!.notice).toBe("terragucci: with agent.drift, a drift run that opens an issue for the agent ends in success; it ended in failure. The agent still starts, so an alert that waited for a failed run has to watch the issue");
  });
});
