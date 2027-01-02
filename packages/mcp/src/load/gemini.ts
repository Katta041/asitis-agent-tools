// Gemini CLI: GEMINI.md from the Git root down to the start folder at launch, and subfolder files
// just in time.
//
// Gemini CLI docs (DOC.geminiMd), memoryDiscovery.ts (DOC.geminiDiscovery) and memoryContextManager.ts at v0.74.1,
// and runs of Gemini CLI 0.74.1 (gemini -p, macOS, 31 December 2026) with planted words:
// - at launch, GEMINI.md in the start folder and each folder above it, up to the nearest one with .git. Without a
//   Git repository, the start folder's only. They're sent in the order of their paths, one file once;
// - just in time: when a tool reads a file, GEMINI.md files from that file's folder up that aren't loaded yet. One
//   that was imported at launch is sent again. The text goes at the end of the tool's result, which is cut at about
//   64 KiB, so with a big file it can be lost;
// - a GEMINI.md that's a link loads wherever it points: a .txt file, or out of the project;
// - .gemini/settings.json of the start folder counts, and none above it. context.fileName adds names, and
//   GEMINI.md still loads. memoryBoundaryMarkers replaces .git, includeDirectories adds folders, importFormat
//   "flat" imports each file once. GEMINI_SYSTEM_MD swaps the system prompt for .gemini/system.md or another file;
// - folder trust is on by default (settingsSchema.ts, security.folderTrust.enabled, and DOC.geminiConfig;
//   trusted-folders.md still says it's off), and in a folder you haven't trusted no project GEMINI.md loads, at
//   launch or later. gemini -p stops with an error there. The runs had trust switched off;
// - .gemini/GEMINI.md isn't looked for at launch, but the just-in-time search starts in the folder of the file
//   a tool reads, lists or writes, and only ~/.gemini is left out, so a file in .gemini brings it in.
// Imports are in gemini-imports.ts. Not modelled: ~/.gemini, extensions, and folders outside the project.

import path from "node:path";
import type { Doc } from "../doc.js";
import { dp } from "../escape.js";
import { policyRefusal } from "../paths.js";
import { GEMINI_DEFAULTS, parseGeminiSettings, type GeminiSettings } from "../policy/gemini-settings.js";
import { decode } from "../text.js";
import { UNOPENED } from "./claude.js";
import type { LoadContext } from "./context.js";
import { chainTo, dirOf, docTokens, join, missingImportWarnings, within, type FileIndex } from "./files.js";
import { edgeOf, GeminiImports, MAX_PER_PLAN, MAX_PER_TOP } from "./gemini-imports.js";
import { importSteps } from "./import-steps.js";
import { behaviour, DOC } from "./sources.js";
import { unreadNames } from "./unread.js";
import type { LoadPlan, LoadStep, SkippedFile, UnreadImport } from "./types.js";

const TOOL = "gemini-cli";
/** Folder trust is on unless a setting turns it off. */
export const GEMINI_TRUST = "once you trust the folder";
const NAME = "GEMINI.md";
const OTHER_CASE = `loads as ${NAME} on a Mac or Windows disk; on Linux the name has to match, so it isn't counted`;
/** Gemini CLI cuts a tool's result at about this many characters. */
const RESULT_CHARS = 64 * 1024;

const n = (x: number): string => x.toLocaleString("en-US");
const settingsOf = new WeakMap<FileIndex, Map<string, Promise<GeminiSettings>>>();

/** What .gemini/settings.json of the start folder says about loading. */
export function geminiSettings(files: FileIndex, cwd: string): Promise<GeminiSettings> {
  let known = settingsOf.get(files);
  if (!known) settingsOf.set(files, (known = new Map()));
  let s = known.get(cwd);
  if (!s) known.set(cwd, (s = readSettings(files, cwd)));
  return s;
}

async function readSettings(files: FileIndex, cwd: string): Promise<GeminiSettings> {
  const dir = join(cwd, ".gemini");
  if (!(await files.hasEntry(cwd, ".gemini")) || !(await files.hasEntry(dir, "settings.json"))) return { ...GEMINI_DEFAULTS };
  try {
    const { buf } = await files.sandbox.openAs("gemini-settings", files.abs(join(dir, "settings.json")));
    return parseGeminiSettings(decode(buf).text);
  } catch {
    return { ...GEMINI_DEFAULTS, problem: "asitis couldn't open it (a link to another file, or over 256 KB)" };
  }
}

/** A context file: parsed, or there and not opened, with what it is in words. */
type Found = { doc: Doc } | { unopened: string };

async function contextFile(files: FileIndex, rel: string): Promise<Found | null> {
  const base = path.posix.basename(rel);
  if (!(await files.hasFile(dirOf(rel), base))) {
    const to = await files.unopened(rel);
    return to === null ? null : { unopened: `a link to ${to}` };
  }
  const doc = await files.doc(rel);
  if (doc) return { doc };
  const to = await files.unopened(rel);
  if (to !== null) return { unopened: `a link to ${to}` };
  const refused = policyRefusal(rel);
  return { unopened: refused === null ? "a file asitis couldn't read" : refused.includes("is not a markdown file") ? "not a markdown file" : "a kind of file asitis never reads" };
}

interface Late {
  rel: string;
  /** The folder it's for. For a name with a folder in it (.github/x.md) that's the folder above. */
  scope: string;
  /** gemini.md: only a disk that ignores case has GEMINI.md there. */
  odd?: true;
}

/** Every file under a trusted folder that has one of the names, and where it applies. */
function lateFiles(ctx: LoadContext, names: readonly string[]): Late[] {
  const byBase = new Map<string, string[]>();
  for (const x of names) if (!x.startsWith("../")) byBase.set(path.posix.basename(x), [...(byBase.get(path.posix.basename(x)) ?? []), x]);
  const out = new Map<string, Late>();
  const add = (rel: string): void => {
    const base = rel.slice(rel.lastIndexOf("/") + 1);
    if (!byBase.has(base) && base.toLowerCase() === "gemini.md") out.set(rel, { rel, scope: dirOf(rel), odd: true });
    for (const x of byBase.get(base) ?? []) if (rel === x || rel.endsWith(`/${x}`)) out.set(`${rel}\0${x}`, { rel, scope: rel === x ? "" : rel.slice(0, -x.length - 1) });
  };
  for (const d of ctx.docs) if (d.file.root === ctx.sandbox.primary) add(d.file.rel);
  for (const u of ctx.walk.unlinted ?? []) add(u.path);
  if (!ctx.launchOnly) for (const x of ctx.names ?? []) add(x);
  return [...out.values()].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

export async function planGemini(ctx: LoadContext, cwd: string): Promise<LoadPlan> {
  const { files, deadline } = ctx;
  const steps: LoadStep[] = [];
  const skipped: SkippedFile[] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  const unread: UnreadImport[] = [];
  const settings = await geminiSettings(files, cwd);
  const where = dp(join(cwd, ".gemini/settings.json"));
  const names = [...new Set([...settings.names.map((x) => path.posix.normalize(x.replace(/^\/+/, ""))), NAME])];
  if (settings.capped.length) notes.push(`${where} has more values than asitis looks at, so these answers use the first ones only: ${settings.capped.join(", ")}.`);

  // ---- the folders Gemini CLI works in: the start folder, and the ones a setting adds
  const roots = [cwd];
  let outside = 0;
  let gone = 0;
  const imports = new GeminiImports(files, deadline);
  for (const x of settings.include) {
    const rel = x.startsWith("~") ? null : imports.target(cwd, x);
    const state = rel === null ? "outside" : (await files.list(rel)) !== null ? "in" : (await imports.look(rel)).state;
    if (state === "outside") outside++;
    else if (state !== "in") gone++;
    else if (!roots.includes(rel!)) roots.push(rel!);
  }
  const edge = await edgeOf(files, cwd, settings.markers);
  const top = edge.dir;

  // ---- at launch
  const push = async (f: Found, rel: string, scope: string, at: Pick<LoadStep, "trigger" | "when" | "counted">, id: string, note: string): Promise<number> => {
    const same = { ...at, scope, ...behaviour(TOOL, id, id === "git-unseen" ? "assumed" : "documented", DOC.geminiDiscovery) };
    if ("unopened" in f) {
      const why = `${f.unopened}. Gemini CLI loads it, but ${UNOPENED}`;
      steps.push({ path: rel, kind: "missing", ...same, tokens: 0, counted: false, note: why });
      warnings.push(`${dp(rel)} is ${why}`);
      return 0;
    }
    steps.push({ path: f.doc.path, kind: "file", ...same, tokens: docTokens(f.doc), note });
    const hits = await imports.expand(f.doc, await edgeOf(files, dirOf(rel), settings.markers), settings.flat && at.trigger === "launch");
    steps.push(...importSteps(hits, { ...same, ...behaviour(TOOL, "imports", "documented", DOC.geminiMemport) }));
    for (const w of missingImportWarnings(hits)) if (!warnings.includes(w)) warnings.push(w);
    for (const h of hits) if (h.unread && h.rel !== undefined && !unread.some((u) => u.rel === h.rel)) unread.push({ rel: h.rel, by: h.via![h.via!.length - 1]!.replace(/ \(symlink to .*\)$/, "") });
    return hits.reduce((sum, h) => sum + (h.doc?.text.length ?? 0), f.doc.text.length);
  };
  const seen = new Set<string>();
  const taken = new Set<string>();
  const start: Array<{ rel: string; scope: string; f: Found; name: string }> = [];
  let leaves = 0;
  for (const root of roots) {
    const stop = root === cwd ? edge : await edgeOf(files, root, settings.markers);
    for (const d of chainTo(root)) {
      if (!within(d, stop.dir)) continue;
      for (const name of names) {
        const rel = path.posix.normalize(join(d, name));
        if (rel === ".." || rel.startsWith("../")) { leaves++; continue; }
        if (taken.has(rel) || rel === ".") continue;
        const f = await contextFile(files, rel);
        const real = f && "doc" in f ? f.doc.file.real : null;
        if (!f || (real !== null && seen.has(real))) {
          if (f) taken.add(rel);
          continue;
        }
        taken.add(rel);
        if (real !== null) seen.add(real);
        start.push({ rel, scope: d, f, name });
      }
      // gemini.md is GEMINI.md on a disk that ignores case, which is what most Macs and Windows machines have.
      // The same goes for a name from context.fileName: agents.md for AGENTS.md.
      const list = await files.list(d);
      for (const want of names) {
        if (want.includes("/") || list?.has(want)) continue;
        const odd = [...(list?.keys() ?? [])].find((x) => x.toLowerCase() === want.toLowerCase());
        const doc = odd === undefined ? null : await files.docIn(d, odd);
        if (!doc || seen.has(doc.file.real)) continue;
        seen.add(doc.file.real);
        steps.push({ path: doc.path, kind: "file", trigger: "launch", when: "at launch", tokens: docTokens(doc), scope: d, counted: false, ...behaviour(TOOL, want === NAME ? "launch-chain" : "settings", "documented", DOC.geminiDiscovery), note: want === NAME ? OTHER_CASE : `loads as ${dp(want)}, which context.fileName names, on a Mac or Windows disk; on Linux the name has to match, so it isn't counted` });
      }
    }
  }
  start.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  for (const s of start) await push(s.f, s.rel, s.scope, { trigger: "launch", when: "at launch", counted: true }, edge.beyond === "unseen" ? "git-unseen" : s.name === NAME ? "launch-chain" : "settings", `${s.scope === "" ? "root " : ""}${dp(s.name)}${s.scope === "" ? "" : ` for ${dp(s.scope)}`}, ${GEMINI_TRUST}`);

  // ---- later
  let late = 0;
  const all = lateFiles(ctx, names).filter((x) => !taken.has(x.rel));
  /** Folders a real file is already sent for. One further down with a link to the same file adds nothing. */
  const scopes = new Map<string, Set<string>>();
  for (const { rel, scope } of all) {
    const real = files.byRel.get(rel)?.file.real;
    if (real !== undefined && roots.some((r) => within(scope, r))) scopes.set(real, (scopes.get(real) ?? new Set()).add(scope));
  }
  for (const { rel, scope, odd } of all) {
    if (taken.has(rel)) continue;
    taken.add(rel);
    const root = roots.filter((r) => within(scope, r)).sort((a, b) => b.length - a.length)[0];
    if (odd) {
      const doc = root === undefined || (await files.list(dirOf(rel)))?.has(NAME) ? null : await files.doc(rel);
      if (doc && !seen.has(doc.file.real)) steps.push({ path: doc.path, kind: "file", trigger: "on-read", when: `when Gemini CLI reads a file in ${scope}, on a Mac or Windows disk`, tokens: docTokens(doc), scope, counted: false, ...behaviour(TOOL, "jit", "documented", DOC.geminiDiscovery), note: OTHER_CASE });
      continue;
    }
    if (root === undefined) {
      const known = files.byRel.get(rel);
      if (known && seen.has(known.file.real)) continue;
      const reason = within(cwd, scope) ? (edge.none ? (settings.markers.length ? "above the start folder, and there's no Git repository here, so Gemini CLI reads only the start folder's" : "above the start folder, and context.memoryBoundaryMarkers is empty, so Gemini CLI doesn't look there") : `above ${dp(top)}, the Git root where Gemini CLI stops looking`) : `in ${dp(scope)}, which is not the start folder, above it or below it`;
      skipped.push({ path: known?.path ?? rel, reason, ...behaviour(TOOL, within(cwd, scope) ? "launch-chain" : "jit", "documented", DOC.geminiDiscovery) });
      continue;
    }
    if (deadline?.expired) break;
    const f = await contextFile(files, rel);
    const real = f && "doc" in f ? f.doc.file.real : null;
    if (!f || (real !== null && (seen.has(real) || chainTo(scope).slice(0, -1).some((x) => scopes.get(real)?.has(x))))) continue;
    late++;
    const chars = await push(f, rel, scope, { trigger: "on-read", when: `when Gemini CLI reads a file in ${scope}, ${GEMINI_TRUST}`, counted: false }, "jit", `subfolder ${path.posix.basename(rel)}, loaded just in time`);
    if (chars > RESULT_CHARS) warnings.push(`${dp(rel)} is ${n(chars)} characters with its imports. Gemini CLI adds it to the end of the result of a file read, which it cuts at about 64 KiB (0.74.1), so part of it is lost. Shorten it, or move the rules to a ${NAME} that loads at launch`);
  }

  // ---- what can't be seen, or is easy to miss
  if (imports.cut.length) warnings.push(`${dp(imports.cut[0]!)} ${imports.cut.length > 1 ? `and ${n(imports.cut.length - 1)} more ask` : "asks"} for more than asitis counts, which is no more than ${n(MAX_PER_TOP)} imports for one file and ${n(MAX_PER_PLAN)} in all. Gemini CLI sends a file again for every line that imports it. The total here is too low`);
  if (settings.problem) warnings.push(`${where}: ${settings.problem}. These answers assume the default settings`);
  if (gone) warnings.push(`context.includeDirectories in ${where} names a folder that isn't there, and Gemini CLI 0.74.1 stops with an error on that`);
  if (settings.env.length) notes.push(`${settings.env.join(" and ")} in ${where} takes a value from an environment variable, which asitis doesn't look up, so that value isn't in these answers.`);
  if (leaves) notes.push(`context.fileName in ${where} also names a file outside the project folder. asitis doesn't look there.`);
  if (outside) notes.push(`context.includeDirectories in ${where} adds ${n(outside)} folder${outside > 1 ? "s" : ""} outside the project. Gemini CLI loads the ${NAME} files there too, and asitis doesn't look.`);
  if (edge.beyond === "above") notes.push(`The Git repository starts above the folder asitis was given. Gemini CLI also reads the ${NAME} files up there; pass --root <repository root> to count them.`);
  if (edge.beyond === "unseen" && edge.custom) notes.push(`None of the memoryBoundaryMarkers in ${where} is in the start folder or above it inside the project, and asitis doesn't look for them above the folder it was given, so this assumes one is up there. Without one, Gemini CLI reads only the start folder's ${NAME}.`);
  else if (edge.beyond === "unseen") notes.push("No .git folder at or above the start folder inside the project, and asitis can't see above it, so this assumes the project is part of a Git repository. Without one, Gemini CLI reads only the start folder's GEMINI.md.");
  if (edge.none && settings.markers.length) notes.push(`There's no Git repository here, so Gemini CLI reads only the start folder's ${NAME} at launch.`);
  const quiet = steps.filter((s) => s.kind === "import" && /reads it anyway/.test(s.note ?? "")).length;
  if (quiet) notes.push(`${quiet === 1 ? "One import sits" : `${n(quiet)} imports sit`} in an HTML comment, frontmatter or a code block, and Gemini CLI loads ${quiet === 1 ? "it" : "them"} anyway. Backticks around the @path stop that.`);
  if (unread.length) notes.push(`${unreadNames(unread, "and")} can bring in more files if there are @paths in ${unread.length > 1 ? "them" : "it"}: Gemini CLI follows those, and asitis doesn't open ${unread.length > 1 ? "these files" : "this file"}.`);
  if (late) notes.push(`A subfolder's ${NAME} goes at the end of the result of a file read, and Gemini CLI cuts that at about 64 KiB, so when a large file is read first, part or all of it is lost (0.74.1).`);
  if ((await files.hasEntry(cwd, ".gemini")) && (await files.hasFile(join(cwd, ".gemini"), "system.md"))) {
    const doc = await files.docIn(join(cwd, ".gemini"), "system.md");
    if (doc) steps.push({ path: doc.path, kind: "file", trigger: "setting", when: "only if GEMINI_SYSTEM_MD is set to true or 1, and then in place of the system prompt", tokens: docTokens(doc), scope: cwd, counted: false, ...behaviour(TOOL, "system-md", "documented", DOC.geminiConfig), note: "replaces the system prompt" });
  }
  for (const d of chainTo(cwd).slice(0, -1)) {
    if (!(await files.hasEntry(d, ".gemini")) || !(await files.hasFile(join(d, ".gemini"), "settings.json"))) continue;
    notes.push(`${dp(join(d, ".gemini/settings.json"))} isn't used here: only the start folder's settings count.`);
    break;
  }
  notes.push("Gemini CLI loads none of this project's files until you trust the folder. Folder trust is on by default (0.74.1).");
  notes.push(`Not read: ~/.gemini (its ${NAME} and settings count too), and GEMINI_SYSTEM_MD, which can be set in the shell or a .env file and replaces the system prompt. asitis never opens .env files.`);
  return { tool: TOOL, cwd, steps, skipped, warnings, notes, ...(unread.length ? { unread } : {}), ...(settings.problem || settings.env.includes("context.fileName") ? { namesUnknown: settings.problem ? `${where} may add names, but ${settings.problem}` : `context.fileName in ${where} comes from an environment variable` } : {}) };
}
