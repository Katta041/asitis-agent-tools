// The paths field of Claude Code's rules and skills, matched the way Claude Code matches it.
//
// From three tables of real sessions with 2.1.357 (macOS, claude -p, 28 December 2026): 172 paths values
// against 30 files, 36 more against 10, and 26 from other start folders. They're kept in test/data/claude-paths-2.1.357.json. All of them come out as:
// - a string is split at commas outside braces, a list item the same way, and {a,b} is expanded;
// - a trailing /** is dropped; a value with nothing left, or only **, holds nothing back;
// - the rest is read as .gitignore lines. So src/** is the line "src" and matches a src folder at any
//   depth, src/api/** is anchored by its slash, /src/** too, * reaches everything below the folder it
//   matches, case doesn't count, a later ! line takes files out again unless their folder is matched,
//   and ./src/** or ../src/** can't match anything.
// A rule's patterns are relative to the folder that holds .claude, and only a file in the start folder or
// below it brings the rule in. A skill's are relative to the start folder.
//
// Cursor, Copilot and Kiro have rules of their own: glob.ts.

import { Budget, OUT, segMatch, tokens, type Tok } from "./glob.js";

const MAX_PATTERNS = 200;
const MAX_CHARS = 512;
const MAX_LINES = 1000;

interface Line {
  /** The pattern it came from, as written. */
  source: string;
  negated: boolean;
  /** Ends in a slash: folders only. */
  folder: boolean;
  /** null is a ** on its own. */
  segs: Array<Tok[] | null>;
  /** Literal folder names it starts with, lower case; empty for a line that matches at any depth. */
  prefix: string[];
  /** A name it needs somewhere, for a line that matches at any depth. */
  names: string[];
}

export interface ClaudePaths {
  /** The patterns as written. */
  written: string[];
  lines: Line[];
  /** Nothing is held back: no paths, or only **. */
  all: boolean;
  /** Patterns the tables don't settle. */
  unsure: string[];
  /** Patterns that can't match any file, with the reason and what to write instead when that's certain. */
  dead: Array<{ pattern: string; why: "dot" | "parent" | "empty-segment"; fix: string | null }>;
}

/** Splits at commas outside braces. Quotes inside the value are part of the pattern. */
function split(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === "," && depth === 0) { out.push(s.slice(from, i)); from = i + 1; }
  }
  out.push(s.slice(from));
  return out.map((x) => x.trim()).filter((x) => x !== "");
}

/** The patterns in a paths value, as written. */
export function claudePatterns(v: unknown): string[] {
  const items = typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return items.flatMap(split);
}

/** {a,b} written out, nested ones too. Null for empty or unbalanced braces, and past the cap. */
function expand(p: string): string[] | null {
  const open = p.indexOf("{");
  if (open < 0) return p.includes("}") ? null : [p];
  let depth = 0;
  let end = -1;
  for (let i = open; i < p.length && end < 0; i++) {
    if (p[i] === "{") depth++;
    else if (p[i] === "}" && --depth === 0) end = i;
  }
  const inner = end < 0 ? "" : p.slice(open + 1, end);
  if (inner === "" || p.slice(0, open).includes("}")) return null;
  const out: string[] = [];
  for (const part of split(inner)) {
    const more = expand(p.slice(0, open) + part + p.slice(end + 1));
    if (!more || out.length + more.length > MAX_LINES) return null;
    out.push(...more);
  }
  return out;
}

const literal = (t: Tok[] | null): string | null => (t && t.length && t.every((x) => x.t === "lit") ? t.map((x) => (x as { c: string }).c).join("") : null);

function compile(written: readonly string[]): ClaudePaths {
  const out: ClaudePaths = { written: [...written], lines: [], all: false, unsure: [], dead: [] };
  let kept = 0;
  let stars = 0;
  for (const source of written.slice(0, MAX_PATTERNS)) {
    const forms = source.length > MAX_CHARS ? null : expand(source);
    if (!forms) { out.unsure.push(source); kept++; continue; }
    let dead: ClaudePaths["dead"][number]["why"] | null = null;
    let live = false;
    for (const form of forms) {
      let p = form.endsWith("/**") ? form.slice(0, -3) : form;
      if (p === "") continue;
      kept++;
      if (p === "**") stars++;
      if (p.startsWith("#")) continue; // a comment line
      const negated = p.startsWith("!");
      if (negated) p = p.slice(1);
      if (p === "") { out.unsure.push(source); live = true; continue; }
      // Odd escapes and brackets: gitignore readers disagree with each other about them.
      const plain = p.replace(/\\[#! [\]]/g, "x").replace(/\[[!^]?[\w.-]+\]/g, "x");
      if (/[\\[\]]|\*\*\/\*\*|\/\\[#!]/.test(plain) || p.startsWith("!") || (negated && /\*{3}|\*\*\/$|^\/\*+(?:\/|$)/.test(p))) { out.unsure.push(source); live = true; continue; }
      let folder = p.endsWith("/");
      if (folder) p = p.slice(0, -1);
      const anchored = p.includes("/");
      if (p.startsWith("/")) p = p.slice(1);
      const raw = p.split("/");
      const bad = raw.includes("..") ? "parent" : raw.includes(".") ? "dot" : raw.includes("") ? "empty-segment" : null;
      if (bad) { if (!negated) dead ??= bad; continue; }
      if (!negated) live = true;
      const segs: Array<Tok[] | null> = [];
      let unsure = false;
      for (const r of raw) {
        if (r === "**") { if (segs.at(-1) !== null || !segs.length) segs.push(null); continue; }
        const t = tokens(r);
        if (!t) { unsure = true; break; }
        // [!b] and [^b] aren't negated: they match b, or the mark itself.
        for (const x of t) if (x.t === "class" && x.neg) { const mark = r.includes("[^") ? "^" : "!"; x.neg = false; x.items.push([mark, mark]); }
        segs.push(t);
      }
      if (unsure) { out.unsure.push(source); continue; }
      if (!negated && segs.length > 1 && segs.at(-1) === null) folder = false; // src/**/ takes files in src too
      const names = segs.map(literal).filter((x): x is string => x !== null);
      const prefix: string[] = [];
      if (anchored) for (const s of segs) { const l = literal(s); if (l === null) break; prefix.push(l); }
      else if (segs[0] !== null) segs.unshift(null);
      out.lines.push({ source, negated, folder, segs, prefix, names });
    }
    if (dead && !live) out.dead.push({ pattern: source, why: dead, fix: dead === "dot" && source.startsWith("./") && !/(?:^|[/{,])\.\.?(?:\/|$)|\/\//.test(source.slice(2)) && source.length > 2 ? `/${source.slice(2)}` : null });
  }
  if (written.length > MAX_PATTERNS) out.unsure.push(...written.slice(MAX_PATTERNS));
  out.all = kept === stars;
  return out;
}

const compiled = new Map<string, ClaudePaths>();

export function claudePaths(written: readonly string[]): ClaudePaths {
  const key = JSON.stringify(written);
  let c = compiled.get(key);
  if (!c) {
    if (compiled.size > 500) compiled.clear();
    compiled.set(key, (c = compile(written)));
  }
  return c;
}

/** One line against path parts from the base. A ** at the end needs something to match, one before a name doesn't. */
function lineMatches(l: Line, parts: readonly string[], n: number, budget: Budget): boolean {
  const { segs } = l;
  if (!segs.includes(null) && segs.length !== n) return false;
  let si = 0;
  let pi = 0;
  let starS = -1;
  let starP = 0;
  while (pi < n) {
    if (--budget.left < 0) throw OUT;
    const s = segs[si];
    if (s === null) {
      if (si === segs.length - 1) return true;
      starS = si++;
      starP = pi;
      continue;
    }
    if (s !== undefined && segMatch(s, parts[pi]!, budget)) { si++; pi++; continue; }
    if (starS >= 0) { si = starS + 1; pi = ++starP; continue; }
    return false;
  }
  return si === segs.length;
}

/** Whether the lines take in the file at these parts: folder by folder from the top, the last line that fits deciding each. */
function takes(lines: readonly Line[], parts: readonly string[], budget: Budget, folderOnly = false, from = 1): boolean {
  for (let n = from; n <= parts.length; n++) {
    const isFolder = folderOnly || n < parts.length;
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i]!;
      if (l.folder && !isFolder) continue;
      if (!lineMatches(l, parts, n, budget)) continue;
      if (!l.negated) return true;
      break;
    }
  }
  return false;
}

/** Whether a file, relative to the base, matches. Null when the step budget ran out. */
export function claudeMatches(c: ClaudePaths, rel: string, budget: Budget): boolean | null {
  try {
    return takes(c.lines, rel.toLowerCase().split("/"), budget);
  } catch (e) {
    if (e === OUT) return null;
    throw e;
  }
}

/** claudeMatches for a long list of names: what each folder came to is kept, so files side by side don't redo it. */
export function claudeMatcher(c: ClaudePaths): (rel: string, budget: Budget) => boolean | null {
  const folders = new Map<string, boolean>();
  const folder = (dir: string, budget: Budget): boolean => {
    let v = folders.get(dir);
    if (v === undefined) {
      const at = dir.lastIndexOf("/");
      const parts = dir.split("/");
      v = (at > 0 && folder(dir.slice(0, at), budget)) || takes(c.lines, parts, budget, true, parts.length);
      folders.set(dir, v);
    }
    return v;
  };
  return (rel, budget) => {
    const p = rel.toLowerCase();
    const at = p.lastIndexOf("/");
    try {
      if (at > 0 && folder(p.slice(0, at), budget)) return true;
      const parts = p.split("/");
      return takes(c.lines, parts, budget, false, parts.length);
    } catch (e) {
      if (e === OUT) return null;
      throw e;
    }
  };
}

/** Whether files in a folder the walk skipped (node_modules, dist) could match: a line names it, or points into it. */
export function reachesInto(c: ClaudePaths, folder: string, budget: Budget): boolean {
  const parts = folder.toLowerCase().split("/");
  try {
    if (takes(c.lines, parts, budget, true)) return true;
  } catch { return true; }
  return c.lines.some((l) => !l.negated && (l.prefix.length ? parts.every((p, i) => i >= l.prefix.length || p === l.prefix[i]) : l.names.includes(parts[parts.length - 1]!)));
}

/** Why a pattern can't match any file, and what to write when that's certain. No final period. */
export function deadWords(d: ClaudePaths["dead"][number]): string {
  const p = JSON.stringify(d.pattern.slice(0, 120));
  const why = d.why === "dot" ? "a ./ in it" : d.why === "parent" ? "a .. in it" : "an empty folder name in it";
  return `${p} can't match any file, because of ${why}${d.fix ? `. Write ${JSON.stringify(d.fix)} instead` : ""}`;
}
