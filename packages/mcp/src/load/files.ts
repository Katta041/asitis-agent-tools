// File access and loading helpers shared by the load models, context_budget and the drift checks:
// one folder listing and one parse per file per call, @import expansion with cycle detection, and
// the folder-chain helpers (which CLAUDE.md files switch off the AGENTS.md fallback, which file
// Codex reads in a folder, whether a CLAUDE.md brings an AGENTS.md in).

import { existsSync } from "node:fs";
import path from "node:path";
import { analyse, docAt, type Doc } from "../doc.js";
import type { Deadline } from "../discover.js";
import { dp } from "../escape.js";
import { loadsByImport } from "../lint.js";
import { couldHoldImports } from "./could-import.js";
import { CAPS, VENDOR } from "../limits.js";
import { policyRefusal, UserError, type OpenedFile, type Sandbox } from "../paths.js";
import { claudeImports } from "../claude-imports.js";
import { geminiImports } from "../gemini-scan.js";
import { extractImports, htmlBlockMask, importIntent, importIsSurelyFile, importTarget, type ImportRef, type ImportTool } from "../scan.js";
import { approxTokens, tokensFromBytes } from "../tokens.js";
import { claudeFields, type ClaudeFields } from "../claude-fields.js";
import { claudePatterns, holdsNothing } from "./claude-paths.js";

export const dirOf = (rel: string): string => {
  const d = path.posix.dirname(rel);
  return d === "." ? "" : d;
};
export const join = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name);
export const parentOf = (dir: string): string | null => (dir === "" ? null : dirOf(dir));
/** True when folder a is b or inside it (root-relative, "" is the root). */
export const within = (a: string, b: string): boolean => b === "" || a === b || a.startsWith(`${b}/`);
/** Folders from the root down to dir, root first: ["", "packages", "packages/api"]. */
export function chainTo(dir: string): string[] {
  const out: string[] = [];
  for (let d: string | null = dir; d !== null; d = parentOf(d)) out.unshift(d);
  return out;
}
/** The folder a file applies to: its own folder, or the folder that holds its .claude/, .cursor/ or .github/. */
export function scopeOf(rel: string): string {
  // All below a .claude/rules is a rule of that folder, a linked folder with a .claude of its own included.
  const rules = /^(?:(.*?)\/)??\.claude\/rules\//.exec(rel);
  if (rules) return rules[1] ?? "";
  const parts = rel.split("/").slice(0, -1);
  for (let i = parts.length - 1; i >= 0; i--) if (parts[i] === ".claude" || parts[i] === ".cursor" || parts[i] === ".github") return parts.slice(0, i).join("/");
  return parts.join("/");
}

/** Files opened beyond the walked ones (ancestor CLAUDE.md files, imports, overrides), per call. */
const MAX_EXTRA_OPENS = 400;

export type EntryType = "file" | "dir" | "symlink" | "other";

/** Per-call file access: folder listings and opened files, each done once. */
export class FileIndex {
  private readonly lists = new Map<string, Map<string, EntryType> | null>();
  private readonly opened = new Map<string, Doc | null>();
  private readonly reals = new Map<string, string | null>();
  private readonly skillDirs = new Map<string, boolean>();
  private readonly blind = new Map<string, string | null>();
  private extra = 0;
  readonly byRel = new Map<string, Doc>();
  readonly byReal = new Map<string, Doc>();

  constructor(
    readonly sandbox: Sandbox,
    docs: readonly Doc[],
  ) {
    for (const d of docs) {
      if (d.file.root.extra) continue;
      this.byRel.set(d.file.rel, d);
      this.byReal.set(d.file.real, d);
    }
  }

  abs(rel: string): string {
    return rel ? path.join(this.sandbox.primary.real, ...rel.split("/")) : this.sandbox.primary.real;
  }

  async list(dir: string): Promise<Map<string, EntryType> | null> {
    if (this.lists.has(dir)) return this.lists.get(dir)!;
    let out: Map<string, EntryType> | null = null;
    try {
      const l = await this.sandbox.listDir(this.abs(dir));
      out = new Map(l.entries.map((e) => [e.name, e.type]));
    } catch {
      out = null;
    }
    this.lists.set(dir, out);
    return out;
  }

  /** Whether a regular file (or a symlink to one inside the root) with this exact name is in the folder. */
  async hasFile(dir: string, name: string): Promise<boolean> {
    const t = (await this.list(dir))?.get(name);
    if (t === "file") return true;
    if (t !== "symlink") return false;
    return (await this.real(join(dir, name))) !== null;
  }

  /** Whether the folder has an entry with this name, of any type (".git" is a folder or, in a submodule, a file). */
  async hasEntry(dir: string, name: string): Promise<boolean> {
    return (await this.list(dir))?.has(name) ?? false;
  }

  /** The real path of a root-relative file, or null when it is missing, outside the root or not a file. */
  async real(rel: string): Promise<string | null> {
    if (this.reals.has(rel)) return this.reals.get(rel)!;
    const known = this.byRel.get(rel);
    let out: string | null = known ? known.file.real : null;
    if (!known) {
      const p = await this.sandbox.probe(this.abs(rel), this.sandbox.primary.real).catch(() => null);
      out = p?.state === "ok" && p.real && p.file ? p.real : null;
    }
    this.reals.set(rel, out);
    return out;
  }

  /**
   * For a symlink asitis doesn't follow or open, what it points to in words: "a file outside the project
   * folder" (never where, or whether it's there) or ".rules, which isn't markdown". Null for everything else,
   * so for a link to nothing inside the root, and for one to a folder there.
   */
  async unopened(rel: string): Promise<string | null> {
    if (this.blind.has(rel)) return this.blind.get(rel)!;
    let out: string | null = null;
    if (!this.byRel.has(rel) && (await this.list(dirOf(rel)))?.get(rel.slice(rel.lastIndexOf("/") + 1)) === "symlink") {
      const p = await this.sandbox.probe(this.abs(rel), this.sandbox.primary.real).catch(() => null);
      if (p?.state === "outside") out = "a file outside the project folder";
      else if (p?.state === "ok" && p.rel !== undefined && !(await this.isDir(rel))) {
        const refused = policyRefusal(p.rel);
        if (refused) out = refused.includes("is not a markdown file") ? `${dp(p.rel)}, which isn't markdown` : `${dp(p.rel)}, a kind of file asitis never reads`;
      }
    }
    this.blind.set(rel, out);
    return out;
  }

  async isDir(rel: string): Promise<boolean> {
    const parent = dirOf(rel);
    const t = (await this.list(parent))?.get(rel.slice(rel.lastIndexOf("/") + 1));
    if (t === "dir") return true;
    if (t !== "symlink") return false;
    return (await this.list(rel)) !== null;
  }

  /**
   * Whether a folder is inside a skill (it or a folder above it holds SKILL.md). Files there, such
   * as the AGENTS.md some published skills ship as their reference, are skill material that loads
   * with the skill, not project instructions.
   */
  async inSkill(dir: string): Promise<boolean> {
    const hit = this.skillDirs.get(dir);
    if (hit !== undefined) return hit;
    const parent = parentOf(dir);
    const out = (await this.hasFile(dir, "SKILL.md")) || (parent !== null && (await this.inSkill(parent)));
    this.skillDirs.set(dir, out);
    return out;
  }

  /** The walked doc for a path, or the file opened and parsed here; null when it cannot be read. */
  async doc(rel: string): Promise<Doc | null> {
    const known = this.byRel.get(rel);
    if (known) return known;
    if (this.opened.has(rel)) return this.opened.get(rel)!;
    let out: Doc | null = null;
    // Another link to a file already parsed costs no second read.
    const real = await this.real(rel);
    const same = real === null ? undefined : this.byReal.get(real);
    if (same) {
      out = docAt(same, rel, this.abs(rel), (f) => this.sandbox.displayFile(f));
      this.opened.set(rel, out);
      return out;
    }
    if (this.extra < MAX_EXTRA_OPENS) {
      this.extra++;
      try {
        const f: OpenedFile = await this.sandbox.open(this.abs(rel));
        out = analyse(f, this.sandbox.displayFile(f));
        this.byReal.set(f.real, out);
      } catch {
        out = null;
      }
    }
    this.opened.set(rel, out);
    return out;
  }

  /** The doc for a file in a folder if it exists there; null otherwise. */
  async docIn(dir: string, name: string): Promise<Doc | null> {
    if (!(await this.hasFile(dir, name))) return null;
    return this.doc(join(dir, name));
  }
}

/**
 * Where the block-level HTML comments are, as offsets into the text, in order. Linear. A comment that starts
 * a line opens a block that ends with the line its --> is on, and Claude Code strips every whole comment in
 * that block: <!-- a --><!-- b --> is nothing, and <!-- a --> <!-- b with its end further down is text (2.1.357).
 */
export function blockCommentSpans(doc: Doc): Array<{ from: number; to: number }> {
  const s = doc.text;
  const out: Array<{ from: number; to: number }> = [];
  let pos = 0;
  for (;;) {
    const open = s.indexOf("<!--", pos);
    if (open < 0) break;
    const li = doc.lines.lineOf(open);
    // The end may overlap the start: <!---> is a whole block, though nothing in it is stripped.
    const close = s.indexOf("-->", open + 2);
    // An unclosed comment is not stripped: Claude Code loads the text after it (checked with a canary).
    if (close < 0) break;
    const lineStart = doc.lines.start(li);
    if (doc.fence[li] || open - lineStart > 3 || s.slice(lineStart, open).trim() !== "") { pos = close + 3; continue; }
    const stop = doc.lines.end(doc.lines.lineOf(close));
    for (let c = open; c >= 0 && c < stop; ) {
      const end = s.indexOf("-->", c + 4);
      if (end < 0 || end + 3 > stop) break;
      out.push({ from: c, to: end + 3 });
      c = s.indexOf("<!--", end + 3);
    }
    pos = Math.max(stop, close + 3);
  }
  return out;
}

// Measures of a file, kept per parsed text and shared by its other paths and by every tool's plan.
const whole = new WeakMap<object, number>();
const stripped = new WeakMap<object, { text: string; tokens?: number }>();

/** Tokens of the whole file. */
export function docTokens(doc: Doc): number {
  let t = whole.get(doc.lines);
  if (t === undefined) whole.set(doc.lines, (t = approxTokens(doc.text)));
  return t;
}

/** Text without block-level HTML comments (Claude Code strips these from CLAUDE.md before loading). Linear. */
export function stripBlockComments(doc: Doc): string {
  let s = stripped.get(doc.fence);
  if (!s) stripped.set(doc.fence, (s = { text: withoutComments(doc) }));
  return s.text;
}

/** Why nothing in it loads, for a file nothingToLoad is true of. */
export const nothingWords = (doc: Doc): string => (doc.text.trim() === "" ? "the file is empty" : "there's nothing in it but frontmatter or HTML comments, which Claude Code strips");

/** Whether Claude Code finds nothing to load in it: it strips frontmatter and HTML comments first. */
export function nothingToLoad(doc: Doc): boolean {
  let empty = nothing.get(doc.fence);
  if (empty === undefined) {
    const { bodyAt } = claudeOf(doc);
    empty = withoutComments(doc, bodyAt).trim() === "";
    // 2.1.357 keeps a comment that follows a byte order mark on line 1, and so counts the file.
    if (/^\uFEFF<!--/.test(doc.text)) empty = false;
    nothing.set(doc.fence, empty);
  }
  return empty;
}

/** One answer per parsed file: lint asks about a CLAUDE.md once for every AGENTS.md below it. */
const nothing = new WeakMap<object, boolean>();

function withoutComments(doc: Doc, from = 0): string {
  let out = "";
  let copied = from;
  for (const c of blockCommentSpans(doc)) {
    if (c.from < from) continue;
    out += doc.text.slice(copied, c.from);
    copied = c.to;
  }
  return out + doc.text.slice(copied);
}

export function bodyTokens(doc: Doc, stripComments: boolean): number {
  if (!stripComments) return docTokens(doc);
  const text = stripBlockComments(doc);
  return text === doc.text ? docTokens(doc) : (stripped.get(doc.fence)!.tokens ??= approxTokens(text));
}

/** One answer per parsed file: a guide that forty packages import is asked about forty times. */
const claudeRead = new WeakMap<object, ImportRef[]>();

/**
 * The @imports of a file, as the tool reads them. One place, so a parsing fix reaches every caller. Claude Code
 * (claude-imports.ts) and Gemini CLI (gemini-scan.ts) have readers of their own; the plain one is kept for Copilot.
 */
export function importsOf(doc: Doc, tool: ImportTool = "claude"): ImportRef[] {
  if (tool === "claude") {
    let known = claudeRead.get(doc.fence);
    if (!known) claudeRead.set(doc.fence, (known = doc.text.includes("@") ? claudeImports(doc.lines, doc.fence, claudeOf(doc).bodyAt) : []));
    return known;
  }
  if (tool === "gemini") return geminiImports(doc);
  const skip = doc.frontmatter.present ? doc.frontmatter.endLine : -1;
  const all = extractImports(doc.lines, doc.fence, skip);
  // The mask walks every line, so it is built only when there is an @import to test against it.
  if (!all.length) return all;
  const html = htmlBlockMask(doc.lines, doc.fence, skip);
  return all.filter((im) => !html[im.line - 1]);
}

export interface ImportHit {
  path: string;
  tokens: number;
  note?: string;
  depth?: number;
  /** True on the entry that stands for imports beyond the listing cap: they are neither listed nor counted. */
  overflow?: boolean;
  /** For an @import whose file does not exist: the file that imports it and the line. */
  missingFrom?: { path: string; line: number };
  /** Files from the top-level file down to the importer. */
  via?: string[];
  /** The parsed file, when it was read. */
  doc?: Doc;
  /** A file that loads, that asitis doesn't open and that could import more. */
  unread?: true;
  /** The real file, for an import Claude Code doesn't load because of the name it's written with. */
  refused?: { real: string; ending: string };
  /** The real imported file, when it loads. */
  real?: string;
  /** Display path of the real imported file (root-relative POSIX in the primary root), when found. */
  rel?: string;
}

/** Claude Code's changelog has "@x.md." and "@x.md," loading from 2.1.339 on. The same lines loaded nothing in 2.1.334 and loaded in 2.1.341. */
export const PUNCTUATION_SINCE = "needs Claude Code 2.1.339 or later";
function since(im: ImportRef, tool: ImportTool): string {
  const read = tool === "claude" ? importTarget(im, tool) : null;
  const end = read === null ? "" : im.raw.replace(/#[^\n]*$/, "").slice(read.length, read.length + 3);
  return end ? `; ${PUNCTUATION_SINCE}, for the ${JSON.stringify(end)} after the path` : "";
}

/** The path an import is meant to name: the one the tool resolves when that's there (@app/(x) ends in a bracket on purpose), else without the punctuation. */
export async function importMeant(im: ImportRef, tool: ImportTool, sandbox: Sandbox, dir: string): Promise<string> {
  const want = importIntent(im, tool);
  if (tool !== "claude") return want;
  const read = importTarget(im, tool);
  return read && read !== want && (await sandbox.probe(read, dir)).state === "ok" ? read : want;
}

const MAX_IMPORTS_LISTED = 200;
export const NAME_REFUSED = "Claude Code doesn't load an import whose name ends in";

/**
 * Expands @imports depth first up to maxHops, counting each file once (seen holds real paths and
 * stops cycles). Relative paths resolve from the importing file's folder. Claude Code goes by the name in the
 * import: x.mdc and x.png don't load. `anyName` is for a tool nobody has checked that on. `parsed` keeps files
 * read during one plan, for one that several files import. For Gemini CLI see gemini-imports.ts.
 */
export async function expandImports(sandbox: Sandbox, doc: Doc, seen: Set<string>, depth = 1, deadline?: Deadline, maxHops: number = VENDOR.importMaxHops, tool: "claude" = "claude", via: string[] = [doc.path], anyName = false, parsed?: Map<string, Doc>): Promise<ImportHit[]> {
  if (depth > maxHops) return [];
  const out: ImportHit[] = [];
  const dir = path.dirname(doc.file.real);
  // Copilot is asked about with "claude" and anyName (copilot.ts). What Claude Code was seen to do says nothing about it.
  const reader: ImportTool = tool === "claude" && anyName ? "copilot" : tool;
  const imports = importsOf(doc, reader);
  const shown = (p: string): string => (p.length > 200 ? `${p.slice(0, 200)}...` : p);
  let listed = 0;
  for (const im of imports) {
    if (deadline?.expired) break;
    if (++listed > MAX_IMPORTS_LISTED) {
      // extractImports stops at CAPS.maxLinkChecks, so at the cap the real number is higher.
      const more = imports.length - MAX_IMPORTS_LISTED;
      const atCap = imports.length >= CAPS.maxLinkChecks;
      out.push({ path: `${atCap ? "At least " : ""}${more.toLocaleString("en-US")} more imports in ${doc.path}`, note: "not listed or counted", tokens: 0, depth, overflow: true, via });
      break;
    }
    if (im.path.startsWith("~")) {
      out.push({ path: `@${shown(im.path)}`, tokens: 0, note: "outside the allowed folder (home), not counted", depth, via });
      continue;
    }
    const want = await importMeant(im, reader, sandbox, dir);
    if (!want) continue;
    const probe = await sandbox.probe(want, dir);
    // "(@guide.md)" loads nothing in Claude Code (see importTarget).
    const read = probe.state === "ok" ? importTarget(im, reader) : want;
    if (read !== want && (read === null || (read !== "" && (await sandbox.probe(read, dir)).state === "missing"))) {
      out.push({ path: `@${shown(im.raw)}`, tokens: 0, note: "not loaded as written (see lint_steering), not counted", depth, via });
      continue;
    }
    if (!anyName && probe.file && probe.real && !loadsByImport(read || want)) {
      const ending = path.posix.extname(read || want).slice(0, 20);
      out.push({ path: `@${shown(im.raw)}`, tokens: 0, note: `${NAME_REFUSED} ${ending}, not counted`, depth, via, refused: { real: probe.real, ending } });
      continue;
    }
    // "@next/rspack-core" or "@user" that names no file is text to the reader, not a broken import: leave it out.
    if (probe.state === "missing" && !importIsSurelyFile(im)) continue;
    if (probe.state !== "ok" || !probe.real || !probe.rel) {
      const missing = probe.state === "missing";
      out.push({
        path: `@${shown(im.path)}`,
        tokens: 0,
        note: missing ? "missing, not counted" : "outside the allowed folder, not counted",
        depth,
        via,
        ...(missing && importIsSurelyFile(im) ? { missingFrom: { path: doc.path, line: im.line } } : {}),
      });
      continue;
    }
    if (seen.has(probe.real)) continue;
    seen.add(probe.real);
    const refusal = policyRefusal(probe.rel);
    if (refusal) {
      const secret = /\.env|settings/i.test(path.basename(probe.rel));
      out.push({
        path: sandbox.display(probe.real),
        tokens: tokensFromBytes(probe.size ?? 0),
        note: secret ? "WARNING: a secrets or settings file is imported into context; estimated from size, not read" : "not markdown; estimated from file size, not read",
        depth,
        via,
        ...(couldHoldImports(sandbox.display(probe.real), probe) ? { unread: true as const } : {}),
        real: probe.real,
        rel: sandbox.display(probe.real),
      });
      continue;
    }
    try {
      let child = parsed?.get(probe.real);
      if (!child) {
        const f = await sandbox.open(probe.real);
        child = analyse(f, sandbox.displayFile(f));
        parsed?.set(probe.real, child);
      }
      out.push({ path: child.path, tokens: bodyTokens(child, true), note: `${depth === 1 ? "imported" : `imported, ${depth} hops deep`}${since(im, reader)}`, depth, via, doc: child, real: probe.real, rel: sandbox.display(probe.real) });
      out.push(...(await expandImports(sandbox, child, seen, depth + 1, deadline, maxHops, tool, [...via, child.path], anyName, parsed)));
    } catch (e) {
      out.push({ path: sandbox.display(probe.real), tokens: 0, note: e instanceof UserError ? e.message : "could not be read", depth, via, rel: sandbox.display(probe.real) });
    }
  }
  return out;
}

/** A set on top of another one, which it never changes. */
export class Layer extends Set<string> {
  constructor(private readonly under: ReadonlySet<string>) {
    super();
  }
  override has(x: string): boolean {
    return super.has(x) || this.under.has(x);
  }
}

/** One warning per @import whose file does not exist, so a broken import is not just a quiet "not counted". */
export function missingImportWarnings(entries: ReadonlyArray<{ path: string; missingFrom?: { path: string; line: number } }>): string[] {
  return entries
    .filter((e) => e.missingFrom)
    .map((e) => `${e.path} (${e.missingFrom!.path}, line ${e.missingFrom!.line}) points to a file that does not exist, so nothing from it loads. Fix the path or remove the line`);
}

/**
 * Root-relative targets of a file's @imports that stay inside the root. Only the ones that load as written:
 * not "(@x.md)", and for Claude Code not x.mdc. They count from the folder the file is really in, or for Gemini
 * CLI from the one its name is in.
 */
export function importTargets(doc: Doc, tool: "claude" | "gemini" = doc.kind.kind === "gemini-md" ? "gemini" : "claude"): string[] {
  const dir = dirOf(tool === "gemini" ? doc.file.rel : (doc.file.linkTarget ?? doc.file.rel));
  const out: string[] = [];
  for (const im of importsOf(doc, tool)) {
    const p = importTarget(im, tool);
    if (!p || (tool === "claude" && !loadsByImport(p))) continue;
    if (p.startsWith("~") || p.startsWith("/") || /^[A-Za-z]:/.test(p)) continue;
    const t = path.posix.normalize(join(dir, p));
    if (t === ".." || t.startsWith("../")) continue;
    out.push(t);
  }
  return out;
}

/**
 * Whether a CLAUDE.md gives Claude Code this AGENTS.md: it is the same file (symlink), a copy with
 * the same text (some repos keep two identical files), or imports it within four hops.
 */
export async function bringsIn(files: FileIndex, claudeRel: string, agents: Doc): Promise<boolean | null> {
  const agentsReal = agents.file.real;
  const start = await files.real(claudeRel);
  if (start === null) return null;
  if (start === agentsReal) return true;
  let frontier = [claudeRel];
  const seen = new Set<string>([start]);
  for (let hop = 0; hop < VENDOR.importMaxHops && frontier.length; hop++) {
    const next: string[] = [];
    for (const rel of frontier) {
      const d = await files.doc(rel);
      if (!d) {
        if (hop === 0) return null; // the CLAUDE.md itself cannot be read: do not guess
        continue;
      }
      if (hop === 0 && d.text.trim() === agents.text.trim()) return true;
      for (const t of importTargets(d)) {
        const real = await files.real(t);
        if (real === null || seen.has(real)) continue;
        if (real === agentsReal) return true;
        seen.add(real);
        // By its real name, as in expandImports: notes.txt, a link to notes.md, is read and its imports followed.
        const to = files.sandbox.display(real).replace(/\\/g, "/");
        if (!policyRefusal(to)) next.push(to);
      }
    }
    frontier = next;
  }
  return false;
}

/** Instruction files Claude Code reads in one folder, in the order it reads them. */
export const CLAUDE_FILES = ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md"] as const;

/** CLAUDE.md, .claude/CLAUDE.md and CLAUDE.local.md of one folder, whatever is in them, links asitis doesn't open included. */
export async function claudeFilesAt(files: FileIndex, d: string): Promise<string[]> {
  const out: string[] = [];
  const there = async (dir: string, name: string): Promise<boolean> => (await files.hasFile(dir, name)) || (await files.unopened(join(dir, name))) !== null;
  if (await there(d, "CLAUDE.md")) out.push(join(d, "CLAUDE.md"));
  const dotClaude = (await files.list(d))?.get(".claude");
  if ((dotClaude === "dir" || dotClaude === "symlink") && (await there(join(d, ".claude"), "CLAUDE.md"))) out.push(join(d, ".claude/CLAUDE.md"));
  if (await there(d, "CLAUDE.local.md")) out.push(join(d, "CLAUDE.local.md"));
  return out;
}

/** False only for a file that was read and holds nothing Claude Code loads (nothingToLoad). */
const holdsText = async (files: FileIndex, rel: string): Promise<boolean> => {
  const d = await files.doc(rel);
  return !d || !nothingToLoad(d);
};

/** Files in one folder that switch off Claude Code's AGENTS.md fallback. One with nothing to load doesn't (run with 2.1.357, 28 December 2026). */
export async function claudeFilesIn(files: FileIndex, d: string): Promise<string[]> {
  const out: string[] = [];
  for (const rel of await claudeFilesAt(files, d)) if (await holdsText(files, rel)) out.push(rel);
  return out;
}

/**
 * What an AGENTS.md hangs on when one of the files that would switch it off is a link asitis doesn't open, or null
 * when none is. For an AGENTS.md that none of the others brings in. Claude Code 2.1.357 (28 December 2026) skips
 * it when the linked file holds text, and loads it when that file is blank, missing or imports it.
 */
export async function hangsOn(files: FileIndex, counting: readonly string[]): Promise<{ by: string; unless: string } | null> {
  const links: Array<{ rel: string; to: string }> = [];
  for (const rel of new Set(counting)) {
    const to = await files.unopened(rel);
    if (to !== null) links.push({ rel, to });
  }
  const first = links[0];
  if (!first) return null;
  // A CLAUDE.md that was read and holds text has switched it off already. Then only an import helps.
  const others = new Set(counting).size > links.length;
  const gone = links.some((l) => l.to.startsWith("a file outside")) ? "missing, blank" : "blank";
  if (links.length === 1) return { by: first.rel, unless: `unless ${dp(first.rel)} ${others ? "imports it" : `is ${gone} or imports it`}. ${dp(first.rel)} is a link to ${first.to}, and asitis doesn't open it` };
  const names = links.map((l) => dp(l.rel));
  const list = `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]!}`;
  return { by: first.rel, unless: `unless one of ${list} imports it${others ? "" : `, or all of them are ${gone.replace(", ", " or ")}`}. They're links to files asitis doesn't open` };
}

/** Files that switch off Claude Code's AGENTS.md fallback, from this folder up to the root, nearest first. */
export async function countingFiles(files: FileIndex, dir: string): Promise<string[]> {
  const out: string[] = [];
  const last = (rel: string): number => (rel.endsWith("/.claude/CLAUDE.md") || rel === ".claude/CLAUDE.md" ? 1 : 0);
  for (let d: string | null = dir; d !== null; d = parentOf(d)) out.push(...(await claudeFilesIn(files, d)).sort((a, b) => last(a) - last(b)));
  return out;
}

/** A CLAUDE.md, CLAUDE.local.md or AGENTS.md inside .claude/rules. Claude Code loads it as a rule like any other. */
export const namedInRules = (rel: string): boolean => /(?:^|\/)\.claude\/rules\/(?:[^\n]*\/)?(?:CLAUDE|CLAUDE\.local|AGENTS)\.md$/.test(rel);

/** The fields and the text of a file as Claude Code reads them. */
export const claudeOf = (doc: Doc): ClaudeFields => claudeFields(doc.text, doc.lines);

const held = new WeakMap<object, string[]>();

/** The patterns that make a rule wait for a matching file. None when its paths hold nothing back: no paths, ** alone, a number or a map. */
export function rulePatterns(doc: Doc): string[] {
  let out = held.get(doc.lines);
  if (!out) {
    const patterns = claudePatterns(claudeOf(doc).data["paths"]);
    held.set(doc.lines, (out = holdsNothing(patterns) ? [] : patterns));
  }
  return out;
}

const countsAs = (real: string): boolean => namedInRules(real) && !real.endsWith("/AGENTS.md");

/**
 * Rules named CLAUDE.md or CLAUDE.local.md that load when a session starts in this folder. They switch the
 * AGENTS.md fallback off as a CLAUDE.md at the start would, for every folder; one with paths, or with
 * nothing in it, doesn't (run with 2.1.357, 28 December 2026). Nor does a link by that name to a file with another
 * one, or to a CLAUDE.md outside .claude/rules (1 January 2027).
 */
export const countingRules = (docs: readonly Doc[], dir: string): string[] =>
  docs.filter((d) => !d.file.root.extra && namedInRules(d.file.rel) && countsAs(d.file.linkTarget ?? d.file.rel) && within(dir, scopeOf(d.file.rel)) && !rulePatterns(d).length && !nothingToLoad(d)).map((d) => d.file.rel);

/** The nearest folder above a file with .claude-plugin/plugin.json or marketplace.json: that manifest's path, or null. */
export async function pluginOf(files: FileIndex, rel: string): Promise<string | null> {
  for (let d: string | null = dirOf(rel); d !== null; d = parentOf(d)) {
    if (!(await files.list(d))?.has(".claude-plugin")) continue;
    for (const f of ["plugin.json", "marketplace.json"]) if (await files.hasFile(join(d, ".claude-plugin"), f)) return join(d, `.claude-plugin/${f}`);
  }
  return null;
}

export interface CodexFile {
  rel: string;
  /** Bytes Codex takes from it: 0 for an empty file, which Codex skips. */
  bytes: number;
  doc: Doc | null;
}

/** The file Codex reads in this folder (AGENTS.override.md, else AGENTS.md), or null when there is none. */
export async function codexFile(files: FileIndex, dir: string): Promise<CodexFile | null> {
  for (const name of ["AGENTS.override.md", "AGENTS.md"]) {
    if (!(await files.hasFile(dir, name))) continue;
    const d = await files.doc(join(dir, name));
    // Codex picks the first name that exists, then skips it if it is empty (agents_md.rs).
    if (!d) return null;
    return { rel: join(dir, name), bytes: d.text.trim() ? d.file.buf.length : 0, doc: d };
  }
  return null;
}

/**
 * Codex files from the project root down to, but not including, a folder, with their bytes.
 * Cached per call: every folder of a monorepo shares the files above it.
 */
export class CodexChain {
  private readonly cache = new Map<string, Array<{ rel: string; bytes: number }>>();
  constructor(
    private readonly files: FileIndex,
    /** The folder Codex treats as the project root (where the walk starts). */
    private readonly top: string = "",
  ) {}
  async above(dir: string): Promise<Array<{ rel: string; bytes: number }>> {
    const hit = this.cache.get(dir);
    if (hit) return hit;
    let out: Array<{ rel: string; bytes: number }> = [];
    const parent = parentOf(dir);
    if (parent !== null && dir !== this.top && within(parent, this.top)) {
      const up = await this.above(parent);
      const here = await codexFile(this.files, parent);
      out = here && here.bytes ? [...up, { rel: here.rel, bytes: here.bytes }] : up;
    }
    this.cache.set(dir, out);
    return out;
  }
}

/** The nearest folder at or above dir (inside the root) with a .git entry, or null when there is none. */
export async function gitRootOf(files: FileIndex, dir: string): Promise<string | null> {
  for (let d: string | null = dir; d !== null; d = parentOf(d)) if (await files.hasEntry(d, ".git")) return d;
  return null;
}

/**
 * Where a .git sits at or above a root folder, by name only: in the folder itself, above it, or nowhere.
 * "unseen" when Node's permission model won't let asitis look up there, as in the Claude Code plugin.
 */
export function gitAbove(real: string): "here" | "above" | "none" | "unseen" {
  let d = real;
  try {
    for (let i = 0; i < 64; i++) {
      if (existsSync(path.join(d, ".git"))) return i ? "above" : "here";
      const up = path.dirname(d);
      if (up === d) break;
      d = up;
    }
  } catch {
    return "unseen";
  }
  return "none";
}

/** Tokens a skill, command or subagent adds to the listing Claude Code shows the model every session. */
export function skillListingTokens(doc: Doc): number {
  const c = claudeOf(doc);
  const d = c.how === "none" || c.how === "failed" ? null : c.data;
  if (!d || d["disable-model-invocation"] === true) return 0;
  const name = String(d["name"] ?? path.posix.basename(path.posix.dirname(doc.file.rel)));
  const listing = `${String(d["description"] ?? "")} ${String(d["when_to_use"] ?? "")}`.slice(0, VENDOR.skillListingChars);
  return approxTokens(`${name}: ${listing}`) + 4;
}

export function agentListingTokens(doc: Doc): number {
  return approxTokens(String(claudeOf(doc).data["description"] ?? "")) + 4;
}
