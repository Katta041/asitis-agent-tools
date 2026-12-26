// Kiro steering files: classification, frontmatter checks, #[[file:]] references, the fileMatch
// pattern check and the load plan. One input that should be flagged and one that should not, per check.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { budgetFromContext } from "../src/budget.js";
import { run, type CliIO } from "../src/cli/asitis.js";
import { Deadline } from "../src/discover.js";
import type { Finding } from "../src/findings.js";
import { classify, refineLoad } from "../src/kinds.js";
import { CAPS } from "../src/limits.js";
import { defaultPlanTools, loadContext, plan, totals, type LoadPlan } from "../src/load/index.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { connect, tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));
function temp(files: Record<string, string>): string {
  const t = tempDir("asitis-kiro-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  return t.dir;
}
async function lint(root: string): Promise<Finding[]> {
  const sandbox = await Sandbox.create([root]);
  const p = await lintProject(sandbox, { deadline: new Deadline(CAPS.callBudgetMs), targets: [], maxFiles: CAPS.walkMaxFiles });
  return p.findings();
}
const short = (fs: Finding[]): string[] => fs.map((f) => `${f.path}:${f.line} ${f.severity} ${f.ruleId}`).sort();
const fm = (o: string): string => `---\n${o}\n---\n`;
const S = ".kiro/steering";
async function cli(args: string[], cwd: string): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const io: CliIO = { out: (s) => void (out += s), err: (s) => void (err += s), cwd, nodeVersion: process.versions.node, debug: false };
  const code = await run(args, io);
  return { code, out, err };
}
const ctxFor = async (dir: string) => loadContext(await Sandbox.create([dir]), new Deadline(CAPS.callBudgetMs));
const shape = (p: LoadPlan): string[] => [
  ...p.steps.map((s) => `${s.trigger}${s.counted || s.trigger !== "launch" ? "" : " (not counted)"} ${s.path}${s.matches !== undefined ? ` matches ${s.matches}` : ""} [${s.basis}]`),
  ...p.skipped.map((k) => `skipped ${k.path}`),
];

describe("classification", () => {
  test("files under .kiro/steering are steering files, with the load group from inclusion", () => {
    const of = (rel: string, data: Record<string, unknown> | null = null) => {
      const c = refineLoad(classify(rel), data, rel);
      return `${c.kind} ${c.load}`;
    };
    expect(of(`${S}/product.md`)).toBe("kiro-steering every-session");
    expect(of(`${S}/team/api.md`, { inclusion: "always" })).toBe("kiro-steering every-session");
    expect(of(`${S}/api.md`, { inclusion: "fileMatch", fileMatchPattern: "src/**" })).toBe("kiro-steering on-match");
    expect(of(`${S}/runbook.md`, { inclusion: "manual" })).toBe("kiro-steering on-invocation");
    expect(of(`${S}/design.md`, { inclusion: "auto", name: "d", description: "d" })).toBe("kiro-steering on-invocation");
    expect(of(`packages/api/${S}/x.md`, { inclusion: "manual" })).toBe("kiro-steering on-demand");
  });
  test("other files under .kiro, and steering folders elsewhere, are left as they were", () => {
    for (const rel of [".kiro/specs/login/requirements.md", ".kiro/hooks/notes.md", "docs/steering/intro.md", "steering/a.md", ".kiro/steering.md"]) {
      expect(classify(rel).kind, rel).toBe("markdown");
    }
    expect(classify(`${S}/notes.txt`).kind).toBe("markdown");
    expect(classify(".kiro/skills/deploy/SKILL.md").kind).toBe("skill");
  });
});

describe("frontmatter", () => {
  test("an inclusion value Kiro does not know, with a hint when only the case is off", async () => {
    const root = temp({
      [`${S}/typo.md`]: `${fm("inclusion: filematch\nfileMatchPattern: \"*.ts\"")}# T\n`,
      [`${S}/wrong.md`]: `${fm("inclusion: conditional")}# W\n`,
      [`${S}/list.md`]: `${fm("inclusion:\n  - always")}# L\n`,
    });
    const fs = await lint(root);
    expect(short(fs)).toEqual([`${S}/list.md:2 error field-type`, `${S}/typo.md:2 error field-type`, `${S}/wrong.md:2 error field-type`]);
    expect(fs.find((f) => f.path.endsWith("typo.md"))!.message).toContain('not "filematch" (write it as fileMatch)');
    expect(fs.find((f) => f.path.endsWith("wrong.md"))!.message).toContain("inclusion must be always, fileMatch, manual or auto");
  });
  test("the four documented modes, and no frontmatter at all, are fine", async () => {
    const root = temp({
      [`${S}/none.md`]: "# Product\n\nWe sell widgets.\n",
      [`${S}/always.md`]: `${fm("inclusion: always")}# A\n`,
      [`${S}/match.md`]: `${fm('inclusion: fileMatch\nfileMatchPattern: ["**/*.ts", "**/*.tsx"]')}# M\n`,
      [`${S}/manual.md`]: `${fm("inclusion: manual")}# R\n`,
      [`${S}/auto.md`]: `${fm("inclusion: auto\nname: api-design\ndescription: REST conventions. Use when touching endpoints.")}# D\n`,
      "src/a.ts": "",
    });
    expect(short(await lint(root))).toEqual([]);
  });
  test("fileMatch with no pattern, an empty pattern, and a pattern of the wrong type", async () => {
    const root = temp({
      [`${S}/nopattern.md`]: `${fm("inclusion: fileMatch")}# N\n`,
      [`${S}/empty.md`]: `${fm('inclusion: fileMatch\nfileMatchPattern: ""')}# E\n`,
      [`${S}/number.md`]: `${fm("inclusion: fileMatch\nfileMatchPattern: 3")}# X\n`,
    });
    const fs = await lint(root);
    expect(short(fs)).toEqual([`${S}/empty.md:2 warning never-applied`, `${S}/nopattern.md:2 warning never-applied`, `${S}/number.md:2 warning never-applied`, `${S}/number.md:3 error field-type`]);
    expect(fs.find((f) => f.ruleId === "never-applied")!.message).toContain("no fileMatchPattern");
  });
  test("a pattern on a file that is not fileMatch is not reported", async () => {
    const root = temp({ [`${S}/a.md`]: `${fm('inclusion: manual\nfileMatchPattern: "nowhere/**"')}# A\n` });
    expect(short(await lint(root))).toEqual([]);
  });
  test("inclusion: auto needs name and description", async () => {
    const root = temp({ [`${S}/bare.md`]: `${fm("inclusion: auto")}# B\n`, [`${S}/half.md`]: `${fm("inclusion: auto\nname: half")}# H\n`, [`${S}/manual.md`]: `${fm("inclusion: manual")}# M\n` });
    expect(short(await lint(root))).toEqual([`${S}/bare.md:2 warning missing-description`, `${S}/bare.md:2 warning missing-name`, `${S}/half.md:2 warning missing-description`]);
  });
  test("invalid YAML and frontmatter below line 1 are reported in Kiro's terms", async () => {
    const root = temp({ [`${S}/bad.md`]: "---\ninclusion: [always\n---\n# B\n", [`${S}/late.md`]: "\n---\ninclusion: manual\n---\n# L\n" });
    const fs = await lint(root);
    expect(short(fs)).toEqual([`${S}/bad.md:2 error frontmatter-yaml`, `${S}/late.md:2 error frontmatter-not-line-1`]);
    expect(fs[0]!.message).toContain("Kiro may not read this file's inclusion mode");
  });
  test("a misspelt key is a warning; a key of the author's own is left alone", async () => {
    const root = temp({
      [`${S}/typo.md`]: `${fm('inclusion: fileMatch\nfileMatchPatterns: "**/*.tsx"')}# T\n`,
      // Next to the real key it is the author's own: a key that is already there is never the one meant.
      [`${S}/both.md`]: `${fm('inclusion: fileMatch\nfileMatchPattern: "**/*.ts"\nfileMatchPatterns: "**/*.tsx"')}# B\n`,
      [`${S}/own.md`]: `${fm("inclusion: always\ntitle: Product\nowner: platform")}# O\n`,
      "a.ts": "",
    });
    const fs = await lint(root);
    expect(short(fs)).toEqual([`${S}/typo.md:2 warning never-applied`, `${S}/typo.md:3 warning unknown-key`]);
    expect(fs.find((f) => f.ruleId === "unknown-key")!.message).toContain('did you mean "fileMatchPattern"');
  });
});

describe("file references", () => {
  test("a missing file, a missing file with a line range and a missing folder", async () => {
    const root = temp({
      [`${S}/api.md`]: "# API\n\nSpec: #[[file:api/openapi.yaml]]\nRules: #[[file:docs/gone.md:12-28]] and #[[file:docs/gone.md:3]]\n#[[folder:config]]\n",
    });
    const fs = await lint(root);
    expect(short(fs)).toEqual([`${S}/api.md:3 warning broken-import`, `${S}/api.md:4 warning broken-import`, `${S}/api.md:4 warning broken-import`, `${S}/api.md:5 warning broken-import`]);
    expect(fs[0]!.message).toContain('"#[[file:api/openapi.yaml]]" names a file that does not exist');
    expect(fs[3]!.message).toContain("names a folder that does not exist");
  });
  test("references that resolve from the workspace root, with or without a line range", async () => {
    const root = temp({
      [`${S}/team/api.md`]: "# API\n\n#[[file:api/openapi.yaml]] #[[file:docs/guide.md:2-3]] #[[folder:config]] #[[file:src/Button.tsx:1]]\n",
      "api/openapi.yaml": "openapi: 3.1.0\n",
      "docs/guide.md": "# Guide\n\nText\n",
      "config/app.json": "{}\n",
      "src/Button.tsx": "",
    });
    expect(short(await lint(root))).toEqual([]);
  });
  test("examples are not references: fenced code, inline code, placeholders and other #[[ text", async () => {
    const root = temp({
      [`${S}/howto.md`]: "# How to\n\nWrite `#[[file:path/to/file.md]]` to link a file.\n\n```markdown\n#[[file:missing/in-fence.md]]\n```\n\n#[[file:<relative_file_name>]]\n#[[file:{name}.md]] #[[note]] #[[file:unclosed.md\n",
    });
    expect(short(await lint(root))).toEqual([]);
  });
  test("a nested workspace resolves from its own folder, and a path that leaves the project is not checked", async () => {
    const root = temp({
      [`packages/api/${S}/a.md`]: "# A\n\n#[[file:src/handler.ts]]\n#[[file:README.md]]\n",
      "packages/api/src/handler.ts": "",
      "README.md": "# Root readme\n",
      [`${S}/out.md`]: "# O\n\n#[[file:../shared/standards.md]]\n",
    });
    const fs = await lint(root);
    expect(short(fs)).toEqual([`${S}/out.md:3 warning import-outside-root`, `packages/api/${S}/a.md:4 warning broken-import`]);
    expect(fs.find((f) => f.ruleId === "broken-import")!.message).toContain("the workspace root, packages/api");
  });
  test("the same syntax in a file that is not Kiro steering is not checked", async () => {
    const root = temp({ "CLAUDE.md": "# C\n\n#[[file:docs/gone.md]]\n", "docs/notes.md": "#[[file:docs/gone.md]]\n" });
    expect(short(await lint(root))).toEqual([]);
  });
  test("10 MB of reference openers, on one line and one per line, stays fast", async () => {
    const root = temp({ [`${S}/big.md`]: `${"#[[file:".repeat(1_250_000)}\n`, [`${S}/lines.md`]: "#[[file:`\n".repeat(1_000_000) });
    const t0 = performance.now();
    expect((await lint(root)).filter((f) => f.ruleId === "broken-import")).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(20_000);
  });
});

describe("path-rule-matches-nothing", () => {
  test("a fileMatchPattern that names a folder with no files", async () => {
    const root = temp({
      [`${S}/legacy.md`]: `${fm('inclusion: fileMatch\nfileMatchPattern: ["src/legacy/**/*.ts", "old/**"]')}# L\n`,
      "src/api/a.ts": "",
    });
    const fs = await lint(root);
    expect(short(fs)).toEqual([`${S}/legacy.md:3 note path-rule-matches-nothing`]);
    expect(fs[0]!.message).toContain("No file in this project matches fileMatchPattern");
    expect(fs[0]!.message).toContain("Kiro loads this steering file only when it works with a matching file");
  });
  test("a pattern that matches, a language pattern with no files yet, and a nested workspace's own files", async () => {
    const root = temp({
      [`${S}/api.md`]: `${fm('inclusion: fileMatch\nfileMatchPattern: "src/api/**/*.ts"')}# A\n`,
      [`${S}/py.md`]: `${fm('inclusion: fileMatch\nfileMatchPattern: "**/*.py"')}# P\n`,
      [`packages/web/${S}/ui.md`]: `${fm('inclusion: fileMatch\nfileMatchPattern: "components/**/*.tsx"')}# U\n`,
      [`${S}/wrapped.md`]: `${fm("inclusion: fileMatch\nfileMatchPattern: '{src/api/**/*.{ts,tsx}}'")}# W\n`,
      "src/api/a.ts": "",
      "packages/web/components/Button.tsx": "",
    });
    expect(short(await lint(root))).toEqual([]);
  });
});

describe("the Kiro load plan", () => {
  const FILES = {
    [`${S}/product.md`]: "# Product\n\nSpec: #[[file:docs/api.md]]\n",
    [`${S}/tech.md`]: `${fm("inclusion: always")}# Tech\n\n- Use pnpm\n`,
    [`${S}/api.md`]: `${fm('inclusion: fileMatch\nfileMatchPattern: "src/api/**/*.ts"')}# API\n`,
    [`${S}/legacy.md`]: `${fm('inclusion: fileMatch\nfileMatchPattern: "src/legacy/**"')}# Legacy\n`,
    [`${S}/nopattern.md`]: `${fm("inclusion: fileMatch")}# None\n`,
    [`${S}/team/runbook.md`]: `${fm("inclusion: manual")}# Runbook\n`,
    [`${S}/design.md`]: `${fm("inclusion: auto\nname: api-design\ndescription: REST conventions.")}# Design\n`,
    [`${S}/odd.md`]: `${fm("inclusion: sometimes")}# Odd\n`,
    [`${S}/bad.md`]: "---\ninclusion: [always\n---\n# Bad\n",
    "AGENTS.md": "# Agents\n",
    "pkg/AGENTS.md": "# Pkg agents\n",
    [`pkg/${S}/pkg.md`]: "# Pkg steering\n",
    "src/api/a.ts": "",
    "docs/api.md": "# API docs\n",
  };
  test("always files and the root AGENTS.md at launch, fileMatch on match, manual and auto when picked", async () => {
    const ctx = await ctxFor(temp(FILES));
    const p = await plan(ctx, "", "kiro");
    expect(shape(p)).toEqual([
      `launch ${S}/product.md [documented]`,
      `launch ${S}/tech.md [documented]`,
      "launch AGENTS.md [documented]",
      `launch (not counted) ${S}/bad.md [assumed]`,
      `launch (not counted) ${S}/odd.md [assumed]`,
      "launch (not counted) pkg/AGENTS.md [assumed]",
      `on-match ${S}/api.md matches 1 [documented]`,
      `on-match ${S}/legacy.md matches 0 [documented]`,
      `on-invoke ${S}/design.md [documented]`,
      `on-invoke ${S}/team/runbook.md [documented]`,
      `skipped ${S}/nopattern.md`,
      `skipped pkg/${S}/pkg.md`,
    ]);
    const t = totals(p);
    expect(t.launchSteps).toBe(3);
    expect(t.laterSteps).toBe(4);
    expect(t.launchTokens).toBe(p.steps.filter((s) => s.counted).reduce((a, s) => a + s.tokens, 0));
    expect(p.steps.find((s) => s.path.endsWith("runbook.md"))!.when).toBe("only when you type #runbook or pick it from the / menu");
    expect(p.notes.join(" ")).toContain("1 #[[file:]] or #[[folder:]] reference in Kiro files that load at launch");
    expect(p.notes.join(" ")).toContain("~/.kiro/steering/");
  });
  test("started in a subfolder, that folder's steering loads and the root's does not", async () => {
    const ctx = await ctxFor(temp(FILES));
    expect(shape(await plan(ctx, "pkg", "kiro"))).toEqual([
      `launch pkg/${S}/pkg.md [documented]`,
      "launch pkg/AGENTS.md [documented]",
      ...["api", "bad", "design", "legacy", "nopattern", "odd", "product", "tech"].map((n) => `skipped ${S}/${n}.md`),
      `skipped ${S}/team/runbook.md`,
      "skipped AGENTS.md",
    ]);
  });
  test("asitis loads --tool kiro prints the plan in the usual layout", async () => {
    const root = temp(FILES);
    const r = await cli(["loads", "--tool", "kiro"], root);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Kiro: about \d+ tokens at launch from 3 files; 4 more files can load later/);
    expect(r.out).toContain("  At launch\n");
    expect(r.out).toMatch(/\.kiro\/steering\/api\.md, about \d+ tokens, when Kiro works with a file matching src\/api\/\*\*\/\*\.ts \(1 file matches now\)/);
    expect(r.out).toMatch(/\.kiro\/steering\/legacy\.md, about \d+ tokens, .* \(no file matches now\)/);
    expect(r.out).toContain("only when you type #runbook or pick it from the / menu");
    expect(r.out).toContain("Loading rules behind these steps: 7 from the vendor's docs, 3 assumed.");
    expect(r.out).not.toContain("Claude Code:");
  });
  test("with no --tool, Kiro is shown only for a project that has .kiro/steering", async () => {
    const withKiro = temp(FILES);
    const plain = temp({ "AGENTS.md": "# Agents\n", "CLAUDE.md": "# Claude\n", ".kiro/settings/mcp.json": "{}\n", ".kiro/specs/login/design.md": "# Design\n" });
    expect(defaultPlanTools(await ctxFor(withKiro))).toEqual(["claude-code", "codex", "gemini-cli", "cursor", "copilot", "kiro"]);
    expect(defaultPlanTools(await ctxFor(plain))).toEqual(["claude-code", "codex", "gemini-cli", "cursor", "copilot"]);
    expect((await cli(["loads"], withKiro)).out).toContain("\nKiro: about");
    expect((await cli(["loads"], plain)).out).not.toContain("Kiro");
    const j = JSON.parse((await cli(["loads", "--tool", "kiro", "--format", "json"], plain)).out);
    expect(j.tools.map((t: { tool: string }) => t.tool)).toEqual(["kiro"]);
    expect(j.tools[0].totals.launchSteps).toBe(1);
  });
  test("the budget counts Kiro only for a project that has .kiro/steering", async () => {
    const b = await budgetFromContext(await ctxFor(temp(FILES)));
    const kiro = b.tools.find((t) => t.tool === "kiro")!;
    expect(kiro.entries.map((e) => e.path)).toEqual([`${S}/product.md`, `${S}/tech.md`, "AGENTS.md"]);
    const plain = await budgetFromContext(await ctxFor(temp({ "AGENTS.md": "# Agents\n" })));
    expect(plain.tools.map((t) => t.tool)).not.toContain("kiro");
  });
  test("load_plan takes tool: kiro", async () => {
    const c = await connect([temp(FILES)], { structured: false });
    try {
      const r = await c.call("load_plan", { tool: "kiro" });
      expect(r.isError).toBe(false);
      expect(r.text).toMatch(/Kiro: about \d+ tokens at launch from 3 files/);
    } finally {
      await c.close();
    }
  });
});
