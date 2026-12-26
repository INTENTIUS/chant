/**
 * {@link readPulumiMember} over this machine's files. It is what
 * `./workspace-member.ts` exports, whose docs describe the read, in a module
 * of its own: the package index re-exports it, and `chant audit` loads the
 * index in a project with no workspace, where no `workspace*` module may load.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { Declarable } from "@intentius/chant/declarable";
import { readPulumiMemberOn, type PulumiMemberConfig, type PulumiMemberReport, type PulumiMemberStoredExport } from "./member-read";

export type { PulumiMemberConfig, PulumiMemberReport } from "./member-read";

export function readPulumiMember(opts: { member: PulumiMemberConfig; stored?: PulumiMemberStoredExport }): {
  entities: Map<string, Declarable>;
  warnings: string[];
  report: PulumiMemberReport;
  /** The parsed export, when there is one that reads as JSON. The post-synth checks read it; `meta` does not carry it. */
  doc?: unknown;
} {
  return readPulumiMemberOn({ fs, path }, { ...opts, env: process.env });
}
