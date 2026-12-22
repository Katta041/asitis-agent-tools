// Reads a git repository's object store directly, for `asitis budget --base <ref>`. No git binary,
// no checkout, no network: refs come from .git/HEAD, refs/ and packed-refs, objects from loose files
// and pack files (with their deltas), and nothing is ever written. Only SHA-1 repositories with the
// files backend are read; anything else gets a one-line error that says what to pass instead.

import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { constants as zc, inflateSync } from "node:zlib";
import { UserError } from "../paths.js";

export type ObjectType = "commit" | "tree" | "blob" | "tag";
const TYPES: Record<number, ObjectType> = { 1: "commit", 2: "tree", 3: "blob", 4: "tag" };
const OFS_DELTA = 6;
const REF_DELTA = 7;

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

/** Inflates a zlib stream that may have other data after it. Null when the input ends too early. */
function inflateFrom(buf: Buffer): Buffer | null {
  try {
    return inflateSync(buf);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "Z_BUF_ERROR") return null;
    throw e;
  }
}

/** The first bytes of a zlib stream, for headers: never fails on a cut stream. */
function inflateHead(buf: Buffer): Buffer {
  try {
    return inflateSync(buf, { finishFlush: zc.Z_SYNC_FLUSH });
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
    this.count = b.readUInt32BE(8 + 255 * 4);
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
    if (!(v & 0x80000000)) return v;
    const big = base + this.count * 4 + (v & 0x7fffffff) * 8;
    return b.readUInt32BE(big) * 2 ** 32 + b.readUInt32BE(big + 4);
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

function applyDelta(base: Buffer, delta: Buffer): Buffer {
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
  if (srcSize !== base.length) throw new Error("delta base size mismatch");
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
      if (off + size > base.length || o + size > dstSize) throw new Error("delta copy out of range");
      base.copy(out, o, off, off + size);
      o += size;
    } else if (op) {
      if (o + op > dstSize || i + op > delta.length) throw new Error("delta insert out of range");
      delta.copy(out, o, i, i + op);
      o += op;
      i += op;
    } else throw new Error("delta opcode 0");
  }
  if (o !== dstSize) throw new Error("delta result size mismatch");
  return out;
}

/** Size of a delta's result, from the two sizes at its start. */
function deltaResultSize(head: Buffer): number {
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

export class GitRepo {
  private packs: PackIndex[] | null = null;
  private readonly cache = new ObjectCache(64 * 1024 * 1024);
  private readonly trees = new Map<string, TreeEntry[]>();
  private shallowSet: Set<string> | null = null;
  private packedRefs: Map<string, string> | null = null;

  private constructor(
    /** The working tree top (realpath). */
    readonly top: string,
    /** .git, or .git/worktrees/<name> in a linked worktree: HEAD and per-worktree refs. */
    readonly gitDir: string,
    /** Where objects, shared refs, packed-refs and shallow live. */
    readonly commonDir: string,
    readonly reftable: boolean,
    /** A partial clone (--filter): objects may be missing until git fetches them on demand. */
    readonly partial: boolean,
  ) {}

  /** The repository that holds `dir`, searching up from it, or null when there is none. */
  static find(dir: string): GitRepo | null {
    let d = dir;
    for (;;) {
      const dotgit = path.join(d, ".git");
      let gitDir: string | null = null;
      if (isDir(dotgit)) gitDir = dotgit;
      else {
        const t = readText(dotgit);
        const m = t ? /^gitdir:\s*(.+?)\s*$/m.exec(t) : null;
        if (m) gitDir = path.resolve(d, m[1]!);
      }
      if (gitDir && isDir(gitDir)) {
        const common = readText(path.join(gitDir, "commondir"));
        const commonDir = common ? path.resolve(gitDir, common.trim()) : gitDir;
        const config = readText(path.join(commonDir, "config")) ?? "";
        if (/^\s*objectformat\s*=\s*sha256\s*$/im.test(config)) throw new UserError("this repository uses SHA-256 object names, which asitis budget --base cannot read yet");
        const reftable = /^\s*refstorage\s*=\s*reftable\s*$/im.test(config);
        let top = d;
        try {
          top = realpathSync(d);
        } catch {
          // keep the lexical path
        }
        const partial = /^\s*(promisor\s*=\s*true|partialclonefilter\s*=|partialclone\s*=)/im.test(config);
        return new GitRepo(top, gitDir, commonDir, reftable, partial);
      }
      const up = path.dirname(d);
      if (up === d) return null;
      d = up;
    }
  }

  /** True when the clone is shallow: some commits' parents were never fetched. */
  get shallow(): boolean {
    return this.shallowCommits().size > 0;
  }

  private shallowCommits(): Set<string> {
    if (!this.shallowSet) this.shallowSet = new Set((readText(path.join(this.commonDir, "shallow")) ?? "").split(/\r?\n/).filter((l) => HEX40.test(l)));
    return this.shallowSet;
  }

  close(): void {
    for (const p of this.packs ?? []) p.close();
  }

  private objectDirs(): string[] {
    const out: string[] = [];
    const add = (dir: string, depth: number): void => {
      if (out.includes(dir) || depth > 5) return;
      out.push(dir);
      for (const line of (readText(path.join(dir, "info", "alternates")) ?? "").split(/\r?\n/)) {
        const t = line.trim();
        if (t && !t.startsWith("#")) add(path.resolve(dir, t), depth + 1);
      }
    };
    add(path.join(this.commonDir, "objects"), 0);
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
        const pack = path.join(dir, "pack", `${n.slice(0, -4)}.pack`);
        if (statSync(pack, { throwIfNoEntry: false })?.isFile()) this.packs.push(new PackIndex(path.join(dir, "pack", n), pack));
      }
    }
    return this.packs;
  }

  private loosePath(sha: string): string | null {
    for (const dir of this.objectDirs()) {
      const p = path.join(dir, sha.slice(0, 2), sha.slice(2));
      if (statSync(p, { throwIfNoEntry: false })?.isFile()) return p;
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
    let i = 0;
    let c = h[i++]!;
    const type = (c >> 4) & 7;
    let size = c & 15;
    let mul = 16;
    while (c & 0x80) {
      c = h[i++]!;
      size += (c & 0x7f) * mul;
      mul *= 128;
    }
    if (type === OFS_DELTA) {
      c = h[i++]!;
      let ofs = c & 0x7f;
      while (c & 0x80) {
        c = h[i++]!;
        ofs = (ofs + 1) * 128 + (c & 0x7f);
      }
      return { type, size, dataAt: offset + i, baseOffset: offset - ofs };
    }
    if (type === REF_DELTA) return { type, size, dataAt: offset + i + 20, baseSha: h.subarray(i, i + 20).toString("hex") };
    return { type, size, dataAt: offset + i };
  }

  private inflateAt(pack: PackIndex, at: number, size: number): Buffer {
    const fd = pack.packFd();
    let want = size + 256;
    for (;;) {
      const chunk = readAt(fd, at, Math.min(want, pack.size() - at));
      const out = inflateFrom(chunk);
      if (out) return out;
      if (at + want >= pack.size()) throw new Error("pack data cut short");
      want *= 4;
    }
  }

  private readPacked(pack: PackIndex, offset: number, depth = 0): Raw {
    const key = `${pack.packPath}:${offset}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    if (depth > 10_000) throw new Error("delta chain too long");
    const h = this.packHeader(pack, offset);
    let out: Raw;
    if (h.type === OFS_DELTA || h.type === REF_DELTA) {
      let base: Raw;
      if (h.type === OFS_DELTA) base = this.readPacked(pack, h.baseOffset!, depth + 1);
      else base = this.read(h.baseSha!);
      out = { type: base.type, data: applyDelta(base.data, this.inflateAt(pack, h.dataAt, h.size)) };
    } else {
      const type = TYPES[h.type];
      if (!type) throw new Error(`unknown object type ${h.type}`);
      out = { type, data: this.inflateAt(pack, h.dataAt, h.size) };
    }
    this.cache.set(key, out);
    return out;
  }

  /** Type and size without inflating the whole object. */
  info(sha: string): { type: ObjectType; size: number } {
    const loose = this.loosePath(sha);
    if (loose) {
      const fd = openSync(loose, "r");
      try {
        const head = inflateHead(readAt(fd, 0, 512));
        const nul = head.indexOf(0);
        const m = /^(commit|tree|blob|tag) (\d+)$/.exec(head.subarray(0, nul < 0 ? 0 : nul).toString("latin1"));
        if (!m) throw new Error("bad loose object header");
        return { type: m[1] as ObjectType, size: Number(m[2]) };
      } finally {
        closeSync(fd);
      }
    }
    const p = this.findPacked(sha);
    if (!p) throw new MissingObject(sha);
    return this.packedInfo(p.pack, p.offset, 0);
  }

  private packedInfo(pack: PackIndex, offset: number, depth: number): { type: ObjectType; size: number } {
    if (depth > 10_000) throw new Error("delta chain too long");
    const h = this.packHeader(pack, offset);
    if (h.type !== OFS_DELTA && h.type !== REF_DELTA) {
      const type = TYPES[h.type];
      if (!type) throw new Error(`unknown object type ${h.type}`);
      return { type, size: h.size };
    }
    const size = deltaResultSize(inflateHead(readAt(pack.packFd(), h.dataAt, 64)));
    if (h.type === OFS_DELTA) return { type: this.packedInfo(pack, h.baseOffset!, depth + 1).type, size };
    return { type: this.info(h.baseSha!).type, size };
  }

  /** The whole object. Throws MissingObject when the repository does not have it. */
  read(sha: string): Raw {
    const loose = this.loosePath(sha);
    if (loose) {
      const all = inflateSync(readFileSync(loose));
      const nul = all.indexOf(0);
      const m = /^(commit|tree|blob|tag) (\d+)$/.exec(all.subarray(0, nul < 0 ? 0 : nul).toString("latin1"));
      if (!m) throw new Error("bad loose object header");
      return { type: m[1] as ObjectType, data: all.subarray(nul + 1) };
    }
    const p = this.findPacked(sha);
    if (!p) throw new MissingObject(sha);
    return this.readPacked(p.pack, p.offset);
  }

  /** The commit an object names, following annotated tags. */
  peelToCommit(sha: string): string {
    for (let i = 0; i < 20; i++) {
      const o = this.read(sha);
      if (o.type === "commit") return sha;
      if (o.type !== "tag") throw new UserError(`${sha.slice(0, 12)} is a ${o.type}, not a commit`);
      const m = /^object ([0-9a-f]{40})$/m.exec(o.data.toString("latin1"));
      if (!m) throw new Error("bad tag object");
      sha = m[1]!;
    }
    throw new Error("tag chain too long");
  }

  commit(sha: string): { tree: string; parents: string[] } {
    const o = this.read(sha);
    if (o.type !== "commit") throw new UserError(`${sha.slice(0, 12)} is a ${o.type}, not a commit`);
    const head = o.data.toString("latin1");
    const end = head.indexOf("\n\n");
    const lines = (end < 0 ? head : head.slice(0, end)).split("\n");
    const tree = /^tree ([0-9a-f]{40})$/.exec(lines[0] ?? "")?.[1];
    if (!tree) throw new Error("bad commit object");
    const parents = lines.map((l) => /^parent ([0-9a-f]{40})$/.exec(l)?.[1]).filter((x): x is string => !!x);
    return { tree, parents };
  }

  tree(sha: string): TreeEntry[] {
    const hit = this.trees.get(sha);
    if (hit) return hit;
    const o = this.read(sha);
    if (o.type !== "tree") throw new Error("not a tree");
    const out: TreeEntry[] = [];
    const b = o.data;
    let i = 0;
    while (i < b.length) {
      const sp = b.indexOf(0x20, i);
      const nul = b.indexOf(0, sp);
      if (sp < 0 || nul < 0 || nul + 21 > b.length) throw new Error("bad tree object");
      const mode = b.toString("latin1", i, sp);
      const name = b.toString("utf8", sp + 1, nul);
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

  // ---- refs ----

  private packed(): Map<string, string> {
    if (this.packedRefs) return this.packedRefs;
    this.packedRefs = new Map();
    for (const line of (readText(path.join(this.commonDir, "packed-refs")) ?? "").split(/\r?\n/)) {
      const m = /^([0-9a-f]{40}) (refs\/\S+)$/.exec(line);
      if (m) this.packedRefs.set(m[2]!, m[1]!);
    }
    return this.packedRefs;
  }

  /** The object a full ref name points to (refs/heads/main, HEAD, FETCH_HEAD), or null. */
  private refValue(full: string, hops = 0): string | null {
    if (hops > 10) return null;
    const perWorktree = !full.startsWith("refs/") || full.startsWith("refs/worktree/") || full.startsWith("refs/bisect/") || full.startsWith("refs/rewritten/");
    const text = readText(path.join(perWorktree ? this.gitDir : this.commonDir, ...full.split("/")));
    if (text !== null) {
      const first = text.split(/\r?\n/)[0]!.trim();
      const sym = /^ref:\s*(refs\/\S+)$/.exec(first);
      if (sym) return this.refValue(sym[1]!, hops + 1);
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
   * SHA, each optionally followed by ~N and ^N steps. Returns null when nothing has that name.
   * Throws MissingObject when the name resolves but a commit on the way is not in the clone.
   */
  resolve(rev: string): string | null {
    const m = /^(.+?)((?:~\d*|\^\d*)*)$/.exec(rev === "@" ? "HEAD" : rev.replace(/^@(?=[~^])/, "HEAD"));
    if (!m) return null;
    const name = m[1]!;
    const named = this.resolveName(name);
    if (!named) return null;
    let sha: string = this.peelToCommit(named);
    for (const step of m[2]!.match(/~\d*|\^\d*/g) ?? []) {
      const n = step.length > 1 ? Number(step.slice(1)) : 1;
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

/** git check-ref-format, strictly: no path tricks, so a name can never read a file outside .git. */
export function validRefName(name: string): boolean {
  if (!/^[A-Za-z0-9._\/+-]+$/.test(name) || name.length > 255) return false;
  if (name.startsWith("/") || name.endsWith("/") || name.startsWith("-") || name.endsWith(".") || name.endsWith(".lock")) return false;
  if (name.includes("..") || name.includes("//") || name.includes("@{")) return false;
  return name.split("/").every((c) => c.length > 0 && !c.startsWith("."));
}
