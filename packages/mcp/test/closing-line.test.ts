// The lines after the summary of asitis lint (cli/closing.ts): files a clean run checked, and what the
// agents load, which only a terminal gets.
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run } from "../src/cli/asitis.js";
import { agentsUsed, loadsLine } from "../src/cli/closing.js";
import { Deadline } from "../src/discover.js";
import { loadContext, plan, totals } from "../src/load/index.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { FIXTURE_REPO, FIXTURES, tempDir } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterAll(() => {
  for (const c of cleanups) c();
});
function repo(files: Record<string, string>): string {
  const t = tempDir("asitis-closing-");
  cleanups.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  return t.dir;
}
async function lint(cwd: string, args: string[] = [], tty = true): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await run(["lint", ...args], { out: (t) => void (out += t), err: (t) => void (err += t), cwd, nodeVersion: process.versions.node, tty, debug: false });
  return { code, out, err };
}
const TEXT = "# Project\n\nRun `npm test` before you push.\n";
const HINT = /See which: npx -y asitis loads/;

describe("a clean run names the files it checked", () => {
  test("one, two, and more than five", async () => {
    expect((await lint(repo({ "CLAUDE.md": TEXT }), [], false)).out).toBe("Linted 1 file: no issues found.\nChecked CLAUDE.md.\n");
    const files: Record<string, string> = {};
    for (const k of ["a", "b", "c", "d", "e", "f", "g"]) files[`${k}/CLAUDE.md`] = `# ${k}\n\nThe ${k} package builds with \`npm run build:${k}\`.\n`;
    expect((await lint(repo(files), [], false)).out).toBe("Linted 7 files: no issues found.\nChecked a/CLAUDE.md, b/CLAUDE.md, c/CLAUDE.md, d/CLAUDE.md, e/CLAUDE.md and 2 more.\n");
  });
  test("not with findings, --quiet, or files the user named", async () => {
    const root = repo({ "CLAUDE.md": TEXT });
    expect((await lint(root, ["CLAUDE.md"], false)).out).toBe("Linted 1 file: no issues found.\n");
    expect((await lint(root, ["--quiet"])).out).toBe("");
    expect((await lint(FIXTURE_REPO)).out).not.toContain("Checked ");
  });
  test.skipIf(process.platform === "win32")("a file name cannot start a line of its own", async () => {
    const r = await lint(repo({ "a\n::error::x/CLAUDE.md": TEXT }), [], false);
    expect(r.out).not.toMatch(/^::/m);
  });
});

describe("what loads, as the last line in a terminal", () => {
  test("one line, naming the agents the repo has files for", async () => {
    const r = await lint(repo({ "CLAUDE.md": TEXT }));
    expect(r.out).toBe("Linted 1 file: no issues found.\nChecked CLAUDE.md.\n\nClaude Code loads about 11 tokens from 1 file when a session starts. See which: npx -y asitis loads\n");
    const two = await lint(repo({ "AGENTS.md": TEXT, ".cursor/rules/a.mdc": "---\nalwaysApply: true\n---\nUse tabs in Go files, and run gofmt before you commit.\n" }));
    expect(two.out).toMatch(/\n\nCursor loads about \d+ tokens from 1 file when a session starts, Codex about 11 from 1\. See which: npx -y asitis loads\n$/);
  });
  test("the command keeps the --root the user gave", async () => {
    const root = repo({ "my pkg/CLAUDE.md": TEXT });
    expect((await lint(root, ["--root", "my pkg"])).out).toContain('npx -y asitis loads --root "my pkg"\n');
  });
  test("nothing when nothing loads at the start, or there are no files", async () => {
    expect((await lint(repo({ "pkg/CLAUDE.md": TEXT }))).out).not.toMatch(HINT);
    expect((await lint(repo({ "README.md": TEXT }))).out).not.toMatch(HINT);
  });
  test("never in a pipe, other formats, --quiet, --fix-preview or with named files (pre-commit)", async () => {
    const root = repo({ "CLAUDE.md": TEXT });
    expect((await lint(root, [], false)).out).not.toMatch(HINT);
    for (const args of [["--format", "json"], ["--format", "sarif"], ["--format", "github"], ["--quiet"], ["--fix-preview"], ["--", "CLAUDE.md"]]) {
      const r = await lint(root, args);
      expect(r.out + r.err, args.join(" ")).not.toMatch(HINT);
    }
  });
  test("the numbers are those of asitis loads, links included", async () => {
    const linked = repo({ "skills/a/SKILL.md": "---\nname: a\ndescription: Does a thing when asked.\n---\nBody.\n", "CLAUDE.md": TEXT, ".claude/rules/x.md": TEXT });
    if (process.platform !== "win32") {
      mkdirSync(path.join(linked, ".agents"));
      for (const d of [".agents", ".claude"]) symlinkSync("../skills", path.join(linked, d, "skills"));
    }
    for (const root of [linked, FIXTURE_REPO, path.join(FIXTURES, "drift/nested"), path.join(FIXTURES, "drift/imports")]) {
      const sb = await Sandbox.create([root]);
      const deadline = new Deadline(60_000);
      const line = await loadsLine(sb, await lintProject(sb, { deadline }), "", deadline);
      const ctx = await loadContext(sb, deadline);
      let best = 0;
      let files = 0;
      for (const t of agentsUsed(ctx)) {
        const x = totals(await plan(ctx, "", t));
        if (x.launchTokens > best) [best, files] = [x.launchTokens, x.launchSteps];
      }
      if (best) expect(line).toContain(` from ${files} file`);
      else expect(line).toBe("");
      if (best && best < 1000) expect(line).toContain(`loads about ${best} tokens`);
    }
  });
});
