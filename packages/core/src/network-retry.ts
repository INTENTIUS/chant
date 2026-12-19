/**
 * Trying a network step again (#5671).
 *
 * A release builds several images for two platforms with no cache, installs
 * its tools, pushes and uploads. Any one of those can meet a transient
 * error: a connection that times out, a reset, a registry's 503. Each such
 * step tries again here, a few times with a growing wait, so one slow
 * answer does not end the release. What is checked after a download (its
 * sha256) is checked once, on the file the last try wrote, and is never
 * tried again: a wrong file fails as it always did.
 *
 * Only a step that can be repeated is tried again. One that may have taken
 * effect when its answer was lost (an HTTP POST, a publish) is not, and its
 * error names the step.
 *
 * Like `./ci-image.ts`, which imports it, this module imports only Node's
 * built-ins, so a product can bundle it.
 */

/**
 * curl's flags for a download (#5671): up to five more tries on any error,
 * 10s apart, a 20s connect timeout in place of the system's (about 300s on
 * Linux, which is what ended terragucci's release), and 10 minutes for each
 * try. `--retry-all-errors` is in curl from 7.71.0 (2020): Wolfi's, Debian
 * bookworm's (7.88.1), Alpine's from 3.13 and the hosted runners' carry it.
 */
export const CURL_RETRY_FLAGS = "--retry 5 --retry-delay 10 --retry-all-errors --connect-timeout 20 --max-time 600";

/** How many times {@link shellRetry} runs a command by default. */
export const SHELL_RETRY_TRIES = 3;
/** The seconds {@link shellRetry} waits after the first failure, by default; each later wait is that many more. */
export const SHELL_RETRY_WAIT_S = 15;

export interface ShellRetryOptions {
  /** How many times the command runs at most. Default {@link SHELL_RETRY_TRIES}. */
  tries?: number;
  /** The wait after the first failure, in seconds, growing by as much each time. Default {@link SHELL_RETRY_WAIT_S}. */
  wait?: number;
  /** What the command does, for the line printed before each wait, such as `apk add`. No double quote, backslash, `$` or backtick. */
  what: string;
}

/**
 * POSIX shell that runs `command` until it succeeds, at most `tries` times,
 * printing a line on stderr and waiting before each new try, and fails as a
 * whole when the last try fails. It uses the shell variables `try` and `ok`.
 * Written with no single quote, so it goes inside a single-quoted script.
 */
export function shellRetry(command: string, o: ShellRetryOptions): string {
  const tries = o.tries ?? SHELL_RETRY_TRIES;
  const wait = o.wait ?? SHELL_RETRY_WAIT_S;
  if (!Number.isInteger(tries) || tries < 1) throw new Error(`tries is a whole number of at least 1, not ${tries}`);
  if (!Number.isInteger(wait) || wait < 0) throw new Error(`wait is a whole number of seconds, not ${wait}`);
  if (/["\\$`]/.test(o.what)) throw new Error(`what ${JSON.stringify(o.what)} holds a character the shell would read`);
  return (
    `{ ok=; for try in ${Array.from({ length: tries }, (_, i) => i + 1).join(" ")}; do if ${command}; then ok=1; break; fi; ` +
    `[ "$try" = ${tries} ] || { echo "${o.what} failed (try $try of ${tries}); trying again in $((try * ${wait}))s" >&2; sleep $((try * ${wait})); }; done; [ -n "$ok" ]; }`
  );
}

/**
 * What git, npm, curl and node print for an error that is the network's or
 * a server's, not the request's (#5671): a reset or timed-out connection, a
 * name that did not resolve, a 5xx or a 429.
 */
export const TRANSIENT_NETWORK_ERROR =
  /\b(ECONNRESET|ETIMEDOUT|ECONNREFUSED|ECONNABORTED|EAI_AGAIN|ENOTFOUND|EPIPE|ENETUNREACH|EHOSTUNREACH|UND_ERR_[A-Z_]+|E5\d\d|E429)\b|socket hang up|network (?:error|timeout)|timed? ?out|Could not resolve host|Connection (?:reset|refused|timed out|closed)|early EOF|RPC failed|remote end hung up|unexpected disconnect|HTTP (?:5\d\d|429)|\b(?:502|503|504) (?:Bad Gateway|Service Unavailable|Gateway Time-?out)|SSL_ERROR_SYSCALL|TLS handshake timeout|fetch failed/i;

/** Whether `text`, a command's output or an error's message, reads as a transient network error. */
export function isTransientNetworkError(text: string): boolean {
  return TRANSIENT_NETWORK_ERROR.test(text);
}

/** How many times a step is run by {@link retryAsync} and {@link retrySync} by default. */
export const RETRY_ATTEMPTS = 4;
/** The wait before the second try, in milliseconds, doubled for each try after it. */
export const RETRY_FIRST_WAIT_MS = 5_000;

export interface RetryOptions {
  /** What the step does, for the line logged before each wait. */
  what: string;
  /** How many times the step runs at most. Default {@link RETRY_ATTEMPTS}. */
  attempts?: number;
  /** The wait before the second try, doubled after. Default {@link RETRY_FIRST_WAIT_MS}. */
  firstWaitMs?: number;
  /** Whether a thrown error is worth another try. Default {@link isTransientNetworkError} of its message, its stderr and its cause. */
  retryable?: (err: unknown) => boolean;
  /** Where the line before each wait goes. Default stderr. */
  log?: (line: string) => void;
}

/** An error's message, its stderr and its cause's, for {@link isTransientNetworkError}. */
export function errorText(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const e = err as Error & { stderr?: unknown; code?: unknown; cause?: unknown };
  const parts = [e.message];
  if (e.stderr !== undefined && e.stderr !== null) parts.push(String(e.stderr));
  if (typeof e.code === "string") parts.push(e.code);
  if (e.cause !== undefined) parts.push(errorText(e.cause));
  return parts.join("\n");
}

const defaultRetryable = (err: unknown): boolean => isTransientNetworkError(errorText(err));
const firstLine = (err: unknown): string => (errorText(err).trim().split("\n").find((l) => l.trim() !== "") ?? "").trim().slice(0, 300);
const stderrLog = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

/**
 * Run `step` until it succeeds, at most `attempts` times, while it throws an
 * error {@link RetryOptions.retryable} accepts, waiting before each new try.
 * Any other error, and the last, is thrown as it is.
 */
export async function retryAsync<T>(step: (attempt: number) => Promise<T>, o: RetryOptions & { sleep?: (ms: number) => Promise<void> }): Promise<T> {
  const attempts = o.attempts ?? RETRY_ATTEMPTS;
  const retryable = o.retryable ?? defaultRetryable;
  const log = o.log ?? stderrLog;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let n = 1; ; n++) {
    try {
      return await step(n);
    } catch (err) {
      if (n >= attempts || !retryable(err)) throw err;
      const wait = (o.firstWaitMs ?? RETRY_FIRST_WAIT_MS) * 2 ** (n - 1);
      log(`${o.what} failed: ${firstLine(err)}; trying again in ${wait / 1000}s (${n + 1} of ${attempts})`);
      await sleep(wait);
    }
  }
}

/** Block this thread for `ms` milliseconds. */
export function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** {@link retryAsync} for a synchronous step, such as an `execFileSync` of `git push`. */
export function retrySync<T>(step: (attempt: number) => T, o: RetryOptions & { sleep?: (ms: number) => void }): T {
  const attempts = o.attempts ?? RETRY_ATTEMPTS;
  const retryable = o.retryable ?? defaultRetryable;
  const log = o.log ?? stderrLog;
  const sleep = o.sleep ?? sleepSync;
  for (let n = 1; ; n++) {
    try {
      return step(n);
    } catch (err) {
      if (n >= attempts || !retryable(err)) throw err;
      const wait = (o.firstWaitMs ?? RETRY_FIRST_WAIT_MS) * 2 ** (n - 1);
      log(`${o.what} failed: ${firstLine(err)}; trying again in ${wait / 1000}s (${n + 1} of ${attempts})`);
      sleep(wait);
    }
  }
}

/** The HTTP methods a request may be sent again with: the same request has the same effect however often it is sent. */
const IDEMPOTENT = new Set(["GET", "HEAD", "PUT", "DELETE", "OPTIONS"]);
/** The answers worth asking again for. */
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504]);

/** The part of a `fetch` {@link retryingFetch} wraps: a URL and an init with a method, and an answer with a status. */
export type FetchLike<I extends { method?: string }, R extends { status: number }> = (url: string, init: I) => Promise<R>;

/**
 * `fetch` that sends an idempotent request again (#5671) when the connection
 * drops or the server answers 408, 429 or 5xx, with a growing wait, and
 * gives the last answer back as it is. A POST or PATCH is sent once, since it
 * may have taken effect when its answer was lost; a dropped connection on one
 * is thrown with the method and the URL's path, so the error names the step.
 */
export function retryingFetch<I extends { method?: string }, R extends { status: number }>(
  fetchImpl: FetchLike<I, R>,
  o: { attempts?: number; firstWaitMs?: number; log?: (line: string) => void; sleep?: (ms: number) => Promise<void> } = {},
): FetchLike<I, R> {
  return async (url, init) => {
    const method = (init.method ?? "GET").toUpperCase();
    const where = (() => {
      try {
        const u = new URL(url);
        return `${method} ${u.origin}${u.pathname}`;
      } catch {
        return `${method} ${url.split("?")[0]}`;
      }
    })();
    if (!IDEMPOTENT.has(method)) {
      try {
        return await fetchImpl(url, init);
      } catch (err) {
        throw Object.assign(new Error(`${where} failed, and is not sent again since it may have taken effect: ${firstLine(err)}`), { cause: err });
      }
    }
    const status = new Error();
    return retryAsync(
      async () => {
        const res = await fetchImpl(url, init);
        if (RETRY_STATUS.has(res.status)) throw Object.assign(status, { message: `answered ${res.status}`, res });
        return res;
      },
      // A dropped connection and a retryable answer alike.
      { what: where, attempts: o.attempts, firstWaitMs: o.firstWaitMs, log: o.log, sleep: o.sleep, retryable: () => true },
    ).catch((err: unknown) => {
      // The last try's answer is the caller's to read, as it would be with no retry.
      if (err === status) return (status as Error & { res: R }).res;
      throw err;
    });
  };
}
