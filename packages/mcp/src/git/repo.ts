// Reads a git repository's object store directly, for `asitis budget --base <ref>`. No git binary,
// no checkout, no network: refs come from .git/HEAD, refs/ and packed-refs, objects from loose files
// and pack files (with their deltas), and nothing is ever written. Only SHA-1 repositories with the
// files backend are read; anything else gets a one-line error that says what to pass instead.
//
// The repository is untrusted input (a pull request controls nothing in .git, but a cloned or
// downloaded folder does), so every read is bounded: each inflate has a maxOutputLength and must
// produce exactly the size its header declares, blobs are held to --max-file-mb and commits, trees,
// tags and delta instructions to META_MAX, delta chains are capped and cycle-checked, and every ref,
// object and pack file must resolve (realpath) inside the git folder it was found in. Objects are
// not checked against their SHA-1: a damaged object can only give wrong counts, not a wider read.

import { closeSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { constants as zc, inflateSync } from "node:zlib";
import type { Deadline } from "../discover.js";
import { UserError } from "../paths.js";

export type ObjectType = "commit" | "tree" | "blob" | "tag";
const TYPES: Record<number, ObjectType> = { 1: "commit", 2: "tree", 3: "blob", 4: "tag" };
const OFS_DELTA = 6;
const REF_DELTA = 7;

/** Largest commit, tree, tag or delta instruction stream read (blobs use --max-file-mb). */
export const META_MAX = 32 * 1024 * 1024;
/** git's own limit on delta chain length is 4,095. */
const MAX_DELTA_DEPTH = 4096;
/** Most ~N steps followed for one revision. */
export const MAX_ANCESTOR_STEPS = 100_000;

/** A repository that cannot be read as git writes it: the caller says "run git fsck", never "report a bug". */
export class GitDamaged extends Error {}

/** An object the repository does not have. The caller turns it into a message about shallow or partial clones. */
export class MissingObject extends Error {
  constructor(readonly sha: string) {
    super(`object ${sha.slice(0, 12)} is not in this repository`);
  }
}

export interface TreeEntry {
  name: string;
  mode: string;
  sha: string;
  type: "file" | "dir" | "symlink" | "submodule";
}

function entryType(mode: string): TreeEntry["type"] {
  if (mode === "40000" || mode === "040000") return "dir";
  if (mode === "120000") return "symlink";
  if (mode === "160000") return "submodule";
  return "file";
}

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const readText = (p: string): string | null => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return null;
  }
};

const realOrNull = (p: string): string | null => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};
const within = (dir: string, p: string): boolean => {
  const rel = path.relative(dir, p);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

/**
 * Same path, as the OS spells it (realpath.native: long names and on-disk case on Windows). Not
 * inode equality: a hard link to a worktree's .git file has the inode but not the path git wrote.
 */
const samePath = (a: string, b: string): boolean => {
  try {
    const x = realpathSync.native(a);
    const y = realpathSync.native(b);
    return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
  } catch {
    return false;
  }
};

/** True when the path is a symbolic link, checked with lstat so it is never followed. */
const isLink = (p: string): boolean => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

/** Reads len bytes at pos, fewer at the end of the file. */
function readAt(fd: number, pos: number, len: number): Buffer {
  const buf = Buffer.alloc(len);
  let off = 0;
  while (off < len) {
    const n = readSync(fd, buf, off, len - off, pos + off);
    if (n === 0) break;
    off += n;
  }
  return off === len ? buf : buf.subarray(0, off);
}

/**
 * Inflates a zlib stream that may have other data after it, to exactly `size` bytes. Null when the
 * input ends too early (read more and try again); GitDamaged when the stream holds more or less
 * than the header declared, so a header that lies can never make a large buffer.
 */
function inflateExact(buf: Buffer, size: number): Buffer | null {
  let out: Buffer;
  try {
    out = inflateSync(buf, { maxOutputLength: Math.max(1, size) });
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "Z_BUF_ERROR") return null;
    if (code === "ERR_BUFFER_TOO_LARGE") throw new GitDamaged("an object is larger than its header says");
    throw new GitDamaged(`an object could not be inflated (${code ?? "zlib error"})`);
  }
  if (out.length !== size) throw new GitDamaged("an object is smaller than its header says");
  return out;
}

/** The first bytes of a zlib stream, for headers: never fails on a cut stream. */
function inflateHead(buf: Buffer): Buffer {
  try {
    // Deflate expands at most about 1,032 to 1, so 1 MB covers any 512-byte head and still bounds it.
    return inflateSync(buf, { finishFlush: zc.Z_SYNC_FLUSH, maxOutputLength: 1024 * 1024 });
  } catch {
    return Buffer.alloc(0);
  }
}

class PackIndex {
  private fd: number | null = null;
  private idx: Buffer | null = null;
  private count = 0;
  private packSize = 0;

  constructor(
    readonly idxPath: string,
    readonly packPath: string,
  ) {}

  private load(): Buffer {
    if (this.idx) return this.idx;
    const b = readFileSync(this.idxPath);
    // Version 2 only; version 1 has not been written by git since 2008.
    if (b.length < 8 + 1024 || b.readUInt32BE(0) !== 0xff744f63 || b.readUInt32BE(4) !== 2) throw new UserError("this repository has a pack index format asitis cannot read; run git gc and try again");
    // The fanout must not go down, and the file must hold every name, CRC and offset it promises,
    // so a lying count can neither send a search past the end nor make it loop for billions of steps.
    for (let i = 1; i < 256; i++) if (b.readUInt32BE(8 + i * 4) < b.readUInt32BE(8 + (i - 1) * 4)) throw new GitDamaged("a pack index has a broken fanout table");
    const count = b.readUInt32BE(8 + 255 * 4);
    if (8 + 1024 + count * 28 + 40 > b.length) throw new GitDamaged("a pack index is cut short");
    this.count = count;
    this.idx = b;
    return b;
  }

  packFd(): number {
    if (this.fd === null) {
      this.fd = openSync(this.packPath, "r");
      this.packSize = fstatSync(this.fd).size;
    }
    return this.fd;
  }

  size(): number {
    this.packFd();
    return this.packSize;
  }

  close(): void {
    if (this.fd !== null) closeSync(this.fd);
    this.fd = null;
  }

  private range(first: number): [number, number] {
    const b = this.load();
    const lo = first === 0 ? 0 : b.readUInt32BE(8 + (first - 1) * 4);
    const hi = b.readUInt32BE(8 + first * 4);
    return [lo, hi];
  }

  private nameAt(i: number): Buffer {
    const at = 8 + 1024 + i * 20;
    return this.idx!.subarray(at, at + 20);
  }

  /** Pack offset of an object, or -1. */
  offsetOf(sha: string): number {
    const want = Buffer.from(sha, "hex");
    let [lo, hi] = this.range(want[0]!);
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const c = Buffer.compare(this.nameAt(mid), want);
      if (c === 0) return this.offsetAt(mid);
      if (c < 0) lo = mid + 1;
      else hi = mid;
    }
    return -1;
  }

  private offsetAt(i: number): number {
    const b = this.idx!;
    const base = 8 + 1024 + this.count * 24;
    const v = b.readUInt32BE(base + i * 4);
    let off = v;
    if (v & 0x80000000) {
      const big = base + this.count * 4 + (v & 0x7fffffff) * 8;
      if (big + 8 > b.length - 40) throw new GitDamaged("a pack index points past its own end");
      off = b.readUInt32BE(big) * 2 ** 32 + b.readUInt32BE(big + 4);
    }
    // 12 bytes of pack header before the first object, a 20-byte checksum after the last.
    if (off < 12 || off >= this.size() - 20) throw new GitDamaged("a pack index points outside its pack");
    return off;
  }

  /** Full names starting with an even- or odd-length hex prefix, at most `limit`. */
  withPrefix(prefix: string, limit: number): string[] {
    const first = parseInt(prefix.slice(0, 2).padEnd(2, "0"), 16);
    const last = prefix.length >= 2 ? first : parseInt(prefix.slice(0, 1) + "f", 16);
    const out: string[] = [];
    for (let f = first; f <= last; f++) {
      const [lo, hi] = this.range(f);
      for (let i = lo; i < hi && out.length < limit; i++) {
        const name = this.nameAt(i).toString("hex");
        if (name.startsWith(prefix)) out.push(name);
      }
    }
    return out;
  }
}

interface Raw {
  type: ObjectType;
  data: Buffer;
}

/** Inflated objects by pack and offset, so delta chains and repeated tree reads stay cheap. */
class ObjectCache {
  private readonly map = new Map<string, Raw>();
  private bytes = 0;
  constructor(private readonly max: number) {}
  get(k: string): Raw | undefined {
    const v = this.map.get(k);
    if (v) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  set(k: string, v: Raw): void {
    if (v.data.length > this.max / 4) return;
    this.map.set(k, v);
    this.bytes += v.data.length;
    for (const [key, old] of this.map) {
      if (this.bytes <= this.max) break;
      this.map.delete(key);
      this.bytes -= old.data.length;
    }
  }
}

function applyDelta(base: Buffer, delta: Buffer, max: number): Buffer {
  let i = 0;
  const varint = (): number => {
    let v = 0;
    let mul = 1;
    let c: number;
    do {
      c = delta[i++]!;
      v += (c & 0x7f) * mul;
      mul *= 128;
    } while (c & 0x80 && i < delta.length);
    return v;
  };
  const srcSize = varint();
  const dstSize = varint();
  if (srcSize !== base.length) throw new GitDamaged("a delta does not match its base");
  if (dstSize > max) throw new GitDamaged(`a delta expands past ${Math.round(max / 1048576)} MB`);
  const out = Buffer.alloc(dstSize);
  let o = 0;
  while (i < delta.length) {
    const op = delta[i++]!;
    if (op & 0x80) {
      let off = 0;
      let size = 0;
      for (let b = 0; b < 4; b++) if (op & (1 << b)) off += delta[i++]! * 2 ** (8 * b);
      for (let b = 0; b < 3; b++) if (op & (0x10 << b)) size += delta[i++]! * 2 ** (8 * b);
      if (size === 0) size = 0x10000;
      if (off + size > base.length || o + size > dstSize) throw new GitDamaged("a delta copies out of range");
      base.copy(out, o, off, off + size);
      o += size;
    } else if (op) {
      if (o + op > dstSize || i + op > delta.length) throw new GitDamaged("a delta inserts out of range");
      delta.copy(out, o, i, i + op);
      o += op;
      i += op;
    } else throw new GitDamaged("a delta has opcode 0");
  }
  if (o !== dstSize) throw new GitDamaged("a delta result has the wrong size");
  return out;
}

/** Size of a delta's result, from the two sizes at its start. */
export function deltaResultSize(head: Buffer): number {
  let i = 0;
  const varint = (): number => {
    let v = 0;
    let mul = 1;
    let c: number;
    do {
      c = head[i++] ?? 0;
      v += (c & 0x7f) * mul;
      mul *= 128;
    } while (c & 0x80 && i < head.length);
    return v;
  };
  varint();
  return varint();
}

interface PackHeader {
  type: number;
  size: number;
  /** Where the zlib data starts. */
  dataAt: number;
  baseOffset?: number;
  baseSha?: string;
}

const HEX40 = /^[0-9a-f]{40}$/;

export interface RepoLimits {
  /** Largest blob read, in bytes: the Sandbox's --max-file-mb. */
  blobBytes: number;
  deadline?: Deadline;
}

export class GitRepo {
  private packs: PackIndex[] | null = null;
  private readonly cache = new ObjectCache(64 * 1024 * 1024);
  private readonly trees = new Map<string, TreeEntry[]>();
  private shallowSet: Set<string> | null = null;
  private packedRefs: Map<string, string> | null = null;
  private objDirs: string[] | null = null;
  /** objects/info/alternates named a folder outside this repository, which is not read. */
  skippedAlternates = false;
  limits: RepoLimits = { blobBytes: 16 * 1024 * 1024 };

  private constructor(
    /** The working tree top (realpath). */
    readonly top: string,
    /** .git, or .git/worktrees/<name> in a linked worktree: HEAD and per-worktree refs (realpath). */
    readonly gitDir: string,
    /** Where objects, shared refs, packed-refs and shallow live (realpath). */
    readonly commonDir: string,
    readonly reftable: boolean,
    /** A partial clone (--filter): objects may be missing until git fetches them on demand. */
    readonly partial: boolean,
  ) {}

  /**
   * The repository that holds `dir`, searching up from it, or null when there is none. A .git file
   * may point elsewhere only in the two layouts git itself writes: a linked worktree (the target is
   * <repo>/.git/worktrees/<name> and its gitdir file points back at this .git file) and a submodule
   * (the target is inside <superproject>/.git/modules/ of a folder above). Anything else is refused.
   */
  static find(dir: string): GitRepo | null {
    let d = dir;
    for (;;) {
      const dotgit = path.join(d, ".git");
      if (isLink(dotgit)) throw new UserError("the .git here is a symlink; git follows it, but asitis budget --base does not, so it cannot be pointed at another repository; run it from a clone or a linked worktree");
      const at = GitRepo.gitDirAt(d);
      if (at) {
        const { gitDir, commonDir, pointer } = at;
        if (pointer && !GitRepo.knownPointer(dotgit, gitDir, commonDir, d)) {
          throw new UserError(GitRepo.inWorktreeModules(gitDir) ? "this is a submodule inside a linked worktree, which asitis budget --base does not read yet; run it from the main checkout" : "the .git file here points at a git folder outside this project; asitis budget --base only follows linked worktrees and submodules");
        }
        const config = readInside(path.join(commonDir, "config"), [commonDir]) ?? "";
        if (/^\s*objectformat\s*=\s*sha256\s*$/im.test(config)) throw new UserError("this repository uses SHA-256 object names, which asitis budget --base cannot read yet");
        const reftable = /^\s*refstorage\s*=\s*reftable\s*$/im.test(config);
        const partial = /^\s*(promisor\s*=\s*true|partialclonefilter\s*=|partialclone\s*=)/im.test(config);
        return new GitRepo(realOrNull(d) ?? d, gitDir, commonDir, reftable, partial);
      }
      const up = path.dirname(d);
      if (up === d) return null;
      d = up;
    }
  }

  /** The git folder of `d` (its .git folder, or where its .git file points), or null. */
  private static gitDirAt(d: string): { gitDir: string; commonDir: string; pointer: boolean } | null {
    const dotgit = path.join(d, ".git");
    if (isLink(dotgit)) return null;
    let gitDir: string | null = null;
    let pointer = false;
    if (isDir(dotgit)) gitDir = realOrNull(dotgit);
    else {
      const t = readText(dotgit);
      const m = t ? /^gitdir:\s*(.+?)\s*$/m.exec(t) : null;
      if (m) {
        gitDir = realOrNull(path.resolve(d, m[1]!));
        pointer = true;
      }
    }
    if (!gitDir || !isDir(gitDir)) return null;
    const common = readInside(path.join(gitDir, "commondir"), [gitDir]);
    const commonDir = common ? realOrNull(path.resolve(gitDir, common.trim())) : gitDir;
    if (!commonDir) throw new UserError("the .git folder names a commondir that does not exist; run git worktree prune");
    if (commonDir !== gitDir && !within(path.join(commonDir, "worktrees"), gitDir)) throw new UserError("the .git folder's commondir points outside its repository; asitis budget --base only reads linked worktrees that git made");
    return { gitDir, commonDir, pointer };
  }

  /** <repo>/.git/worktrees/<name>/modules/...: where git keeps a submodule of a linked worktree. */
  private static inWorktreeModules(gitDir: string): boolean {
    return /[\\/]worktrees[\\/][^\\/]+[\\/]modules[\\/]/.test(gitDir);
  }

  private static knownPointer(dotgit: string, gitDir: string, commonDir: string, d: string): boolean {
    // Linked worktree: git writes the path of this .git file into <gitDir>/gitdir. The path must
    // match, not just the file: a hard link to another worktree's .git file is the same inode.
    if (commonDir !== gitDir) {
      const back = readInside(path.join(gitDir, "gitdir"), [gitDir]);
      return !!back && samePath(path.resolve(gitDir, back.trim()), dotgit);
    }
    // Submodule: <superproject>/.git/modules/<name>, with the superproject a folder above this one
    // and its .git a real folder (no symlink at .git or at modules).
    for (let a = path.dirname(d); ; a = path.dirname(a)) {
      const top = path.join(a, ".git");
      if (isDir(top) && !isLink(top)) {
        const real = realOrNull(top);
        const modules = realOrNull(path.join(top, "modules"));
        if (real && modules && !isLink(path.join(top, "modules")) && within(real, modules) && within(modules, gitDir)) return true;
      }
      if (path.dirname(a) === a) return false;
    }
  }

  /** True when the clone is shallow: some commits' parents were never fetched. */
  get shallow(): boolean {
    return this.shallowCommits().size > 0;
  }

  private shallowCommits(): Set<string> {
    if (!this.shallowSet) this.shallowSet = new Set((readInside(path.join(this.commonDir, "shallow"), [this.commonDir]) ?? "").split(/\r?\n/).filter((l) => HEX40.test(l)));
    return this.shallowSet;
  }

  close(): void {
    for (const p of this.packs ?? []) p.close();
  }

  private tick(): void {
    if (this.limits.deadline?.expired) throw new UserError("stopped at the time limit while reading git objects; pass a smaller --root");
  }

  /**
   * The object folder and the alternates inside the same repository. `git clone --reference` and
   * `--shared` write alternates that point at another repository; those are not read (see SECURITY.md).
   */
  private objectDirs(): string[] {
    if (this.objDirs) return this.objDirs;
    // objects must be a real folder inside the git folder, not a symlink to another repository's.
    const ownReal = realOrNull(path.join(this.commonDir, "objects"));
    if (ownReal && !within(this.commonDir, ownReal)) throw new UserError("the .git/objects folder here is a link to somewhere outside this repository, which asitis budget --base does not read");
    const own = ownReal;
    const out: string[] = own ? [own] : [];
    const add = (dir: string, depth: number): void => {
      for (const line of (readInside(path.join(dir, "info", "alternates"), [dir]) ?? "").split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith("#")) continue;
        const alt = path.isAbsolute(t) ? null : realOrNull(path.resolve(dir, t));
        if (!alt || !within(this.commonDir, alt) || depth >= 5) {
          this.skippedAlternates = true;
          continue;
        }
        if (out.includes(alt)) continue;
        out.push(alt);
        add(alt, depth + 1);
      }
    };
    if (own) add(own, 0);
    this.objDirs = out;
    return out;
  }

  private packList(): PackIndex[] {
    if (this.packs) return this.packs;
    this.packs = [];
    for (const dir of this.objectDirs()) {
      let names: string[] = [];
      try {
        names = readdirSync(path.join(dir, "pack"));
      } catch {
        continue;
      }
      for (const n of names.sort()) {
        if (!n.endsWith(".idx")) continue;
        const idx = realOrNull(path.join(dir, "pack", n));
        const pack = realOrNull(path.join(dir, "pack", `${n.slice(0, -4)}.pack`));
        if (!idx || !pack || !within(dir, idx) || !within(dir, pack)) continue;
        if (statSync(pack, { throwIfNoEntry: false })?.isFile()) this.packs.push(new PackIndex(idx, pack));
      }
    }
    return this.packs;
  }

  private loosePath(sha: string): string | null {
    for (const dir of this.objectDirs()) {
      const p = path.join(dir, sha.slice(0, 2), sha.slice(2));
      if (!statSync(p, { throwIfNoEntry: false })?.isFile()) continue;
      const real = realOrNull(p);
      if (real && within(dir, real)) return real;
    }
    return null;
  }

  private findPacked(sha: string): { pack: PackIndex; offset: number } | null {
    for (const pack of this.packList()) {
      const offset = pack.offsetOf(sha);
      if (offset >= 0) return { pack, offset };
    }
    return null;
  }

  has(sha: string): boolean {
    return this.loosePath(sha) !== null || this.findPacked(sha) !== null;
  }

  private packHeader(pack: PackIndex, offset: number): PackHeader {
    const fd = pack.packFd();
    const h = readAt(fd, offset, 32);
    const at = (i: number): number => {
      if (i >= h.length) throw new GitDamaged("a pack object header is cut short");
      return h[i]!;
    };
    let i = 0;
    let c = at(i++);
    const type = (c >> 4) & 7;
    let size = c & 15;
    let mul = 16;
    while (c & 0x80) {
      c = at(i++);
      size += (c & 0x7f) * mul;
      mul *= 128;
      if (mul > 2 ** 53) throw new GitDamaged("a pack object header is too long");
    }
    if (type === OFS_DELTA) {
      c = at(i++);
      let ofs = c & 0x7f;
      while (c & 0x80) {
        c = at(i++);
        ofs = (ofs + 1) * 128 + (c & 0x7f);
      }
      // The base of an offset delta always comes earlier in the same pack.
      if (ofs <= 0 || ofs >= offset) throw new GitDamaged("a pack delta points at itself or outside its pack");
      return { type, size, dataAt: offset + i, baseOffset: offset - ofs };
    }
    if (type === REF_DELTA) {
      if (i + 20 > h.length) throw new GitDamaged("a pack object header is cut short");
      return { type, size, dataAt: offset + i + 20, baseSha: h.subarray(i, i + 20).toString("hex") };
    }
    return { type, size, dataAt: offset + i };
  }

  /** Inflates `size` bytes at a pack offset, reading at most what zlib could need for that size. */
  private inflateAt(pack: PackIndex, at: number, size: number, max: number): Buffer {
    if (size > max) throw new GitDamaged(`an object is larger than ${Math.round(max / 1048576)} MB`);
    const fd = pack.packFd();
    const room = pack.size() - at;
    // Stored (uncompressed) deflate blocks add 5 bytes per 64 KB; 1 KB covers the rest.
    const most = Math.min(room, size + Math.ceil(size / 1000) + 1024);
    let want = Math.min(most, size + 256);
    for (;;) {
      const out = inflateExact(readAt(fd, at, want), size);
      if (out) return out;
      if (want >= most) throw new GitDamaged("pack data is cut short");
      want = Math.min(most, want * 4);
    }
  }

  private capFor(type: ObjectType): number {
    return type === "blob" ? this.limits.blobBytes : META_MAX;
  }

  private readPacked(pack: PackIndex, offset: number, seen: Set<string>): Raw {
    const key = `${pack.packPath}:${offset}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    if (seen.has(key)) throw new GitDamaged("a pack delta chain loops");
    if (seen.size >= MAX_DELTA_DEPTH) throw new GitDamaged("a pack delta chain is too long");
    seen.add(key);
    this.tick();
    const h = this.packHeader(pack, offset);
    let out: Raw;
    if (h.type === OFS_DELTA || h.type === REF_DELTA) {
      // The instructions first: their result size is checked before the base is read or anything allocated.
      const delta = this.inflateAt(pack, h.dataAt, h.size, META_MAX);
      const dst = deltaResultSize(delta);
      if (dst > Math.max(this.limits.blobBytes, META_MAX)) throw new GitDamaged(`a delta expands past ${Math.round(Math.max(this.limits.blobBytes, META_MAX) / 1048576)} MB`);
      const base = h.type === OFS_DELTA ? this.readPacked(pack, h.baseOffset!, seen) : this.readSeen(h.baseSha!, seen);
      out = { type: base.type, data: applyDelta(base.data, delta, this.capFor(base.type)) };
    } else {
      const type = TYPES[h.type];
      if (!type) throw new GitDamaged(`a pack holds an object of unknown type ${h.type}`);
      out = { type, data: this.inflateAt(pack, h.dataAt, h.size, this.capFor(type)) };
    }
    this.cache.set(key, out);
    return out;
  }

  private looseHeader(file: string): { type: ObjectType; size: number; headLen: number } {
    const fd = openSync(file, "r");
    try {
      const head = inflateHead(readAt(fd, 0, 512));
      const nul = head.indexOf(0);
      const m = /^(commit|tree|blob|tag) (\d{1,15})$/.exec(head.subarray(0, nul < 0 ? 0 : nul).toString("latin1"));
      if (!m) throw new GitDamaged("a loose object has a bad header");
      return { type: m[1] as ObjectType, size: Number(m[2]), headLen: nul + 1 };
    } finally {
      closeSync(fd);
    }
  }

  /** Type and size without inflating the whole object. */
  info(sha: string): { type: ObjectType; size: number } {
    const loose = this.loosePath(sha);
    if (loose) {
      const h = this.looseHeader(loose);
      return { type: h.type, size: h.size };
    }
    const p = this.findPacked(sha);
    if (!p) throw new MissingObject(sha);
    return this.packedInfo(p.pack, p.offset, new Set());
  }

  private packedInfo(pack: PackIndex, offset: number, seen: Set<string>): { type: ObjectType; size: number } {
    const key = `${pack.packPath}:${offset}`;
    if (seen.has(key)) throw new GitDamaged("a pack delta chain loops");
    if (seen.size >= MAX_DELTA_DEPTH) throw new GitDamaged("a pack delta chain is too long");
    seen.add(key);
    const h = this.packHeader(pack, offset);
    if (h.type !== OFS_DELTA && h.type !== REF_DELTA) {
      const type = TYPES[h.type];
      if (!type) throw new GitDamaged(`a pack holds an object of unknown type ${h.type}`);
      return { type, size: h.size };
    }
    const size = deltaResultSize(inflateHead(readAt(pack.packFd(), h.dataAt, 64)));
    if (h.type === OFS_DELTA) return { type: this.packedInfo(pack, h.baseOffset!, seen).type, size };
    const base = this.findPacked(h.baseSha!);
    if (base) return { type: this.packedInfo(base.pack, base.offset, seen).type, size };
    return { type: this.info(h.baseSha!).type, size };
  }

  /** The whole object. Throws MissingObject when the repository does not have it. */
  read(sha: string): Raw {
    return this.readSeen(sha, new Set());
  }

  private readSeen(sha: string, seen: Set<string>): Raw {
    if (seen.has(sha)) throw new GitDamaged("a pack delta chain loops");
    seen.add(sha);
    this.tick();
    const loose = this.loosePath(sha);
    if (loose) {
      const h = this.looseHeader(loose);
      const cap = this.capFor(h.type);
      if (h.size > cap) throw new GitDamaged(`an object is larger than ${Math.round(cap / 1048576)} MB`);
      // A zlib stream is never much bigger than what it holds; a larger file is not a git object.
      const st = statSync(loose);
      if (st.size > h.headLen + h.size + Math.ceil(h.size / 1000) + 1024) throw new GitDamaged("a loose object file is larger than its header says");
      const all = inflateExact(readFileSync(loose), h.headLen + h.size);
      if (!all) throw new GitDamaged("a loose object is cut short");
      return { type: h.type, data: all.subarray(h.headLen) };
    }
    const p = this.findPacked(sha);
    if (!p) throw new MissingObject(sha);
    return this.readPacked(p.pack, p.offset, seen);
  }

  /** The commit an object names, following annotated tags. */
  peelToCommit(sha: string): string {
    for (let i = 0; i < 20; i++) {
      const o = this.read(sha);
      if (o.type === "commit") return sha;
      if (o.type !== "tag") throw new UserError(`${sha.slice(0, 12)} is a ${o.type}, not a commit`);
      const m = /^object ([0-9a-f]{40})$/m.exec(o.data.toString("latin1"));
      if (!m) throw new GitDamaged("a tag object has no target");
      sha = m[1]!;
    }
    throw new GitDamaged("a chain of tags is more than 20 long");
  }

  commit(sha: string): { tree: string; parents: string[]; time: number } {
    const o = this.read(sha);
    if (o.type !== "commit") throw new UserError(`${sha.slice(0, 12)} is a ${o.type}, not a commit`);
    const head = o.data.toString("latin1");
    const end = head.indexOf("\n\n");
    const lines = (end < 0 ? head : head.slice(0, end)).split("\n");
    const tree = /^tree ([0-9a-f]{40})$/.exec(lines[0] ?? "")?.[1];
    if (!tree) throw new GitDamaged("a commit object has no tree");
    const parents = lines.map((l) => /^parent ([0-9a-f]{40})$/.exec(l)?.[1]).filter((x): x is string => !!x);
    const time = Number(lines.map((l) => /^committer .* (\d+) [+-]\d{4}$/.exec(l)?.[1]).find((x) => x) ?? 0);
    return { tree, parents, time };
  }

  tree(sha: string): TreeEntry[] {
    const hit = this.trees.get(sha);
    if (hit) return hit;
    const o = this.read(sha);
    if (o.type !== "tree") throw new GitDamaged("a tree entry names an object that is not a tree");
    const out: TreeEntry[] = [];
    const b = o.data;
    let i = 0;
    while (i < b.length) {
      const sp = b.indexOf(0x20, i);
      const nul = sp < 0 ? -1 : b.indexOf(0, sp);
      if (sp < 0 || nul < 0 || nul + 21 > b.length) throw new GitDamaged("a tree object is malformed");
      const mode = b.toString("latin1", i, sp);
      const name = b.toString("utf8", sp + 1, nul);
      // git fsck refuses these too; a name with a slash or a dot part would walk out of its folder.
      // A backslash is a folder separator only on Windows, where git refuses to check it out too.
      if (!name || name === "." || name === ".." || name.includes("/") || (process.platform === "win32" && name.includes("\\"))) throw new GitDamaged("a tree object has an entry named empty, \".\", \"..\" or with a slash");
      out.push({ name, mode, sha: b.toString("hex", nul + 1, nul + 21), type: entryType(mode) });
      i = nul + 21;
    }
    if (this.trees.size > 50_000) this.trees.clear();
    this.trees.set(sha, out);
    return out;
  }

  /** The tree at a folder inside a commit's tree, or null when the folder is not there. */
  subtree(treeSha: string, rel: string): string | null {
    let cur = treeSha;
    for (const part of rel.split("/").filter(Boolean)) {
      const e = this.tree(cur).find((x) => x.name === part);
      if (!e || e.type !== "dir") return null;
      cur = e.sha;
    }
    return cur;
  }

  /** The blob at a root-relative path inside a tree (no symlinks followed), or null. */
  blobAt(treeSha: string, rel: string): string | null {
    const parts = rel.split("/");
    const dir = this.subtree(treeSha, parts.slice(0, -1).join("/"));
    const e = dir ? this.tree(dir).find((x) => x.name === parts[parts.length - 1]) : undefined;
    return e && e.type === "file" ? e.sha : null;
  }

  /**
   * A merge base of two commits: the newest commit that both reach, found the way git does it
   * (walk both histories newest first, painting each commit with the side it was reached from).
   */
  mergeBase(a: string, b: string): string | null {
    const flags = new Map<string, number>();
    const queue: Array<{ sha: string; time: number }> = [];
    const push = (sha: string, f: number): void => {
      const had = flags.get(sha) ?? 0;
      if ((had | f) === had) return;
      flags.set(sha, had | f);
      queue.push({ sha, time: this.commit(sha).time });
    };
    push(a, 1);
    push(b, 2);
    let steps = 0;
    while (queue.length) {
      if (++steps > MAX_ANCESTOR_STEPS) throw new UserError("the two commits are more than 100,000 commits apart; pass the merge base itself (git merge-base)");
      queue.sort((x, y) => y.time - x.time);
      const { sha } = queue.shift()!;
      const f = flags.get(sha)!;
      if ((f & 3) === 3) return sha;
      for (const p of this.commit(sha).parents) push(p, f & 3);
    }
    return null;
  }

  /**
   * Whether `from` is `ancestor` or descends from it. Parents are matched by name, so this still
   * answers in a shallow clone that has the merge commit but not the commit it merged.
   */
  contains(ancestor: string, from: string): boolean {
    if (ancestor === from) return true;
    let since: number | null = null;
    try {
      since = this.commit(ancestor).time;
    } catch (e) {
      if (!(e instanceof MissingObject)) throw e;
      // A full clone has every ancestor of its HEAD, so no walk is needed to say no.
      if (!this.shallow) return this.commit(from).parents.includes(ancestor);
    }
    const seen = new Set([from]);
    const todo = [from];
    for (let steps = 0; todo.length && steps < MAX_ANCESTOR_STEPS; steps++) {
      const sha = todo.pop()!;
      let c: { parents: string[]; time: number };
      try {
        c = this.commit(sha);
      } catch (e) {
        if (sha !== from && e instanceof MissingObject) continue; // the edge of a shallow clone
        throw e;
      }
      // A commit a day or more older than the ancestor can't descend from it (the day is for clock skew).
      if (sha !== from && since !== null && c.time < since - 86_400) continue;
      for (const p of c.parents) {
        if (p === ancestor) return true;
        if (!seen.has(p)) {
          seen.add(p);
          todo.push(p);
        }
      }
    }
    return false;
  }

  // ---- refs ----

  private packed(): Map<string, string> {
    if (this.packedRefs) return this.packedRefs;
    this.packedRefs = new Map();
    for (const line of (readInside(path.join(this.commonDir, "packed-refs"), [this.commonDir]) ?? "").split(/\r?\n/)) {
      const m = /^([0-9a-f]{40}) (refs\/\S+)$/.exec(line);
      if (m) this.packedRefs.set(m[2]!, m[1]!);
    }
    return this.packedRefs;
  }

  /** The object a full ref name points to (refs/heads/main, HEAD, FETCH_HEAD), or null. */
  private refValue(full: string, hops = 0): string | null {
    if (hops > 10 || !validRefName(full)) return null;
    const perWorktree = !full.startsWith("refs/") || full.startsWith("refs/worktree/") || full.startsWith("refs/bisect/") || full.startsWith("refs/rewritten/");
    const dir = perWorktree ? this.gitDir : this.commonDir;
    const text = readInside(path.join(dir, ...full.split("/")), [dir]);
    if (text !== null) {
      const first = text.split(/\r?\n/)[0]!.trim();
      const sym = /^ref:\s*(refs\/\S+)$/.exec(first);
      if (sym) return validRefName(sym[1]!) ? this.refValue(sym[1]!, hops + 1) : null;
      const sha = /^([0-9a-f]{40})\b/.exec(first)?.[1];
      if (sha) return sha;
      return null;
    }
    return full.startsWith("refs/") ? (this.packed().get(full) ?? null) : null;
  }

  /** Objects whose name starts with this hex prefix (up to 2, enough to tell unique from ambiguous). */
  private byPrefix(prefix: string): string[] {
    const out = new Set<string>();
    for (const dir of this.objectDirs()) {
      if (prefix.length < 2) break;
      let names: string[] = [];
      try {
        names = readdirSync(path.join(dir, prefix.slice(0, 2)));
      } catch {
        continue;
      }
      for (const n of names) if ((prefix.slice(0, 2) + n).startsWith(prefix) && HEX40.test(prefix.slice(0, 2) + n)) out.add(prefix.slice(0, 2) + n);
    }
    for (const p of this.packList()) for (const s of p.withPrefix(prefix, 2)) out.add(s);
    return [...out].slice(0, 2);
  }

  /**
   * The commit a revision names: a branch, tag, remote branch, HEAD, FETCH_HEAD, a full or short
   * SHA, each optionally followed by ~N and ^N steps, or A...B for their merge base (B defaults to
   * HEAD). Returns null when nothing has that name. Throws MissingObject when the name resolves but
   * a commit on the way is not in the clone.
   */
  resolve(rev: string): string | null {
    const three = rev.indexOf("...");
    if (three >= 0) {
      const a = this.resolve(rev.slice(0, three) || "HEAD");
      const b = this.resolve(rev.slice(three + 3) || "HEAD");
      if (!a || !b) return null;
      const base = this.mergeBase(a, b);
      if (!base) throw new UserError(`${rev}: those commits have no history in common`);
      return base;
    }
    const m = /^(.+?)((?:~\d*|\^\d*)*)$/.exec(rev === "@" ? "HEAD" : rev.replace(/^@(?=[~^])/, "HEAD"));
    if (!m) return null;
    const name = m[1]!;
    const named = this.resolveName(name);
    if (!named) return null;
    let sha: string = this.peelToCommit(named);
    let steps = 0;
    for (const step of m[2]!.match(/~\d*|\^\d*/g) ?? []) {
      const n = step.length > 1 ? Number(step.slice(1)) : 1;
      steps += step[0] === "~" ? n : 1;
      if (steps > MAX_ANCESTOR_STEPS) throw new UserError(`${rev} goes back more than 100,000 commits; pass that commit's SHA`);
      if (step[0] === "~") {
        for (let i = 0; i < n; i++) {
          const p: string | undefined = this.commit(sha).parents[0];
          if (!p) throw new UserError(`${rev} goes back past the first commit`);
          sha = p;
        }
      } else if (n > 0) {
        const p: string | undefined = this.commit(sha).parents[n - 1];
        if (!p) throw new UserError(`${rev}: that commit has no parent number ${n}`);
        sha = p;
      }
    }
    return sha;
  }

  private resolveName(name: string): string | null {
    if (HEX40.test(name)) return name;
    if (!validRefName(name)) return null;
    // git's order (git help revisions), minus the bare name for anything but refs/... and *HEAD, so
    // a name like "config" can never read a file in .git.
    const candidates = /^[A-Z_]*HEAD$/.test(name) ? [name] : [...(name.startsWith("refs/") ? [name] : []), `refs/${name}`, `refs/tags/${name}`, `refs/heads/${name}`, `refs/remotes/${name}`, `refs/remotes/${name}/HEAD`];
    if (!this.reftable) {
      for (const c of candidates) {
        const v = this.refValue(c);
        if (v) return v;
      }
    }
    if (/^[0-9a-f]{4,39}$/.test(name)) {
      const hits = this.byPrefix(name);
      if (hits.length > 1) throw new UserError(`${name} is an ambiguous short commit name; pass more characters of the SHA`);
      if (hits.length === 1) return hits[0]!;
    }
    if (this.reftable) throw new UserError("this repository stores refs in the reftable format, which asitis cannot read; pass a commit SHA to --base instead (git rev-parse <ref>)");
    return null;
  }
}

/**
 * A small text file (a ref, packed-refs, config) that must resolve inside one of `dirs`, symlinks
 * included, so no ref name or symlinked ref can read a file outside the git folder. Null otherwise.
 */
function readInside(p: string, dirs: string[]): string | null {
  const real = realOrNull(p);
  if (!real || !dirs.some((d) => within(d, real))) return null;
  const st = statSync(real, { throwIfNoEntry: false });
  if (!st?.isFile() || st.size > 64 * 1024 * 1024) return null;
  return readText(real);
}

/** git check-ref-format, strictly: no path tricks, so a name can never read a file outside .git. */
export function validRefName(name: string): boolean {
  if (!/^[A-Za-z0-9._\/+-]+$/.test(name) || name.length > 255) return false;
  if (name.startsWith("/") || name.endsWith("/") || name.startsWith("-") || name.endsWith(".") || name.endsWith(".lock")) return false;
  if (name.includes("..") || name.includes("//") || name.includes("@{")) return false;
  return name.split("/").every((c) => c.length > 0 && !c.startsWith("."));
}
