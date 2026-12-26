// rule-not-enforced: a file Claude Code loads forbids a command or a path and the project's settings
// do nothing about it. Three outcomes are kept apart here: a finding (nothing backs the rule),
// silence (a deny or ask rule does) and a notice (a hook might, and we can't tell). Most of the file
// is what must stay quiet. Fixtures are synthetic.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { Deadline } from "../src/discover.js";
import { bashRuleMatches, findProhibitions, judge, pathAction, pathRef, settingsView, type Action } from "../src/enforce.js";
import type { Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { LineIndex } from "../src/text.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

function project(files: Record<string, string>): string {
  const t = tempDir("asitis-enforce-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  return t.dir;
}

interface Run {
  findings: Finding[];
  notes: string[];
}

async function run(files: Record<string, string>, include: Array<"config" | "config-local"> = ["config"]): Promise<Run> {
  const sandbox = await Sandbox.create([project(files)]);
  const p = await lintProject(sandbox, { include, deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles });
  return { findings: p.findings().filter((f) => f.ruleId === "rule-not-enforced"), notes: p.notes.filter((n) => n.startsWith("rule-not-enforced")) };
}
const lint = async (files: Record<string, string>): Promise<Finding[]> => (await run(files)).findings;
/** One rule line in a root CLAUDE.md and nothing else. */
const text = (line: string, extra: Record<string, string> = {}): Promise<Finding[]> => lint({ "CLAUDE.md": `# Project\n\n${line}\n`, ...extra });
const settings = (o: unknown): Record<string, string> => ({ ".claude/settings.json": JSON.stringify(o, null, 2) });
const deny = (...rules: string[]): Record<string, string> => settings({ permissions: { deny: rules } });

function parse(md: string): Array<{ line: number; mode: string; rules: string[]; paths: string[] }> {
  const li = new LineIndex(md);
  return findProhibitions(md, (i) => li.start(i), (i) => li.end(i), li.count, new Uint8Array(li.count)).map((p) => ({
    line: p.line + 1,
    mode: p.mode,
    rules: p.actions.flatMap((a) => a.rules),
    paths: p.paths.map((x) => `${x.tool}:${x.ref.path}${x.ref.dir ? "/" : ""}`),
  }));
}

describe("a prohibition with nothing behind it", () => {
  test("never force push: a note on the line, with the rules to add and what they miss", async () => {
    const fs = await text("- Never force push.");
    expect(fs).toHaveLength(1);
    expect(fs[0]).toMatchObject({ severity: "note", path: "CLAUDE.md", line: 3, category: "config" });
    expect(fs[0]!.message).toContain('"Bash(git push *--force)", "Bash(git push *--force *)", "Bash(git push -f *)", "Bash(git push * -f)", "Bash(git push * -f *)" to permissions.deny in .claude/settings.json');
    expect(fs[0]!.message).toContain("git -C . push and sh -c are not matched");
    expect(fs[0]!.message).toContain("this project (it has no .claude/settings.json)");
  });

  test("the message never says nothing anywhere enforces it", async () => {
    for (const fs of [await text("Never force push."), await text("Never force push.", settings({ permissions: { allow: ["Bash(git:*)"] } }))]) {
      expect(fs[0]!.message).toContain("Settings outside the repo (personal, local, managed) aren't checked");
      expect(fs[0]!.message).not.toMatch(/nothing enforces|not enforced anywhere|no rule anywhere/i);
    }
  });

  test("with a settings file that has other rules, the message names the file", async () => {
    const fs = await text("NEVER run `terraform apply`.", deny("Bash(rm -rf *)", "Read(./.env)"));
    expect(fs).toHaveLength(1);
    expect(fs[0]!.message).toContain("Nothing in .claude/settings.json stops terraform apply");
    expect(fs[0]!.message).toContain('add "Bash(terraform apply *)" to permissions.deny (');
  });

  test.each([
    ["NEVER push to main.", ['Bash(git push * main)', 'Bash(git push * main *)']],
    ["Never push directly to `master`", ['Bash(git push * master)', 'Bash(git push * master *)']],
    ["**Never commit or push directly to main** - open a PR.", ['Bash(git push * main)', 'Bash(git push * main *)']],
    ["Do not run `git push --force`.", ["Bash(git push *--force)", "Bash(git push *--force *)", "Bash(git push -f *)", "Bash(git push * -f)", "Bash(git push * -f *)"]],
    ["Never skip pre-commit hooks (`--no-verify`).", ["Bash(git commit *--no-verify*)", "Bash(git push *--no-verify*)"]],
    ["Never use `rm -rf`.", ["Bash(rm -rf *)", "Bash(rm -fr *)"]],
    ["Never use `npx`.", ["Bash(npx *)"]],
    ["Do not use npm or yarn.", ["Bash(npm *)", "Bash(yarn *)"]],
    ["Never use sudo.", ["Bash(sudo *)"]],
    ["Never `git stash`; use a temp commit.", ["Bash(git stash *)"]],
    ["Do not run `docker compose down -v`.", ["Bash(docker compose down -v *)"]],
    ["Never run `./scripts/deploy.sh`.", ["Bash(./scripts/deploy.sh *)"]],
    ["Do not push.", ["Bash(git push *)"]],
    ["Never run `rm -rf build/`.", ["Bash(rm -rf build/ *)"]],
    ["Never run `rm -rf /`.", ["Bash(rm -rf / *)"]],
  ])("%s", async (line, rules) => {
    const fs = await text(line);
    expect(fs.length).toBeGreaterThan(0);
    const all = fs.map((f) => f.message).join("\n");
    for (const r of rules) expect(all).toContain(`"${r}"`);
  });

  test("force push that keeps --force-with-lease gets rules that let it through", async () => {
    const fs = await text("Never force push; use `--force-with-lease` instead.");
    expect(fs[0]!.message).toContain('"Bash(git push *--force)"');
    expect(fs[0]!.message).toContain("--force-with-lease still runs");
  });

  test("several commands in one sentence each get their rule", async () => {
    const fs = await text("Do not run `npm publish`, `git push`, or `git tag` yourself.");
    expect(fs.map((f) => /"(Bash\([^"]+)"/.exec(f.message)![1])).toEqual(["Bash(npm publish *)", "Bash(git push *)", "Bash(git tag *)"]);
  });

  test("a sentence wrapped over two lines is read as one", async () => {
    expect(await text("Many agents work here. Never `git reset`, never delete local\ncode you did not write.")).toHaveLength(1);
    // The second line carries the condition.
    expect(await text("Never run `npm test`\nwhen the build is red.")).toEqual([]);
  });

  test("items under a Never heading", async () => {
    const fs = await lint({ "CLAUDE.md": "# P\n\n### Never\n\n- Commit secrets or keys\n- Push directly to `main`\n- Use `npm` instead of `pnpm`\n\n## Other\n\n- Push directly to `main` when it is green\n" });
    expect(fs.map((f) => f.line)).toEqual([6, 7]);
  });
});

describe("paths", () => {
  test("don't edit .env, with and without backticks", async () => {
    for (const line of ["Don't edit `.env`.", "Never modify .env files."]) {
      const fs = await text(line);
      expect(fs).toHaveLength(1);
      expect(fs[0]!.message).toContain("stops edits to .env");
      expect(fs[0]!.message).toContain('add "Edit(.env)" to permissions.deny');
      expect(fs[0]!.message).toContain("not a script that writes the file");
    }
  });

  test("never read a file maps to a Read rule", async () => {
    const fs = await text("Never read `secrets.json`.");
    expect(fs[0]!.message).toContain('add "Read(secrets.json)" to permissions.deny');
  });

  test("a folder that exists is anchored at the project root", async () => {
    const fs = await text("Never edit `src/generated/` by hand.", { "src/generated/api.ts": "export {};\n" });
    expect(fs[0]!.message).toContain('"Edit(/src/generated/**)"');
  });

  test("a path written from a nested CLAUDE.md resolves from its folder", async () => {
    const fs = await lint({ "packages/api/CLAUDE.md": "Never edit `src/gen/`.\n", "packages/api/src/gen/a.ts": "export {};\n" });
    expect(fs).toHaveLength(1);
    expect(fs[0]!.message).toContain('"Edit(/packages/api/src/gen/**)"');
  });

  test("a nested path that is not in the tree gets no finding", async () => {
    expect(await text("Never edit `src/generated/schema.ts`.")).toEqual([]);
  });

  test("a build folder that is not checked in still gets a rule, at any depth", async () => {
    const fs = await text("Do not edit `dist/`; it is built.");
    expect(fs[0]!.message).toContain('"Edit(/dist/**)"');
  });

  test("a glob is kept as written", async () => {
    const fs = await text("Never modify `*.generated.ts` files directly - the CLI writes them.");
    expect(fs[0]!.message).toContain('"Edit(*.generated.ts)"');
  });

  test.each(["process.env", "state.value", ".mjs", "user.name", "foo()", "https://example.com/a.md", "../outside.md", "a b.md"])("%s is not a path", (p) => {
    expect(pathRef(p)).toBeNull();
  });
});

describe("never without asking", () => {
  const ASKS = ["Never push without asking.", "Do not commit or push unless the user asks.", "Never run `cargo clean` without asking.", "Do not commit, push, or open pull requests unless explicitly asked.", "Don't touch `gradle/` unless asked."];

  test.each(ASKS)("%s: quiet, the default mode asks before it anyway", async (line) => {
    expect(await text(line)).toEqual([]);
    // Settings that leave the prompt alone change nothing.
    expect(await text(line, settings({ permissions: { allow: ["Bash(npm run *)", "Read"], defaultMode: "plan" } }))).toEqual([]);
    expect(await text(line, settings({ permissions: { defaultMode: "default" } }))).toEqual([]);
  });

  test("an allow rule that covers it takes the prompt away: a warning with the ask rule to add", async () => {
    for (const rule of ["Bash(git push:*)", "Bash(git:*)", "Bash"]) {
      const fs = await text("Never push without asking.", settings({ permissions: { allow: [rule] } }));
      expect(fs).toHaveLength(1);
      expect(fs[0]!.severity).toBe("warning");
      expect(fs[0]!.message).toContain(`"${rule}" in permissions.allow (.claude/settings.json) pre-approves what this line wants asked first`);
      expect(fs[0]!.message).toContain('add "Bash(git push *)" to permissions.ask');
      expect(fs[0]!.message).not.toContain("to permissions.deny");
    }
  });

  test("an allow rule for another command leaves it quiet", async () => {
    expect(await text("Never push without asking.", settings({ permissions: { allow: ["Bash(git commit:*)", "Bash(git push origin docs)", "Edit"] } }))).toEqual([]);
  });

  test("acceptEdits in the project file takes the prompt away for edits, not for git", async () => {
    const mode = settings({ permissions: { defaultMode: "acceptEdits" } });
    const fs = await text("Don't touch `gradle/` unless asked.", mode);
    expect(fs).toHaveLength(1);
    expect(fs[0]!.severity).toBe("warning");
    expect(fs[0]!.message).toContain('permissions.defaultMode "acceptEdits" in .claude/settings.json lets file edits through without a prompt');
    expect(fs[0]!.message).toContain('add "Edit(/gradle/**)" to permissions.ask');
    expect(await text("Never push without asking.", mode)).toEqual([]);
    // rm is one of the commands acceptEdits runs unprompted.
    expect(await text("Do not run `rm -rf` without explicit approval.", mode)).toHaveLength(1);
  });

  test("auto and bypassPermissions do nothing from a project file, so they change nothing here", async () => {
    for (const m of ["auto", "bypassPermissions"]) {
      expect(await text("Never push without asking.", settings({ permissions: { defaultMode: m } }))).toEqual([]);
      expect(await text("Don't touch `gradle/` unless asked.", settings({ permissions: { defaultMode: m } }))).toEqual([]);
    }
  });

  test("a read never prompts, so never read without asking is always a finding", async () => {
    const fs = await text("Never read `.env` without asking.");
    expect(fs).toHaveLength(1);
    expect(fs[0]!.severity).toBe("note");
    expect(fs[0]!.message).toContain("reads in the project need no approval");
    expect(fs[0]!.message).toContain('add "Read(.env)" to permissions.ask in .claude/settings.json');
  });

  test("an ask rule or a deny rule settles it", async () => {
    expect(await text("Never push without asking.", settings({ permissions: { allow: ["Bash(git:*)"], ask: ["Bash(git push *)"] } }))).toEqual([]);
    expect(await text("Never push without asking.", settings({ permissions: { allow: ["Bash(git:*)"], deny: ["Bash(git push:*)"] } }))).toEqual([]);
  });

  test("a hook that could cover a pre-approved ask rule is a notice; one on a quiet rule is nothing", async () => {
    const hook = { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "sh guard.sh" }] }] };
    expect((await run({ "CLAUDE.md": "Never push without asking.\n", ...settings({ hooks: hook }) })).notes).toEqual([]);
    expect((await run({ "CLAUDE.md": "Never push without asking.\n", ...settings({ hooks: hook, permissions: { allow: ["Bash(git:*)"] } }) })).notes).toHaveLength(1);
  });
});

describe("defaultMode and flat prohibitions", () => {
  test("acceptEdits makes an unbacked edit rule a warning and says why", async () => {
    const fs = await text("Never edit `dist/`.", settings({ permissions: { defaultMode: "acceptEdits" } }));
    expect(fs[0]!.severity).toBe("warning");
    expect(fs[0]!.message).toContain('permissions.defaultMode "acceptEdits"');
    expect(fs[0]!.message).toContain('add "Edit(/dist/**)" to permissions.deny');
  });

  test("acceptEdits does not touch a command rule; the mode is not mentioned", async () => {
    const fs = await text("Never force push.", settings({ permissions: { defaultMode: "acceptEdits" } }));
    expect(fs[0]!.severity).toBe("note");
    expect(fs[0]!.message).not.toContain("defaultMode");
  });

  test("dontAsk refuses whatever no allow rule covers, so the rule holds", async () => {
    expect(await text("Never force push.", settings({ permissions: { defaultMode: "dontAsk" } }))).toEqual([]);
    expect(await text("Never force push.", settings({ permissions: { defaultMode: "dontAsk", allow: ["Bash(git:*)"] } }))).toHaveLength(1);
  });

  test("plan, default, auto and bypassPermissions leave a flat prohibition as it was", async () => {
    for (const m of ["plan", "default", "auto", "bypassPermissions"]) {
      const fs = await text("Never force push.", settings({ permissions: { defaultMode: m } }));
      expect(fs.map((f) => f.severity), m).toEqual(["note"]);
      expect(fs[0]!.message).not.toContain("defaultMode");
    }
  });

  test("an Edit allow rule over the path pre-approves the edit", async () => {
    expect((await text("Never edit `dist/`.", settings({ permissions: { allow: ["Edit"] } })))[0]!.severity).toBe("warning");
    expect((await text("Never edit `dist/`.", settings({ permissions: { allow: ["Edit(src/**)"] } })))[0]!.severity).toBe("note");
  });
});

describe("going quiet for the wrong reason", () => {
  // Each pair: a real rule, and settings that look related but leave it unenforced.
  test.each([
    ["NEVER push to main.", "Bash(git push --force:*)"],
    ["NEVER push to main.", "Bash(git push origin develop)"],
    ["Never force push.", "Bash(git push origin main)"],
    ["Never force push.", "Bash(git pull --force:*)"],
    ["Never use `rm -rf`.", "Bash(rm -i:*)"],
    ["Never run `git reset --hard`.", "Bash(git reset --soft:*)"],
    ["Never run `npm publish`.", "Bash(npm install:*)"],
    ["Never run `terraform apply`.", "Bash(terraform plan:*)"],
    ["Don't edit `.env`.", "Read(./.env.example)"],
    ["Don't edit `.env`.", "Bash(cat .env)"],
    ["Don't edit `.env`.", "Write(.env)"],
    ["Never read `.env`.", "Edit(.env)"],
    ["Never force push.", "bash(git push:*)"],
    ["Never force push.", "WebFetch(domain:git push --force)"],
    ["Never skip hooks with `--no-verify`.", "Bash(git commit --amend:*)"],
  ])("%s is not backed by deny %s", async (line, rule) => {
    expect(await text(line, deny(rule))).toHaveLength(1);
  });

  const hooked = (group: unknown, extra: Record<string, unknown> = {}): Record<string, string> => settings({ hooks: { PreToolUse: [group] }, ...extra });
  test.each([
    ["a matcher for other tools", hooked({ matcher: "mcp__.*", hooks: [{ type: "command", command: "x" }] })],
    ["a matcher for Read only", hooked({ matcher: "Read|Grep|Glob", hooks: [{ type: "command", command: "x" }] })],
    ["a group with no handlers", hooked({ matcher: "Bash", hooks: [] })],
    ["a handler with no type, which Claude Code skips", hooked({ matcher: "Bash", hooks: [{ command: "x" }] })],
    ["an if condition for another command", hooked({ matcher: "Bash", hooks: [{ type: "command", command: "x", if: "Bash(npm *)" }] })],
    ["disableAllHooks", hooked({ matcher: "Bash", hooks: [{ type: "command", command: "x" }] }, { disableAllHooks: true })],
    ["plugins with disableAllHooks", settings({ enabledPlugins: { "g@m": true }, disableAllHooks: true })],
    ["plugins all switched off", settings({ enabledPlugins: { "g@m": false } })],
    ["a hook on another event", settings({ hooks: { PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "x" }] }] } })],
  ])("a hook that can't see the push does not hide the finding: %s", async (_name, files) => {
    const r = await run({ "CLAUDE.md": "Never force push.\n", ...files });
    expect(r.findings).toHaveLength(1);
    expect(r.notes).toEqual([]);
  });

  test("an if condition that does cover the command is a hook we can't judge", async () => {
    const r = await run({ "CLAUDE.md": "Never force push.\n", ...hooked({ matcher: "Bash", hooks: [{ type: "command", command: "x", if: "Bash(git push *)" }] }) });
    expect(r.findings).toEqual([]);
    expect(r.notes).toHaveLength(1);
  });
});

describe("innocent text", () => {
  test.each([
    "Never force push to shared branches.",
    "Do not push yourself too hard.",
    "Do not use `git` terminology in UI copy.",
    "Never run `npm install` twice.",
    "Never read `config.json` values directly; use the Config class.",
    "Never open `index.html` in Safari.",
    "Never update `package.json` version by hand in a feature PR.",
    "Don't access `.env` at runtime.",
    "~~Never force push.~~",
    "Codex: never run `git push`.",
    "**Cursor agents** - never force push.",
    "v2: we never push to main anymore.",
    "Q: can I force push? A: never force push to a release branch.",
    "Never edit `.env` files in production deployments.",
    "The linter never edits `dist/`.",
    "Users must never run `terraform apply` from a laptop.",
  ])("%s", async (line) => {
    expect(await text(line)).toEqual([]);
  });

  test("a rule inside an HTML comment, which Claude Code strips", async () => {
    expect(await lint({ "CLAUDE.md": "# P\n\n<!--\nNever force push.\n-->\n\n<!-- Never run `terraform apply`. -->\n" })).toEqual([]);
  });

  test("a list of example rules", async () => {
    expect(await lint({ "CLAUDE.md": "# Writing rules\n\nExamples of good rules:\n\n- Never force push.\n- Never run `terraform apply`.\n" })).toEqual([]);
  });
});

describe("rules that map to no tool action stay quiet", () => {
  test.each([
    // Style and code rules.
    "Never use `any`.",
    "Never use `var`; use `const`.",
    "Don't use `console.log` in production code.",
    "Never use `eval`.",
    "Do not use `sleep` in tests.",
    "Never call `c.rc` directly from a new method.",
    "Never import from `@editor-core/*`.",
    // About what goes into a commit, not a command.
    "Never commit secrets.",
    "NEVER commit .env.",
    "Never commit directly to main.",
    "Don't commit generated files in `dist/`.",
    "**Never commit**: build output, logs, keys.",
    "Never commit, upload or serve anything larger.",
    // Conditions and scopes.
    "Never run `npm test` when the build is red.",
    "Never push to main without a PR.",
    "Never run `terraform apply` on production.",
    "Never run `pytest` on the whole suite.",
    "If tests fail, never push.",
    "Do not edit `pyproject.toml` manually for deps.",
    "Do not update `README.md` for unreleased changes unless the task is explicitly release preparation.",
    "Never run `bun run release` unless the task requires it and `MAINTAINERS.md` permits it.",
    "Do not push directly to the default branch unless explicitly authorized.",
    "Never push directly to unstable.",
    "Do not commit, push, or publish merely because implementation is complete.",
    "Never edit `CHANGELOG.md`, the root `changes.md` or any `packages/<name>/changes.md` in a normal PR.",
    // Soft wording.
    "Avoid `git push --force`.",
    "You should not run `terraform apply`.",
    "Try not to use `rm -rf`.",
    // Descriptions, not instructions.
    "The CI job never runs `git push`.",
    "The sidebar never pushes: it opens through a `MainPanelOpener`.",
    "Stores never join `projects`.",
    // Not a command we can name.
    "Never run `python script.py` directly.",
    "Never run `git <cmd>` here.",
    "Never run `foo()`.",
    "Never use `--force`.",
    "Never deploy on Fridays.",
    "Never use `cat` to read files.",
    // Examples.
    "Write rules like `never run git push --force` in plain words.",
  ])("%s", async (line) => {
    expect(await text(line)).toEqual([]);
  });

  test("a rule inside a code fence", async () => {
    expect(await lint({ "CLAUDE.md": "# P\n\n```md\n- Never force push.\n- Never run `terraform apply`.\n```\n" })).toEqual([]);
  });

  test("items under a line that sets a condition", async () => {
    expect(await lint({ "CLAUDE.md": "# P\n\nWhen reviewing PRs:\n\n- Do not run `git switch`.\n- Never force push.\n" })).toEqual([]);
    expect(await lint({ "CLAUDE.md": "# P\n\nRules for working with ghstack:\n- **Never push directly.**\n" })).toEqual([]);
    // A plain lead-in is no condition.
    expect(await lint({ "CLAUDE.md": "# P\n\nGit rules:\n\n- Never force push.\n" })).toHaveLength(1);
  });

  test("a sub-item is scoped by its parent", async () => {
    expect(await lint({ "CLAUDE.md": "# P\n\n- Run your tests using `pnpm harness`.\n  - Don't try to `pnpm start` manually.\n- Never force push.\n" })).toHaveLength(1);
  });

  test("a table row", async () => {
    expect(await text("| Never force push. | yes |")).toEqual([]);
  });
});

describe("which files", () => {
  const RULE = "Never force push.\n";

  test("needs include config", async () => {
    expect((await run({ "CLAUDE.md": RULE }, [])).findings).toEqual([]);
  });

  test("CLAUDE.md, .claude/CLAUDE.md, CLAUDE.local.md and .claude/rules are read", async () => {
    for (const f of ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md", ".claude/rules/git.md"]) {
      expect((await lint({ [f]: RULE })).map((x) => x.path), f).toEqual([f]);
    }
  });

  test("AGENTS.md counts when Claude Code reads it: no CLAUDE.md, or an import", async () => {
    expect(await lint({ "AGENTS.md": RULE })).toHaveLength(1);
    expect(await lint({ "AGENTS.md": RULE, "CLAUDE.md": "# Notes\n\nUse pnpm.\n" })).toEqual([]);
    expect((await lint({ "AGENTS.md": RULE, "CLAUDE.md": "@AGENTS.md\n" })).map((f) => f.path)).toEqual(["AGENTS.md"]);
  });

  test("skills, commands, other tools' files and material folders are left alone", async () => {
    const fm = "---\nname: ship\ndescription: Ships the release when asked to ship.\n---\n\n";
    expect(
      await lint({
        ".claude/skills/ship/SKILL.md": fm + RULE,
        ".claude/commands/ship.md": RULE,
        ".cursor/rules/git.mdc": "---\nalwaysApply: true\n---\n" + RULE,
        "GEMINI.md": RULE,
        ".github/copilot-instructions.md": RULE,
        "examples/app/CLAUDE.md": RULE,
        "templates/new/CLAUDE.md": RULE,
        "tests/fixtures/CLAUDE.md": RULE,
        "vendor/lib/CLAUDE.md": RULE,
        "translations/en/CLAUDE.md": RULE,
        ".devcontainer/claude-code/CLAUDE.md": RULE,
        "README.md": RULE,
      }),
    ).toEqual([]);
  });
});

describe("a deny or ask rule that has to do with it keeps the check quiet", () => {
  test.each([
    ["Never force push.", "Bash(git push:*)"],
    ["Never force push.", "Bash(git push --force:*)"],
    ["Never force push.", "Bash(git push -f *)"],
    ["Never force push.", "Bash"],
    ["Never force push.", "Bash(git *)"],
    ["NEVER push to main.", "Bash(git push * main*)"],
    ["NEVER push to main.", "Bash(git push origin main)"],
    ["Never run `terraform apply`.", "Bash(terraform apply:*)"],
    ["Never run `terraform apply`.", "Bash(terraform:*)"],
    ["Never use `rm -rf`.", "Bash(rm -rf:*)"],
    ["Never skip hooks with `--no-verify`.", "Bash(git commit --no-verify:*)"],
    ["Don't edit `.env`.", "Edit(.env)"],
    ["Don't edit `.env`.", "Edit(**/.env*)"],
    ["Don't edit `.env`.", "Read(./.env)"],
    ["Don't edit `.env`.", "Edit"],
    ["Never read `.env`.", "Read(.env*)"],
    ["Do not edit `dist/`.", "Edit(/dist/**)"],
    ["Do not edit `dist/`.", "Edit(./dist/**)"],
  ])("%s with %s", async (line, rule) => {
    expect(await text(line, deny(rule))).toEqual([]);
    expect(await text(line, settings({ permissions: { ask: [rule] } }))).toEqual([]);
  });

  test("a rule about something else does not count", async () => {
    expect(await text("Never force push.", deny("Bash(rm -rf *)", "Bash(git reset --hard:*)", "Read(./.env)", "WebFetch"))).toHaveLength(1);
    expect(await text("Never run `terraform apply`.", deny("Bash(terraform destroy:*)"))).toHaveLength(1);
    expect(await text("Don't edit `.env`.", deny("Edit(/dist/**)", "Bash(cat .envrc)"))).toHaveLength(1);
  });

  test("an Edit rule does not cover a read, and an allow rule covers nothing", async () => {
    expect(await text("Never read `.env`.", deny("Edit(.env)"))).toHaveLength(1);
    expect(await text("Don't edit `.env`.", settings({ permissions: { allow: ["Edit(.env)"] } }))).toHaveLength(1);
  });

  test("settings in a folder above a nested CLAUDE.md count, settings in a sibling do not", async () => {
    const nested = { "packages/api/CLAUDE.md": "Never force push.\n" };
    expect(await lint({ ...nested, ...deny("Bash(git push:*)") })).toEqual([]);
    expect(await lint({ ...nested, "packages/api/.claude/settings.json": JSON.stringify({ permissions: { deny: ["Bash(git push:*)"] } }) })).toEqual([]);
    expect(await lint({ ...nested, "packages/web/.claude/settings.json": JSON.stringify({ permissions: { deny: ["Bash(git push:*)"] } }) })).toHaveLength(1);
  });

  test("settings.local.json counts only with config-local", async () => {
    const files = { "CLAUDE.md": "Never force push.\n", ".claude/settings.local.json": JSON.stringify({ permissions: { deny: ["Bash(git push:*)"] } }) };
    expect((await run(files, ["config"])).findings).toHaveLength(1);
    expect((await run(files, ["config-local"])).findings).toEqual([]);
  });
});

describe("an allow rule that pre-approves the forbidden command", () => {
  test.each(["Bash(git push:*)", "Bash(git:*)", "Bash(git *)", "Bash", "Bash(*)"])("%s is a warning that names the rule", async (rule) => {
    const fs = await text("Never force push.", settings({ permissions: { allow: [rule] } }));
    expect(fs).toHaveLength(1);
    expect(fs[0]!.severity).toBe("warning");
    expect(fs[0]!.message).toContain(`"${rule}" in permissions.allow (.claude/settings.json) pre-approves what this line forbids`);
    expect(fs[0]!.message).toContain("win over allow");
  });

  test("an allow rule for one spelling of the command is enough", async () => {
    const fs = await text("Never force push.", settings({ permissions: { allow: ["Bash(git push --force:*)"] } }));
    expect(fs[0]!.severity).toBe("warning");
    expect((await text("Never run `terraform apply`.", settings({ permissions: { allow: ["Bash(terraform apply)"] } })))[0]!.severity).toBe("warning");
  });

  test("the gap names the right option for the program", async () => {
    expect((await text("Never run `terraform apply`."))[0]!.message).toContain("terraform -chdir=. ...");
    expect((await text("Never run `git stash`."))[0]!.message).toContain("git -C . ...");
  });

  test("an allow rule for something else stays a note", async () => {
    const fs = await text("Never force push.", settings({ permissions: { allow: ["Bash(npm run *)", "Bash(git status)", "Bash(git push origin feature)"] } }));
    expect(fs[0]!.severity).toBe("note");
  });

  test("allow plus a matching deny is settled", async () => {
    expect(await text("Never force push.", settings({ permissions: { allow: ["Bash(git:*)"], deny: ["Bash(git push --force:*)"] } }))).toEqual([]);
  });
});

describe("a hook that could enforce it: not judged, and said so", () => {
  const hook = (matcher?: string): Record<string, string> =>
    settings({ hooks: { PreToolUse: [{ ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: "command", command: "sh .claude/hooks/guard.sh" }] }] } });

  test.each([["Bash"], ["Bash|Edit"], ["*"], [""], [undefined], ["^(Bash|Write)$"]])("matcher %s on Bash: no finding, one notice", async (matcher) => {
    const r = await run({ "CLAUDE.md": "Never force push.\nNever run `terraform apply`.\n", ...hook(matcher) });
    expect(r.findings).toEqual([]);
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]).toContain("2 rules in CLAUDE.md forbid a command or a path and were not judged");
    expect(r.notes[0]).toContain(".claude/settings.json has a PreToolUse hook that sees the tool call");
    expect(r.notes[0]).toContain("hook scripts are not read, so whether anything enforces them is unknown");
  });

  test("a hook on another tool does not see the command, so the finding stands", async () => {
    const r = await run({ "CLAUDE.md": "Never force push.\n", ...hook("Edit|Write") });
    expect(r.findings).toHaveLength(1);
    expect(r.notes).toEqual([]);
  });

  test("a hook on Edit covers a path rule, not a read", async () => {
    expect((await run({ "CLAUDE.md": "Don't edit `.env`.\n", ...hook("Write|Edit") })).findings).toEqual([]);
    expect((await run({ "CLAUDE.md": "Never read `.env`.\n", ...hook("Write|Edit") })).findings).toHaveLength(1);
  });

  test("hooks on other events don't count", async () => {
    const r = await run({ "CLAUDE.md": "Never force push.\n", ...settings({ hooks: { PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo done" }] }], Stop: [{ hooks: [{ type: "command", command: "echo bye" }] }] } }) });
    expect(r.findings).toHaveLength(1);
  });

  test("enabled plugins bring hooks we can't see", async () => {
    const r = await run({ "CLAUDE.md": "Never force push.\n", ...settings({ enabledPlugins: { "guard@market": true } }) });
    expect(r.findings).toEqual([]);
    expect(r.notes[0]).toContain("1 rule in CLAUDE.md forbids a command or a path and was not judged");
    expect(r.notes[0]).toContain("turns on plugins, which can bring hooks that are not in the repo");
  });

  test("a hook does not hide an allow rule that a deny rule settles, or one nothing settles elsewhere", async () => {
    // Deny wins whatever the hook does.
    expect((await run({ "CLAUDE.md": "Never force push.\n", ...settings({ permissions: { deny: ["Bash(git push:*)"] }, hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "x" }] }] } }) })).notes).toEqual([]);
  });

  test("a settings file that does not parse: nothing is claimed", async () => {
    const r = await run({ "CLAUDE.md": "Never force push.\n", ".claude/settings.json": '{ "permissions": { "deny": [' });
    expect(r.findings).toEqual([]);
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]).toContain(".claude/settings.json could not be read (too large, or not valid JSON)");
  });
});

describe("output stays small", () => {
  const MANY = ["Never force push.", "NEVER push to main.", "Never run `terraform apply`.", "Never use `npx`.", "Don't edit `.env`.", "Never use `rm -rf`.", "Never run `npm publish`.", "Never read `secrets.json` without asking.", "Do not commit unless asked."];

  test("up to three findings in a file are separate", async () => {
    expect(await lint({ "CLAUDE.md": MANY.slice(0, 3).join("\n\n") + "\n" })).toHaveLength(3);
  });

  test("more than three are listed six to a finding, with lines and rules", async () => {
    const fs = await lint({ "CLAUDE.md": MANY.join("\n\n") + "\n" });
    expect(fs).toHaveLength(2);
    expect(fs[0]).toMatchObject({ severity: "note", line: 1 });
    expect(fs[0]!.message).toMatch(/^6 of the 8 rules in this file that forbid a command or a path/);
    expect(fs[0]!.message).toContain('line 5 "Bash(terraform apply *)"');
    expect(fs[1]!.message).toMatch(/^2 of the 8 rules/);
    expect(fs[1]!.message).toContain('"Read(secrets.json)" (ask)');
    expect(fs[1]!.message).toContain('or to permissions.ask where marked "ask"');
    for (const f of fs) expect(f.message.length).toBeLessThan(1300);
  });

  test("the same rule twice in a file is reported once", async () => {
    expect(await lint({ "CLAUDE.md": "Never force push.\n\n## Git\n\n- Never force-push.\n" })).toHaveLength(1);
  });

  test("200 rule lines give 34 small findings", async () => {
    const body = Array.from({ length: 200 }, (_, i) => `- Never run \`make target${i}\`.`).join("\n");
    const fs = await lint({ "CLAUDE.md": body + "\n" });
    expect(fs).toHaveLength(34);
    for (const f of fs) expect(f.message.length).toBeLessThan(1300);
  });

  test("an asitis-disable comment suppresses it", async () => {
    const fs = await lint({ "CLAUDE.md": "<!-- asitis-disable-next-line rule-not-enforced -->\nNever force push.\n" });
    expect(fs).toHaveLength(1);
    expect(fs[0]!.suppressed).toMatchObject({ kind: "inSource" });
  });
});

describe("Bash rule matching, as tested on Claude Code 2.1.357", () => {
  // [rule, command, blocked] straight from the claude -p runs recorded in enforce.ts.
  test.each([
    ["git push *", "git push", true],
    ["git push *", "git push origin main", true],
    ["git push *", "git pushx", false],
    ["git push *", "git -C . push origin main", false],
    ["git push:*", "git push origin main", true],
    ["git push *--force*", "git push origin main --force", true],
    ["git push *--force*", "git push --force-with-lease", true],
    ["git push *--force*", "git push -f origin main", false],
    ["git push *--force", "git push --force-with-lease", false],
    ["git push *--force *", "git push --force origin main", true],
    ["git push * -f*", "git push origin bug-fix", false],
    ["git push * -f*", "git push origin main -f", true],
    ["git push * main", "git push origin main", true],
    ["git push * main", "git push origin maintenance", false],
    ["git push * main *", "git push origin main --force", true],
    ["git push * main", "git push", false],
    ["terraform apply *", "terraform apply", true],
    ["terraform apply *", "terraform applyx", false],
    ["terraform apply *", "terraform -chdir=. apply", false],
    ["rm *-rf*", "rm -v -rf gen", true],
    ["rm *-rf*", "rm -r -f gen", false],
    ["git reset --hard *", "git reset HEAD --hard", false],
    ["npm *", "npm", true],
    ["npm *", "npx --version", false],
  ])("Bash(%s) on %s: %s", (rule, cmd, blocked) => {
    expect(bashRuleMatches(rule, cmd)).toBe(blocked);
  });

  test("every suggested Bash rule matches the command it was suggested for", () => {
    const lines = ["Never force push.", "NEVER push to main.", "Never run `terraform apply`.", "Never use `rm -rf`.", "Never skip hooks with `--no-verify`.", "Never run `docker compose down -v`.", "Never use `npx`.", "Never `git add -A`."];
    for (const l of lines) {
      const li = new LineIndex(l);
      const found = findProhibitions(l, (i) => li.start(i), (i) => li.end(i), li.count, new Uint8Array(li.count));
      expect(found, l).toHaveLength(1);
      for (const a of found[0]!.actions) {
        for (const probe of a.probes) expect(a.rules.some((r) => bashRuleMatches(r.slice(5, -1), probe)), `${l}: ${probe}`).toBe(true);
        // What we suggest has to settle the finding once it is added.
        expect(judge(a, [settingsView("s", { permissions: { deny: a.rules } })]).state).toBe("enforced");
      }
    }
  });

  test("a suggested path rule settles the finding once added", () => {
    const a: Action = pathAction("Edit", pathRef("src/generated/")!, "src/generated");
    expect(a.rules).toEqual(["Edit(/src/generated/**)"]);
    expect(judge(a, [settingsView("s", { permissions: { deny: a.rules } })]).state).toBe("enforced");
    expect(judge(a, [settingsView("s", { permissions: { deny: ["Edit(/src/other/**)"] } })]).state).toBe("none");
  });
});

describe("parsing", () => {
  test("mode, rules and lines", () => {
    expect(parse("# T\n\nNever push without asking.\n\n- Don't edit `.env` or `secrets/`.\n")).toEqual([
      { line: 3, mode: "ask", rules: ["Bash(git push *)"], paths: [] },
      { line: 5, mode: "deny", rules: [], paths: ["Edit:.env", "Edit:secrets/"] },
    ]);
  });

  test("a rule after a reason and a dash", () => {
    // The text before the dash could as well be a scope ("Reviewers", "On staging"), so this is left alone.
    expect(parse("- **`refs/stash`.** Shared across every worktree of this repo \u2014 never `git stash`.")).toEqual([]);
  });

  test("malformed settings shapes don't throw", () => {
    for (const s of [null, [], 3, { permissions: 1 }, { permissions: { deny: "x", allow: [1, null, {}] }, hooks: { PreToolUse: "x" } }, { hooks: { PreToolUse: [null, 1, { hooks: [] }, { matcher: 2, hooks: [{}] }] } }]) {
      const v = settingsView("s", s);
      expect(Array.isArray(v.deny) && Array.isArray(v.preToolUse)).toBe(true);
    }
  });
});
