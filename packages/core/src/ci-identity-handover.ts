/**
 * The cloud identity of a Forgejo job that runs a pull request's code in a run
 * of the target branch, traded in a job of its own: the plan identity, or for
 * a pull request's environment, once a person approved it, that environment's.
 *
 * Forgejo's OIDC token names no environment and no job, and the job that asks
 * for one picks its audience. A comment's run has the target branch's subject,
 * which is the apply job's too. So a job that may ask for a token there could
 * ask for the one the apply identity trusts, and the code it runs could too.
 *
 *   `<job>-identity`  may ask for tokens (`enable-openid-connect`). It checks
 *                     nothing out, trades for the plan identity and hands the
 *                     short-lived credentials on as its output
 *   `<job>`           may ask for none. Its first step takes the credentials,
 *                     and its other steps are as they were
 *
 * A login that needs the token itself (`CHANT_ID_TOKEN_<CLOUD>`, or a variable
 * of the product's own) gets one with the audience the plan names, which the
 * apply identity's trust refuses. Forgejo gives a job's output to the jobs that
 * need it and to nobody else, and both steps mask each secret in the log.
 *
 * Forgejo's token has no claim that tells the two jobs apart, so the split is
 * what keeps the apply identity out of reach, and no condition in a role's
 * trust could.
 */
import { CLOUD_TARGETS_ENV, TRADE_SPEC_ENV, tradeLine } from "./ci-identity";
import { JOB_GUARD_ENV } from "./ci-job-guard";

/** The key a generator marks such a job with, whose value is a {@link PlanIdentityMark}. {@link splitPlanIdentity} takes it off again. */
export const PLAN_IDENTITY_KEY = "chant-plan-identity";

/** What the identity job hands on besides the credentials the job's own trade step gives. */
export interface PlanIdentityMark {
  /** OIDC tokens a login or the product's command reads, `{ <variable>: <audience> }`. */
  idTokens?: Record<string, string>;
}

/** The output the credentials are in, and the variable the job's first step reads them from. */
export const PLAN_IDENTITY_OUTPUT = "identity";
export const PLAN_IDENTITY_ENV = "CHANT_PLAN_IDENTITY";
const TOKENS_ENV = "CHANT_PLAN_ID_TOKENS";
const STEP_ID = "chant-identity";

/** The job that trades for `job`. */
export const planIdentityJobName = (job: string): string => `${job}-identity`;

const CLEAN = 'const clean=(v)=>typeof v==="string"&&/^[\\x21-\\x7e]+$/.test(v);const SECRET=/(SECRET|TOKEN|KEY|PASSWORD)/;const mask=(k,v)=>{if(SECRET.test(k)&&!/_FILE$/.test(k))console.log("::add-mask::"+v)};';

/** argv: the trade's file, the output file. It never prints a value but to mask it. */
const PACK_JS = [
  'const fs=require("fs");const [from,out]=process.argv.slice(1);',
  'const fail=(m)=>{console.error("chant: the plan identity was not handed on: "+m);process.exit(1)};',
  CLEAN,
  'const vars={};for(const l of fs.readFileSync(from,"utf8").split("\\n")){const i=l.indexOf("=");if(i>0)vars[l.slice(0,i)]=l.slice(i+1)}',
  `let targets;if(vars.${CLOUD_TARGETS_ENV}){targets=fs.readFileSync(vars.${CLOUD_TARGETS_ENV},"utf8");delete vars.${CLOUD_TARGETS_ENV}}`,
  `const run=async()=>{for(const [name,aud] of Object.entries(JSON.parse(process.env.${TOKENS_ENV}||"{}"))){`,
  "const u=process.env.ACTIONS_ID_TOKEN_REQUEST_URL,k=process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;",
  'if(!u||!k)throw new Error("the job can request no OIDC token: Forgejo serves one from version 15, with Forgejo Runner 12.5 or later, to a job with enable-openid-connect: true");',
  'const r=await fetch(u+(u.includes("?")?"&":"?")+"audience="+encodeURIComponent(aud),{headers:{authorization:"bearer "+k,accept:"application/json"}});',
  'if(!r.ok)throw new Error("the OIDC token request answered "+r.status);const v=(await r.json()).value;if(!clean(v))throw new Error("the OIDC token request gave no token");',
  'console.log("::add-mask::"+v);vars[name]=v}',
  'if(!Object.keys(vars).length)throw new Error("the trade gave no credentials");',
  'const packed=Buffer.from(JSON.stringify({vars,targets})).toString("base64");console.log("::add-mask::"+packed);',
  `fs.appendFileSync(out,"${PLAN_IDENTITY_OUTPUT}="+packed+"\\n")};`,
  "run().catch((e)=>fail(e&&e.message?e.message:String(e)));",
].join("");

/** argv: the file of the later steps' variables. */
const TAKE_JS = [
  'const fs=require("fs");const [out]=process.argv.slice(1);',
  'const fail=(m)=>{console.error("chant: "+m);process.exit(1)};',
  CLEAN,
  `const packed=process.env.${PLAN_IDENTITY_ENV};if(!packed)fail("the identity job before this one handed on no credentials; its log says why");`,
  'console.log("::add-mask::"+packed);const {vars,targets}=JSON.parse(Buffer.from(packed,"base64").toString());',
  "for(const [k,v] of Object.entries(vars))mask(k,v);",
  "if(targets){for(const c of Object.values(JSON.parse(targets).clouds))for(const by of Object.values(c.vars))for(const [k,v] of Object.entries(by))mask(k,v);",
  'const f=String(process.env.RUNNER_TEMP||process.env.TMPDIR||"/tmp").replace(/\\/+$/,"")+"/chant-cloud-targets-"+require("crypto").randomBytes(8).toString("hex")+".json";',
  `fs.writeFileSync(f,targets,{mode:0o600,flag:"wx"});vars.${CLOUD_TARGETS_ENV}=f}`,
  'for(const [k,v] of Object.entries(vars))if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)||!clean(v))fail(k+" is not a value the job can hold");',
  'fs.appendFileSync(out,Object.entries(vars).map(([k,v])=>k+"="+v+"\\n").join(""));',
].join("");

type Doc = Record<string, unknown>;
const envOf = (step: Doc): Record<string, unknown> => (step.env ?? {}) as Record<string, unknown>;

/** The step of the identity job: the trade `trade` holds, if any, and the tokens, packed into the job's output. */
export function planIdentityStep(trade: Doc | undefined, mark: PlanIdentityMark = {}): Doc {
  const tokens = Object.keys(mark.idTokens ?? {}).length > 0 ? { [TOKENS_ENV]: JSON.stringify(mark.idTokens) } : {};
  return {
    name: "Trade the job's OIDC token for the cloud identity of the job that runs the change's code",
    id: STEP_ID,
    ...(trade?.["working-directory"] ? { "working-directory": trade["working-directory"] } : {}),
    env: { ...(trade ? { [TRADE_SPEC_ENV]: envOf(trade)[TRADE_SPEC_ENV] } : {}), ...tokens },
    run: [
      'chant_identity="$(mktemp)"',
      ...(trade ? [tradeLine("$chant_identity", "github-env")] : []),
      `(cd / && node -e '${PACK_JS}' "$chant_identity" "$GITHUB_OUTPUT")`,
    ].join("\n"),
  };
}

/** The first step of the job that runs the change's code: the credentials `from` handed on, for the later steps. */
export function planIdentityTakeStep(from: string, trade?: Doc): Doc {
  return {
    name: "Take the cloud credentials the job before this one traded for",
    ...(trade?.["working-directory"] ? { "working-directory": trade["working-directory"] } : {}),
    env: { [PLAN_IDENTITY_ENV]: `\${{ needs.${from}.outputs.${PLAN_IDENTITY_OUTPUT} }}` },
    run: `(cd / && node -e '${TAKE_JS}' "$GITHUB_ENV")`,
  };
}

const bare = (cond: string): string => /^\$\{\{([^]*)\}\}$/.exec(cond.trim())?.[1]!.trim() ?? cond;

/**
 * Each job of a Forgejo workflow a generator marked with
 * {@link PLAN_IDENTITY_KEY}, in two: the identity job and the job without the
 * right to ask for a token. The job still runs when its identity job failed,
 * and fails at its first step, so what reports on it does as before.
 */
export function splitPlanIdentity(jobsDoc: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(jobsDoc)) {
    if (typeof value !== "object" || value === null || !(PLAN_IDENTITY_KEY in value)) {
      out[name] = value;
      continue;
    }
    const { [PLAN_IDENTITY_KEY]: mark, ...job } = value as Doc;
    const from = planIdentityJobName(name);
    if (jobsDoc[from] !== undefined) throw new Error(`the job ${from} trades for ${name}, and another job of the workflow has its name; rename it`);
    const steps = job.steps as Doc[];
    const guard = steps.filter((s) => JOB_GUARD_ENV in envOf(s));
    const trade = steps.find((s) => TRADE_SPEC_ENV in envOf(s));
    const needs = [job.needs ?? []].flat() as string[];
    const cond = typeof job.if === "string" ? bare(job.if) : undefined;
    const own = cond !== undefined && /\b(always|cancelled|success|failure)\(\)/.test(cond);
    const { "id-token": _token, ...permissions } = (job.permissions ?? {}) as Record<string, string>;
    out[from] = {
      ...(needs.length > 0 ? { needs } : {}),
      ...(job.if !== undefined ? { if: job.if } : {}),
      "runs-on": job["runs-on"],
      ...(job.container !== undefined ? { container: job.container } : {}),
      permissions: { "id-token": "write" },
      ...(job.env !== undefined ? { env: job.env } : {}),
      outputs: { [PLAN_IDENTITY_OUTPUT]: `\${{ steps.${STEP_ID}.outputs.${PLAN_IDENTITY_OUTPUT} }}` },
      steps: [...guard, planIdentityStep(trade, mark as PlanIdentityMark)],
    };
    out[name] = {
      ...job,
      needs: [...needs, from],
      if: ["!cancelled()", `needs.${from}.result != 'skipped'`, ...(own ? [] : needs.map((n) => `needs.${n}.result == 'success'`)), ...(cond !== undefined ? [`(${cond})`] : [])].join(" && "),
      permissions,
      steps: [...guard, planIdentityTakeStep(from, trade), ...steps.filter((s) => s !== trade && !guard.includes(s))],
    };
  }
  return out;
}
