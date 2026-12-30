// The paths field of Claude Code's rules and skills, matched the way Claude Code matches it.
//
// From three tables of real sessions with 2.1.357 (macOS, claude -p, 28 December 2026): 172 paths values
// against 30 files, 36 more against 10, and 26 from other start folders. They're kept in test/data/claude-paths-2.1.357.json. All of them come out as:
// - a string is split at commas outside braces, a list item the same way, and {a,b} is expanded;
// - a trailing /** is dropped; a value with nothing left, or only **, holds nothing back;
// - braces share 1,000 patterns; one that goes past that is used as written and matches nothing;
// - the rest is read as .gitignore lines. So src/** is the line "src" and matches a src folder at any
//   depth, src/api/** is anchored by its slash, /src/** too, * reaches everything below the folder it
//   matches, case doesn't count, a later ! line takes files out again unless their folder is matched,
//   and ./src/** or ../src/** can't match anything.
// A rule's patterns are relative to the folder that holds .claude, and only a file in the start folder or
// below it brings the rule in. A skill's are relative to the start folder.
//
// Cursor, Copilot and Kiro have rules of their own: glob.ts.

import { Budget, OUT, segMatch, tokens, type Tok } from "./glob.js";

/** Claude Code's own limit (memory docs): patterns a rule's braces may expand to, all of them together. One past it is used with its braces as they are, and matches nothing. */
const MAX_EXPANDED = 1000;
/** Ours. The docs also name 4 MiB of expanded text; the runs don't settle how it's counted, so asitis stops well before it. */
const MAX_PATTERNS = 2000;
const MAX_CHARS = 1000;
const MAX_TEXT = 256 * 1024;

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
  dead: Array<{ pattern: string; why: "dot" | "parent" | "empty-segment" | "budget"; fix: string | null }>;
  /** Too long for asitis to work out (its own limits, not Claude Code's). The patterns are in unsure too. */
  tooBig: boolean;
}

/** Splits at commas outside braces, blank parts included. Quotes inside the value are part of the pattern. */
function parts(s: string): string[] {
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
  return out.map((x) => x.trim());
}

const split = (s: string): string[] => parts(s).filter((x) => x !== "");

/** The patterns in a paths value, as written. */
export function claudePatterns(v: unknown): string[] {
  const items = typeof v === "string" ? [v] : Array.isArray(v) ? v.flat(4).filter((x): x is string => typeof x === "string") : [];
  return items.flatMap(split);
}

/** Where the first brace group is and what's in it. Null for empty or unbalanced braces. */
function group(p: string): { open: number; end: number; inner: string } | null {
  const open = p.indexOf("{");
  let depth = 0;
  for (let i = open; i < p.length; i++) {
    if (p[i] === "{") depth++;
    else if (p[i] === "}" && --depth === 0) return i === open + 1 || p.slice(0, open).includes("}") ? null : { open, end: i, inner: p.slice(open + 1, i) };
  }
  return null;
}

/** How many patterns the braces expand to and their length in all, without writing them out; null for braces expand can't read. n is Infinity past `cap`. */
function expansions(p: string, cap: number, deep = 0): { n: number; chars: number } | null {
  if (!p.includes("{")) return p.includes("}") ? null : { n: 1, chars: p.length };
  const g = group(p);
  if (!g || deep > MAX_NESTED) return null;
  const rest = expansions(p.slice(g.end + 1), cap, deep + 1);
  if (rest === null) return null;
  let n = 0;
  let chars = 0;
  for (const part of parts(g.inner)) {
    const x = expansions(part, cap, deep + 1);
    if (x === null) return null;
    n += x.n;
    chars += x.chars;
    if (n * rest.n > cap) return { n: Infinity, chars: Infinity };
  }
  return { n: n * rest.n, chars: (g.open * n + chars) * rest.n + rest.chars * n };
}
const MAX_NESTED = 100;

/** {a,b} written out, nested ones too. Blanks around a part go; an empty part stays: src/{a,}.ts takes src/.ts. */
function expand(p: string): string[] {
  const g = p.includes("{") ? group(p) : null;
  if (!g) return [p];
  const tails = expand(p.slice(g.end + 1));
  const head = p.slice(0, g.open);
  return parts(g.inner).flatMap(expand).flatMap((x) => tails.map((t) => head + x + t));
}

const literal = (t: Tok[] | null): string | null => (t && t.length && t.every((x) => x.t === "lit") ? t.map((x) => (x as { c: string }).c).join("") : null);

function compile(written: readonly string[]): ClaudePaths {
  const out: ClaudePaths = { written: [...written], lines: [], all: false, unsure: [], dead: [], tooBig: false };
  let kept = 0;
  let expanded = 0;
  let size = 0;
  let stars = 0;
  for (const source of written.slice(0, MAX_PATTERNS)) {
    if (source.length > MAX_CHARS && !/[{}*?[\]\\!#]/.test(source.endsWith("/**") ? source.slice(0, -3) : source)) {
      // A long plain path: nothing in it to work out, and no file system has a name that long.
      if (source.length > 4096) { kept++; continue; }
    } else if (source.length > MAX_CHARS * 50) { out.unsure.push(source); out.tooBig = true; kept++; continue; }
    const e = expansions(source, MAX_EXPANDED);
    if (e === null) { out.unsure.push(source); kept++; continue; }
    const braces = source.includes("{");
    if (braces && expanded + e.n > MAX_EXPANDED) { out.dead.push({ pattern: source, why: "budget", fix: null }); kept++; continue; }
    if ((size += e.chars) > MAX_TEXT) { out.unsure.push(source); out.tooBig = true; kept++; continue; }
    if (braces) expanded += e.n;
    const forms = expand(source);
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
  if (written.length > MAX_PATTERNS) { out.unsure.push(...written.slice(MAX_PATTERNS)); out.tooBig = true; }
  out.all = kept === stars;
  return out;
}

/** Compiled values, kept while they're small in total: a repo can hold thousands of rules. */
const compiled = new Map<string, ClaudePaths>();
const KEEP_LINES = 20_000;
let kept = 0;

export function claudePaths(written: readonly string[]): ClaudePaths {
  const key = JSON.stringify(written);
  let c = compiled.get(key);
  if (!c) {
    c = compile(written);
    if ((kept += c.lines.length + 1) > KEEP_LINES) { compiled.clear(); kept = c.lines.length + 1; }
    compiled.set(key, c);
  }
  return c;
}

/** Whether these patterns hold nothing back, without compiling the rest: none, or only **. */
export function holdsNothing(written: readonly string[]): boolean {
  for (const p of written) if (!/^(?:\/?\*\*(?:\/\*\*)?|\{[*/,{}\s]*\}(?:\/\*\*)?)$/.test(p)) return false;
  return claudePaths(written).all;
}

/** What compiling and matching these patterns costs at most in lines; for a run's allowance. */
export function lineCount(written: readonly string[]): number {
  let n = 0;
  for (const p of written) n += p.includes("{") ? Math.min(expansions(p, MAX_EXPANDED)?.n ?? 1, MAX_EXPANDED) : 1;
  return Math.min(n, MAX_EXPANDED + written.length);
}

/** One line against path parts from the base. A ** at the end needs something to match, one before a name doesn't. */
function lineMatches(l: Line, parts: readonly string[], n: number, budget: Budget): boolean {
  const { segs } = l;
  if (!segs.includes(null) && segs.length !== n) return false;
  // **/*.md and src/**'s own shape, **/src: only the last names count, so a deep tree costs nothing extra.
  const k = segs.length - 1;
  if (k > 0 && segs[0] === null && segs.lastIndexOf(null) === 0) {
    if (n < k) return false;
    for (let i = k; i > 0; i--) {
      if (--budget.left < 0) throw OUT;
      if (!segMatch(segs[i]!, parts[n - k + i - 1]!, budget)) return false;
    }
    return true;
  }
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
      if (l.prefix.length && l.prefix[0] !== parts[0]) { if (--budget.left < 0) throw OUT; continue; }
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
  if (d.why === "budget") return `${p} can't match any file: its braces take this list past 1,000 patterns, and past that Claude Code reads the braces as plain characters. Use fewer alternatives or a *`;
  const why = d.why === "dot" ? "a ./ in it" : d.why === "parent" ? "a .. in it" : "an empty folder name in it";
  return `${p} can't match any file, because of ${why}${d.fix ? `. Write ${JSON.stringify(d.fix)} instead` : ""}`;
}
