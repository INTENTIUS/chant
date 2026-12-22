/**
 * TF213: a security group rule opens a port other than 80 or 443 to the
 * internet. The Terraform port of WAW049, in the `aws` rule set (#5679).
 *
 * An ingress rule from `0.0.0.0/0` or `::/0` is a finding unless its protocol
 * is TCP or UDP and its port range is exactly 80 or exactly 443, the ports a
 * public load balancer listens on. Protocol `-1` reaches every port whatever
 * the range says; ICMP carries no port and is not judged; any other protocol
 * is a finding. TF030 (in `recommended`) reports the same rule again when it
 * reaches SSH, RDP, MySQL or PostgreSQL; this rule covers every other port.
 * WAW049 does not read the protocol, so it exempts protocol `-1` on port 80.
 *
 * The three shapes TF030 reads, with the same three-valued reading (a proved
 * "no" settles the rule whatever the unread values hold): inline `ingress` on
 * `aws_security_group`, `aws_security_group_rule` with `type = "ingress"`, and
 * `aws_vpc_security_group_ingress_rule`. Arguments, from the provider's docs:
 * `protocol` "-1 (semantically equivalent to all)" with `from_port` and
 * `to_port` 0 (security_group, security_group_rule); `ip_protocol` "-1 ...
 * translates to all protocols, all port ranges" (vpc_security_group_ingress_rule),
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/vpc_security_group_ingress_rule.
 *
 * The plan policy `TF213` is in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`; the catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on.
 */

import type { PostSynthCheck, PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { RESOURCE_TYPE, type BlockBody } from "../../hcl/portable/parse";
import { attr } from "../../hcl/value";
import { blocksOfType, nestedBodies, type TerraformBlock } from "./blocks";

const OPEN_CIDRS: ReadonlySet<string> = new Set(["0.0.0.0/0", "::/0"]);
const PORTED = new Set(["tcp", "udp", "6", "17"]);
const ALL = new Set(["-1", "all"]);
const ICMP = new Set(["icmp", "icmpv6", "1", "58"]);
const EXEMPT_PORTS = new Set([80, 443]);

type Answer<T> = { state: "yes"; value: T } | { state: "no" } | { state: "unknown"; why: string[] };
const NO = { state: "no" } as const;

function shown(raw: unknown): string {
  const s = typeof raw === "string" ? raw : JSON.stringify(raw);
  const whole = /^\$\{([\s\S]*)\}$/.exec(s);
  return whole && !whole[1]!.includes("${") ? whole[1]!.trim() : s;
}

const unknown = (name: string, raw: unknown): { state: "unknown"; why: string[] } => ({ state: "unknown", why: [`\`${name}\` is \`${shown(raw)}\``] });

function openCidr(body: BlockBody, names: readonly string[]): Answer<string> {
  const why: string[] = [];
  for (const name of names) {
    const a = attr(body, name);
    if (a.kind === "absent") continue;
    if (a.kind !== "literal") {
      why.push(...unknown(name, a.raw).why);
      continue;
    }
    for (const item of Array.isArray(a.value) ? a.value : [a.value]) {
      if (typeof item !== "string") continue;
      if (OPEN_CIDRS.has(item.trim())) return { state: "yes", value: item.trim() };
      if (item.includes("${")) why.push(`an element of \`${name}\` is \`${shown(item)}\``);
    }
  }
  return why.length > 0 ? { state: "unknown", why } : NO;
}

function literalPort(body: BlockBody, name: string): Answer<number> {
  const a = attr(body, name);
  if (a.kind === "absent") return { state: "unknown", why: [`\`${name}\` is not set`] };
  if (a.kind !== "literal") return unknown(name, a.raw);
  const n = typeof a.value === "number" ? a.value : typeof a.value === "string" ? Number(a.value.trim()) : NaN;
  return Number.isInteger(n) ? { state: "yes", value: n } : unknown(name, a.raw);
}

/** What an exposed rule reaches, for the message. */
function exposure(body: BlockBody, protocolName: string): Answer<string> {
  const p = attr(body, protocolName);
  if (p.kind === "reference" || p.kind === "template") return unknown(protocolName, p.raw);
  const protocol = p.kind === "literal" ? String(p.value).trim().toLowerCase() : "tcp";
  if (ALL.has(protocol)) return { state: "yes", value: "every port (protocol -1)" };
  if (ICMP.has(protocol)) return NO;
  if (!PORTED.has(protocol)) return { state: "yes", value: `protocol ${protocol}` };
  const from = literalPort(body, "from_port");
  const to = literalPort(body, "to_port");
  if (from.state !== "yes" || to.state !== "yes") {
    return { state: "unknown", why: [...(from.state === "unknown" ? from.why : []), ...(to.state === "unknown" ? to.why : [])] };
  }
  if (from.value === to.value && EXEMPT_PORTS.has(from.value)) return NO;
  return { state: "yes", value: from.value === to.value ? `${protocol} port ${from.value}` : `${protocol} ports ${from.value}-${to.value}` };
}

function isIngress(body: BlockBody): Answer<true> {
  const t = attr(body, "type");
  if (t.kind === "absent") return NO;
  if (t.kind !== "literal") return unknown("type", t.raw);
  return String(t.value).trim().toLowerCase() === "ingress" ? { state: "yes", value: true } : NO;
}

type Verdict = { state: "open"; cidr: string; reach: string } | { state: "closed" } | { state: "unknown"; why: string[] };

function judge(ingress: Answer<true>, cidr: Answer<string>, reach: Answer<string>): Verdict {
  if (ingress.state === "no" || cidr.state === "no" || reach.state === "no") return { state: "closed" };
  const why = [ingress, cidr, reach].flatMap((a) => (a.state === "unknown" ? a.why : []));
  if (why.length > 0) return { state: "unknown", why };
  if (cidr.state !== "yes" || reach.state !== "yes") return { state: "closed" };
  return { state: "open", cidr: cidr.value, reach: reach.value };
}

const INGRESS: Answer<true> = { state: "yes", value: true };
const inline = (rule: BlockBody): Verdict => judge(INGRESS, openCidr(rule, ["cidr_blocks", "ipv6_cidr_blocks"]), exposure(rule, "protocol"));

export function checkOpenIngress(ctx: PostSynthContext): PostSynthDiagnostic[] {
  const out: PostSynthDiagnostic[] = [];
  const report = (block: TerraformBlock, where: string, v: Verdict): void => {
    const subject = where === "" ? `"${block.address}"` : `"${block.address}" ${where}`;
    if (v.state === "open") {
      out.push({
        checkId: "TF213",
        severity: "error",
        message: `${subject} allows ingress from ${v.cidr} on ${v.reach}. Only TCP or UDP port 80 or 443 should be open to the internet; restrict the CIDR to the sources that need it.`,
        entity: block.key,
        lexicon: "terraform",
      });
    } else if (v.state === "unknown") {
      out.push({
        checkId: "TF213",
        severity: "info",
        message: `Not determined: ${subject} cannot be read: ${v.why.join("; ")}. TF213 does not evaluate expressions, so it cannot tell whether this rule opens a port other than 80 or 443 to 0.0.0.0/0 or ::/0.`,
        entity: block.key,
        lexicon: "terraform",
      });
    }
  };

  for (const block of blocksOfType(ctx, RESOURCE_TYPE)) {
    const type = block.address.slice(0, block.address.indexOf("."));
    if (type === "aws_security_group") {
      const ingress = attr(block.body, "ingress");
      if (ingress.kind === "reference" || ingress.kind === "template") {
        report(block, "", unknown("ingress", ingress.raw));
      } else if (ingress.kind === "literal") {
        const rules = Array.isArray(ingress.value) ? ingress.value : [ingress.value];
        rules.forEach((rule, i) => {
          const where = `ingress rule ${i + 1}`;
          if (typeof rule === "object" && rule !== null && !Array.isArray(rule)) report(block, where, inline(rule as BlockBody));
          else report(block, where, unknown(`ingress[${i}]`, rule));
        });
      }
      for (const dyn of nestedBodies(block.body, "dynamic")) {
        for (const generator of nestedBodies(dyn, "ingress")) {
          for (const content of nestedBodies(generator, "content")) {
            const v = inline(content);
            if (v.state === "closed") continue;
            report(block, 'dynamic "ingress"', { state: "unknown", why: [`its rules come from \`for_each = ${shown(generator.for_each)}\``, ...(v.state === "unknown" ? v.why : [])] });
          }
        }
      }
      continue;
    }
    if (type === "aws_security_group_rule") {
      report(block, "", judge(isIngress(block.body), openCidr(block.body, ["cidr_blocks", "ipv6_cidr_blocks"]), exposure(block.body, "protocol")));
      continue;
    }
    if (type === "aws_vpc_security_group_ingress_rule") {
      report(block, "", judge(INGRESS, openCidr(block.body, ["cidr_ipv4", "cidr_ipv6"]), exposure(block.body, "ip_protocol")));
    }
  }
  return out;
}

export const tf213: PostSynthCheck = {
  id: "TF213",
  description: "Security group rule opens a port other than 80 or 443 to the internet",
  auditOptIn: true,
  ruleSet: "aws",
  check: checkOpenIngress,
};
