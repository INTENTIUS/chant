import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { CURL_RETRY_FLAGS, isTransientNetworkError, retryAsync, retryingFetch, retrySync, shellRetry } from "./network-retry";

/** Run `script` under `sh -c` with `set -e`, as an image's RUN and a job's step do. */
function sh(script: string): { status: number; stderr: string } {
  const r = spawnSync("sh", ["-c", `set -e; ${script}`], { encoding: "utf-8" });
  return { status: r.status ?? -1, stderr: r.stderr };
}

/** A command that fails its first `fails` runs, counting them in a file. */
function flaky(fails: number): { command: string; runs: () => number } {
  const dir = mkdtempSync(join(tmpdir(), "network-retry-"));
  const count = join(dir, "count");
  writeFileSync(count, "0");
  return {
    command: `{ n=$(($(cat "${count}") + 1)); echo "$n" > "${count}"; [ "$n" -gt ${fails} ]; }`,
    runs: () => Number(readFileSync(count, "utf-8").trim()),
  };
}

describe("shellRetry (#5671)", () => {
  test("runs a command again until it succeeds, with a line before each wait", () => {
    const f = flaky(2);
    const r = sh(`${shellRetry(f.command, { what: "apk add", wait: 0 })} && echo done >&2`);
    expect(r.status).toBe(0);
    expect(f.runs()).toBe(3);
    expect(r.stderr).toContain("apk add failed (try 1 of 3); trying again in 0s");
    expect(r.stderr).toContain("apk add failed (try 2 of 3); trying again in 0s");
    expect(r.stderr).toContain("done");
  });

  test("fails as a whole after its last try, so a || or set -e sees it", () => {
    const f = flaky(9);
    expect(sh(`${shellRetry(f.command, { what: "npm install", tries: 2, wait: 0 })} || { echo gave-up >&2; exit 7; }`)).toMatchObject({ status: 7 });
    expect(f.runs()).toBe(2);
    const g = flaky(9);
    expect(sh(`${shellRetry(g.command, { what: "npm install", tries: 2, wait: 0 })}; echo not-reached >&2`).stderr).not.toContain("not-reached");
  });

  test("the waits grow, and a what the shell would read is refused", () => {
    expect(shellRetry("true", { what: "x" })).toContain("sleep $((try * 15))");
    expect(shellRetry("true", { what: "x", tries: 4, wait: 5 })).toContain("for try in 1 2 3 4;");
    expect(() => shellRetry("true", { what: 'a"b' })).toThrow(/would read/);
    expect(() => shellRetry("true", { what: "x", tries: 0 })).toThrow(/tries/);
  });
});

describe("CURL_RETRY_FLAGS (#5671)", () => {
  test("retries any error, with a connect timeout shorter than the system's and a cap on each try", () => {
    expect(CURL_RETRY_FLAGS).toBe("--retry 5 --retry-delay 10 --retry-all-errors --connect-timeout 20 --max-time 600");
  });

  test("the curl here takes every flag", () => {
    // curl rejects an option it does not know before it reaches the network; a file:// URL keeps the test offline.
    const dir = mkdtempSync(join(tmpdir(), "network-retry-"));
    writeFileSync(join(dir, "in"), "x");
    const r = spawnSync("curl", [...`-fsSL ${CURL_RETRY_FLAGS}`.split(" "), "-o", join(dir, "out"), `file://${join(dir, "in")}`], { encoding: "utf-8" });
    if (r.error) return; // no curl on this machine
    expect(r.stderr).toBe("");
    expect(readFileSync(join(dir, "out"), "utf-8")).toBe("x");
  });
});

describe("isTransientNetworkError (#5671)", () => {
  test("reads the network's and a server's errors as transient, and a refusal as not", () => {
    for (const t of [
      "curl: (28) Connection timed out after 300001 milliseconds",
      "curl: (28) SSL connection timeout",
      "npm error code ECONNRESET",
      "npm error code E503",
      "fatal: unable to access 'https://github.com/x/y.git/': Could not resolve host: github.com",
      "error: RPC failed; HTTP 502 curl 22 The requested URL returned error: 502",
      "fetch failed",
      'Post "https://fulcio.sigstore.dev/api/v2/signingCert": dial tcp: i/o timeout',
    ]) {
      expect(isTransientNetworkError(t), t).toBe(true);
    }
    for (const t of ["npm error 403 Forbidden", "! [rejected] v1.0.0 -> v1.0.0 (already exists)", "npm error code E404", "ENEEDAUTH", "sha256sum: WARNING: 1 computed checksum did NOT match"]) {
      expect(isTransientNetworkError(t), t).toBe(false);
    }
  });
});

describe("retryAsync and retrySync (#5671)", () => {
  test("try a transient failure again with a doubling wait, and throw anything else at once", async () => {
    const sleeps: number[] = [];
    const lines: string[] = [];
    let n = 0;
    const got = await retryAsync(
      async () => {
        n++;
        if (n < 3) throw Object.assign(new Error("Command failed: git push"), { stderr: "fatal: unable to access: Connection reset by peer" });
        return "ok";
      },
      { what: "pushing the tag", sleep: async (ms) => void sleeps.push(ms), log: (l) => lines.push(l) },
    );
    expect(got).toBe("ok");
    expect(sleeps).toEqual([5_000, 10_000]);
    expect(lines[0]).toBe("pushing the tag failed: Command failed: git push; trying again in 5s (2 of 4)");

    let m = 0;
    await expect(
      retryAsync(
        async () => {
          m++;
          throw new Error("! [rejected] v1 -> v1 (already exists)");
        },
        { what: "x", sleep: async () => {} },
      ),
    ).rejects.toThrow(/rejected/);
    expect(m).toBe(1);
  });

  test("give up after the last try with its error", () => {
    let n = 0;
    const sleeps: number[] = [];
    expect(() =>
      retrySync(
        () => {
          n++;
          throw new Error("early EOF");
        },
        { what: "x", attempts: 3, firstWaitMs: 1, sleep: (ms) => void sleeps.push(ms), log: () => {} },
      ),
    ).toThrow("early EOF");
    expect(n).toBe(3);
    expect(sleeps).toEqual([1, 2]);
  });
});

describe("retryingFetch (#5671)", () => {
  type Init = { method: string };
  const answer = (status: number) => ({ status, ok: status < 400 });
  const noWait = { sleep: async () => {}, log: () => {} };

  test("an idempotent request goes again on a dropped connection and on a 5xx, and the last answer is the caller's", async () => {
    const seen: string[] = [];
    const queue: Array<number | Error> = [new TypeError("fetch failed"), 503, 200];
    const f = retryingFetch(async (url: string, init: Init) => {
      seen.push(`${init.method} ${url}`);
      const next = queue.shift()!;
      if (next instanceof Error) throw next;
      return answer(next);
    }, noWait);
    expect((await f("https://ghcr.io/v2/x/blobs/sha256:1", { method: "PUT" })).status).toBe(200);
    expect(seen).toHaveLength(3);

    let calls = 0;
    const always503 = retryingFetch(async () => {
      calls++;
      return answer(503);
    }, noWait);
    expect((await always503("https://api.github.com/repos/a/b/releases", { method: "GET" })).status).toBe(503);
    expect(calls).toBe(4);

    let once = 0;
    const notFound = retryingFetch(async () => {
      once++;
      return answer(404);
    }, noWait);
    expect((await notFound("https://api.github.com/x", { method: "GET" })).status).toBe(404);
    expect(once).toBe(1);
  });

  test("a POST is sent once, and a dropped connection on it names the request", async () => {
    let calls = 0;
    const f = retryingFetch(async () => {
      calls++;
      throw new TypeError("fetch failed");
    }, noWait);
    await expect(f("https://uploads.github.com/repos/a/b/releases/1/assets?name=x.tgz", { method: "POST" })).rejects.toThrow(
      "POST https://uploads.github.com/repos/a/b/releases/1/assets failed, and is not sent again since it may have taken effect: fetch failed",
    );
    expect(calls).toBe(1);
    let posted = 0;
    const busy = retryingFetch(async () => {
      posted++;
      return answer(503);
    }, noWait);
    expect((await busy("https://uploads.github.com/x", { method: "POST" })).status).toBe(503);
    expect(posted).toBe(1);
  });
});
