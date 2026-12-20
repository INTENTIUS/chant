/**
 * The hand-written plan policies of the `aws` rule set (#5679): rules a rule
 * description cannot state, because they read JSON held in a string or
 * relate several resources. Re-exported from `./aws.ts`; their source checks
 * are `tf2NN.ts` under `../lint/post-synth/`.
 *
 * Every value is read after `r.isKnown(path)`. A value the plan knows only
 * after apply fails at the rule's own level (`deny` for an `error` rule,
 * `warn` otherwise) when it decides the answer, with a message that starts
 * `Not determined at plan time:`; a known fact that settles the answer still
 * settles it.
 *
 * Like `../plan-policy.ts`, this module imports only that module and the
 * pure `../described/s3-tls-policy.ts`, so the policies bundle into the
 * sandboxed policy child.
 */
import { allOf, anyOf, tlsPolicyString, type Tls } from "../described/s3-tls-policy";
import { deny, policy, warn, type PlanFinding, type ResourceChange, type TerraformPlan } from "../plan-policy";

type Level = typeof deny;

function containersOf(r: ResourceChange): { kind: "containers"; list: Array<Record<string, unknown>> } | { kind: "unknown"; why: string } {
  if (!r.isKnown("container_definitions")) return { kind: "unknown", why: "`container_definitions` is known only after apply" };
  const raw = r.after.container_definitions;
  if (typeof raw !== "string") return { kind: "containers", list: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: "unknown", why: "`container_definitions` is not valid JSON" };
  }
  if (!Array.isArray(parsed)) return { kind: "containers", list: [] };
  return { kind: "containers", list: parsed.filter((c): c is Record<string, unknown> => typeof c === "object" && c !== null && !Array.isArray(c)) };
}

function label(c: Record<string, unknown>, index: number): string {
  return typeof c.name === "string" ? `container "${c.name}"` : `container ${index + 1}`;
}

/** A per-container plan policy over `aws_ecs_task_definition.container_definitions`. */
function containerPolicy(id: string, level: Level, tail: string, judge: (c: Record<string, unknown>, label: string) => string | undefined) {
  return policy(id, (plan: TerraformPlan) => {
    const out: PlanFinding[] = [];
    for (const r of plan.resources("aws_ecs_task_definition")) {
      const read = containersOf(r);
      if (read.kind === "unknown") {
        out.push(level(`Not determined at plan time: ${r.address}: ${read.why}, ${tail}`, r));
        continue;
      }
      read.list.forEach((c, i) => {
        const message = judge(c, label(c, i));
        if (message) out.push(level(`${r.address} ${message}`, r));
      });
    }
    return out;
  });
}

/** TF212, the port of WAW047: a container with `privileged: true`. */
export const TF212 = containerPolicy("TF212", deny, "so TF212 cannot tell whether a container runs privileged. Make the value known at plan time.", (c, l) =>
  c.privileged === true ? `${l} plans \`privileged = true\`, which gives it root access to the host. Remove it.` : undefined,
);

/** TF220, the port of WAW048: a container with no `logConfiguration`. */
export const TF220 = containerPolicy("TF220", warn, "so TF220 cannot tell whether every container has a log configuration. Make the value known at plan time.", (c, l) =>
  c.logConfiguration === undefined || c.logConfiguration === null ? `${l} plans no \`logConfiguration\`, so ECS keeps none of its output. Add one.` : undefined,
);

// ── TF211: S3 bucket with no policy that denies requests without TLS ──

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** `module.a[0].module.b` → `["a", "b"]`. */
function moduleNames(moduleAddress: string): string[] {
  return [...moduleAddress.matchAll(/module\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]!);
}

/** The configuration module a resource change belongs to. */
function configModule(plan: TerraformPlan, moduleAddress: string): Json | undefined {
  const configuration = plan.raw.configuration;
  if (!isObj(configuration) || !isObj(configuration.root_module)) return undefined;
  let mod: Json = configuration.root_module;
  for (const name of moduleNames(moduleAddress)) {
    const calls = mod.module_calls;
    if (!isObj(calls) || !isObj(calls[name]) || !isObj((calls[name] as Json).module)) return undefined;
    mod = (calls[name] as Json).module as Json;
  }
  return mod;
}

function configResource(mod: Json | undefined, mode: "managed" | "data", type: string, name: string): Json | undefined {
  const list = mod?.resources;
  if (!Array.isArray(list)) return undefined;
  return list.find((r): r is Json => isObj(r) && r.mode === mode && r.type === type && r.name === name);
}

function expression(cfg: Json | undefined, key: string): Json | undefined {
  const e = isObj(cfg?.expressions) ? (cfg!.expressions as Json)[key] : undefined;
  return isObj(e) ? e : undefined;
}

function references(cfg: Json | undefined, key: string): string[] {
  const refs = expression(cfg, key)?.references;
  return Array.isArray(refs) ? refs.filter((r): r is string => typeof r === "string") : [];
}

/** A string or list of strings in configuration: its constant value, or unknown. */
function constant(e: unknown, what: string): { value: unknown } | Tls {
  if (isObj(e) && "constant_value" in e) return { value: e.constant_value };
  return { kind: "unknown", why: `${what} is not a constant in the configuration` };
}

function constHolds(e: unknown, what: string, want: (s: string) => boolean): Tls {
  if (e === undefined) return { kind: "no" };
  const c = constant(e, what);
  if ("kind" in c) return c;
  const list = Array.isArray(c.value) ? c.value : [c.value];
  return list.some((x) => typeof x === "string" && want(x)) ? { kind: "yes" } : { kind: "no" };
}

/** A `data "aws_iam_policy_document"` read from the plan's configuration, for a document the plan reads only at apply. */
function configDocument(doc: Json, address: string): Tls {
  const ex = isObj(doc.expressions) ? (doc.expressions as Json) : {};
  const statements = Array.isArray(ex.statement) ? ex.statement.filter(isObj) : [];
  if (statements.length === 0) return { kind: "unknown", why: `\`${address}\` shows no \`statement\` in the configuration (a \`dynamic\` block is not shown there)` };
  const found = anyOf(
    statements.map((s, i) => {
      const at = `\`${address}\` statement ${i + 1}`;
      const effect = s.effect === undefined ? { value: "Allow" } : constant(s.effect, `${at} effect`);
      const principals = Array.isArray(s.principals) ? s.principals.filter(isObj) : [];
      const conditions = Array.isArray(s.condition) ? s.condition.filter(isObj) : [];
      return allOf([
        "kind" in effect ? effect : effect.value === "Deny" ? { kind: "yes" } : { kind: "no" },
        anyOf(principals.map((p) => allOf([constHolds(p.type, `${at} principals type`, (t) => t === "*" || t === "AWS"), constHolds(p.identifiers, `${at} principals identifiers`, (x) => x === "*")]))),
        constHolds(s.actions, `${at} actions`, (x) => x === "*" || x.toLowerCase() === "s3:*"),
        anyOf(
          conditions.map((c) =>
            allOf([
              constHolds(c.test, `${at} condition test`, (t) => t === "Bool"),
              constHolds(c.variable, `${at} condition variable`, (v) => v.toLowerCase() === "aws:securetransport"),
              constHolds(c.values, `${at} condition values`, (v) => v.toLowerCase() === "false"),
            ]),
          ),
        ),
      ]);
    }),
  );
  const merged = ["source_policy_documents", "override_policy_documents"].filter((k) => ex[k] !== undefined);
  if (merged.length === 0) return found;
  if (found.kind === "yes" && !merged.includes("override_policy_documents")) return found;
  return { kind: "unknown", why: `\`${address}\` merges \`${merged.join("`, `")}\`, which the rule does not read` };
}

/** One policy document of a resource change: the known string, or the configuration of a policy document data source. */
function planPolicy(plan: TerraformPlan, r: ResourceChange, cfg: Json | undefined): Tls {
  if (r.isKnown("policy")) return tlsPolicyString((r.raw.change as Json | undefined)?.after && ((r.raw.change as Json).after as Json).policy);
  const ref = references(cfg, "policy")
    .map((x) => /^data\.aws_iam_policy_document\.([A-Za-z_][\w-]*)$/.exec(x)?.[1])
    .find((x) => x !== undefined);
  const doc = ref === undefined ? undefined : configResource(configModule(plan, r.moduleAddress), "data", "aws_iam_policy_document", ref);
  if (doc) return configDocument(doc, `data.aws_iam_policy_document.${ref}`);
  return { kind: "unknown", why: `\`${r.address}\` \`policy\` is known only after apply` };
}

const stripIndex = (moduleAddress: string): string => moduleNames(moduleAddress).join(".");

function knownString(r: ResourceChange, key: string): string | undefined {
  if (!r.isKnown(key)) return undefined;
  const v = ((r.raw.change as Json | undefined)?.after as Json | undefined)?.[key];
  return typeof v === "string" ? v : undefined;
}

/** TF211, the port of WAW042: an S3 bucket with no bucket policy that denies requests without TLS. */
export const TF211 = policy("TF211", (plan: TerraformPlan) => {
  const out: PlanFinding[] = [];
  const buckets = plan.resources("aws_s3_bucket");
  const verdicts = new Map<ResourceChange, Tls[]>(buckets.map((b) => [b, []]));
  const doubts: string[] = [];

  for (const b of buckets) {
    const cfg = configResource(configModule(plan, b.moduleAddress), "managed", "aws_s3_bucket", b.name);
    if (b.isKnown("policy")) {
      const inline = knownString(b, "policy");
      if (inline) verdicts.get(b)!.push(tlsPolicyString(inline));
    } else if (expression(cfg, "policy")) {
      verdicts.get(b)!.push({ kind: "unknown", why: "its inline `policy` is known only after apply" });
    }
  }

  for (const p of plan.resources("aws_s3_bucket_policy")) {
    const cfg = configResource(configModule(plan, p.moduleAddress), "managed", "aws_s3_bucket_policy", p.name);
    const refName = references(cfg, "bucket")
      .map((x) => /^aws_s3_bucket\.([A-Za-z_][\w-]*)$/.exec(x)?.[1])
      .find((x) => x !== undefined);
    let targets: ResourceChange[] = [];
    if (refName !== undefined) {
      const same = buckets.filter((b) => b.name === refName && stripIndex(b.moduleAddress) === stripIndex(p.moduleAddress));
      targets = same.length > 1 ? same.filter((b) => b.index !== undefined && b.index === p.index && b.moduleAddress === p.moduleAddress) : same;
    }
    if (targets.length === 0) {
      const name = knownString(p, "bucket");
      if (name !== undefined) targets = buckets.filter((b) => knownString(b, "bucket") === name);
      else {
        doubts.push(`\`${p.address}\` may name it (its \`bucket\` is known only after apply)`);
        continue;
      }
    }
    if (targets.length === 0) continue;
    const v = planPolicy(plan, p, cfg);
    for (const b of targets) verdicts.get(b)!.push(v.kind === "unknown" && !v.why.startsWith("`") ? { kind: "unknown", why: `\`${p.address}\`: ${v.why}` } : v);
  }

  for (const b of buckets) {
    const found = verdicts.get(b)!;
    const v = anyOf([...found, ...doubts.map((why): Tls => ({ kind: "unknown", why }))]);
    if (v.kind === "yes") continue;
    if (v.kind === "unknown") {
      out.push(deny(`Not determined at plan time: ${b.address}: ${v.why}, so TF211 cannot tell whether the bucket refuses requests without TLS. Make the value known at plan time.`, b));
      continue;
    }
    out.push(
      deny(
        found.length === 0
          ? `${b.address} has no bucket policy, so it accepts requests over plain HTTP. Add an \`aws_s3_bucket_policy\` that denies \`s3:*\` to \`"*"\` when \`aws:SecureTransport\` is \`false\`.`
          : `${b.address} has a bucket policy with no statement that denies requests without TLS. Add one that denies \`s3:*\` to \`"*"\` when \`aws:SecureTransport\` is \`false\`.`,
        b,
      ),
    );
  }
  return out;
});

// ── TF213: a security group rule opens a port other than 80 or 443 to the internet ──

type Answer<T> = { state: "yes"; value: T } | { state: "no" } | { state: "unknown"; why: string[] };
const NO_ANSWER = { state: "no" } as const;
type Step = string | number;

function showSteps(steps: readonly Step[]): string {
  return steps.map((s, i) => (typeof s === "number" ? `[${s}]` : i === 0 ? s : `.${s}`)).join("");
}

function readAt(r: ResourceChange, steps: readonly Step[]): { known: true; value: unknown } | { known: false; why: string } {
  if (!r.isKnown(steps)) return { known: false, why: `\`${showSteps(steps)}\` is known only after apply` };
  let at: unknown = (r.raw.change as Json | undefined)?.after;
  for (const step of steps) {
    if (at === null || typeof at !== "object") return { known: true, value: undefined };
    at = (at as Record<string | number, unknown>)[step];
  }
  return { known: true, value: at };
}

function planOpenCidr(r: ResourceChange, base: readonly Step[], names: readonly string[]): Answer<string> {
  const why: string[] = [];
  for (const name of names) {
    const v = readAt(r, [...base, name]);
    if (!v.known) {
      why.push(v.why);
      continue;
    }
    for (const item of Array.isArray(v.value) ? v.value : [v.value]) {
      if (typeof item === "string" && (item.trim() === "0.0.0.0/0" || item.trim() === "::/0")) return { state: "yes", value: item.trim() };
    }
  }
  return why.length > 0 ? { state: "unknown", why } : NO_ANSWER;
}

function planPort(r: ResourceChange, steps: readonly Step[]): Answer<number> {
  const v = readAt(r, steps);
  if (!v.known) return { state: "unknown", why: [v.why] };
  const n = typeof v.value === "number" ? v.value : typeof v.value === "string" ? Number(v.value.trim()) : NaN;
  return Number.isInteger(n) ? { state: "yes", value: n } : { state: "unknown", why: [`\`${showSteps(steps)}\` is not set`] };
}

function planExposure(r: ResourceChange, base: readonly Step[], protocolName: string): Answer<string> {
  const p = readAt(r, [...base, protocolName]);
  if (!p.known) return { state: "unknown", why: [p.why] };
  const protocol = p.value === null || p.value === undefined || p.value === "" ? "tcp" : String(p.value).trim().toLowerCase();
  if (protocol === "-1" || protocol === "all") return { state: "yes", value: "every port (protocol -1)" };
  if (["icmp", "icmpv6", "1", "58"].includes(protocol)) return NO_ANSWER;
  if (!["tcp", "udp", "6", "17"].includes(protocol)) return { state: "yes", value: `protocol ${protocol}` };
  const from = planPort(r, [...base, "from_port"]);
  const to = planPort(r, [...base, "to_port"]);
  if (from.state !== "yes" || to.state !== "yes") {
    return { state: "unknown", why: [...(from.state === "unknown" ? from.why : []), ...(to.state === "unknown" ? to.why : [])] };
  }
  if (from.value === to.value && (from.value === 80 || from.value === 443)) return NO_ANSWER;
  return { state: "yes", value: from.value === to.value ? `${protocol} port ${from.value}` : `${protocol} ports ${from.value}-${to.value}` };
}

type IngressVerdict = { state: "open"; cidr: string; reach: string } | { state: "closed" } | { state: "unknown"; why: string[] };

function judgeIngress(ingress: Answer<true>, cidr: Answer<string>, reach: Answer<string>): IngressVerdict {
  if (ingress.state === "no" || cidr.state === "no" || reach.state === "no") return { state: "closed" };
  const why = [ingress, cidr, reach].flatMap((a) => (a.state === "unknown" ? a.why : []));
  if (why.length > 0) return { state: "unknown", why };
  if (cidr.state !== "yes" || reach.state !== "yes") return { state: "closed" };
  return { state: "open", cidr: cidr.value, reach: reach.value };
}

const IS_INGRESS: Answer<true> = { state: "yes", value: true };

/** TF213, the port of WAW049: an ingress rule from 0.0.0.0/0 or ::/0 on anything but TCP or UDP port 80 or 443. */
export const TF213 = policy("TF213", (plan: TerraformPlan) => {
  const out: PlanFinding[] = [];
  const report = (r: ResourceChange, where: string, v: IngressVerdict) => {
    const subject = where === "" ? r.address : `${r.address} ${where}`;
    if (v.state === "open") {
      out.push(deny(`${subject} allows ingress from ${v.cidr} on ${v.reach}. Only TCP or UDP port 80 or 443 should be open to the internet; restrict the CIDR to the sources that need it.`, r));
    } else if (v.state === "unknown") {
      out.push(deny(`Not determined at plan time: ${subject}: ${v.why.join("; ")}, so TF213 cannot tell whether it opens a port other than 80 or 443 to 0.0.0.0/0 or ::/0. Make the value known at plan time.`, r));
    }
  };
  for (const r of plan.resources("aws_security_group")) {
    const change = r.raw.change as Json | undefined;
    const unknownMarks = (change?.after_unknown as Json | undefined)?.ingress;
    if (unknownMarks === true) {
      report(r, "", { state: "unknown", why: ["`ingress` is known only after apply"] });
      continue;
    }
    const after = (change?.after as Json | undefined)?.ingress;
    const length = Math.max(Array.isArray(after) ? after.length : 0, Array.isArray(unknownMarks) ? unknownMarks.length : 0);
    for (let i = 0; i < length; i++) {
      const base = ["ingress", i];
      report(r, `ingress rule ${i + 1}`, judgeIngress(IS_INGRESS, planOpenCidr(r, base, ["cidr_blocks", "ipv6_cidr_blocks"]), planExposure(r, base, "protocol")));
    }
  }
  for (const r of plan.resources("aws_security_group_rule")) {
    const t = readAt(r, ["type"]);
    const ingress: Answer<true> = !t.known ? { state: "unknown", why: [t.why] } : String(t.value ?? "").trim().toLowerCase() === "ingress" ? IS_INGRESS : NO_ANSWER;
    report(r, "", judgeIngress(ingress, planOpenCidr(r, [], ["cidr_blocks", "ipv6_cidr_blocks"]), planExposure(r, [], "protocol")));
  }
  for (const r of plan.resources("aws_vpc_security_group_ingress_rule")) {
    report(r, "", judgeIngress(IS_INGRESS, planOpenCidr(r, [], ["cidr_ipv4", "cidr_ipv6"]), planExposure(r, [], "ip_protocol")));
  }
  return out;
});

// ── TF224: a service control policy is attached to nothing ──

/** TF224, the port of WAW057: a service control policy that no attachment in the plan names. */
export const TF224 = policy("TF224", (plan: TerraformPlan) => {
  const out: PlanFinding[] = [];
  const policies = plan.resources("aws_organizations_policy");
  const attached = new Set<ResourceChange>();
  const doubts: string[] = [];
  for (const a of plan.resources("aws_organizations_policy_attachment")) {
    const cfg = configResource(configModule(plan, a.moduleAddress), "managed", "aws_organizations_policy_attachment", a.name);
    const refName = references(cfg, "policy_id")
      .map((x) => /^aws_organizations_policy\.([A-Za-z_][\w-]*)$/.exec(x)?.[1])
      .find((x) => x !== undefined);
    let targets: ResourceChange[] = [];
    if (refName !== undefined) {
      const same = policies.filter((p) => p.name === refName && stripIndex(p.moduleAddress) === stripIndex(a.moduleAddress));
      targets = same.length > 1 ? same.filter((p) => p.index !== undefined && p.index === a.index && p.moduleAddress === a.moduleAddress) : same;
    }
    if (targets.length === 0) {
      const id = knownString(a, "policy_id");
      if (id !== undefined) targets = policies.filter((p) => knownString(p, "id") === id);
      else {
        doubts.push(`\`${a.address}\` may name it (its \`policy_id\` is known only after apply)`);
        continue;
      }
    }
    for (const p of targets) attached.add(p);
  }
  for (const p of policies) {
    if (attached.has(p)) continue;
    const why = [...doubts];
    if (!p.isKnown("type")) why.unshift("`type` is known only after apply");
    else if ((knownString(p, "type") ?? "SERVICE_CONTROL_POLICY") !== "SERVICE_CONTROL_POLICY") continue;
    if (why.length > 0) {
      out.push(deny(`Not determined at plan time: ${p.address}: ${why.join("; ")}, so TF224 cannot tell whether the service control policy is attached. Make the value known at plan time.`, p));
      continue;
    }
    out.push(deny(`${p.address} is a service control policy that no \`aws_organizations_policy_attachment\` in this plan attaches, so it filters nothing. Attach it to the organization root, an organizational unit or an account.`, p));
  }
  return out;
});

// ── TF225: an RDS instance with automated backups turned off ──

/**
 * TF225, the port of WAW039 for `aws_db_instance`. Its source check is built
 * from the description `dbInstanceBackupRetention` (`../described/aws.ts`).
 * Written by hand because `backup_retention_period` is computed: a new
 * instance that leaves it unset shows it as known only after apply, and the
 * plan's configuration settles that case, since RDS then keeps 1 day.
 */
export const TF225 = policy("TF225", (plan: TerraformPlan) => {
  const out: PlanFinding[] = [];
  for (const r of plan.resources("aws_db_instance")) {
    const cfg = configResource(configModule(plan, r.moduleAddress), "managed", "aws_db_instance", r.name);
    const configured = cfg !== undefined;
    const replica = readAt(r, ["replicate_source_db"]);
    if (replica.known && typeof replica.value === "string" && replica.value !== "") continue;
    const retention = readAt(r, ["backup_retention_period"]);
    const why: string[] = [];
    if (!replica.known) why.push(replica.why);
    let value: unknown;
    if (retention.known) value = retention.value;
    else if (configured && expression(cfg, "backup_retention_period") === undefined) value = 1;
    else why.push(retention.why);
    if (value !== undefined && value !== null && Number(value) !== 0) continue;
    if (why.length > 0) {
      out.push(deny(`Not determined at plan time: ${r.address}: ${why.join("; ")}, so TF225 cannot tell whether the instance keeps backups. Make the value known at plan time.`, r));
      continue;
    }
    if (value === undefined || value === null) continue;
    out.push(deny(`${r.address} plans \`backup_retention_period = 0\`, which turns automated backups off. Set a retention of 1 to 35 days.`, r));
  }
  return out;
});
