// Tolerant readers for the config files asitis sends looks at.
//
// JSONC: Cursor and VS Code config files allow comments and trailing commas, and a scanner that
// throws on them is no use to anyone. TOML: a small reader for ~/.codex/config.toml. It handles
// what that file uses: [tables], [dotted.tables], strings, booleans, numbers, flat arrays and
// one-line inline tables. Anything else is skipped, not guessed at.
//
// Both are single forward passes over the text.

export type Obj = Record<string, unknown>;

export function parseJsonc(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // fall through to the slow path
  }
  let out = "";
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      // keep newlines so line numbers stay right
      const chunk = text.slice(i, end === -1 ? text.length : end + 2);
      out += chunk.replace(/[^\n]/g, "");
      i += chunk.length;
      continue;
    }
    out += ch;
    i += 1;
  }
  out = out.replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(out);
}

/** Line number (1-based) of the first place `needle` shows up at or after `from`, or 1. */
export function lineOf(text: string, needle: string, from = 0): number {
  if (!needle) return 1;
  const idx = text.indexOf(needle, from);
  if (idx === -1) return 1;
  let line = 1;
  for (let i = 0; i < idx; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

function parseValue(raw: string): unknown {
  const v = raw.trim();
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^[+-]?\d+(\.\d+)?$/.test(v)) return Number(v);
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    const inner = v.slice(1, -1);
    return v[0] === '"' ? inner.replace(/\\(["\\])/g, "$1") : inner;
  }
  if (v.startsWith("[") && v.endsWith("]")) {
    return splitTop(v.slice(1, -1))
      .map(parseValue)
      .filter((x) => x !== undefined);
  }
  if (v.startsWith("{") && v.endsWith("}")) {
    const obj: Obj = {};
    for (const part of splitTop(v.slice(1, -1))) {
      const eq = part.indexOf("=");
      if (eq === -1) continue;
      obj[unquoteKey(part.slice(0, eq))] = parseValue(part.slice(eq + 1));
    }
    return obj;
  }
  return undefined;
}

function unquoteKey(k: string): string {
  return k.trim().replace(/^["']|["']$/g, "");
}

function splitTop(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = "";
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!;
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote === '"') {
        cur += s[i + 1] ?? "";
        i += 1;
      } else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    if (ch === "[" || ch === "{") depth += 1;
    if (ch === "]" || ch === "}") depth -= 1;
    if (ch === "," && depth === 0) {
      if (cur.trim()) parts.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

function splitKey(key: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (const ch of key) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ".") {
      parts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  parts.push(cur.trim());
  return parts.filter(Boolean);
}

function stripComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quote) {
      if (ch === "\\" && quote === '"') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#") return line.slice(0, i);
  }
  return line;
}

/** Keys that would reach Object.prototype if assigned; a config file has no business using them. */
const BAD_KEY = new Set(["__proto__", "constructor", "prototype"]);

function child(target: Obj, part: string): Obj {
  const cur = target[part];
  if (typeof cur === "object" && cur !== null && !Array.isArray(cur)) return cur as Obj;
  const fresh: Obj = {};
  target[part] = fresh;
  return fresh;
}

export function parseToml(text: string): Obj {
  const root: Obj = {};
  let table = root;
  const lines = text.split(/\r?\n/);
  for (let n = 0; n < lines.length; n += 1) {
    const line = stripComment(lines[n]!).trim();
    if (!line) continue;
    const header = /^\[\[?([^\]]+)\]\]?$/.exec(line);
    if (header) {
      table = root;
      for (const part of splitKey(header[1]!)) {
        if (BAD_KEY.has(part)) break;
        table = child(table, part);
      }
      continue;
    }
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    let rawValue = line.slice(eq + 1).trim();
    // multi-line arrays: keep reading until the brackets balance
    if (rawValue.startsWith("[") && !rawValue.endsWith("]")) {
      while (n + 1 < lines.length && !rawValue.endsWith("]")) {
        n += 1;
        rawValue += " " + stripComment(lines[n]!).trim();
      }
    }
    const value = parseValue(rawValue);
    if (value === undefined) continue;
    const keyParts = splitKey(line.slice(0, eq));
    if (!keyParts.length || keyParts.some((k) => BAD_KEY.has(k))) continue;
    let target = table;
    for (const part of keyParts.slice(0, -1)) target = child(target, part);
    target[keyParts[keyParts.length - 1]!] = value;
  }
  return root;
}
