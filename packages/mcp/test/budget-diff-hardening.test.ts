// budget --base against hostile or damaged .git folders (PR #86 review): sizes are capped before
// anything is inflated or allocated, loops end, reads stay inside the git folder, damaged repos are
// exit 2 with "run git fsck", and warning lines in the Markdown cannot add links or mentions.
import { spawnSync } from "node:child_process";
import { cpSync, linkSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { run as runInProcess, type CliIO } from "../src/cli/asitis.js";
import { GitDamaged, GitRepo } from "../src/git/repo.js";
import { build } from "./git-fixtures.js";
import { PKG, tempDir } from "./helpers.js";

const CLI = path.join(PKG, "dist/asitis.mjs");
const hasGit = spawnSync("git", ["--version"]).status === 0;
const canLink = process.platform !== "win32";
const t = tempDir("asitis-bdiff-hostile-");
afterAll(() => t.cleanup());

interface Ran {
  code: number;
  out: string;
  err: string;
  /** Peak resident memory of the CLI process, in MB. */
  rssMb: number;
  ms: number;
}

/** Runs the CLI bundle and reports its peak memory (process.resourceUsage().maxRSS). */
function run(cwd: string, ...args: string[]): Ran {
  const script = `process.on("exit", () => process.stderr.write("\\nRSS " + process.resourceUsage().maxRSS + "\\n")); process.argv = [process.execPath, "asitis", ...JSON.parse(process.env.ASITIS_ARGS)]; await import(process.env.ASITIS_CLI_URL);`;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd, encoding: "utf8", env: { ...process.env, ASITIS_CLI_URL: pathToFileURL(CLI).href, ASITIS_ARGS: JSON.stringify(["budget", "--root", cwd, ...args]), ASITIS_DEBUG: "" }, timeout: 60_000 });
  const m = /\nRSS (\d+)\n$/.exec(r.stderr);
  return { code: r.status ?? -1, out: r.stdout, err: m ? r.stderr.slice(0, m.index) : r.stderr, rssMb: m ? Number(m[1]) / 1024 : -1, ms: Date.now() - t0 };
}

function expectFsck(r: Ran): void {
  expect(r.code, r.err + r.out).toBe(2);
  expect(r.err).toMatch(/^asitis: --base [^\n]+: the git object store here could not be read \([^)\n]+\); run git fsck\n$/);
  expect(r.err).not.toContain(os.tmpdir());
  expect(r.err).not.toMatch(/internal error/);
}

describe("sizes are capped before anything is inflated or allocated (M1)", () => {
  // Each fixture claims a small object and holds 100 MB, or expands a delta to 256 MB. Without the
  // caps the CLI held several hundred MB and reported a 100 MB CLAUDE.md as read.
  test.each([
    ["loose-lie", 100],
    ["pack-lie", 100],
    ["tree-bomb", 100],
    ["delta-bomb", 64],
  ])("%s", (name, size) => {
    const d = build(t.dir, name, size);
    const r = run(d, "--base", "main");
    expectFsck(r);
    expect(r.rssMb, `peak RSS ${r.rssMb.toFixed(0)} MB`).toBeLessThan(220);
  });

  test("a lying blob is refused even with --max-file-mb 1", () => {
    const d = build(t.dir, "loose-lie", 20);
    expectFsck(run(d, "--base", "main", "--max-file-mb", "1"));
  });
});

describe("loops and huge counts end quickly (S1)", () => {
  test.each(["refdelta-cycle", "ofs-self"])("%s", (name) => {
    const r = run(build(t.dir, name), "--base", "main");
    expectFsck(r);
    expect(r.err).toMatch(/delta (chain loops|points at itself)/);
  });

  test("a pack index whose fanout claims 4 billion objects", () => {
    const r = run(build(t.dir, "idx-fan2"), "--base", "abcd");
    expectFsck(r);
    expect(r.ms).toBeLessThan(10_000);
  });

  test("a commit that is its own parent, with ~3000000", () => {
    const r = run(build(t.dir, "self-parent"), "--base", "main~3000000");
    expect(r.code).toBe(2);
    expect(r.err).toBe("asitis: main~3000000 goes back more than 100,000 commits; pass that commit's SHA\n");
  });
});

describe("a damaged repository is exit 2 with run git fsck (S2, S3)", () => {
  test.each(["trunc-loose", "garbage-loose", "idx-cut", "idx-big64", "idx-badoff", "tag-loop", "tree-names"])("%s", (name) => {
    expectFsck(run(build(t.dir, name), "--base", "main"));
  });
});

describe("reads stay inside the git folder (M2)", () => {
  test("a symbolic ref with .. never reads the file it names", () => {
    const r = run(build(t.dir, "symref-escape"), "--base", "HEAD");
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^asitis: --base HEAD: no branch, tag or commit by that name here/);
  });

  test.skipIf(!canLink)("a ref file that is a symlink out of .git is ignored", () => {
    const r = run(build(t.dir, "symlink-ref"), "--base", "main");
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^asitis: --base main: no branch, tag or commit by that name here/);
  });

  test.skipIf(!hasGit)("a .git file that points at another repository is refused", () => {
    const other = path.join(t.dir, "ptr-other");
    mkdirSync(other, { recursive: true });
    spawnSync("git", ["init", "-q", other]);
    const project = path.join(t.dir, "ptr-project");
    mkdirSync(project, { recursive: true });
    writeFileSync(path.join(project, ".git"), `gitdir: ${path.join(other, ".git")}\n`);
    writeFileSync(path.join(project, "CLAUDE.md"), "x\n");
    const r = run(project, "--base", "HEAD");
    expect(r.code).toBe(2);
    expect(r.err).toBe("asitis: the .git file here points at a git folder outside this project; asitis budget --base only follows linked worktrees and submodules\n");
  });

  test.skipIf(!hasGit)("objects borrowed through alternates from another repository are not read", () => {
    const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" };
    const src = path.join(t.dir, "alt-src");
    mkdirSync(src, { recursive: true });
    spawnSync("git", ["init", "-q", src], { env });
    writeFileSync(path.join(src, "CLAUDE.md"), "x\n");
    spawnSync("git", ["-C", src, "add", "-A"], { env });
    spawnSync("git", ["-C", src, "-c", "commit.gpgsign=false", "commit", "-qm", "c"], { env });
    spawnSync("git", ["clone", "-q", "--shared", src, path.join(t.dir, "alt-clone")], { env });
    const r = run(path.join(t.dir, "alt-clone"), "--base", "HEAD");
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/this clone borrows objects from another repository \(objects\/info\/alternates\), which asitis does not read; run git repack -a -d/);
  });

  // The re-check's n1 to n6: a symlink or hard link that decides where the git folder is.
  const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" };
  const g = (cwd: string, ...a: string[]): void => {
    const r = spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...a], { cwd, env: GIT_ENV, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  /** Another repository with two commits that touch CLAUDE.md, as the thing a link must not reach. */
  function other(name: string): string {
    const d = path.join(t.dir, name);
    mkdirSync(d, { recursive: true });
    g(d, "init", "-q");
    for (const n of [1, 2]) {
      writeFileSync(path.join(d, "CLAUDE.md"), `secret project rule ${n}\n`);
      g(d, "add", "-A");
      g(d, "commit", "-qm", `c${n}`);
    }
    return d;
  }
  const project = (name: string): string => {
    const d = path.join(t.dir, name);
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, "CLAUDE.md"), "x\n");
    return d;
  };

  test.skipIf(!hasGit || !canLink)("n1: .git is a symlink to another repository's .git folder", () => {
    const a = other("n1-other");
    const p = project("n1-project");
    symlinkSync(path.join(a, ".git"), path.join(p, ".git"));
    const r = run(p, "--base", "HEAD~1", "--head", "HEAD");
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^asitis: the \.git here is a symlink; git follows it, but asitis budget --base does not/);
    expect(r.out).toBe("");
  });

  test.skipIf(!hasGit || !canLink)("n6: .git is a symlink to a real linked worktree's .git file", () => {
    const a = other("n6-other");
    g(a, "worktree", "add", "-q", "-b", "wt", path.join(t.dir, "n6-wt"));
    const p = project("n6-project");
    symlinkSync(path.join(t.dir, "n6-wt", ".git"), path.join(p, ".git"));
    const r = run(p, "--base", "HEAD~1", "--head", "HEAD");
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^asitis: the \.git here is a symlink/);
  });

  test.skipIf(!hasGit || !canLink)("n5: .git is a hard link to a real linked worktree's .git file", () => {
    const a = other("n5-other");
    g(a, "worktree", "add", "-q", "-b", "wt", path.join(t.dir, "n5-wt"));
    const p = project("n5-project");
    linkSync(path.join(t.dir, "n5-wt", ".git"), path.join(p, ".git"));
    const r = run(p, "--base", "HEAD~1", "--head", "HEAD");
    expect(r.code).toBe(2);
    expect(r.err).toBe("asitis: the .git file here points at a git folder outside this project; asitis budget --base only follows linked worktrees and submodules\n");
  });

  test.skipIf(!hasGit || !canLink)("n2: .git/objects is a symlink to another repository's objects", () => {
    const a = other("n2-other");
    const p = other("n2-project");
    rmSync(path.join(p, ".git", "objects"), { recursive: true, force: true });
    symlinkSync(path.join(a, ".git", "objects"), path.join(p, ".git", "objects"));
    const r = run(p, "--base", "HEAD~1", "--head", "HEAD");
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/the \.git\/objects folder here is a link to somewhere outside this repository/);
  });

  test.skipIf(!hasGit || !canLink)("n3: a submodule pointer through a symlinked .git/modules", () => {
    const a = other("n3-other");
    const top = other("n3-top");
    const elsewhere = path.join(t.dir, "n3-elsewhere");
    mkdirSync(elsewhere, { recursive: true });
    // A git folder that looks like a submodule's, kept outside the superproject.
    cpSync(path.join(a, ".git"), path.join(elsewhere, "good"), { recursive: true });
    symlinkSync(elsewhere, path.join(top, ".git", "modules"));
    const sub = project(path.join("n3-top", "sub"));
    writeFileSync(path.join(sub, ".git"), "gitdir: ../.git/modules/good\n");
    const r = run(sub, "--base", "HEAD~1", "--head", "HEAD");
    expect(r.code).toBe(2);
    expect(r.err).toBe("asitis: the .git file here points at a git folder outside this project; asitis budget --base only follows linked worktrees and submodules\n");
    // And a real submodule layout under a real .git/modules still works.
    rmSync(path.join(top, ".git", "modules"));
    mkdirSync(path.join(top, ".git", "modules"));
    renameSync(path.join(elsewhere, "good"), path.join(top, ".git", "modules", "good"));
    const ok = run(sub, "--base", "HEAD~1", "--head", "HEAD", "--format", "json");
    expect(ok.code, ok.err).toBe(0);
  });

  test.skipIf(!hasGit)("a submodule inside a linked worktree gets its own message (re-check N2)", () => {
    const lib = other("n2w-lib");
    const top = other("n2w-top");
    g(top, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, "sub");
    g(top, "commit", "-qm", "add sub");
    const wt = path.join(t.dir, "n2w-wt");
    g(top, "worktree", "add", "-q", "-b", "wt", wt);
    g(wt, "-c", "protocol.file.allow=always", "submodule", "update", "-q", "--init");
    const r = run(path.join(wt, "sub"), "--base", "HEAD~1", "--head", "HEAD");
    expect(r.code).toBe(2);
    expect(r.err).toBe("asitis: this is a submodule inside a linked worktree, which asitis budget --base does not read yet; run it from the main checkout\n");
    expect(r.out).toBe("");
    // The same submodule in the main checkout, and the worktree itself, are read.
    for (const d of [path.join(top, "sub"), wt]) {
      const ok = run(d, "--base", "HEAD~1", "--head", "HEAD", "--format", "json");
      expect(ok.code, ok.err).toBe(0);
    }
  });
});

describe("a bug in asitis is not blamed on the repository (re-check N4)", () => {
  afterEach(() => vi.restoreAllMocks());
  /** The CLI in this process, so a git read can be made to throw. */
  async function withThrow(e: Error): Promise<{ code: number; err: string }> {
    const d = build(t.dir, "loose-lie", 1);
    vi.spyOn(GitRepo.prototype, "commit").mockImplementation(() => {
      throw e;
    });
    let err = "";
    const io: CliIO = { out: () => {}, err: (s) => void (err += s), cwd: d, nodeVersion: process.versions.node, debug: false };
    const code = await runInProcess(["budget", "--root", d, "--base", "main"], io);
    return { code, err };
  }

  test.each([new TypeError("Cannot read properties of undefined (reading 'sha')"), new RangeError("Invalid array length"), new Error("something else")])("%s says internal error", async (e) => {
    const r = await withThrow(e);
    expect(r.code).toBe(3);
    expect(r.err).toMatch(/^asitis: internal error in asitis [^\n]+Please report it at [^\n]+\n$/);
    expect(r.err).toContain(e.message);
    expect(r.err).not.toContain("git fsck");
  });

  test("a damaged object at the same place still says run git fsck", async () => {
    const r = await withThrow(new GitDamaged("a commit object has no tree"));
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/could not be read \(a commit object has no tree\); run git fsck\n$/);
  });
});
