// find_steering_files: walks the allowed folders. Symlinks are followed only when they resolve
// inside a root (CLAUDE.md -> AGENTS.md, .claude/skills -> ../.agents/skills), each real folder once.
// A second link to the same folder is listed separately (WalkResult.aliases) when it sits in an agent
// folder: with .agents/skills and .claude/skills both links to ../skills, Codex reads one and Claude
// Code the other.

import { promises as fsp } from "node:fs";
import path from "node:path";
import { classify, inMemoryFolder, isSteering } from "./kinds.js";
import { CAPS } from "./limits.js";
import { dp } from "./escape.js";
import { policyRefusal, type Root, type Sandbox } from "./paths.js";

// Dependency, build and cache folders: large, generated, and never where a project keeps its own
// steering files. Skipping them keeps big monorepos under the walk limits.
export const SKIP_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", "out", "target", "coverage", ".next", ".nuxt", ".turbo",
  ".cache", ".venv", "venv", "__pycache__", ".tox", "vendor", ".idea", ".gradle", ".terraform",
  "bower_components", "jspm_packages", ".pnpm-store", ".yarn", ".mypy_cache", ".pytest_cache", ".ruff_cache",
  "site-packages", ".nox", "Pods", "DerivedData", ".svelte-kit", ".parcel-cache", ".angular", ".docusaurus",
  ".output", ".vercel", ".expo", ".dart_tool", ".nyc_output", "bazel-bin", "bazel-out", "bazel-testlogs",
]);

/**
 * Skipped names that are also ordinary source folder names (bun keeps scripts/build/CLAUDE.md). Such
 * a folder is searched when it holds an instruction file of its own; a real build output does not.
 */
export const AMBIGUOUS_SKIP = new Set(["build", "out", "dist", "target", "coverage", "vendor"]);
export const INSTRUCTION_FILES = new Set(["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", "GEMINI.md"]);

async function holdsInstructions(dir: string): Promise<boolean> {
  try {
    return (await fsp.readdir(dir)).some((n) => INSTRUCTION_FILES.has(n));
  } catch {
    return false;
  }
}

const AGENT_NAME = /^\.(?:claude|agents|agent|codex|cursor|grok|gemini|github|copilot|kiro|cline|clinerules|windsurf|devin|opencode)$/;
/** Folders an agent tool looks in. A link in one of them decides what that tool loads. */
const AGENT_FOLDER = /(?:^|\/)\.(?:claude|agents|agent|codex|cursor|grok|gemini|github|copilot|kiro|cline|clinerules|windsurf|devin|opencode)(?:\/|$)/;

/** Folders inside an agent folder that hold files some tool loads. A link anywhere else in it (.claude/k7) changes nothing. */
const READ_FOLDERS = new Set(["skills", "commands", "agents", "rules", "steering", "instructions", "prompts", "chatmodes", "workflows", "output-styles", "projects"]);

/**
 * Limits on aliases, apart from the walk's own so that extra links never cut the main walk short. An
 * alias is cheap (the file is parsed once, load/context.ts), so these only stop a repo built to be slow.
 */
export const ALIAS_MAX_ENTRIES = 50_000;
export const ALIAS_MAX_FILES = 10_000;

/**
 * What a link to a folder adds for the tools: the place it sits in (".claude/skills"), how deep, and
 * the real folder. Null when it sits in no place a tool reads. Two links with the same key show the
 * tool the same files twice, so only the first is followed.
 */
export function linkKey(rel: string, target: string): string | null {
  const parts = rel.split("/");
  let at = -1;
  for (let i = 0; i < parts.length; i++) if (AGENT_NAME.test(parts[i]!)) at = i;
  if (at < 0) return null;
  const below = parts.length - at - 1;
  if (below === 0) return `${rel}\0${target}`;
  const sub = parts[at + 1]!;
  if (parts[at] !== ".clinerules" && !READ_FOLDERS.has(sub)) return null;
  return `${parts.slice(0, at + (parts[at] === ".clinerules" ? 1 : 2)).join("/")}\0${below}\0${target}`;
}

/**
 * Whether a link to a folder the walk already entered through another link is worth following again.
 * `trail`: the real folder of the link itself, then the real folder of each link followed on the way
 * to it. A target that is one of those, or holds one, is a loop.
 */
export function followAgain(rel: string, target: string, trail: readonly string[], sep: string): boolean {
  if (!AGENT_FOLDER.test(rel)) return false;
  const under = target === "" || target.endsWith(sep) ? target : `${target}${sep}`;
  return !trail.some((t) => t === target || t.startsWith(under));
}

export interface Found {
  /** Display path. */
  path: string;
  /** Path relative to its root, POSIX. */
  rel: string;
  root: Root;
  abs: string;
  /** The same file with every symlink resolved, to tell two paths to one file apart from two files. */
  real: string;
  size: number;
}

export interface WalkResult {
  files: Found[];
  /**
   * More paths to files reached through a second link to a folder (see followAgain), after the first
   * path in `files`. The load model needs every path; a lint needs each file once (withNewFiles).
   */
  aliases: Found[];
  /** With collectNames: the names under those second links, root-relative. Not in `names`. */
  aliasNames?: string[];
  /** True when following second links stopped at ALIAS_MAX_ENTRIES or ALIAS_MAX_FILES. */
  aliasCut: boolean;
  /** Symlinks not followed: they resolve outside the roots, are broken, or loop. */
  skippedSymlinks: number;
  truncated: boolean;
  /** Why the walk was cut short: folders deeper than the depth limit, or the entry, file or time limit. */
  cut: { depth: boolean; size: boolean; time: boolean };
  entriesSeen: number;
  /**
   * Folders that could not be listed (permission denied), root-relative POSIX ("." for the root).
   * Their files were not searched, so a caller must say so: a partial walk must not look complete.
   */
  unreadable: string[];
  /**
   * With collectNames: every file name the walk listed under the primary root, root-relative POSIX,
   * whatever its type. Names only: nothing is opened. Used to match path globs against the tree.
   */
  names?: string[];
  /** With collectNames: folders under the primary root the walk did not enter (SKIP_DIRS, or past the depth limit), root-relative. */
  skippedDirs?: string[];
  /**
   * Steering files (by name) that are symlinks to something AsItIs does not read: a file outside the
   * roots, or a file the read policy refuses (notes.txt, .env). The agent tools still load them, so
   * the lint reports each one (unlinted-steering-target) instead of skipping it quietly.
   */
  unlinted: UnlintedLink[];
}

export interface UnlintedLink {
  /** Display path of the link. */
  path: string;
  kind: import("./kinds.js").Kind;
  /** Why it was not linted, as the end of a sentence. */
  why: string;
}

/**
 * For a steering file name that is a symlink: why the file it points to is not linted, or null when
 * it is (or the link is broken: a missing file loads nothing). Never reads the target.
 */
export async function unlintedLink(sandbox: Sandbox, abs: string, rel: string, extraRoot: boolean): Promise<UnlintedLink | null> {
  const c = classify(rel, inMemoryFolder(rel, extraRoot));
  if (!isSteering(c.kind) || policyRefusal(rel)) return null;
  const st = await fsp.lstat(abs).catch(() => null);
  if (!st?.isSymbolicLink()) return null;
  const probe = await sandbox.probe(abs, path.dirname(abs)).catch(() => null);
  const shown = sandbox.display(abs);
  if (probe?.state === "outside") return { path: shown, kind: c.kind, why: "it is a symlink to a file outside the project folder, which AsItIs does not read" };
  if (probe?.state !== "ok" || probe.rel === undefined) return null;
  const target = await fsp.stat(probe.real!).catch(() => null);
  if (!target?.isFile()) return null;
  const refused = policyRefusal(probe.rel);
  if (!refused) return null;
  const notMarkdown = refused.includes("is not a markdown file");
  return { path: shown, kind: c.kind, why: `it is a symlink to ${dp(probe.rel)}, which AsItIs does not read (${notMarkdown ? "it only reads markdown" : "it never reads .env files, git internals, dependencies or settings"})` };
}

export class Deadline {
  private readonly end: number;
  constructor(ms: number) {
    this.end = Date.now() + ms;
  }
  get expired(): boolean {
    return Date.now() > this.end;
  }
}

/**
 * The walk's files, then the alias paths to files it did not find under their first path:
 * .agents/commands/x.md is no agent's file, but the same file as .claude/commands/x.md is a command.
 */
export function withNewFiles(w: Pick<WalkResult, "files" | "aliases">): Found[] {
  if (!w.aliases.length) return w.files;
  const known = new Set(w.files.map((f) => f.real));
  const out = [...w.files];
  for (const f of w.aliases) {
    if (known.has(f.real)) continue;
    known.add(f.real);
    out.push(f);
  }
  return out;
}

export const ALIAS_CUT_NOTE = "Truncated: this project has too many symlinks to the same folders to follow them all, so files an agent loads may be missing here, and rules or skills listed as not loaded are left out.";

/** Whether anything was left out: the walk was cut, or second links were not all followed. */
export const incomplete = (w: Pick<WalkResult, "truncated" | "aliasCut">): boolean => w.truncated || w.aliasCut;

/** Lists steering files (and, with includeAll, every readable markdown file) under the roots. */
export async function walk(sandbox: Sandbox, opts: { maxDepth?: number; includeAll?: boolean; deadline?: Deadline; collectNames?: boolean } = {}): Promise<WalkResult> {
  const maxDepth = Math.min(opts.maxDepth ?? CAPS.walkMaxDepth, CAPS.walkMaxDepth);
  const out: WalkResult = { files: [], aliases: [], aliasCut: false, skippedSymlinks: 0, truncated: false, cut: { depth: false, size: false, time: false }, entriesSeen: 0, unreadable: [], unlinted: [] };
  const aliasNames: string[] | null = opts.collectNames ? (out.aliasNames = []) : null;
  let aliasEntries = 0;
  const names: string[] | null = opts.collectNames ? (out.names = []) : null;
  const skippedDirs: string[] | null = opts.collectNames ? (out.skippedDirs = []) : null;
  for (const root of sandbox.roots) {
    // Spelled as sandbox.probe and open spell it, not as the OS does (RUNNER~1 or runneradmin on
    // Windows, other capitals on a Mac): Found.real is compared with paths from both.
    const rootReal = (await sandbox.probe(root.real, root.real).catch(() => null))?.real ?? root.real;
    // real: the folder with links resolved. trail: the real folders of the links followed to get here.
    interface Step { dir: string; real: string; rel: string; depth: number; trail: readonly string[] }
    const queue: Step[] = [{ dir: root.real, real: rootReal, rel: "", depth: 0, trail: [] }];
    // Second links, walked after everything else.
    const again: Step[] = [];
    const linked = new Set<string>();
    const visited = new Set<string>([rootReal]);
    const unlintedAt = new Set<string>();
    while (queue.length || again.length) {
      const second = !queue.length;
      const { dir, real, rel, depth, trail } = (second ? again : queue).shift()!;
      if (opts.deadline?.expired) { out.truncated = true; out.cut.time = true; return out; }
      let entries: import("node:fs").Dirent[];
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch (e) {
        const code = (e as NodeJS.ErrnoException | null)?.code;
        // Gone since it was listed (deleted mid-walk, or a file now): nothing to search.
        if (code === "ENOENT" || code === "ENOTDIR") continue;
        // Permission denied: recorded, so the lint can say which folder it could not search.
        if (code === "EACCES" || code === "EPERM") {
          if (out.unreadable.length < 1000) out.unreadable.push(rel || ".");
          continue;
        }
        // Anything else is a bug or a broken system, not a clean folder.
        throw e;
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      const below: Step[] = [];
      for (const e of entries) {
        if (second) {
          if (++aliasEntries > ALIAS_MAX_ENTRIES || out.aliases.length >= ALIAS_MAX_FILES) { out.aliasCut = true; again.length = 0; below.length = 0; break; }
        } else if (++out.entriesSeen > CAPS.walkMaxEntries || out.files.length >= CAPS.walkMaxFiles) { out.truncated = true; out.cut.size = true; return out; }
        const childRel = rel ? `${rel}/${e.name}` : e.name;
        let isDir = e.isDirectory();
        let isFile = e.isFile();
        let childReal = path.join(real, e.name);
        let childTrail = trail;
        let childSecond = second;
        if (e.isSymbolicLink() && out.unlinted.length < 1000) {
          const bad = await unlintedLink(sandbox, path.join(dir, e.name), childRel, !!root.extra);
          if (bad) {
            // One report per link, whichever of its paths came first.
            if (!unlintedAt.has(childReal)) {
              unlintedAt.add(childReal);
              out.unlinted.push(bad);
              out.skippedSymlinks++;
            }
            continue;
          }
        }
        if (e.isSymbolicLink()) {
          // Follow it only if it resolves inside a root; never count a folder twice (loops).
          const probe = await sandbox.probe(path.join(dir, e.name), dir).catch(() => null);
          const st = probe?.state === "ok" && probe.real ? await fsp.stat(probe.real).catch(() => null) : null;
          if (!st || !probe?.real) { if (!second) out.skippedSymlinks++; continue; }
          if (st.isDirectory()) {
            const target = probe.real;
            childTrail = [real, ...trail];
            const key = linkKey(childRel, target);
            if (visited.has(target)) {
              if (key === null || linked.has(key) || !followAgain(childRel, target, childTrail, path.sep)) { if (!second) out.skippedSymlinks++; continue; }
              childSecond = true;
            }
            if (key !== null) linked.add(key);
            visited.add(target);
            childReal = target;
            isDir = true;
          } else {
            isFile = st.isFile();
            childReal = probe.real;
          }
        }
        if (isDir) {
          if (SKIP_DIRS.has(e.name) && !(AMBIGUOUS_SKIP.has(e.name) && (await holdsInstructions(path.join(dir, e.name))))) {
            if (skippedDirs && !childSecond && root === sandbox.primary) skippedDirs.push(childRel);
            continue;
          }
          if (depth + 1 > maxDepth) {
            if (childSecond) continue;
            out.truncated = true;
            out.cut.depth = true;
            if (skippedDirs && root === sandbox.primary) skippedDirs.push(childRel);
            continue;
          }
          (second ? below : childSecond ? again : queue).push({ dir: path.join(dir, e.name), real: childReal, rel: childRel, depth: depth + 1, trail: childTrail });
          continue;
        }
        if (!isFile) continue;
        if (names && root === sandbox.primary) (second ? aliasNames! : names).push(childRel);
        if (policyRefusal(childRel)) continue;
        const c = classify(childRel, inMemoryFolder(childRel, !!root.extra));
        if (!opts.includeAll && !isSteering(c.kind)) continue;
        const abs = path.join(dir, e.name);
        const st = await fsp.stat(abs).catch(() => null);
        if (!st || !st.isFile()) continue;
        (second ? out.aliases : out.files).push({ path: sandbox.display(abs), rel: childRel, root, abs, real: childReal, size: st.size });
      }
      // One second link is finished before the next, so a cut drops whole links, the last ones found.
      if (below.length) again.unshift(...below);
    }
  }
  return out;
}
