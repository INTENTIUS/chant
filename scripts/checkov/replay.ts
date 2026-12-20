/**
 * Replay each converted Checkov policy's own fixture against both faces of
 * its rule (#5679), and decide what ships.
 *
 *   npx tsx --conditions=@intentius/chant-source scripts/checkov/replay.ts --source <checkov checkout> --work <scratch dir> [--only CKV2_AWS_41,...]
 *
 * For every policy `convert.ts` converted (`conversion.json`):
 *
 * - Source face: the fixture's `.tf` files are parsed as one root module and
 *   the rule's source check runs over them.
 * - Plan face: the `.tf` files are copied to `<work>/plan/<id>/` with one added
 *   file of placeholder provider settings (fake static keys, the providers'
 *   skip flags, no account). `terraform init` downloads the providers pinned in
 *   `pin.ts` into `<work>/plugin-cache`; `terraform plan` runs with every proxy
 *   variable pointed at a closed local port, so a provider that needs the
 *   network fails the plan instead of reaching a cloud. Nothing is applied.
 *   azurerm asks for a token while it is configured; the replay starts a
 *   stand-in on 127.0.0.1 (`azure-standin.ts`) that answers that one request
 *   with an unsigned placeholder token, and stops it after the plan.
 *
 * Both are compared with the fixture's `expected.yaml` (`agreement.ts`). A
 * policy ships when both faces agree. Its fixture, `expected.yaml` and the plan
 * JSON are copied to `lexicons/terraform/src/checkov/__fixtures__/<id>/` with a
 * NOTICE, for the set's tests. The verdicts go to `replay.json`; run
 * `convert.ts` again to register the rules that ship.
 */
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PostSynthContext } from "../../packages/core/src/lint/post-synth";
import { checkPlan } from "../../packages/core/src/plan-policy/testing";
import { blocksToEntities } from "../../lexicons/terraform/src/hcl/parse";
import { terraformSourceCheck } from "../../lexicons/terraform/src/described/source";
import { terraformPlanRule } from "../../lexicons/terraform/src/described/plan";
import { disagreements, parseExpected, planJudged, sourceJudged } from "../../lexicons/terraform/src/checkov/agreement";
import { CHECKOV_PIN } from "../../lexicons/terraform/src/checkov/pin";
import { startAzureStandin } from "./azure-standin";
import type { CheckovRule } from "../../lexicons/terraform/src/checkov/types";
import { CHECKOV_DIR, CONVERSION, REPLAY, RULES_DIR, checkVersion, exportName, fileName, type Conversion, type PolicyRecord, type ReplayVerdict } from "./convert";

const FIXTURES = join(CHECKOV_DIR, "__fixtures__");
const TERRAFORM = process.env.TERRAFORM ?? "terraform";

interface Args {
  source: string;
  work: string;
  allowOtherVersion: boolean;
  only?: Set<string>;
}

function parseArgs(argv: string[]): Args {
  const a: Partial<Args> = { allowOtherVersion: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--source") a.source = argv[++i];
    else if (argv[i] === "--work") a.work = argv[++i];
    else if (argv[i] === "--allow-other-version") a.allowOtherVersion = true;
    else if (argv[i] === "--only") a.only = new Set(argv[++i]!.split(","));
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  if (!a.source || !a.work) throw new Error("--source <checkov checkout> and --work <scratch dir> are required");
  return a as Args;
}

function tfFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".tf"))
    .sort();
}

/** The placeholder provider settings for the providers a fixture's blocks name. No credentials, no account. */
export function providerFile(sources: string[]): string {
  const text = sources.join("\n");
  const prefixes = new Set([...text.matchAll(/^\s*(?:resource|data)\s+"([a-z0-9]+)_/gm)].map((m) => m[1]!));
  const required: string[] = [];
  const blocks: string[] = [];
  if (prefixes.has("aws")) {
    required.push(`    aws = { source = "${CHECKOV_PIN.providers.aws.source}", version = "${CHECKOV_PIN.providers.aws.version}" }`);
    blocks.push(
      [
        'provider "aws" {',
        '  region                      = "us-east-1"',
        '  access_key                  = "chant-placeholder"',
        '  secret_key                  = "chant-placeholder"',
        "  skip_credentials_validation = true",
        "  skip_requesting_account_id  = true",
        "  skip_metadata_api_check     = true",
        "  skip_region_validation      = true",
        "}",
      ].join("\n"),
    );
  }
  if (prefixes.has("azurerm")) {
    // Managed identity, with ARM_MSI_ENDPOINT set to the local stand-in by plan().
    required.push(`    azurerm = { source = "${CHECKOV_PIN.providers.azurerm.source}", version = "${CHECKOV_PIN.providers.azurerm.version}" }`);
    blocks.push(
      [
        'provider "azurerm" {',
        "  features {}",
        '  environment                = "public"',
        '  subscription_id            = "00000000-0000-0000-0000-000000000000"',
        '  tenant_id                  = "00000000-0000-0000-0000-000000000000"',
        "  use_msi                    = true",
        "  use_cli                    = false",
        "  skip_provider_registration = true",
        "}",
      ].join("\n"),
    );
  }
  if (prefixes.has("google")) {
    required.push(`    google = { source = "${CHECKOV_PIN.providers.google.source}", version = "${CHECKOV_PIN.providers.google.version}" }`);
    blocks.push(['provider "google" {', '  project      = "chant-placeholder"', '  region       = "us-central1"', '  access_token = "chant-placeholder"', "}"].join("\n"));
    if (text.includes("google-beta")) {
      required.push(`    google-beta = { source = "hashicorp/google-beta", version = "${CHECKOV_PIN.providers.google.version}" }`);
      blocks.push(['provider "google-beta" {', '  project      = "chant-placeholder"', '  region       = "us-central1"', '  access_token = "chant-placeholder"', "}"].join("\n"));
    }
  }
  return [
    "# Added by chant's Checkov fixture replay: placeholder provider settings, no credentials.",
    "terraform {",
    "  required_providers {",
    ...required,
    "  }",
    "}",
    "",
    ...blocks.flatMap((b) => [b, ""]),
  ].join("\n");
}

const DEAD_PROXY = "http://127.0.0.1:9";
const LOOPBACK = "127.0.0.1,localhost";

/** Run terraform without blocking the event loop, so the in-process Azure stand-in can answer. */
function run(cwd: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(TERRAFORM, args, { cwd, env, encoding: "utf-8", maxBuffer: 256 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: `${stdout ?? ""}${err ? (stderr ?? "") : ""}` });
    });
  });
}

function firstError(out: string): string {
  const lines = out.split("\n");
  const i = lines.findIndex((l) => /^\s*(│\s*)?Error: /.test(l));
  if (i < 0) return out.trim().split("\n").slice(-1)[0] ?? "unknown error";
  const head = lines[i]!.replace(/^\s*(│\s*)?Error:\s*/, "").trim();
  const detail = lines
    .slice(i + 1, i + 12)
    .map((l) => l.replace(/^\s*│\s?/, "").trim())
    .find((l) => l !== "" && !l.startsWith("on ") && !/^\d+:/.test(l) && !l.startsWith("─"));
  return detail ? `${head}: ${detail}` : head;
}

/**
 * Make a plan JSON from a fixture, or say why it cannot be made.
 *
 * An azurerm fixture is planned with the local stand-in (`azure-standin.ts`)
 * running: `ARM_MSI_ENDPOINT` points at it, and `ARM_PROVIDER_ENHANCED_VALIDATION`
 * is `false` so the provider does not list the subscription's resource providers
 * from Resource Manager. Only 127.0.0.1 is exempt from the dead proxy; a request
 * for any other host still fails the plan. Every request the stand-in saw is
 * written to `standin.log`, and a request it does not serve fails the plan.
 */
async function plan(fixtureDir: string, id: string, work: string): Promise<{ plan?: unknown; error?: string }> {
  const dir = join(work, "plan", id);
  mkdirSync(dir, { recursive: true });
  const files = tfFiles(fixtureDir);
  for (const f of files) copyFileSync(join(fixtureDir, f), join(dir, f));
  const provider = providerFile(files.map((f) => readFileSync(join(fixtureDir, f), "utf-8")));
  writeFileSync(join(dir, "zz_chant_providers.tf"), provider);
  if (!provider.includes('provider "azurerm"')) return planIn(dir, work);
  const standin = await startAzureStandin();
  try {
    const made = await planIn(dir, work, { ARM_MSI_ENDPOINT: standin.msiEndpoint, ARM_PROVIDER_ENHANCED_VALIDATION: "false", NO_PROXY: LOOPBACK, no_proxy: LOOPBACK });
    writeFileSync(join(dir, "standin.log"), standin.requests.map((r) => `${r.served ? "served" : "refused"} ${r.method} ${r.url}\n`).join(""));
    const refused = standin.requests.find((r) => !r.served);
    if (refused && !made.error) return { error: `terraform plan asks the Azure stand-in for ${refused.method} ${refused.url.split("?")[0]}, which it does not serve` };
    return made;
  } finally {
    await standin.close();
  }
}

/** `terraform init`, then `plan` and `show` behind the dead proxy, in `dir`. `extra` adds to or overrides the offline environment. */
async function planIn(dir: string, work: string, extra: NodeJS.ProcessEnv = {}): Promise<{ plan?: unknown; error?: string }> {
  const cache = join(work, "plugin-cache");
  mkdirSync(cache, { recursive: true });
  const base: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TF_PLUGIN_CACHE_DIR: cache,
    TF_PLUGIN_CACHE_MAY_BREAK_DEPENDENCY_LOCK_FILE: "1",
    TF_IN_AUTOMATION: "1",
    CHECKPOINT_DISABLE: "1",
  };
  const init = await run(dir, ["init", "-input=false", "-backend=false", "-no-color"], base);
  writeFileSync(join(dir, "init.log"), init.out);
  if (!init.ok) return { error: `terraform init fails: ${firstError(init.out)}` };
  const offline: NodeJS.ProcessEnv = { ...base, HTTPS_PROXY: DEAD_PROXY, HTTP_PROXY: DEAD_PROXY, https_proxy: DEAD_PROXY, http_proxy: DEAD_PROXY, NO_PROXY: "", no_proxy: "", ...extra };
  const p = await run(dir, ["plan", "-input=false", "-refresh=false", "-lock=false", "-no-color", "-out=plan.bin"], offline);
  writeFileSync(join(dir, "plan.log"), p.out);
  if (!p.ok) {
    const line = p.out.split("\n").find((l) => l.includes("proxyconnect")) ?? "";
    const host = /https:\/\/([^/"\s]+)/.exec(line)?.[1];
    if (/proxyconnect/.test(p.out)) return { error: `terraform plan needs the network: the provider contacts ${host ?? "a cloud endpoint"} when it is configured` };
    return { error: `terraform plan fails: ${firstError(p.out)}` };
  }
  const show = await run(dir, ["show", "-json", "plan.bin"], offline);
  if (!show.ok) return { error: `terraform show fails: ${firstError(show.out)}` };
  writeFileSync(join(dir, "plan.json"), show.out);
  return { plan: JSON.parse(show.out) };
}

function planAddresses(planDoc: unknown, types: Set<string>): string[] {
  const changes = ((planDoc as { resource_changes?: Array<{ address: string; mode: string; type: string }> }).resource_changes ?? []);
  return changes.filter((c) => c.mode === "managed" && types.has(c.type)).map((c) => c.address);
}

function summary(face: string, d: string[]): string {
  const shown = d.slice(0, 2).join("; ");
  return `the ${face} face disagrees with the fixture (${shown}${d.length > 2 ? `; ${d.length - 2} more` : ""})`;
}

async function replayOne(p: PolicyRecord, args: Args): Promise<{ verdict: ReplayVerdict; planDoc?: unknown }> {
  if (!p.fixture) return { verdict: { ships: false, reason: "the policy has no fixture.", source: [], plan: [] } };
  const fixtureDir = join(args.source, p.fixture);
  const expectedFile = join(fixtureDir, "expected.yaml");
  if (!existsSync(expectedFile)) return { verdict: { ships: false, reason: "the fixture has no expected.yaml.", source: [], plan: [] } };
  const expected = parseExpected(readFileSync(expectedFile, "utf-8"));
  const mod = (await import(join(RULES_DIR, fileName(p.id)))) as Record<string, CheckovRule>;
  const rule = mod[exportName(p.id)]!;
  const id = `checkov:${p.id}`;
  const types = new Set(rule.description.faces.terraform!.resources.map((r) => r.type));

  // Source face.
  const files = tfFiles(fixtureDir).map((name) => ({ name, source: readFileSync(join(fixtureDir, name), "utf-8") }));
  const entities = await blocksToEntities(files, "checkov");
  const ctx: PostSynthContext = { outputs: new Map(), entities, buildResult: { outputs: new Map(), entities, warnings: [], errors: [], sourceFileCount: files.length } };
  const addresses = [...entities.keys()].map((k) => k.slice(k.indexOf("/") + 1)).filter((a) => types.has(a.slice(0, a.indexOf("."))));
  const source = disagreements(expected, sourceJudged(addresses, terraformSourceCheck(rule.description, id)(ctx)));

  // Plan face.
  const made = await plan(fixtureDir, p.id, args.work);
  if (made.error) {
    const reason = `the fixture does not plan as written (${made.error})${source.length ? `, and ${summary("source", source)}` : ""}.`;
    return { verdict: { ships: false, reason, source, plan: [made.error] } };
  }
  const verdict = await checkPlan(terraformPlanRule(rule.description, id), made.plan);
  const planD = disagreements(expected, planJudged(planAddresses(made.plan, types), verdict));
  const problems = [...(source.length ? [summary("source", source)] : []), ...(planD.length ? [summary("plan", planD)] : [])];
  const ships = problems.length === 0;
  return { verdict: { ships, ...(ships ? {} : { reason: `${problems.join("; ")}.` }), source, plan: planD }, planDoc: made.plan };
}

const NOTICE = (p: PolicyRecord) =>
  [
    `These files come from Checkov ${CHECKOV_PIN.version} (commit ${CHECKOV_PIN.commit}),`,
    `${p.fixture}/: the .tf files and expected.yaml unchanged,`,
    "and plan.json, which terraform made from those .tf files with chant's placeholder",
    "provider settings (scripts/checkov/replay.ts). Copyright 2019 Palo Alto Networks.",
    "Licensed under the Apache License, Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.",
    "",
  ].join("\n");

function copyFixture(p: PolicyRecord, args: Args, planDoc: unknown): void {
  const from = join(args.source, p.fixture!);
  const to = join(FIXTURES, p.id);
  mkdirSync(to, { recursive: true });
  for (const f of [...tfFiles(from), "expected.yaml"]) copyFileSync(join(from, f), join(to, f));
  writeFileSync(join(to, "plan.json"), `${JSON.stringify(planDoc, null, 2)}\n`);
  writeFileSync(join(to, "NOTICE"), NOTICE(p));
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  checkVersion(args.source, args.allowOtherVersion);
  const conversion = JSON.parse(readFileSync(CONVERSION, "utf-8")) as Conversion;
  const previous: Record<string, ReplayVerdict> = existsSync(REPLAY) ? JSON.parse(readFileSync(REPLAY, "utf-8")) : {};
  const out: Record<string, ReplayVerdict> = args.only ? { ...previous } : {};
  for (const p of conversion.policies) {
    if (p.status !== "converted") continue;
    if (args.only && !args.only.has(p.id)) continue;
    const { verdict, planDoc } = await replayOne(p, args);
    out[p.id] = verdict;
    if (verdict.ships) copyFixture(p, args, planDoc);
    else if (existsSync(join(FIXTURES, p.id))) console.warn(`warning: ${p.id} no longer ships; its fixture directory __fixtures__/${p.id} is stale`);
    console.log(`${p.id}: ${verdict.ships ? "ships" : `does not ship: ${verdict.reason}`}`);
  }
  const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true })));
  writeFileSync(REPLAY, `${JSON.stringify(sorted, null, 2)}\n`);
  const n = Object.values(sorted).filter((v) => v.ships).length;
  console.log(`${Object.keys(sorted).length} replayed, ${n} ship`);
}

await main();
