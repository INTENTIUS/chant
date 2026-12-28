/** Reads a product's `--help` text (`./index`, #5708): the commands it lists, their flags, and its exit codes. */

import { CHANT_EXIT, type ChantExitName } from "../../exit-codes";

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const indentOf = (line: string): number => line.length - line.trimStart().length;

/**
 * The help's text for `command`: each line that lists it, with the lines
 * under it that are indented further. A line lists a command at its start,
 * with or without the product's name before it, or anywhere after the
 * product's name. `control import <yml> | list` lists `control list` too.
 */
export function helpEntries(help: string, product: string, command: string): string[] {
  const lines = help.split("\n");
  const words = command.split(" ").map(escape).join(" +");
  const at = new RegExp(`^\\s*(?:${escape(product)} +)?${words}(?=[\\s|]|$)|\\b${escape(product)} +${words}(?=[\\s|]|$)`);
  const parents = command.split(" ").slice(0, -1);
  const last = escape(command.split(" ").at(-1)!);
  const alternative = parents.length === 0 ? undefined : new RegExp(`(?:^\\s*|\\b)(?:${escape(product)} +)?${parents.map(escape).join(" +")} +\\S.*\\| *${last}(?=[\\s|]|$)`);
  return lines.flatMap((line, i) => {
    if (!at.test(line) && !alternative?.test(line)) return [];
    const block = [line];
    for (let j = i + 1; j < lines.length && lines[j]!.trim() !== "" && indentOf(lines[j]!) > indentOf(line); j++) block.push(lines[j]!);
    return [block.join("\n")];
  });
}

/** Whether `text` names `flag`. */
export function namesFlag(text: string, flag: string): boolean {
  return new RegExp(`(?:^|[\\s[(|])${escape(flag)}(?=[\\s\\])=|,.;]|$)`, "m").test(text);
}

/** A word each code's line holds, in any of the forms products write it. */
const MEANINGS: Readonly<Record<ChantExitName, RegExp>> = {
  done: /done|ok|success|nothing to do/i,
  failed: /fail|broke|error/i,
  drift: /drift/i,
  waiting: /wait/i,
  moved: /moved|changed/i,
  held: /h[eo]ld|lock/i,
  superseded: /supersed|newer/i,
  denied: /den(y|ied)/i,
  declined: /declin|does not pass/i,
  misplaced: /misplaced|not (set|allowed|meant) to run|does not allow/i,
};

/** The problems of the exit codes a help text lists, against chant's table. */
export function helpExitProblems(help: string): string[] {
  const start = help.search(/exit codes?/i);
  if (start < 0) return ["the help lists no exit codes"];
  const listed = new Map<number, string>();
  for (const part of help.slice(start).replace(/^exit codes?:?/i, "").split(/[;\n]/)) {
    const m = /^\s*(\d+)[\s:]+(\S.*)$/.exec(part);
    if (m && !listed.has(Number(m[1]))) listed.set(Number(m[1]), m[2]!.trim());
  }
  const out: string[] = [];
  for (const [name, code] of Object.entries(CHANT_EXIT) as [ChantExitName, number][]) {
    const text = listed.get(code);
    if (text === undefined) out.push(`the help's exit codes leave out ${code}, ${name}`);
    else if (!MEANINGS[name].test(text)) out.push(`the help says exit ${code} is "${text}"; it is ${name} in chant's table`);
    listed.delete(code);
  }
  for (const code of listed.keys()) out.push(`the help lists exit ${code}, which chant's table does not hold`);
  return out;
}
