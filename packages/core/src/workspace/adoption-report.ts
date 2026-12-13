/**
 * The adoption report `chant workspace promote <member> --state` shows on the
 * `terraform` to `choudoufu` rung (INTENTIUS/behold#999): choudoufu's
 * `live-import` ratification report, read off the text it prints.
 *
 * `choudoufu live-import -state=<file> -estate=<name>` without `-approve` is
 * read-only and has no JSON view (choudoufu internal/command/views/
 * live_import.go: "There is no JSON implementation, matching live-mv"). Its
 * human view prints one group per status, each resource on two lines:
 *
 *   VERIFIED (2) - verified against the live system:
 *     aws_s3_bucket.logs                         aws_s3_bucket            live id: logs-123
 *       <detail>
 *
 * This module turns that text into one entry per resource, so `promote
 * --json` can carry it and a reader (behold) never parses choudoufu's output
 * itself. VERIFIED and DRIFTED are stamped by `live-import -approve`; MISSING,
 * UNTAGGABLE and UNADMITTED_TYPE never are.
 *
 * It reads the report of `live-import -state` only, which is what `promote
 * --state` runs. The `-adopt` report adds a REFUSED group, and `-ids` prints
 * a JSON document (`-json`) that the terraform lexicon's `parseIdsReport`
 * reads; a group whose status is not one of {@link ADOPTION_STATUSES},
 * REFUSED included, is skipped with its rows, so a REFUSED row is never read
 * as an entry. The `UNDECLARED` group an engine prints for an address the
 * configuration does not declare is read into {@link AdoptionReport.undeclared},
 * not into `entries`: it is left out of `claimed` and `total`, as the engine
 * leaves it out of its eligible count.
 */

/** The statuses choudoufu's ratification gives, in the order it prints them. */
export const ADOPTION_STATUSES = ["VERIFIED", "DRIFTED", "MISSING", "UNTAGGABLE", "UNADMITTED_TYPE"] as const;
export type AdoptionStatus = (typeof ADOPTION_STATUSES)[number];

/** The statuses `live-import -approve` stamps. */
export const CLAIMED_STATUSES: readonly AdoptionStatus[] = ["VERIFIED", "DRIFTED"];

export interface AdoptionEntry {
  /** The resource instance address, with its module path. */
  address: string;
  type: string;
  status: AdoptionStatus;
  /** The live id the state recorded, or null when choudoufu printed `-`. */
  liveId: string | null;
  /** choudoufu's reason for the status, verbatim. */
  detail: string;
  /** True when `live-import -approve` stamps it (VERIFIED or DRIFTED). */
  claimed: boolean;
}

/**
 * An instance the engine left out of the stamping because the configuration
 * does not declare its address, or cannot say whether it does. It sits under
 * its own `UNDECLARED (n)` heading, outside the eligible count, and
 * `live-import -approve` writes nothing for it. Engines older than that
 * heading print none.
 */
export interface AdoptionUndeclared {
  address: string;
  type: string;
  /** The status the live read gave it (VERIFIED, DRIFTED, ...), or null when the row names none. */
  liveStatus: string | null;
  liveId: string | null;
  /** Why the address is undeclared or undetermined, as the engine words it. */
  reason: string;
  /** The engine's whole line under the row, verbatim, which goes on to the live read. */
  detail: string;
}

export interface AdoptionReport {
  /** The estate name the report was made for (`-estate`). */
  estate: string | null;
  /** The state file it read (`-state`). */
  state: string | null;
  entries: AdoptionEntry[];
  /** How many entries `-approve` stamps. */
  claimed: number;
  total: number;
  /**
   * The instances listed under `UNDECLARED`. They are not in `entries`,
   * `claimed` or `total`. Absent when the engine printed no such group.
   */
  undeclared?: AdoptionUndeclared[];
}

const HEADER = /^Ratifying (.+) for estate "(.*)" against the live system\./;
const GROUP = /^([A-Z_]+) \((\d+)\) - .*:$/;
const ROW = /^ {2}(\S.*?)\s+(\S+)\s+live id: (.*)$/;
const DETAIL = /^ {4}(.*)$/;

const UNDECLARED_ROW = /^ {2}(\S.*?)\s+(\S+)\s+live id: (.*?)(?: \(([A-Z_]+)\))?\s*$/;
const UNDECLARED_SPLIT = " Nothing is written for it.";

const isStatus = (s: string): s is AdoptionStatus => (ADOPTION_STATUSES as readonly string[]).includes(s);

/**
 * Read choudoufu's ratification report out of `text` (the step's combined
 * output, so diagnostics may sit around it). Undefined when the text holds no
 * report: no `Ratifying` line and no status group.
 */
export function parseLiveImportReport(text: string): AdoptionReport | undefined {
  const lines = text.replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/);
  let estate: string | null = null;
  let state: string | null = null;
  let status: AdoptionStatus | undefined;
  let seen = false;
  const entries: AdoptionEntry[] = [];
  const undeclared: AdoptionUndeclared[] = [];
  let inUndeclared = false;
  for (const line of lines) {
    const h = HEADER.exec(line);
    if (h) {
      state = h[1];
      estate = h[2];
      seen = true;
      continue;
    }
    const g = GROUP.exec(line);
    if (g) {
      status = isStatus(g[1]) ? g[1] : undefined;
      inUndeclared = g[1] === "UNDECLARED";
      seen = true;
      continue;
    }
    if (line.trim() === "") continue;
    if (inUndeclared) {
      const u = UNDECLARED_ROW.exec(line);
      if (u && !line.startsWith("   ")) {
        undeclared.push({ address: u[1], type: u[2], liveStatus: u[4] ?? null, liveId: !u[3] || u[3] === "-" ? null : u[3], reason: "", detail: "" });
        continue;
      }
      const d = DETAIL.exec(line);
      if (d && undeclared.length > 0) {
        const last = undeclared[undeclared.length - 1];
        const text = d[1].trim();
        const i = text.indexOf(UNDECLARED_SPLIT);
        last.detail = last.detail ? `${last.detail} ${text}` : text;
        last.reason = (i >= 0 ? last.detail.slice(0, last.detail.indexOf(UNDECLARED_SPLIT)) : last.detail).trim();
        continue;
      }
      inUndeclared = false;
    }
    if (!status) continue;
    const r = ROW.exec(line);
    if (r && !line.startsWith("    ")) {
      entries.push({ address: r[1], type: r[2], status, liveId: r[3].trim() === "-" ? null : r[3].trim(), detail: "", claimed: CLAIMED_STATUSES.includes(status) });
      continue;
    }
    const d = DETAIL.exec(line);
    if (d && entries.length > 0) {
      const last = entries[entries.length - 1];
      last.detail = last.detail ? `${last.detail} ${d[1].trim()}` : d[1].trim();
      continue;
    }
    // A line at the margin ends the group: the summary lines that follow the last one.
    status = undefined;
  }
  if (!seen) return undefined;
  return { estate, state, entries, claimed: entries.filter((e) => e.claimed).length, total: entries.length, ...(undeclared.length > 0 ? { undeclared } : {}) };
}
