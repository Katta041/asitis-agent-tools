// Counts the files in the tree that a rule's path patterns match, from the walk's name list.

import { Budget, compileGlob, globMatches, type CompiledGlob } from "./glob.js";
import { claudeMatcher, claudePaths, reachesInto } from "./claude-paths.js";
import type { LoadContext } from "./context.js";

/** Matching steps one rule may spend; past it the count is unknown. */
const STEPS_PER_RULE = 2_000_000;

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
 */
export function countMatches(ctx: NameSource, patterns: readonly string[], baseOrBases: string | readonly string[]): MatchCount {
  const bases = [...new Set(typeof baseOrBases === "string" ? [baseOrBases] : baseOrBases)];
  // Every path to one rule file, and every tool, asks the same question.
  let seen = counted.get(ctx);
  if (!seen) counted.set(ctx, (seen = new Map()));
  const key = JSON.stringify([patterns, bases]);
  let out = seen.get(key);
  if (!out) seen.set(key, (out = count(ctx, patterns, bases)));
  return out;
}

const counted = new WeakMap<NameSource, Map<string, MatchCount>>();

function count(ctx: NameSource, patterns: readonly string[], bases: readonly string[]): MatchCount {
  const compiled: CompiledGlob[] = [];
  const unreadable: string[] = [];
  for (const p of patterns) {
    const c = compileGlob(p);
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
  const budget = new Budget(STEPS_PER_RULE);
  let hits = 0;
  for (const n of names) {
    let hit = false;
    for (const g of compiled) {
      for (const base of bases) {
        const m = globMatches(g, base, n, budget);
        if (m === null) return { count: null, compiled, unreadable, complete: false };
        if (m) { hit = true; break; }
      }
      if (hit) break;
    }
    if (hit) hits++;
  }
  return { count: hits, compiled, unreadable, complete };
}

export interface ClaudeCount {
  /** Files that match now, or null when it can't be told. */
  count: number | null;
  /** True when no file that could match was left out, so a count of 0 means none. */
  complete: boolean;
}

/**
 * Files a Claude Code paths value matches: patterns relative to `base` (the folder that holds .claude, or
 * the start folder for a skill), and only files in the start folder or below it.
 */
export function countClaude(ctx: NameSource, patterns: readonly string[], base: string, start: string): ClaudeCount {
  let seen = countedClaude.get(ctx);
  if (!seen) countedClaude.set(ctx, (seen = new Map()));
  const key = JSON.stringify([patterns, base, start]);
  let out = seen.get(key);
  if (!out) seen.set(key, (out = countPaths(ctx, patterns, base, start)));
  return out;
}

const countedClaude = new WeakMap<NameSource, Map<string, ClaudeCount>>();

function countPaths(ctx: NameSource, patterns: readonly string[], base: string, start: string): ClaudeCount {
  const c = claudePaths(patterns);
  if (ctx.launchOnly || !ctx.names) return { count: null, complete: false };
  const inside = (f: string, d: string): boolean => d === "" || f.startsWith(`${d}/`);
  const budget = new Budget(STEPS_PER_RULE);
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
    if (m === null) return { count: null, complete: false };
    if (m) count++;
  }
  // With a pattern asitis can't read, what the others match is only part of it.
  return { count: c.unsure.length ? null : count, complete };
}
