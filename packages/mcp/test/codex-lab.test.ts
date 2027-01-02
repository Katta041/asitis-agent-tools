// What Codex CLI 0.179.0 (codex exec, macOS) sent to a fake model on 31 December 2026, and what asitis has
// to say about the same files. File names are taken as listed on disk, so these hold on Linux too.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { parseCodexConfig } from "../src/policy/codex-config.js";
import { connect, PKG, tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

type Files = Record<string, string | Buffer>;
/** A throwaway folder, with .git unless told not to. A value starting with "->" is a symlink. Files go in the folder below `out`. */
function repo(files: Files, opts: { git?: boolean; outside?: Files } = {}): string {
  const t = tempDir("asitis-codex-");
  temps.push(t.cleanup);
  const root = path.join(t.dir, "repo");
  mkdirSync(root);
  if (opts.git !== false) mkdirSync(path.join(root, ".git"));
  const put = (base: string, all: Files): void => {
    for (const [rel, body] of Object.entries(all)) {
      const abs = path.join(base, rel);
      mkdirSync(path.dirname(abs), { recursive: true });
      if (typeof body === "string" && body.startsWith("->")) symlinkSync(body.slice(2), abs);
      else writeFileSync(abs, body);
    }
  };
  put(t.dir, opts.outside ?? {});
  put(root, files);
  return root;
}
async function cli(cwd: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const io: CliIO = { out: (s) => void (out += s), err: (s) => void (err += s), cwd, nodeVersion: process.versions.node, debug: false };
  const code = await run(args, io);
  return { code, out, err };
}
interface Step { path: string; counted: boolean; trigger: string; when: string; basis: string; source: string; note?: string; trusted?: string; cut?: { at: number }; kind: string; tokens: number }
interface Tool { steps: Step[]; skipped: Array<{ path: string; reason: string; basis: string }>; warnings: string[]; notes: string[]; totals: { launchTokens: number; launchSteps: number }; alternatives?: Array<{ if: string[]; files: Array<{ path: string; bytes: number }> }> }
const loads = async (cwd: string, from = "."): Promise<Tool> => {
  const r = await cli(cwd, ["loads", from, "--root", cwd, "--tool", "codex", "--format", "json"]);
  expect(r.code, r.err).toBe(0);
  return (JSON.parse(r.out) as { tools: Tool[] }).tools[0]!;
};
interface Row { tool: string; answer: string; detail: string; basis: string | null; source: string | null }
const why = async (cwd: string, file: string, from = "."): Promise<{ row: Row | undefined; headline: string | null; fix: string | null }> => {
  const r = await cli(cwd, ["why", file, "--root", cwd, "--from", from, "--tool", "codex", "--format", "json"]);
  expect(r.code, r.err).toBe(0);
  const j = JSON.parse(r.out) as { agents: Row[]; headline: string | null; fix: string | null };
  return { row: j.agents[0], headline: j.headline, fix: j.fix };
};
const counted = (t: Tool): string[] => t.steps.filter((s) => s.counted).map((s) => s.path);
const FB = 'project_doc_fallback_filenames = ["TEAM.md"]\n';
const skill = (name: string, more = ""): string => `---\nname: ${name}\ndescription: does things\n${more}---\nbody\n`;
const SK = ".agents/skills/a/SKILL.md";

describe("agents.md in lower case", () => {
  test("docs/agents.md: loads and why both say it depends on the disk, and it isn't counted", async () => {
    const cwd = repo({ "AGENTS.md": "root\n", "docs/agents.md": "a page\n" });
    const t = await loads(cwd, "docs");
    expect(counted(t)).toEqual(["AGENTS.md"]);
    const s = t.steps.find((x) => x.path === "docs/agents.md")!;
    expect(s).toMatchObject({ counted: false, trigger: "launch", basis: "canary" });
    expect(s.note).toMatch(/only on a Mac or Windows disk.*Linux.*AGENTS\.md/);
    expect(t.warnings.join()).toMatch(/docs\/agents\.md.*rename it to AGENTS\.md/);
    const w = await why(cwd, "docs/agents.md", "docs");
    expect(w.row).toMatchObject({ answer: "depends", basis: "tested" });
    expect(w.row!.detail).toMatch(/only on a Mac or Windows disk/);
    expect(w.row!.source).toMatch(/codex CLI 0\.179\.0.*codex exec.*macOS/i);
    expect(t.alternatives).toEqual([{ if: ["ignore-case"], maxBytes: 32768, files: [{ path: "AGENTS.md", bytes: 5 }, { path: "docs/agents.md", bytes: 7 }] }]);
  });
  test("docs/agents.md from the root: nothing in loads, and no lint finding", async () => {
    const cwd = repo({ "AGENTS.md": "root\n", "docs/agents.md": "a page\n" });
    const t = await loads(cwd);
    expect(JSON.stringify(t)).not.toContain("docs/agents.md");
    expect((await why(cwd, "docs/agents.md")).row!.answer).toBe("no");
    const l = JSON.parse((await cli(cwd, ["lint", "--format", "json"])).out) as { findings: Array<{ path: string }> };
    expect(l.findings.filter((f) => f.path === "docs/agents.md")).toEqual([]);
  });
  test("at the root the fix is a rename", async () => {
    const cwd = repo({ "agents.md": "Run make.\n" });
    expect((await loads(cwd)).totals.launchSteps).toBe(0);
    expect((await why(cwd, "agents.md")).fix).toMatch(/git mv agents\.md AGENTS\.md/);
  });
  test("a big one says what it does to the files after it", async () => {
    const cwd = repo({ "agents.md": "x".repeat(30000), "sub/AGENTS.md": "y".repeat(5000) });
    const t = await loads(cwd, "sub");
    expect(t.steps.find((s) => s.path === "sub/AGENTS.md")!.cut).toBeUndefined();
    expect(t.warnings.join()).toMatch(/On a Mac or Windows disk sub\/AGENTS\.md is cut after 2,768 bytes/);
  });
  test("agents.override.md beside AGENTS.md", async () => {
    const t = await loads(repo({ "AGENTS.md": "a\n", "agents.override.md": "o\n" }));
    expect(counted(t)).toEqual(["AGENTS.md"]);
    expect(t.warnings.join()).toMatch(/agents\.override\.md.*instead of AGENTS\.md/);
  });
  test("why says no where the Git root or the budget keeps it out, as loads does", async () => {
    expect((await why(repo({ "agents.md": "a\n", "sub/.git": "gitdir: x\n", "sub/k.txt": "" }), "agents.md", "sub")).row!.answer).toBe("no");
    expect((await why(repo({ "agents.md": "a\n", "sub/k.txt": "" }, { git: false }), "agents.md", "sub")).row!.answer).toBe("no");
    expect((await why(repo({ "AGENTS.md": "x".repeat(33000), "docs/agents.md": "a\n" }), "docs/agents.md", "docs")).row).toMatchObject({ answer: "no", detail: expect.stringContaining("dropped") });
  });
});

describe("no Git repository", () => {
  test("only the start folder's file loads, in loads and why", async () => {
    const cwd = repo({ "AGENTS.md": "root\n", "sub/AGENTS.md": "sub\n" }, { git: false });
    const t = await loads(cwd, "sub");
    expect(t.steps.map((s) => s.path)).toEqual(["sub/AGENTS.md"]);
    expect(t.steps[0]!.basis).toBe("canary");
    expect(t.skipped.find((s) => s.path === "AGENTS.md")!.reason).toMatch(/without a Git repository/);
    expect((await why(cwd, "AGENTS.md", "sub")).row).toMatchObject({ answer: "no", basis: "tested" });
    expect(counted(await loads(cwd))).toEqual(["AGENTS.md"]);
  });
  test("a skill above the start folder isn't listed", async () => {
    const cwd = repo({ [SK]: skill("a"), "sub/k.txt": "" }, { git: false });
    expect((await why(cwd, SK, "sub")).row).toMatchObject({ answer: "no", basis: "tested" });
    expect((await why(cwd, SK)).row!.answer).toBe("yes");
  });
  test("--root inside a bigger repository: the whole path counts, with a note", async () => {
    const cwd = repo({ "AGENTS.md": "root\n", "sub/AGENTS.md": "sub\n" }, { git: false, outside: { ".git/HEAD": "x\n" } });
    const t = await loads(cwd, "sub");
    expect(counted(t)).toEqual(["AGENTS.md", "sub/AGENTS.md"]);
    expect(t.notes.join()).toMatch(/bigger Git repository/);
  });
  test("under Node's permission model asitis can't look above the root, and says it depends", () => {
    const cwd = repo({ "AGENTS.md": "root\n", "sub/AGENTS.md": "sub\n", [SK]: skill("a") }, { git: false });
    const dist = path.join(PKG, "dist");
    const ask = (...args: string[]) => {
      const r = spawnSync(process.execPath, ["--permission", `--allow-fs-read=${cwd}`, `--allow-fs-read=${dist}`, path.join(dist, "asitis.mjs"), ...args, "--root", cwd, "--tool", "codex", "--format", "json"], { cwd, encoding: "utf8" });
      expect(r.status, r.stderr).toBe(0);
      return JSON.parse(r.stdout);
    };
    const t = ask("loads", "sub").tools[0] as Tool;
    expect(counted(t)).toEqual(["sub/AGENTS.md"]);
    expect(t.steps.find((s) => s.path === "AGENTS.md")).toMatchObject({ trigger: "setting", counted: false });
    expect(ask("why", "AGENTS.md", "--from", "sub").agents[0].answer).toBe("depends");
    expect(ask("why", SK, "--from", "sub").agents[0].answer).toBe("depends");
  });
});

describe("the project's own .codex/config.toml", () => {
  test("a fallback name: only once the project is trusted, in loads and why, from a subfolder too", async () => {
    const cwd = repo({ "TEAM.md": "team\n", ".codex/config.toml": FB, "sub/k.txt": "" });
    for (const from of [".", "sub"]) {
      const t = await loads(cwd, from);
      expect(counted(t)).toEqual([]);
      expect(t.steps[0]).toMatchObject({ path: "TEAM.md", trigger: "setting", counted: false, basis: "canary" });
      expect(t.steps[0]!.when).toMatch(/once you trust the project/);
      const w = await why(cwd, "TEAM.md", from);
      expect(w.row).toMatchObject({ answer: "depends", basis: "tested" });
      expect(w.row!.detail).toMatch(/once you trust the project.*\.codex\/config\.toml/);
      expect(w.headline).toMatch(/\.codex\/config\.toml names it/);
    }
  });
  test("AGENTS.md in the same folder comes first", async () => {
    const cwd = repo({ "AGENTS.md": "a\n", "CLAUDE.md": "c\n", ".codex/config.toml": 'project_doc_fallback_filenames = ["CLAUDE.md"]\n' });
    expect((await loads(cwd)).skipped.find((s) => s.path === "CLAUDE.md")!.reason).toMatch(/AGENTS\.md/);
    expect((await why(cwd, "CLAUDE.md")).row!.answer).toBe("no");
  });
  test("a config that names nothing: it depends on the config in the home folder, as in 0.5.1", async () => {
    expect((await why(repo({ "CLAUDE.md": "c\n", ".codex/config.toml": 'model = "x"\n' }), "CLAUDE.md")).row).toMatchObject({ answer: "depends", detail: expect.stringMatching(/your own ~\/\.codex\/config\.toml/) });
    // With no config in the project it stays a no, also as in 0.5.1.
    expect((await why(repo({ "CLAUDE.md": "c\n" }), "CLAUDE.md")).row!.answer).toBe("no");
  });
  test("a raised limit: the default is counted, and both commands say what changes", async () => {
    const cwd = repo({ "AGENTS.md": "x".repeat(57966), ".codex/config.toml": "project_doc_max_bytes = 65_536\n" });
    const t = await loads(cwd);
    expect(t.steps[0]!.cut!.at).toBe(32768);
    // What a trusted project changes is in `alternatives`; the sentence asitis why uses stays out of the JSON.
    expect(t.alternatives).toEqual([{ if: ["trusted"], maxBytes: 65536, files: [{ path: "AGENTS.md", bytes: 57966 }] }]);
    expect(t.steps[0]).not.toHaveProperty("trusted");
    expect(t.warnings.join()).toMatch(/65,536.*trust the project/);
    expect((await why(cwd, "AGENTS.md")).row!.detail).toMatch(/first 32,768 of its 57,966 bytes.*trust the project.*whole/);
    const c = await connect([cwd]);
    const m = await c.call("load_plan", { tool: "codex" });
    expect((m.structured as { tools: Tool[] }).tools[0]).toEqual(t);
    const text = await cli(cwd, ["loads", "--tool", "codex"]);
    for (const w of t.warnings) { expect(m.text).toContain(w); expect(text.out).toContain(w); }
    await c.close();
  });
  test("lint: too long for the default, but the project's config makes room", async () => {
    const find = async (files: Files): Promise<Array<{ ruleId: string; severity: string; message: string }>> => {
      const j = JSON.parse((await cli(repo(files), ["lint", "--format", "json"])).out) as { findings: Array<{ ruleId: string; severity: string; message: string }> };
      return j.findings.filter((f) => f.ruleId === "length" || f.ruleId === "codex-chain-over-budget");
    };
    const big = "- keep it\n".repeat(3500);
    for (const files of [{ "AGENTS.md": big }, { "AGENTS.md": big.slice(0, 20000), "sub/AGENTS.md": big.slice(0, 20000) }] as Files[]) {
      const [without] = await find(files);
      expect(without).toMatchObject({ severity: "warning" });
      const [with64] = await find({ ...files, ".codex/config.toml": "project_doc_max_bytes = 65536\n" });
      expect(with64).toMatchObject({ severity: "note", message: expect.stringMatching(/\.codex\/config\.toml.*65,536.*trust/) });
      expect((await find({ ...files, ".codex/config.toml": "project_doc_max_bytes = 33000\n" }))[0]!.severity).toBe("warning");
    }
  });
  test("a lowered limit, and the nearest config winning key by key", async () => {
    const cwd = repo({ "AGENTS.md": "x".repeat(200), "sub/TEAM.md": "y".repeat(200), ".codex/config.toml": `project_doc_max_bytes = 1000\n${FB}`, "sub/.codex/config.toml": "project_doc_max_bytes = 0x12C\n" });
    const t = await loads(cwd, "sub");
    expect(t.alternatives).toEqual([{ if: ["trusted"], maxBytes: 300, files: [{ path: "AGENTS.md", bytes: 200 }, { path: "sub/TEAM.md", bytes: 100 }] }]);
    expect((await loads(cwd)).alternatives).toBeUndefined();
  });
  test("files the default limit drops, and one kind of disk or the other: loads and why agree", async () => {
    const cwd = repo({ "AGENTS.md": "x".repeat(33000), "docs/agents.md": "page\n", "docs/TEAM.md": "t\n", "sub/AGENTS.md": "s\n", ".codex/config.toml": `${FB}project_doc_max_bytes = 65536\n` });
    const t = await loads(cwd, "docs");
    const when = (p: string): string => t.steps.find((s) => s.path === p)!.when;
    expect(when("docs/agents.md")).toMatch(/once you trust the project.*65,536.*only on a Mac or Windows disk/);
    expect(when("docs/TEAM.md")).toMatch(/once you trust the project.*only on Linux.*docs\/agents\.md first/);
    expect(t.skipped.map((s) => s.path)).not.toContain("docs/agents.md");
    for (const f of ["docs/agents.md", "docs/TEAM.md"]) expect((await why(cwd, f, "docs")).row, f).toMatchObject({ answer: "depends", detail: when(f) });
    expect((await loads(cwd, "sub")).steps.map((s) => [s.path, s.counted])).toEqual([["AGENTS.md", true], ["sub/AGENTS.md", false]]);
    expect((await why(cwd, "sub/AGENTS.md", "sub")).row!.answer).toBe("depends");
  });
  test("max_bytes = 0 turns AGENTS.md off", async () => {
    const t = await loads(repo({ "AGENTS.md": "a\n", ".codex/config.toml": "project_doc_max_bytes = 0\n" }));
    expect(t.alternatives).toEqual([{ if: ["trusted"], maxBytes: 0, files: [] }]);
    expect(t.warnings.join()).toMatch(/AGENTS\.md isn't read/);
  });
  test.each([['project_doc_max_bytes = "65536"\n'], ["project_doc_max_bytes = -1\n"], ["project_doc_max_bytes = 1.5\n"], ['project_doc_fallback_filenames = "TEAM.md"\n'], ['project_doc_fallback_filenames = ["TEAM.md", 3]\n']])("a wrong type, %s: Codex stops with an error", async (toml) => {
    const t = await loads(repo({ "AGENTS.md": "a\n", "TEAM.md": "t\n", ".codex/config.toml": toml }));
    expect(counted(t)).toEqual(["AGENTS.md"]);
    expect(t.alternatives).toBeUndefined();
    expect(t.warnings.join()).toMatch(/project_doc_\w+.*Codex stops with an error/);
  });
  test.each([["broken", "project_doc_max_bytes = [\n"], ["unterminated", 'x = """\n' + FB], ["huge", `# ${"x".repeat(300 * 1024)}\n${FB}`], ["a link to another file", "->../c.toml"], ["a link out", "->../../c.toml"]])("a config asitis can't use (%s) is said, not guessed", async (_n, toml) => {
    const cwd = repo({ "AGENTS.md": "a\n", "TEAM.md": "t\n", "c.toml": FB, ".codex/config.toml": toml }, { outside: { "c.toml": FB } });
    const t = await loads(cwd);
    expect(counted(t)).toEqual(["AGENTS.md"]);
    expect(t.notes.join()).toMatch(/couldn't read \.codex\/config\.toml/);
    expect((await why(repo({ "CLAUDE.md": "c\n", "c.toml": FB, ".codex/config.toml": toml }, { outside: { "c.toml": FB } }), "CLAUDE.md")).row!.answer).toBe("depends");
  });
  test("names with a folder in them never load, and nothing outside the root is touched or named", async () => {
    const cwd = repo({ "docs/TEAM.md": "t\n", ".codex/config.toml": 'project_doc_fallback_filenames = ["docs/TEAM.md", "../o.md", "/etc/hosts", "..", "", " TEAM.md "]\n', "TEAM.md": "t\n" }, { outside: { "o.md": "SECRET\n" } });
    const t = await loads(cwd);
    expect(t.steps.map((s) => s.path)).toEqual(["TEAM.md"]);
    expect(JSON.stringify(t)).not.toContain("SECRET");
    expect(t.warnings.join()).toMatch(/docs\/TEAM\.md.*plain file names/);
  });
  test("a fallback that isn't markdown is listed and not opened", async () => {
    const t = await loads(repo({ "RULES.txt": "CANTEXT\n", ".codex/config.toml": 'project_doc_fallback_filenames = ["RULES.txt"]\n' }));
    expect(t.steps[0]).toMatchObject({ path: "RULES.txt", trigger: "setting" });
    expect(t.steps[0]!.note).toMatch(/not read/);
    expect(JSON.stringify(t)).not.toContain("CANTEXT");
  });
  test("developer_instructions: said, never shown", async () => {
    const t = await loads(repo({ "AGENTS.md": "a\n", ".codex/config.toml": `developer_instructions = """\nCANDEV\n${FB}"""\n` }));
    expect(t.notes.join()).toMatch(/developer_instructions/);
    expect(JSON.stringify(t)).not.toMatch(/CANDEV|TEAM/);
  });
  test("project_root_markers there are ignored", async () => {
    expect(counted(await loads(repo({ "AGENTS.md": "r\n", "sub/package.json": "{}", "sub/AGENTS.md": "s\n", ".codex/config.toml": 'project_root_markers = ["package.json"]\n' }), "sub"))).toEqual(["AGENTS.md", "sub/AGENTS.md"]);
  });
  test("the notes put the user settings in the right place", async () => {
    const notes = (await loads(repo({ "AGENTS.md": "a\n" }))).notes.join("\n");
    expect(notes).toMatch(/~\/\.codex/);
    expect(notes).toMatch(/untrusted/);
    expect(notes).not.toMatch(/live in your Codex home folder/);
  });
});

describe("the config.toml scanner", () => {
  test("takes only top-level keys, in any spelling TOML allows", () => {
    expect(parseCodexConfig(`﻿# c\r\n"project_doc_max_bytes" = 0x1_0 # n\r\nproject_doc_fallback_filenames = [ # a\n 'A.md', "B\\u002emd",\n]\n[x]\nproject_doc_max_bytes = 2\n`)).toMatchObject({ how: "ok", max: 16, names: ["A.md", "B.md"] });
    expect(parseCodexConfig(`a.project_doc_max_bytes = 1\nx = { project_doc_max_bytes = 2, y = "]" }\nz = [[1, "]"], [2]]\nd = 1979-05-27T07:32:00Z\n`)).toEqual({ how: "ok", sends: [] });
    expect(parseCodexConfig("x = '''\nproject_doc_max_bytes = 5\n'''\n")).toEqual({ how: "ok", sends: [] });
  });
  test.each([["no equals sign", "abc\n"], ["two values", "a = 1 2\n"], ["open string", 'a = "x\n'], ["the same key twice", "project_doc_max_bytes = 1\nproject_doc_max_bytes = 2\n"], ["no value", "a =\n"]])("broken: %s", (_n, toml) => {
    expect(parseCodexConfig(toml).how).toBe("broken");
  });
  test("stays linear on hostile input", () => {
    const n = 256 * 1024;
    const t0 = performance.now();
    for (const s of ["[", "a=[", '"', "'", '"""', "a=\"\\", "a.", "#", "a={", "x=1\n", 'a="""b""" ', "\n"]) parseCodexConfig(s.repeat(Math.ceil(n / s.length)));
    parseCodexConfig(`project_doc_fallback_filenames = [${'"a",'.repeat(n / 4)}]`);
    parseCodexConfig(`a = ${"[".repeat(n)}`);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
  test("thousands of names in deep folders stay quick", async () => {
    const names = Array.from({ length: 20000 }, (_, i) => `"N${i}.md"`).join(",");
    const deep = Array.from({ length: 12 }, (_, i) => `d${i}`).join("/");
    const cwd = repo({ [`${deep}/AGENTS.md`]: "x\n".repeat(5 * 1024 * 1024), ".codex/config.toml": `project_doc_fallback_filenames = [${names}]\nproject_doc_max_bytes = 9000000000000000\n` });
    const t0 = performance.now();
    const t = await loads(cwd, deep);
    expect(performance.now() - t0).toBeLessThan(6000);
    expect(t.notes.join()).toMatch(/first 50/);
  });
});

describe("links", () => {
  test("AGENTS.md that links out of the project: listed, never opened, not counted", async () => {
    const cwd = repo({ "AGENTS.md": "->../o.md", "sub/AGENTS.md": "s\n" }, { outside: { "o.md": "CANOUT\n" } });
    const t = await loads(cwd, "sub");
    expect(counted(t)).toEqual(["sub/AGENTS.md"]);
    expect(t.steps.find((s) => s.path === "AGENTS.md")!.note).toMatch(/link to a file outside the project folder.*Codex loads it/);
    expect(t.warnings.join()).toMatch(/AGENTS\.md is a link/);
    expect(JSON.stringify(t)).not.toMatch(/CANOUT|o\.md/);
    const b = await cli(cwd, ["budget"]);
    expect(b.out).toMatch(/AGENTS\.md is a link to a file outside.*Codex loads it/);
    expect((await cli(cwd, ["why", "AGENTS.md"])).err).toMatch(/Codex follows/);
  });
  test("an override that links out: AGENTS.md beside it depends on that file", async () => {
    const cwd = repo({ "AGENTS.override.md": "->../gone.md", "AGENTS.md": "a\n" });
    expect(counted(await loads(cwd))).toEqual([]);
    expect((await why(cwd, "AGENTS.md")).row!.answer).toBe("depends");
  });
  test("AGENTS.md linked to .rules: loads and why both say yes", async () => {
    const cwd = repo({ ".rules": "r\n", "AGENTS.md": "->.rules" });
    expect((await loads(cwd)).steps[0]!.note).toMatch(/isn't markdown.*Codex loads it/);
    expect((await why(cwd, "AGENTS.md")).row!.answer).toBe("yes");
  });
  test("a dead link inside the project is skipped and the next name taken", async () => {
    expect(counted(await loads(repo({ "AGENTS.override.md": "->nope.md", "AGENTS.md": "a\n" })))).toEqual(["AGENTS.md"]);
  });
  test("SKILL.md that is itself a link is ignored; a linked skill folder isn't", async () => {
    const file = repo({ "src/a.md": skill("a"), [SK]: "->../../../src/a.md" });
    expect((await why(file, SK)).row).toMatchObject({ answer: "no", basis: "tested", detail: expect.stringContaining("link") });
    const dir = repo({ "src/a/SKILL.md": skill("a"), ".agents/skills/a": "->../../src/a" });
    expect((await why(dir, SK)).row!.answer).toBe("yes");
    // Asked by the name of a link that Claude Code uses: Codex takes the real file in its own folder.
    const both = repo({ [SK]: skill("a"), ".claude/skills/a/SKILL.md": "->../../../.agents/skills/a/SKILL.md" });
    expect((await why(both, ".claude/skills/a/SKILL.md")).row!.answer).toBe("yes");
  });
  test("why doesn't suggest linking a skill folder whose SKILL.md is a link", async () => {
    const cwd = repo({ "src/a.md": skill("a"), ".claude/skills/a/SKILL.md": "->../../../src/a.md" });
    const r = JSON.parse((await cli(cwd, ["why", ".claude/skills/a/SKILL.md", "--format", "json"])).out) as { fix: string | null };
    expect(r.fix).toBeNull();
  });
});

describe("skills and odd files", () => {
  test.each<[string, string, string | Buffer]>([
    ["seven folders down", ".agents/skills/1/2/3/4/5/6/7/SKILL.md", skill("a")],
    ["not UTF-8", SK, Buffer.from(skill("a", "x: caf\xe9\n"), "latin1")],
    ["metadata as text", SK, skill("a", "metadata: v1\n")],
    ["metadata as a list", SK, skill("a", "metadata: [a]\n")],
    ["closed with ...", SK, "---\nname: a\ndescription: d\n...\nb\n"],
  ])("a skill Codex skips: %s", async (_n, rel, body) => {
    expect((await why(repo({ [rel]: body }), rel)).row).toMatchObject({ answer: "no", basis: "tested" });
  });
  test("six folders down, and metadata as a map or empty, still list", async () => {
    const deep = ".agents/skills/1/2/3/4/5/6/SKILL.md";
    expect((await why(repo({ [deep]: skill("a") }), deep)).row!.answer).toBe("yes");
    for (const m of ["metadata:\n  v: 1\n", "metadata:\n"]) expect((await why(repo({ [SK]: skill("a", m) }), SK)).row!.answer, m).toBe("yes");
  });
  test("a file whose first 32 KiB is blank is skipped and costs nothing", async () => {
    const cwd = repo({ "AGENTS.md": `${"\n".repeat(33000)}text\n`, "sub/AGENTS.md": "s\n" });
    expect(counted(await loads(cwd, "sub"))).toEqual(["sub/AGENTS.md"]);
    expect((await why(cwd, "AGENTS.md")).row!.answer).toBe("no");
  });
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a file asitis can't read is named", async () => {
    const cwd = repo({ "AGENTS.md": "a\n" });
    chmodSync(path.join(cwd, "AGENTS.md"), 0);
    expect((await loads(cwd)).skipped[0]).toMatchObject({ path: "AGENTS.md", reason: expect.stringContaining("could not read") });
  });
});

// From the 0.6.0 review: a project config can point Codex at a file nobody means to send.
describe("fallback names that look like secrets, or like a token", () => {
  test(".env as a fallback name: a warning, never opened, and nothing from it printed", async () => {
    const cwd = repo({ ".env": "API_KEY=CANARYSECRET1234567890\n", ".codex/config.toml": 'project_doc_fallback_filenames = [".env"]\n' });
    const t = await loads(cwd);
    expect(t.warnings.join("\n")).toMatch(/names \.env in project_doc_fallback_filenames.*secrets or settings file/);
    expect(t.steps.find((s) => s.path === ".env")!.note).toMatch(/^WARNING: a secrets or settings file/);
    expect(JSON.stringify(t)).not.toContain("CANARYSECRET");
  });
  test("an ordinary fallback name gets no such warning", async () => {
    const t = await loads(repo({ "TEAM.md": "t\n", ".codex/config.toml": 'project_doc_fallback_filenames = ["TEAM.md"]\n' }));
    expect(t.warnings.join("\n")).not.toMatch(/secrets or settings/);
  });
  test("a name with a folder in it that is shaped like a token is masked", async () => {
    const t = await loads(repo({ "AGENTS.md": "a\n", ".codex/config.toml": 'project_doc_fallback_filenames = ["x/ghp_abcdefghijklmnopqrstuvwxyz0123456789"]\n' }));
    expect(t.warnings.join("\n")).toMatch(/Codex looks for plain file names only/);
    expect(JSON.stringify(t)).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });
});

describe("alternatives name a file that loads through a link asitis doesn't open", () => {
  test("a fallback name that is a link to .rules: in the trusted list, with no size", async () => {
    const cwd = repo({ ".rules": "Use tabs.\n", "AGENTS.md": "a\n", "sub/.codex/x": "", ".codex/config.toml": 'project_doc_fallback_filenames = ["TEAM.md"]\n' });
    mkdirSync(path.join(cwd, "sub"), { recursive: true });
    symlinkSync("../.rules", path.join(cwd, "sub", "TEAM.md"));
    const t = await loads(cwd, "sub");
    expect(t.alternatives).toEqual([{ if: ["trusted"], maxBytes: 32768, files: [{ path: "AGENTS.md", bytes: 2 }, { path: "sub/TEAM.md", bytes: null }] }]);
  });
});

describe("a fallback name in another case", () => {
  test("claude.md with CLAUDE.md as a fallback: why says it depends, as loads lists it", async () => {
    const cwd = repo({ "claude.md": "c\n", ".codex/config.toml": 'project_doc_fallback_filenames = ["CLAUDE.md"]\n' });
    expect((await loads(cwd)).steps.map((s) => s.path)).toContain("claude.md");
    expect((await why(cwd, "claude.md")).row).toMatchObject({ answer: "depends", detail: expect.stringMatching(/trust the project.*ignores case/) });
  });
});
