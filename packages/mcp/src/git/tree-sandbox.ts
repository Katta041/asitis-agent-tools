// A Sandbox whose files come from one commit's tree instead of the disk, so the load model and
// budget code run unchanged on an older version of the project. It answers the same calls with the
// same refusals as the disk Sandbox (policyRefusal, the file size limit, symlinks that leave the
// root), and walkTree mirrors discover.ts walk(): same order, same skipped folders, same limits.
// test/budget-diff.test.ts checks the two agree on real checkouts.

import path from "node:path";
import { statSync, type Stats } from "node:fs";
import { ALIAS_MAX_ENTRIES, ALIAS_MAX_FILES, AMBIGUOUS_SKIP, followAgain, INSTRUCTION_FILES, linkKey, SKIP_DIRS, type Deadline, type Found, type UnlintedLink, type WalkResult } from "../discover.js";
import { dp } from "../escape.js";
import { classify, inMemoryFolder, isSteering } from "../kinds.js";
import { CAPS } from "../limits.js";
import { commonRefusal, policyRefusal, READ_POLICIES, Sandbox, UserError, type OpenedFile, type ReadClass, type Resolved, type Root, type SandboxOptions } from "../paths.js";
import { GitDamaged, MissingObject, type GitRepo, type TreeEntry } from "./repo.js";

type Look =
  | { state: "file" | "dir"; rel: string; sha: string | null; symlink: boolean }
  | { state: "missing" }
  | { state: "outside" };

const mb = (bytes: number): string => (bytes < 1024 * 1024 ? `${bytes.toLocaleString("en-US")} bytes` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

function fakeStats(size: number, dir = false): Stats {
  const s = { size, dev: 0, ino: 0, mode: dir ? 0o40755 : 0o100644, nlink: 1, mtimeMs: 0, isFile: () => !dir, isDirectory: () => dir, isSymbolicLink: () => false };
  return s as unknown as Stats;
}

/**
 * Whether this disk finds a name written in another case (macOS and Windows by default). Told from the
 * folder's own name; one without letters counts as no.
 */
function ignoresCase(dir: string): boolean {
  const name = path.basename(dir);
  const other = name === name.toUpperCase() ? name.toLowerCase() : name.toUpperCase();
  if (other === name) return false;
  try {
    const a = statSync(dir);
    const b = statSync(path.join(path.dirname(dir), other));
    return a.ino === b.ino && a.dev === b.dev;
  } catch {
    return false;
  }
}

export class TreeSandbox extends Sandbox {
  /** A link to ../skills finds the folder Skills on such a disk, so it has to in the commit too. */
  private readonly anyCase = ignoresCase(this.primary.real);

  private constructor(
    roots: Root[],
    opts: SandboxOptions,
    readonly repo: GitRepo,
    /** The tree at the root folder, or null when the folder did not exist in that commit. */
    readonly rootTree: string | null,
    /** The working copy, to read a blob with the line endings the checkout has (see withPeerEol). */
    private readonly eolPeer: Sandbox | null,
    /** The root folder's tree at HEAD, which tells a checkout's CRLF from a committed one. */
    private readonly headTree: string | null,
  ) {
    super(roots, opts);
  }

  /** A sandbox over `rootTree`, shown and resolved at the same paths as `like` (the disk sandbox). */
  static over(like: Sandbox, repo: GitRepo, rootTree: string | null, eolPeer: Sandbox | null = null, headTree: string | null = null): TreeSandbox {
    return new TreeSandbox([like.primary], { maxFileBytes: like.maxFileBytes }, repo, rootTree, eolPeer, headTree);
  }

  private entries(treeSha: string | null): TreeEntry[] {
    return treeSha ? this.repo.tree(treeSha) : [];
  }

  /** Resolves a root-relative path through the tree, following symlinks that stay inside the root. */
  look(rel: string, followLast = true): Look {
    let pending = rel.split("/").filter((p) => p && p !== ".");
    let symlink = false;
    for (let hops = 0; hops <= 40; hops++) {
      const done: string[] = [];
      let tree = this.rootTree;
      let restart: string[] | null = null;
      for (let i = 0; i < pending.length; i++) {
        const part = pending[i]!;
        if (part === "..") {
          if (!done.length) return { state: "outside" };
          done.pop();
          tree = this.rootTree;
          for (const d of done) tree = this.entries(tree).find((e) => e.name === d)?.sha ?? null;
          continue;
        }
        const here = this.entries(tree);
        const e = here.find((x) => x.name === part) ?? (symlink && this.anyCase ? here.find((x) => x.name.toLowerCase() === part.toLowerCase()) : undefined);
        if (!e) return { state: "missing" };
        const last = i === pending.length - 1;
        if (e.type === "symlink" && (!last || followLast)) {
          // git keeps a symlink's target in a blob; a real one is a short path.
          if (this.repo.info(e.sha).size > 4096) return { state: "outside" };
          const target = this.repo.read(e.sha).data.toString("utf8");
          if (!target || path.posix.isAbsolute(target) || /^[A-Za-z]:[\\/]/.test(target) || target.includes("\0")) return { state: "outside" };
          symlink = true;
          restart = [...done, ...target.split("/"), ...pending.slice(i + 1)];
          break;
        }
        if (!last) {
          if (e.type !== "dir" && e.type !== "submodule") return { state: "missing" };
          tree = e.type === "dir" ? e.sha : null;
          done.push(e.name);
          continue;
        }
        done.push(e.name);
        if (e.type === "dir" || e.type === "submodule") return { state: "dir", rel: done.join("/"), sha: e.type === "dir" ? e.sha : null, symlink };
        if (e.type === "symlink") return { state: "file", rel: done.join("/"), sha: null, symlink };
        return { state: "file", rel: done.join("/"), sha: e.sha, symlink };
      }
      if (!restart) return { state: "dir", rel: done.join("/"), sha: tree, symlink };
      pending = restart.filter((p) => p && p !== ".");
    }
    return { state: "outside" };
  }

  private input(p: unknown): string {
    if (typeof p !== "string" || p.length === 0) throw new UserError("path must be a non-empty string, relative to the allowed folder.");
    if (p.length > CAPS.maxPathChars) throw new UserError(`path is longer than ${CAPS.maxPathChars} characters.`);
    if (p.includes("\0")) throw new UserError("path contains a NUL character.");
    return p;
  }

  private abs(rel: string): string {
    return rel ? path.join(this.primary.real, ...rel.split("/")) : this.primary.real;
  }

  override throughLinks(abs: string): string | null {
    return this.lexical(abs) ? abs : null;
  }

  override async resolveReal(p: string, baseDir?: string): Promise<Resolved> {
    const input = this.input(p);
    const lex = this.lexical(input, baseDir);
    if (!lex) throw new UserError(`Refused: ${input} is outside the allowed folder.`);
    const l = this.look(lex.rel);
    if (l.state === "missing") throw new UserError(`File not found: ${input} (inside the allowed folder). Paths are relative to that folder; find_steering_files lists the steering files.`);
    if (l.state === "outside") throw new UserError(`Refused: ${input} is a symlink that resolves outside the allowed folder.`);
    return { real: this.abs(l.rel), rel: l.rel, root: this.primary };
  }

  /**
   * The first damaged or missing object a read hit. loadContext turns a failed open into "not read",
   * which would make a broken base look like a base without that file, so budgetDiff checks this
   * after the walk and fails with one line instead.
   */
  damage: Error | null = null;

  override async open(p: string, baseDir?: string): Promise<OpenedFile> {
    return this.read(p, baseDir, (rel) => policyRefusal(rel), () => this.maxFileBytes, " (raise it with --max-file-mb)", undefined, true);
  }

  override async openAs(readClass: ReadClass, p: string, opts: { baseDir?: string; headBytes?: number; grants?: ReadonlySet<string> } = {}): Promise<OpenedFile> {
    if (readClass === "markdown") return this.open(p, opts.baseDir);
    const policy = READ_POLICIES[readClass];
    const ctx = { sandbox: this, grants: opts.grants ?? new Set<string>() };
    const refuse = async (rel: string): Promise<string | null> => commonRefusal(rel) ?? (await policy.refusal(rel, ctx));
    const limit = (rel: string): number => Math.min(policy.maxBytesFor?.(rel) ?? policy.maxBytes, this.maxFileBytes);
    return this.read(p, opts.baseDir, refuse, limit, ` for ${policy.label}`, opts.headBytes, false);
  }

  private async read(...args: Parameters<TreeSandbox["readUnchecked"]>): Promise<OpenedFile> {
    try {
      return await this.readUnchecked(...args);
    } catch (e) {
      if (e instanceof GitDamaged || e instanceof MissingObject) this.damage ??= e;
      throw e;
    }
  }

  private async readUnchecked(
    p: string,
    baseDir: string | undefined,
    refuse: (rel: string) => string | null | Promise<string | null>,
    maxBytesFor: (rel: string) => number,
    limitHint: string,
    headBytes: number | undefined,
    matchEol: boolean,
  ): Promise<OpenedFile> {
    const input = this.input(p);
    const lex = this.lexical(input, baseDir);
    if (lex) {
      const early = await refuse(lex.rel || path.basename(lex.abs));
      if (early) throw new UserError(`Refused: ${early}.`);
    }
    const r = await this.resolveReal(input, baseDir);
    const refusal = await refuse(r.rel);
    if (refusal) throw new UserError(`Refused: ${refusal}${r.rel !== lex?.rel ? ` (resolved from ${input})` : ""}.`);
    const l = this.look(r.rel);
    if (l.state !== "file" || !l.sha) throw new UserError(`Not a regular file: ${input}.`);
    const size = this.repo.info(l.sha).size;
    const maxBytes = maxBytesFor(r.rel);
    if (headBytes === undefined && size > maxBytes) throw new UserError(`File too large: ${input} is ${mb(size)}; the limit is ${mb(maxBytes)}${limitHint}.`);
    let buf = this.repo.read(l.sha).data;
    if (headBytes !== undefined) buf = buf.subarray(0, Math.max(0, Math.min(buf.length, headBytes)));
    else if (matchEol && this.eolPeer && lex) buf = await this.withPeerEol(buf, lex.abs, lex.rel);
    const out: OpenedFile = { ...r, buf, stat: fakeStats(buf.length) };
    if (lex && lex.rel && lex.rel.toLowerCase() !== r.rel.toLowerCase()) {
      out.linkTarget = r.rel;
      out.rel = lex.rel;
      out.lexical = lex.abs;
    }
    return out;
  }

  /**
   * A checkout on Windows (core.autocrlf, or eol=crlf in .gitattributes) turns LF into CRLF, and the
   * token estimate counts the extra characters. When the working copy uses CRLF, and the file as
   * committed at HEAD has no CR either (so the CRLF came from the checkout, not from a commit), the
   * base is read with CRLF too, so an unchanged file never shows a change.
   */
  private async withPeerEol(buf: Buffer, abs: string, rel: string): Promise<Buffer> {
    if (buf.includes(13) || !buf.includes(10) || !this.headTree) return buf;
    const atHead = this.repo.blobAt(this.headTree, rel);
    if (!atHead || this.repo.info(atHead).size > this.maxFileBytes || this.repo.read(atHead).data.includes(13)) return buf;
    const peer = await this.eolPeer!.open(abs).catch(() => null);
    if (!peer || !peer.buf.includes(13)) return buf;
    const crlf = peer.buf.toString("latin1").split("\r\n").length - 1;
    const lf = peer.buf.toString("latin1").split("\n").length - 1;
    if (crlf * 2 < lf) return buf;
    return Buffer.from(buf.toString("latin1").replace(/\n/g, "\r\n"), "latin1");
  }

  override async listDir(p: string, baseDir?: string): Promise<{ rel: string; entries: Array<{ name: string; type: "file" | "dir" | "symlink" | "other" }>; truncated: boolean }> {
    const r = await this.resolveReal(p, baseDir);
    const parts = r.rel.toLowerCase().split("/");
    if (parts.includes(".git") || parts.includes("node_modules")) throw new UserError(`Refused: ${r.rel} is inside .git or node_modules; this server does not list them.`);
    const l = this.look(r.rel);
    if (l.state !== "dir") throw new UserError(`Could not list ${p}.`);
    const all = this.entries(l.sha);
    const entries = all.slice(0, CAPS.walkMaxEntries).map((e) => ({ name: e.name, type: e.type === "submodule" ? ("dir" as const) : e.type }));
    return { rel: r.rel, entries, truncated: all.length > entries.length };
  }

  override async probe(target: string, baseDir: string): Promise<{ state: "ok" | "missing" | "outside"; size?: number; file?: boolean; real?: string; rel?: string }> {
    const lex = this.lexical(target, baseDir);
    if (!lex) return { state: "outside" };
    const l = this.look(lex.rel);
    if (l.state === "missing") return { state: "missing" };
    if (l.state === "outside") return { state: "outside" };
    const size = l.state === "file" && l.sha ? this.repo.info(l.sha).size : 0;
    return { state: "ok", size, file: l.state === "file", real: this.abs(l.rel), rel: l.rel };
  }
}

/** Why a steering file that is a symlink is not linted, as discover.ts unlintedLink() says it. */
function unlinted(sb: TreeSandbox, rel: string): UnlintedLink | null {
  const c = classify(rel, inMemoryFolder(rel, false));
  if (!isSteering(c.kind) || policyRefusal(rel)) return null;
  const l = sb.look(rel);
  const shown = sb.display(path.join(sb.primary.real, ...rel.split("/")));
  if (l.state === "outside") return { path: shown, kind: c.kind, why: "it is a symlink to a file outside the project folder, which AsItIs does not read" };
  if (l.state !== "file") return null;
  const refused = policyRefusal(l.rel);
  if (!refused) return null;
  const notMarkdown = refused.includes("is not a markdown file");
  return { path: shown, kind: c.kind, why: `it is a symlink to ${dp(l.rel)}, which AsItIs does not read (${notMarkdown ? "it only reads markdown" : "it never reads .env files, git internals, dependencies or settings"})` };
}

/** discover.ts walk() over a commit's tree: the same files, names, skipped folders and limits. */
export function walkTree(sb: TreeSandbox, opts: { deadline?: Deadline } = {}): WalkResult {
  const maxDepth = CAPS.walkMaxDepth;
  const out: WalkResult = { files: [], aliases: [], aliasCut: false, aliasNames: [], skippedSymlinks: 0, truncated: false, cut: { depth: false, size: false, time: false }, entriesSeen: 0, unreadable: [], unlinted: [], names: [], skippedDirs: [] };
  const names = out.names!;
  const skippedDirs = out.skippedDirs!;
  const root = sb.primary;
  // real, trail, again: as in walk(), with root-relative paths.
  interface Step { sha: string | null; real: string; rel: string; depth: number; trail: readonly string[] }
  const queue: Step[] = [{ sha: sb.rootTree, real: "", rel: "", depth: 0, trail: [] }];
  const again: Step[] = [];
  const linked = new Set<string>();
  const visited = new Set<string>([""]);
  const unlintedAt = new Set<string>();
  let aliasEntries = 0;
  const holdsInstructions = (sha: string | null): boolean => !!sha && sb.repo.tree(sha).some((e) => INSTRUCTION_FILES.has(e.name));
  while (queue.length || again.length) {
    const second = !queue.length;
    const { sha, real, rel, depth, trail } = (second ? again : queue).shift()!;
    if (opts.deadline?.expired) {
      out.truncated = true;
      out.cut.time = true;
      return out;
    }
    const entries = [...(sha ? sb.repo.tree(sha) : [])].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const below: Step[] = [];
    for (const e of entries) {
      if (second) {
        if (++aliasEntries > ALIAS_MAX_ENTRIES || out.aliases.length >= ALIAS_MAX_FILES) {
          out.aliasCut = true;
          again.length = 0;
          below.length = 0;
          break;
        }
      } else if (++out.entriesSeen > CAPS.walkMaxEntries || out.files.length >= CAPS.walkMaxFiles) {
        out.truncated = true;
        out.cut.size = true;
        return out;
      }
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      let isDir = e.type === "dir" || e.type === "submodule";
      let isFile = e.type === "file";
      let dirSha: string | null = e.type === "dir" ? e.sha : null;
      let size = 0;
      let childReal = real ? `${real}/${e.name}` : e.name;
      let childTrail = trail;
      let childSecond = second;
      if (e.type === "symlink") {
        const bad = out.unlinted.length < 1000 ? unlinted(sb, childRel) : null;
        if (bad) {
          if (!unlintedAt.has(childReal)) {
            unlintedAt.add(childReal);
            out.unlinted.push(bad);
            out.skippedSymlinks++;
          }
          continue;
        }
        const l = sb.look(childRel);
        if (l.state !== "file" && l.state !== "dir") {
          if (!second) out.skippedSymlinks++;
          continue;
        }
        if (l.state === "file" && !l.sha) {
          if (!second) out.skippedSymlinks++;
          continue;
        }
        if (l.state === "dir") {
          childTrail = [real, ...trail];
          const key = linkKey(childRel, l.rel);
          if (visited.has(l.rel)) {
            if (key === null || linked.has(key) || !followAgain(childRel, l.rel, childTrail, "/")) {
              if (!second) out.skippedSymlinks++;
              continue;
            }
            childSecond = true;
          }
          if (key !== null) linked.add(key);
          visited.add(l.rel);
          childReal = l.rel;
          isDir = true;
          dirSha = l.sha;
        } else {
          isFile = true;
          childReal = l.rel;
          size = sb.repo.info(l.sha!).size;
        }
      } else if (isFile) size = -1;
      if (isDir) {
        if (SKIP_DIRS.has(e.name) && !(AMBIGUOUS_SKIP.has(e.name) && holdsInstructions(dirSha))) {
          if (!childSecond) skippedDirs.push(childRel);
          continue;
        }
        if (depth + 1 > maxDepth) {
          if (childSecond) continue;
          out.truncated = true;
          out.cut.depth = true;
          skippedDirs.push(childRel);
          continue;
        }
        (second ? below : childSecond ? again : queue).push({ sha: dirSha, real: childReal, rel: childRel, depth: depth + 1, trail: childTrail });
        continue;
      }
      if (!isFile) continue;
      (second ? out.aliasNames! : names).push(childRel);
      if (policyRefusal(childRel)) continue;
      const c = classify(childRel, inMemoryFolder(childRel, false));
      if (!isSteering(c.kind)) continue;
      if (size < 0) size = sb.repo.info(e.sha).size;
      const abs = path.join(root.real, ...childRel.split("/"));
      const f: Found = { path: sb.display(abs), rel: childRel, root, abs, real: path.join(root.real, ...childReal.split("/")), size };
      (second ? out.aliases : out.files).push(f);
    }
    if (below.length) again.unshift(...below);
  }
  return out;
}

export { MissingObject };
