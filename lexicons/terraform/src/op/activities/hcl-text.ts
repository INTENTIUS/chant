/**
 * Text-level reading of HCL for the live checks that must not pull in the
 * HCL parser (see `live-detect.ts`): comments and string contents are taken
 * out of the way the way HCL's scanner does, so a keyword or a brace inside
 * either is never read as structure (chant#5664).
 */

/** One source read two ways, every character at the same offset in both. */
export interface HclText {
  /** The source with comments blanked to spaces; strings and heredocs untouched. */
  clean: string;
  /** `clean` with string and heredoc contents blanked too, quotes kept: safe to match and brace-count on. */
  masked: string;
}

/** `#`, `//` and `/* *\/` comments blanked; string and heredoc contents blanked in `masked`. */
export function scanHcl(source: string): HclText {
  const clean = source.split("");
  const masked = source.split("");
  const blank = (arr: string[], from: number, to: number): void => {
    for (let k = from; k < to; k++) if (arr[k] !== "\n" && arr[k] !== "\r") arr[k] = " ";
  };
  const heredoc = /<<-?([A-Za-z_][\w-]*)[ \t]*\r?\n/y;

  /** Skip a quoted string whose opening quote is at `i`; returns the index after its closing quote. */
  const skipString = (i: number): number => {
    let k = i + 1;
    while (k < source.length) {
      const c = source[k];
      if (c === "\\") k += 2;
      else if (c === '"') return k + 1;
      else if (c === "\n") return k; // unterminated: HCL strings do not span lines
      else if ((c === "$" || c === "%") && source[k + 1] === "{") k = skipInterpolation(k + 2);
      else if ((c === "$" || c === "%") && source[k + 1] === c && source[k + 2] === "{") k += 3; // $${ is a literal
      else k++;
    }
    return k;
  };
  /** Skip a `${ ... }` body starting after its `{`; returns the index after its closing brace. */
  const skipInterpolation = (i: number): number => {
    let depth = 1;
    let k = i;
    while (k < source.length && depth > 0) {
      const c = source[k];
      if (c === '"') k = skipString(k);
      else {
        if (c === "{") depth++;
        else if (c === "}") depth--;
        k++;
      }
    }
    return k;
  };

  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "#" || (c === "/" && next === "/")) {
      let end = source.indexOf("\n", i);
      if (end < 0) end = source.length;
      blank(clean, i, end);
      blank(masked, i, end);
      i = end;
    } else if (c === "/" && next === "*") {
      let end = source.indexOf("*/", i + 2);
      end = end < 0 ? source.length : end + 2;
      blank(clean, i, end);
      blank(masked, i, end);
      i = end;
    } else if (c === '"') {
      const end = skipString(i);
      const closed = source[end - 1] === '"' && end - 1 > i;
      blank(masked, i + 1, closed ? end - 1 : end);
      i = end;
    } else if (c === "<" && next === "<") {
      heredoc.lastIndex = i;
      const m = heredoc.exec(source);
      if (!m) {
        i += 2;
        continue;
      }
      const bodyStart = i + m[0].length;
      const lines = source.slice(bodyStart).split("\n");
      let off = bodyStart;
      let end = source.length;
      for (const line of lines) {
        if (line.trim() === m[1]) {
          end = off + line.length;
          break;
        }
        off += line.length + 1;
      }
      blank(masked, bodyStart, end);
      i = end;
    } else {
      i++;
    }
  }
  return { clean: clean.join(""), masked: masked.join("") };
}

/** The brace depth before each offset of `masked` (index `masked.length` included). */
function depths(masked: string): Int32Array {
  const out = new Int32Array(masked.length + 1);
  let d = 0;
  for (let i = 0; i < masked.length; i++) {
    out[i] = d;
    if (masked[i] === "{") d++;
    else if (masked[i] === "}") d--;
  }
  out[masked.length] = d;
  return out;
}

/** Offset of the `}` closing the `{` at `open` in `masked`, or -1. */
export function closingBrace(masked: string, open: number): number {
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    if (masked[i] === "{") depth++;
    else if (masked[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

/**
 * The inner text (comments blanked, strings intact) of every `keyword { ... }`
 * block that sits at the top level of `source`, in order. A keyword inside a
 * comment, a string, or a deeper block is not a block of this body.
 */
export function topLevelBlocks(source: string, keyword: string): string[] {
  const { clean, masked } = scanHcl(source);
  const d = depths(masked);
  const re = new RegExp(`(?<![\\w-])${keyword}\\s*\\{`, "g");
  const out: string[] = [];
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    if (d[m.index] !== 0) continue;
    const open = m.index + m[0].length - 1;
    const close = closingBrace(masked, open);
    if (close < 0) break; // unbalanced, malformed HCL, not this function's problem to diagnose
    out.push(clean.slice(open + 1, close));
    re.lastIndex = close + 1;
  }
  return out;
}

/** A top-level `<key> = "..."` attribute's string value in a block body, or undefined. */
export function topLevelQuotedAttr(body: string, key: string): string | undefined {
  const { clean, masked } = scanHcl(body);
  const d = depths(masked);
  const re = new RegExp(`(?<![\\w-])${key}\\s*=\\s*"`, "g");
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    if (d[m.index] !== 0) continue;
    const start = m.index + m[0].length;
    const end = masked.indexOf('"', start);
    if (end < 0) return undefined;
    const value = clean.slice(start, end);
    return value === "" ? undefined : value;
  }
  return undefined;
}
