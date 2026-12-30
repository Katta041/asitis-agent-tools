// False alarms from the accuracy run of 28 December 2026: duplicate-across-files, frontmatter-bom, import-outside-root.
// Every case that goes quiet or drops to a note has the real problem next to it, still reported. Fixtures are synthetic.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { Deadline } from "../src/discover.js";
import { type Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

type Files = Record<string, string>;
function write(files: Files): string {
  const t = tempDir("asitis-prec1230-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  return t.dir;
}
async function lint(files: Files, baselinePath?: string): Promise<Finding[]> {
  const sandbox = await Sandbox.create([write(files)]);
  return (await lintProject(sandbox, { ...(baselinePath ? { baselinePath } : {}), trustRepoConfig: true, deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles })).findings();
}
const places = (fs: Finding[], rule: string): string[] => fs.filter((f) => f.ruleId === rule && !f.suppressed).map((f) => `${f.path}:${f.line} ${f.severity}`);

const ALWAYS = "---\nalwaysApply: true\n---\n";

describe("duplicate-across-files", () => {
  const two = async (a: string, b = a): Promise<string[]> =>
    places(await lint({ ".cursor/rules/a.mdc": `${ALWAYS}# A\n\n${a}\n`, ".cursor/rules/b.mdc": `${ALWAYS}# B\n\n${b}\n` }), "duplicate-across-files");
  const HIT = [".cursor/rules/b.mdc:6 warning"];

  test.each([
    ["a divider", "========================================"],
    ["a divider of box characters", "\u2500".repeat(40)],
    ["a pointer in backticks", "`docs/adapter-core-guide.md`"],
    ["a short nested checklist item", "- Review\n  - Cross-reference related rules"],
  ])("%s isn't a rule", async (_n, line) => expect(await two(line)).toEqual([]));

  test.each([
    ["a rule", "- Run `pnpm test` before every commit."],
    ["a command in backticks", "`pnpm run docs/build --strict`"],
    ["a short item at the top level", "- Cross-reference related rules"],
    ["a nested item that forbids something", "- Tests\n  - Never skip failing tests"],
    ["a nested item with a number", "- Limits\n  - Max line length 120 chars"],
    ["a nested rule of four words", "- Style\n  - Tabs for indentation everywhere"],
    ["a nested rule in Chinese", "- \u89c4\u5219\n  - \u6240\u6709\u5bc6\u94a5\u90fd\u5fc5\u987b\u4fdd\u5b58\u5728\u4ee3\u7801\u4ed3\u5e93\u4e4b\u5916\u7684\u5730\u65b9\u5e76\u4e14\u52a0\u5bc6"],
    ["a script to run", "`./scripts/release/publish-all.sh`"],
    ["a script without ./", "`scripts/release/publish-all.sh`"],
  ])("%s is still reported", async (_n, line) => expect((await two(line)).length).toBe(1));

  test("a lead-in to a different @import is quiet, to the same one it's a copy", async () => {
    const say = (f: string): string => `Refer to the instructions located in this file:\n@.agent-os/${f}.md`;
    expect(await two(say("plan"), say("ship"))).toEqual([]);
    expect(await two(say("plan"))).toEqual(HIT);
  });
  test("a lead-in that carries a rule is reported whatever follows", async () => {
    expect(await two("Always read this file before you start:\n@a.md", "Always read this file before you start:\n@b.md")).toEqual(HIT);
  });
});

describe("frontmatter-bom", () => {
  const BOM = "\ufeff";
  test("a note where Claude Code reads the file, a warning where I haven't checked", async () => {
    const fs = await lint({
      ".claude/rules/a.md": `${BOM}---\npaths: "src/**"\n---\nUse zod.\n`,
      "src/x.ts": "x\n",
      ".claude/skills/s/SKILL.md": `${BOM}---\nname: s\ndescription: Does the thing when asked.\n---\nText.\n`,
      ".claude/commands/c.md": `${BOM}---\ndescription: Does it.\n---\nText.\n`,
      ".claude/agents/g.md": `${BOM}---\nname: g\ndescription: Does it.\n---\nText.\n`,
      "packages/web/.claude/agents/h.md": `${BOM}---\nname: h\ndescription: Does it.\n---\nText.\n`,
      ".agents/skills/t/SKILL.md": `${BOM}---\nname: t\ndescription: Does the other thing when asked.\n---\nText.\n`,
      ".cursor/rules/r.mdc": `${BOM}${ALWAYS}Text.\n`,
    });
    const got = places(fs, "frontmatter-bom");
    expect(got.filter((p) => p.endsWith("note")).map((p) => p.split(":")[0]).sort()).toEqual([".claude/agents/g.md", ".claude/commands/c.md", ".claude/rules/a.md", ".claude/skills/s/SKILL.md", "packages/web/.claude/agents/h.md"]);
    expect(got.filter((p) => p.endsWith("warning")).map((p) => p.split(":")[0]).sort()).toEqual([".agents/skills/t/SKILL.md", ".cursor/rules/r.mdc"]);
  });
});

describe("import-outside-root", () => {
  const at = async (line: string): Promise<string[]> => places(await lint({ "CLAUDE.md": `# A\n\n${line}\n` }), "import-outside-root").map((p) => p.split(" ")[1]!);
  test.each(["@../shared/ORG.md", "@../../Master.Prompt/CLAUDE.md", "@./../shared/ORG.md", "@~/.claude/prefs.md", "Org rules are in @../shared/ORG.md"])("%s is a note", async (l) => expect(await at(l)).toEqual(["note"]));
  test.each(["@~/.aws/credentials", "@~/.ssh/id_rsa", "@../../.env", "@../secrets.json", "@/etc/shared/rules.md", "@/Users/someone/notes.md", "@~/.ssh/id_rsa.txt", "@~/.ssh/notes.md", "@~/Documents/passwords.txt", "@~/Documents/team.md", "@~/.claude/../.ssh/a.md", "@../../../../../../proc/self/environ.md", "@../../../etc/shadow.md", "@../../../shared/ORG.md", "@../.secrets/a.md", "@../shared/../../a.md"])("%s is still a warning", async (l) => expect(await at(l)).toEqual(["warning"]));
  test("one ../ too many for a file at the top of the project is a mistake, not a shared file", async () => {
    const of = async (rel: string, line: string): Promise<string[]> => places(await lint({ "AGENTS.md": "# Top\n", [rel]: `# A\n\n${line}\n` }), "import-outside-root");
    expect(await of("a/b/CLAUDE.md", "@../../../AGENTS.md")).toEqual(["a/b/CLAUDE.md:3 warning"]);
    expect(await of("a/b/CLAUDE.md", "@../../../../../AGENTS.md")).toEqual(["a/b/CLAUDE.md:3 warning"]);
    expect(await of("a/b/CLAUDE.md", "@../../../../AGENTS.md")).toEqual(["a/b/CLAUDE.md:3 note"]);
    expect(await of("a/b/CLAUDE.md", "@../../../shared/ORG.md")).toEqual(["a/b/CLAUDE.md:3 note"]);
    expect(await of("CLAUDE.md", "@../AGENTS.md")).toEqual(["CLAUDE.md:3 note"]);
    expect(await of("a/b/CLAUDE.md", "@../../AGENTS.md")).toEqual([]);
  });
});

describe("path-rule-matches-nothing", () => {
  const rule = async (glob: string): Promise<string[]> =>
    places(await lint({ ".cursor/rules/deep/style.mdc": `---\ndescription: Style.\nglobs: "${glob}"\n---\nText.\n`, "src/a/x.py": "x\n" }), "path-rule-matches-nothing").map((p) => p.split(" ")[1]!);
  test("a slashless glob that only fits further down is a note, a rule that names itself is not", async () => {
    expect(await rule("*.py")).toEqual(["note"]);
    expect(await rule("style.mdc")).toEqual([]);
  });
});
