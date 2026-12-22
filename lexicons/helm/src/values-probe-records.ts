/**
 * The probe runs of this process, for WHM504 to read without importing the
 * probe, which runs helm (./values-probe.ts re-exports all of this). Nothing
 * runs a probe during `chant audit`, so there it is always empty.
 */

import type { CoalescedValuesProbe } from "./values-probe";

/** A supplied value that never survives coalescing. */
export interface DeadAssignment {
  /** Dot-joined path in root coordinates. */
  path: string;
  /** The layer that supplied it, e.g. `supplied file (values-prod.yaml)`. */
  origin: string;
  reason: "shadowed" | "disabled-subchart" | "unknown-subchart";
  /** What killed it: the shadowing layer, or the disabling condition. */
  shadowedBy?: string;
}

/** What one probe run recorded about itself — the WHM504 lint surface. */
export interface HelmValuesProbeRecord {
  name: string;
  chartDir: string;
  probe: CoalescedValuesProbe;
}

const probeRecords: HelmValuesProbeRecord[] = [];

/** Every probe recorded in this process, in invocation order. */
export function getValuesProbeRecords(): readonly HelmValuesProbeRecord[] {
  return probeRecords;
}

/** Record a probe computed elsewhere (the render path integration point). */
export function recordValuesProbe(record: HelmValuesProbeRecord): void {
  probeRecords.push(record);
}

/** Reset the record list (test isolation). */
export function clearValuesProbeRecords(): void {
  probeRecords.length = 0;
}
