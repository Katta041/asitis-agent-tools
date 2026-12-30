// asitis budget --base <ref>: the git object reader, the TreeSandbox, the diff and its three outputs.
// Every case builds a small repository with the git binary (the code under test never runs git),
// then compares a commit with the working tree or a second commit.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { budgetFromContext, projectBudget } from "../src/budget.js";
import { GitRepo, validRefName } from "../src/git/repo.js";
import { TreeSandbox, walkTree } from "../src/git/tree-sandbox.js";
import { loadContext } from "../src/load/index.js";
import { Sandbox } from "../src/paths.js";
import { FIXTURES, PKG, tempDir } from "./helpers.js";

const CLI = path.join(PKG, "dist/asitis.mjs");
const hasGit = spawnSync("git", ["--version"]).status === 0;
const canLink = process.platform !== "win32";
const cleanups: Array<() => void> = [];
/** A file:// URL git accepts for a local clone, with a drive letter on Windows. */
const fileUrl = (p: string): string => `file://${p.startsWith("/") ? "" : "/"}${p.split(path.sep).join("/")}`;
afterAll(() => {
  for (const c of cleanups) c();
});

interface Ran {
  code: number;
  out: string;
  err: string;
}

function cli(args: string[], cwd: string): Ran {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", env: { ...process.env, ASITIS_DEBUG: "" }, timeout: 120_000 });
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
}

const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", "-c", "core.symlinks=true", ...args], { cwd, encoding: "utf8", env: GIT_ENV });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

class Repo {
  readonly dir: string;
  constructor(dir?: string) {
    if (dir) this.dir = dir;
    else {
      const t = tempDir("asitis-bdiff-");
      cleanups.push(t.cleanup);
      this.dir = t.dir;
      git(this.dir, "init", "-q");
    }
  }
  write(files: Record<string, string | Buffer | null>): this {
    for (const [rel, body] of Object.entries(files)) {
      const p = path.join(this.dir, rel);
      if (body === null) rmSync(p, { force: true, recursive: true });
      else {
        mkdirSync(path.dirname(p), { recursive: true });
        writeFileSync(p, body);
      }
    }
    return this;
  }
  commit(msg = "c"): string {
    git(this.dir, "add", "-A");
    git(this.dir, "commit", "-qm", msg, "--allow-empty");
    return git(this.dir, "rev-parse", "HEAD");
  }
  json(...args: string[]): Record<string, any> {
    const r = cli(["budget", "--root", this.dir, "--format", "json", ...args], this.dir);
    expect(r.code, r.err).toBe(0);
    return JSON.parse(r.out);
  }
}

const words = (n: number, w = "word"): string => `${Array.from({ length: n }, () => w).join(" ")}\n`;
const tool = (j: Record<string, any>, t: string): { base: number; head: number; change: number } | undefined => j["tools"].find((x: { tool: string }) => x.tool === t);

/** The tokens `asitis budget` reports for one tool at the current checkout. */
function budgetNow(dir: string, t: string): number {
  const r = cli(["budget", "--root", dir, "--format", "json"], dir);
  expect(r.code, r.err).toBe(0);
  return JSON.parse(r.out).tools.find((x: { tool: string }) => x.tool === t)?.tokens ?? 0;
}

describe.skipIf(!hasGit)("budget --base", () => {
  test("a grown CLAUDE.md: per agent, per file, and equal to asitis budget on each side", () => {
    const r = new Repo().write({ "CLAUDE.md": words(40), "AGENTS.md": words(20, "agents") });
    const base = r.commit();
    r.write({ "CLAUDE.md": words(240) });
    const j = r.json("--base", base);
    const c = tool(j, "claude-code")!;
    expect(c.change).toBeGreaterThan(0);
    expect(c.head).toBe(budgetNow(r.dir, "claude-code"));
    expect(tool(j, "codex")!.change).toBe(0);
    expect(j["files"]).toEqual([expect.objectContaining({ path: "CLAUDE.md", status: "modified", change: c.change })]);
    expect(j["base"]).toEqual({ ref: base, commit: base });
    expect(j["head"]).toEqual({ ref: "working tree", commit: null });
    expect(j["changed"]).toBe(true);
    git(r.dir, "stash", "-q");
    expect(c.base).toBe(budgetNow(r.dir, "claude-code"));
  });

  test("no change prints that, and --head compares two commits without the working tree", () => {
    const r = new Repo().write({ "AGENTS.md": words(30) });
    const a = r.commit();
    r.write({ "AGENTS.md": words(90) });
    const b = r.commit();
    r.write({ "AGENTS.md": words(5) });
    const same = cli(["budget", "--root", r.dir, "--base", "HEAD"], r.dir);
    expect(same.code).toBe(0);
    expect(same.out).toMatch(/Codex\s+\d+ -> \d+\s+-/);
    git(r.dir, "checkout", "-q", "--", ".");
    const none = cli(["budget", "--root", r.dir, "--base", "HEAD"], r.dir);
    expect(none.out).toContain("No change in what loads at the start of a session.");
    const md = cli(["budget", "--root", r.dir, "--base", "HEAD", "--format", "md"], r.dir);
    expect(md.out).toMatch(/^### Steering file tokens\n\nNo change in always-loaded tokens \(Claude Code \d+, Codex \d+/);
    const j = r.json("--base", a, "--head", b);
    expect(j["head"]["commit"]).toBe(b);
    expect(tool(j, "codex")!.change).toBeGreaterThan(50);
  });

  test("renamed, deleted and newly imported files", () => {
    const r = new Repo().write({ "CLAUDE.md": "# Rules\n@docs/old.md\n", "docs/old.md": words(50, "style"), "AGENTS.md": words(10) });
    const base = r.commit();
    r.write({ "CLAUDE.md": "# Rules\n@docs/new.md\n@docs/extra.md\n", "docs/old.md": null, "docs/new.md": words(50, "style"), "docs/extra.md": words(30, "more"), "AGENTS.md": null });
    const j = r.json("--base", base);
    const files = j["files"] as Array<Record<string, unknown>>;
    expect(files.find((f) => f["path"] === "docs/new.md")).toMatchObject({ status: "renamed", from: "docs/old.md", imported: true, change: 0 });
    expect(files.find((f) => f["path"] === "docs/extra.md")).toMatchObject({ status: "added", imported: true, base: 0 });
    expect(files.find((f) => f["path"] === "AGENTS.md")).toMatchObject({ status: "deleted", head: 0 });
    const text = cli(["budget", "--root", r.dir, "--base", base], r.dir).out;
    expect(text).toContain("docs/old.md -> docs/new.md (renamed, imported)");
    expect(text).toContain("docs/extra.md (new, imported)");
    expect(text).toContain("AGENTS.md (deleted)");
  });

  test("an edited move pairs by file name; an unrelated delete and add stay apart", () => {
    const r = new Repo().write({ "CLAUDE.md": "@a/guide.md\n@b/notes.md\n", "a/guide.md": words(40, "guide") + "line two\nline three\n", "b/notes.md": words(30, "notes") });
    const base = r.commit();
    r.write({ "CLAUDE.md": "@c/guide.md\n@d/other.md\n", "a/guide.md": null, "c/guide.md": words(40, "guide") + "line two\nline four\n", "b/notes.md": null, "d/other.md": words(30, "other") });
    const files = r.json("--base", base)["files"] as Array<Record<string, unknown>>;
    expect(files.find((f) => f["path"] === "c/guide.md")).toMatchObject({ status: "renamed", from: "a/guide.md" });
    expect(files.find((f) => f["path"] === "d/other.md")).toMatchObject({ status: "added" });
    expect(files.find((f) => f["path"] === "b/notes.md")).toMatchObject({ status: "deleted" });
  });

  test("a subfolder AGENTS.md shows up for sessions started there, not at the root", () => {
    const r = new Repo().write({ "AGENTS.md": words(20), "packages/api/AGENTS.md": words(10, "api") });
    const base = r.commit();
    r.write({ "packages/api/AGENTS.md": words(200, "api") });
    const j = r.json("--base", base);
    expect(tool(j, "codex")!.change).toBe(0);
    const row = (j["folders"] as Array<Record<string, unknown>>).find((f) => f["folder"] === "packages/api" && f["tool"] === "codex");
    expect(row).toBeDefined();
    expect(row!["change"]).toBeGreaterThan(100);
    const md = cli(["budget", "--root", r.dir, "--base", base, "--format", "md"], r.dir).out;
    expect(md).toContain("| `packages/api` | Codex |");
    expect(md).toContain("<details><summary>Sessions started in 1 subfolder");
  });

  test("packed objects with deltas, an annotated tag, ~N and ^N, a short SHA and origin/main from packed-refs", () => {
    const r = new Repo();
    const shas: string[] = [];
    for (let i = 0; i < 8; i++) {
      r.write({ "CLAUDE.md": `${words(200 + i * 3, "same")}change ${i}\n` });
      shas.push(r.commit(`c${i}`));
    }
    git(r.dir, "tag", "-a", "v1", "-m", "v1", shas[2]!);
    git(r.dir, "repack", "-adfq", "--depth=50", "--window=50");
    git(r.dir, "prune-packed");
    const loose = r.json("--base", shas[2]!)["tools"];
    expect(r.json("--base", "v1")["tools"]).toEqual(loose);
    expect(r.json("--base", "HEAD~5")["tools"]).toEqual(loose);
    expect(r.json("--base", "HEAD^^^^^")["tools"]).toEqual(loose);
    expect(r.json("--base", shas[2]!.slice(0, 9))["tools"]).toEqual(loose);
    expect(r.json("--base", "main~5")["base"]["commit"]).toBe(shas[2]);
    const clone = tempDir("asitis-bdiff-clone-");
    cleanups.push(clone.cleanup);
    git(clone.dir, "clone", "-q", r.dir, "c");
    const c = new Repo(path.join(clone.dir, "c"));
    c.write({ "CLAUDE.md": words(10) });
    const j = c.json("--base", "origin/main");
    expect(j["base"]["commit"]).toBe(shas[7]);
    expect(tool(j, "claude-code")!.change).toBeLessThan(0);
  });

  test("a merge commit's second parent with ^2", () => {
    const r = new Repo().write({ "AGENTS.md": words(10) });
    r.commit();
    git(r.dir, "checkout", "-qb", "side");
    r.write({ "AGENTS.md": words(100) });
    const side = r.commit("side");
    git(r.dir, "checkout", "-q", "main");
    r.write({ "CLAUDE.md": words(5) });
    r.commit("main");
    git(r.dir, "merge", "-q", "--no-ff", "-m", "merge", "side");
    expect(r.json("--base", "HEAD^2")["base"]["commit"]).toBe(side);
  });

  test("a linked worktree reads HEAD from its own git folder and objects from the main one", () => {
    const r = new Repo().write({ "CLAUDE.md": words(20) });
    const base = r.commit();
    const wt = tempDir("asitis-bdiff-wt-");
    cleanups.push(wt.cleanup);
    const where = path.join(wt.dir, "w");
    git(r.dir, "worktree", "add", "-q", "-b", "feature", where);
    const w = new Repo(where).write({ "CLAUDE.md": words(80) });
    const j = w.json("--base", "main");
    expect(j["base"]["commit"]).toBe(base);
    expect(tool(j, "claude-code")!.change).toBeGreaterThan(0);
    w.commit();
    expect(w.json("--base", "HEAD~1")["base"]["commit"]).toBe(base);
  });

  test("a --root inside the repository compares that folder only", () => {
    const r = new Repo().write({ "CLAUDE.md": words(300), "app/CLAUDE.md": words(10) });
    const base = r.commit();
    r.write({ "app/CLAUDE.md": words(60), "CLAUDE.md": words(5) });
    const res = cli(["budget", "--root", "app", "--base", base, "--format", "json"], r.dir);
    expect(res.code, res.err).toBe(0);
    const j = JSON.parse(res.out);
    expect(j.files.map((f: { path: string }) => f.path)).toEqual(["CLAUDE.md"]);
    git(r.dir, "stash", "-q");
    expect(tool(j, "claude-code")!.base).toBe(budgetNow(path.join(r.dir, "app"), "claude-code"));
  });

  test.skipIf(!canLink)("a CLAUDE.md symlink to AGENTS.md at the base, and a symlink out of the root", () => {
    const r = new Repo().write({ "AGENTS.md": words(40) });
    symlinkSync("AGENTS.md", path.join(r.dir, "CLAUDE.md"));
    symlinkSync("../../outside.md", path.join(r.dir, "GEMINI.md"));
    const base = r.commit();
    rmSync(path.join(r.dir, "CLAUDE.md"));
    r.write({ "CLAUDE.md": words(40) });
    const j = r.json("--base", base);
    expect(tool(j, "claude-code")!.base).toBe(tool(j, "claude-code")!.head);
    git(r.dir, "stash", "-q");
    expect(tool(j, "claude-code")!.base).toBe(budgetNow(r.dir, "claude-code"));
  });

  test("a file over --max-file-mb at the base is reported, not read, and the run still exits 0", () => {
    const r = new Repo().write({ "CLAUDE.md": "x".repeat(1_200_000), "AGENTS.md": words(10) });
    const base = r.commit();
    r.write({ "CLAUDE.md": words(10) });
    const res = cli(["budget", "--root", r.dir, "--base", base, "--max-file-mb", "1"], r.dir);
    expect(res.code, res.err).toBe(0);
    expect(res.out).toMatch(/warning: base [0-9a-f]{7}: not read: CLAUDE\.md: File too large: CLAUDE\.md is 1\.1 MB; the limit is 1\.0 MB/);
  });

  test("a binary file named CLAUDE.md is read the same on both sides", () => {
    const bin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 0xff, 0xfe, 1, 2, 3]);
    const r = new Repo().write({ "CLAUDE.md": bin });
    const base = r.commit();
    const j = r.json("--base", base);
    expect(j["changed"]).toBe(false);
  });

  test("CRLF in the working copy against an LF blob is not a change", () => {
    const r = new Repo().write({ "CLAUDE.md": "one\ntwo\nthree\nfour\n".repeat(50) });
    const base = r.commit();
    r.write({ "CLAUDE.md": "one\r\ntwo\r\nthree\r\nfour\r\n".repeat(50) });
    expect(r.json("--base", base)["changed"]).toBe(false);
  });

  test("mdCode keeps a backslash from undoing the escaped |", async () => {
    const { mdCode } = await import("../src/cli/budget-diff.js");
    expect(mdCode("a\\|b`c")).toBe("`a\\\\\\|b'c`");
  });

  test("warning lines in the Markdown are code spans too: no mention, autolink or HTML (review M3)", () => {
    const r = new Repo().write({ "AGENTS.md": words(5) });
    const base = r.commit();
    const names = process.platform === "win32" ? ["@octocat x", "www.evil.example", "#1 tada ~~x~~"] : ["@octocat x", "www.evil.example", "<a href=https:/evil.example/x>click here</a>", "back\\slash `tick`"];
    const big = "x".repeat(1_200_000);
    r.write(Object.fromEntries(names.map((n) => [`${n}/CLAUDE.md`, big])));
    const head = r.commit();
    const res = cli(["budget", "--root", r.dir, "--base", base, "--head", head, "--format", "md", "--max-file-mb", "1"], r.dir);
    expect(res.code, res.err).toBe(0);
    const md = res.out;
    const warnings = md.split("\n").filter((l) => l.startsWith("- "));
    expect(warnings.length, md).toBe(names.length);
    for (const w of warnings) {
      expect(w).toMatch(/^- `[^`]+`$/);
      expect(w).toContain("File too large");
    }
  });

  test("a commit that really changes LF to CRLF still shows, as with --head (review S7)", () => {
    const r = new Repo().write({ "AGENTS.md": "one\ntwo\nthree\nfour\n".repeat(20) });
    r.commit();
    r.write({ "AGENTS.md": "one\r\ntwo\r\nthree\r\nfour\r\n".repeat(20) });
    r.commit();
    const wt = r.json("--base", "HEAD~1");
    const two = r.json("--base", "HEAD~1", "--head", "HEAD");
    expect(tool(wt, "codex")!.change).toBeGreaterThan(0);
    expect(wt["tools"]).toEqual(two["tools"]);
  });

  test("main...HEAD compares with the merge base, so later commits on main do not show reversed", () => {
    const r = new Repo().write({ "AGENTS.md": words(10) });
    const fork = r.commit();
    git(r.dir, "checkout", "-qb", "feature");
    r.write({ "CLAUDE.md": words(30) });
    r.commit();
    git(r.dir, "checkout", "-q", "main");
    r.write({ "AGENTS.md": words(400) });
    r.commit();
    git(r.dir, "checkout", "-q", "feature");
    const j = r.json("--base", "main...HEAD");
    expect(j["base"]["commit"]).toBe(fork);
    expect(tool(j, "codex")!.change).toBe(0);
    expect(r.json("--base", "main...")["base"]["commit"]).toBe(fork);
  });

  test("Markdown escapes file names from the pull request", () => {
    const r = new Repo().write({ "AGENTS.md": words(5) });
    const base = r.commit();
    const odd = process.platform === "win32" ? "x`y@all[z](e)" : "x`y|@all<img>[z](e)";
    r.write({ [`${odd}/AGENTS.md`]: words(20) });
    const md = cli(["budget", "--root", r.dir, "--base", base, "--format", "md"], r.dir).out;
    const row = md.split("\n").find((l) => l.includes("AGENTS.md"));
    expect(row, md).toBeDefined();
    // One code span per name, so no link, mention or tag renders; a | would end the cell.
    expect(row).toMatch(/^\| `x'y/);
    expect(row).not.toMatch(/(?<!\\)\|@all/);
    expect(md).toMatch(/^\| `x'y[^`]*` \| Codex \|/m);
  });
});

describe.skipIf(!hasGit)("budget --base errors are one actionable line", () => {
  const expectLine = (r: Ran, re: RegExp): void => {
    expect(r.code, r.out).toBe(2);
    expect(r.out).toBe("");
    expect(r.err).toMatch(/^asitis: [^\n]+\n$/);
    expect(r.err).toMatch(re);
    expect(r.err).not.toContain(os.tmpdir());
  };

  test("no repository", () => {
    const t = tempDir("asitis-bdiff-nogit-");
    cleanups.push(t.cleanup);
    writeFileSync(path.join(t.dir, "CLAUDE.md"), "x\n");
    // A temp folder can sit inside a repository on some machines; only check when it does not.
    if (GitRepo.find(t.dir)) return;
    expectLine(cli(["budget", "--root", t.dir, "--base", "main"], t.dir), /--base needs a git repository, and there is no \.git folder/);
  });

  test("following the hint for a plain branch name works in a single-branch clone, shallow or not", () => {
    const r = new Repo();
    r.write({ "CLAUDE.md": "x\n" }).commit();
    const git = (cwd: string, ...a: string[]) => spawnSync("git", a, { cwd, encoding: "utf8" });
    const base = git(r.dir, "rev-parse", "--abbrev-ref", "HEAD").stdout.trim();
    git(r.dir, "checkout", "-qb", "feature");
    r.write({ "CLAUDE.md": "x\ny\n" }).commit();
    for (const depth of [[], ["--depth", "1"]]) {
      const t = tempDir("asitis-bdiff-single-");
      cleanups.push(t.cleanup);
      expect(git(t.dir, "clone", "-q", "--single-branch", ...depth, "-b", "feature", pathToFileURL(r.dir).href, "c").status).toBe(0);
      const c = path.join(t.dir, "c");
      const before = cli(["budget", "--root", c, "--base", base], c);
      expectLine(before, /, then pass --base FETCH_HEAD\n$/);
      const cmd = /run git (fetch origin \S+?)(?: first)?, then/.exec(before.err)![1]!;
      expect(git(c, ...cmd.split(" ")).status).toBe(0);
      expect(cli(["budget", "--root", c, "--base", "FETCH_HEAD"], c).code).toBe(0);
    }
  });

  test("unknown ref, empty repo, range, bad names", () => {
    const r = new Repo();
    expectLine(cli(["budget", "--root", r.dir, "--base", "HEAD"], r.dir), /--base HEAD: HEAD does not point at a commit here; make a first commit, or check out a branch that has one/);
    r.write({ "CLAUDE.md": "x\n" }).commit();
    expectLine(cli(["budget", "--root", r.dir, "--base", "nope"], r.dir), /--base nope: no branch, tag or commit/);
    expectLine(cli(["budget", "--root", r.dir, "--base", "main..HEAD"], r.dir), /--base takes one commit, not a range/);
    expectLine(cli(["budget", "--root", r.dir, "--base", "main....HEAD"], r.dir), /--base main\.\.\.\.HEAD: too many dots; pass one commit, or two with exactly three dots/);
    expectLine(cli(["budget", "--root", r.dir, "--base", "main...nope"], r.dir), /--base main\.\.\.nope: nope is not a branch, tag or commit here; check the spelling, or run git fetch origin nope first/);
    expectLine(cli(["budget", "--root", r.dir, "--base", "nope~2"], r.dir), /--base nope~2: nope is not a branch, tag or commit here; .* git fetch origin nope first/);
    // origin/main is this clone's name for it: the remote only knows main, and a single-branch clone
    // gets no origin/main from "git fetch origin main".
    const origin = /run git fetch origin main:refs\/remotes\/origin\/main first\n$/;
    for (const rev of ["origin/main", "refs/remotes/origin/main", "origin/main~2", "origin/main...HEAD"]) expectLine(cli(["budget", "--root", r.dir, "--base", rev], r.dir), origin);
    expectLine(cli(["budget", "--root", r.dir, "--base", "origin/HEAD"], r.dir), /run git fetch origin first\n$/);
    expectLine(cli(["budget", "--root", r.dir, "--base", "nope"], r.dir), /run git fetch origin nope first, then pass --base FETCH_HEAD\n$/);
    expectLine(cli(["budget", "--root", r.dir, "--base", "origin/-x"], r.dir), /run git fetch origin first\n$/);
    expectLine(cli(["budget", "--root", r.dir, "--base", ".git/config"], r.dir), /no branch, tag or commit/);
    expectLine(cli(["budget", "--root", r.dir, "--base", "HEAD~3"], r.dir), /HEAD~3 goes back past the first commit/);
    expectLine(cli(["budget", "--root", r.dir, "--base", "config"], r.dir), /no branch, tag or commit/);
  });

  test("flag mistakes", () => {
    const r = new Repo().write({ "CLAUDE.md": "x\n" });
    r.commit();
    expectLine(cli(["budget", "--root", r.dir, "--head", "HEAD"], r.dir), /--head needs --base/);
    expectLine(cli(["budget", "--root", r.dir, "--format", "md"], r.dir), /--format md only applies with --base/);
    expectLine(cli(["budget", "--root", r.dir, "--base", "HEAD", "CLAUDE.md"], r.dir), /--base compares the whole folder; leave out the file name/);
    expectLine(cli(["lint", "--root", r.dir, "--base", "HEAD"], r.dir), /--base only applies to asitis budget/);
    expectLine(cli(["budget", "--root", r.dir, "--if-contains", "a".repeat(40)], r.dir), /--if-contains needs --base/);
    expectLine(cli(["budget", "--root", r.dir, "--base", "HEAD", "--if-contains", "main"], r.dir), /--if-contains takes a full commit SHA/);
    expectLine(cli(["lint", "--root", r.dir, "--if-contains", "a".repeat(40)], r.dir), /--if-contains only applies to asitis budget/);
  });

  test("a shallow clone without the base says to set fetch-depth: 0", () => {
    const r = new Repo().write({ "CLAUDE.md": words(10) });
    const first = r.commit();
    r.write({ "CLAUDE.md": words(20) });
    r.commit();
    const t = tempDir("asitis-bdiff-shallow-");
    cleanups.push(t.cleanup);
    git(t.dir, "clone", "-q", "--depth", "1", fileUrl(r.dir), "s");
    const s = path.join(t.dir, "s");
    expectLine(cli(["budget", "--root", s, "--base", "HEAD~1"], s), /--base HEAD~1: that commit or its files are not in this clone, which is shallow; in GitHub Actions set fetch-depth: 0 on actions\/checkout/);
    expectLine(cli(["budget", "--root", s, "--base", first], s), new RegExp(`--base ${first}: that commit or its files are not in this clone, which is shallow`));
    expectLine(cli(["budget", "--root", s, "--base", "origin/older"], s), /not found in this clone, which is shallow; in GitHub Actions set fetch-depth: 0/);
  });

  test("a clone that is both shallow and blobless says it is partial, not to set fetch-depth", () => {
    const r = new Repo().write({ "CLAUDE.md": words(10) });
    r.commit();
    r.write({ "CLAUDE.md": words(20) });
    r.commit();
    r.write({ "CLAUDE.md": words(30) });
    r.commit();
    git(r.dir, "config", "uploadpack.allowFilter", "true");
    const t = tempDir("asitis-bdiff-blobless-");
    cleanups.push(t.cleanup);
    const partial = /^asitis: --base \S+: this is a partial clone \(--filter\) and the files of that commit were never downloaded; clone without --filter \(in GitHub Actions, leave filter unset on actions\/checkout\)\n$/;
    git(t.dir, "clone", "-q", "--depth", "2", "--filter=blob:none", fileUrl(r.dir), "both");
    git(t.dir, "clone", "-q", "--filter=blob:none", fileUrl(r.dir), "full");
    for (const name of ["both", "full"]) {
      const d = path.join(t.dir, name);
      expect(GitRepo.find(d)).toMatchObject({ partial: true, shallow: name === "both" });
      expectLine(cli(["budget", "--root", d, "--base", "HEAD~1"], d), partial);
    }
    const both = path.join(t.dir, "both");
    // The commit itself is past the shallow edge here.
    expectLine(cli(["budget", "--root", both, "--base", "HEAD~2"], both), partial);
  });

  test("--if-contains compares only when the commit is in the compared side's history", () => {
    const r = new Repo().write({ "CLAUDE.md": words(10) });
    const first = r.commit();
    git(r.dir, "checkout", "-qb", "side");
    r.write({ "CLAUDE.md": words(50) });
    const side = r.commit();
    git(r.dir, "checkout", "-q", "main");
    r.write({ "other.txt": "x\n" });
    const main = r.commit();
    const ask = (sha: string, ...more: string[]): Ran => cli(["budget", "--root", r.dir, "--base", first, "--if-contains", sha, ...more], r.dir);
    for (const sha of [first, main]) expect(JSON.parse(ask(sha, "--format", "json").out)).toMatchObject({ changed: false });
    for (const sha of [side, "e".repeat(40)]) {
      const no = ask(sha, "--format", "json");
      expect(no.code, no.err).toBe(0);
      const j = JSON.parse(no.out) as Record<string, unknown>;
      expect(j).toMatchObject({ compared: false, missingCommit: sha });
      expect(j).not.toHaveProperty("changed");
      expect(ask(sha).out).toBe(`Not compared: the checked-out commit does not contain ${sha.slice(0, 7)}.\n`);
    }
    // --head is the side that counts when it's given.
    expect(JSON.parse(ask(side, "--head", "side", "--format", "json").out)).toMatchObject({ changed: true });
  });

  test("ref names that could leave .git are refused before any file is read", () => {
    for (const bad of ["../x", "a/../b", ".hidden", "x.lock", "a//b", "-x", "a b", "a:b", "x@{1}", "/abs", "a\\b"]) expect(validRefName(bad), bad).toBe(false);
    for (const ok of ["main", "origin/main", "refs/heads/feat/x", "v1.2.3", "release-0.4"]) expect(validRefName(ok), ok).toBe(true);
  });
});

describe.skipIf(!hasGit)("the tree walk matches the disk walk", () => {
  // Fixture folders with nested files, rules, skills, imports, ambiguous build folders and memory.
  const cases = ["agentic/repo", "drift/benign", "drift/nested", "drift/imports", "sends/demo-plugin", "skills-benign", "ci/dirty"];
  test.each(cases)("%s", async (c) => {
    const t = tempDir("asitis-bdiff-parity-");
    cleanups.push(t.cleanup);
    cpSync(path.join(FIXTURES, c), t.dir, { recursive: true, verbatimSymlinks: true });
    // .gitignore inside a fixture would leave files out of the commit and make the sides differ on purpose.
    git(t.dir, "init", "-q");
    git(t.dir, "add", "-Af", ".");
    git(t.dir, "commit", "-qm", "c");
    const disk = await Sandbox.create([t.dir]);
    const repo = GitRepo.find(t.dir)!;
    const sb = TreeSandbox.over(disk, repo, repo.commit(repo.resolve("HEAD")!).tree, null);
    const walked = walkTree(sb);
    const ctx = await loadContext(sb, undefined, walked);
    const fromTree = await budgetFromContext(ctx);
    const fromDisk = await projectBudget(disk);
    expect(fromTree.tools).toEqual(fromDisk.tools);
    expect(fromTree.files).toEqual(fromDisk.files);
    repo.close();
  });
});
