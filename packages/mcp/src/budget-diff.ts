// asitis budget --base <ref>: the change in always-loaded tokens between a commit and the working
// tree (or a second commit with --head), per agent, per folder a session can start in, and per
// file. Both sides go through the same load model as `asitis budget`: the base is read from the git
// object store (git/repo.ts) through a TreeSandbox, so nothing is checked out and nothing is run.

import path from "node:path";
import { budgetFromContext, budgetOf, type ProjectBudget } from "./budget.js";
import type { Deadline } from "./discover.js";
import type { Doc } from "./doc.js";
import { pasteable } from "./escape.js";
import { TOOL_NAME } from "./kinds.js";
import { UNOPENED } from "./load/claude.js";
import { scopeOf } from "./load/files.js";
import { loadContext, plan, type LoadContext, type ToolId } from "./load/index.js";
import { UserError, type Sandbox } from "./paths.js";
import { GitDamaged, GitRepo, MissingObject } from "./git/repo.js";
import { TreeSandbox, walkTree } from "./git/tree-sandbox.js";

/** Most subfolders compared; a PR that touches more lists the first ones by name. */
export const MAX_DIFF_FOLDERS = 20;

export interface ToolChange {
  tool: string;
  name: string;
  base: number;
  head: number;
}

export interface FolderChange extends ToolChange {
  folder: string;
}

export interface FileChange {
  path: string;
  /** For a rename: the path at the base. */
  from?: string;
  status: "added" | "deleted" | "modified" | "renamed";
  base: number;
  head: number;
  /** Agent names that count this file at launch, on either side. */
  tools: string[];
  /** True when it loads only through an @import. */
  imported: boolean;
}

export interface SideInfo {
  /** As given (--base main), or "working tree". */
  ref: string;
  /** Full commit SHA, or null for the working tree. */
  commit: string | null;
}

export interface BudgetDiff {
  base: SideInfo;
  head: SideInfo;
  tools: ToolChange[];
  folders: FolderChange[];
  /** Subfolders with changed steering files that were not compared (over MAX_DIFF_FOLDERS). */
  foldersNotCompared: number;
  files: FileChange[];
  /** Plain sentences: files a side could not read, walks cut short. */
  warnings: string[];
}

const name = (t: string): string => TOOL_NAME[t] ?? t;
const short = (sha: string): string => sha.slice(0, 7);

/**
 * What to put after "git fetch origin" for a ref. "origin/main" is this clone's name for the remote's
 * main, so the remote is asked for main. The part after the colon creates origin/main here: without it,
 * a clone of a single branch fetches the commit and still has no origin/main.
 */
function fetchArg(ref: string): string {
  if (!pasteable(ref)) return "";
  const branch = /^(?:refs\/remotes\/)?origin\/(.+)$/.exec(ref)?.[1];
  if (branch === undefined) return ` ${ref}`;
  return branch === "HEAD" || !pasteable(branch) ? "" : ` ${branch}:refs/remotes/origin/${branch}`;
}
/** "git fetch origin main" for a name or SHA; a rev with ~ or ^ steps cannot be fetched by name. */
const fetchHint = (rev: string): string => {
  const arg = /[~^]|\.\.\./.test(rev) ? "" : fetchArg(rev);
  return `git fetch --unshallow${arg ? ` (or git fetch origin${arg})` : ""}`;
};
/** "git fetch origin main", or without the name when a shell could read something else in it. */
const fetchRef = (ref: string): string => `git fetch origin${fetchArg(ref)}`;

function missingMessage(repo: GitRepo, flag: string, rev: string): string {
  if (repo.skippedAlternates) return `${flag} ${rev}: this clone borrows objects from another repository (objects/info/alternates), which asitis does not read; run git repack -a -d to copy them in, then try again`;
  // Before shallow: more history does not bring the files a filtered clone left out.
  if (repo.partial) return `${flag} ${rev}: this is a partial clone (--filter) and the files of that commit were never downloaded; clone without --filter (in GitHub Actions, leave filter unset on actions/checkout)`;
  if (repo.shallow) return `${flag} ${rev}: that commit or its files are not in this clone, which is shallow; in GitHub Actions set fetch-depth: 0 on actions/checkout, or run ${fetchHint(rev)}`;
  return `${flag} ${rev}: this clone is missing objects for that commit; run git fetch origin and try again`;
}

function resolveRev(repo: GitRepo, flag: string, rev: string): string {
  if (!rev.trim()) throw new UserError(`${flag} needs a branch, tag or commit`);
  if (rev.includes("....")) throw new UserError(`${flag} ${rev}: too many dots; pass one commit, or two with exactly three dots between them (main...HEAD) for their merge base`);
  if (rev.replace("...", "").includes("..")) throw new UserError(`${flag} takes one commit, not a range; for a branch's changes pass ${flag} main...HEAD (their merge base)`);
  let sha: string | null;
  try {
    sha = repo.resolve(rev);
  } catch (e) {
    if (e instanceof MissingObject) throw new UserError(missingMessage(repo, flag, rev));
    throw damaged(e, flag, rev);
  }
  if (sha) return sha;
  // The name that is not here, without ~N steps: of A...B, only one side may be missing.
  const side = rev.split("...").find((r) => !repo.resolve(r || "HEAD")) ?? rev;
  const ref = side.replace(/[~^].*$/, "") || "HEAD";
  if (ref === "HEAD" || ref === "@") throw new UserError(`${flag} ${rev}: HEAD does not point at a commit here; make a first commit, or check out a branch that has one`);
  const which = ref === rev ? "" : `${ref} is `;
  // "git fetch origin main" in a clone of another branch makes no main here, only FETCH_HEAD.
  const arg = fetchArg(ref);
  const then = ref === rev && arg && !arg.includes(":") ? `, then pass ${flag} FETCH_HEAD` : "";
  if (repo.shallow) throw new UserError(`${flag} ${rev}: ${which}not found in this clone, which is shallow; in GitHub Actions set fetch-depth: 0 on actions/checkout, or run ${fetchRef(ref)}${then}`);
  throw new UserError(`${flag} ${rev}: ${which ? `${which}not a branch, tag or commit here` : "no branch, tag or commit by that name here"}; check the spelling, or run ${fetchRef(ref)} first${then}`);
}

/**
 * Anything other than a UserError or a missing object, thrown while reading git data, means the
 * repository is damaged or not one git wrote: a one-line exit 2 that says to run git fsck, never
 * "internal error, please report it". The reason never names a path.
 */
function damaged(e: unknown, flag: string, rev: string): unknown {
  if (e instanceof UserError) return e;
  // Damage: what the reader itself found, or a zlib or filesystem error while reading git data. Any
  // other error is a bug in asitis and keeps saying so.
  const code = (e as NodeJS.ErrnoException | null)?.code ?? "";
  const gitData = e instanceof GitDamaged || /^(Z_|ERR_ZLIB|ERR_BUFFER_TOO_LARGE|E[A-Z]+$)/.test(code);
  if (!gitData) return e;
  const why = (e as Error).message.replace(/(?:[A-Za-z]:\\|\/)\S*/g, "<path>").split("\n")[0]!.slice(0, 160);
  return new UserError(`${flag} ${rev}: the git object store here could not be read (${why}); run git fsck`);
}

async function treeContext(like: Sandbox, repo: GitRepo, sub: string, commit: string, eolPeer: Sandbox | null, headTree: string | null, deadline: Deadline | undefined): Promise<LoadContext> {
  const rootTree = repo.subtree(repo.commit(commit).tree, sub);
  const sb = TreeSandbox.over(like, repo, rootTree, eolPeer, headTree);
  const ctx = await loadContext(sb, deadline, walkTree(sb, deadline ? { deadline } : {}));
  if (sb.damage) throw sb.damage;
  return ctx;
}

interface FileSeen {
  tokens: number;
  tools: Set<string>;
  imported: boolean;
}

function collect(into: Map<string, FileSeen>, p: { tool: string; steps: Array<{ path: string; tokens: number; trigger: string; counted: boolean; kind: string; depth?: number }> }): void {
  for (const s of p.steps) {
    if (s.trigger !== "launch" || !s.counted || (s.kind !== "file" && s.kind !== "import")) continue;
    const seen = into.get(s.path) ?? { tokens: 0, tools: new Set<string>(), imported: true };
    seen.tokens = Math.max(seen.tokens, s.tokens);
    seen.tools.add(name(p.tool));
    if (s.kind === "file") seen.imported = false;
    into.set(s.path, seen);
  }
}

/** Lines in common over lines in either, for pairing a deleted file with an added one. */
function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const la = new Set(a.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  const lb = new Set(b.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  if (!la.size || !lb.size) return 0;
  let both = 0;
  for (const l of la) if (lb.has(l)) both++;
  return both / (la.size + lb.size - both);
}

async function textOf(ctx: LoadContext, display: string): Promise<string | null> {
  const known = ctx.docs.find((d) => d.path === display);
  if (known) return known.text;
  if (/\s\(symlink to /.test(display)) return null;
  return (await ctx.files.doc(display).catch(() => null))?.text ?? null;
}

async function pairRenames(files: FileChange[], base: LoadContext, head: LoadContext): Promise<FileChange[]> {
  const gone = files.filter((f) => f.status === "deleted").slice(0, 50);
  const added = files.filter((f) => f.status === "added").slice(0, 50);
  if (!gone.length || !added.length) return files;
  const texts = new Map<FileChange, string | null>();
  for (const f of gone) texts.set(f, await textOf(base, f.path));
  for (const f of added) texts.set(f, await textOf(head, f.path));
  const pairs: Array<{ g: FileChange; a: FileChange; s: number }> = [];
  for (const g of gone) {
    for (const a of added) {
      const tg = texts.get(g);
      const ta = texts.get(a);
      if (tg == null || ta == null) continue;
      const s = similarity(tg, ta);
      // Exact copies always pair; an edited move needs the same file name and half its lines kept.
      if (s === 1 || (s >= 0.5 && path.posix.basename(g.path) === path.posix.basename(a.path))) pairs.push({ g, a, s });
    }
  }
  pairs.sort((x, y) => y.s - x.s);
  const used = new Set<FileChange>();
  const out = files.slice();
  for (const { g, a } of pairs) {
    if (used.has(g) || used.has(a)) continue;
    used.add(g);
    used.add(a);
    const i = out.indexOf(a);
    out[i] = { ...a, from: g.path, status: "renamed", base: g.base, tools: [...new Set([...g.tools, ...a.tools])], imported: g.imported && a.imported };
    out.splice(out.indexOf(g), 1);
  }
  return out;
}

function toolIds(...budgets: ProjectBudget[]): string[] {
  const out: string[] = [];
  for (const b of budgets) for (const t of b.tools) if (!out.includes(t.tool)) out.push(t.tool);
  return out;
}

/** Subfolders whose steering files differ between the two sides: where a session start can change. */
function changedFolders(base: LoadContext, head: LoadContext): string[] {
  const texts = new Map<string, Doc>();
  for (const d of base.docs) texts.set(d.file.rel, d);
  // One comparison per pair of files, however many paths lead to them.
  const known = new Map<object, Map<object, boolean>>();
  const sameText = (a: Doc, b: Doc): boolean => {
    let row = known.get(a.lines);
    if (!row) known.set(a.lines, (row = new Map()));
    let same = row.get(b.lines);
    if (same === undefined) row.set(b.lines, (same = a.text === b.text));
    return same;
  };
  const dirs = new Set<string>();
  const seen = new Set<string>();
  for (const d of head.docs) {
    seen.add(d.file.rel);
    const was = texts.get(d.file.rel);
    if (!was || !sameText(was, d)) dirs.add(scopeOf(d.file.rel));
  }
  for (const d of base.docs) if (!seen.has(d.file.rel)) dirs.add(scopeOf(d.file.rel));
  dirs.delete("");
  return [...dirs].sort();
}

export interface DiffOptions {
  base: string;
  /** A second commit; undefined compares with the working tree. */
  head?: string;
  deadline?: Deadline;
}

/**
 * --if-contains: whether the compared side (HEAD, or --head) is the given commit or descends from it.
 * The Action asks this under pull_request_target, where the default checkout is the base branch and
 * a comparison would say "no change" whatever the pull request does. True when there is no
 * repository, so budgetDiff reports that.
 */
export function headContains(sandbox: Sandbox, commit: string, head: string | undefined, deadline?: Deadline): boolean {
  const repo = GitRepo.find(sandbox.primary.real);
  if (!repo) return true;
  const flag = head !== undefined ? "--head" : "--if-contains";
  const rev = head ?? "HEAD";
  try {
    repo.limits = { blobBytes: sandbox.maxFileBytes, ...(deadline ? { deadline } : {}) };
    return repo.contains(commit, resolveRev(repo, flag, rev));
  } catch (e) {
    if (e instanceof MissingObject) throw new UserError(missingMessage(repo, flag, rev));
    throw damaged(e, flag, rev);
  } finally {
    repo.close();
  }
}

export async function budgetDiff(sandbox: Sandbox, opts: DiffOptions): Promise<BudgetDiff> {
  const repo = GitRepo.find(sandbox.primary.real);
  if (!repo) throw new UserError("--base needs a git repository, and there is no .git folder at or above the root folder; run it inside a clone, or leave out --base");
  try {
    const sub = path.relative(repo.top, sandbox.primary.real).split(path.sep).join("/");
    if (sub === ".." || sub.startsWith("../") || path.isAbsolute(sub)) throw new UserError("the root folder is outside the git repository it was found in; pass a --root inside the repository");
    repo.limits = { blobBytes: sandbox.maxFileBytes, ...(opts.deadline ? { deadline: opts.deadline } : {}) };
    const baseSha = resolveRev(repo, "--base", opts.base);
    const headSha = opts.head !== undefined ? resolveRev(repo, "--head", opts.head) : null;
    const side = async <T>(flag: string, rev: string, f: () => Promise<T>): Promise<T> => {
      try {
        return await f();
      } catch (e) {
        if (e instanceof MissingObject) throw new UserError(missingMessage(repo, flag, rev));
        throw damaged(e, flag, rev);
      }
    };
    // For the working tree: HEAD's tree, so withPeerEol can tell a checkout's CRLF from a committed one.
    let headTree: string | null = null;
    if (!headSha) {
      try {
        const at = repo.resolve("HEAD");
        headTree = at ? repo.subtree(repo.commit(at).tree, sub) : null;
      } catch {
        headTree = null;
      }
    }
    const head = headSha ? await side("--head", opts.head!, () => treeContext(sandbox, repo, sub, headSha, null, null, opts.deadline)) : await loadContext(sandbox, opts.deadline);
    const base = await side("--base", opts.base, () => treeContext(sandbox, repo, sub, baseSha, headSha ? null : sandbox, headTree, opts.deadline));
    return await side(headSha ? "--base or --head" : "--base", headSha ? `${opts.base} or ${opts.head}` : opts.base, () => compare(base, head, { ref: opts.base, commit: baseSha }, { ref: opts.head ?? "working tree", commit: headSha }));
  } finally {
    repo.close();
  }
}

async function compare(base: LoadContext, head: LoadContext, baseInfo: SideInfo, headInfo: SideInfo): Promise<BudgetDiff> {
  const bb = await budgetFromContext(base);
  const hb = await budgetFromContext(head);
  const ids = toolIds(hb, bb);
  const total = (b: ProjectBudget, t: string): number => b.tools.find((x) => x.tool === t)?.tokens ?? 0;
  const tools: ToolChange[] = ids.map((t) => ({ tool: t, name: name(t), base: total(bb, t), head: total(hb, t) })).filter((t) => t.base > 0 || t.head > 0);

  const seenBase = new Map<string, FileSeen>();
  const seenHead = new Map<string, FileSeen>();
  for (const t of ids) {
    collect(seenBase, await plan(base, "", t as ToolId));
    collect(seenHead, await plan(head, "", t as ToolId));
  }

  const dirs = changedFolders(base, head);
  const folders: FolderChange[] = [];
  // Change per folder and tool, so a folder is listed only when it differs from the nearest folder
  // above it that was compared (the root at the top): five skill folders under one changed plugin
  // folder make one row, not six.
  const deltas = new Map<string, Map<string, number>>([["", new Map(tools.map((t) => [t.tool, t.head - t.base]))]]);
  const above = (dir: string): Map<string, number> => {
    for (let d = path.posix.dirname(dir); ; d = path.posix.dirname(d)) {
      const hit = deltas.get(d === "." ? "" : d);
      if (hit) return hit;
      if (d === "." || d === "/" || d === "") return deltas.get("")!;
    }
  };
  for (const dir of dirs.slice(0, MAX_DIFF_FOLDERS)) {
    const mine = new Map<string, number>();
    deltas.set(dir, mine);
    const parent = above(dir);
    for (const t of ids) {
      const pb = await plan(base, dir, t as ToolId);
      const ph = await plan(head, dir, t as ToolId);
      collect(seenBase, pb);
      collect(seenHead, ph);
      const b = budgetOf(pb)?.tokens ?? 0;
      const h = budgetOf(ph)?.tokens ?? 0;
      mine.set(t, h - b);
      if (b === h || h - b === (parent.get(t) ?? 0)) continue;
      folders.push({ folder: dir, tool: t, name: name(t), base: b, head: h });
    }
  }

  let files: FileChange[] = [];
  for (const p of new Set([...seenBase.keys(), ...seenHead.keys()])) {
    const b = seenBase.get(p);
    const h = seenHead.get(p);
    if (b && h && b.tokens === h.tokens) continue;
    files.push({
      path: p,
      status: !b ? "added" : !h ? "deleted" : "modified",
      base: b?.tokens ?? 0,
      head: h?.tokens ?? 0,
      tools: [...new Set([...(b?.tools ?? []), ...(h?.tools ?? [])])],
      imported: (b?.imported ?? true) && (h?.imported ?? true),
    });
  }
  files = await pairRenames(files, base, head);
  files.sort((x, y) => Math.abs(y.head - y.base) - Math.abs(x.head - x.base) || (x.path < y.path ? -1 : 1));

  const warnings: string[] = [];
  // An instruction file asitis doesn't open counts as nothing. Said only when one side has it, since that's what moves a total.
  const uncounted = (b: ProjectBudget): string[] => b.tools.flatMap((t) => t.warnings.filter((w) => w.includes(UNOPENED)));
  const side = (label: string, ctx: LoadContext, b: ProjectBudget, other: ProjectBudget): void => {
    const there = uncounted(other);
    for (const w of uncounted(b).filter((x) => !there.includes(x)).slice(0, 5)) warnings.push(`${label}: ${w}`);
    for (const s of ctx.skippedFiles.slice(0, 10)) warnings.push(`${label}: not read: ${s}`);
    if (ctx.skippedFiles.length > 10) warnings.push(`${label}: ${ctx.skippedFiles.length - 10} more files not read`);
    if (b.walkNote) warnings.push(`${label}: ${b.walkNote}`);
  };
  side(`base ${baseInfo.commit ? short(baseInfo.commit) : baseInfo.ref}`, base, bb, hb);
  side(headInfo.commit ? `head ${short(headInfo.commit)}` : "working tree", head, hb, bb);
  return { base: baseInfo, head: headInfo, tools, folders, foldersNotCompared: Math.max(0, dirs.length - MAX_DIFF_FOLDERS), files, warnings };
}
