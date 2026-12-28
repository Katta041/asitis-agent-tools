// Frontmatter as Claude Code 2.1.357 read it in real sessions on 28 December 2026
// (data/claude-frontmatter-2.1.357.json), and what why, loads and lint say about the same files.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { claudeFields } from "../src/claude-fields.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));
function repo(files: Record<string, string>): string {
  const t = tempDir("asitis-fm-");
  temps.push(t.cleanup);
  mkdirSync(path.join(t.dir, ".git"));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  return t.dir;
}
async function cli(cwd: string, args: string[], tty = false): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const io: CliIO = { out: (s) => void (out += s), err: (s) => void (err += s), cwd, nodeVersion: process.versions.node, debug: false, ...(tty ? { tty: true } : {}) };
  const code = await run(args, io);
  return { code, out, err };
}
/** How loads has a file for Claude Code: its trigger, "skipped: why", or null when it isn't mentioned. */
async function why(cwd: string, file: string, from?: string): Promise<{ answer: string; detail: string; matches?: number | null }> {
  const r = await cli(cwd, ["why", file, "--tool", "claude-code", "--format", "json", ...(from ? ["--from", from] : [])]);
  return (JSON.parse(r.out) as { agents: Array<{ answer: string; detail: string; matches?: number | null }> }).agents[0]!;
}
async function lint(cwd: string): Promise<Array<{ ruleId: string; path: string; message: string; severity: string }>> {
  return (JSON.parse((await cli(cwd, ["lint", "--format", "json"])).out) as { findings: Array<{ ruleId: string; path: string; message: string; severity: string }> }).findings;
}



type Got = "launch" | string[];
interface Data { rules: Array<[string, string, Got]>; crlf: Array<[string, string, Got]>; skills: Array<[string, string, string]>; commands: Array<[string, string]>; agents: Array<[string, string[]]>; blankClaudeMd: Array<[string, boolean]> }
const DATA = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "data/claude-frontmatter-2.1.357.json"), "utf8")) as Data;
const fill = (t: string, name: string): string => t.replaceAll("{N}", name).replaceAll("{D}", "Does a thing");
const TREE = { "src/a.ts": "", "lib/b.py": "", "other/c.txt": "" };

/** Rules asitis can't settle, with what it says instead. Everything else has to be right. */
const RULES_UNKNOWN = ["bracket-star", "bracket-open", "colon-flow", "colon-flow2", "flow-in", "flow-in2", "flow-in3", "flow-in4", "flow-in5", "flow-in6", "flow-in7", "c-comma", "c-comma-l", "comma-v"];

describe("rules", () => {
  test("why and loads give what happened, for every form", async () => {
    const wrong: string[] = [];
    const unknown: string[] = [];
    for (let at = 0; at < DATA.rules.length; at += 25) {
      const part = DATA.rules.slice(at, at + 25);
      const cwd = repo({ ...TREE, ...Object.fromEntries(part.map(([k, t]) => [`.claude/rules/${k}.md`, `${t}Use two spaces.\n`])) });
      const plan = JSON.parse((await cli(cwd, ["loads", "--tool", "claude-code", "--format", "json"])).out) as { tools: Array<{ steps: Array<{ path: string; trigger: string }> }> };
      for (const [k, , got] of part) {
        const w = await why(cwd, `.claude/rules/${k}.md`);
        const step = plan.tools[0]!.steps.find((s) => s.path === `.claude/rules/${k}.md`);
        if (w.answer === "unknown") { unknown.push(k); continue; }
        const want = got === "launch" ? "yes" : got.length ? "later" : "no|not-now";
        if (!want.split("|").includes(w.answer)) wrong.push(`${k}: why ${w.answer}, Claude Code ${String(got)}`);
        if (step && (step.trigger === "launch") !== (got === "launch")) wrong.push(`${k}: loads ${step.trigger}, Claude Code ${String(got)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(unknown.sort()).toEqual([...RULES_UNKNOWN].sort());
    expect(DATA.rules.length).toBeGreaterThan(300);
  }, 60_000);
  test("lint doesn't call one unread that Claude Code reads, or the other way round", async () => {
    const wrong: string[] = [];
    const cwd = repo({ ...TREE, ...Object.fromEntries(DATA.rules.map(([k, t]) => [`.claude/rules/${k}.md`, `${t}Use two spaces.\n`])) });
    const by = new Map<string, string>();
    for (const f of await lint(cwd)) if (f.ruleId.startsWith("frontmatter-")) by.set(f.path, `${by.get(f.path) ?? ""} ${f.message}`);
    for (const [k, t, got] of DATA.rules) {
      const m = by.get(`.claude/rules/${k}.md`) ?? "";
      if (got !== "launch" && /ignores all of it|loads as if it had no paths/.test(m)) wrong.push(`${k}: ${m}`);
      // It has a paths line that a reader would expect to work, and it doesn't.
      if (got === "launch" && /still reads it|takes the last one/.test(m) && /^paths:\s*(?:"src|src|\n\s*- "src)/m.test(t)) wrong.push(`${k}: ${m}`);
    }
    expect(wrong).toEqual([]);
  }, 60_000);
});

test("CRLF line ends: right where the second try works, and can't tell where it's odd", async () => {
  const cwd = repo({ ...TREE, ...Object.fromEntries(DATA.crlf.map(([k, t]) => [`.claude/rules/${k}.md`, `${t}Use tabs.\n`])) });
  const wrong: string[] = [];
  let unknown = 0;
  for (const [k, , got] of DATA.crlf) {
    const { answer } = await why(cwd, `.claude/rules/${k}.md`);
    if (answer === "unknown") unknown++;
    else if (answer !== (got === "launch" ? "yes" : "later")) wrong.push(`${k}: ${answer}, Claude Code ${String(got)}`);
  }
  expect(wrong).toEqual([]);
  expect(unknown).toBeLessThan(60);
});

describe("skills, commands and subagents", () => {
  test("skills", async () => {
    const wrong: string[] = [];
    for (const [k, t, got] of DATA.skills) {
      const cwd = repo({ [`.claude/skills/z${k}/SKILL.md`]: `${fill(t, `z${k}`)}\nBody.\n` });
      const w = await why(cwd, `.claude/skills/z${k}/SKILL.md`);
      const says = w.answer !== "yes" ? w.answer : /only its name/.test(w.detail) ? "-/" : /first line/.test(w.detail) ? "B/" : /hides it from your/.test(w.detail) ? "D" : "Ds/";
      const want = k.startsWith("dmi-") && got === "-s/" ? "depends" : got === "-s/" ? "Ds/" : got;
      if (says !== want) wrong.push(`${k}: ${says} (${w.detail}), Claude Code ${got}`);
    }
    expect(wrong).toEqual([]);
  }, 60_000);
  test("commands", async () => {
    const wrong: string[] = [];
    const text = new Map(DATA.skills.map(([k, t]) => [k, t]));
    for (const [k, got] of DATA.commands) {
      const w = await why(repo({ [`.claude/commands/z${k}.md`]: `${fill(text.get(k)!, `z${k}`)}\nBody.\n` }), `.claude/commands/z${k}.md`);
      if (w.answer !== "yes") wrong.push(`${k}: ${w.answer}`);
      if (got === "D/" && /first line|only its name/.test(w.detail)) wrong.push(`${k}: ${w.detail}, Claude Code ${got}`);
    }
    expect(wrong).toEqual([]);
  }, 60_000);
  test("subagents", async () => {
    const wrong: string[] = [];
    const text = new Map(DATA.skills.map(([k, t]) => [k, t]));
    for (const [k, got] of DATA.agents) {
      const w = await why(repo({ [`.claude/agents/f${k}.md`]: `${fill(text.get(k)!, `z${k}`)}\nBody.\n` }), `.claude/agents/f${k}.md`);
      if (w.answer !== (got.length ? "yes" : "no")) wrong.push(`${k}: ${w.answer} (${w.detail}), Claude Code ${got.join()}`);
    }
    expect(wrong).toEqual([]);
  }, 60_000);
});

test("a CLAUDE.md that holds only frontmatter, in every form", async () => {
  const wrong: string[] = [];
  for (const [t, agents] of DATA.blankClaudeMd) {
    const cwd = repo({ "CLAUDE.md": t, "AGENTS.md": "Use pnpm.\n", ".claude/rules/r.md": t });
    if ((await why(cwd, "AGENTS.md")).answer !== (agents ? "yes" : "no")) wrong.push(JSON.stringify(t));
    if ((await why(cwd, ".claude/rules/r.md")).answer !== (agents ? "no" : "yes")) wrong.push(`rule ${JSON.stringify(t)}`);
  }
  expect(wrong).toEqual([]);
});

test("the parser stays linear on hostile text", () => {
  const t0 = performance.now();
  for (const t of [`---${"\n".repeat(200_000)}`, `---\n${"a: ".repeat(60_000)}`, `---\n${"\t".repeat(60_000)}x\n---\n`, `---\n${"- ".repeat(30_000)}\n---\n`, `---\na: &a [x]\n${"b: [*a,*a,*a]\n".repeat(2000)}---\n`, `---\n${"[".repeat(5000)}\n---\n`]) claudeFields(t);
  expect(performance.now() - t0).toBeLessThan(4000);
});
