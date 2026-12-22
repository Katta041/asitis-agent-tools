// skill-file-missing (checks/skill-files.ts and the SKILL.md link half in lint.ts). One flagged
// case per kind of reference, and one quiet case per guard. The guards come from the 1,000-repo and
// 71-repo runs on 23 December 2026. Fixtures are synthetic and written at run time.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { fenceKinds, refOf, runsIn } from "../src/checks/skill-files.js";
import { Deadline } from "../src/discover.js";
import type { Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { LineIndex } from "../src/text.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

/** A project in a temp folder. A key ending in "/" makes an empty folder. */
function project(files: Record<string, string>): string {
  const t = tempDir("asitis-skillfiles-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(t.dir, rel);
    if (rel.endsWith("/")) mkdirSync(p, { recursive: true });
    else {
      mkdirSync(path.dirname(p), { recursive: true });
      writeFileSync(p, body);
    }
  }
  return t.dir;
}

async function lint(root: string): Promise<Finding[]> {
  const sandbox = await Sandbox.create([root]);
  const p = await lintProject(sandbox, { deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles });
  return p.findings().filter((f) => f.ruleId === "skill-file-missing" || f.ruleId === "broken-link");
}
const short = (fs: Finding[]): string[] => fs.map((f) => `${f.path}:${f.line} ${f.ruleId}`);

const FM = "---\nname: demo\ndescription: Builds PDF reports from CSV files. Use when asked for a PDF report.\n---\n\n# Demo\n\n";
const skill = (body: string, extra: Record<string, string> = {}, at = "skills/demo"): Record<string, string> => ({ [`${at}/SKILL.md`]: FM + body, ...extra });
/** A skill that ships a scripts/ folder with one file in it. */
const withScripts = (body: string, extra: Record<string, string> = {}): Record<string, string> => skill(body, { "skills/demo/scripts/present.py": "print(1)\n", ...extra });

describe("runsIn", () => {
  test.each([
    ["python scripts/fill.py --in a.csv", "scripts/fill.py"],
    ["python3 -u scripts/fill.py", "scripts/fill.py"],
    ["$ bash scripts/fill.sh", "scripts/fill.sh"],
    ["uv run --with requests scripts/fill.py", "scripts/fill.py"],
    ["npx tsx scripts/fill.ts", "scripts/fill.ts"],
    ["./scripts/fill.sh --dry-run", "scripts/fill.sh"],
    ["node --import tsx scripts/fill.ts", "scripts/fill.ts"],
    ['python "${CLAUDE_SKILL_DIR}/scripts/fill.py"', "scripts/fill.py"],
    ["ls; sh ./scripts/fill.sh", "scripts/fill.sh"],
    ["FOO=1 poetry run python scripts/fill.py", "scripts/fill.py"],
  ])("%s runs %s", (line, want) => {
    expect(runsIn(line).refs.map((r) => r.rel)).toEqual([want]);
  });

  test.each([
    "python -m scripts.x",
    "python -c 'import scripts/x.py'",
    "python x.py",
    "python scripts/<name>.py",
    "python scripts/your-script.py",
    "node dist/scripts/x.js",
    "bash ${CLAUDE_PLUGIN_ROOT}/scripts/x.sh",
    "cat scripts/x.py",
    "cd other && python scripts/x.py",
    "python ../scripts/x.py",
    "python scripts/*.py",
    "(cd apps/workers && node --import tsx scripts/migrate.ts)",
  ])("%s runs no bundled file", (line) => {
    expect(runsIn(line).refs).toEqual([]);
  });

  test("a skill-folder placeholder is checked in the skill folder only", () => {
    expect(refOf("{baseDir}/scripts/fill.py")).toMatchObject({ rel: "scripts/fill.py", from: "skill" });
    expect(refOf("scripts/fill.py")).toMatchObject({ rel: "scripts/fill.py", from: "up" });
  });
});

describe("fenceKinds", () => {
  const kinds = (text: string): number[] => [...fenceKinds({ lines: new LineIndex(text), frontmatter: { present: false } as never })];

  test("shell, other and markdown blocks", () => {
    expect(kinds("a\n```bash\nx\n```\n```python\ny\n```\n```markdown\nz\n```\nb")).toEqual([0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 0]);
  });

  test("an inner fence in a markdown example does not end it early", () => {
    expect(kinds("```markdown\n```bash\nx\n```\nafter\n```\nb")).toEqual([3, 3, 3, 3, 3, 3, 0]);
  });

  test("an example SKILL.md marks the rest of the file", () => {
    expect(kinds("```markdown\n---\nname: x\n---\n```\nrest\n```bash\nx\n```")).toEqual([3, 3, 3, 3, 3, 3, 3, 3, 3]);
  });
});

describe("skill-file-missing: flagged", () => {
  test("a SKILL.md link into references/ that is missing replaces broken-link, once per path", async () => {
    const root = project(skill("See [cmds](references/commands.md).\n\nAnd [again](references/commands.md).\n"));
    const fs = await lint(root);
    expect(short(fs)).toEqual(["skills/demo/SKILL.md:8 skill-file-missing"]);
    expect(fs[0]!.message).toContain("named on 1 more line");
    expect(fs[0]!.message).toContain("Add the file to the skill, or remove the reference");
  });

  test("a sibling file in a skill that ships other files", async () => {
    const root = project(skill("Read [the API notes](reference.md).\n", { "skills/demo/examples.md": "# Examples\n" }));
    expect(short(await lint(root))).toEqual(["skills/demo/SKILL.md:8 skill-file-missing"]);
  });

  test("a run in a shell block and in a code span", async () => {
    const root = project(withScripts("```bash\npython scripts/fill_form.py in.pdf\n```\n\nThen run `bash scripts/check.sh`.\n"));
    const fs = await lint(root);
    expect(short(fs)).toEqual(["skills/demo/SKILL.md:9 skill-file-missing", "skills/demo/SKILL.md:12 skill-file-missing"]);
    expect(fs[0]!.message).toContain("scripts/fill_form.py");
    expect(fs[0]!.message).toContain("the command fails");
  });

  test("${CLAUDE_SKILL_DIR} needs no scripts folder", async () => {
    const root = project(skill('Run `"${CLAUDE_SKILL_DIR}/scripts/render.sh" data.csv`.\n'));
    const fs = await lint(root);
    expect(short(fs)).toEqual(["skills/demo/SKILL.md:8 skill-file-missing"]);
    expect(fs[0]!.message).not.toContain("any folder above");
  });

  test("links and runs in a page SKILL.md links to", async () => {
    const root = project(withScripts("See [the guide](references/guide.md).\n", { "skills/demo/references/guide.md": "# Guide\n\nNext read [forms](forms.md), then run `python scripts/forms.py`.\n" }));
    expect(short(await lint(root))).toEqual(["skills/demo/references/guide.md:3 skill-file-missing", "skills/demo/references/guide.md:3 skill-file-missing"]);
  });

  test("a run in a shipped script folder of a project skill that is missing everywhere", async () => {
    const root = project(withScripts("Run `node scripts/lint.mjs card.svg`.\n", {}));
    expect(short(await lint(root))).toEqual(["skills/demo/SKILL.md:8 skill-file-missing"]);
  });
});

describe("skill-file-missing: not flagged", () => {
  const quiet = async (files: Record<string, string>): Promise<void> => {
    expect(short((await lint(project(files))).filter((f) => f.ruleId === "skill-file-missing"))).toEqual([]);
  };

  test("the file is there", () => quiet(withScripts("Run `python scripts/present.py`. See [x](scripts/present.py).\n")));
  test("a project skill running the repo's own script from the root", () => quiet({ ...withScripts("Run `python scripts/build.py`.\n", {}), "scripts/build.py": "" }));
  test("a skill without that folder: the user's own project", () => quiet(skill("```bash\npython scripts/train.py --config prod.yaml\n```\n")));
  test("placeholders", () => quiet(withScripts("Run `python scripts/<name>.py` or `python scripts/your-script.py`. See [x](references/<topic>.md).\n")));
  test("a path the skill says to create", () => quiet(withScripts("Create `scripts/new.py` with this content, then run `python scripts/new.py`.\n")));
  test("a path written by a redirect", () => quiet(withScripts("```bash\ncat > scripts/gen.sh <<'EOF'\necho hi\nEOF\nbash scripts/gen.sh\n```\n")));
  test("a gitignored path", () => quiet(withScripts("Run `python scripts/local.py`. See [docs](references/full-docs.txt).\n", { ".gitignore": "skills/demo/scripts/local.py\nreferences/\n" })));
  test("a markdown example block", () => quiet(withScripts("```markdown\nRun `python scripts/x.py` and see [x](references/x.md)\n```\n")));
  test("after an example SKILL.md whose inner fence closes it early", () =>
    quiet(withScripts("```markdown\n---\nname: my-skill\n---\n```bash\n./scripts/install.sh\n```\nSee [API](references/API.md)\n```bash\n./scripts/batch.sh\n```\n```\n")));
  test("after a cd to another folder", () => quiet(withScripts("```bash\ncd packages/desktop\nbash scripts/guardrails.sh\n```\n\nRun `cd app && x` then `bash scripts/guardrails.sh`.\n")));
  test("a block about a project", () => quiet(withScripts("```bash\npython -m pytest tests/ -v\npython scripts/evaluate.py --model best.pth\n```\n")));
  test("an example in prose", () => quiet(withScripts("It documents its own script (e.g. `pwsh scripts/Get-Status.ps1`).\n")));
  test("an existence test", () => quiet(withScripts('```bash\nif [ -f "scripts/opt.sh" ]; then\n  bash scripts/opt.sh\nfi\n```\n')));
  test("${CLAUDE_PLUGIN_ROOT}", () => quiet(skill("Run `bash ${CLAUDE_PLUGIN_ROOT}/scripts/validate.sh`.\n")));
  test("$SKILL_DIR set by the file itself", () => quiet(skill('```bash\nSKILL_DIR="$HOME/.codex/skills/demo"\npython "$SKILL_DIR/scripts/prep.py"\n```\n')));
  test.each(["tests/skills/demo", "fixtures/demo", "templates/demo", "docs/ja-JP/skills/demo"])("a skill under %s", (at) =>
    quiet(skill("Run `python ${CLAUDE_SKILL_DIR}/scripts/x.py`. See [x](references/x.md).\n", {}, at)));
  test("another copy of the skill has the file (filled in by a build)", () =>
    quiet({ ...skill("Run `bash ${CLAUDE_SKILL_DIR}/scripts/x.sh`. See [x](references/x.md).\n", {}, "plugins/p/skills/demo"), "shared/demo/scripts/x.sh": "", "shared/demo/references/x.md": "" }));
  test("a link rendered from a template next to it", () => quiet(skill("See [fns](references/functions.md).\n", { "skills/demo/references/functions.md.j2": "" })));
  test("a page under assets/ is a template for the user's project", () =>
    quiet(skill("Copy [the record](assets/decision.md).\n", { "skills/demo/assets/decision.md": "# Decision\n\nSee [index](decisions/index.md) and run `python scripts/x.py`.\n" })));
  test("links in a page copied from upstream docs", () =>
    quiet(skill("See [metrics](references/metrics.md).\n", { "skills/demo/references/metrics.md": "See [cli](docs/source/cli.md) and [ViT](../model_doc/vit).\n" })));
});

// From github/awesome-copilot skills/foundry-agentic-loop/references/rbac-preflight.md: the skill
// ships references/check_rbac_preflight.py and tells the reader to copy it into the project's
// ./scripts/ before running it there. The run is about the project, not the skill folder.
describe("skill-file-missing: a run the skill says to copy into the project first", () => {
  const PAGE = "# RBAC preflight\n\n## Running it\n\n```bash\n# Reference check: copy references/check_rbac_preflight.py from the foundry-agentic-loop skill into ./scripts/\n# SDD (greenfield): subscription only\npython ./scripts/check_rbac_preflight.py --subscription \"$AZURE_SUBSCRIPTION_ID\"\n# Rapid prototyping (existing project): add the group and project\npython ./scripts/check_rbac_preflight.py --subscription \"$AZURE_SUBSCRIPTION_ID\" \\\n  --resource-group \"$RESOURCE_GROUP\" --ai-project \"$FOUNDRY_PROJECT\"\n```\n";
  const foundry = (page: string, extra: Record<string, string> = {}): Record<string, string> =>
    withScripts("See [preflight](references/rbac-preflight.md).\n", { "skills/demo/references/rbac-preflight.md": page, "skills/demo/references/check_rbac_preflight.py": "", ...extra });
  const found = async (files: Record<string, string>): Promise<string[]> => short((await lint(project(files))).filter((f) => f.ruleId === "skill-file-missing"));

  test.each([
    ["the awesome-copilot case", foundry(PAGE)],
    ["a list item before the run that names the file and the folder", withScripts("1. Copy `check.py` into `scripts/` in your project.\n2. Run `python scripts/check.py`.\n")],
    ["a copy to the project of a file the skill ships", foundry("Copy the checker into your project, then run `python ./scripts/check_rbac_preflight.py`.\n")],
    ["a cp command into the run's folder", foundry("```bash\ncp references/check_rbac_preflight.py scripts/\npython scripts/check_rbac_preflight.py\n```\n")],
    ["a download into the run's folder", withScripts("Download `lint.sh` from the release page into `scripts/`:\n\n```bash\nbash scripts/lint.sh\n```\n")],
  ])("%s", async (_, files) => {
    expect(await found(files)).toEqual([]);
  });

  test.each([
    ["a copy word with neither the file nor the folder", withScripts("Copy the output somewhere safe.\n\n```bash\npython scripts/missing.py\n```\n"), "skills/demo/SKILL.md:11"],
    ["an install step above the run", withScripts("```bash\npip install requests\npython scripts/missing.py\n```\n"), "skills/demo/SKILL.md:10"],
    ["the copy names the file but the skill does not ship it and no folder is named", withScripts("Copy `missing.py` as well.\n\nRun `python scripts/missing.py`.\n"), "skills/demo/SKILL.md:10"],
    ["the copy is under an earlier heading", withScripts("Copy `missing.py` into `scripts/`.\n\n## Run\n\nRun `python scripts/missing.py`.\n"), "skills/demo/SKILL.md:12"],
    ["the copy is in an earlier shell block", withScripts("```bash\n# copy missing.py into ./scripts/\necho one\n```\n\nOne.\n\nTwo.\n\nThree.\n\n```bash\npython scripts/missing.py\n```\n"), "skills/demo/SKILL.md:20"],
    ["the copy is too far above", withScripts("Copy `missing.py` into `scripts/`.\n\nOne.\n\nTwo.\n\nThree.\n\nRun `python scripts/missing.py`.\n"), "skills/demo/SKILL.md:16"],
    ["a copy of a different file into the folder, nothing shipped under that name", withScripts("Copy `other.py` into `scripts/`.\n\nRun `python scripts/missing.py`.\n"), "skills/demo/SKILL.md:10"],
  ])("still flagged: %s", async (_, files, at) => {
    expect(await found(files)).toEqual([`${at} skill-file-missing`]);
  });
});

describe("broken-link keeps what is not a bundled file", () => {
  test("a link to the repo's source from a skill", async () => {
    const root = project(skill("See [app](src/app.ts).\n"));
    expect(short(await lint(root))).toEqual(["skills/demo/SKILL.md:8 broken-link"]);
  });

  test("a link out of the skill folder", async () => {
    const root = project(skill("See [x](../other/x.md).\n"));
    expect(short(await lint(root))).toEqual(["skills/demo/SKILL.md:8 broken-link"]);
  });

  test("a link in a plain markdown file", async () => {
    const root = project({ "CLAUDE.md": "See [x](references/x.md).\n" });
    expect(short(await lint(root))).toEqual(["CLAUDE.md:1 broken-link"]);
  });
});
