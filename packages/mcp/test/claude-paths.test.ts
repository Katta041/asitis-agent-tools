// The paths field of Claude Code rules and skills, against what 2.1.357 did in real sessions on 28 December
// 2026 (data/claude-paths-2.1.357.json), and what loads, lint and why make of it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { claudeMatcher, claudeMatches, claudePaths, claudePatterns } from "../src/load/claude-paths.js";
import { Budget } from "../src/load/glob.js";
import { countClaude } from "../src/load/match.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));
function repo(files: Record<string, string>): string {
  const t = tempDir("asitis-paths-");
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
interface Step { path: string; trigger: string; counted: boolean; kind: string }
interface Plan { tool: string; steps: Step[]; skipped: Array<{ path: string; reason: string }>; warnings: string[] }
/** How loads has a file for Claude Code: its trigger, "skipped: why", or null when it isn't mentioned. */
async function loads(cwd: string, file: string, from?: string): Promise<string | null> {
  const r = await cli(cwd, ["loads", ...(from ? [from] : []), "--root", cwd, "--tool", "claude-code", "--format", "json"]);
  const p = (JSON.parse(r.out) as { tools: Plan[] }).tools[0]!;
  const s = p.steps.find((x) => x.path === file && (x.kind === "file" || x.kind === "import"));
  const k = p.skipped.find((x) => x.path === file);
  expect(s && k, `${file} is both loaded and skipped`).toBeFalsy();
  return s ? s.trigger : k ? `skipped: ${k.reason}` : null;
}
async function why(cwd: string, file: string, from?: string): Promise<{ answer: string; detail: string; matches?: number | null }> {
  const r = await cli(cwd, ["why", file, "--tool", "claude-code", "--format", "json", ...(from ? ["--from", from] : [])]);
  return (JSON.parse(r.out) as { agents: Array<{ answer: string; detail: string; matches?: number | null }> }).agents[0]!;
}
async function lint(cwd: string): Promise<Array<{ ruleId: string; path: string; message: string; severity: string }>> {
  return (JSON.parse((await cli(cwd, ["lint", "--format", "json"])).out) as { findings: Array<{ ruleId: string; path: string; message: string; severity: string }> }).findings;
}


type Value = string | string[];
interface Data {
  tables: Array<{ files: string[]; rules: Array<[Value, string[] | "launch"]> }>;
  base: { patterns: string[]; runs: Array<{ start: string; read: string; rulesIn: string; loaded: string[]; launch: string[] }> };
  skills: { patterns: string[]; runs: Array<{ start: string; read: string; skillsIn: string; listed: string[] }> };
}
const DATA = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "data/claude-paths-2.1.357.json"), "utf8")) as Data;
const steps = (): Budget => new Budget(1_000_000);
const NOT_SETTLED = ["src/[a.ts", "src\\**", "src\\a.ts", "[src/**]", "src/{a,b", "src/{}.ts", ".\\src\\**", "**/**/src/**", "src/\\*.ts", "src/\\{x\\}/**"];
const rule = (paths: string, body = "Use two spaces."): string => `---\npaths: ${paths}\n---\n${body}\n`;

describe("paths values against the recorded sessions", () => {
  test("every cell of the tables, except the values named as not settled", () => {
    const wrong: string[] = [];
    const unsure: string[] = [];
    let cells = 0;
    for (const t of DATA.tables) for (const [value, got] of t.rules) {
      const c = claudePaths(claudePatterns(value));
      if (c.unsure.length) { unsure.push(...c.unsure); continue; }
      if (c.all !== (got === "launch")) { wrong.push(`${JSON.stringify(value)} at launch`); continue; }
      const many = claudeMatcher(c);
      for (const f of t.files) {
        cells++;
        if (!c.all && (claudeMatches(c, f, steps()) !== got.includes(f) || many(f, steps()) !== got.includes(f))) wrong.push(`${JSON.stringify(value)} on ${f}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(unsure).toEqual(NOT_SETTLED);
    expect(cells).toBeGreaterThan(5000);
  });
  test("rules: patterns count from the folder that holds .claude, for files in the start folder or below", () => {
    const wrong: string[] = [];
    for (const r of DATA.base.runs) for (const p of DATA.base.patterns) {
      const c = claudePaths([p]);
      const inside = (f: string, d: string): boolean => d === "" || f.startsWith(`${d}/`);
      const hit = !c.all && inside(r.read, r.start) && inside(r.read, r.rulesIn) && claudeMatches(c, r.rulesIn ? r.read.slice(r.rulesIn.length + 1) : r.read, steps());
      // A rule with only ** below the start folder waits for a file there instead.
      if (p !== "**" && hit !== r.loaded.includes(p)) wrong.push(`${p} in ${r.rulesIn || "."}, started in ${r.start || "."}, read ${r.read}`);
    }
    expect(wrong).toEqual([]);
  });
  test("skills: patterns count from the start folder, and a nested skill's are not looked at", () => {
    const wrong: string[] = [];
    for (const r of DATA.skills.runs) for (const p of DATA.skills.patterns) {
      const c = claudePaths([p]);
      if (c.unsure.length) continue;
      const nested = r.start === "" && r.skillsIn !== "";
      const inside = r.start === "" || r.read.startsWith(`${r.start}/`);
      const want = nested ? r.read.startsWith(`${r.skillsIn}/`) : c.all || (inside && claudeMatches(c, r.start ? r.read.slice(r.start.length + 1) : r.read, steps()) === true);
      if (want !== r.listed.includes(p)) wrong.push(`${p} in ${r.skillsIn || "."}, started in ${r.start || "."}, read ${r.read}`);
    }
    expect(wrong).toEqual([]);
  });
  test("a repo with 60,000 files still gets a count", () => {
    const names = Array.from({ length: 60_000 }, (_, i) => `products/p${i % 300}/backend/api/v${i % 7}/deep/er/f${i}.py`);
    const ctx = { names: new Set(names), walk: { skippedDirs: ["node_modules"] }, launchOnly: false } as unknown as Parameters<typeof countClaude>[0];
    expect(countClaude(ctx, ["posthog/api/**", "products/*/backend/api/**", "products/*/backend/presentation/**"], "", "")).toEqual({ count: 60_000, complete: true });
    expect(countClaude(ctx, ["posthog/api/**", "products/*/frontend/**"], "", "")).toEqual({ count: 0, complete: true });
  });
  test("hostile patterns stay bounded", () => {
    const t0 = performance.now();
    for (const p of [`${"*a".repeat(200)}*b`, `${"**/a/".repeat(60)}x`, "{a,b}".repeat(60), "{".repeat(400)]) claudeMatches(claudePaths([p]), `${"a/".repeat(2000)}${"a".repeat(3000)}`, new Budget(2_000_000));
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

const dead = async (cwd: string): Promise<Array<{ path: string; message: string }>> => (await lint(cwd)).filter((f) => f.ruleId === "path-rule-matches-nothing").map(({ path: p, message }) => ({ path: p, message }));

describe("why, loads and lint agree on paths", () => {
  test.each(["src/**", "src/", "{src,lib}/**", "web/**", "**/src/*.ts"])("%s takes packages/web/src/a.ts", async (p) => {
    const cwd = repo({ ".claude/rules/a.md": rule(`"${p}"`), "packages/web/src/a.ts": "" });
    expect(await why(cwd, ".claude/rules/a.md")).toMatchObject({ answer: "later", matches: 1 });
    expect(await loads(cwd, ".claude/rules/a.md")).toBe("on-match");
    expect(await dead(cwd)).toEqual([]);
  });
  test.each(["src/api/**", "/src/**", "src/*", "src/**/*.ts"])("%s doesn't, and lint doesn't say to delete the file", async (p) => {
    const cwd = repo({ ".claude/rules/a.md": rule(`"${p}"`), "packages/web/src/a.ts": "", "packages/web/src/api/b.ts": "" });
    expect((await why(cwd, ".claude/rules/a.md")).answer).toBe("not-now");
    const f = await dead(cwd);
    expect(f).toHaveLength(1);
    expect(f[0]!.message).not.toMatch(/delete|never loads/);
  });
  test("./src/** can't match: why says No, lint gives the exact fix", async () => {
    const cwd = repo({ ".claude/rules/a.md": rule("./src/**"), "src/a.ts": "" });
    const w = await why(cwd, ".claude/rules/a.md");
    expect(w).toMatchObject({ answer: "no" });
    expect(w.detail).toContain("/src/**");
    expect(await loads(cwd, ".claude/rules/a.md")).toMatch(/^skipped: /);
    const f = await dead(cwd);
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toContain("Write \"/src/**\" instead");
    // The fix works.
    expect((await why(repo({ ".claude/rules/a.md": rule("/src/**"), "src/a.ts": "" }), ".claude/rules/a.md")).answer).toBe("later");
  });
  test("one dead pattern beside a live one: Later, and lint still names it", async () => {
    const cwd = repo({ ".claude/rules/a.md": rule('["docs/**", "./src/**"]'), "src/a.ts": "", "docs/a.md": "x\n" });
    expect(await why(cwd, ".claude/rules/a.md")).toMatchObject({ answer: "later", matches: 1 });
    const f = await dead(cwd);
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toMatch(/other pattern/);
  });
  test(".. and // can't match either, and get no invented fix", async () => {
    for (const p of ["../src/**", "src/../lib/**", "src//a.ts"]) {
      const cwd = repo({ ".claude/rules/a.md": rule(`"${p}"`), "src/a.ts": "", "lib/a.ts": "" });
      expect((await why(cwd, ".claude/rules/a.md")).answer, p).toBe("no");
      const f = await dead(cwd);
      expect(f, p).toHaveLength(1);
      expect(f[0]!.message, p).not.toContain("Write \"");
    }
  });
  test("a pattern the runs don't settle: Can't tell, and no finding", async () => {
    const cwd = repo({ ".claude/rules/a.md": rule("'src\\api\\**'"), "src/api/a.ts": "" });
    expect((await why(cwd, ".claude/rules/a.md")).answer).toBe("unknown");
    expect(await dead(cwd)).toEqual([]);
  });
  test("[id] is a character class: lint says how to name the folder", async () => {
    const f = await dead(repo({ ".claude/rules/a.md": rule('"app/[id]/**"'), "app/[id]/page.tsx": "" }));
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toContain("app/\\[id\\]/**");
  });
  test("a ! pattern only takes files out", async () => {
    expect((await why(repo({ ".claude/rules/a.md": rule('["**/*.ts", "!a.ts"]'), "a.ts": "" }), ".claude/rules/a.md")).answer).toBe("not-now");
    // Not out of a folder that's matched as a whole, as in a .gitignore.
    expect((await why(repo({ ".claude/rules/a.md": rule('["src/**", "!src/a.ts"]'), "src/a.ts": "" }), ".claude/rules/a.md")).answer).toBe("later");
  });
  test("a folder asitis doesn't walk: no claim that nothing matches", async () => {
    for (const p of ["dist/**", "**/node_modules/x/**", "packages/a/dist/**"]) {
      const cwd = repo({ ".claude/rules/a.md": rule(`"${p}"`), "packages/a/dist/x.js": "", "node_modules/x/y.js": "", "dist/y.js": "" });
      expect((await why(cwd, ".claude/rules/a.md")).answer, p).toBe("later");
      expect(await dead(cwd), p).toEqual([]);
    }
  });
  test("a root rule from a subfolder start: only files in that folder bring it in", async () => {
    const cwd = repo({ ".claude/rules/a.md": rule("src/api/**"), ".claude/rules/b.md": rule("p/src/**"), "src/api/a.ts": "", "p/src/a.ts": "" });
    expect((await why(cwd, ".claude/rules/a.md", "p")).answer).toBe("not-now");
    expect(await why(cwd, ".claude/rules/b.md", "p")).toMatchObject({ answer: "later", matches: 1 });
  });
  test("a skill's paths count from the start folder", async () => {
    const skill = (p: string): string => `---\nname: s\ndescription: d\npaths: ${p}\n---\nx\n`;
    const cwd = repo({ ".claude/skills/s/SKILL.md": skill("src/api/**"), ".claude/skills/t/SKILL.md": skill("./src/**"), "p/src/api/a.ts": "" });
    expect((await why(cwd, ".claude/skills/s/SKILL.md")).answer).toBe("not-now");
    expect((await why(cwd, ".claude/skills/s/SKILL.md", "p")).answer).toBe("later");
    expect((await why(cwd, ".claude/skills/t/SKILL.md")).answer).toBe("no");
    expect((await dead(cwd)).map((f) => f.path)).toEqual([".claude/skills/t/SKILL.md"]);
  });
  test("Cursor and Copilot patterns keep their own rules", async () => {
    const f = await dead(repo({ ".cursor/rules/a.mdc": "---\nglobs: src/**\n---\nx\n", ".cursor/rules/b.mdc": "---\nglobs: ./src/**\n---\nx\n", ".github/instructions/a.instructions.md": "---\napplyTo: src/**\n---\nx\n", "packages/web/src/a.ts": "" }));
    expect(f.map((x) => x.path).sort()).toEqual([".cursor/rules/a.mdc", ".github/instructions/a.instructions.md"]);
  });
});
