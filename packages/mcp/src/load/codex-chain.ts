// What Codex finds on the way from its project root to the start folder: the root itself, the project's own
// .codex/config.toml files, and the one instruction file it takes in each folder.
//
// Run with Codex CLI 0.179.0 (codex exec, macOS, 31 December 2026):
// - the root is the nearest folder with a .git entry; with none anywhere above, it's the start folder;
// - in each folder it takes the first that is there of AGENTS.override.md, AGENTS.md and the fallback names.
//   A link is followed wherever it goes, and a dead one is passed over. On a disk that ignores case, agents.md
//   is AGENTS.md;
// - once the project is trusted, .codex/config.toml in those folders sets the fallback names and the byte
//   limit, the nearest one winning key by key. Spaces around a name are dropped, and a name with a folder in
//   it (docs/x.md, ./x.md, ../x.md, /x.md) finds nothing. A value of the wrong type stops Codex with an error;
// - the budget is spent root first. A file is skipped, at no cost, when the part that would load is blank.

import type { Doc } from "../doc.js";
import { policyRefusal } from "../paths.js";
import { CODEX_CONFIG_FILE, parseCodexConfig } from "../policy/codex-config.js";
import { gitAbove, gitRootOf, join, type FileIndex } from "./files.js";

export const OWN_NAMES: readonly string[] = ["AGENTS.override.md", "AGENTS.md"];
/** Fallback names looked for in each folder; a config can hold thousands. */
export const MAX_FALLBACKS = 50;

export interface CodexRoot {
  /** The folder Codex starts from (root-relative). */
  top: string;
  /** "above": the .git is above asitis's root. "none": there is none, so only the start folder counts. "unseen": asitis can't look above its root. */
  how: "git" | "above" | "none" | "unseen";
}

export async function codexRoot(files: FileIndex, cwd: string): Promise<CodexRoot> {
  const git = await gitRootOf(files, cwd);
  if (git !== null) return { top: git, how: "git" };
  const up = gitAbove(files.sandbox.primary.real);
  // "here" without an entry in the listing: a commit's tree, which has no .git in it.
  if (up === "here" || up === "above") return { top: "", how: up === "here" ? "git" : "above" };
  return { top: cwd, how: up };
}

export interface CodexSettings {
  names: string[];
  max?: number;
  /** The config each value came from. */
  namesFrom?: string;
  maxFrom?: string;
  /** Names that can't match, because they have a folder in them. */
  useless: string[];
  /** Names past MAX_FALLBACKS. */
  more: number;
  /** A value of the wrong type: Codex stops with an error once the project is trusted. */
  wrong?: { rel: string; key: string };
  /** Configs that are there and that asitis couldn't read. */
  unread: string[];
  /** Keys that send text of their own, with the config that sets them. */
  sends: Array<{ rel: string; key: string }>;
}

/** The two values that matter from every .codex/config.toml in these folders, root first. */
export function codexSettings(files: FileIndex, dirs: readonly string[]): Promise<CodexSettings> {
  // drift.ts asks once per AGENTS.md, and a monorepo has thousands under the same few folders.
  let known = settingsOf.get(files);
  if (!known) settingsOf.set(files, (known = new Map()));
  const key = dirs.join("\0");
  let hit = known.get(key);
  if (!hit) known.set(key, (hit = readSettings(files, dirs)));
  return hit;
}

const settingsOf = new WeakMap<FileIndex, Map<string, Promise<CodexSettings>>>();
const configOf = new WeakMap<FileIndex, Map<string, Promise<ReturnType<typeof parseCodexConfig> | null>>>();

/** One .codex/config.toml, read and parsed once per index. */
function readConfig(files: FileIndex, rel: string): Promise<ReturnType<typeof parseCodexConfig> | null> {
  let known = configOf.get(files);
  if (!known) configOf.set(files, (known = new Map()));
  let hit = known.get(rel);
  if (!hit) known.set(rel, (hit = files.sandbox.openAs("codex-config", files.abs(rel)).then((f) => parseCodexConfig(f.buf.toString("utf8")), () => null)));
  return hit;
}

async function readSettings(files: FileIndex, dirs: readonly string[]): Promise<CodexSettings> {
  const out: CodexSettings = { names: [], useless: [], more: 0, unread: [], sends: [] };
  let names: string[] = [];
  for (const d of dirs) {
    if (!(await files.list(d))?.has(".codex")) continue;
    const rel = join(d, CODEX_CONFIG_FILE);
    if ((await files.unopened(join(d, ".codex"))) !== null) {
      out.unread.push(rel);
      continue;
    }
    if (!(await files.hasEntry(join(d, ".codex"), "config.toml"))) continue;
    if ((await files.unopened(rel)) === null && !(await files.hasFile(join(d, ".codex"), "config.toml"))) continue; // a folder, or a dead link
    const c = await readConfig(files, rel);
    if (!c || c.how === "broken") {
      out.unread.push(rel);
      continue;
    }
    if (c.how === "wrong-type") out.wrong ??= { rel, key: c.key! };
    if (c.names) {
      names = c.names;
      out.namesFrom = rel;
    }
    if (c.max !== undefined) {
      out.max = c.max;
      out.maxFrom = rel;
    }
    for (const key of c.sends) out.sends.push({ rel, key });
  }
  const seen = new Set<string>(OWN_NAMES);
  for (const raw of names) {
    const n = raw.trim();
    if (!n || seen.has(n)) continue;
    seen.add(n);
    if (/[/\\\0]/.test(n) || n === "." || n === "..") out.useless.push(n.slice(0, 120));
    else if (out.names.length < MAX_FALLBACKS) out.names.push(n);
    else out.more++;
  }
  return out;
}

export interface ChainFile {
  dir: string;
  rel: string;
  doc: Doc | null;
  /** Size on disk. 0 for a link asitis doesn't follow. */
  bytes: number;
  /** The name matches only where the disk ignores case. */
  variant: boolean;
  /** Taken because a .codex/config.toml names it. */
  fallback: boolean;
  /**
   * - loads: `take` bytes of it.
   * - empty: nothing in the part that would load.
   * - dropped: the budget was spent before it.
   * - link: a link to a file asitis doesn't open; `to` says what it is.
   * - unread: there, and asitis couldn't read it.
   */
  state: "loads" | "empty" | "dropped" | "link" | "unread";
  to?: string;
  take: number;
  /** Budget left when Codex gets to it. */
  left: number;
}

const lowered = new WeakMap<object, Map<string, string>>();
/** Lower-case name to the name on disk, for one folder. */
function lowerNames(list: ReadonlyMap<string, unknown>): Map<string, string> {
  let out = lowered.get(list);
  if (!out) {
    out = new Map();
    for (const n of list.keys()) if (!out.has(n.toLowerCase())) out.set(n.toLowerCase(), n);
    lowered.set(list, out);
  }
  return out;
}

/** The first of these names in a folder that isn't a dead link or a folder itself. */
async function pick(files: FileIndex, dir: string, names: readonly string[], anyCase: boolean): Promise<Omit<ChainFile, "state" | "take" | "left"> | null> {
  const list = await files.list(dir);
  if (!list) return null;
  for (const name of names) {
    const entry = list.has(name) ? name : anyCase ? lowerNames(list).get(name.toLowerCase()) : undefined;
    if (entry === undefined) continue;
    const rel = join(dir, entry);
    const base = { dir, rel, variant: entry !== name, fallback: !OWN_NAMES.includes(name) };
    const to = await files.unopened(rel);
    if (to !== null) return { ...base, doc: null, bytes: 0, to };
    if (!(await files.hasFile(dir, entry))) continue;
    const doc = await files.doc(rel);
    const bytes = doc ? doc.file.buf.length : ((await files.sandbox.probe(files.abs(rel), files.sandbox.primary.real).catch(() => null))?.size ?? 0);
    return { ...base, doc, bytes };
  }
  return null;
}

/** Nothing but white space, as Rust's trim sees it: a byte order mark counts as text. */
const blank = (text: string): boolean => text.trim() === "" && !text.includes("﻿");

export interface WalkOptions {
  names: readonly string[];
  max: number;
  anyCase: boolean;
}

/** The files Codex takes in these folders (root first) and what the budget leaves of each. */
export async function codexWalk(files: FileIndex, dirs: readonly string[], opts: WalkOptions): Promise<ChainFile[]> {
  const out: ChainFile[] = [];
  let used = 0;
  for (const dir of dirs) {
    const f = await pick(files, dir, opts.names, opts.anyCase);
    if (!f) continue;
    const left = Math.max(0, opts.max - used);
    const add = (state: ChainFile["state"], take = 0): void => {
      out.push({ ...f, state, take, left });
      used += take;
    };
    if (f.to !== undefined) add("link");
    // Not markdown, or too big for asitis, has a size all the same. Anything else it can't open may not load in Codex either.
    else if (!f.doc && policyRefusal(f.rel) === null && f.bytes <= files.sandbox.maxFileBytes) add("unread");
    else if (f.doc ? blank(left ? f.doc.file.buf.subarray(0, left).toString("utf8") : f.doc.text) : !f.bytes) add("empty");
    else if (!left) add("dropped");
    else add("loads", Math.min(f.bytes, left));
  }
  return out;
}
