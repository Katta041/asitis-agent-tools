// Two links to one folder: .claude/skills and .agents/skills both pointing at ../skills, the setup
// vercel/ai uses. Up to 0.4.17 the walk entered a folder once however many links led to it, so the
// first link (.agents) won and asitis loads said Claude Code didn't load the skills. Claude Code
// 2.1.357 does. What each case expects here I checked in throwaway folders on 26 December 2026 with
// Claude Code 2.1.357 and Codex 0.179.0 (codex debug prompt-input), except where it says otherwise.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run } from "../src/cli/asitis.js";
import { budgetFromContext, projectBudget } from "../src/budget.js";
import { Deadline, followAgain, walk } from "../src/discover.js";
import { GitRepo } from "../src/git/repo.js";
import { TreeSandbox, walkTree } from "../src/git/tree-sandbox.js";
import { loadContext, plan, totals, type LoadPlan, type ToolId } from "../src/load/index.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { PKG, tempDir } from "./helpers.js";

const CLI = path.join(PKG, "dist/asitis.mjs");
const hasGit = spawnSync("git", ["--version"]).status === 0;
const cleanups: Array<() => void> = [];
afterAll(() => {
  for (const c of cleanups) c();
});

const skill = (name: string, extra = ""): string => `---\nname: ${name}\ndescription: Probe skill ${name}, used when a test asks for it.\n${extra}---\n\nBody of ${name}.\n`;

/** A project with these files and links (link path -> target, relative to the link's folder). */
function project(files: Record<string, string>, links: Record<string, string> = {}): string {
  const t = tempDir("asitis-links-");
  cleanups.push(t.cleanup);
  const root = path.join(t.dir, "proj");
  mkdirSync(path.join(root, ".git"), { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), body);
  }
  for (const [rel, target] of Object.entries(links)) {
    const at = path.join(root, rel);
    mkdirSync(path.dirname(at), { recursive: true });
    // Folder links are junctions on Windows, which need no admin rights but want an absolute target.
    const dir = !/\.\w+$/.test(path.basename(target));
    if (process.platform === "win32" && dir) symlinkSync(path.resolve(path.dirname(at), target), at, "junction");
    else symlinkSync(target, at, dir ? "dir" : "file");
  }
  return root;
}

async function plans(root: string, tool: ToolId, cwd = ""): Promise<LoadPlan> {
  return plan(await loadContext(await Sandbox.create([root])), cwd, tool);
}
const launch = (p: LoadPlan): string[] => p.steps.filter((s) => s.trigger === "launch" && s.counted).map((s) => s.path.replace(/ \(symlink.*/, ""));

const BOTH = { ".claude/skills": "../skills", ".agents/skills": "../skills" };

describe("two links to one folder", () => {
  test("Claude Code loads the skills through .claude/skills, whatever other link comes first", async () => {
    const p = await plans(project({ "skills/zeta-probe/SKILL.md": skill("zeta-probe") }, BOTH), "claude-code");
    expect(launch(p)).toEqual(["Skill listing (1 entry)"]);
    expect(p.skipped).toEqual([]);
    expect(p.warnings).toEqual([]);
  });

  test("budget counts them the same as with the .claude/skills link alone", async () => {
    const files = { "skills/a/SKILL.md": skill("a"), "skills/b/SKILL.md": skill("b") };
    const both = await projectBudget(await Sandbox.create([project(files, BOTH)]));
    const one = await projectBudget(await Sandbox.create([project(files, { ".claude/skills": "../skills" })]));
    expect(both.tools).toEqual(one.tools);
    expect(both.tools.find((t) => t.tool === "claude-code")!.tokens).toBeGreaterThan(0);
  });

  test("per-skill links, commands, subagents and rules", async () => {
    const root = project(
      {
        "shared/sk/per-link/SKILL.md": skill("per-link"),
        "shared/commands/go.md": "---\ndescription: go\n---\nGo.\n",
        "shared/agents/helper.md": "---\nname: helper\ndescription: helps\n---\nHelp.\n",
        "shared/rules/style.md": "Use tabs.\n",
      },
      {
        ".agents/skills/per-link": "../../shared/sk/per-link",
        ".claude/skills/per-link": "../../shared/sk/per-link",
        ".agents/commands": "../shared/commands",
        ".claude/commands": "../shared/commands",
        ".agents/agents": "../shared/agents",
        ".claude/agents": "../shared/agents",
        ".agents/rules": "../shared/rules",
        ".claude/rules": "../shared/rules",
      },
    );
    const p = await plans(root, "claude-code");
    expect(launch(p).sort()).toEqual([".claude/rules/style.md", "Skill listing (3 entries)"]);
  });

  test("a rules folder shared by Claude Code, Cursor and Devin loads for each", async () => {
    const files = { "shared/style.md": "Use tabs.\n", "shared/always.mdc": "---\nalwaysApply: true\n---\nUse tabs.\n" };
    const root = project(files, { ".claude/rules": "../shared", ".cursor/rules": "../shared", ".windsurf/rules": "../shared", ".clinerules": "shared" });
    expect(launch(await plans(root, "claude-code"))).toEqual([".claude/rules/style.md"]);
    expect(launch(await plans(root, "cursor"))).toEqual([".cursor/rules/always.mdc"]);
    expect(launch(await plans(root, "windsurf"))).toEqual([".windsurf/rules/style.md"]);
    expect(launch(await plans(root, "cline"))).toEqual([".clinerules/style.md"]);
  });

  test("Copilot instructions through a second link", async () => {
    const root = project({ "shared/ts.instructions.md": '---\napplyTo: "**/*.ts"\n---\nUse tabs.\n' }, { ".agents/instructions": "../shared", ".github/instructions": "../shared" });
    const p = await plans(root, "copilot");
    expect(p.steps.map((s) => s.path)).toContain(".github/instructions/ts.instructions.md (symlink to shared/ts.instructions.md)");
    expect(p.skipped).toEqual([]);
  });

  test("links to different folders stay apart", async () => {
    const root = project({ "lib/one/SKILL.md": skill("one"), "other/two/SKILL.md": skill("two") }, { ".claude/skills": "../lib", ".agents/skills": "../other" });
    const p = await plans(root, "claude-code");
    expect(launch(p)).toEqual(["Skill listing (1 entry)"]);
    // One line for lib-less two, not one per path.
    expect(p.skipped).toHaveLength(1);
    expect(p.skipped[0]!.path).toMatch(/two\/SKILL\.md/);
  });
});

describe("one file counts once for one tool", () => {
  test("a skill linked twice inside .claude/skills is one entry (Claude Code lists only the first name)", async () => {
    const root = project({ "lib/one/SKILL.md": skill("one") }, { ".claude/skills/aa": "../../lib/one", ".claude/skills/bb": "../../lib/one" });
    expect(launch(await plans(root, "claude-code"))).toEqual(["Skill listing (1 entry)"]);
  });

  test("a rules folder linked twice under .claude/rules loads once", async () => {
    const root = project({ "shared/r.md": "Use tabs.\n" }, { ".claude/rules/a": "../../shared", ".claude/rules/b": "../../shared" });
    const p = await plans(root, "claude-code");
    expect(launch(p)).toEqual([".claude/rules/a/r.md"]);
  });

  test("the same for path-scoped, Cursor, Devin and Cline rules", async () => {
    const files = { "shared/r.md": "---\npaths: src/**\n---\nUse tabs.\n", "shared/r.mdc": "---\nalwaysApply: true\n---\nUse tabs.\n", "plain/w.md": "Use tabs.\n" };
    const links: Record<string, string> = {};
    for (const d of [".claude/rules", ".cursor/rules"]) for (const n of ["a", "b"]) links[`${d}/${n}`] = "../../shared";
    for (const d of [".windsurf/rules", ".clinerules"]) for (const n of ["a", "b"]) links[`${d}/${n}`] = d === ".clinerules" ? "../plain" : "../../plain";
    const root = project(files, links);
    expect(totals(await plans(root, "claude-code")).laterSteps).toBe(1);
    for (const t of ["cursor", "windsurf", "cline"] as const) expect(totals(await plans(root, t)).launchSteps, t).toBe(1);
  });

  test("copilot-instructions.md linked to AGENTS.md", async () => {
    const root = project({ "AGENTS.md": "Use tabs everywhere.\n" }, { ".github/copilot-instructions.md": "../AGENTS.md" });
    const p = await plans(root, "copilot");
    expect(totals(p).launchSteps).toBe(1);
    expect(p.steps.find((s) => !s.counted && s.trigger === "launch")!.note).toMatch(/the same file as/);
  });

  // codex debug prompt-input 0.179.0 prints the text once per path here, so twice in pkg and three times in pkg/deep.
  test("Codex loads a linked AGENTS.md once per path, and the 32 KiB limit counts each", async () => {
    const small = project({ "AGENTS.md": "Use tabs everywhere.\n" }, { "pkg/AGENTS.md": "../AGENTS.md", "pkg/deep/AGENTS.md": "../../AGENTS.md" });
    expect(totals(await plans(small, "codex", "pkg")).launchSteps).toBe(2);
    expect(totals(await plans(small, "codex", "pkg/deep")).launchSteps).toBe(3);
    const big = await plans(project({ "AGENTS.md": "Use tabs here.\n".repeat(1400) }, { "pkg/AGENTS.md": "../AGENTS.md" }), "codex", "pkg");
    expect(totals(big).cutSteps).toBe(1);
  });

  test("a rule file Cursor loads through its other path is not called stray", async () => {
    const rule = "---\nalwaysApply: true\n---\n\nUse tabs.\n";
    const lint = async (root: string): Promise<string[]> => (await lintProject(await Sandbox.create([root]), { deadline: new Deadline(60_000) })).results.flatMap((r) => r.issues.filter((i) => i.rule === "mdc-outside-rules").map(() => r.path));
    expect(await lint(project({ "shared/r.mdc": rule }, { ".claude/rules/a": "../../shared", ".cursor/rules/a": "../../shared" }))).toEqual([]);
    expect(await lint(project({ ".claude/rules/r.mdc": rule }, { ".cursor/rules/r.mdc": "../../.claude/rules/r.mdc" }))).toEqual([]);
    expect(await lint(project({ ".claude/rules/r.mdc": rule }))).toHaveLength(1);
    // Named on the command line, as pre-commit does.
    const named = async (links: Record<string, string>): Promise<string> => {
      let out = "";
      await run(["lint", ".claude/rules/a/r.mdc"], { out: (x) => void (out += x), err: () => {}, cwd: project({ "shared/r.mdc": rule }, links), nodeVersion: process.versions.node, debug: false });
      return out;
    };
    expect(await named({ ".claude/rules/a": "../../shared", ".cursor/rules/a": "../../shared" })).not.toContain("mdc-outside-rules");
    expect(await named({ ".claude/rules/a": "../../shared" })).toContain("mdc-outside-rules");
  });

  // GitHub's Windows runners hand out C:\\Users\\RUNNER~1, and the OS resolves it to C:\\Users\\runneradmin.
  // A Mac does the same with capitals, so the bug shows there too.
  test("a root spelled another way than the OS spells it", async (ctx) => {
    const rule = "---\nalwaysApply: true\n---\n\nUse tabs.\n";
    const root = project(
      { "shared/r.mdc": rule, "shared/r.md": "Use tabs.\n", "lib/one/SKILL.md": skill("one") },
      { ".claude/rules/a": "../../shared", ".cursor/rules/a": "../../shared", ".claude/skills": "../lib", ".agents/skills": "../lib" },
    );
    const other = path.join(path.dirname(root), "PROJ");
    if (!existsSync(other)) return ctx.skip();
    const sandbox = await Sandbox.create([other]);
    const w = await walk(sandbox);
    for (const f of [...w.files, ...w.aliases]) expect(f.real).toBe((await sandbox.probe(f.abs, sandbox.primary.real)).real);
    expect((await lintProject(sandbox, { deadline: new Deadline(60_000) })).results.flatMap((r) => r.issues.map((i) => i.rule))).not.toContain("mdc-outside-rules");
    for (const t of ["claude-code", "codex"] as const) expect(launch(await plans(other, t)), t).toEqual(launch(await plans(root, t)));
  });

  test("CLAUDE.md and .claude/CLAUDE.md linked to AGENTS.md", async () => {
    const root = project({ "AGENTS.md": "Use tabs everywhere.\n" }, { "CLAUDE.md": "AGENTS.md", ".claude/CLAUDE.md": "../AGENTS.md" });
    const p = await plans(root, "claude-code");
    expect(launch(p)).toEqual(["CLAUDE.md"]);
    expect(p.skipped).toEqual([]);
    expect(launch(await plans(root, "codex"))).toEqual(["AGENTS.md"]);
  });

  test("nested .claude/skills links in two packages: one line that names both", async () => {
    const root = project({ "skills/a/SKILL.md": skill("a") }, { "packages/x/.claude/skills": "../../../skills", "packages/y/.claude/skills": "../../../skills" });
    const p = await plans(root, "claude-code");
    const later = p.steps.filter((s) => s.trigger === "on-read");
    expect(later).toHaveLength(1);
    expect(later[0]!.when).toBe("when Claude reads or edits a file in packages/x or packages/y");
    // Started in either package, they load at launch.
    for (const d of ["packages/x", "packages/y"]) expect(launch(await plans(root, "claude-code", d)), d).toEqual(["Skill listing (1 entry)"]);
  });
});

describe("links that must not be followed", () => {
  test("loops, dangling links and links out of the root", async () => {
    const root = project({ "skills/ok/SKILL.md": skill("ok"), "../out/leak/SKILL.md": skill("leak") }, { ...BOTH, "skills/loop": "..", "skills/self": "../skills", "skills/dangling": "nowhere", "skills/leak": "../../out/leak" });
    const w = await walk(await Sandbox.create([root]), { collectNames: true });
    const all = [...w.files, ...w.aliases].map((f) => f.rel);
    expect(all).toContain(".claude/skills/ok/SKILL.md");
    expect(all).toContain(".agents/skills/ok/SKILL.md");
    expect(all.join("\n")).not.toMatch(/leak/);
    expect(w.aliasCut).toBe(false);
    expect(w.truncated).toBe(false);
    expect(all.length).toBeLessThan(40);
    const p = await plans(root, "claude-code");
    expect(launch(p)).toEqual(["Skill listing (1 entry)"]);
  });

  test("a second link out of the root is refused too", async () => {
    const root = project({ "CLAUDE.md": "Use tabs.\n", "../out/leak/SKILL.md": skill("leak") }, { ".claude/skills": "../../out", ".agents/skills": "../../out" });
    const w = await walk(await Sandbox.create([root]));
    expect([...w.files, ...w.aliases].map((f) => f.rel)).toEqual(["CLAUDE.md"]);
  });

  test("folders that link to each other end, and say when they were cut", async () => {
    const files: Record<string, string> = {};
    const links: Record<string, string> = {};
    for (let i = 0; i < 9; i++) {
      files[`pool/d${i}/SKILL.md`] = skill(`d${i}`);
      for (let j = 0; j < 9; j++) if (i !== j) links[`pool/d${i}/l${j}`] = `../d${j}`;
    }
    const root = project(files, { ...links, ".claude/skills": "../pool", ".agents/skills": "../pool" });
    const t0 = Date.now();
    const small = await walk(await Sandbox.create([root]), { deadline: new Deadline(60_000) });
    expect(small.aliasCut).toBe(false);
    expect(small.aliases.length).toBeLessThan(500);
    expect(Date.now() - t0).toBeLessThan(30_000);
  });

  test("when there are too many second links, every output says it was cut and nothing is called not loaded", async () => {
    const files: Record<string, string> = { "docs/.cursor/notes.mdc": "Use tabs.\n" };
    const links: Record<string, string> = {};
    for (let i = 0; i < 110; i++) files[`big/s${i}/SKILL.md`] = skill(`s${i}`);
    for (let i = 0; i < 120; i++) links[`packages/p${i}/.claude/skills`] = "../../../big";
    const root = project(files, links);
    const t0 = Date.now();
    const w = await walk(await Sandbox.create([root]), { deadline: new Deadline(60_000) });
    expect(w.aliasCut).toBe(true);
    expect(w.truncated).toBe(false); // the main walk was complete, so a lint is not partial
    expect(Date.now() - t0).toBeLessThan(30_000);
    const project1 = await lintProject(await Sandbox.create([root]), { deadline: new Deadline(60_000) });
    expect(project1.notes.join("\n")).toMatch(/too many symlinks/);
    let out = "";
    const io = { out: (t: string) => void (out += t), err: (t: string) => void (out += t), cwd: root, nodeVersion: process.versions.node, debug: false };
    for (const args of [["loads"], ["loads", "--all"], ["budget"]]) {
      out = "";
      expect(await run(args, io)).toBe(0);
      expect(out, args.join(" ")).toMatch(/Truncated: .*too many symlinks/i);
      expect(out, args.join(" ")).not.toMatch(/are outside \.claude\/skills/);
    }
    for (const args of [["loads", "--format", "json"], ["budget", "--format", "json"]]) {
      let json = "";
      expect(await run(args, { ...io, out: (t) => void (json += t), err: () => {} })).toBe(0);
      expect((JSON.parse(json) as { truncated: boolean }).truncated, args.join(" ")).toBe(true);
    }
    out = "";
    await run(["lint"], { ...io, tty: true });
    expect(out).toMatch(/too many symlinks/);
    expect(out).not.toMatch(/See which:|mdc-outside-rules/);
  });

  test("junk links leave the places a tool reads alone", async () => {
    const files: Record<string, string> = {};
    const links: Record<string, string> = { ".claude/skills": "../big" };
    for (let i = 0; i < 60; i++) files[`big/s${i}/SKILL.md`] = skill(`s${i}`);
    for (let i = 0; i < 400; i++) { links[`.claude/a${i}`] = "../big"; links[`.agents/rules/r${i}`] = "../../big"; }
    const root = project(files, links);
    const w = await walk(await Sandbox.create([root]));
    expect(w.aliasCut).toBe(false);
    expect(w.aliases.length).toBeLessThan(200);
    const p = await plans(root, "claude-code");
    expect(launch(p)).toEqual(["Skill listing (60 entries)"]);
    expect(p.warnings.join("\n")).not.toMatch(/does not load/);
  });

  test("seven tool folders linked to 350 skills fit", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 350; i++) files[`skills/s${i}/SKILL.md`] = skill(`s${i}`);
    const root = project(files, Object.fromEntries(["agents", "claude", "codex", "cursor", "gemini", "github", "kiro"].map((t) => [`.${t}/skills`, "../skills"])));
    const w = await walk(await Sandbox.create([root]));
    expect([w.aliasCut, w.files.length + w.aliases.length]).toEqual([false, 8 * 350]);
    expect(launch(await plans(root, "claude-code"))).toEqual(["Skill listing (350 entries)"]);
  });

  test("followAgain: agent folders only, never into its own parents, with either separator", () => {
    expect(followAgain(".claude/skills", "/p/skills", ["/p/.claude"], "/")).toBe(true);
    expect(followAgain("packages/a/lib", "/p/lib", ["/p/packages/a"], "/")).toBe(false);
    expect(followAgain(".claude/up", "/p", ["/p/.claude"], "/")).toBe(false);
    expect(followAgain(".claude/up", "C:\\p", ["C:\\p\\.claude"], "\\")).toBe(false);
    expect(followAgain(".claude/up", "C:\\", ["C:\\.claude"], "\\")).toBe(false);
    expect(followAgain(".claude/skills", "C:\\p\\.cla", ["C:\\p\\.claude"], "\\")).toBe(true);
    expect(followAgain(".claude/x", "", [".claude"], "/")).toBe(false);
  });
});

describe("lint", () => {
  const lint = async (root: string) => lintProject(await Sandbox.create([root]), { deadline: new Deadline(60_000) });
  const rules = (p: Awaited<ReturnType<typeof lint>>, id: string): string[] => p.findings().filter((f) => f.ruleId === id).map((f) => f.path);

  test("each file is linted once, under its first path", async () => {
    const p = await lint(project({ "skills/a/SKILL.md": skill("a") }, BOTH));
    expect(p.results.map((r) => r.path)).toEqual(["skills/a/SKILL.md"]);
    expect(p.foundCount).toBe(3 - 1); // the real path and the first link, as before
  });

  test("a command only the second link makes a command is linted", async () => {
    const p = await lint(project({ "shared/go.md": "---\ndescription: go\n---\nGo.\u200b\n" }, { ".agents/commands": "../shared", ".claude/commands": "../shared" }));
    expect(p.results).toHaveLength(1);
    expect(p.results[0]!.kind).toBe("claude-command");
  });

  test("skill-not-in-folder: found through a second link, reported once", async () => {
    const loose = { "shared/deploy.md": "---\nname: deploy\ndescription: Deploys.\n---\nDeploy.\n" };
    expect(rules(await lint(project(loose, { ".agents/prompts": "../shared", ".claude/skills": "../shared" })), "skill-not-in-folder")).toHaveLength(1);
    expect(rules(await lint(project(loose, { ".agents/skills": "../shared", ".claude/skills": "../shared" })), "skill-not-in-folder")).toHaveLength(1);
  });

  test("skill-field-ignored: Codex reads the skill through a link to a folder not called skills", async () => {
    const files = { "tools/ai/deploy/SKILL.md": skill("deploy", "disable-model-invocation: true\n") };
    expect(rules(await lint(project(files, { ".claude/skills": "../tools/ai", ".agents/skills": "../tools/ai" })), "skill-field-ignored")).toHaveLength(1);
    expect(rules(await lint(project(files, { ".claude/skills": "../tools/ai" })), "skill-field-ignored")).toEqual([]);
  });
});

describe.skipIf(!hasGit || process.platform === "win32")("budget --base reads a commit the same way", () => {
  const git = (cwd: string, ...args: string[]): void => {
    const r = spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
  };

  test("the tree walk finds the same files and second paths as the disk walk", async () => {
    const root = project(
      { "skills/ok/SKILL.md": skill("ok"), "shared/r.md": "Use tabs.\n", "AGENTS.md": "Use tabs.\n", "../out/leak/SKILL.md": skill("leak") },
      { ...BOTH, "skills/loop": "..", "skills/self": "../skills", "skills/dangling": "nowhere", "skills/leak": "../../out/leak", ".claude/rules/a": "../../shared", ".claude/rules/b": "../../shared", "CLAUDE.md": "AGENTS.md" },
    );
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "c");
    const disk = await Sandbox.create([root]);
    const repo = GitRepo.find(root)!;
    const sb = TreeSandbox.over(disk, repo, repo.commit(repo.resolve("HEAD")!).tree, null);
    const tree = walkTree(sb);
    const real = await walk(disk, { collectNames: true });
    const strip = (fs: typeof real.files) => fs.map(({ rel, real: r, size }) => ({ rel, r, size }));
    expect(strip(tree.files)).toEqual(strip(real.files));
    expect(strip(tree.aliases)).toEqual(strip(real.aliases));
    expect(tree.aliasNames).toEqual(real.aliasNames);
    expect(tree.skippedSymlinks).toBe(real.skippedSymlinks);
    expect(await budgetFromContext(await loadContext(sb, undefined, tree))).toEqual(await budgetFromContext(await loadContext(disk)));
    repo.close();
  });

  test("a link written in another case finds the folder in the commit too, if the disk does", async () => {
    const root = project({ "Skills/a/SKILL.md": skill("a") }, { ".claude/skills": "../skills" });
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "c");
    const r = spawnSync(process.execPath, [CLI, "budget", "--base", "HEAD", "--format", "json"], { cwd: root, encoding: "utf8" });
    expect((JSON.parse(r.stdout) as { changed: boolean }).changed).toBe(false);
  });

  test("adding the .agents/skills link next to .claude/skills changes nothing for Claude Code", async () => {
    const root = project({ "skills/a/SKILL.md": skill("a") }, { ".claude/skills": "../skills" });
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "c");
    mkdirSync(path.join(root, ".agents"));
    symlinkSync("../skills", path.join(root, ".agents/skills"));
    const r = spawnSync(process.execPath, [CLI, "budget", "--base", "HEAD", "--format", "json"], { cwd: root, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect((JSON.parse(r.stdout) as { changed: boolean }).changed).toBe(false);
  });
});
