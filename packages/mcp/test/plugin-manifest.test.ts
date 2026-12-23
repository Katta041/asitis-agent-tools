// Plugin and marketplace manifests that load nothing or don't install (checks/plugin-manifest.ts).
// The flagged cases and most of the clean ones are what claude plugin install, list and details did
// on 2.1.357 (23 December 2026); the others come from public repos the first version got wrong.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { Deadline } from "../src/discover.js";
import type { Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { Sandbox } from "../src/paths.js";
import { lintProject, type Include } from "../src/project.js";
import { PLUGIN_MANIFEST_RULES } from "../src/rules/plugin-manifest.meta.js";
import { tempDir } from "./helpers.js";

const OURS = new Set([...PLUGIN_MANIFEST_RULES.map((r) => r.id), "config-json-invalid", "hook-script-missing"]);

let cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups) c();
  cleanups = [];
});

type Files = Record<string, unknown>;

async function lint(files: Files, opts: { include?: Include[]; targets?: string[] } = {}): Promise<Finding[]> {
  const { dir, cleanup } = tempDir("asitis-plug-");
  cleanups.push(cleanup);
  for (const [rel, v] of Object.entries({ "CLAUDE.md": "# P\n", ...files })) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), typeof v === "string" ? v : JSON.stringify(v, null, 2) + "\n");
  }
  const sb = await Sandbox.create([dir]);
  const p = await lintProject(sb, { include: opts.include ?? ["config"], deadline: new Deadline(CAPS.callBudgetMs), ...(opts.targets ? { targets: opts.targets } : {}) });
  return p.findings().filter((f) => OURS.has(f.ruleId));
}

const ids = (f: Finding[]): string[] => f.map((x) => `${x.ruleId}:${x.severity}`);
const SKILL = "---\nname: hello\ndescription: Says hello. Use when greeting.\n---\nHi.\n";
const PJ = ".claude-plugin/plugin.json";
const MP = ".claude-plugin/marketplace.json";
const plugin = (extra: object = {}): object => ({ name: "p", version: "1.0.0", description: "d", ...extra });
const market = (source: unknown, extra: object = {}, top: object = {}): object => ({ name: "m", owner: { name: "o" }, ...top, plugins: [{ name: "p", source, ...extra }] });
/** A working plugin in dir. */
const good = (dir: string, extra: object = {}): Files => ({ [`${dir}${PJ}`]: plugin(extra), [`${dir}skills/hello/SKILL.md`]: SKILL });

test("needs include config", async () => {
  expect(await lint({ [MP]: market("./nope") }, { include: [] })).toEqual([]);
});

describe("plugin-source-missing", () => {
  test("a source folder that isn't there", async () => {
    const f = await lint({ [MP]: market("./plugins/p") });
    expect(ids(f)).toEqual(["plugin-source-missing:error"]);
    expect(f[0]!.path).toBe(MP);
    expect(f[0]!.line).toBe(9);
    expect(f[0]!.message).toContain("Source path does not exist");
  });
  test("pluginRoot doesn't apply to ./ paths, and the message says what to write", async () => {
    const top = { metadata: { pluginRoot: "./plugins" } };
    const f = await lint({ [MP]: market("./p", {}, top), ...good("plugins/p/") });
    expect(ids(f)).toEqual(["plugin-source-missing:error"]);
    expect(f[0]!.message).toContain('write "p" or "./plugins/p"');
    expect(await lint({ [MP]: market("p", {}, top), ...good("plugins/p/") })).toEqual([]);
  });
  test("no ./ in front, and ..", async () => {
    const a = await lint({ [MP]: market("plugins/p"), ...good("plugins/p/") });
    expect(ids(a)).toEqual(["plugin-source-missing:error"]);
    expect(a[0]!.message).toContain('Write "./plugins/p"');
    const b = await lint({ [MP]: market("../plugins/p"), ...good("plugins/p/") });
    expect(b[0]!.message).toContain('contains ".."');
    const c = await lint({ [MP]: market("https://github.com/o/r") });
    expect(c[0]!.message).toContain('"source": "url"');
  });
  test("a folder under another case is a warning", async () => {
    const f = await lint({ [MP]: market("./Plugins/p"), ...good("plugins/p/") });
    // On a disk that keeps case apart the folder is missing, which is the error.
    expect(["plugin-source-missing:warning", "plugin-source-missing:error"]).toContain(ids(f)[0]);
    expect(f[0]!.message).toContain('The repo spells it "./plugins/p"');
  });
  test("leaves remote sources, the root, submodules, gitignored folders and test folders alone", async () => {
    expect(await lint({ [MP]: market({ source: "github", repo: "o/r" }) })).toEqual([]);
    expect(await lint({ [MP]: market("./"), ...good("") })).toEqual([]);
    expect(await lint({ [MP]: market("./ext/p"), ".gitmodules": '[submodule "p"]\n\tpath = ext/p\n\turl = https://example.com/p\n' })).toEqual([]);
    expect(await lint({ [MP]: market("./out/p"), ".gitignore": "out/\n" })).toEqual([]);
    expect(await lint({ [`tests/fixtures/x/${MP}`]: market("./plugins/p") })).toEqual([]);
  });
  test("Codex and Cursor marketplaces", async () => {
    const codex = ".agents/plugins/marketplace.json";
    const f = await lint({ [codex]: market({ source: "local", path: "./plugins/p" }) });
    expect(ids(f)).toEqual(["plugin-source-missing:error"]);
    expect(f[0]!.message).toContain("Codex skips the plugin");
    expect(ids(await lint({ [codex]: market("../../p") }))).toEqual(["plugin-source-missing:error"]);
    expect(await lint({ [codex]: market({ source: "local", path: "./plugins/p" }), "plugins/p/.codex-plugin/plugin.json": plugin() })).toEqual([]);
    const cursor = ".cursor-plugin/marketplace.json";
    expect(ids(await lint({ [cursor]: market("p") }))).toEqual(["plugin-source-missing:error"]);
    expect(await lint({ [cursor]: market("p"), "p/skills/a/SKILL.md": SKILL })).toEqual([]);
    // tldraw keeps the manifest in apps/mcp-app and counts pluginRoot from the repo's root.
    expect(await lint({ [`apps/a/${cursor}`]: market("p", {}, { metadata: { pluginRoot: "apps/a/plugins" } }), "apps/a/plugins/p/skills/a/SKILL.md": SKILL })).toEqual([]);
  });
});

describe("plugin-path-missing", () => {
  test("a path without ./ stops the plugin, said once per key", async () => {
    const f = await lint({ ...good(""), [PJ]: plugin({ commands: ["commands/a.md", "commands/b.md"] }), "commands/a.md": "a\n", "commands/b.md": "b\n" });
    expect(ids(f)).toEqual(["plugin-path-missing:error"]);
    expect(f[0]!.message).toContain('Write "./commands/a.md". 1 more in this list has the same problem');
  });
  test("suggests the place the skill is in, and a folder instead of SKILL.md", async () => {
    const f = await lint({ ...good(""), [PJ]: plugin({ skills: ["hello"] }) });
    expect(f[0]!.message).toContain('Write "./skills/hello"');
    const g = await lint({ ...good(""), [PJ]: plugin({ skills: ["skills/hello/SKILL.md"] }) });
    expect(g[0]!.message).toContain('Write "./skills/hello"');
  });
  test("says when the fixed path isn't there either", async () => {
    const f = await lint({ ...good(""), [PJ]: plugin({ skills: ["gone"] }) });
    expect(f[0]!.message).toContain(`Write "./gone", and commit it`);
  });
  test("hooks is a file, so the fix names one", async () => {
    const f = await lint({ ...good(""), [PJ]: plugin({ hooks: "hooks/" }), "hooks/hooks.json": { hooks: {} } });
    expect(f[0]!.message).toMatch(/Write "\.\/hooks\/hooks\.json"$/);
    const g = await lint({ ...good(""), [PJ]: plugin({ hooks: "./hooks" }), "hooks/hooks.json": { hooks: {} } });
    expect(ids(g)).toEqual(["plugin-path-missing:error"]);
    expect(g[0]!.message).toContain("is not a .json file");
  });
  test("agents must be .md files", async () => {
    const f = await lint({ ...good(""), [PJ]: plugin({ agents: "./agents/" }), "agents/a.md": "a\n" });
    expect(ids(f)).toEqual(["plugin-path-missing:error"]);
    expect(f[0]!.message).toContain('drop "agents"');
  });
  test("missing, climbing and SKILL.md paths drop one part", async () => {
    expect(ids(await lint({ ...good(""), [PJ]: plugin({ mcpServers: "./.mcp.json" }) }))).toEqual(["plugin-path-missing:warning"]);
    const up = await lint({ "a/.claude-plugin/plugin.json": plugin({ skills: ["./../shared"] }), "a/skills/hello/SKILL.md": SKILL, "shared/x/SKILL.md": SKILL });
    expect(up[0]!.message).toContain("leaves the plugin's folder");
    const file = await lint({ ...good(""), [PJ]: plugin({ skills: ["./more/x/SKILL.md"] }), "more/x/SKILL.md": SKILL });
    expect(file[0]!.message).toContain('Write "./more/x"');
  });
  test("a marketplace entry's own paths", async () => {
    expect(ids(await lint({ ...good(""), [MP]: market("./", { skills: ["./skills/nope"] }) }))).toEqual(["plugin-path-missing:warning"]);
    expect(await lint({ ...good(""), [MP]: market("./", { skills: ["./skills/hello"], strict: false }) })).toEqual([]);
  });
  test("leaves good paths, inline values, variables and gitignored paths alone", async () => {
    expect(await lint({ ...good(""), [PJ]: plugin({ skills: ["./skills/", "."], hooks: {}, mcpServers: { a: { command: "npx", args: ["x"] } } }) })).toEqual([]);
    expect(await lint({ ...good(""), [PJ]: plugin({ mcpServers: "https://example.com/x.mcpb" }) })).toEqual([]);
    expect(await lint({ [PJ]: plugin({ skills: "./skills/" }), ".gitignore": "skills/\n" })).toEqual([]);
  });
  test("a plugin.json that the marketplace beside it doesn't list", async () => {
    const f = { [PJ]: plugin({ skills: "./skills/" }), ...good("agent-plugin/") };
    expect(ids(await lint(f))).toEqual(["plugin-path-missing:warning"]);
    expect(await lint({ ...f, [MP]: market("./agent-plugin") })).toEqual([]);
  });
  test("Codex: only when there is no default folder to fall back on", async () => {
    const cj = ".codex-plugin/plugin.json";
    const f = await lint({ [cj]: plugin({ skills: "./" }), "SKILL.md": SKILL });
    expect(ids(f)).toEqual(["plugin-path-missing:warning"]);
    expect(f[0]!.message).toContain("Codex ignores");
    expect(await lint({ [cj]: plugin({ skills: "./" }), "skills/a/SKILL.md": SKILL })).toEqual([]);
    expect(await lint({ [cj]: plugin({ skills: "skills/a" }), "skills/a/SKILL.md": SKILL })).toEqual([]);
    expect(ids(await lint({ [cj]: plugin({ mcpServers: "./x.json" }) }))).toEqual(["plugin-path-missing:warning"]);
  });
  test("Cursor: missing only", async () => {
    const cj = ".cursor-plugin/plugin.json";
    const f = await lint({ [cj]: plugin({ skills: ["app"] }), "skills/app/SKILL.md": SKILL });
    expect(f[0]!.message).toContain('Write "./skills/app"');
    expect(await lint({ [cj]: plugin({ skills: "../skills/", rules: "rules" }), "skills/app/SKILL.md": SKILL, "rules/a.mdc": "a\n" })).toEqual([]);
    expect(await lint({ [cj]: plugin({ skills: "../none/" }), "skills/app/SKILL.md": SKILL })).toEqual([]);
  });
});

describe("plugin-component-misplaced", () => {
  test("components inside .claude-plugin/", async () => {
    const f = await lint({ ...good(""), ".claude-plugin/commands/a.md": "a\n", ".claude-plugin/hooks/hooks.json": { hooks: {} } });
    expect(ids(f)).toEqual(["plugin-component-misplaced:warning"]);
    expect(f[0]!.message).toContain(".claude-plugin/commands/, .claude-plugin/hooks/ are inside");
  });
  test("not when the manifest names them, there is a copy in the right place, or it's only a README", async () => {
    expect(await lint({ ...good(""), [PJ]: plugin({ agents: ["./.claude-plugin/agents/a.md"] }), ".claude-plugin/agents/a.md": "a\n" })).toEqual([]);
    expect(await lint({ ...good(""), ".mcp.json": { mcpServers: {} }, ".claude-plugin/.mcp.json": { mcpServers: {} } })).toEqual([]);
    expect(await lint({ ...good(""), ".claude-plugin/README.md": "x\n" })).toEqual([]);
  });
});

describe("plugin-loads-nothing", () => {
  test("a plugin folder with nothing Claude Code loads", async () => {
    const f = await lint({ [MP]: market("./plugins/p"), "plugins/p/README.md": "x\n", "plugins/p/hello/SKILL.md": SKILL });
    expect(ids(f)).toEqual(["plugin-loads-nothing:warning"]);
    expect(f[0]!.path).toBe(MP);
  });
  test("says where the plugin really is", async () => {
    const f = await lint({ [MP]: market("./plugins/p"), ...good("plugins/p/inner/") });
    expect(f[0]!.message).toContain('one level down in "inner"');
    const g = await lint({ [PJ]: plugin(), ".claude/skills/a/SKILL.md": SKILL });
    expect(g[0]!.message).toContain("./.claude/skills");
  });
  test.each<[string, Files]>([
    ["only dependencies", { [PJ]: plugin({ dependencies: ["x"] }) }],
    ["a root SKILL.md", { [PJ]: plugin(), "SKILL.md": SKILL }],
    ["only an .mcp.json", { [PJ]: plugin(), ".mcp.json": { mcpServers: {} } }],
    ["an entry that lists skills", { [MP]: market("./", { skills: ["./a"] }), "a/SKILL.md": SKILL }],
    ["skills built into a gitignored folder", { [PJ]: plugin(), ".gitignore": "skills/\n" }],
    ["a plugin.json beside a marketplace that lists another folder", { [PJ]: plugin(), [MP]: market("./real"), ...good("real/") }],
    ["a sample in examples/", { [`examples/a/${MP}`]: market("./p"), "examples/a/p/index.ts": "x\n" }],
  ])("not for %s", async (_name, files) => {
    expect(await lint(files)).toEqual([]);
  });
});

describe("plugin-skill-too-deep", () => {
  const deep = { [PJ]: plugin(), "skills/group/a/SKILL.md": SKILL, "commands/c.md": "c\n" };
  test("when no skill loads", async () => {
    const f = await lint(deep);
    expect(ids(f)).toEqual(["plugin-skill-too-deep:warning"]);
    expect(f[0]!.message).toContain('"skills": ["./skills/group"]');
  });
  test("not when one loads, the group is listed, or it's a parked folder", async () => {
    expect(await lint({ ...deep, "skills/b/SKILL.md": SKILL })).toEqual([]);
    expect(await lint({ ...deep, [PJ]: plugin({ skills: ["./skills/group"] }) })).toEqual([]);
    expect(await lint({ ...deep, [PJ]: plugin({ skills: ["./skills/group/a"] }) })).toEqual([]);
    expect(await lint({ [PJ]: plugin(), "skills/drafts/a/SKILL.md": SKILL, "commands/c.md": "c\n" })).toEqual([]);
  });
});

describe("plugin scripts", () => {
  const server = (cfg: object, more: Files = {}): Files => ({ ...good(""), ".mcp.json": { mcpServers: { s: cfg } }, "server.js": "x\n", ...more });
  const hook = (command: string): object => ({ SessionStart: [{ hooks: [{ type: "command", command }] }] });

  test("a server started by a relative path", async () => {
    for (const cfg of [{ command: "node", args: ["./server.js"] }, { command: "node", args: ["server.js"] }, { command: "./server.js" }]) {
      const f = await lint(server(cfg));
      expect(ids(f)).toEqual(["plugin-script-path:warning"]);
      expect(f[0]!.message).toContain('"${CLAUDE_PLUGIN_ROOT}/server.js"');
    }
  });
  test("a server or hook that leaves the plugin's folder", async () => {
    expect(ids(await lint(server({ command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/../dist/x.js"] })))).toEqual(["plugin-script-path:warning"]);
    expect(ids(await lint({ ...good(""), "hooks/hooks.json": { hooks: hook("${CLAUDE_PLUGIN_ROOT}/../a.sh") } }))).toContain("plugin-script-path:warning");
  });
  test("a bundled script that isn't there", async () => {
    expect(ids(await lint(server({ command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/mcp/index.js"] })))).toEqual(["plugin-script-missing:warning"]);
    expect(ids(await lint({ ...good(""), [PJ]: plugin({ hooks: hook('bash "${CLAUDE_PLUGIN_ROOT}/a.sh"') }) }))).toEqual(["plugin-script-missing:warning"]);
    expect(ids(await lint({ ...good(""), [PJ]: plugin({ hooks: "./hooks/more.json" }), "hooks/more.json": { hooks: hook("${CLAUDE_PLUGIN_ROOT}/a.sh") } }))).toEqual(["plugin-script-missing:warning"]);
  });
  test("hooks/hooks.json stays with hook-script-missing, once", async () => {
    expect(ids(await lint({ ...good(""), "hooks/hooks.json": { hooks: hook("${CLAUDE_PLUGIN_ROOT}/a.sh") } }))).toEqual(["hook-script-missing:warning"]);
  });
  test("a hook that runs a relative script", async () => {
    expect(ids(await lint({ ...good(""), "hooks/hooks.json": { hooks: hook("bash ./scripts/a.sh") }, "scripts/a.sh": "x\n" }))).toEqual(["plugin-script-path:warning"]);
  });
  test.each<[string, Files]>([
    ["the plugin root variable", server({ command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/server.js"] })],
    ["a cwd", server({ command: "node", args: ["server.js"], cwd: "${CLAUDE_PLUGIN_ROOT}" })],
    ["a flag that changes the folder", server({ command: "uv", args: ["--directory", "${CLAUDE_PLUGIN_ROOT}", "run", "server.js"] })],
    ["a file that isn't in the plugin", server({ command: "node", args: ["./tools/user.js"] })],
    ["a built file", server({ command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/dist/x.js"] })],
    ["a data folder that is made later", server({ command: "npx", args: ["x", "${CLAUDE_PLUGIN_ROOT}/data"] })],
    ["a server the manifest redefines", { ...server({ command: "node", args: ["server.js"] }), [PJ]: plugin({ mcpServers: { s: { command: "npx", args: ["y"] } } }) }],
    ["a hook that runs cd first", { ...good(""), "hooks/hooks.json": { hooks: hook('cd "$CLAUDE_PLUGIN_ROOT" && ./a.sh') }, "a.sh": "x\n" }],
    ["a hook that tests for its script", { ...good(""), [PJ]: plugin({ hooks: hook('[ -f "${CLAUDE_PLUGIN_ROOT}/a.sh" ] && bash "${CLAUDE_PLUGIN_ROOT}/a.sh"') }) }],
    ["a repo that isn't a plugin", { ".mcp.json": { mcpServers: { s: { command: "node", args: ["./server.js"] } } }, "server.js": "x\n" }],
  ])("nothing for %s", async (_name, files) => {
    expect(await lint(files)).toEqual([]);
  });
});

describe("plugin-name-mismatch", () => {
  test("entry and manifest differ", async () => {
    const f = await lint({ [MP]: market("./plugins/p", { name: "other" }), ...good("plugins/p/") });
    expect(ids(f)).toEqual(["plugin-name-mismatch:note"]);
    expect(f[0]!.message).toContain('"p" fails');
  });
  test("not when another entry lists the folder under its own name", async () => {
    const m = { name: "m", owner: { name: "o" }, plugins: [{ name: "p", source: "./" }, { name: "core", source: "./", skills: ["./skills/hello"] }] };
    expect(await lint({ ...good(""), [MP]: m })).toEqual([]);
  });
});

test("a manifest that isn't JSON", async () => {
  expect(ids(await lint({ ...good(""), [PJ]: '{ "name": "p", }' }))).toEqual(["config-json-invalid:error"]);
});

test("a manifest named on the command line", async () => {
  const f = await lint({ [MP]: market("./plugins/p") }, { targets: [MP] });
  expect(ids(f)).toEqual(["plugin-source-missing:error"]);
});

test("the plugin-files read class", async () => {
  const { dir, cleanup } = tempDir("asitis-plug-");
  cleanups.push(cleanup);
  const yes = ["a/.claude-plugin/plugin.json", ".agents/plugins/marketplace.json", "a/.mcp.json", "a/hooks/more.json", "a/mcp-servers.json"];
  const no = ["a/plugin.json", "a/settings.json", ".claude/settings.local.json", "a/hooks/run.sh"];
  for (const rel of [...yes, ...no]) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), "{}");
  }
  const sb = await Sandbox.create([dir]);
  const grants = new Set<Include>(["config"]);
  for (const rel of yes) {
    expect((await sb.openAs("plugin-files", rel, { grants })).buf.length).toBe(2);
    await expect(sb.openAs("plugin-files", rel)).rejects.toThrow(/only with include "config"/);
  }
  for (const rel of no) await expect(sb.openAs("plugin-files", rel, { grants })).rejects.toThrow(/not a plugin manifest/);
});

test("a marketplace that is too large to read is said, not skipped in silence", async () => {
  const { dir, cleanup } = tempDir("asitis-plug-");
  cleanups.push(cleanup);
  mkdirSync(path.join(dir, ".claude-plugin"));
  writeFileSync(path.join(dir, MP), JSON.stringify({ name: "m", plugins: [], x: "x".repeat(1024 * 1024) }));
  const p = await lintProject(await Sandbox.create([dir]), { include: ["config"], deadline: new Deadline(CAPS.callBudgetMs) });
  expect(p.notes.join("\n")).toMatch(/\.claude-plugin\/marketplace\.json: not checked/);
});
