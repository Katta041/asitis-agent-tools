// budget --base against hostile or damaged .git folders (PR #86 review): sizes are capped before
// anything is inflated or allocated, loops end, reads stay inside the git folder, damaged repos are
// exit 2 with "run git fsck", and warning lines in the Markdown cannot add links or mentions.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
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
});
