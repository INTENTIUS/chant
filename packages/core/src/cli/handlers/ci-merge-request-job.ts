/** `chant ci merge-request-job`: play a job of a merge request's pipeline for this one, and take its files (../../ci-merge-request-job.ts). */
import { CHANT_EXIT } from "../../exit-codes";
import { formatError, formatInfo } from "../format";

export async function runCiMergeRequestJob(): Promise<number> {
  try {
    await (await import("../../ci-merge-request-job")).startMergeRequestJob(process.env, (line) => console.error(formatInfo(line)));
    return CHANT_EXIT.done;
  } catch (e) {
    console.error(formatError({ message: e instanceof Error ? e.message : String(e) }));
    return CHANT_EXIT.failed;
  }
}
