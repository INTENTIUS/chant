/**
 * How a job reads the review of the pull request it applies: the token it
 * reads with, and the user whose note counts as the review.
 *
 * On GitHub and Forgejo the job's own token reads it, under
 * `pull-requests: read`. A GitLab job token reads no notes, so there a job
 * reads with a CI/CD variable: `CHANT_FORGE_TOKEN`, or a token of its own
 * with `read_api` as `CHANT_REVIEW_TOKEN`, which can post nothing. Every
 * GitLab project access token acts as a user of its own, so a job with a
 * reading token is also told the user the review job posts as,
 * `CHANT_REVIEW_AUTHOR`.
 */

/** The token a wave reads the pull request's review with, in place of the forge token. */
export const REVIEW_TOKEN_ENV = "CHANT_REVIEW_TOKEN";

/** The user whose note is the review. */
export const REVIEW_AUTHOR_ENV = "CHANT_REVIEW_AUTHOR";

/** What a promote job reads the review with. */
export interface ReviewRead {
  /** The secret (on GitLab, the CI/CD variable) holding a token that reads pull requests: `read_api` on GitLab. Absent: the job's token on GitHub and Forgejo, `CHANT_FORGE_TOKEN` on GitLab. */
  tokenSecret?: string;
  /** The user the review job posts as. Required on GitLab beside `tokenSecret`. */
  author?: string;
  /** `actions: read` beside `pull-requests: read` on GitHub, for a product that compares the note with the artifact the review's run kept. */
  artifacts?: boolean;
}

/** The variables a job reads the review with. Throws on a malformed setting. */
export function reviewReadEnv(read: ReviewRead | undefined, forge: "github" | "forgejo" | "gitlab"): Record<string, string> {
  if (!read) return {};
  const { tokenSecret, author } = read;
  if (tokenSecret !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(tokenSecret)) throw new Error(`the review's tokenSecret ${JSON.stringify(tokenSecret)} is not a secret's name; give the name, not the token`);
  if (author !== undefined && !/^[A-Za-z0-9_.-]+(\[bot\])?$/.test(author)) throw new Error(`the review's author ${JSON.stringify(author)} is not a user name`);
  if (forge === "gitlab" && tokenSecret !== undefined && author === undefined) throw new Error("on GitLab the review's tokenSecret needs author: the reading token acts as a user of its own, so the job has to be told the user the review job posts as");
  return {
    ...(tokenSecret !== undefined ? { [REVIEW_TOKEN_ENV]: forge === "gitlab" ? `$${tokenSecret}` : `\${{ secrets.${tokenSecret} }}` } : {}),
    ...(author !== undefined ? { [REVIEW_AUTHOR_ENV]: author } : {}),
  };
}
