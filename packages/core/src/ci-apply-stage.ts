/**
 * What tells an apply job's OIDC token from the token of every job that runs
 * a pull request's code, so a cloud can trust the one and refuse the other.
 *
 *   GitHub   the job declares a deployment environment, so its `sub` is
 *            `repo:<owner>/<repo>:environment:<name>`. Without one named the
 *            environment is `<product>-apply`, and a pull request
 *            environment's jobs declare `<product>-review`.
 *   GitLab   the job asks for a token with an audience of its own,
 *            `<audience>/apply`. A pipeline's file fixes a job's audiences,
 *            and a merge request's pipeline carries its source branch as the
 *            subject. A pull request environment's jobs ask for
 *            `<audience>/review`.
 *   Forgejo  the same audiences. A Forgejo token names no environment.
 *
 * chant's generators call {@link applyStage} for each job that takes an apply
 * identity. A product that writes such a job itself calls it too, and builds
 * the job's trust from the same result (`./forge-check/contract.ts`).
 */

import { CLOUDS, type CloudTradeSpec } from "./ci-identity";
import { activeProductWords } from "./ci-product-words";
import type { OpEnvironment } from "./lexicon";

/** Added to a cloud's audience for an apply job's token on GitLab and Forgejo. */
export const APPLY_AUDIENCE_SUFFIX = "/apply";

/** Added to a cloud's audience for the token of a pull request environment's jobs there. */
export const REVIEW_AUDIENCE_SUFFIX = "/review";

/** The deployment environment an apply job declares on GitHub when none is named. */
export const applyEnvironmentName = (product: string = activeProductWords().product): string => `${product}-apply`;

/** The deployment environment a pull request environment's jobs declare on GitHub when none is named. */
export const reviewEnvironmentName = (product: string = activeProductWords().product): string => `${product}-review`;

/** Whether a forge tells an apply job by its environment. The others tell it by its audience. */
export const appliesInEnvironment = (forge: string): boolean => forge === "github";

/** The audience an apply job's token is asked for with, given the cloud's: the cloud's `applyAudience`, else the audience with {@link APPLY_AUDIENCE_SUFFIX}. */
export const applyAudience = (cloud: { audience: string; applyAudience?: string }): string =>
  cloud.applyAudience ?? (cloud.audience.endsWith(APPLY_AUDIENCE_SUFFIX) ? cloud.audience : `${cloud.audience}${APPLY_AUDIENCE_SUFFIX}`);

/** The audience a pull request environment's job asks for, given the cloud's: the audience with {@link REVIEW_AUDIENCE_SUFFIX}. */
export const reviewAudience = (cloud: { audience: string }): string => (cloud.audience.endsWith(REVIEW_AUDIENCE_SUFFIX) ? cloud.audience : `${cloud.audience}${REVIEW_AUDIENCE_SUFFIX}`);

/**
 * `spec` as an apply job on `forge` trades it: on GitLab and Forgejo each of
 * AWS, GCP and Azure with its apply audience, or with `review` its review
 * audience, on GitHub unchanged. Calling it
 * on its own result changes nothing. Pulumi Cloud takes one audience, its
 * organization's, so its policies tell the stages apart by subject.
 */
export function applyTrade(forge: string, spec: CloudTradeSpec, review = false): CloudTradeSpec {
  const out = { ...spec } as Record<string, unknown>;
  for (const cloud of CLOUDS) {
    const c = spec[cloud];
    if (!c) continue;
    if (!appliesInEnvironment(forge)) out[cloud] = { ...c, audience: review ? reviewAudience(c) : applyAudience(c) };
  }
  return out as CloudTradeSpec;
}

/** What an apply job takes: its trade, and the deployment environment it declares. */
export interface ApplyStage {
  cloud?: CloudTradeSpec;
  environment?: OpEnvironment;
}

/**
 * The trade and the environment of a job on `forge` that takes the apply
 * identity `cloud`. A named `environment` stays. Without a `cloud` there is
 * nothing to tell apart, and the job is as it was. `review` is for the jobs
 * of a pull request's environment.
 */
export function applyStage(forge: string, cloud: CloudTradeSpec | undefined, o: { product?: string; environment?: OpEnvironment; review?: boolean } = {}): ApplyStage {
  if (!cloud) return o.environment ? { environment: o.environment } : {};
  const environment = o.environment ?? (appliesInEnvironment(forge) ? { name: (o.review ? reviewEnvironmentName : applyEnvironmentName)(o.product) } : undefined);
  return { cloud: applyTrade(forge, cloud, o.review === true), ...(environment ? { environment } : {}) };
}
