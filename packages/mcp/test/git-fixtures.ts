// Hand-built .git folders for the budget --base hardening tests (from the PR #86 review). Object
// names are arbitrary: the reader never checks hashes. Only test code writes files.
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";

export const S = (c: string): string => c.repeat(40);
const hexbuf = (s: string): Buffer => Buffer.from(s, "hex");
export const MB = 1024 * 1024;

export function repo(root: string, name: string): string {
  const d = path.join(root, name);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(path.join(d, ".git", "objects", "pack"), { recursive: true });
  mkdirSync(path.join(d, ".git", "refs", "heads"), { recursive: true });
  writeFileSync(path.join(d, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n");
  writeFileSync(path.join(d, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(path.join(d, "CLAUDE.md"), "# head\nhello\n");
  return d;
}
export function loose(d: string, sha: string, type: string, data: Buffer, claim?: number): void {
  const dir = path.join(d, ".git", "objects", sha.slice(0, 2));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, sha.slice(2)), deflateSync(Buffer.concat([Buffer.from(`${type} ${claim ?? data.length}\0`), data])));
}
export const commit = (tree: string, parents: string[] = []): Buffer => Buffer.from(`tree ${tree}\n${parents.map((p) => `parent ${p}\n`).join("")}author t <t@e> 0 +0000\ncommitter t <t@e> 0 +0000\n\nm\n`);
export const tree = (entries: Array<[string, string, string]>): Buffer => Buffer.concat(entries.map(([mode, name, sha]) => Buffer.concat([Buffer.from(`${mode} ${name}\0`), hexbuf(sha)])));
export const ref = (d: string, sha: string): void => writeFileSync(path.join(d, ".git", "refs", "heads", "main"), `${sha}\n`);

export function basic(root: string, name: string, blob?: Buffer, claim?: number): string {
  const d = repo(root, name);
  loose(d, S("a"), "commit", commit(S("b")));
  loose(d, S("b"), "tree", tree([["100644", "CLAUDE.md", S("c")]]));
  if (blob) loose(d, S("c"), "blob", blob, claim);
  ref(d, S("a"));
  return d;
}

function objHeader(type: number, size: number): Buffer {
  const out: number[] = [];
  let c = (type << 4) | (size & 15);
  size = Math.floor(size / 16);
  while (size > 0) {
    out.push(c | 0x80);
    c = size & 0x7f;
    size = Math.floor(size / 128);
  }
  out.push(c);
  return Buffer.from(out);
}
function varint(n: number): Buffer {
  const o: number[] = [];
  do {
    const c = n % 128;
    n = Math.floor(n / 128);
    o.push(n > 0 ? c | 0x80 : c);
  } while (n > 0);
  return Buffer.from(o);
}
interface PackEntry {
  sha: string;
  bytes: Buffer;
  fakeOffset?: number;
  offset?: number;
}
function pack(d: string, entries: PackEntry[], opts: { fan?: number; fanFn?: (i: number) => number; cutIdx?: number } = {}): void {
  const head = Buffer.from("PACK\0\0\0\x02\0\0\0\0", "latin1");
  head.writeUInt32BE(entries.length, 8);
  const parts: Buffer[] = [head];
  let off = 12;
  for (const e of entries) {
    e.offset = e.fakeOffset ?? off;
    parts.push(e.bytes);
    off += e.bytes.length;
  }
  parts.push(Buffer.alloc(20));
  writeFileSync(path.join(d, ".git/objects/pack/pack-x.pack"), Buffer.concat(parts));
  const sorted = [...entries].sort((a, b) => (a.sha < b.sha ? -1 : 1));
  const fan = Buffer.alloc(1024);
  for (let i = 0; i < 256; i++) fan.writeUInt32BE(opts.fanFn ? opts.fanFn(i) : (opts.fan ?? sorted.filter((e) => parseInt(e.sha.slice(0, 2), 16) <= i).length), i * 4);
  const offs = Buffer.alloc(4 * sorted.length);
  sorted.forEach((e, i) => offs.writeUInt32BE(e.offset! >>> 0, i * 4));
  let idx = Buffer.concat([Buffer.from([0xff, 0x74, 0x4f, 0x63, 0, 0, 0, 2]), fan, ...sorted.map((e) => hexbuf(e.sha)), Buffer.alloc(4 * sorted.length), offs, Buffer.alloc(40)]);
  if (opts.cutIdx) idx = idx.subarray(0, opts.cutIdx);
  writeFileSync(path.join(d, ".git/objects/pack/pack-x.idx"), idx);
}
const packed = (type: number, data: Buffer, claim?: number): Buffer => Buffer.concat([objHeader(type, claim ?? data.length), deflateSync(data)]);

/** Builds one fixture by the review's name; returns the project folder. */
export function build(root: string, which: string, size = 200): string {
  switch (which) {
    case "loose-lie":
      return basic(root, which, Buffer.alloc(size * MB, "a "), 9);
    case "tree-bomb": {
      const d = repo(root, which);
      loose(d, S("a"), "commit", commit(S("b")));
      loose(d, S("b"), "tree", Buffer.alloc(size * MB, 0x61));
      ref(d, S("a"));
      return d;
    }
    case "pack-lie": {
      const d = repo(root, which);
      pack(d, [
        { sha: S("a"), bytes: packed(1, commit(S("b"))) },
        { sha: S("b"), bytes: packed(2, tree([["100644", "CLAUDE.md", S("c")]])) },
        { sha: S("c"), bytes: packed(3, Buffer.alloc(size * MB, "a "), 9) },
      ]);
      ref(d, S("a"));
      return d;
    }
    case "delta-bomb": {
      const d = repo(root, which);
      const baseSize = 4 * MB - 1;
      const ops = Array.from({ length: size }, () => Buffer.from([0x80 | 0x10 | 0x20 | 0x40, 0xff, 0xff, 0xff]));
      const delta = Buffer.concat([varint(baseSize), varint(baseSize * size), ...ops]);
      pack(d, [
        { sha: S("a"), bytes: packed(1, commit(S("b"))) },
        { sha: S("d"), bytes: packed(3, Buffer.alloc(baseSize, 0x61)) },
        { sha: S("b"), bytes: Buffer.concat([objHeader(7, delta.length), hexbuf(S("d")), deflateSync(delta)]) },
      ]);
      ref(d, S("a"));
      return d;
    }
    case "refdelta-cycle":
    case "ofs-self": {
      const d = repo(root, which);
      const delta = Buffer.concat([varint(4), varint(4), Buffer.from([0x90, 4])]);
      const bytes = which === "ofs-self" ? Buffer.concat([objHeader(6, delta.length), Buffer.from([0]), deflateSync(delta)]) : Buffer.concat([objHeader(7, delta.length), hexbuf(S("a")), deflateSync(delta)]);
      pack(d, [{ sha: S("a"), bytes }]);
      ref(d, S("a"));
      return d;
    }
    case "idx-fan2": {
      const d = repo(root, which);
      pack(d, [{ sha: S("a"), bytes: packed(1, commit(S("b"))) }], { fanFn: (i) => (i < 0xab ? 0 : 0xfffffff0) });
      ref(d, S("a"));
      return d;
    }
    case "idx-badoff":
    case "idx-big64": {
      const d = repo(root, which);
      pack(d, [{ sha: S("a"), bytes: packed(1, commit(S("b"))), fakeOffset: which === "idx-badoff" ? 0x7ffffff0 : 0x80000005 }]);
      ref(d, S("a"));
      return d;
    }
    case "idx-cut": {
      const d = repo(root, which);
      pack(d, [{ sha: S("a"), bytes: packed(1, commit(S("b"))) }], { cutIdx: 8 + 1024 + 20 });
      ref(d, S("a"));
      return d;
    }
    case "trunc-loose":
    case "garbage-loose": {
      const d = basic(root, which, Buffer.from("# x\n"));
      writeFileSync(path.join(d, ".git/objects/aa", "a".repeat(38)), which === "trunc-loose" ? deflateSync(Buffer.from("commit 100\0tree ")).subarray(0, 10) : Buffer.from("this is not zlib at all"));
      return d;
    }
    case "self-parent": {
      const d = repo(root, which);
      loose(d, S("a"), "commit", commit(S("b"), [S("a")]));
      loose(d, S("b"), "tree", tree([["100644", "CLAUDE.md", S("c")]]));
      loose(d, S("c"), "blob", Buffer.from("# base\n"));
      ref(d, S("a"));
      return d;
    }
    case "tag-loop": {
      const d = repo(root, which);
      loose(d, S("a"), "tag", Buffer.from(`object ${S("a")}\ntype tag\ntag x\n`));
      ref(d, S("a"));
      return d;
    }
    case "tree-names": {
      const d = repo(root, which);
      loose(d, S("a"), "commit", commit(S("b")));
      loose(d, S("b"), "tree", tree([["100644", "../../../../CLAUDE.md", S("c")], ["100644", "CLAUDE.md", S("c")]]));
      loose(d, S("c"), "blob", Buffer.from("# base\n"));
      ref(d, S("a"));
      return d;
    }
    case "symref-escape": {
      const d = basic(root, "symref-escape/project", Buffer.from("# base\n"));
      writeFileSync(path.join(root, "symref-escape", "outside-secret.txt"), `${S("a")}\n`);
      writeFileSync(path.join(d, ".git", "HEAD"), "ref: refs/../../../outside-secret.txt\n");
      rmSync(path.join(d, ".git/refs/heads/main"));
      return d;
    }
    case "symlink-ref": {
      const d = basic(root, "symlink-ref/project", Buffer.from("# base\n"));
      writeFileSync(path.join(root, "symlink-ref", "outside-secret.txt"), `${S("a")}\n`);
      rmSync(path.join(d, ".git/refs/heads/main"));
      symlinkSync(path.join(root, "symlink-ref", "outside-secret.txt"), path.join(d, ".git/refs/heads/main"));
      return d;
    }
  }
  throw new Error(`no fixture ${which}`);
}
