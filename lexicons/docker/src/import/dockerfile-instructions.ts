/** One logical Dockerfile instruction: its upper-case keyword and the rest as written. */
export interface DockerfileInstruction {
  instruction: string;
  value: string;
}

/**
 * Split Dockerfile content into logical instructions, in order. Comment
 * and blank lines are dropped (also inside a continued instruction, as
 * Docker does). A line ending in a backslash continues onto the next line,
 * and a heredoc (`RUN <<EOF` ... `EOF`) runs to its terminator; both are
 * kept in the value exactly as written, so writing the value back gives
 * the same instruction.
 */
export function splitDockerfileInstructions(content: string): DockerfileInstruction[] {
  const out: DockerfileInstruction[] = [];
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const first = lines[i]!;
    i++;
    const trimmed = first.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const parts = [first.trimStart()];
    let last = first;
    while (/\\\s*$/.test(last) && i < lines.length) {
      const next = lines[i]!;
      i++;
      // Docker skips comment and empty lines inside a continued instruction.
      if (!next.trim() || next.trim().startsWith("#")) continue;
      parts.push(next);
      last = next;
    }

    // Heredocs: <<EOF, <<-EOF, <<"EOF", <<'EOF' (possibly several).
    const joined = parts.join("\n");
    const terminators = [...joined.matchAll(/<<(-?)(["']?)([A-Za-z_][A-Za-z0-9_]*)\2/g)].map((m) => ({ dash: m[1] === "-", word: m[3]! }));
    for (const t of terminators) {
      while (i < lines.length) {
        const body = lines[i]!;
        i++;
        parts.push(body);
        if ((t.dash ? body.replace(/^\t+/, "") : body) === t.word) break;
      }
    }

    const text = parts.join("\n").trimEnd();
    const match = text.match(/^([A-Za-z]+)(?:\s+([\s\S]*))?$/);
    if (!match) continue;
    out.push({ instruction: match[1]!.toUpperCase(), value: (match[2] ?? "").trimStart() });
  }
  return out;
}
