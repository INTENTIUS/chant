/**
 * A Pulumi project as `chant audit` reads it (#5712): `Pulumi.yaml` and the
 * `stack-export.json` beside it, which the audit's walk hands over as one
 * input (`classifyPulumi` in core's `audit/discover-core.ts`). The read is the
 * one a build makes of a pulumi member (`../member-read.ts`), over the files
 * the audit already holds, so nothing here reads a disk or needs Node.
 *
 * The checks judge the read, not the graph, so one entity per project carries
 * it to them (`./post-synth/member-read-helpers.ts`).
 */
import { DECLARABLE_MARKER, type Declarable } from "@intentius/chant/declarable";
import type { AuditEntitiesInput } from "@intentius/chant/lexicon";
import { memoryFs } from "@intentius/chant/read-host";
import { posixReaderPath } from "../member-host";
import { pulumiProjectName, readPulumiMemberOn, type PulumiMemberReport } from "../member-read";
import { PULUMI_EXPORT_FILE, type PulumiMemberRead } from "../member-report";

/** One project's read, as the checks take it. */
export interface AuditedPulumiMember {
  read: PulumiMemberRead;
  report: PulumiMemberReport;
}

const AUDITED = Symbol.for("chant.pulumi.auditedMember");

/** The read an entity of {@link auditPulumiEntities} carries, or undefined for any other entity. */
export function auditedMember(entity: Declarable): AuditedPulumiMember | undefined {
  return (entity as { [AUDITED]?: AuditedPulumiMember })[AUDITED];
}

/** The plugin's `auditEntities`: one entity for the project, holding its read. */
export function auditPulumiEntities(content: string, input?: AuditEntitiesInput): Map<string, Declarable> {
  const files = input?.files ?? { "Pulumi.yaml": content };
  const dir = "/project";
  const host = { fs: memoryFs(Object.entries(files).map(([name, text]) => [`${dir}/${name}`, text] as const)), path: posixReaderPath };
  const project = pulumiProjectName(host, dir);
  const path = input?.path ?? ".";
  // The project's own name, so a finding reads the same from any checkout; the directory's when it has none.
  const label = project ?? (path === "." ? "pulumi" : posixReaderPath.basename(path));
  const { report, doc } = readPulumiMemberOn(host, { member: { dir, label }, env: {} });
  const text = files[PULUMI_EXPORT_FILE];
  const reason =
    text === undefined
      ? `there is no ${PULUMI_EXPORT_FILE} beside Pulumi.yaml`
      : text === ""
        ? `${PULUMI_EXPORT_FILE} is empty, or larger than chant audit reads`
        : report.reason;
  const member: AuditedPulumiMember = {
    read: { dir, label, ...(project ? { project } : {}), ...(doc !== undefined ? { doc } : {}) },
    report: report.exported ? report : { ...report, reason },
  };
  const entity = { lexicon: "pulumi", entityType: "pulumi:project", kind: "resource", props: {}, [DECLARABLE_MARKER]: true } as unknown as Declarable;
  Object.defineProperty(entity, AUDITED, { value: member, enumerable: false });
  return new Map([[path === "." ? label : path, entity]]);
}
