// How Copilot CLI reads the frontmatter of a .github/instructions or .claude/rules file, and which files its
// patterns match. Written from runs of Copilot CLI 1.0.129 (headless, macOS, 31 December 2026) against a
// scripted model: 134 hand-written cases and 1,000 random repos. Nothing here was run in VS Code or the
// cloud agent.
//
// What the runs showed:
// - The block opens with --- on line 1 (a BOM before it is fine) and closes at the next --- line. "..." does
//   not close it. Valid YAML is read as YAML: a quoted key, a folded value and a flow list with braces in it
//   all work. A block that isn't valid YAML is read line by line instead: only applyTo, paths and
//   excludeAgent at the start of a line count, with a space or tab after the colon, and the first one of each
//   wins. So `applyTo: **/*.ts` works without quotes, and a broken line elsewhere in the block changes
//   nothing. An indented key in such a block, a block that never closes or a blank line before the first ---
//   leaves no fields, and the whole file is sent at launch.
// - applyTo wins over paths, in both folders. No pattern, or one pattern that is **, **/* or *, means the file
//   is sent at launch. excludeAgent with cloud-agent or coding-agent drops the file.
// - Patterns are case-sensitive. One without a slash matches that file name at any depth. ./x is x, !x matches
//   every file x doesn't, and these match nothing: a leading /, a pattern that ends in / (except **/), one
//   with .. in it, one that starts with ~ or holds ${, and a [ with no ].

import type { Doc } from "../doc.js";
import { Budget, compileGlob, globMatches, patternList, type CompiledGlob } from "./glob.js";

type Key = "applyTo" | "paths" | "excludeAgent";
const KEYS: readonly Key[] = ["applyTo", "paths", "excludeAgent"];
/** Lines of a block looked at. A longer one is read as far as this. */
const MAX_LINES = 2_000;
/** Characters of one value looked at. */
const MAX_VALUE = 20_000;

const isFence = (s: string): boolean => {
  if (!s.startsWith("---")) return false;
  for (let i = 3; i < s.length; i++) if (s.charCodeAt(i) !== 32 && s.charCodeAt(i) !== 9) return false;
  return true;
};
const blank = (c: number): boolean => c === 32 || c === 9;
const unquote = (s: string): string => (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0] ? s.slice(1, -1) : s);

/** The value after "key:", or null when the line isn't that key. */
function valueOf(line: string, key: Key): string | null {
  if (!line.startsWith(key)) return null;
  let i = key.length;
  while (i < line.length && blank(line.charCodeAt(i))) i++;
  if (line[i] !== ":") return null;
  if (i + 1 === line.length) return "";
  if (!blank(line.charCodeAt(i + 1))) return null;
  let v = line.slice(i + 1, i + 1 + MAX_VALUE);
  // A comment: a # with a space or tab before it.
  for (let k = v.indexOf("#"); k >= 0; k = v.indexOf("#", k + 1)) {
    if (k > 0 && blank(v.charCodeAt(k - 1))) {
      v = v.slice(0, k);
      break;
    }
  }
  return v.trim();
}

export interface CopilotFields {
  /** False when there is no block Copilot CLI reads: no --- on line 1, or no closing ---. */
  block: boolean;
  /** 0-based line of the closing ---, or -1. */
  end: number;
  /** 1-based line of each key found. */
  lines: Partial<Record<Key, number>>;
  values: Partial<Record<Key, string[]>>;
}

/** The three fields Copilot CLI takes from a file's frontmatter, read the way it reads them. */
export function copilotFields(doc: Pick<Doc, "lines">): CopilotFields {
  const L = doc.lines;
  const out: CopilotFields = { block: false, end: -1, lines: {}, values: {} };
  if (L.count === 0) return out;
  let first = L.line(0);
  if (first.charCodeAt(0) === 0xfeff) first = first.slice(1);
  if (!isFence(first)) return out;
  let end = -1;
  const last = Math.min(L.count, MAX_LINES);
  for (let i = 1; i < last; i++) if (isFence(L.line(i))) { end = i; break; }
  if (end < 0) return out;
  out.block = true;
  out.end = end;
  for (let i = 1; i < end; i++) {
    const line = L.line(i);
    for (const key of KEYS) {
      if (out.values[key]) continue;
      const v = valueOf(line, key);
      if (v === null) continue;
      let items: string[];
      if (v === "") {
        items = [];
        for (let j = i + 1; j < end && items.length < 200; j++) {
          const next = L.line(j);
          if (!next || !(blank(next.charCodeAt(0)))) break;
          const t = next.trim();
          items.push(t.startsWith("- ") ? t.slice(2).trim() : t);
        }
      } else if (v.startsWith("[")) items = v.slice(1, v.endsWith("]") ? -1 : undefined).split(",", 200);
      else items = [v];
      out.lines[key] = i + 1;
      out.values[key] = items.map((x) => unquote(x.trim())).filter((x) => x !== "" && x !== "null" && x !== "~");
    }
  }
  return out;
}

export interface CopilotScope {
  /** excludeAgent names cloud-agent or coding-agent. */
  excluded: boolean;
  /** No pattern, or one that stands for every file: sent whole at launch. */
  always: boolean;
  /** The patterns that count, as written. */
  patterns: string[];
  /** The key they came from. */
  key: "applyTo" | "paths" | null;
  /** Copilot CLI got the patterns out of a block that isn't valid YAML. */
  lenient: boolean;
}

const EVERY = new Set(["**", "**/*", "*"]);
const yamlBroken = (d: Doc): boolean => d.frontmatter.problems.some((p) => p.rule === "frontmatter-yaml" || p.rule === "frontmatter-not-mapping" || p.rule === "frontmatter-too-large" || p.rule === "frontmatter-unclosed");

/** When Copilot CLI uses a .github/instructions or .claude/rules file. */
export function copilotScope(d: Doc): CopilotScope {
  const f = copilotFields(d);
  // Valid YAML that ends where Copilot CLI sees the block end is read as YAML. Anything else, line by line.
  const data = f.block && d.frontmatter.present && d.frontmatter.data && !yamlBroken(d) && d.frontmatter.endLine === f.end ? d.frontmatter.data : null;
  const read = (key: Key): string[] => {
    if (!data) return patternList(f.values[key] ?? []).filter((x) => !/^\d+$/.test(x));
    const v = Object.hasOwn(data, key) ? data[key] : undefined;
    return typeof v === "string" || Array.isArray(v) ? patternList(v) : [];
  };
  const excluded = read("excludeAgent").some((a) => a === "cloud-agent" || a === "coding-agent");
  const applyTo = read("applyTo");
  const paths = read("paths");
  const key = applyTo.length ? "applyTo" : paths.length ? "paths" : null;
  const patterns = key === "applyTo" ? applyTo : paths;
  // Several patterns that each mean every file ("**,**/*", ["**", "**"]) load at launch too.
  const always = !patterns.length || patterns.every((x) => EVERY.has(x));
  return { excluded, always, patterns, key, lenient: key !== null && data === null };
}

export interface CopilotGlob {
  negated: boolean;
  /** Matches no file at all, by its shape. */
  never: boolean;
  /** Matches every file, by its shape. */
  every: boolean;
  glob: CompiledGlob | null;
}

/** One pattern as Copilot CLI reads it, or null when asitis can't say (too long, a variable, a drive letter). */
export function compileCopilot(raw: string, rootOnly = false): CopilotGlob | null {
  let p = raw.trim();
  const negated = p.startsWith("!");
  if (negated) p = p.slice(1);
  if (p.startsWith("./")) p = p.slice(2);
  const fixed = (never: boolean): CopilotGlob => ({ negated, never, every: !never, glob: null });
  if (!p || p.startsWith("/") || p.startsWith("~") || p.includes("${") || /^[A-Za-z]:[\\/]/.test(p) || p.split("/").includes("..")) return fixed(true);
  if (p.endsWith("/")) return fixed(!/^(?:\*\*\/)+$/.test(p));
  // rootOnly: the reading in the vendors' docs, where a pattern with no slash is for the root folder.
  const c = compileGlob(p, rootOnly || p.includes("/") ? "root" : "any", true);
  if (c.ok) return { negated, never: false, every: false, glob: c.glob };
  return c.reason === "invalid bracket expression" ? fixed(true) : null;
}

/** Whether a file (relative to the Git root) matches any of the patterns. Null when the step budget ran out. */
export function copilotHit(globs: readonly CopilotGlob[], rel: string, budget: Budget): boolean | null {
  for (const g of globs) {
    const m = g.glob ? globMatches(g.glob, "", rel, budget) : g.every;
    if (m === null) return null;
    if (m !== g.negated) return true;
  }
  return false;
}

/** Whether a pattern has no slash, which the CLI matches at any depth and the vendors' docs put in the root folder. */
export const slashless = (raw: string): boolean => !raw.trim().replace(/^!/, "").replace(/^\.\//, "").includes("/");
