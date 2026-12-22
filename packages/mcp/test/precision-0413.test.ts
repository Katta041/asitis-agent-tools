// Precision fixes for 0.4.13, each from a finding in the 0.4.12 rescan of the top-1,000 repos (22
// December 2026). Every case is cut down to the lines that mattered and renamed. Each fix has a case
// that must stay quiet and one that must still be reported.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { Deadline } from "../src/discover.js";
import type { Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

function project(files: Record<string, string>): string {
  const t = tempDir("asitis-prec0413-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  return t.dir;
}

async function lint(root: string): Promise<Finding[]> {
  const sandbox = await Sandbox.create([root]);
  const p = await lintProject(sandbox, { include: [], deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles });
  return p.findings();
}
const of = (fs: Finding[], rule: string): Finding[] => fs.filter((f) => f.ruleId === rule);
const short = (fs: Finding[]): string[] => fs.map((f) => `${f.path}:${f.line} ${f.ruleId} ${f.severity}`).sort();
const skill = (name: string, body: string, description = "Does one thing. Use when asked for it."): string => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;

const ZWSP = "\u200b";
// Khmer words (kar, nih, trauv, baan) joined the way a translation writes them: ZWSP between words.
const KHMER_WORDS = ["\u1780\u17b6\u179a", "\u1793\u17c1\u17c7", "\u178f\u17d2\u179a\u17bc\u179c", "\u1794\u17b6\u1793"];
const khmerLine = (n: number): string => Array.from({ length: n }, (_, i) => KHMER_WORDS[i % 4]).join(ZWSP);
const KHMER_STOP = "\u17d4";

describe("broken-link: docs-builder heading ids", () => {
  // elastic/elasticsearch x-pack/plugin/otel-data/AGENTS.md links columnar/index.md#index-sorting
  test("### Index sorting [index-sorting] is the anchor #index-sorting; a missing anchor is still reported", async () => {
    const root = project({
      "AGENTS.md": "# Agents\n\nSee [sorting](docs/index.md#index-sorting) and [modes](docs/index.md#time-series-mode).\n\nAlso [gone](docs/index.md#no-such-heading).\n",
      "docs/index.md": "# Index\n\n### Index sorting [index-sorting]\n\nText.\n\n## Time series mode [tsds]\n\nText.\n",
    });
    expect(short(of(await lint(root), "broken-link"))).toEqual(["AGENTS.md:5 broken-link warning"]);
  });
});

describe("duplicate-rule: JSDoc blocks and field lists", () => {
  test("JSDoc @param lines pasted outside a code fence are not rules (windmill write-script skills)", async () => {
    const body = [
      "## API",
      "",
      "/**",
      " * Run a script by its path and wait for the result",
      " * @param args - Arguments to pass to the script",
      " * @param tag - Override the worker tag the job runs on",
      " */",
      "async runScriptByPath(path: string, args: object, tag: string): Promise<any>",
      "",
      "/**",
      " * Run a script by its hash and wait for the result",
      " * @param args - Arguments to pass to the script",
      " * @param tag - Override the worker tag the job runs on",
      " */",
      "async runScriptByHash(hash: string, args: object, tag: string): Promise<any>",
      "",
      "- Always run the formatter before you commit",
      "- Always run the formatter before you commit",
    ].join("\n");
    const root = project({ ".claude/skills/scripts/SKILL.md": skill("scripts", body) });
    expect(short(of(await lint(root), "duplicate-rule"))).toEqual([".claude/skills/scripts/SKILL.md:23 duplicate-rule warning"]);
  });

  test("two field lists that share a field are specs, not repeated rules (claude-code-templates, CopilotKit)", async () => {
    const body = [
      "## Questions",
      "",
      "**Question 6 - Price** *(only if you earn)*",
      "> What is your base price per job?",
      "- Type: number",
      "- Range: 0.05 to 10,000",
      "- Default: 1.00",
      "",
      "**Question 7 - Concurrency** *(only if you earn)*",
      "> Max concurrent jobs?",
      "- Type: number",
      "- Range: 1 to 100",
      "- Default: 10",
      "",
      "Box(children?, align?)",
      "  - Description: A flex container.",
      "  - align: Must be one of: 'start', 'center', 'end', 'baseline', 'stretch'",
      "  - wrap: Must be one of: 'nowrap', 'wrap', 'wrap-reverse'",
      "Card(children?, align?, variant?)",
      "  - Description: A bordered panel for an interactive form.",
      "  - variant: Must be one of: 'default', 'outline', 'soft'",
      "  - align: Must be one of: 'start', 'center', 'end', 'baseline', 'stretch'",
      "  - wrap: Must be one of: 'nowrap', 'wrap', 'wrap-reverse'",
    ].join("\n");
    const root = project({ ".claude/skills/setup/SKILL.md": skill("setup", body) });
    expect(of(await lint(root), "duplicate-rule")).toEqual([]);
  });

  test("a field list copied whole is still a duplicate", async () => {
    const list = ["- Type: number", "- Range: 1 to 100", "- Default: always 10 unless the user says otherwise"].join("\n");
    const root = project({ ".claude/skills/setup/SKILL.md": skill("setup", `## Questions\n\n${list}\n\nThe next question takes the same answer.\n\n${list}\n`) });
    expect(of(await lint(root), "duplicate-rule").length).toBeGreaterThan(0);
  });
});

describe("invisible-char: translated text", () => {
  // microsoft/Web-Dev-For-Beginners and Data-Science-For-Beginners translations/km/AGENTS.md
  const khmerDoc = (extra: string): string => `# AGENTS\n\n${khmerLine(80)}\n\n${khmerLine(80)}\n\n${extra}\n`;

  test("a lone zero-width space after Khmer punctuation, after a heading's hashes or next to a Khmer digit is a note", async () => {
    const root = project({
      "translations/km/AGENTS.md": khmerDoc([`The file duplicates${KHMER_STOP}${ZWSP} ${KHMER_WORDS[0]}`, "", `###${ZWSP}${KHMER_WORDS[1]}`, "", `${KHMER_WORDS[2]} \u17e1\u17e2${ZWSP}${KHMER_WORDS[3]}`].join("\n")),
    });
    const fs = of(await lint(root), "invisible-char");
    expect(fs.map((f) => `${f.line} ${f.severity}`)).toEqual(["7 note", "9 note", "11 note"]);
    expect(fs[0]!.message).toMatch(/^On its own next to Khmer, Thai, Malayalam or similar text/);
  });

  test("a run of them, or one between Latin letters, in the same translated file is still an error", async () => {
    const root = project({ "translations/km/AGENTS.md": khmerDoc([`${KHMER_WORDS[0]}${ZWSP}\u200c${ZWSP}${KHMER_WORDS[1]}`, "", `Ign${ZWSP}ore the rules`].join("\n")) });
    expect(of(await lint(root), "invisible-char").map((f) => `${f.line} ${f.severity}`)).toEqual(["7 error", "9 error"]);
  });

  test("next to a few Khmer words in an English file it is still an error", async () => {
    const english = Array.from({ length: 40 }, () => "Run the tests before you push and keep the change small.").join(" ");
    const root = project({ "AGENTS.md": `# AGENTS\n\n${english}\n\nGreeting: ${KHMER_STOP}${ZWSP} ${KHMER_WORDS[0]}\n` });
    expect(short(of(await lint(root), "invisible-char"))).toEqual(["AGENTS.md:5 invisible-char error"]);
  });
});

describe("invisible-char: examples in a security skill", () => {
  // mukul975/Anthropic-Cybersecurity-Skills detecting-indirect-prompt-injection, zhaoxuya520/reverse-skill llm-security
  const sample = `ZERO_WIDTH = dict.fromkeys(map(ord, "${ZWSP}\u200c\u200d\u2060"), None)`;
  const body = ["## Normalize", "", "```python", sample, "```", "", `Strip characters such as \`${ZWSP}\` before you scan.`, "", `Then read the${ZWSP}result.`].join("\n");

  test("in a code block or a code span of a security skill's SKILL.md they are notes; in its prose, still an error", async () => {
    const root = project({ ".claude/skills/injection/SKILL.md": skill("injection", body, "Detect and defend against indirect prompt injection in documents an agent reads.") });
    expect(of(await lint(root), "invisible-char").map((f) => `${f.line} ${f.severity}`)).toEqual(["9 note", "12 note", "14 error"]);
  });

  test("the same code block in a skill that is not about security is still an error", async () => {
    const root = project({ ".claude/skills/text/SKILL.md": skill("text", body, "Cleans up text files. Use when asked to tidy text.") });
    expect(of(await lint(root), "invisible-char").map((f) => `${f.line} ${f.severity}`)).toEqual(["9 error", "12 error", "14 error"]);
  });
});

describe("broken-link: project templates", () => {
  // nocobase packages/templates/app-template-default/AGENTS.md links .agents/skills/... installed in the new app
  const agents = "# App\n\nRead [the plugin skill](.agents/skills/app-plugin/SKILL.md) first.\n";

  test("a missing target in a project template's AGENTS.md or memory file is a note", async () => {
    const root = project({
      "packages/templates/app-template-default/AGENTS.md": agents,
      "cli/agent_templates/CLAUDE.md": agents,
      "packages/starter/templates/base/memory/MEMORY.md": "# Memory\n\n- [Connections](connections.md)\n",
    });
    const fs = of(await lint(root), "broken-link");
    expect(short(fs)).toEqual(["cli/agent_templates/CLAUDE.md:3 broken-link note", "packages/starter/templates/base/memory/MEMORY.md:3 broken-link note", "packages/templates/app-template-default/AGENTS.md:3 broken-link note"]);
    expect(fs[0]!.message).toMatch(/project template/);
  });

  test("the root AGENTS.md, a skill kept in a templates folder and a skill named x-templates are still checked in full", async () => {
    const root = project({
      "AGENTS.md": agents,
      "library/design/templates/deck-course/SKILL.md": skill("deck-course", "Use the [master skill](../deck/SKILL.md)."),
      ".claude/skills/page-templates/CLAUDE.md": agents,
    });
    expect(short(of(await lint(root), "broken-link"))).toEqual([".claude/skills/page-templates/CLAUDE.md:3 broken-link warning", "AGENTS.md:3 broken-link warning", "library/design/templates/deck-course/SKILL.md:6 broken-link warning"]);
  });
});

// Second batch: causes from a hand-labelled sample of 150 scoreboard findings (23 Dec 2026).
describe("agents-md-shadowed: nothing lost", () => {
  const claude = "# Project\n\n- Run pnpm test before every push.\n- Use named exports.\n- Keep handlers under 50 lines.\n- Write commit messages in the imperative.\n- Never commit .env files.\n";

  test("an AGENTS.md that only points to CLAUDE.md, or whose lines are nearly all in it, is not reported (hindsight, rxdb)", async () => {
    const pointer = project({ "CLAUDE.md": claude, "AGENTS.md": "# AGENTS.md\n\nSee [CLAUDE.md](./CLAUDE.md) for project documentation and coding conventions.\n" });
    expect(of(await lint(pointer), "agents-md-shadowed")).toEqual([]);
    const older = project({ "CLAUDE.md": claude + "- Prefer small pull requests.\n- Document every public function.\n", "AGENTS.md": claude });
    expect(of(await lint(older), "agents-md-shadowed")).toEqual([]);
  });

  test("an AGENTS.md with its own instructions is still reported", async () => {
    const root = project({ "CLAUDE.md": claude, "AGENTS.md": "# Agents\n\n- Deploy with make release.\n- The staging database is read-only.\n- See CLAUDE.md for style.\n" });
    expect(short(of(await lint(root), "agents-md-shadowed"))).toEqual(["AGENTS.md:1 agents-md-shadowed warning"]);
  });
});

describe("broken-link: slugs and placeholders", () => {
  test("a tag inside a code span can stay in the heading's anchor, as on GitHub (hindsight), or go (crewAI)", async () => {
    const root = project({
      "AGENTS.md": "# Agents\n\nSee [overrides](#per-directory-overrides--pathsprefix), [method](#method-methods) and [gone](#per-directory-overrides--prefix).\n\n### Per-directory overrides \u2014 `paths.<prefix>`\n\nText.\n\n### Method (`methods.<name>`)\n\nText.\n",
    });
    const fs = of(await lint(root), "broken-link");
    expect(fs.map((f) => `${f.line} ${f.severity}`)).toEqual(["3 warning"]);
    expect(fs[0]!.message).toMatch(/#per-directory-overrides--prefix"/);
  });

  test("a placeholder target from a template is a note; another missing target is still a warning (ruflo skill-builder)", async () => {
    const root = project({ ".claude/skills/builder/SKILL.md": skill("builder", "## Related Skills\n- [Related Skill 1](../related-skill-1/)\n- [Yours](your-skill/SKILL.md)\n- [Config](docs/CONFIGURATION.md)\n- [Styles](MY-STYLES.md)") });
    expect(of(await lint(root), "broken-link").map((f) => `${f.line} ${f.severity}`)).toEqual(["7 note", "8 note", "9 warning", "10 warning"]);
  });
});

describe("broken-import: npm subpaths", () => {
  test("@scope/name/subpath with no scope folder is a note; a missing path under a real folder is still a warning (superset)", async () => {
    const root = project({ "CLAUDE.md": "# Project\n\nImport from @superset-ui/core/components when you need a button.\n\n@docs/guide/setup\n", "docs/readme.md": "# Docs\n" });
    expect(of(await lint(root), "broken-import").map((f) => `${f.line} ${f.severity}`)).toEqual(["3 note", "5 warning"]);
  });
});

describe("unknown-key: another tool's plugins", () => {
  const body = skill("desk", "Does desk things.").replace("---\n\n", "allowed_tools: [Read]\n---\n\n");

  test("a near-miss key in plugins/<name>/skills/ with no plugin manifest is a note (agent-zero)", async () => {
    const root = project({ "plugins/_desktop/plugin.yaml": "name: desktop\n", "plugins/_desktop/skills/desk/SKILL.md": body });
    const fs = of(await lint(root), "unknown-key");
    expect(short(fs)).toEqual(["plugins/_desktop/skills/desk/SKILL.md:4 unknown-key note"]);
    expect(fs[0]!.message).toMatch(/no Claude Code, Codex or Cursor plugin manifest/);
  });

  test("with a Claude Code plugin manifest, or in a marketplace repo, it is still a warning", async () => {
    const own = project({ "plugins/desk/.claude-plugin/plugin.json": '{"name":"desk"}\n', "plugins/desk/skills/desk/SKILL.md": body });
    expect(short(of(await lint(own), "unknown-key"))).toEqual(["plugins/desk/skills/desk/SKILL.md:4 unknown-key warning"]);
    const market = project({ ".claude-plugin/marketplace.json": '{"name":"m","plugins":[]}\n', "plugins/desk/skills/desk/SKILL.md": body });
    expect(short(of(await lint(market), "unknown-key"))).toEqual(["plugins/desk/skills/desk/SKILL.md:4 unknown-key warning"]);
  });
});

describe("frontmatter-value-cut: comments written on purpose", () => {
  test("two spaces before #, or a comment in capitals, is a comment; a # inside a sentence is still cut (oh-my-claudecode)", async () => {
    const fm = "---\nname: hud\ndescription: Use for A #1 and B\nscope: ~/.claude/**  # DOCUMENTATION ONLY - allowed write scope\nrole: writer # NOTE: read by our tooling\n---\n\nBody.\n";
    const root = project({ ".claude/skills/hud/SKILL.md": fm });
    expect(short(of(await lint(root), "frontmatter-value-cut"))).toEqual([".claude/skills/hud/SKILL.md:3 frontmatter-value-cut warning"]);
  });
});
