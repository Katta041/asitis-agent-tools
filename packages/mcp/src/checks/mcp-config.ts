// MCP configs that a tool ignores, skips or can't start: the wrong root key, an entry the tool
// rejects, a variable spelling it passes on as plain text, and a file nothing reads. Called by the
// agent config audit (agent-config.ts, include "config"), which has already parsed the file.
//
// Tested on 23 December 2026 with a small MCP server that writes down the arguments, environment
// and headers it gets, one config per case:
// - Claude Code 2.1.357 (claude mcp list, claude -p): .mcp.json loads only "mcpServers". It skips an
//   entry with a url and no type, an unknown type (remote, url, streamableHttp, HTTP, local), no
//   command, a command that is a list, args that is a string and an env value that isn't a string.
//   "command": "node server.js" fails to start. ${VAR} and ${VAR:-default} expand; ${env:VAR},
//   ${input:id} and $VAR reach the server as written. .claude/mcp.json and .claude/.mcp.json load
//   nothing. Docs: https://code.claude.com/docs/en/mcp
// - Copilot CLI 1.0.129 (copilot mcp list, copilot -p): .mcp.json and .github/mcp.json accept "mcpServers" or
//   bare server names; with "servers" the file is skipped as malformed. A url without a type is fine. In a session ${VAR}, $VAR and ${VAR:-default}
//   expand, ${env:VAR} and ${input:id} don't, and a command with a space never starts.
//   Docs: https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers
// - Cursor's cursor-agent 2026.12.15 (mcp list, list-tools): one entry it can't parse and no server in
//   .cursor/mcp.json loads, the good ones included. http, sse and stdio are the only types it takes.
//   ${env:VAR} and ${VAR} both expand; ${input:id} and $VAR don't. A command with a space works
//   only when args is empty. Docs: https://docs.grok.com/build/agents-window/mcp
// - Gemini CLI 0.74.1 (gemini mcp list): $VAR, ${VAR} and ${VAR:-default} expand. ${env:VAR} and
//   ${input:id} stay as written in args and become an empty string in env. It connects whatever the
//   type says, so types aren't checked.
//   Docs: https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md
// VS Code wasn't run. Its reference (https://code.visualstudio.com/docs/agents/reference/mcp-configuration)
// gives "servers" and ${env:NAME} for .vscode/mcp.json, and the source agrees:
// mcpResourceScannerService.ts reads only "servers", and variableResolver.ts returns a variable it
// doesn't know unchanged.
// Visual Studio also reads .mcp.json, with "servers", and its install links carry prompt inputs
// (https://learn.microsoft.com/en-us/visualstudio/ide/mcp-servers), so that shape is a note there.
//
// Codex isn't here: in 290 public .codex/config.toml files the only common oddity was a server table
// with just "enabled", which is how a project switches a user-level server on or off.
//
// Messages carry server names, key paths and the variable form, never a value.

import { parseJsonMap } from "../jsonmap.js";
import type { Issue } from "../lint.js";
import { UNREAD_MCP_FILES } from "../policy/agent-config.js";
import type { CheckContext } from "../project.js";

export type McpTool = "claude-mcp" | "cursor" | "vscode" | "gemini" | "copilot-cli";

export interface McpFile {
  tool: McpTool;
  rel: string;
  doc: Record<string, unknown>;
  facts: McpFacts;
  /** Quotes a name from the file for a message, secrets masked. */
  name(s: string): string;
  emit(ptr: Array<string | number>, issue: Omit<Issue, "line">): void;
}

export interface McpFacts {
  /** The root is a plugin, so its .mcp.json is the plugin's (bare names are fine, and Codex or Cursor may be the reader). */
  pluginRoot: boolean;
  /** Something in the folder is for Claude Code: CLAUDE.md or .claude/. */
  claude: boolean;
  /** A Visual Studio solution or project file. */
  visualStudio: boolean;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const filled = (v: unknown): v is Obj => isObj(v) && Object.keys(v).length > 0;

const APP: Record<McpTool, string> = { "claude-mcp": "Claude Code", cursor: "Cursor", vscode: "VS Code", gemini: "Gemini CLI", "copilot-cli": "Copilot CLI" };

const PLUGIN_MANIFESTS = [".claude-plugin/plugin.json", ".claude-plugin/marketplace.json", ".codex-plugin/plugin.json", ".cursor-plugin/plugin.json", ".devin-plugin/plugin.json", ".github/plugin/plugin.json", "plugin.json"];

const exists = async (ctx: CheckContext, rel: string): Promise<boolean> => (await ctx.sandbox.probe(rel, ctx.sandbox.primary.real)).state !== "missing";

export async function mcpFacts(ctx: CheckContext): Promise<McpFacts> {
  const facts: McpFacts = { pluginRoot: false, claude: false, visualStudio: false };
  for (const rel of PLUGIN_MANIFESTS) if (await exists(ctx, rel)) facts.pluginRoot = true;
  for (const rel of ["CLAUDE.md", "CLAUDE.local.md", ".claude"]) if (await exists(ctx, rel)) facts.claude = true;
  const vs = /\.(?:slnx?|slnf|csproj|fsproj|vbproj|vcxproj)$/i;
  try {
    const { entries } = await ctx.sandbox.listDir(".", ctx.sandbox.primary.real);
    facts.visualStudio = entries.some((e) => vs.test(e.name)) || (ctx.walk?.names ?? []).some((n) => vs.test(n));
  } catch {
    // An unreadable root has already been reported by the walk.
  }
  return facts;
}

export function auditMcpConfig(f: McpFile): void {
  // A plugin's own .mcp.json follows the plugin's rules, not the project's.
  if (f.tool === "claude-mcp" && f.facts.pluginRoot) return;
  rootKey(f);
  const servers = f.doc[f.tool === "vscode" ? "servers" : "mcpServers"];
  if (!isObj(servers)) return;
  const base = f.tool === "vscode" ? "servers" : "mcpServers";
  for (const [srv, entry] of Object.entries(servers)) {
    if (!isObj(entry)) continue;
    const label = `Server ${f.name(srv)}`;
    badEntry(f, [base, srv], label, entry);
    literalVariable(f, [base, srv], label, entry);
  }
}

// ---------------------------------------------------------------------------------------------
// mcp-root-key

const looksLikeServer = (v: unknown): boolean => isObj(v) && (typeof v["command"] === "string" || typeof v["url"] === "string");

function rootKey(f: McpFile): void {
  const { doc, tool } = f;
  // Gemini CLI's file is its whole settings file, so an unrelated key says nothing.
  if (tool === "gemini") return;
  const app = APP[tool];
  if (tool === "vscode") {
    if (!filled(doc["mcpServers"])) return;
    const known = isObj(doc["servers"]) ? doc["servers"] : {};
    const lost = Object.keys(doc["mcpServers"]).filter((s) => !Object.hasOwn(known, s));
    if (!lost.length) return;
    f.emit(["mcpServers"], {
      severity: "warning",
      rule: "mcp-root-key",
      message: `VS Code reads only "servers" in .vscode/mcp.json, so ${count(lost.length)} under "mcpServers" never ${lost.length === 1 ? "loads" : "load"}; rename the key to "servers", or move the file to .mcp.json at the project root, which Copilot and Claude Code read with "mcpServers"`,
    });
    return;
  }
  if (isObj(doc["mcpServers"])) return;
  const servers = doc["servers"];
  if (filled(servers)) {
    const n = count(Object.keys(servers).length);
    if (tool !== "claude-mcp") {
      f.emit(["servers"], { severity: "warning", rule: "mcp-root-key", message: `${app} reads "mcpServers", not "servers", so ${n} in this file never ${n.startsWith("1 ") ? "loads" : "load"}; rename the key to "mcpServers"` });
      return;
    }
    if (f.facts.visualStudio || Array.isArray(doc["inputs"])) {
      // Written for Visual Studio, and doing its job there. Worth a word only if Claude Code is used too.
      if (!f.facts.claude) return;
      f.emit(["servers"], {
        severity: "info",
        rule: "mcp-root-key",
        message: `"servers" is the Visual Studio form of .mcp.json; Claude Code and Copilot CLI load none of it. If they should have these servers too, add an "mcpServers" object to the same file, with \${VAR} in place of \${input:...}`,
      });
      return;
    }
    f.emit(["servers"], { severity: "warning", rule: "mcp-root-key", message: `Claude Code and Copilot CLI read "mcpServers" in .mcp.json, not "servers", so ${n} in this file never ${n.startsWith("1 ") ? "loads" : "load"}; rename the key to "mcpServers"` });
    return;
  }
  // Bare server names: fine in Copilot CLI and in a plugin, nothing in Claude Code and Cursor.
  if (tool === "copilot-cli") return;
  const first = Object.keys(doc).find((k) => looksLikeServer(doc[k]));
  if (first === undefined) return;
  f.emit([first], {
    severity: "warning",
    rule: "mcp-root-key",
    message: `${f.name(first)} is at the top level, but ${app} loads only servers inside "mcpServers" from ${f.rel}, so it never starts; wrap the servers in { "mcpServers": { ... } }`,
  });
}

const count = (n: number): string => (n === 1 ? "1 server" : `${n} servers`);

// ---------------------------------------------------------------------------------------------
// mcp-server-invalid

const TYPES: Partial<Record<McpTool, readonly string[]>> = {
  "claude-mcp": ["stdio", "http", "streamable-http", "sse", "ws", "sdk"],
  cursor: ["stdio", "http", "sse"],
  "copilot-cli": ["local", "stdio", "http", "streamable-http", "sse"],
};
const REMOTE = new Set(["http", "streamable-http", "sse", "ws"]);
/** Commands that are never a file name with a space in it. */
const LAUNCHER = /^(?:npx|npm|pnpm|yarn|bunx?|node|deno|uvx?|pipx|python3?|docker|podman|dotnet|go|cargo)\s/;

function badEntry(f: McpFile, ptr: string[], label: string, e: Obj): void {
  const { tool } = f;
  // VS Code fills in a missing type itself, and what else it rejects wasn't tested.
  if (tool === "vscode") return;
  const result = tool === "cursor" ? "Cursor's CLI then loads no server from this file" : tool === "gemini" ? "Gemini CLI can't start it" : `${APP[tool]} skips it`;
  const say = (key: string | null, what: string, fix: string): void =>
    f.emit(key === null ? ptr : [...ptr, key], { severity: "warning", rule: "mcp-server-invalid", message: `${label} ${what}, and ${result}; ${fix}` });

  const command = e["command"];
  const type = typeof e["type"] === "string" ? e["type"] : undefined;
  const hasUrl = e["url"] !== undefined || (tool === "gemini" && (e["httpUrl"] !== undefined || e["tcp"] !== undefined));

  if (command !== undefined && typeof command !== "string") return say("command", "has a command that is not a string", 'put the program in "command" and the rest in "args"');
  const types = TYPES[tool];
  if (types && type !== undefined && !types.includes(type)) {
    const want = command !== undefined ? '"stdio"' : '"http" (or "sse" for an older server)';
    return say("type", `has type ${f.name(type)}, which is not one ${APP[tool]} knows`, `use ${want}`);
  }
  if (command === undefined && !hasUrl) {
    const other = ["serverUrl", "serverURL", "httpUrl", "uri", "endpoint"].find((k) => typeof e[k] === "string");
    if (other) return say(other, `has "${other}" instead of "url"`, tool === "gemini" ? 'rename it to "httpUrl" or "url"' : `rename it to "url"${tool === "claude-mcp" ? ' and add "type": "http"' : ""}`);
    return say(null, "has no command and no url", "add one of them or delete the entry");
  }
  if (tool === "claude-mcp" && command === undefined && type === undefined) {
    f.emit([...ptr, "url"], { severity: "warning", rule: "mcp-server-invalid", message: `${label} has a url but no "type", so Claude Code takes it for a local server and skips it; add "type": "http" (or "sse")` });
    return;
  }
  if (tool !== "gemini" && command !== undefined && !hasUrl && type !== undefined && REMOTE.has(type)) return say("type", `has type ${f.name(type)} but a command and no url`, 'change the type to "stdio"');
  if (tool !== "gemini" && command === undefined && (type === "stdio" || type === "local")) return say("type", `has type ${f.name(type)} but a url and no command`, 'change the type to "http"');
  if (e["args"] !== undefined && !Array.isArray(e["args"])) return say("args", "has args that is not a list", 'write it as a list, such as ["-y", "package"]');
  for (const k of ["env", "headers"]) {
    const block = e[k];
    if (!isObj(block)) continue;
    const bad = Object.keys(block).find((n) => typeof block[n] !== "string");
    if (bad !== undefined) return f.emit([...ptr, k, bad], { severity: "warning", rule: "mcp-server-invalid", message: `${label} has a value in ${k} that is not a string (${f.name(bad)}), and ${result}; put the value in quotes` });
  }
  if (typeof command === "string" && LAUNCHER.test(command) && (tool !== "cursor" || (Array.isArray(e["args"]) && e["args"].length > 0))) {
    f.emit([...ptr, "command"], { severity: "warning", rule: "mcp-server-invalid", message: `${label} has its arguments inside "command", and ${APP[tool]} looks for a program with that whole name, so the server can't start; keep only the program in "command" and move the rest to "args"` });
  }
}

// ---------------------------------------------------------------------------------------------
// mcp-variable-literal

interface Form {
  re: RegExp;
  shown: string;
}
const ENV_FORM: Form = { re: /\$\{env:[^}]{1,200}\}/, shown: "${env:NAME}" };
const INPUT_FORM: Form = { re: /\$\{input:[^}]{1,200}\}/, shown: "${input:id}" };
// Upper case only, and only where a word can start, so a literal "$" in a value is left alone.
const BARE_FORM: Form = { re: /(?:^|[\s=:/,"'])\$[A-Z][A-Z0-9_]{2,}(?![A-Za-z0-9_])/, shown: "$NAME" };
const BRACE_FORM: Form = { re: /\$\{[A-Z][A-Z0-9_]{2,}(?::-[^}]{0,200})?\}/, shown: "${NAME}" };

const LITERAL: Record<McpTool, { forms: readonly Form[]; fix: string }> = {
  "claude-mcp": { forms: [ENV_FORM, INPUT_FORM, BARE_FORM], fix: "write ${NAME}, or ${NAME:-default}" },
  cursor: { forms: [INPUT_FORM, BARE_FORM], fix: "write ${env:NAME}" },
  gemini: { forms: [ENV_FORM, INPUT_FORM], fix: "write $NAME or ${NAME}" },
  "copilot-cli": { forms: [ENV_FORM, INPUT_FORM], fix: "write ${NAME}" },
  vscode: { forms: [BRACE_FORM, BARE_FORM], fix: "write ${env:NAME}, or ${input:id} for a prompt" },
};

const SHELL = /(?:^|[\\/])(?:sh|bash|zsh|dash|fish|cmd|powershell|pwsh)(?:\.exe)?$/i;

function literalVariable(f: McpFile, ptr: string[], label: string, e: Obj): void {
  const { forms, fix } = LITERAL[f.tool];
  const spots: Array<{ ptr: Array<string | number>; where: string; form: string }> = [];
  const look = (value: unknown, p: Array<string | number>, where: string, which: readonly Form[]): void => {
    if (typeof value !== "string") return;
    // Real values are short, and this keeps the scan small on a hostile file.
    const form = which.find((x) => x.re.test(value.slice(0, 4096)));
    if (form) spots.push({ ptr: [...ptr, ...p], where, form: form.shown });
  };
  look(e["command"], ["command"], "command", forms);
  const args = Array.isArray(e["args"]) ? (e["args"] as unknown[]) : [];
  // A shell expands $NAME and ${NAME} in the script it is given: sh -c "... $DATABASE_URL".
  const shell = (typeof e["command"] === "string" && SHELL.test(e["command"])) || args.some((a) => typeof a === "string" && (/^-l?c$/.test(a) || SHELL.test(a)));
  const inArgs = shell ? forms.filter((x) => x !== BARE_FORM && x !== BRACE_FORM) : forms;
  args.forEach((a, i) => look(a, ["args", i], `args[${i}]`, inArgs));
  look(e["url"], ["url"], "url", forms);
  look(e["httpUrl"], ["httpUrl"], "httpUrl", forms);
  for (const k of ["env", "headers"]) {
    const block = e[k];
    if (isObj(block)) for (const [n, v] of Object.entries(block)) look(v, [k, n], `${k} ${f.name(n)}`, forms);
  }
  const first = spots[0];
  if (!first) return;
  const more = spots.length > 1 ? ` (and ${spots.length - 1} more place${spots.length === 2 ? "" : "s"})` : "";
  // Gemini CLI resolves env values twice, and the second pass turns an unknown variable into "".
  const effect = f.tool === "gemini" ? "Gemini CLI doesn't know that form, so the server gets the text itself, or an empty string in env" : `${APP[f.tool]} doesn't expand that form, so the server gets the text itself`;
  // Next to a Visual Studio solution, or in a file that declares "inputs", ${input:id} in .mcp.json is
  // there for an editor that prompts for it.
  const forVs = f.tool === "claude-mcp" && (f.facts.visualStudio || Array.isArray(f.doc["inputs"])) && spots.every((s) => s.form === INPUT_FORM.shown);
  f.emit(first.ptr, { severity: forVs ? "info" : "warning", rule: "mcp-variable-literal", message: `${label} uses ${first.form} in ${first.where}${more}, and ${effect}; ${fix}` });
}

// ---------------------------------------------------------------------------------------------
// mcp-config-unread

/** .claude/mcp.json and .claude/.mcp.json, when there is a server in them. */
export async function auditUnreadMcp(ctx: CheckContext): Promise<void> {
  if (!ctx.discovered) return;
  for (const rel of UNREAD_MCP_FILES) {
    if (!(await exists(ctx, rel)) || !(await hasServers(ctx, rel))) continue;
    const root = await exists(ctx, ".mcp.json");
    ctx.report(
      rel,
      {
        severity: root ? "info" : "warning",
        rule: "mcp-config-unread",
        message: root
          ? `Claude Code doesn't read ${rel}, only the .mcp.json at the project root; move any server that is missing there and delete this copy, unless you pass it with --mcp-config`
          : `Claude Code doesn't read ${rel}, so its servers never start; move it to .mcp.json at the project root, or pass it with --mcp-config`,
        line: 1,
      },
      { kind: "agent-config" },
    );
  }
}

async function hasServers(ctx: CheckContext, rel: string): Promise<boolean> {
  try {
    const f = await ctx.sandbox.openAs("agent-config", rel, { grants: ctx.include });
    const parsed = parseJsonMap(new TextDecoder("utf-8").decode(f.buf), { jsonc: true });
    if (!parsed.ok || !isObj(parsed.value)) return false;
    const doc = parsed.value;
    return filled(doc["mcpServers"]) || filled(doc["servers"]) || Object.values(doc).some(looksLikeServer);
  } catch {
    // Unreadable, or a link out of the folder: nothing to say about it.
    return false;
  }
}
