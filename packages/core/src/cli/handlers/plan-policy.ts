/**
 * `chant plan policy <file-or-dir...>` (#5654): run TypeScript plan policies
 * over the plan on stdin and print the verdict as JSON. The command itself is
 * `../../plan-policy/command.ts`; this reads stdin and writes the streams.
 */
import type { CommandContext } from "../registry";

async function readStdin(): Promise<string> {
  let input = "";
  process.stdin.setEncoding("utf-8");
  for await (const chunk of process.stdin) input += chunk;
  return input;
}

export async function runPlanPolicy(ctx: CommandContext): Promise<number> {
  const { runPlanPolicyCommand, PLAN_POLICY_USAGE } = await import("../../plan-policy/command");
  const paths = (ctx.args.positionals ?? []).slice(1);
  if (paths.length === 0) {
    process.stderr.write(`chant plan policy: name at least one policy file or directory\nusage: ${PLAN_POLICY_USAGE}\n`);
    return 1;
  }
  if (process.stdin.isTTY) {
    process.stderr.write(`chant plan policy: no plan on stdin\nusage: ${PLAN_POLICY_USAGE}\n`);
    return 1;
  }
  const result = await runPlanPolicyCommand({ paths, resolveFrom: ctx.args.resolveFrom, stdin: await readStdin() });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.exitCode;
}
