/**
 * Ready-made plan policies (#5654): TF030 and TF036 over a plan rather than
 * the `.tf` source.
 *
 * The source rules (`./lint/post-synth/tf030.ts`, `./lint/post-synth/tf036.ts`)
 * read literals and report `Not determined` for a value that comes from a
 * variable, a local or a module. A plan has resolved those, so these versions
 * judge what the source rules could not. They keep the source rules' ids,
 * port list, CIDRs and levels.
 *
 * Each judges the managed resources that exist after the plan applies
 * (created, updated, replaced or left alone). A value the plan knows only
 * after apply counts as failed at the rule's own level when it decides the
 * answer: TF030 denies, TF036 warns. A known fact that settles the answer on
 * its own still settles it, so a rule on port 443 passes whatever its CIDR.
 *
 * ```ts
 * // policy/aws.ts
 * export { TF030, TF036 } from "@intentius/chant-lexicon-terraform/plan-rules";
 * ```
 */

import { deny, policy, warn, type PathStep, type PlanFinding, type ResourceChange } from "./plan-policy";

/** The ports TF030 treats as sensitive, with the name a message gives each. Same list as the source rule. */
const SENSITIVE_PORTS: ReadonlyMap<number, string> = new Map([
  [22, "SSH"],
  [3389, "RDP"],
  [3306, "MySQL"],
  [5432, "PostgreSQL"],
]);
const OPEN_CIDRS: ReadonlySet<string> = new Set(["0.0.0.0/0", "::/0"]);
const PORTED_PROTOCOLS = new Set(["tcp", "udp", "6", "17"]);
const ALL_PROTOCOLS = new Set(["-1", "all"]);

type Answer<T> = { state: "yes"; value: T } | { state: "no" } | { state: "unknown"; why: string[] };
const NO = { state: "no" } as const;

function show(steps: readonly PathStep[]): string {
  return steps.map((s, i) => (typeof s === "number" ? `[${s}]` : i === 0 ? s : `.${s}`)).join("");
}

/** The value at `steps` in `r.after`, or why it cannot be read. */
function read(r: ResourceChange, steps: readonly PathStep[]): { known: true; value: unknown } | { known: false; why: string } {
  if (!r.isKnown(steps)) return { known: false, why: `\`${show(steps)}\` is known only after apply` };
  let at: unknown = r.after;
  for (const step of steps) {
    if (at === null || typeof at !== "object") return { known: true, value: undefined };
    at = (at as Record<string | number, unknown>)[step];
  }
  return { known: true, value: at };
}

function openCidr(r: ResourceChange, base: readonly PathStep[], names: readonly string[]): Answer<string> {
  const why: string[] = [];
  for (const name of names) {
    const v = read(r, [...base, name]);
    if (!v.known) {
      why.push(v.why);
      continue;
    }
    const items = Array.isArray(v.value) ? v.value : [v.value];
    for (const item of items) {
      if (typeof item === "string" && OPEN_CIDRS.has(item.trim())) return { state: "yes", value: item.trim() };
    }
  }
  return why.length > 0 ? { state: "unknown", why } : NO;
}

interface Reach {
  range: [number, number] | null;
  ports: number[];
}

function port(r: ResourceChange, steps: readonly PathStep[]): Answer<number> {
  const v = read(r, steps);
  if (!v.known) return { state: "unknown", why: [v.why] };
  const n = typeof v.value === "number" ? v.value : typeof v.value === "string" ? Number(v.value.trim()) : NaN;
  return Number.isInteger(n) ? { state: "yes", value: n } : { state: "unknown", why: [`\`${show(steps)}\` is not set`] };
}

function sensitiveReach(r: ResourceChange, base: readonly PathStep[], protocolName: string): Answer<Reach> {
  const p = read(r, [...base, protocolName]);
  if (!p.known) return { state: "unknown", why: [p.why] };
  const protocol = p.value === null || p.value === undefined || p.value === "" ? "tcp" : String(p.value).trim().toLowerCase();
  if (ALL_PROTOCOLS.has(protocol)) return { state: "yes", value: { range: null, ports: [...SENSITIVE_PORTS.keys()] } };
  if (!PORTED_PROTOCOLS.has(protocol)) return NO;
  const from = port(r, [...base, "from_port"]);
  const to = port(r, [...base, "to_port"]);
  if (from.state !== "yes" || to.state !== "yes") {
    return { state: "unknown", why: [...(from.state === "unknown" ? from.why : []), ...(to.state === "unknown" ? to.why : [])] };
  }
  const ports = [...SENSITIVE_PORTS.keys()].sort((a, b) => a - b).filter((x) => from.value <= x && x <= to.value);
  return ports.length > 0 ? { state: "yes", value: { range: [from.value, to.value], ports } } : NO;
}

function isIngress(r: ResourceChange): Answer<true> {
  const t = read(r, ["type"]);
  if (!t.known) return { state: "unknown", why: [t.why] };
  return String(t.value ?? "").trim().toLowerCase() === "ingress" ? { state: "yes", value: true } : NO;
}

type Verdict = { state: "open"; cidr: string; reach: Reach } | { state: "closed" } | { state: "unknown"; why: string[] };

function judge(ingress: Answer<true>, cidr: Answer<string>, reach: Answer<Reach>): Verdict {
  if (ingress.state === "no" || cidr.state === "no" || reach.state === "no") return { state: "closed" };
  const why = [ingress, cidr, reach].flatMap((a) => (a.state === "unknown" ? a.why : []));
  if (why.length > 0) return { state: "unknown", why };
  if (cidr.state !== "yes" || reach.state !== "yes") return { state: "closed" };
  return { state: "open", cidr: cidr.value, reach: reach.value };
}

function listed(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function describeReach(reach: Reach): string {
  if (reach.range === null) return "every port (protocol -1), SSH, RDP, MySQL and PostgreSQL among them";
  const [from, to] = reach.range;
  if (from === to) return `port ${from} (${SENSITIVE_PORTS.get(from)})`;
  return `ports ${from}-${to}, which include ${listed(reach.ports.map((p) => `${SENSITIVE_PORTS.get(p)} (${p})`))}`;
}

const INGRESS: Answer<true> = { state: "yes", value: true };

/** TF030 over a plan: a security group rule opens SSH, RDP, MySQL or PostgreSQL to 0.0.0.0/0 or ::/0. */
export const TF030 = policy("TF030", (plan) => {
  const out: PlanFinding[] = [];
  const report = (r: ResourceChange, where: string, v: Verdict) => {
    const subject = where === "" ? r.address : `${r.address} ${where}`;
    if (v.state === "open") {
      out.push(
        deny(
          `${subject} allows ingress from ${v.cidr} on ${describeReach(v.reach)}. Anyone on the internet can reach it. ` +
            "Restrict the CIDR to the sources that need it, or reach the host through a bastion, a VPN or SSM Session Manager instead.",
          r,
        ),
      );
    } else if (v.state === "unknown") {
      out.push(
        deny(
          `Not determined at plan time: ${subject}: ${v.why.join("; ")}, so TF030 cannot tell whether it opens ` +
            "SSH, RDP, MySQL or PostgreSQL to 0.0.0.0/0 or ::/0. Make the value known at plan time, or apply what it depends on first.",
          r,
        ),
      );
    }
  };

  for (const r of plan.resources("aws_security_group")) {
    // The whole list unknown: nothing to walk. Partly unknown: each element
    // reads its own attributes through isKnown, so a known element is still judged.
    if (wholeUnknown(r, "ingress")) {
      report(r, "", { state: "unknown", why: ["`ingress` is known only after apply"] });
      continue;
    }
    for (let i = 0; i < lengthOf(r, "ingress"); i++) {
      const base = ["ingress", i];
      report(r, `ingress rule ${i + 1}`, judge(INGRESS, openCidr(r, base, ["cidr_blocks", "ipv6_cidr_blocks"]), sensitiveReach(r, base, "protocol")));
    }
  }

  for (const r of plan.resources("aws_security_group_rule")) {
    report(r, "", judge(isIngress(r), openCidr(r, [], ["cidr_blocks", "ipv6_cidr_blocks"]), sensitiveReach(r, [], "protocol")));
  }

  for (const r of plan.resources("aws_vpc_security_group_ingress_rule")) {
    report(r, "", judge(INGRESS, openCidr(r, [], ["cidr_ipv4", "cidr_ipv6"]), sensitiveReach(r, [], "ip_protocol")));
  }
  return out;
});

function rawChange(r: ResourceChange): { after?: Record<string, unknown>; unknown?: Record<string, unknown> } {
  const change = r.raw.change as Record<string, unknown> | undefined;
  return { after: change?.after as Record<string, unknown> | undefined, unknown: change?.after_unknown as Record<string, unknown> | undefined };
}

/** Whether the plan marks the whole attribute unknown. */
function wholeUnknown(r: ResourceChange, name: string): boolean {
  return rawChange(r).unknown?.[name] === true;
}

/** The length of a list attribute, some of whose elements may be unknown. Read from the raw plan, so counting does not refuse. */
function lengthOf(r: ResourceChange, name: string): number {
  const { after, unknown } = rawChange(r);
  const a = after?.[name];
  const u = unknown?.[name];
  return Math.max(Array.isArray(a) ? a.length : 0, Array.isArray(u) ? u.length : 0);
}

/** TF036 over a plan: an EBS volume that is not encrypted, or whose encryption is decided only at apply. */
export const TF036 = policy("TF036", (plan) =>
  plan.resources("aws_ebs_volume").map((r) => {
    if (!r.isKnown("encrypted")) {
      return warn(
        `Not determined at plan time: ${r.address}: \`encrypted\` is known only after apply, so whether the volume is ` +
          "encrypted depends on the Region's EBS encryption by default, or on its snapshot. Set `encrypted = true` to make the answer explicit.",
        r,
      );
    }
    if (r.after.encrypted === true) return null;
    return warn(
      `${r.address} plans \`encrypted = false\`. With the Region's EBS encryption by default off, the volume is unencrypted; ` +
        "with it on, AWS encrypts the volume anyway and, because `encrypted` forces replacement, Terraform plans to replace it on every apply. " +
        "Set `encrypted = true` (and `kms_key_id` for a customer managed key).",
      r,
    );
  }),
);
