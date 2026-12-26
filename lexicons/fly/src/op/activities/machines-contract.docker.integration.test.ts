import { describe, test, expect, beforeAll, afterAll } from "vitest";
import { flapsUp, flapsDown } from "./flaps";
import { MUDFLAPS_IMAGE } from "./emulator-images";
import { MACHINES_CONTRACT, MACHINE_RELEASE_CONTRACT, normalizeEndpoint, contractKeys } from "./machines-contract";

// Fidelity check: every flaps endpoint the flyApply applier depends on
// (MACHINES_CONTRACT) must be served by the pinned mudflaps image — the twin of
// the Sprites contract ⊆ spritzer check (#808 T3). mudflaps enumerates its
// implemented paths at `/_mudflaps/health` and answers roadmap endpoints
// (machines/{id}/signal, /exec, /ps) with 501; flyApply must never depend on one.
// Docker required; skipped in CI unless FLY_DOCKER=1 (GitHub runners have Docker,
// so relying on absence would pull the image on every run).

/** Test-only: `CHANT_MUDFLAPS_IMAGE` runs this file against another mudflaps image, such as a local build. */
const IMAGE = process.env.CHANT_MUDFLAPS_IMAGE || MUDFLAPS_IMAGE;
const CONTAINER = "chant-mudflaps-contract-it";
const PORT = 4283;

let available = false;
let endpoint = "";

/**
 * Contract endpoints the pinned mudflaps is known not to serve, each with the
 * upstream issue. The applier calls the real flaps path; the docker-gated
 * apply test shims these where the image under test lacks them. A gap the pin has since closed fails the last test
 * below, so the entry and the shim get removed with the pin bump.
 */
const MUDFLAPS_KNOWN_GAPS = new Map<string, string>([
  // ACME certificate create (#3114); mudflaps only serves POST .../certificates.
  [normalizeEndpoint("POST", "/v1/apps/{app}/certificates/acme"), "INTENTIUS/mudflaps#69"],
]);

/** Parse a mudflaps health `implemented` entry ("METHOD path (note)") to a normalized key. */
function normalizeImplemented(entry: string): string {
  const stripped = entry.replace(/\s*\(.*\)\s*$/, "").trim();
  const sp = stripped.indexOf(" ");
  return normalizeEndpoint(stripped.slice(0, sp), stripped.slice(sp + 1));
}

beforeAll(async () => {
  if (process.env.CI && !process.env.FLY_DOCKER) {
    available = false;
    return;
  }
  try {
    const up = await flapsUp({ name: CONTAINER, port: PORT, timeoutMs: 30_000, image: IMAGE });
    endpoint = up.endpoint;
    available = true;
  } catch {
    available = false;
  }
}, 60_000);

afterAll(async () => {
  if (available) await flapsDown({ name: CONTAINER });
});

describe("Machines contract ⊆ mudflaps implemented paths", () => {
  test("the pinned mudflaps serves every endpoint flyApply depends on", async (ctx) => {
    if (!available) ctx.skip();

    const res = await fetch(`${endpoint}/_mudflaps/health`);
    expect(res.ok).toBe(true);
    const health = (await res.json()) as { implemented?: string[] };
    expect(Array.isArray(health.implemented)).toBe(true);

    const served = new Set((health.implemented ?? []).map(normalizeImplemented));

    const missing = [...contractKeys()].filter((k) => !served.has(k) && !MUDFLAPS_KNOWN_GAPS.has(k));
    // A non-empty list means flyApply calls something mudflaps can't serve — a
    // real fidelity gap between the applier and the pinned emulator.
    expect(missing, `mudflaps is missing contract endpoints: ${missing.join(", ")}`).toEqual([]);
  });

  test("flyApply never depends on a mudflaps roadmap (501) endpoint", async (ctx) => {
    if (!available) ctx.skip();
    const res = await fetch(`${endpoint}/_mudflaps/health`);
    const health = (await res.json()) as { unimplemented?: string[] };
    const roadmap = new Set((health.unimplemented ?? []).map(normalizeImplemented));

    for (const e of MACHINES_CONTRACT) {
      const key = normalizeEndpoint(e.method, e.path);
      expect(roadmap.has(key), `${e.op} → ${e.method} ${e.path} is a mudflaps roadmap endpoint`).toBe(false);
    }
  });

  test("the pinned mudflaps serves every endpoint the release activities depend on (#2736)", async (ctx) => {
    if (!available) ctx.skip();
    const res = await fetch(`${endpoint}/_mudflaps/health`);
    const health = (await res.json()) as { implemented?: string[] };
    const served = new Set((health.implemented ?? []).map(normalizeImplemented));
    const missing = MACHINE_RELEASE_CONTRACT.map((e) => normalizeEndpoint(e.method, e.path)).filter((k) => !served.has(k));
    expect(missing, `mudflaps is missing release endpoints: ${missing.join(", ")}`).toEqual([]);
  });

  test("every known mudflaps gap is still a gap (drop the entry when the pin closes it)", async (ctx) => {
    // About the pin: another image (CHANT_MUDFLAPS_IMAGE) may already serve it.
    if (!available || IMAGE !== MUDFLAPS_IMAGE) ctx.skip();
    const res = await fetch(`${endpoint}/_mudflaps/health`);
    const health = (await res.json()) as { implemented?: string[] };
    const served = new Set((health.implemented ?? []).map(normalizeImplemented));
    for (const [key, issue] of MUDFLAPS_KNOWN_GAPS) {
      expect(served.has(key), `${key} is served now (${issue}): remove it from MUDFLAPS_KNOWN_GAPS and the apply-test shim`).toBe(false);
    }
  });
});
