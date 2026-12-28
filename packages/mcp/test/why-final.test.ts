// What the final review of 0.5.0 found on 28 December 2026: fixes that would do harm, and places where
// lint, why and Claude Code 2.1.357 said different things.
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { connect, tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));
function repo(files: Record<string, string>): string {
  const t = tempDir("asitis-final-");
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
async function lint(cwd: string): Promise<Array<{ ruleId: string; path: string; message: string; severity: string }>> {
  return (JSON.parse((await cli(cwd, ["lint", "--format", "json"])).out) as { findings: Array<{ ruleId: string; path: string; message: string; severity: string }> }).findings;
}

interface Report { agents: Array<{ tool: string; answer: string; detail: string }>; headline: string | null; fix: string | null }
const report = async (cwd: string, file: string, ...args: string[]): Promise<Report> => JSON.parse((await cli(cwd, ["why", file, "--format", "json", ...args])).out) as Report;
const row = (r: Report, tool = "claude-code"): Report["agents"][number] => r.agents.find((x) => x.tool === tool)!;
const AG = "Use pnpm for every install, never npm.\n";

describe("no fix that could harm someone", () => {
  test.each([
    ["docs/agents.md"], ["docs/ko/agents.md"], ["docs/src/ai/agents.md"], ["apps/docs/docs/providers/gemini.md"], ["skills/x/references/agents.md"], ["website/claude.md"], ["pkg/agents.md"], [".claude/agents.md"], [".github/claude.md"],
  ])("%s isn't told to change its name", async (f) => {
    expect((await report(repo({ [f]: `# Agents\n\n${AG}`, "README.md": "x\n" }), f)).fix).toBeNull();
  });
  test("one at the top is, unless something says it's a page", async () => {
    expect((await report(repo({ "agents.md": AG }), "agents.md")).fix).toMatch(/git mv agents\.md AGENTS\.md/);
    expect((await report(repo({ "agents.md": AG, "README.md": "See [agents](agents.md).\n" }), "agents.md")).fix).toBeNull();
    expect((await report(repo({ "agents.md": `---\ntitle: Agents\n---\n${AG}` }), "agents.md")).fix).toBeNull();
    expect((await report(repo({ "gemini.md": AG, "mkdocs.yml": "x\n" }), "gemini.md")).fix).toBeNull();
  });
  test("claude.md beside Agents.md: a No on every disk, and no rename that wouldn't help", async () => {
    const r = await report(repo({ "claude.md": "Root.\n", "Agents.md": AG }), "Agents.md");
    expect(row(r).answer).toBe("no");
    expect(r.fix).toBeNull();
  });
  test("AGENTS.md in another tool's folder: no CLAUDE.md for that folder", async () => {
    for (const d of [".codex", ".cursor", ".github", "sub/.opencode"]) expect((await report(repo({ "CLAUDE.md": "Root.\n", [`${d}/AGENTS.md`]: AG }), `${d}/AGENTS.md`)).fix, d).toBeNull();
  });
  test("a skill's own AGENTS.md: not into CLAUDE.md", async () => {
    const cwd = repo({ "CLAUDE.md": "Root.\n", ".claude/skills/a/SKILL.md": "---\nname: a\ndescription: d\n---\nx\n", ".claude/skills/a/AGENTS.md": AG, "pkg/AGENTS.md": AG });
    expect((await report(cwd, ".claude/skills/a/AGENTS.md")).fix).toBeNull();
    expect((await report(cwd, "pkg/AGENTS.md")).fix).toMatch(/add pkg\/CLAUDE\.md with the line @AGENTS\.md/);
  });
  test("files about a folder, and files something links to, stay where they are", async () => {
    expect((await report(repo({ ".github/instructions/README.md": "x\n" }), ".github/instructions/README.md")).fix).toBeNull();
    expect((await report(repo({ ".claude/agents/README.md": "x\n" }), ".claude/agents/README.md")).fix).toBeNull();
    expect((await report(repo({ ".claude/rules/README.mdc": "x\n" }), ".claude/rules/README.mdc")).fix).toBeNull();
    expect((await report(repo({ ".claude/rules/data.txt": "x\n" }), ".claude/rules/data.txt")).fix).toBeNull();
    expect((await report(repo({ ".claude/skills/shared.md": "x\n", ".claude/skills/a/SKILL.md": "---\nname: a\ndescription: d\n---\nRead ../shared.md\n" }), ".claude/skills/shared.md")).fix).toBeNull();
    expect((await report(repo({ ".claude/skills/a/SKILL.md": "---\nname: a\ndescription: d\n---\nx\n", ".claude/skills/a/examples/b/SKILL.md": "---\nname: b\ndescription: d\n---\nx\n" }), ".claude/skills/a/examples/b/SKILL.md")).fix).toBeNull();
  });
  test("a Cursor rule in .claude/rules: the fix mentions globs, which Claude Code ignores", async () => {
    const cwd = repo({ ".claude/rules/a.mdc": "---\nglobs: src/**\n---\nx\n" });
    expect((await report(cwd, ".claude/rules/a.mdc")).fix).toMatch(/Write its globs as paths too/);
  });
});

describe("lint, why and Claude Code on .codex/AGENTS.md", () => {
  test("under a CLAUDE.md in between: both say it loads from higher up", async () => {
    const cwd = repo({ "sub/CLAUDE.md": "c\n", "sub/.codex/AGENTS.md": AG, "sub/.codex/x.md": "x\n" });
    const f = (await lint(cwd)).filter((x) => x.path === "sub/.codex/AGENTS.md" && x.ruleId === "agents-md-shadowed");
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toMatch(/started in sub or below it.*loads it in one started higher up/);
    expect(row(await report(cwd, "sub/.codex/AGENTS.md")).answer).toBe("later");
  });
  test("a note whatever else is shadowed, up to the number that's listed one by one", async () => {
    const files = { "CLAUDE.md": "Root.\n", ".codex/AGENTS.md": AG, "pkg/AGENTS.md": "Run make.\n" };
    const f = (await lint(repo(files))).filter((x) => x.ruleId === "agents-md-shadowed");
    expect(f.map((x) => [x.path, x.severity])).toEqual([[".codex/AGENTS.md", "note"], ["pkg/AGENTS.md", "warning"]]);
  });
  test("the CLAUDE.md above .github/AGENTS.md isn't 'here'", async () => {
    for (const d of [".github", ".cursor"]) expect(row(await report(repo({ "CLAUDE.md": "Root.\n", [`${d}/AGENTS.md`]: AG }), `${d}/AGENTS.md`)).detail).toMatch(/^CLAUDE\.md is above it/);
    expect(row(await report(repo({ "CLAUDE.md": "Root.\n", ".claude/AGENTS.md": AG }), ".claude/AGENTS.md")).detail).toMatch(/^CLAUDE\.md is here/);
  });
});

// From 300 random repos, each run in 2.1.357 and compared.
describe("what the random round found", () => {
  const linked = (cwd: string, at: string, to: string): void => { mkdirSync(path.dirname(path.join(cwd, at)), { recursive: true }); symlinkSync(to, path.join(cwd, at)); };
  test("a rule that's a link to a file outside the start folder isn't loaded", async () => {
    const cwd = repo({ "shared/rules/a.md": AG, "shared/rules/b.md": `---\npaths: "**/*.ts"\n---\n${AG}`, "pkg/x.ts": "", "pkg/own/c.md": AG });
    linked(cwd, ".claude/rules", "../shared/rules");
    linked(cwd, "pkg/.claude/rules/c.md", "../../own/c.md");
    linked(cwd, "pkg/.claude/rules/a.md", "../../../shared/rules/a.md");
    expect(row(await report(cwd, ".claude/rules/a.md")).answer).toBe("yes");
    expect(row(await report(cwd, ".claude/rules/b.md")).answer).toBe("later");
    for (const f of [".claude/rules/a.md", ".claude/rules/b.md", "pkg/.claude/rules/a.md"]) expect(row(await report(cwd, f, "--from", "pkg")), f).toMatchObject({ answer: "depends", detail: expect.stringMatching(/really shared\/rules\/[ab]\.md, outside the start folder/) as string });
    expect(row(await report(cwd, "pkg/.claude/rules/c.md", "--from", "pkg")).answer).toBe("yes");
    expect((await cli(cwd, ["loads", "pkg", "--root", cwd, "--tool", "claude-code"])).out).toMatch(/it's really shared\/rules\/a\.md/);
  });
  test("a CLAUDE.md that's a link to a file outside the start folder is", async () => {
    const cwd = repo({ "docs/g.md": AG, "pkg/x.ts": "" });
    linked(cwd, "pkg/CLAUDE.md", "../docs/g.md");
    expect(row(await report(cwd, "pkg/CLAUDE.md", "--from", "pkg")).answer).toBe("yes");
  });
  test("a claude.md with nothing in it doesn't stop AGENTS.md on any disk", async () => {
    expect(row(await report(repo({ "claude.md": "<!-- note -->\n", "AGENTS.md": AG }), "AGENTS.md")).answer).toBe("yes");
    expect(row(await report(repo({ "claude.md": "Root.\n", "AGENTS.md": AG }), "AGENTS.md")).answer).toBe("depends");
  });
  test("a CLAUDE.md in .claude/rules with frontmatter nobody has settled: can't tell, for it and for AGENTS.md", async () => {
    const cwd = repo({ ".claude/rules/CLAUDE.md": `---\r\npaths: [src/{a,}.ts]\r\n---\r\n${AG}`, "AGENTS.md": AG });
    expect(row(await report(cwd, ".claude/rules/CLAUDE.md")).answer).toBe("unknown");
    expect(row(await report(cwd, "AGENTS.md")).answer).toBe("unknown");
    expect((await cli(cwd, ["loads", "--tool", "claude-code"])).out).toMatch(/can't say whether Claude Code reads paths/);
  });
  test("a nested skill whose description can't be seen says so", async () => {
    const cwd = repo({ "src/.claude/skills/a/SKILL.md": "----\nname: a\ndescription: d\n---\nx\n" });
    expect(row(await report(cwd, "src/.claude/skills/a/SKILL.md"))).toMatchObject({ answer: "later", detail: expect.stringMatching(/^once Claude .* only its name/) as string });
  });
  test("an import from claude.md or Agents.md depends on the disk", async () => {
    expect(row(await report(repo({ "Agents.md": "Root.\n@docs/x.md\n", "docs/x.md": AG }), "docs/x.md"))).toMatchObject({ answer: "depends", detail: expect.stringMatching(/imported by Agents\.md, which counts as AGENTS\.md/) as string });
    // Beside a CLAUDE.md, no disk loads it.
    expect((await report(repo({ "CLAUDE.md": "c\n", "pkg/Agents.md": "Root.\n@x.md\n", "pkg/x.md": AG }), "pkg/x.md")).agents.filter((a) => a.tool === "claude-code")).toEqual([]);
    expect(row(await report(repo({ "claude.md": "Root.\n@docs/x.md\n", "docs/x.md": AG }), "docs/x.md"))).toMatchObject({ answer: "depends", detail: expect.stringMatching(/imported by claude\.md/) as string });
  });
});

// Each layout was run in 2.1.357: Claude Code loads the link whatever its target is called.
describe("instruction files that link to a file that isn't markdown", () => {
  const links = (names: string[], to = ".rules", files: Record<string, string> = {}): string => {
    const cwd = repo({ [to]: "Use tabs.\n", ...files });
    for (const n of names) { mkdirSync(path.dirname(path.join(cwd, n)), { recursive: true }); symlinkSync(path.relative(path.dirname(n), to), path.join(cwd, n)); }
    return cwd;
  };
  const answers = (r: Report): Record<string, string> => Object.fromEntries(r.agents.map((a) => [a.tool, a.answer]));
  test("three links to one file: no name gets another name's No", async () => {
    const cwd = links(["AGENTS.md", "CLAUDE.md", "GEMINI.md"]);
    for (const f of ["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".rules"]) {
      expect(answers(await report(cwd, f)), f).toMatchObject({ "claude-code": "yes", codex: "unknown", "gemini-cli": "unknown" });
      expect((await cli(cwd, ["why", f])).out, f).not.toMatch(/takes its instructions from|Gemini CLI reads GEMINI\.md/);
    }
    expect((await report(cwd, "AGENTS.md")).headline).toBeNull();
    expect((await report(cwd, ".rules")).headline).toMatch(/through CLAUDE\.md, AGENTS\.md and GEMINI\.md, links to it/);
  });
  test("a No stays when no link has that agent's name", async () => {
    expect(answers(await report(links(["CLAUDE.md"]), "CLAUDE.md"))).toMatchObject({ "claude-code": "yes", codex: "no", "gemini-cli": "no" });
    expect(answers(await report(links(["AGENTS.md", "CLAUDE.md"]), "AGENTS.md"))).toMatchObject({ codex: "unknown", "gemini-cli": "no" });
  });
  test.each(["RULES", "rules.txt", "conf.json", "rules.yaml"])("a link to %s", async (to) => {
    for (const f of ["CLAUDE.md", "AGENTS.md", ".claude/AGENTS.md"]) expect(row(await report(links([f], to), f)).answer, f).toBe("yes");
  });
  test("AGENTS.md from a subfolder, below the start, and beside another CLAUDE.md", async () => {
    expect(row(await report(links(["AGENTS.md"], ".rules", { "pkg/x.ts": "" }), "AGENTS.md", "--from", "pkg")).answer).toBe("yes");
    expect(row(await report(links(["lib/AGENTS.md"]), "lib/AGENTS.md")).answer).toBe("later");
    expect(row(await report(links(["AGENTS.md"], ".rules", { "CLAUDE.md": "Root.\n" }), "AGENTS.md")).answer).toBe("unknown");
  });
  test("loads and budget say it loads and isn't counted, and never read it", async () => {
    for (const f of ["CLAUDE.md", "AGENTS.md"]) {
      const cwd = links([f]);
      for (const a of [["loads"], ["loads", "--all"], ["budget"]]) {
        const { out } = await cli(cwd, a);
        expect(out, a.join(" ")).toContain(`${f} is a link to .rules, which isn't markdown. Claude Code loads it, but asitis doesn't open it, so it isn't counted`);
        expect(out).not.toMatch(/could not be read|Nothing in this folder loads|Use tabs/);
      }
      const all = (await cli(cwd, ["loads", "--tool", "claude-code"])).out;
      expect(all).toMatch(/At launch, but not counted in the total/);
      expect(all).not.toMatch(/Not loaded/);
    }
  });
  test("a file that really can't be opened as markdown keeps the old words", async () => {
    const cwd = repo({ "RULES.md": "x\u0000\u0001\u0002binary\n" });
    symlinkSync("RULES.md", path.join(cwd, "CLAUDE.md"));
    expect((await cli(cwd, ["loads", "--all"])).out).not.toMatch(/isn't markdown/);
  });
});

test(".claude/agents.md: Codex doesn't look there in any spelling", async () => {
  const cwd = repo({ ".claude/agents.md": AG });
  expect(row(await report(cwd, ".claude/agents.md"), "codex").answer).toBe("no");
});

test("a rule in a folder called node_modules says why it can't be told", async () => {
  expect(row(await report(repo({ ".claude/rules/node_modules/a.md": AG }), ".claude/rules/node_modules/a.md")).detail).toMatch(/doesn't look inside node_modules/);
});

test("system paths are still reported as imports from outside", async () => {
  const at = async (text: string): Promise<number> => (await lint(repo({ "CLAUDE.md": text }))).filter((f) => f.ruleId === "import-outside-root").length;
  expect(await at("@/proc/self/environ\n\n@/run/secrets/db_password\n\n@/Library/Keychains/login\n\n@/notes\n")).toBe(4);
  expect(await at("Never print @/proc/self/environ or @/run/secrets/db here.\n")).toBe(2);
  expect(await at("Import from @/routes and @/lib/utils in new code.\n")).toBe(0);
});

describe("text that multiplies", () => {
  const TEN = "{a,b,c,d,e,f,g,h,i,j}";
  test("the MCP server survives hundreds of rules at the limit, and asks about any one of them", async () => {
    const files: Record<string, string> = { "src/a.ts": "" };
    for (let i = 0; i < 1200; i++) files[`packages/long-folder-name-${i % 30}/source/file-${i}.ts`] = "";
    for (let r = 0; r < 100; r++) files[`.claude/rules/h${r}.md`] = `---\npaths:\n${Array.from({ length: 50 }, (_, i) => `  - "${TEN}${TEN}${TEN}/x${r}_${i}/**"\n`).join("")}---\nx\n`;
    const c = await connect([repo(files)]);
    try {
      const t0 = performance.now();
      expect((await c.call("load_plan", { file: ".claude/rules/h0.md" })).isError).toBe(false);
      expect((await c.call("lint_steering", {})).isError).toBe(false);
      expect((await c.call("load_plan", {})).isError).toBe(false);
      expect((await c.call("context_budget", {})).isError).toBe(false);
      expect(performance.now() - t0).toBeLessThan(15_000);
    } finally {
      await c.close();
    }
  }, 60_000);
  test("Cursor, Copilot and Kiro patterns too", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 1500; i++) files[`packages/long-folder-name-${i % 30}/source/file-${i}.ts`] = "";
    for (let r = 0; r < 200; r++) {
      const p = Array.from({ length: 40 }, (_, i) => `{a,b}{c,d}{e,f}{g,h}/x${r}_${i}/**/*z*z*z*`).join(",");
      files[`.cursor/rules/c${r}.mdc`] = `---\nglobs: ${p}\n---\nx\n`;
      files[`.github/instructions/c${r}.instructions.md`] = `---\napplyTo: "${p}"\n---\nx\n`;
    }
    const cwd = repo(files);
    const t0 = performance.now();
    for (const a of [["lint"], ["loads"], ["budget"], ["why", ".cursor/rules/c0.mdc"]]) expect((await cli(cwd, a)).err, a[0]).toBe("");
    expect(performance.now() - t0).toBeLessThan(20_000);
  }, 60_000);
});
