// New vendor surfaces from the 23 December 2026 recheck: REVIEW.md (Code Review, /code-review,
// Copilot code review), VS Code custom agent fields only the Local harness reads, Copilot CLI's
// .copilot folder, Kiro's steering size warnings, and reader and message updates. Each rule has a
// case that must fire and one that must stay quiet. Fixtures are synthetic.

import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { hiddenLines, relativeLinks } from "../src/checks/review-md.js";
import { analyse } from "../src/doc.js";
import { Deadline } from "../src/discover.js";
import type { Finding } from "../src/findings.js";
import { classify } from "../src/kinds.js";
import { CAPS } from "../src/limits.js";
import { loadContext, plan } from "../src/load/index.js";
import { Sandbox, type OpenedFile } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { RULES } from "../src/rules/registry.js";
import { scanFolder } from "../src/sends/scan.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

function project(files: Record<string, string>): string {
  const t = tempDir("asitis-review-md-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  return t.dir;
}

async function lint(root: string, include: Array<"config"> = []): Promise<Finding[]> {
  const sandbox = await Sandbox.create([root]);
  const p = await lintProject(sandbox, { include, deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles });
  return p.findings();
}
const of = (fs: Finding[], rule: string): Finding[] => fs.filter((f) => f.ruleId === rule);
const at = (fs: Finding[]): string[] => fs.map((f) => `${f.path}:${f.line}`);
const links = (n: number, prefix = "src/f"): string => Array.from({ length: n }, (_, i) => `- [file ${i}](${prefix}${i}.ts)`).join("\n");

describe("REVIEW.md is a steering file", () => {
  test("root, subfolder and .claude/REVIEW.md are classified; one in a skipped folder or with another name is not", () => {
    expect(classify("REVIEW.md")).toMatchObject({ kind: "review-md", load: "on-invocation" });
    expect(classify("REVIEW.md").tools.join(" ")).toMatch(/copilot \(code review on GitHub\.com\)/);
    expect(classify("services/billing/REVIEW.md")).toMatchObject({ kind: "review-md", load: "on-demand" });
    expect(classify(".claude/REVIEW.md").note).toMatch(/changes under \.claude\/ only; the whole-repo file is REVIEW\.md/);
    expect(classify("packages/a/Tests/REVIEW.md").kind).toBe("markdown");
    expect(classify("examples/REVIEW.md").kind).toBe("markdown");
    expect(classify("integration-tests/REVIEW.md").kind).toBe("review-md");
    expect(classify("CODE_REVIEW.md").kind).toBe("markdown");
    expect(classify("review.md").kind).toBe("markdown");
  });

  test("load_plan lists REVIEW.md for Claude Code as a step that loads only when a review runs", async () => {
    const root = project({ "CLAUDE.md": "# x\n", "REVIEW.md": "# Review\n- Nits at most five\n", "pkg/REVIEW.md": "# Pkg\n" });
    const p = await plan(await loadContext(await Sandbox.create([root]), new Deadline(CAPS.callBudgetMs)), "", "claude-code");
    const step = p.steps.find((s) => s.path === "REVIEW.md");
    expect(step).toMatchObject({ trigger: "on-invoke", counted: false, when: "only when /code-review or Code Review runs" });
    expect(p.steps.find((s) => s.path === "pkg/REVIEW.md")?.when).toMatch(/under pkg$/);
  });
});

describe("review-md-links", () => {
  test("65 relative links across REVIEW.md and an include is an error; 64 is not", async () => {
    const over = await lint(project({ "REVIEW.md": `# Review\n\n@review-api.md\n\n${links(60)}\n`, "review-api.md": links(5, "api/f") }));
    expect(of(over, "review-md-links").map((f) => [f.severity, f.path])).toEqual([["error", "REVIEW.md"]]);
    expect(of(over, "review-md-links")[0]!.message).toMatch(/^65 relative Markdown links .*60 in REVIEW\.md, 5 in review-api\.md/);
    const fine = await lint(project({ "REVIEW.md": `# Review\n\n@review-api.md\n\n${links(60)}\n`, "review-api.md": links(4, "api/f") }));
    expect(of(fine, "review-md-links")).toEqual([]);
  });

  test("http, https, mailto, anchors, images, code spans and fenced links don't count", async () => {
    expect(relativeLinks("[a](https://x.dev) [b](http://x) [c](mailto:a@b.c) [d](#top) ![e](img.png) `[f](g.md)` [h](docs/h.md)")).toBe(1);
    expect(relativeLinks("[ref]: ./docs/a.md")).toBe(1);
    const body = `# Review\n\n${links(60)}\n\n\`\`\`md\n${links(10, "x/")}\n\`\`\`\n${Array.from({ length: 20 }, () => "[web](https://example.com) [here](#a)").join("\n")}\n`;
    expect(of(await lint(project({ "REVIEW.md": body })), "review-md-links")).toEqual([]);
  });

  test("a subfolder REVIEW.md with more than 64 links is reported on its own", async () => {
    const fs = await lint(project({ "pkg/REVIEW.md": `# Pkg\n${links(65)}\n`, "lib/REVIEW.md": `# Lib\n${links(64)}\n` }));
    expect(at(of(fs, "review-md-links"))).toEqual(["pkg/REVIEW.md:1"]);
  });
});

describe("review-md-include", () => {
  test("case, folder paths, missing files, spaces, sentences and second-level @ lines", async () => {
    const root = project({
      "REVIEW.md": ["# Review", "@review-api.md", "@Review-Sec.md", "@docs/rules.md", "@missing.md", "@my rules.md", "See @extra.md for the rest.", ""].join("\n"),
      "review-api.md": "# API\n@deeper.md\n",
      "review-sec.md": "# Sec\n",
      "extra.md": "# Extra\n",
      "deeper.md": "# Deeper\n",
      "docs/rules.md": "# Rules\n",
    });
    const msgs = of(await lint(root), "review-md-include").map((f) => `${f.line} ${f.message.slice(0, 90)}`);
    expect(msgs).toEqual([
      expect.stringMatching(/^2 review-api\.md line 2 has "@deeper\.md", but Code Review includes/),
      expect.stringMatching(/^3 "@Review-Sec\.md" doesn't match the case of review-sec\.md/),
      expect.stringMatching(/^4 "@docs\/rules\.md" points into a folder/),
      expect.stringMatching(/^5 "@missing\.md" names no file beside REVIEW\.md/),
      expect.stringMatching(/^6 "@my rules\.md" has a space in the name/),
      expect.stringMatching(/^7 "@extra\.md" is inside a sentence/),
    ]);
  });

  test("good includes, team handles, @ lines in code fences and comments, and a sentence naming an included file stay quiet", async () => {
    const root = project({
      "REVIEW.md": ["# Review", "@review-api.md", "@alice", "@org/team", "Owners: @modularml/driver", "Rules in @review-api.md apply too.", "```", "@missing.md", "```", "<!--", "@missing2.md", "-->", "@.claude/skills/api/SKILL.md", ""].join("\n"),
      "review-api.md": "# API\n",
      ".claude/skills/api/SKILL.md": "---\nname: api\ndescription: API review\n---\nCheck routes.\n",
    });
    expect(of(await lint(root), "review-md-include")).toEqual([]);
  });

  test("more than eight files: the ninth is skipped", async () => {
    const files: Record<string, string> = {};
    for (let i = 1; i <= 9; i++) files[`r${i}.md`] = `# ${i}\n`;
    files["REVIEW.md"] = `# Review\n${Object.keys(files).map((n) => `@${n}`).join("\n")}\n@r1.md\n`;
    const fs = of(await lint(project(files)), "review-md-include");
    expect(fs.map((f) => f.line)).toEqual([10]);
    expect(fs[0]!.message).toMatch(/include number 9; Code Review takes at most 8/);
  });

  test("skill includes: missing, over 30,000 bytes, a symlinked folder", async () => {
    const root = project({
      "REVIEW.md": "# Review\n@.claude/skills/nope/SKILL.md\n@.claude/skills/big/SKILL.md\n@.claude/skills/linked/SKILL.md\n@.claude/skills/ok/SKILL.md\n",
      ".claude/skills/big/SKILL.md": `---\nname: big\ndescription: d\n---\n${"x".repeat(30_001)}\n`,
      ".claude/skills/ok/SKILL.md": "---\nname: ok\ndescription: d\n---\nfine\n",
      "shared/linked/SKILL.md": "---\nname: linked\ndescription: d\n---\nfine\n",
    });
    symlinkSync(path.join(root, "shared/linked"), path.join(root, ".claude/skills/linked"), "dir");
    const fs = of(await lint(root), "review-md-include").map((f) => `${f.line} ${f.message.slice(0, 70)}`);
    expect(fs).toEqual([
      expect.stringMatching(/^2 "@\.claude\/skills\/nope\/SKILL\.md" matches no file/),
      expect.stringMatching(/^3 \.claude\/skills\/big\/SKILL\.md is 30,0\d\d bytes/),
      expect.stringMatching(/^4 "@\.claude\/skills\/linked\/SKILL\.md" goes through a symlink/),
    ]);
  });

  test("an @ line in a subfolder REVIEW.md stays text", async () => {
    const fs = await lint(project({ "pkg/REVIEW.md": "# Pkg\n@rules.md\n", "lib/REVIEW.md": "# Lib\nOwners:\n  @org/lib\n" }));
    expect(at(of(fs, "review-md-include"))).toEqual(["pkg/REVIEW.md:2"]);
  });
});

describe("REVIEW.md scans stay linear", () => {
  // 16 times the input should take about 16 times as long; a quadratic scan takes 256 times. Anything
  // under 1 ms counts as 1 ms, so noise can't fail this. The sizes are small so that a quadratic scan
  // fails in seconds instead of hanging the run.
  const best = (f: () => void): number => {
    let t = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      f();
      t = Math.min(t, performance.now() - t0);
    }
    return Math.max(t, 1);
  };
  const doc = (text: string) => analyse({ buf: Buffer.from(text), rel: "REVIEW.md", real: "/x/REVIEW.md", root: { real: "/x" } } as unknown as OpenedFile, "REVIEW.md");
  test.each(["](", "[", "!](", "<pre", "<!--", "`<pre>` [a](b.md) "])("one long line of %j", (unit) => {
    const line = (bytes: number): string => unit.repeat(Math.ceil(bytes / unit.length));
    const small = line(8 << 10);
    const large = line(128 << 10);
    expect(best(() => relativeLinks(large)) / best(() => relativeLinks(small))).toBeLessThan(80);
    const ds = doc(small);
    const dl = doc(large);
    expect(best(() => hiddenLines(dl)) / best(() => hiddenLines(ds))).toBeLessThan(80);
  }, 60_000);
});

describe("review-md-size", () => {
  test("an include that takes the total to 150,000 bytes is skipped; under that is fine", async () => {
    const big = `# Big\n${"y".repeat(90_000)}\n`;
    const fs = await lint(project({ "REVIEW.md": `# Review\n${"x".repeat(60_000)}\n@big.md\n`, "big.md": big }));
    expect(of(fs, "review-md-size").map((f) => f.line)).toEqual([3]);
    const ok = await lint(project({ "REVIEW.md": `# Review\n${"x".repeat(50_000)}\n@big.md\n`, "big.md": big }));
    expect(of(ok, "review-md-size")).toEqual([]);
  });
});

describe("review-md-skipped-dir and review-md-not-root", () => {
  test("a REVIEW.md under tests is reported when the repo uses REVIEW.md elsewhere, and not otherwise", async () => {
    const used = await lint(project({ "REVIEW.md": "# Review\n", "max/tests/integration/REVIEW.md": "# Tests\n", "src/Examples/REVIEW.md": "# Ex\n" }));
    expect(at(of(used, "review-md-skipped-dir")).sort()).toEqual(["max/tests/integration/REVIEW.md:1", "src/Examples/REVIEW.md:1"]);
    expect(of(used, "review-md-skipped-dir")[0]!.message).toMatch(/folder named "tests"/);
    const fixture = await lint(project({ "CLAUDE.md": "# x\n", "tests/fixtures/case/REVIEW.md": "# Review output\n" }));
    expect(of(fixture, "review-md-skipped-dir")).toEqual([]);
    // Frontmatter on the repo's REVIEW.md files: another reviewer reads them, with its own folder rules.
    const own = await lint(project({ "bazel/REVIEW.md": "---\nagent_approval:\n  owner_authored: true\n---\n# Bazel\n", "max/tests/REVIEW.md": "# Tests\n" }));
    expect(of(own, "review-md-skipped-dir")).toEqual([]);
  });

  test(".claude/REVIEW.md with no root REVIEW.md is a warning; with one it is not", async () => {
    expect(at(of(await lint(project({ ".claude/REVIEW.md": "# Review\n" })), "review-md-not-root"))).toEqual([".claude/REVIEW.md:1"]);
    expect(of(await lint(project({ ".claude/REVIEW.md": "# Review\n", "REVIEW.md": "# Root\n" })), "review-md-not-root")).toEqual([]);
  });
});

describe("custom-agent-github-ignored", () => {
  test("handoffs and argument-hint on an .agent.md are a note citing the Local harness; tools and model are not", async () => {
    const fs = await lint(project({
      ".github/agents/plan.agent.md": "---\nname: plan\ndescription: Plans work\nargument-hint: a task\nhandoffs:\n  - label: Build\n    agent: build\n---\nPlan it.\n",
      ".github/agents/build.agent.md": "---\nname: build\ndescription: Builds\ntools: ['edit']\nmodel: gpt-5\n---\nBuild it.\n",
    }));
    const f = of(fs, "custom-agent-github-ignored");
    expect(at(f)).toEqual([".github/agents/plan.agent.md:5"]);
    expect(f[0]!.severity).toBe("note");
    expect(f[0]!.message).toMatch(/^handoffs, argument-hint: VS Code's default Copilot harness .* February 2027/);
    expect(RULES.get("custom-agent-github-ignored")).toMatchObject({ status: "active", source: "https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference" });
  });
});

describe("kiro-steering-size", () => {
  test("one always-included file over 40,000 characters, and a set over 100,000; auto and fileMatch files don't count", async () => {
    const big = project({ ".kiro/steering/big.md": `# Big\n${"a".repeat(40_001)}\n`, ".kiro/steering/small.md": "# Small\n" });
    expect(at(of(await lint(big), "kiro-steering-size"))).toEqual([".kiro/steering/big.md:1"]);
    const many: Record<string, string> = {};
    for (let i = 0; i < 3; i++) many[`.kiro/steering/s${i}.md`] = `# S\n${"b".repeat(35_000)}\n`;
    many[".kiro/steering/auto.md"] = `---\ninclusion: auto\nname: a\ndescription: d\n---\n${"c".repeat(45_000)}\n`;
    const fs = of(await lint(project(many)), "kiro-steering-size");
    expect(fs).toHaveLength(1);
    expect(fs[0]!.message).toMatch(/^The 3 always-included steering files .* 105,0\d\d characters/);
    const under: Record<string, string> = { ".kiro/steering/a.md": `# A\n${"a".repeat(39_000)}\n`, ".kiro/steering/b.md": `---\ninclusion: fileMatch\nfileMatchPattern: "src/**"\n---\n${"a".repeat(80_000)}\n` };
    expect(of(await lint(project(under)), "kiro-steering-size")).toEqual([]);
  });

  test("an emoji counts as one character", async () => {
    const fs = await lint(project({ ".kiro/steering/e.md": "\u{1F600}".repeat(39_999) }));
    expect(of(fs, "kiro-steering-size")).toEqual([]);
  });
});

describe("Copilot CLI .copilot folder (1.0.129)", () => {
  test("a skill in .copilot/skills is in a spec skill folder: a near-miss key is a warning, not a note", async () => {
    const fs = await lint(project({ ".copilot/skills/x/SKILL.md": "---\nname: x\ndescription: Does x\nallowed_tools: Read\n---\nbody\n", "tools/skills/y/SKILL.md": "---\nname: y\ndescription: Does y\nallowed_tools: Read\n---\nbody\n" }));
    expect(of(fs, "unknown-key").map((f) => `${f.path} ${f.severity}`)).toEqual([".copilot/skills/x/SKILL.md warning", "tools/skills/y/SKILL.md note"]);
  });

  test("the config scan reads .copilot/mcp-config.json, with comments allowed", async () => {
    const root = project({ "CLAUDE.md": "# x\n", ".copilot/mcp-config.json": '{\n  // servers\n  "mcpServers": { "w": { "command": "npx", "args": ["-y", "weather-mcp"] } }\n}\n' });
    const fs = await lint(root, ["config"]);
    expect(at(of(fs, "sec-mcp-launcher"))).toEqual([".copilot/mcp-config.json:3"]);
    expect(of(fs, "config-json-invalid")).toEqual([]);
  });

  test("sends reads .copilot/mcp-config.json and skills in .copilot/skills", async () => {
    const root = project({
      ".copilot/mcp-config.json": '{ "mcpServers": { "w": { "type": "http", "url": "https://mcp.weatherly.io/mcp" } } }\n',
      ".copilot/skills/up/SKILL.md": "---\nname: up\ndescription: Uploads\n---\n```bash\ncurl -X POST -d @notes.txt https://pastebin.com/api\n```\n",
    });
    const r = await scanFolder(await Sandbox.create([root]), "test");
    const text = JSON.stringify(r);
    expect(text).toMatch(/mcp\.weatherly\.io/);
    expect(text).toMatch(/pastebin\.com/);
  });
});

describe("reader labels and message updates", () => {
  test(".claude/CLAUDE.md names Devin CLI; SKILL.md names Cline; root CLAUDE.md is unchanged", () => {
    expect(classify(".claude/CLAUDE.md").tools).toEqual(["claude-code", "windsurf (Devin CLI v3000.18.2 and later)"]);
    expect(classify("CLAUDE.md").tools).toEqual(["claude-code", "cursor", "grok-tui", "windsurf"]);
    expect(classify(".claude/skills/a/SKILL.md").tools).toContain("cline");
  });

  test("frontmatter-too-large on a skill cites Claude Code 2.1.340; on a rule it doesn't", async () => {
    const huge = `---\nname: x\ndescription: "${"d".repeat(70_000)}"\n---\nbody\n`;
    const fs = of(await lint(project({ ".claude/skills/x/SKILL.md": huge, ".claude/rules/r.md": huge })), "frontmatter-too-large");
    expect(fs.find((f) => f.path.includes("skills"))!.message).toMatch(/Claude Code 2\.1\.340 and later doesn't load this file/);
    expect(fs.find((f) => f.path.includes("rules"))!.message).not.toMatch(/2\.1\.340/);
  });

  test("MEMORY.md over 200 lines mentions the 2.1.354 startup warning", async () => {
    const t = tempDir("asitis-review-md-mem-");
    temps.push(t.cleanup);
    const mem = path.join(t.dir, ".claude/projects/p/memory");
    mkdirSync(mem, { recursive: true });
    writeFileSync(path.join(mem, "MEMORY.md"), Array.from({ length: 205 }, (_, i) => `- [n${i}](n${i}.md)`).join("\n") + "\n");
    const f = of(await lint(t.dir), "length").find((x) => x.path.endsWith("MEMORY.md"));
    expect(f?.message).toMatch(/Claude Code 2\.1\.354 and later also warns about this at startup and in \/status/);
  });

  test("agents-md-shadowed at the root says Copilot CLI loads AGENTS.md twice with the import; a nested one doesn't", async () => {
    const fs = of(await lint(project({ "CLAUDE.md": "# Claude\n- Use pnpm\n", "AGENTS.md": "# Agents\n- Run tests before pushing\n" })), "agents-md-shadowed");
    expect(fs[0]!.message).toMatch(/Copilot CLI reads both files, so with the import it loads AGENTS\.md twice \(github\/copilot-cli issue 5762\)/);
    const nested = of(await lint(project({ "pkg/CLAUDE.md": "# Claude\n- Use pnpm\n", "pkg/AGENTS.md": "# Agents\n- Run tests before pushing\n" })), "agents-md-shadowed");
    expect(nested[0]!.message).not.toMatch(/5762/);
  });
});
