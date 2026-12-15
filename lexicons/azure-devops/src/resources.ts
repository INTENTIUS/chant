/**
 * The azure-devops lexicon's one declarable kind: an Azure Pipelines file.
 *
 * A `Pipeline` holds the file's top-level keys as plain data (`trigger`,
 * `pr`, `schedules`, `variables`, `pool`, `resources`, and `stages`, `jobs`
 * or `steps`). `chant build` writes it as the YAML Azure Pipelines reads,
 * the keys in that order and each value as declared.
 */

import type { Declarable } from "@intentius/chant/declarable";
import { createResource } from "@intentius/chant/runtime";
import { PIPELINE_TYPE } from "./catalog";

/** A trigger as Azure Pipelines takes it: `none`, a list of branches, or the full form. */
export type PipelineTrigger =
  | "none"
  | string[]
  | {
      batch?: boolean;
      branches?: { include?: string[]; exclude?: string[] };
      paths?: { include?: string[]; exclude?: string[] };
      tags?: { include?: string[]; exclude?: string[] };
    };

/** One scheduled trigger. */
export interface PipelineSchedule {
  /** Five fields, in UTC. */
  cron: string;
  displayName?: string;
  branches?: { include?: string[]; exclude?: string[] };
  /** Run even when nothing changed since the last successful scheduled run. Azure Pipelines' default is false. */
  always?: boolean;
  batch?: boolean;
}

export interface PipelineProps {
  /** Comment lines written above the pipeline. */
  header?: string;
  trigger?: PipelineTrigger;
  pr?: PipelineTrigger | { autoCancel?: boolean; drafts?: boolean; branches?: { include?: string[]; exclude?: string[] }; paths?: { include?: string[]; exclude?: string[] } };
  schedules?: PipelineSchedule[];
  variables?: Record<string, string> | Array<Record<string, unknown>>;
  pool?: string | { name?: string; vmImage?: string; demands?: string | string[] };
  resources?: Record<string, unknown>;
  stages?: Array<Record<string, unknown>>;
  jobs?: Array<Record<string, unknown>>;
  steps?: Array<Record<string, unknown>>;
}

export interface Pipeline extends Declarable {
  readonly props: PipelineProps;
}

/** An Azure Pipelines file, written by `chant build` as its YAML. */
export const Pipeline = /* @__PURE__ */ createResource(PIPELINE_TYPE, "azure-devops", {}) as unknown as new (props: PipelineProps) => Pipeline;

/** The props of a declared `Pipeline`, or `undefined` for anything else. */
export function pipelineProps(entity: unknown): PipelineProps | undefined {
  if (!entity || typeof entity !== "object") return undefined;
  if ((entity as { entityType?: unknown }).entityType !== PIPELINE_TYPE) return undefined;
  return ((entity as { props?: unknown }).props ?? {}) as PipelineProps;
}
