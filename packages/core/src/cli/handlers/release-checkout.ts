/**
 * The checkout a promoted stage's waves run in: the commit the release was
 * cut from. `components promote` uses it for the waves it runs itself, and
 * `run wave --promotion` for one job of a promotion split over several.
 */

import { spawnSync } from "node:child_process";
import { promoteBase } from "../../pipeline/read";
import type { RunOpWaveOptions } from "../../op/op-waves-run";
import { formatError, formatInfo, formatWarning } from "../format";

/** How a promote puts the checkout on the release's commit: `--checkout-release`, and `--after-checkout`'s shell line. */
export interface ReleaseCheckout {
  move: boolean;
  after?: string;
  /** The shell `after` runs in. Default `sh`. */
  shell?: "sh" | "bash";
}

/** The release a checkout is for. */
export interface CheckoutRelease {
  release: { releaseDigest: string; commit: string };
  label: string | null;
}

/** The product's in-process hooks and capabilities a stage's waves plan and apply with, as `chant run wave` takes them. */
export async function productWaveOptions(): Promise<Pick<RunOpWaveOptions, "afterPlan" | "capabilities" | "hookExec" | "runHooks" | "inProcessHooks" | "riskQuestions" | "review">> {
  const { activeProductWaveHook } = await import("../../op/op-waves-after-plan");
  const product = activeProductWaveHook();
  return {
    ...(product?.afterPlan ? { afterPlan: product.afterPlan } : {}),
    ...(product?.capabilities ? { capabilities: product.capabilities } : {}),
    ...(product?.hookExec ? { hookExec: product.hookExec } : {}),
    ...(product?.runHooks ? { runHooks: product.runHooks } : {}),
    ...(product?.hooks ? { inProcessHooks: product.hooks } : {}),
    ...(product?.riskQuestions ? { riskQuestions: product.riskQuestions } : {}),
    ...(product?.review ? { review: product.review } : {}),
  };
}

/**
 * Run `waves` with this checkout on the commit release `under` was cut from,
 * since a stage's waves plan and apply the files checked out. Any other
 * commit is refused (exit 1), unless `move` (`--checkout-release`) puts the
 * checkout on that commit for the waves and back afterwards. `waves` gets
 * the commit the gates are read at, resolved before the checkout moves, so
 * the pipeline as the default branch has it still judges an older release.
 * `at` is that commit when a promotion's deciding job settled it.
 *
 * With `after` (`--after-checkout`) that shell line runs on the release's
 * commit before the waves, whether or not the checkout had to move: a
 * project whose roots are synthesised writes the release's own. A line that
 * fails applies nothing (exit 1). Its output goes to stderr.
 */
export async function onReleaseCommit<T>(projectPath: string, to: string, under: CheckoutRelease, { move, after, shell }: ReleaseCheckout, waves: (base: string) => Promise<T>, at?: string): Promise<T | number> {
  const name = under.label ?? under.release.releaseDigest;
  const base = at ?? promoteBase(projectPath);
  if (!base) {
    console.error(formatError({ message: `the default branch's commit cannot be read, so the gates of stage "${to}"'s waves cannot be read and nothing was applied` }));
    return 1;
  }
  const git = (...argv: string[]) => {
    const r = spawnSync("git", argv, { cwd: projectPath, encoding: "utf-8" });
    return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
  };
  const { commit } = under.release;
  const run = async (): Promise<T | number> => {
    if (after === undefined) return waves(base);
    console.error(formatInfo(`running on ${commit.slice(0, 12)}: ${after}`));
    const [bin, flags] = shell === "bash" ? ["bash", ["-eo", "pipefail", "-c"]] : ["sh", ["-e", "-c"]];
    const r = spawnSync(bin!, [...flags!, after], { cwd: projectPath, stdio: ["ignore", 2, 2] });
    if (r.status === 0) return waves(base);
    console.error(formatError({ message: `--after-checkout ended with ${r.status !== null ? `exit ${r.status}` : r.signal ?? r.error?.message ?? "no exit code"} on ${commit.slice(0, 12)}, so stage "${to}"'s waves did not run and nothing was applied` }));
    return 1;
  };
  const head = git("rev-parse", "HEAD").out;
  if (head === commit) return run();
  if (!git("merge-base", "--is-ancestor", commit, "HEAD").ok) {
    console.error(formatError({
      message: `release ${name} was cut from ${under.release.commit.slice(0, 12)}, which this checkout does not hold, so stage "${to}"'s waves would not apply it; nothing was applied`,
      hint: "Run the promote in a checkout of the default branch with its full history (fetch-depth: 0 on GitHub and Forgejo, GIT_DEPTH: \"0\" on GitLab).",
    }));
    return 1;
  }
  if (!move) {
    console.error(formatError({
      message: `release ${name} was cut from ${commit.slice(0, 12)} and this checkout is at ${head.slice(0, 12)}, so stage "${to}"'s waves would apply other files than the release's; nothing was applied`,
      hint: `Add --checkout-release to the promote, or run it after: git checkout ${commit}`,
    }));
    return 1;
  }
  // The branch when one is checked out, so the checkout comes back as it was.
  const was = git("symbolic-ref", "--short", "-q", "HEAD").out || head;
  const moved = git("checkout", "--quiet", "--detach", commit);
  if (!moved.ok) {
    console.error(formatError({ message: `the checkout could not be put on ${commit.slice(0, 12)}, which release ${name} was cut from, so nothing was applied: ${moved.err}` }));
    return 1;
  }
  console.error(formatInfo(`checked out ${commit.slice(0, 12)}, which release ${name} was cut from, for stage "${to}"'s waves`));
  try {
    return await run();
  } finally {
    const back = git("checkout", "--quiet", ...(was === head ? ["--detach"] : []), was);
    if (!back.ok) console.error(formatWarning({ message: `the checkout stays at ${commit.slice(0, 12)}: it could not be put back on ${was}: ${back.err}` }));
  }
}
