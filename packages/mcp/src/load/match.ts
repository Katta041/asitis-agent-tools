// Counts the files in the tree that a rule's path patterns match, from the walk's name list.

import { Budget, compileGlob, globMatches, type CompiledGlob, type Slashless } from "./glob.js";
import { claudeMatcher, claudePaths, lineCount, reachesInto } from "./claude-paths.js";
import type { LoadContext } from "./context.js";
import { compileCopilot, copilotHit, type CopilotGlob } from "./copilot-fields.js";

/** Matching steps one rule may spend; past it the count is unknown. */
const STEPS_PER_RULE = 20_000_000;
/** And all rules of one run together: rule files are cheap to add, and each one is tried on every file. */
const STEPS_PER_RUN = 100_000_000;
/** Pattern lines one run compiles. */
const LINES_PER_RUN = 50_000;

interface Allowance { steps: number; lines: number }
const allowances = new WeakMap<object, Allowance>();
/** Keyed by the file list, which every check and tool of one run shares. */
function allowance(ctx: NameSource): Allowance {
  let a = allowances.get(ctx.walk);
  if (!a) allowances.set(ctx.walk, (a = { steps: STEPS_PER_RUN, lines: LINES_PER_RUN }));
  return a;
}

/** Whether this run has given up on some rules, for the note that says so. */
export const ranOut = (ctx: NameSource): boolean => { const a = allowances.get(ctx.walk); return !!a && (a.steps <= 0 || a.lines <= 0); };

export interface MatchCount {
  /** Files that match now, or null when we cannot tell (incomplete listing, step budget, no pattern we can read). */
  count: number | null;
  /** Patterns we could compile. */
  compiled: CompiledGlob[];
  /** Patterns we could not read (negations, absolute paths, invalid brackets), as written. */
  unreadable: string[];
  /** True when every file that could match was listed: the walk was complete and no pattern reaches into a folder the walk skips. */
  complete: boolean;
}

/** What countMatches needs from the walk: the name list (null when incomplete) and the folders it did not enter. */
export type NameSource = Pick<LoadContext, "names" | "walk" | "launchOnly">;

/**
 * Files matching any pattern, with patterns taken relative to any of the bases. Several bases when the
 * vendor docs do not say which folder a nested rule's patterns are relative to: a match from either
 * counts, so "matches nothing" is only said when no reading matches.
 *
 * `slashless` "root" is how Cursor and Copilot read "*.ts" by their docs. Lint warns on
 * "any", and says in a note when only "root" finds nothing (checks/nested.ts).
 */
export function countMatches(ctx: NameSource, patterns: readonly string[], baseOrBases: string | readonly string[], slashless: Slashless = "any"): MatchCount {
  const bases = [...new Set(typeof baseOrBases === "string" ? [baseOrBases] : baseOrBases)];
  // Every path to one rule file, and every tool, asks the same question.
  let seen = counted.get(ctx);
  if (!seen) counted.set(ctx, (seen = new Map()));
  const key = JSON.stringify([patterns, bases, slashless]);
  let out = seen.get(key);
  if (!out) seen.set(key, (out = count(ctx, patterns, bases, slashless)));
  return out;
}

const counted = new WeakMap<NameSource, Map<string, MatchCount>>();

function count(ctx: NameSource, patterns: readonly string[], bases: readonly string[], slashless: Slashless): MatchCount {
  const compiled: CompiledGlob[] = [];
  const unreadable: string[] = [];
  for (const p of patterns) {
    const c = compileGlob(p, slashless);
    if (c.ok) compiled.push(c.glob);
    else unreadable.push(p);
  }
  const names = ctx.names;
  if (ctx.launchOnly || !names || !compiled.length) return { count: null, compiled, unreadable, complete: false };
  // A pattern that points into node_modules, dist, build or another folder the walk does not enter
  // may match files we never listed.
  const skipped = ctx.walk.skippedDirs ?? [];
  let complete = true;
  for (const g of compiled) for (const base of bases) {
    const lowerBase = base.toLowerCase();
    const fromRoot = lowerBase ? (g.prefix ? `${lowerBase}/${g.prefix}` : lowerBase) : g.prefix;
    // A pattern with no literal folders ("**/*.ts") is not held up by node_modules somewhere: a rule
    // whose only matches live in dependencies or build output is worth hearing about anyway.
    if (!g.prefix) continue;
    for (const s of skipped) {
      const sl = s.toLowerCase();
      // The skipped folder is inside the pattern's reach (prefix above it) or the prefix is inside it.
      if (sl === fromRoot || sl.startsWith(`${fromRoot}/`) || fromRoot.startsWith(`${sl}/`)) { complete = false; break; }
    }
    if (!complete) break;
  }
  const run = allowance(ctx);
  if (run.steps <= 0) return { count: null, compiled, unreadable, complete: false };
  const start = Math.min(STEPS_PER_RULE, run.steps);
  const budget = new Budget(start);
  const done = (m: MatchCount): MatchCount => { run.steps -= start - Math.max(budget.left, 0); return m; };
  let hits = 0;
  for (const n of names) {
    let hit = false;
    for (const g of compiled) {
      for (const base of bases) {
        const m = globMatches(g, base, n, budget);
        if (m === null) return done({ count: null, compiled, unreadable, complete: false });
        if (m) { hit = true; break; }
      }
      if (hit) break;
    }
    if (hit) hits++;
  }
  return done({ count: hits, compiled, unreadable, complete });
}

export interface ClaudeCount {
  /** Files that match now, or null when it can't be told. */
  count: number | null;
  /** True when no file that could match was left out, so a count of 0 means none. */
  complete: boolean;
  /** asitis stopped at one of its own limits before it had an answer. */
  gaveUp?: boolean;
}

/**
 * Files a Claude Code paths value matches: patterns relative to `base` (the folder that holds .claude, or
 * the start folder for a skill), and only files in the start folder or below it.
 *
 * `alone` is for a question about this one rule: it doesn't draw on what other rules have used up.
 */
export function countClaude(ctx: NameSource, patterns: readonly string[], base: string, start: string, alone = false): ClaudeCount {
  let seen = countedClaude.get(ctx);
  if (!seen) countedClaude.set(ctx, (seen = new Map()));
  const key = JSON.stringify([patterns, base, start]);
  let out = seen.get(key);
  if (!out || (alone && out.gaveUp)) seen.set(key, (out = countPaths(ctx, patterns, base, start, alone ? { steps: STEPS_PER_RULE, lines: Infinity } : allowance(ctx))));
  return out;
}

const countedClaude = new WeakMap<NameSource, Map<string, ClaudeCount>>();

function countPaths(ctx: NameSource, patterns: readonly string[], base: string, start: string, run: Allowance): ClaudeCount {
  if (ctx.launchOnly || !ctx.names) return { count: null, complete: false };
  if (run.steps <= 0 || (run.lines -= lineCount(patterns)) <= 0) return { count: null, complete: false, gaveUp: true };
  const c = claudePaths(patterns);
  if (c.tooBig) return { count: null, complete: false, gaveUp: true };
  const inside = (f: string, d: string): boolean => d === "" || f.startsWith(`${d}/`);
  const steps = Math.min(STEPS_PER_RULE, run.steps);
  const budget = new Budget(steps);
  const spend = (out: ClaudeCount): ClaudeCount => { run.steps -= steps - Math.max(budget.left, 0); return out; };
  const at = base ? base.length + 1 : 0;
  let complete = !c.unsure.length;
  // node_modules, dist and the like: a pattern that names one, or reaches into it, may match files nobody listed.
  for (const s of ctx.walk.skippedDirs ?? []) {
    if (!complete) break;
    if (!inside(s, start) && !inside(start, s)) continue;
    if (inside(base, s) || (inside(s, base) && reachesInto(c, s.slice(at), budget))) complete = false;
  }
  let count = 0;
  const matches = claudeMatcher(c);
  for (const n of ctx.names) {
    if (!inside(n, base) || !inside(n, start)) continue;
    const m = matches(n.slice(at), budget);
    if (m === null) return spend({ count: null, complete: false, gaveUp: true });
    if (m) count++;
  }
  // With a pattern asitis can't read, what the others match is only part of it.
  return spend({ count: c.unsure.length ? null : count, complete });
}

/**
 * Files Copilot CLI's patterns match (copilot-fields.ts): patterns count from the Git root `top`, and only
 * files in `under` (the folder that holds the rule's .github or .claude) are asked about. `rootOnly` is the
 * reading in GitHub's and VS Code's docs, which weren't tested: a pattern with no slash is for the root folder.
 */
export function countCopilot(ctx: NameSource, patterns: readonly string[], top: string, under: string, rootOnly = false): MatchCount {
  let seen = countedCopilot.get(ctx);
  if (!seen) countedCopilot.set(ctx, (seen = new Map()));
  const key = JSON.stringify([patterns, top, under, rootOnly]);
  let out = seen.get(key);
  if (!out) seen.set(key, (out = copilotCount(ctx, patterns, top, under, rootOnly)));
  return out;
}

const countedCopilot = new WeakMap<NameSource, Map<string, MatchCount>>();

function copilotCount(ctx: NameSource, patterns: readonly string[], top: string, under: string, rootOnly: boolean): MatchCount {
  const globs: CopilotGlob[] = [];
  const unreadable: string[] = [];
  for (const p of patterns) {
    const g = compileCopilot(p, rootOnly);
    if (g) globs.push(g);
    else unreadable.push(p);
  }
  const compiled = globs.flatMap((g) => (g.glob ? [g.glob] : []));
  const names = ctx.names;
  const run = allowance(ctx);
  if (ctx.launchOnly || !names || unreadable.length || run.steps <= 0) return { count: null, compiled, unreadable, complete: false };
  const inside = (f: string, d: string): boolean => d === "" || f.startsWith(`${d}/`);
  const at = top ? top.length + 1 : 0;
  // node_modules, dist and the like are not listed: a pattern that could reach into one may match more.
  let complete = true;
  // As in count(): a pattern with no literal folder in it is not held up by a node_modules somewhere.
  for (const s of ctx.walk.skippedDirs ?? []) {
    if (!inside(s, top)) continue;
    const rel = s.slice(at);
    for (const g of globs) {
      const pre = g.glob?.prefix;
      if (pre && (rel === pre || rel.startsWith(`${pre}/`) || pre.startsWith(`${rel}/`))) complete = false;
    }
  }
  const start = Math.min(STEPS_PER_RULE, run.steps);
  const budget = new Budget(start);
  const done = (m: MatchCount): MatchCount => { run.steps -= start - Math.max(budget.left, 0); return m; };
  let hits = 0;
  for (const n of names) {
    if (!inside(n, top) || !inside(n, under)) continue;
    const m = copilotHit(globs, n.slice(at), budget);
    if (m === null) return done({ count: null, compiled, unreadable, complete: false });
    if (m) hits++;
  }
  return done({ count: hits, compiled, unreadable, complete });
}
