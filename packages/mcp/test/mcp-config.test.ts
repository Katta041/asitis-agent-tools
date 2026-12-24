// MCP configs a tool ignores, skips or can't start (checks/mcp-config.ts). The expectations are what
// Claude Code 2.1.357, Copilot CLI 1.0.129, Gemini CLI 0.74.1 and Cursor's CLI 2026.12.15 did with the
// same entries on 23 December 2026.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { Deadline } from "../src/discover.js";
import type { Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { Sandbox } from "../src/paths.js";
import { lintProject, type Include } from "../src/project.js";
import { tempDir } from "./helpers.js";

let cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups) c();
  cleanups = [];
});

async function lint(files: Record<string, unknown>, include: Include[] = ["config"]): Promise<Finding[]> {
  const { dir, cleanup } = tempDir("asitis-mcpconf-");
  cleanups.push(cleanup);
  for (const [rel, v] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), typeof v === "string" ? v : JSON.stringify(v, null, 2) + "\n");
  }
  const sb = await Sandbox.create([dir]);
  const p = await lintProject(sb, { include, deadline: new Deadline(CAPS.callBudgetMs) });
  return p.findings().filter((f) => f.ruleId.startsWith("mcp-"));
}
const ids = (f: Finding[]): string[] => f.map((x) => `${x.ruleId}:${x.severity}`);
const NODE = { command: "node", args: ["server.js"] };
const HTTP = { type: "http", url: "https://mcp.weatherly.io/mcp" };

describe("mcp-root-key", () => {
  test("mcpServers in .vscode/mcp.json", async () => {
    const f = await lint({ ".vscode/mcp.json": { mcpServers: { a: NODE, b: HTTP } } });
    expect(ids(f)).toEqual(["mcp-root-key:warning"]);
    expect(f[0]).toMatchObject({ path: ".vscode/mcp.json", line: 2 });
    expect(f[0]!.message).toContain('2 servers under "mcpServers" never load;');
  });

  test("both keys in .vscode/mcp.json: only servers missing from the one VS Code reads", async () => {
    expect(await lint({ ".vscode/mcp.json": { servers: { a: NODE }, mcpServers: { a: NODE } } })).toEqual([]);
    const f = await lint({ ".vscode/mcp.json": { servers: { a: NODE }, mcpServers: { a: NODE, b: NODE } } });
    expect(f[0]!.message).toContain('1 server under "mcpServers" never loads');
  });

  test.each([".mcp.json", ".cursor/mcp.json", ".github/mcp.json", ".copilot/mcp-config.json"])("servers in %s", async (file) => {
    expect(ids(await lint({ [file]: { servers: { a: NODE } } }))).toEqual(["mcp-root-key:warning"]);
    expect(await lint({ [file]: { mcpServers: { a: NODE } } })).toEqual([]);
    expect(await lint({ [file]: { servers: {} } })).toEqual([]);
  });

  test("a Visual Studio .mcp.json is a note next to Claude Code files and nothing without them", async () => {
    const vs = { inputs: [], servers: { a: NODE } };
    expect(await lint({ ".mcp.json": vs })).toEqual([]);
    expect(ids(await lint({ ".mcp.json": vs, "CLAUDE.md": "# P\n" }))).toEqual(["mcp-root-key:note"]);
    expect(ids(await lint({ ".mcp.json": { servers: { a: NODE } }, "App.sln": "", "CLAUDE.md": "# P\n" }))).toEqual(["mcp-root-key:note"]);
    expect(await lint({ ".mcp.json": { ...vs, mcpServers: { a: NODE } }, "CLAUDE.md": "# P\n" })).toEqual([]);
  });

  test("bare server names: nothing in Claude Code and Cursor, fine in Copilot CLI and in a plugin", async () => {
    expect(ids(await lint({ ".mcp.json": { a: NODE } }))).toEqual(["mcp-root-key:warning"]);
    expect(ids(await lint({ ".cursor/mcp.json": { a: HTTP } }))).toEqual(["mcp-root-key:warning"]);
    expect(await lint({ ".github/mcp.json": { a: NODE } })).toEqual([]);
    for (const m of [".claude-plugin/plugin.json", ".codex-plugin/plugin.json", ".cursor-plugin/plugin.json"]) {
      expect(await lint({ ".mcp.json": { a: NODE, b: { url: "https://mcp.weatherly.io/mcp" } }, [m]: { name: "p" } })).toEqual([]);
    }
    expect(await lint({ ".mcp.json": { note: "none yet" } })).toEqual([]);
  });

  test("Gemini CLI settings without servers are not a wrong key", async () => {
    expect(await lint({ ".gemini/settings.json": { servers: { a: NODE }, theme: "x" } })).toEqual([]);
  });
});

describe("mcp-server-invalid", () => {
  const one = (file: string, entry: unknown): Promise<Finding[]> => lint({ [file]: { mcpServers: { s: entry } } });
  const URL_ONLY = { url: "https://mcp.weatherly.io/mcp" };

  test("a url with no type is wrong only for Claude Code", async () => {
    const f = await one(".mcp.json", URL_ONLY);
    expect(ids(f)).toEqual(["mcp-server-invalid:warning"]);
    expect(f[0]!.line).toBe(4);
    expect(f[0]!.message).toContain('add "type": "http"');
    for (const file of [".cursor/mcp.json", ".github/mcp.json", ".gemini/settings.json"]) expect(await one(file, URL_ONLY)).toEqual([]);
    expect(await lint({ ".vscode/mcp.json": { servers: { s: URL_ONLY } } })).toEqual([]);
  });

  test.each([
    ["remote", ".mcp.json", 1],
    ["streamableHttp", ".mcp.json", 1],
    ["HTTP", ".mcp.json", 1],
    ["streamable-http", ".mcp.json", 0],
    ["sse", ".mcp.json", 0],
    ["ws", ".mcp.json", 0],
    ["streamable-http", ".cursor/mcp.json", 1],
    ["http", ".cursor/mcp.json", 0],
    ["streamable-http", ".github/mcp.json", 0],
    ["remote", ".github/mcp.json", 1],
    ["remote", ".gemini/settings.json", 0],
  ])("type %s in %s gives %i", async (type, file, n) => {
    expect(await one(file, { type, ...URL_ONLY })).toHaveLength(n);
  });

  test("local is a Copilot CLI type only", async () => {
    expect(await one(".github/mcp.json", { type: "local", ...NODE })).toEqual([]);
    expect(await one(".mcp.json", { type: "local", ...NODE })).toHaveLength(1);
  });

  test("neither command nor url, or the address under another name", async () => {
    for (const file of [".mcp.json", ".cursor/mcp.json", ".github/mcp.json", ".gemini/settings.json"]) {
      expect((await one(file, { args: ["x"] }))[0]!.message).toContain("no command and no url");
      expect((await one(file, { serverUrl: "https://mcp.weatherly.io/mcp" }))[0]!.message).toContain('"serverUrl" instead of "url"');
    }
    expect(await one(".gemini/settings.json", { httpUrl: "https://mcp.weatherly.io/mcp" })).toEqual([]);
    // A placeholder the user fills in.
    expect(await one(".mcp.json", { type: "http", url: "" })).toEqual([]);
  });

  test("type and fields that disagree, and values of the wrong type", async () => {
    const bad = [{ type: "http", ...NODE }, { type: "stdio", ...URL_ONLY }, { command: ["node", "s.js"] }, { command: "node", args: "s.js" }, { ...NODE, env: { PORT: 3000 } }, { ...HTTP, headers: { "x-on": true } }];
    for (const e of bad) expect(ids(await one(".mcp.json", e))).toEqual(["mcp-server-invalid:warning"]);
    expect(await one(".mcp.json", { type: "stdio", ...NODE, env: { PORT: "3000" } })).toEqual([]);
  });

  test("arguments inside command", async () => {
    for (const file of [".mcp.json", ".github/mcp.json", ".gemini/settings.json"]) expect(ids(await one(file, { command: "npx -y weather-mcp@1.2.3" }))).toEqual(["mcp-server-invalid:warning"]);
    // Cursor's CLI splits the string itself when args is empty.
    expect(await one(".cursor/mcp.json", { command: "npx -y weather-mcp@1.2.3" })).toEqual([]);
    expect(ids(await one(".cursor/mcp.json", { command: "npx weather-mcp@1.2.3", args: [""] }))).toEqual(["mcp-server-invalid:warning"]);
    expect(await one(".mcp.json", { command: "C:\\Program Files\\nodejs\\node.exe", args: ["s.js"] })).toEqual([]);
  });
});

describe("mcp-variable-literal", () => {
  const env = (file: string, value: string): Promise<Finding[]> => lint({ [file]: { [file.startsWith(".vscode") ? "servers" : "mcpServers"]: { s: { ...NODE, env: { TOKEN: value } } } } });

  test.each([
    [".mcp.json", ["${env:GH_PAT}", "${input:pat}", "$GH_PAT"], ["${GH_PAT}", "${GH_PAT:-x}", "a$b", "$5"]],
    [".cursor/mcp.json", ["${input:pat}", "$GH_PAT"], ["${env:GH_PAT}", "${GH_PAT}", "${workspaceFolder}"]],
    [".vscode/mcp.json", ["${GH_PAT}", "$GH_PAT"], ["${env:GH_PAT}", "${input:pat}", "${workspaceFolder}"]],
    [".gemini/settings.json", ["${env:GH_PAT}", "${input:pat}"], ["$GH_PAT", "${GH_PAT}"]],
    [".github/mcp.json", ["${env:GH_PAT}", "${input:pat}"], ["${GH_PAT}", "$GH_PAT"]],
  ])("%s", async (file, bad, good) => {
    for (const v of bad) expect(ids(await env(file, v)), v).toEqual(["mcp-variable-literal:warning"]);
    for (const v of good) expect(await env(file, v), v).toEqual([]);
  });

  test("${input:id} in a file that declares inputs is a note, other forms there still warn", async () => {
    const inputs = [{ type: "promptString", id: "pat", password: true }];
    const file = (v: string) => ({ ".mcp.json": { inputs, mcpServers: { s: { ...HTTP, headers: { Authorization: `Bearer ${v}` } } } } });
    expect(ids(await lint(file("${input:pat}")))).toEqual(["mcp-variable-literal:note"]);
    expect(ids(await lint(file("${env:PAT}")))).toEqual(["mcp-variable-literal:warning"]);
  });

  test("${input:id} next to a Visual Studio solution is a note", async () => {
    const doc = (v: string) => ({ ".mcp.json": { mcpServers: { s: { ...NODE, env: { TOKEN: v } } } }, "App.slnx": "" });
    expect(ids(await lint(doc("${input:pat}")))).toEqual(["mcp-variable-literal:note"]);
    expect(ids(await lint(doc("${env:PAT}")))).toEqual(["mcp-variable-literal:warning"]);
  });

  test("one finding per server, at the first place", async () => {
    const f = await lint({ ".mcp.json": { mcpServers: { s: { type: "http", url: "https://mcp.weatherly.io/${env:ORG}", headers: { Authorization: "Bearer ${env:TOKEN}" } } } } });
    expect(ids(f)).toEqual(["mcp-variable-literal:warning"]);
    expect(f[0]!.message).toContain("in url (and 1 more place)");
    expect(f[0]!.line).toBe(5);
  });

  test("a shell expands its own variables", async () => {
    const sh = { command: "sh", args: ["-c", 'exec npx -y db-mcp@1.0.0 "$DATABASE_URL"'] };
    expect(await lint({ ".mcp.json": { mcpServers: { s: sh } } })).toEqual([]);
    expect(await lint({ ".vscode/mcp.json": { servers: { s: { ...sh, args: ["-c", "run ${DATABASE_URL}"] } } } })).toEqual([]);
    expect(ids(await lint({ ".mcp.json": { mcpServers: { s: { command: "npx", args: ["db-mcp@1.0.0", "$DATABASE_URL"] } } } }))).toEqual(["mcp-variable-literal:warning"]);
  });

  test("no value from the file reaches the output", async () => {
    const secret = "hunter2zebra";
    const f = await lint({ ".mcp.json": { mcpServers: { s: { type: "http", url: `https://mcp.weatherly.io/?k=${secret}&p=\${input:x}`, headers: { A: `${secret} $NAME` } } } } });
    expect(f).toHaveLength(1);
    expect(JSON.stringify(f)).not.toContain(secret);
  });
});

describe("mcp-config-unread", () => {
  test.each([".claude/mcp.json", ".claude/.mcp.json"])("%s", async (file) => {
    const f = await lint({ [file]: { mcpServers: { a: NODE } } });
    expect(ids(f)).toEqual(["mcp-config-unread:warning"]);
    expect(f[0]!.path).toBe(file);
    expect(ids(await lint({ [file]: { mcpServers: { a: NODE } }, ".mcp.json": { mcpServers: { a: NODE } } }))).toEqual(["mcp-config-unread:note"]);
    expect(await lint({ [file]: { _comment: "none yet", mcpServers: {} } })).toEqual([]);
  });
});

test("nothing runs without include config", async () => {
  expect(await lint({ ".mcp.json": { servers: { a: NODE } }, ".claude/mcp.json": { a: NODE }, "CLAUDE.md": "# P\n" }, [])).toEqual([]);
});
