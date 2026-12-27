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
import type { Finding, FindingSeverity, LintReport } from "../src/findings.js";
import { formatText, NOTES_LISTED } from "../src/format/text.js";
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
    const plain = repo({ "pkg/CLAUDE.md": TEXT });
    expect((await lint(plain, ["--root", "pkg"])).out).toContain("npx -y asitis loads --root pkg\n");
    expect((await lint(plain, ["--root", "pkg", "--allow-broad-root"])).out).toContain("npx -y asitis loads --root pkg --allow-broad-root\n");
    // A space needs quotes, and those differ between shells.
    expect((await lint(root, ["--root", "my pkg"])).out).toContain("See which: run npx -y asitis loads in that folder\n");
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

describe("order, and many notes", () => {
  const finding = (path: string, line: number, severity: FindingSeverity, ruleId: string, suppressed = false): Finding =>
    ({ path, line, column: 1, severity, ruleId, message: "m", ...(suppressed ? { suppressed: { kind: "external" } } : {}) }) as unknown as Finding;
  const report = (findings: Finding[]): LintReport => {
    const c = (s: FindingSeverity): number => findings.filter((f) => !f.suppressed && f.severity === s).length;
    return { schemaVersion: 1, root: ".", summary: { files: 2, errors: c("error"), warnings: c("warning"), notes: c("note"), suppressed: 0 }, findings } as unknown as LintReport;
  };
  const notes = (k: number, rule = (i: number): string => RULE[i % 7]!): Finding[] => Array.from({ length: k }, (_, i) => finding("b.md", i + 1, "note", rule(i)));

  const RULE = ["length", "body-tokens", "xml-tag", "broken-link", "broken-import", "agents-md-shadowed", "skill-not-in-folder"];

  test("errors, warnings, notes, whatever the path order", () => {
    const out = formatText(report([finding("a.md", 1, "note", "n"), finding("a.md", 2, "error", "e"), finding("b.md", 1, "warning", "w"), finding("b.md", 3, "error", "e")]));
    expect(out).toBe("a.md:2:1 error e m\n\nb.md:3:1 error e m\n\nb.md:1:1 warning w m\n\na.md:1:1 note n m\n\nLinted 2 files: 2 errors, 1 warning, 1 note.\n");
  });
  test("folded only past the limit, only below something worse, and the count adds up", () => {
    const warn = finding("a.md", 1, "warning", "w");
    const at = (f: Finding[]): string => formatText(report(f), { foldNotes: true });
    expect(at([warn, ...notes(NOTES_LISTED)])).not.toContain("not listed");
    expect(at(notes(50))).not.toContain("not listed");
    expect(at([warn, ...notes(11, (i) => RULE[i % 2]!)])).toBe("a.md:1:1 warning w m\n\n11 notes not listed: 6 length and 5 body-tokens. Add --notes to list them.\n\nLinted 2 files: 0 errors, 1 warning, 11 notes.\n");
    expect(at([warn, ...notes(21)])).toContain("21 notes not listed: 3 agents-md-shadowed, 3 body-tokens, 3 broken-import, 3 broken-link and 9 from 3 other rules.");
    expect(at([warn, ...notes(10), finding("b.md", 99, "note", "x", true)])).not.toContain("not listed");
    expect(formatText(report([warn, ...notes(50)]))).not.toContain("not listed");
  });
  test("security notes and links out of the project are never folded", () => {
    const warn = finding("a.md", 1, "warning", "w");
    const kept = [finding("s/SKILL.md", 3, "note", "sec-script-instruction"), finding("c/CLAUDE.md", 9, "note", "not-a-rule-we-know"), finding("d/CLAUDE.md", 2, "note", "link-outside-root")];
    const out = formatText(report([warn, ...notes(30), ...kept]), { foldNotes: true });
    for (const k of kept) expect(out).toContain(`${k.path}:${k.line}:1 note ${k.ruleId} m`);
    expect(out).toContain("\n30 notes not listed: ");
    expect(out).not.toMatch(/not listed:.*sec-/);
    expect(out).toContain("1 warning, 33 notes.");
    // The kept ones don't count towards the limit.
    expect(formatText(report([warn, ...notes(NOTES_LISTED), ...kept]), { foldNotes: true })).not.toContain("not listed");
  });
  test("a pipe, --notes, --quiet and --fail-on note list them all", async () => {
    const many = repo({ "CLAUDE.md": `# P\n\nRead [the guide](docs/none.md) first.\n`, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}/CLAUDE.md`, `# P${i}\n\nBuild with \`make p${i}\`.  \n\n- Tag p${i}\n`])) });
    const folded = await lint(many);
    const count = Number(/ (\d+) notes?\./.exec(folded.out)![1]);
    expect(count).toBeGreaterThan(NOTES_LISTED);
    expect(folded.out).toContain(`${count} notes not listed`);
    const listed = (s: string): number => (s.match(/:\d+:\d+ note /g) ?? []).length;
    expect(listed(folded.out)).toBe(0);
    for (const [args, tty] of [[[], false], [["--notes"], true], [["--quiet"], true], [["--fail-on", "note"], true]] as const) {
      const r = await lint(many, [...args], tty);
      expect(listed(r.out), args.join(" ")).toBe(count);
      expect(r.out).not.toContain("not listed");
    }
  });
  test("--notes where it would do nothing is refused", async () => {
    for (const args of [["--format", "json"], ["--format", "github"], ["--fix-preview"]]) {
      const r = await lint(FIXTURE_REPO, ["--notes", ...args]);
      expect(r.code).toBe(2);
      expect(r.err).toMatch(/^asitis: --notes [^\n]+\n$/);
    }
  });
});

describe("no steering files, but agent config is here", () => {
  const HINT_TAIL = "which asitis reads only when you ask: npx -y asitis lint --include config";
  test("says nothing about settings in a subfolder, which that command doesn't read", async () => {
    const root = repo({ "pkg/.claude/settings.json": '{"permissions":{"allow":["Bash(*)"]}}\n' });
    expect((await lint(root)).out).not.toContain("--include config");
    expect((await lint(root, ["--include", "config"])).out).toContain("there was nothing to check");
    expect((await lint(path.join(root, "pkg"))).out).toContain("There is .claude/settings.json, ");
  });
  test("names the files and the command, in every format", async () => {
    const root = repo({ ".mcp.json": "{}\n", ".claude/settings.json": "{}\n" });
    const line = `There are .claude/settings.json and .mcp.json, ${HINT_TAIL}`;
    const text = await lint(root);
    expect(text).toMatchObject({ code: 0, err: "" });
    expect(text.out).toMatch(/^No steering files found in the current folder/);
    expect(text.out.split("\n")[1]).toBe(line);
    expect((await lint(root, ["--format", "github"])).out).toContain(`::notice::${line}`);
    for (const f of ["json", "sarif"]) {
      const r = await lint(root, ["--format", f]);
      expect(r.err).toContain(`asitis: ${line}\n`);
      JSON.parse(r.out);
    }
    expect((await lint(root, ["--fix-preview"])).err).toContain(line);
  });
  test("one file, many files, and --root", async () => {
    expect((await lint(repo({ ".vscode/mcp.json": "{}\n" }))).out).toContain(`There is .vscode/mcp.json, ${HINT_TAIL}\n`);
    const many = repo({ "x/.mcp.json": "{}\n", "x/.cursor/mcp.json": "{}\n", "x/.vscode/mcp.json": "{}\n", "x/.gemini/settings.json": "{}\n" });
    expect((await lint(many, ["--root", "x"])).out).toMatch(/There are .mcp.json, .cursor\/mcp.json, .vscode\/mcp.json and 1 more, .* --include config --root x\n/);
    const abs = await lint(FIXTURE_REPO, ["--root", path.join(many, "x"), "--format", "github"]);
    expect(abs.out).toContain("only when you ask: add --include config to this command");
    expect(abs.out).not.toContain(path.basename(many));
  });
  test("not with --quiet, once the scan is on, with steering files, or for personal settings only", async () => {
    const root = repo({ ".mcp.json": "{}\n" });
    expect((await lint(root, ["--quiet"])).out).toBe("");
    expect((await lint(root, ["--include", "config"])).out).not.toContain("only when you ask");
    expect((await lint(repo({ ".mcp.json": "{}\n", "CLAUDE.md": TEXT }))).out).not.toContain("only when you ask");
    expect((await lint(repo({ ".claude/settings.local.json": "{}\n" }))).out).not.toContain("only when you ask");
  });
  test.skipIf(process.platform === "win32")("a link out of the root or to nothing is not named", async () => {
    const outside = repo({ "s.json": "{}\n" });
    const root = repo({ "README.md": "x\n" });
    symlinkSync(path.join(outside, "s.json"), path.join(root, ".mcp.json"));
    mkdirSync(path.join(root, ".vscode"));
    symlinkSync("nowhere.json", path.join(root, ".vscode/mcp.json"));
    expect((await lint(root)).out).not.toContain("only when you ask");
  });
});
