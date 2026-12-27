// Claude Code configuration that loads and does nothing (checks/claude-config.ts). Each rule has a
// case that must be flagged and the cases that must not, most of them taken from what Claude Code
// 2.1.355 did in the claude -p canary (23 December 2026).
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { toolNameProblem } from "../src/claude/names.js";
import { Deadline } from "../src/discover.js";
import type { Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { Sandbox } from "../src/paths.js";
import { lintProject, type Include } from "../src/project.js";
import { tempDir } from "./helpers.js";

const OURS = new Set(["claude-tool-name-unknown", "claude-hook-shape", "hook-script-missing", "hook-script-not-executable", "claude-settings-key-ignored", "claude-permission-rule-dead", "agent-skill-missing", "agent-name-duplicate", "hook-event-unknown"]);

let cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups) c();
  cleanups = [];
});

function folder(files: Record<string, string>, modes: Record<string, number> = {}): string {
  const { dir, cleanup } = tempDir("asitis-ccd-");
  cleanups.push(cleanup);
  for (const [rel, text] of Object.entries({ "CLAUDE.md": "# P\n", ...files })) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
    if (modes[rel] !== undefined) chmodSync(path.join(dir, rel), modes[rel]!);
  }
  return dir;
}

async function lint(dir: string, include: Include[] = ["config"]): Promise<Finding[]> {
  const sb = await Sandbox.create([dir]);
  const p = await lintProject(sb, { include, deadline: new Deadline(CAPS.callBudgetMs) });
  return p.findings().filter((f) => OURS.has(f.ruleId));
}

const J = (v: unknown): string => JSON.stringify(v, null, 2) + "\n";
const ids = (f: Finding[]): string[] => f.map((x) => `${x.ruleId}:${x.severity}`);
const agent = (fm: string): string => `---\nname: a\ndescription: An agent.\n${fm}\n---\nBody.\n`;
const skill = (fm: string): string => `---\nname: s\ndescription: Does s. Use when testing.\n${fm}\n---\nBody.\n`;
const hook = (event: string, group: Record<string, unknown>): unknown => ({ hooks: { [event]: [group] } });
const cmd = (command: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ type: "command", command, ...extra });
const settings = (v: unknown, more: Record<string, string> = {}): Record<string, string> => ({ ".claude/settings.json": J(v), ...more });

describe("toolNameProblem", () => {
  test("knows current tools, the Task alias, removed tools and wrong case", () => {
    expect(toolNameProblem("Edit")).toBeNull();
    expect(toolNameProblem("Task")).toBeNull();
    expect(toolNameProblem("propose_skills")).toBeNull();
    expect(toolNameProblem("mcp__github__search")).toBeNull();
    expect(toolNameProblem("Bash(git *)")).toBeNull(); // not a plain name: the caller splits it first
    expect(toolNameProblem("MultiEdit")).toEqual({ kind: "removed", instead: "Edit" });
    expect(toolNameProblem("bash")).toEqual({ kind: "case", right: "Bash" });
    expect(toolNameProblem("Search")).toEqual({ kind: "unknown" });
  });
});

describe("claude-tool-name-unknown in frontmatter", () => {
  test("a subagent with only wrong-case names gets no tools: warning", async () => {
    const f = await lint(folder({ ".claude/agents/a.md": agent("tools: read, bash") }), []);
    expect(ids(f)).toEqual(["claude-tool-name-unknown:warning"]);
    expect(f[0]!.message).toContain("gets no tools at all");
    expect(f[0]!.line).toBe(4);
  });

  test("a removed name next to working ones is a note", async () => {
    const f = await lint(folder({ ".claude/agents/a.md": agent("tools: Read, Grep, LS") }), []);
    expect(ids(f)).toEqual(["claude-tool-name-unknown:note"]);
    expect(f[0]!.message).toMatch(/"LS" is no longer a Claude Code tool/);
  });

  test("YAML list form, Task and MCP names pass", async () => {
    expect(await lint(folder({ ".claude/agents/a.md": agent("tools:\n  - Read\n  - Task\n  - Agent\n  - mcp__github__search_issues") }), [])).toEqual([]);
  });

  test("allowed-tools in lower case pre-approves nothing", async () => {
    const f = await lint(folder({ ".claude/skills/s/SKILL.md": skill("allowed-tools: bash read") }), []);
    expect(ids(f)).toEqual(["claude-tool-name-unknown:warning"]);
    expect(f[0]!.message).toContain("pre-approves nothing");
  });

  test("bare MCP tool names in allowed-tools are a note that names the mcp__ form", async () => {
    const f = await lint(folder({ ".claude/skills/s/SKILL.md": skill("allowed-tools: generate_image, Read") }), []);
    expect(ids(f)).toEqual(["claude-tool-name-unknown:note"]);
    expect(f[0]!.message).toContain("mcp__<server>__generate_image");
  });

  test("allowed-tools with patterns is read by tool name", async () => {
    expect(await lint(folder({ ".claude/skills/s/SKILL.md": skill("allowed-tools: Bash(git status *), Read, WebFetch(domain:example.com)") }), [])).toEqual([]);
  });

  test("skills outside Claude Code folders are not checked", async () => {
    const files = { ".devin/skills/s/SKILL.md": skill("allowed-tools: bash read write"), "skills/s/SKILL.md": skill("allowed-tools: shell") };
    expect(await lint(folder(files), [])).toEqual([]);
  });

  test("skills and agents of a Claude plugin are checked", async () => {
    const f = await lint(folder({ "plug/.claude-plugin/plugin.json": J({ name: "plug" }), "plug/skills/s/SKILL.md": skill("allowed-tools: bash"), "plug/agents/x.md": agent("tools: TodoRead") }), []);
    expect(f.map((x) => `${x.path}:${x.ruleId}:${x.severity}`).sort()).toEqual(["plug/agents/x.md:claude-tool-name-unknown:warning", "plug/skills/s/SKILL.md:claude-tool-name-unknown:warning"]);
  });

  test("commands and disallowed-tools are checked too", async () => {
    const f = await lint(folder({ ".claude/commands/c.md": "---\ndescription: c\ndisallowed-tools: webfetch\n---\nDo c.\n" }), []);
    expect(ids(f)).toEqual(["claude-tool-name-unknown:warning"]);
    expect(f[0]!.message).toContain("blocks nothing");
  });
});

describe("hook matchers", () => {
  test("a matcher of only a removed or wrong-case name never fires: warning", async () => {
    const f = await lint(folder(settings(hook("PostToolUse", { matcher: "MultiEdit", hooks: [cmd("true")] }))));
    expect(ids(f)).toEqual(["claude-tool-name-unknown:warning"]);
    expect(f[0]!.message).toContain("this hook never runs");
  });

  test("a removed name inside a working alternation is a note", async () => {
    const f = await lint(folder(settings(hook("PreToolUse", { matcher: "Edit|MultiEdit|Write", hooks: [cmd("true")] }))));
    expect(ids(f)).toEqual(["claude-tool-name-unknown:note"]);
  });

  test("a bare MCP server name matches nothing", async () => {
    const f = await lint(folder(settings(hook("PreToolUse", { matcher: "mcp__memory", hooks: [cmd("true")] }))));
    expect(ids(f)).toEqual(["claude-tool-name-unknown:warning"]);
    expect(f[0]!.message).toContain("mcp__memory__.*");
  });

  test("regexes, wildcards, MCP patterns and non-tool events pass", async () => {
    const v = { hooks: {
      PreToolUse: [{ matcher: "mcp__memory__.*", hooks: [cmd("true")] }, { matcher: "^Notebook", hooks: [cmd("true")] }, { matcher: "*", hooks: [cmd("true")] }, { matcher: "Edit, Write", hooks: [cmd("true")] }, { matcher: "^(Edit|Write)$", hooks: [cmd("true")] }],
      SessionStart: [{ matcher: "startup", hooks: [cmd("true")] }],
      SubagentStart: [{ matcher: "code-reviewer", hooks: [cmd("true")] }],
    } };
    expect(await lint(folder(settings(v)))).toEqual([]);
  });

  test("a regex alternation of plain names is still checked", async () => {
    const f = await lint(folder(settings(hook("PreToolUse", { matcher: "^(LS|KillBash)$", hooks: [cmd("true")] }))));
    expect(ids(f)).toEqual(["claude-tool-name-unknown:warning"]);
  });

  test("a wrong-case tool in a handler's if field", async () => {
    const f = await lint(folder(settings(hook("PreToolUse", { matcher: "Bash", hooks: [cmd("true", { if: "bash(git *)" })] }))));
    expect(ids(f)).toEqual(["claude-tool-name-unknown:warning"]);
  });
});

describe("claude-hook-shape and hook-event-unknown", () => {
  test("the old flat shape stops the whole file loading: error", async () => {
    const v = { hooks: { PreToolUse: [{ command: ".claude/hooks/pre.sh", toolFilter: ["Write"] }] } };
    const f = await lint(folder(settings(v, { ".claude/hooks/pre.sh": "#!/bin/sh\n" }), { ".claude/hooks/pre.sh": 0o755 }));
    expect(ids(f)).toEqual(["claude-hook-shape:error"]);
    expect(f[0]!.message).toContain("loads nothing from this file");
  });

  test("an event given as an object, a non-string matcher and a handler with no type: warnings", async () => {
    const v = { hooks: { SessionStart: { command: "true" }, PostToolUse: [{ matcher: { type: "always" }, hooks: [cmd("true")] }, { matcher: "Read", hooks: [{ command: "true" }] }] } };
    const f = await lint(folder(settings(v)));
    expect(ids(f).sort()).toEqual(["claude-hook-shape:warning", "claude-hook-shape:warning", "claude-hook-shape:warning"]);
  });

  test("an unknown event, with a suggestion", async () => {
    const f = await lint(folder(settings({ hooks: { PreToolUser: [{ hooks: [cmd("true")] }], preCompact: [{ hooks: [cmd("true")] }] } })));
    expect(ids(f)).toEqual(["hook-event-unknown:warning", "hook-event-unknown:warning"]);
    expect(f[0]!.message).toContain("did you mean PreToolUse?");
    expect(f[1]!.message).toContain("did you mean PreCompact?");
  });

  test("an unknown event in subagent frontmatter", async () => {
    const f = await lint(folder({ ".claude/agents/a.md": agent("hooks:\n  BeforeTool:\n    - hooks:\n        - type: command\n          command: echo hi") }), []);
    expect(ids(f)).toEqual(["hook-event-unknown:warning"]);
  });

  test("another tool's hooks block in agent frontmatter (pre/post scripts) is left alone", async () => {
    const fm = "hooks:\n  pre: |\n    echo start\n  post:\n    - \"git status\"\n  pre_execution: echo x";
    expect(await lint(folder({ ".claude/agents/a.md": agent(fm) }), [])).toEqual([]);
  });

  test("every documented event and an empty hooks object pass", async () => {
    const all = ["SessionStart", "Setup", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop", "SessionEnd", "Notification", "PreCompact", "MessageDisplay", "FileChanged"];
    expect(await lint(folder(settings({ hooks: Object.fromEntries(all.map((e) => [e, [{ hooks: [cmd("true")] }]])) })))).toEqual([]);
    expect(await lint(folder(settings({ hooks: {} })))).toEqual([]);
  });
});

describe("hook-script-missing and hook-script-not-executable", () => {
  const one = (command: string, extra: Record<string, unknown> = {}): unknown => hook("PostToolUse", { matcher: "Edit", hooks: [cmd(command, extra)] });

  test("a project-dir script that is not there", async () => {
    const f = await lint(folder(settings(one('"$CLAUDE_PROJECT_DIR"/.claude/hooks/fmt.sh'))));
    expect(ids(f)).toEqual(["hook-script-missing:warning"]);
  });

  test("with onFailure block it is an error", async () => {
    const f = await lint(folder(settings(one("python3 .claude/hooks/guard.py", { onFailure: "block" }))));
    expect(ids(f)).toEqual(["hook-script-missing:error"]);
  });

  test("present scripts, interpreters, guards, PATH commands and absolute paths pass", async () => {
    const v = { hooks: { PostToolUse: [{ matcher: "Edit", hooks: [
      cmd('"$CLAUDE_PROJECT_DIR"/.claude/hooks/ok.sh'),
      cmd("bash .claude/hooks/plain.sh"),
      cmd("[ -x .claude/hooks/maybe.sh ] && .claude/hooks/maybe.sh"),
      cmd("npx prettier --write ."),
      cmd("/usr/local/bin/fmt.sh"),
      cmd("~/.claude/hooks/mine.sh"),
      cmd("cd tools && ./run.sh"),
      cmd("node", { args: ["${CLAUDE_PROJECT_DIR}/.claude/hooks/plain.js"] }),
      cmd("node dist/hooks/built.js"),
    ] }] } };
    const files = settings(v, { ".claude/hooks/ok.sh": "#!/bin/sh\n", ".claude/hooks/plain.sh": "echo\n", ".claude/hooks/plain.js": "1\n" });
    expect(await lint(folder(files, { ".claude/hooks/ok.sh": 0o755, ".claude/hooks/plain.sh": 0o644 }))).toEqual([]);
  });

  test.skipIf(process.platform === "win32")("a script run directly without the execute bit", async () => {
    const f = await lint(folder(settings(one(".claude/hooks/fmt.sh"), { ".claude/hooks/fmt.sh": "#!/bin/sh\n" }), { ".claude/hooks/fmt.sh": 0o644 }));
    expect(ids(f)).toEqual(["hook-script-not-executable:warning"]);
    expect(f[0]!.message).toContain("bash .claude/hooks/fmt.sh");
  });

  test("a plugin hook resolves ${CLAUDE_PLUGIN_ROOT} to the plugin folder", async () => {
    const hooks = (s: string): string => J(hook("PostToolUse", { matcher: "Write", hooks: [cmd(`\${CLAUDE_PLUGIN_ROOT}/scripts/${s}`)] }));
    const files = { "p/.claude-plugin/plugin.json": J({ name: "p" }), "p/hooks/hooks.json": hooks("gone.sh"), "q/.claude-plugin/plugin.json": J({ name: "q" }), "q/hooks/hooks.json": hooks("here.sh"), "q/scripts/here.sh": "#!/bin/sh\n" };
    const f = await lint(folder(files, { "q/scripts/here.sh": 0o755 }));
    expect(f.map((x) => `${x.path}:${x.ruleId}`)).toEqual(["p/hooks/hooks.json:hook-script-missing"]);
  });

  test("a hooks.json outside a plugin is not read", async () => {
    expect(await lint(folder({ "app/hooks/hooks.json": J({ hooks: { Nope: [] } }) }))).toEqual([]);
  });
});

describe("claude-settings-key-ignored", () => {
  test("mcpServers is a warning, unknown keys are notes, wrong case is a warning", async () => {
    const f = await lint(folder(settings({ mcpServers: { x: { command: "x" } }, buildCommand: "make", enableAllProjectMCPServers: true })));
    expect(ids(f)).toEqual(["claude-settings-key-ignored:warning", "claude-settings-key-ignored:note", "claude-settings-key-ignored:warning"]);
    expect(f[2]!.message).toContain("write enableAllProjectMcpServers");
  });

  test("includeCoAuthoredBy is a note alone and a warning next to attribution.commit", async () => {
    expect(ids(await lint(folder(settings({ includeCoAuthoredBy: false }))))).toEqual(["claude-settings-key-ignored:note"]);
    expect(ids(await lint(folder(settings({ includeCoAuthoredBy: false, attribution: { commit: "" } }))))).toEqual(["claude-settings-key-ignored:warning"]);
  });

  test("keys for user, managed or global config do nothing in a project file", async () => {
    const f = await lint(folder(settings({ autoConnectIde: true, allowManagedHooksOnly: true })));
    expect(ids(f)).toEqual(["claude-settings-key-ignored:note", "claude-settings-key-ignored:note"]);
  });

  test("documented keys pass, and a user-local key passes in settings.local.json", async () => {
    const v = { $schema: "https://json.schemastore.org/claude-code-settings.json", permissions: { allow: ["Read"] }, env: { A: "1" }, model: "opus", attribution: { commit: "" }, enabledPlugins: {}, statusLine: { type: "command", command: "echo" } };
    expect(await lint(folder(settings(v)))).toEqual([]);
    expect(await lint(folder({ ".claude/settings.local.json": J({ skipDangerousModePermissionPrompt: false }) }), ["config-local"])).toEqual([]);
  });

  test("a nested project's settings are read too", async () => {
    expect(ids(await lint(folder({ "apps/web/.claude/settings.json": J({ projectInfo: {} }) })))).toEqual(["claude-settings-key-ignored:note"]);
  });

  test("nothing is read without include config", async () => {
    expect(await lint(folder(settings({ mcpServers: {}, hooks: { Nope: [] } })), [])).toEqual([]);
  });
});

describe("claude-permission-rule-dead", () => {
  test("mcp__server__:* matches nothing, a server glob in allow is skipped, text after ) is malformed", async () => {
    const f = await lint(folder(settings({ permissions: { allow: ["mcp__flow__:*", "mcp__*", "Bash(ls) x"] } })));
    expect(ids(f)).toEqual(["claude-permission-rule-dead:warning", "claude-permission-rule-dead:warning", "claude-permission-rule-dead:warning"]);
    expect(f[0]!.message).toContain("mcp__flow__*");
  });

  test("Write, Grep and Glob path rules never match; Edit and Read ones do", async () => {
    const f = await lint(folder(settings({ permissions: { allow: ["Write(src/**)", "Edit(src/**)", "Write", "Write(*)"], deny: ["Grep(.env)", "Read(.env)"] } })));
    expect(ids(f)).toEqual(["claude-permission-rule-dead:warning", "claude-permission-rule-dead:warning"]);
    expect(f[1]!.message).toContain("does not block anything");
  });

  test("a wrong-case tool in a rule goes to claude-tool-name-unknown", async () => {
    expect(ids(await lint(folder(settings({ permissions: { allow: ["bash(npm test)"] } }))))).toEqual(["claude-tool-name-unknown:warning"]);
  });

  test("valid MCP, Bash, WebFetch, Agent and deny-side globs pass", async () => {
    const v = { permissions: { allow: ["mcp__github", "mcp__github__*", "mcp__github__get_issue", "Bash(npm run test:*)", "Bash(echo (hi))", "WebFetch(domain:example.com)", "Task(Explore)", "Agent(Explore)", "Skill(deploy *)"], deny: ["mcp__*"], ask: [] } };
    expect(await lint(folder(settings(v)))).toEqual([]);
  });
});

// What each rule let through, and what its replacement stopped: claude -p on 2.1.357, 27 December 2026.
describe("claude-permission-rule-dead: patterns that miss (0.4.19)", () => {
  const rules = async (permissions: Record<string, string[]>, more: Record<string, string> = {}): Promise<Finding[]> => lint(folder(settings({ permissions }, more)));

  test("an earlier * with :* at the end is plain text", async () => {
    const f = await rules({ deny: ["Bash(git push * main:*)"], ask: ["Bash(npm publish * beta:*)"], allow: ["Bash(.nox/*/bin/pytest:*)"] });
    expect(ids(f)).toEqual(Array(3).fill("claude-permission-rule-dead:warning"));
    const by = (s: string): string => f.find((x) => x.message.startsWith(`"${s}`))!.message;
    for (const x of f) {
      expect(x.message).toContain("matches only a command with a real * in that place");
      expect(x.message).not.toMatch(/nothing|never/);
    }
    expect(by("Bash(git push")).toContain('Write "Bash(git push * main*)"');
    // A replacement for an allow rule would approve more than the file does today.
    expect(by("Bash(.nox").match(/Bash\(/g)).toHaveLength(1);
  });

  // Bash(git push * main *) let "git push origin main" run and Bash(git push * main*) refused it: a
  // trailing " *" matches the bare command only when it is the one wildcard in the rule.
  test("with a star left earlier in the rule, the any-arguments reading has no space before its last *", async () => {
    const [f] = await rules({ deny: ["Bash(git push * main :*)"] });
    expect(f!.message).toContain('if you meant any arguments, "Bash(git push * main*)"');
  });

  test("a colon after a space can be read two ways, and both are given; a doubled wildcard gets none", async () => {
    const f = await rules({ deny: ["Bash(git push * :*)", "Bash(npm run *:*)"], allow: ["Bash(sudo * :*)"] });
    const deny = f.filter((x) => !x.message.startsWith('"Bash(sudo'));
    expect(deny[0]!.message).toContain('If the colon is meant, write "Bash(git push * :**)"; if you meant any arguments, "Bash(git push *)"');
    expect(deny[1]!.message).toContain("use * on its own");
    expect(f.find((x) => x.message.startsWith('"Bash(sudo'))!.message.match(/Bash\(/g)).toHaveLength(1);
  });

  test("a star in quotes in allow is a command someone approved, and works", async () => {
    expect(await rules({ allow: ['Bash(python3 -c "print(2*3)":*)', "Bash(psql -c 'select * from t':*)"] })).toEqual([]);
    expect(ids(await rules({ allow: ['Bash(grep "a*b" src/*:*)'] }))).toEqual(["claude-permission-rule-dead:warning"]);
    expect(ids(await rules({ deny: ['Bash(python3 -c "print(2*3)":*)'] }))).toEqual(["claude-permission-rule-dead:warning"]);
  });

  test("a password in the command is not repeated in the message", async () => {
    const f = await rules({ deny: ["Bash(PGPASSWORD=Tr0ub4dor-9x psql * drop:*)"] });
    expect(ids(f)).toEqual(["claude-permission-rule-dead:warning"]);
    expect(f[0]!.message).not.toContain("Tr0ub4dor");
    expect(f[0]!.message).toContain("use * on its own");
  });

  test(":* rules that do work pass", async () => {
    expect(await rules({ deny: ["Bash(git push * :**)", "Bash(git push * main*)", "Bash(git push:*)", "Bash(rm \\*:*)"], allow: ["Bash(cd web && yarn:*)", "Bash(npm run test:* --watch)", "Bash(*)", "Bash(:*)"] })).toEqual([]);
  });

  test("one leading slash in deny or ask covers the project's folder, not the system one", async () => {
    const f = await rules({ deny: ["Read(/etc/**)"], ask: ["Edit(/usr/local/**)"] });
    expect(ids(f)).toEqual(Array(2).fill("claude-permission-rule-dead:warning"));
    const etc = f.find((x) => x.message.includes("etc"))!.message;
    expect(etc).toContain("covers etc inside this project, not the system folder /etc");
    expect(etc).toContain('add "Read(//etc/**)"');
    expect(etc).not.toMatch(/nothing|never/);
    expect(f.find((x) => x.message.includes("usr"))!.message).toContain('To be asked about the system folder, add "Edit(//usr/local/**)"');
  });

  test("in allow the same rule works once the folder exists, so it passes", async () => {
    expect(await rules({ allow: ["Edit(/tmp/**)", "Read(/tmp/**)", "Edit(/etc/**)", "Edit(/usr/**)", "Read(/home/**)"] })).toEqual([]);
  });

  test("project folders, a project's own etc or tmp, and // or ~ paths pass", async () => {
    expect(await rules({ deny: ["Read(/dist/**)", "Edit(/docs/api/**)", "Read(/tmp/**)", "Read(//etc/**)", "Read(~/.ssh/**)", "Read(/etcetera/**)", "Read(etc/**)"], allow: ["Edit(/src/**)"] })).toEqual([]);
    expect(await rules({ deny: ["Read(/etc/**)"], ask: ["Edit(/usr/**)"] }, { "etc/app.conf": "x\n", "usr/a": "x\n" })).toEqual([]);
  });

  test("a nested settings file is checked against its own folder", async () => {
    const f = await lint(folder({ "web/.claude/settings.json": J({ permissions: { deny: ["Read(/etc/**)"] } }), "etc/app.conf": "x\n" }));
    expect(ids(f)).toEqual(["claude-permission-rule-dead:warning"]);
    expect(await lint(folder({ "web/.claude/settings.json": J({ permissions: { deny: ["Read(/etc/**)"] } }), "web/etc/app.conf": "x\n" }))).toEqual([]);
  });

  test("$CLAUDE_PROJECT_DIR and $HOME are not expanded", async () => {
    const f = await rules({ allow: ["Read($CLAUDE_PROJECT_DIR/**)", "Write(${CLAUDE_PROJECT_DIR}/out/**)"], deny: ["Read($HOME/.ssh/**)"] });
    expect(ids(f)).toEqual(Array(3).fill("claude-permission-rule-dead:warning"));
    // Only the deny rule gets a replacement to paste.
    expect(f.flatMap((x) => /Write "([^"]+)"/.exec(x.message)?.[1] ?? [])).toEqual(["Read(~/.ssh/**)"]);
    expect(await rules({ deny: ["Read(./**/*$py.class)", "Read($HOMEWORK/**)"], allow: ["Bash($CLAUDE_PROJECT_DIR/run.sh:*)"] })).toEqual([]);
  });
});

describe("agent-name-duplicate", () => {
  const named = (name: string, body: string, fm = ""): string => `---\nname: ${name}\ndescription: An agent.\n${fm}---\n${body}\n`;

  test("two files with one name, one in a subfolder: one finding that names the other file", async () => {
    const f = await lint(folder({ ".claude/agents/reviewer.md": named("reviewer", "One."), ".claude/agents/team/reviewer.md": named('"reviewer"', "Two.") }), []);
    expect(ids(f)).toEqual(["agent-name-duplicate:warning"]);
    expect(f[0]!.path).toBe(".claude/agents/team/reviewer.md");
    expect(f[0]!.line).toBe(2);
    expect(f[0]!.message).toContain('also used by "reviewer.md"');
  });

  test("a copy plus a different file is still reported, on the different one", async () => {
    const f = await lint(folder({ ".claude/agents/a.md": named("x", "One."), ".claude/agents/b.md": named("x", "One."), ".claude/agents/c.md": named("x", "Two.") }), []);
    expect(f.map((x) => x.path)).toEqual([".claude/agents/c.md"]);
    expect(f[0]!.message).toContain('"a.md", "b.md"');
  });

  test("exact copies, other case, nested folders and files Claude Code doesn't load pass", async () => {
    const f = await lint(
      folder({
        ".claude/agents/a.md": named("x", "One."),
        ".claude/agents/copy/a.md": named("x", "One."),
        ".claude/agents/upper.md": named("X", "Two."),
        "web/.claude/agents/a.md": named("x", "Three."),
        ".claude/agents/notes.md": "---\nname: x\n---\nNo description.\n",
      }),
      [],
    );
    expect(f).toEqual([]);
  });

  test("names are compared as written, and one twin's hooks don't hide the clash", async () => {
    expect(await lint(folder({ ".claude/agents/a.md": named('" x "', "One."), ".claude/agents/b.md": named("x", "Two.") }), [])).toEqual([]);
    const stop = "hooks:\n  Stop:\n    - type: command\n      command: ./done.sh\n";
    expect(ids(await lint(folder({ ".claude/agents/a.md": named("x", "One."), ".claude/agents/b.md": named("x", "Two.", stop) }), []))).toEqual(["agent-name-duplicate:warning"]);
    // Not loaded at all, so there is nothing to clash with.
    expect(await lint(folder({ ".claude/agents/a.md": named("x", "One."), ".claude/agents/b.md": named("x", "Two.", "hooks: []\n") }), [])).toEqual([]);
  });
});

describe("agent-skill-missing", () => {
  test("a skill the repo does not have is a note; repo, plugin, bundled and command names pass", async () => {
    const files = {
      ".claude/agents/a.md": agent("skills: [api-style, nope, my-plugin:helper, code-review, deploy]"),
      ".claude/skills/api-style/SKILL.md": skill(""),
      ".claude/commands/deploy.md": "---\ndescription: d\n---\nDeploy.\n",
    };
    const f = await lint(folder(files), []);
    expect(ids(f)).toEqual(["agent-skill-missing:note"]);
    expect(f[0]!.message).toMatch(/^skills: "nope" is not a skill/);
  });

  test("YAML comments after a name are not part of it", async () => {
    const f = await lint(folder({ ".claude/agents/a.md": agent("skills: api-style   # preload"), ".claude/skills/api-style/SKILL.md": skill("") }), []);
    expect(f).toEqual([]);
  });
});
