// Claude Code configuration that loads without an error and then does nothing: tool names Claude
// Code does not have, hooks in a shape it skips, hook scripts that are not there or not
// executable, settings keys it never reads, permission rules that can never match, and subagent
// skills the repo does not have.
//
// Two parts. Frontmatter (subagent tools, skill and command allowed-tools, hooks in frontmatter,
// subagent skills) runs on every project lint, for files Claude Code reads: .claude/agents,
// .claude/commands, .claude/skills and the agents, commands and skills folders of a Claude plugin
// (a folder with .claude-plugin/plugin.json). Skills written for other agents use other tool names,
// so they are left alone. Settings (.claude/settings.json at any depth, plugin hooks/hooks.json, and
// .claude/settings.local.json with config-local) are read only with include "config", like the
// security audit in agent-config.ts.
//
// Every list lives in claude/names.ts with the version and date it was read. Behaviour was tested
// with claude -p on Claude Code 2.1.355 (23 December 2026):
// - A matcher group without a "hooks" array: "These settings did not load, so nothing in them is in
//   effect, including hooks, permission rules and sandbox settings". The whole file is dropped.
// - An event whose value is an object, a handler without "type", an unknown event name, a malformed
//   permission rule and an allow rule with a glob in the MCP server part are each skipped with a
//   warning on stderr; the rest of the file loads.
// - Unknown keys (buildCommand, customInstructions) and mcpServers in settings.json are skipped
//   with no warning at all, and the MCP server does not start.
// - mcp__server__:* in allow matches nothing (the call was refused, as with no rule); mcp__server
//   and mcp__server__* matched.
// - Write(out.txt) in allow did not allow the write; Claude Code printed "is not matched by file
//   permission checks - only Edit(path) rules are". The permissions docs say the same for Write,
//   NotebookEdit, MultiEdit, Glob and Grep rules with a path.
// - A hook command naming a missing script, or a 0644 script run directly, did nothing and printed
//   nothing. "sh script.sh" on a 0644 file ran.
// - A lower-case name in allowed-tools (bash) pre-approved nothing; Bash did.
// Added for 0.4.19, tested the same way on Claude Code 2.1.357 (27 December 2026):
// - deny Bash(git push * main:*) did not stop "git push origin main"; Bash(git push * main*) did. With
//   ":*" at the end everything before it is compared as plain text, so Bash(wc -c p*:*) stopped
//   "wc -c p*" and not "wc -c p1". allow Bash(mkdir * aa:*) did not allow "mkdir -p aa". A single ":*"
//   with no other * is fine, also after "cd sub &&".
// - deny Bash(git push * :*) did not stop "git push origin :old"; Bash(git push * :**) did, and let
//   "git push origin main" through.
// - deny Read(/etc/hosts) in .claude/settings.json did not stop a read of /etc/hosts. A // path did, and
//   the same held for allow rules on Read and Edit. $CLAUDE_PROJECT_DIR and $HOME are not expanded:
//   Read($CLAUDE_PROJECT_DIR/p1.txt) blocked nothing, while Read(/p3.txt) and Read(~/...) worked.
// - A subagent in .claude/agents whose hooks is a list, text or true, or has a known event in a shape
//   Claude Code cannot read, is not loaded at all. Only the debug log says so. An unknown event name of
//   any shape, an empty or null event and hooks: {} are fine. Plugin agents ignore hooks and do load.
// - Two files under one .claude/agents with the same name: one is loaded, and only the debug log says
//   which. Names that differ in case are two agents.
// Docs: https://code.claude.com/docs/en/hooks (matcher patterns, handler fields, exec and shell
// form, a missing script "is a non-blocking error" unless onFailure is "block"),
// https://code.claude.com/docs/en/settings (Settings Warning), /permissions, /settings-reference,
// /sub-agents ("If no entry in the list resolves to a tool, the subagent usually fails to launch").

import { promises as fsp } from "node:fs";
import path from "node:path";
import { analyse, type Doc } from "../doc.js";
import { pasteable, q } from "../escape.js";
import { nodeAt, parseJsonMap, pointerKey, type JsonLocation, type JsonNode } from "../jsonmap.js";
import type { Issue } from "../lint.js";
import { UserError } from "../paths.js";
import { AGENT_CONFIG_LOCAL_FILE } from "../policy/agent-config.js";
import type { CheckContext, ProjectCheck } from "../project.js";
import { HOOK_EVENTS, nearestEvent, SETTINGS_KEYS, toolNameProblem, type KeyScope, type ToolNameProblem } from "../claude/names.js";
import { maskSecrets, permissionSecrets } from "./permission-secrets.js";
import { allowedToolEntries } from "./skills.js";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** At most this many settings files and plugin agent files per run. */
const MAX_FILES = 200;

export const CLAUDE_CONFIG_CHECK: ProjectCheck = {
  id: "claude-config",
  ready: true,
  run: async (ctx) => {
    const names = ctx.walk?.names ?? [];
    const plugins = pluginRoots(names);
    const skills = skillNames(ctx.docs, names);
    for (const doc of ctx.docs) {
      if (ctx.deadline.expired) return;
      const role = claudeRole(doc.path, doc.kind.kind, plugins);
      if (role) checkFrontmatter(ctx, doc, role, skills);
    }
    checkAgentNames(ctx);
    // Plugin agents and commands are not steering files, so the walk did not lint them.
    if (ctx.discovered) {
      let n = 0;
      for (const rel of names) {
        if (n >= MAX_FILES || ctx.deadline.expired) break;
        if (!/\.md$/i.test(rel) || rel.includes(".claude/")) continue;
        const role = pluginMarkdownRole(rel, plugins);
        if (!role) continue;
        n++;
        let doc: Doc;
        try {
          const f = await ctx.sandbox.open(rel, ctx.sandbox.primary.real);
          doc = analyse(f, ctx.sandbox.displayFile(f));
        } catch {
          continue;
        }
        checkFrontmatter(ctx, doc, role, skills);
      }
    }
    if (ctx.include.has("config")) await checkSettingsFiles(ctx, names, plugins);
  },
};

// ---------------------------------------------------------------------------------------------
// Which files Claude Code reads

type Role = "agent" | "skill" | "command";

/** Folders that hold .claude-plugin/plugin.json, root-relative ("" for the root). */
function pluginRoots(names: readonly string[]): string[] {
  const out: string[] = [];
  for (const n of names) {
    const m = /^(?:(.*)\/)?\.claude-plugin\/plugin\.json$/.exec(n);
    if (m) out.push(m[1] ?? "");
  }
  return out;
}

const under = (rel: string, root: string): string | null => (root === "" ? rel : rel.startsWith(root + "/") ? rel.slice(root.length + 1) : null);

function claudeRole(display: string, kind: string, plugins: readonly string[]): Role | null {
  const rel = display.replace(/\\/g, "/");
  if (kind === "claude-agent") return "agent";
  if (kind === "claude-command") return "command";
  if (kind === "skill") {
    if (/(?:^|\/)\.claude\/skills\//.test(rel)) return "skill";
    for (const p of plugins) if (under(rel, p)?.startsWith("skills/")) return "skill";
  }
  return null;
}

/** agents/*.md and commands/**.md at a plugin root. */
function pluginMarkdownRole(rel: string, plugins: readonly string[]): Role | null {
  for (const p of plugins) {
    const inner = under(rel, p);
    if (inner === null) continue;
    if (/^agents\/[^/]+\.md$/i.test(inner)) return "agent";
    if (/^commands\/.+\.md$/i.test(inner)) return "command";
  }
  return null;
}

/**
 * Skill names a subagent could preload: every SKILL.md folder name and name: field in the repo
 * (any folder, since a plugin or a symlink can bring them in), command file names, and the skills
 * Claude Code bundles (commands docs, read 23 December 2026).
 */
function skillNames(docs: readonly Doc[], names: readonly string[]): Set<string> {
  const out = new Set(
    "artifact-capabilities artifact-diagramming batch claude-api claude-approvals claude-in-chrome code-review review dataviz debug design design-sync doctor checkup eval-builder fewer-permission-prompts loop motion run run-skill-generator ship simplify slides steward update-config verify whiteboard workflow-authoring".split(" "),
  );
  const add = (rel: string): void => {
    const m = /(?:^|\/)([^/]+)\/SKILL\.md$/i.exec(rel);
    if (m) out.add(m[1]!.toLowerCase());
    // .claude/skills/group/name/SKILL.md, referenced as group/name.
    const g = /(?:^|\/)skills\/(.+)\/SKILL\.md$/i.exec(rel);
    if (g) out.add(g[1]!.toLowerCase());
    const c = /(?:^|\/)commands\/(.+)\.md$/i.exec(rel);
    if (c) {
      out.add(c[1]!.toLowerCase());
      out.add(c[1]!.split("/").pop()!.toLowerCase());
    }
  };
  for (const n of names) add(n);
  for (const d of docs) {
    add(d.path.replace(/\\/g, "/"));
    const nm = d.kind.kind === "skill" && d.frontmatter.present ? str(d.frontmatter.data?.["name"]) : undefined;
    if (nm) out.add(nm.trim().toLowerCase());
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Tool names


function describe(name: string, p: ToolNameProblem): string {
  if (p.kind === "case") return `${q(name, 70)} is not a Claude Code tool: names are case-sensitive, so write ${p.right}`;
  if (p.kind === "removed") return `${q(name, 70)} is no longer a Claude Code tool${p.instead ? ` (use ${p.instead})` : ""}`;
  // list_issues, generate_image: an MCP server's own tool name, which Claude Code knows only as mcp__<server>__<tool>.
  if (/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(name)) return `${q(name, 70)} is not a Claude Code tool name (an MCP tool is named mcp__<server>__${name} in Claude Code)`;
  return `${q(name, 70)} is not a Claude Code tool name`;
}

interface NameHit {
  name: string;
  problem: ToolNameProblem;
}

const problems = (list: readonly string[]): NameHit[] =>
  list.flatMap((name) => {
    const problem = toolNameProblem(name);
    return problem ? [{ name, problem }] : [];
  });

/** Copilot's tool names (VS Code custom agents) and the Claude Code tools that do the same. */
const COPILOT_TOOLS: ReadonlyMap<string, readonly string[]> = new Map([
  ["search", ["Grep", "Glob"]],
  ["edit", ["Edit"]],
  ["execute", ["Bash"]],
  ["web", ["WebFetch", "WebSearch"]],
]);
/**
 * An .agent.md written for both tools lists both sets of names: ['read', 'search', 'Read', 'Grep',
 * 'Glob']. The subagent gets what it was meant to get, so the Copilot name costs nothing.
 */
const coveredBy = (h: NameHit, listed: ReadonlySet<string>): boolean =>
  (h.problem.kind === "case" && listed.has(h.problem.right)) || (COPILOT_TOOLS.get(h.name)?.every((t) => listed.has(t)) ?? false);

/** The tool name of a permission-style entry: Bash(git *) -> Bash. */
const entryTool = (e: string): string => {
  const i = e.indexOf("(");
  return (i >= 0 ? e.slice(0, i) : e).trim();
};

/**
 * Severity for names in a list. A wrong-case or unknown name means the tool the author wanted is
 * missing; a removed name is dead text unless it was the only entry.
 */
function listSeverity(hits: readonly NameHit[], all: number): Issue["severity"] {
  if (hits.length === all && all > 0) return "warning";
  return hits.some((h) => h.problem.kind === "case") ? "warning" : "info";
}

function summarize(hits: readonly NameHit[]): string {
  const shown = hits.slice(0, 3).map((h) => describe(h.name, h.problem));
  return shown.join("; ") + (hits.length > 3 ? `; and ${hits.length - 3} more` : "");
}

// ---------------------------------------------------------------------------------------------
// Frontmatter

/** 1-based line of the first frontmatter line at or after the key's line that mentions needle. */
function fmLine(doc: Doc, key: string, needle: string): number {
  const start = doc.frontmatter.keyLines[key] ?? 1;
  const end = Math.min(doc.frontmatter.endLine + 1, doc.lines.count, start + 200);
  for (let l = start; l <= end; l++) if (doc.lines.line(l - 1).includes(needle)) return l;
  return start;
}

function checkFrontmatter(ctx: CheckContext, doc: Doc, role: Role, skills: ReadonlySet<string>): void {
  const fm = doc.frontmatter;
  const data = fm.present ? fm.data : null;
  if (!data) return;
  const what = role === "agent" ? "subagent" : role;
  const report = (issue: Omit<Issue, "line">, line: number): void => ctx.report(doc.path, { ...issue, line }, { kind: doc.kind.kind === "markdown" ? (role === "agent" ? "claude-agent" : "claude-command") : doc.kind.kind });

  const lists: Array<[string, "grant" | "deny" | "tools"]> =
    role === "agent" ? [["tools", "tools"], ["disallowedTools", "deny"]] : [["allowed-tools", "grant"], ["disallowed-tools", "deny"]];
  for (const [key, use] of lists) {
    const v = data[key];
    if (v === undefined || v === null) continue;
    const entries = allowedToolEntries(v);
    const tools = entries.map(entryTool);
    const listed = new Set(tools);
    const hits = problems(tools).filter((h) => !(use === "tools" && coveredBy(h, listed)));
    if (!hits.length) continue;
    const effect =
      use === "tools"
        ? hits.length === tools.length
          ? `so this subagent gets no tools at all, and Claude Code usually refuses to start it`
          : `so this subagent does not get ${hits.length === 1 ? "that tool" : "those tools"}`
        : use === "grant"
          ? `so it pre-approves nothing when this ${what} runs`
          : `so ${hits.length === 1 ? "that entry blocks" : "those entries block"} nothing`;
    report(
      {
        // tools: with nothing left means a subagent with no tools; a dead allowed-tools entry only
        // means Claude asks as usual, so it is a warning only for a wrong-case name (the author's
        // intent is plain); a dead deny entry blocks nothing.
        severity:
          use === "deny" ? (hits.some((h) => h.problem.kind !== "removed") ? "warning" : "info")
          : use === "grant" ? (hits.some((h) => h.problem.kind === "case") ? "warning" : "info")
          : listSeverity(hits, tools.length),
        rule: "claude-tool-name-unknown",
        message: `${key}: ${summarize(hits)}; Claude Code drops names it does not know, ${effect}. Use the names in the tools reference (code.claude.com/docs/en/tools-reference)`,
      },
      fmLine(doc, key, hits[0]!.name),
    );
  }

  const hooks = data["hooks"];
  // Plugin agents ignore hooks, so a bad block there costs nothing.
  if (role === "agent" && AGENT_IN_PROJECT.test(doc.path.replace(/\\/g, "/"))) {
    const bad = agentHooksProblem(hooks);
    if (bad) {
      report(
        {
          severity: "error",
          rule: "claude-hook-shape",
          message: `${bad.what}, so Claude Code does not load this subagent at all, and only the debug log says so. ${bad.fix}`,
        },
        fmLine(doc, "hooks", bad.event ?? "hooks"),
      );
    }
  }
  if (isObj(hooks)) {
    for (const [event, groups] of Object.entries(hooks)) {
      const line = fmLine(doc, "hooks", event);
      // Only the Claude Code shape (a list of matcher groups, which are objects). Some agent
      // collections keep their own hooks: { pre: "script" } or { pre: ["cmd"] } blocks that another
      // tool runs (claude-flow); those are not Claude Code's to judge.
      if (!Array.isArray(groups) || !groups.some(isObj)) continue;
      if (!HOOK_EVENTS.has(event)) {
        report(unknownEvent(event), line);
        continue;
      }
      for (const g of groups) {
        if (!isObj(g)) continue;
        const m = matcherIssue(event, g["matcher"]);
        if (m) report(m, fmLine(doc, "hooks", String(g["matcher"])));
      }
    }
  }

  if (role === "agent") {
    const v = data["skills"];
    const list = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? v.split(",") : [];
    const missing = list.map((s) => s.trim()).filter((s) => s && !s.includes(":") && !skills.has(s.toLowerCase()));
    if (missing.length) {
      const shown = missing.slice(0, 3).map((s) => q(s, 60)).join(", ");
      report(
        {
          severity: "info",
          rule: "agent-skill-missing",
          message: `skills: ${shown}${missing.length > 3 ? ` and ${missing.length - 3} more` : ""} ${missing.length === 1 ? "is" : "are"} not a skill in this repo, so Claude Code preloads nothing for ${missing.length === 1 ? "it" : "them"} unless the skill is installed in each user's ~/.claude/skills or a plugin; use the skill's name (its folder name), or add the skill to .claude/skills`,
        },
        fmLine(doc, "skills", missing[0]!),
      );
    }
  }
}

/** A project subagent, any number of subfolders down: the .claude/agents folder, then the rest of the path. */
const AGENT_IN_PROJECT = /^((?:.*?\/)?\.claude\/agents\/)(.+)$/;

interface AgentHooksProblem {
  what: string;
  fix: string;
  event?: string;
}

/**
 * The first thing in a subagent's hooks that stops Claude Code loading the subagent, or null. Only the
 * shapes seen to do it: an unknown event name is skipped whatever its value, and so are null and [].
 */
function agentHooksProblem(hooks: unknown): AgentHooksProblem | null {
  if (hooks === undefined || hooks === null) return null;
  if (!isObj(hooks)) {
    const is = Array.isArray(hooks) ? "a list" : "a single value";
    return { what: `hooks is ${is}, not a mapping of event names`, fix: "Delete the hooks line if there are no hooks, or list the groups under an event such as PreToolUse:" };
  }
  const fix = `Write a list of groups under the event, each with an optional matcher and a hooks list of handlers that have a type`;
  for (const [event, groups] of Object.entries(hooks)) {
    if (!HOOK_EVENTS.has(event) || groups === null) continue;
    if (!Array.isArray(groups)) return { what: `${event} is not a list of groups`, fix, event };
    for (const g of groups) {
      if (!isObj(g) || !Array.isArray(g["hooks"])) return { what: `A ${event} group has no hooks list`, fix, event };
      if (g["hooks"].some((h) => isObj(h) && h["type"] === undefined)) return { what: `A ${event} handler has no type`, fix, event };
    }
  }
  return null;
}

/**
 * Subagents under one .claude/agents folder that share a name: Claude Code loads one of them. Nested
 * .claude/agents folders are left alone, since the closest one winning is documented and useful. So
 * are exact copies, where it does not matter which is loaded, and files that are not loaded anyway.
 */
function checkAgentNames(ctx: CheckContext): void {
  const byName = new Map<string, Array<{ doc: Doc; rel: string }>>();
  for (const doc of ctx.docs) {
    if (doc.kind.kind !== "claude-agent" || !doc.frontmatter.present) continue;
    const m = AGENT_IN_PROJECT.exec(doc.path.replace(/\\/g, "/"));
    const data = doc.frontmatter.data;
    const name = str(data?.["name"])?.trim();
    if (!m || !name || !str(data?.["description"])?.trim() || agentHooksProblem(data?.["hooks"])) continue;
    const key = `${m[1]}\0${name}`;
    const list = byName.get(key) ?? [];
    list.push({ doc, rel: m[2]! });
    byName.set(key, list);
  }
  for (const list of byName.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => (a.rel < b.rel ? -1 : 1));
    const first = list[0]!;
    const other = list.find((x) => x.doc.text !== first.doc.text);
    if (!other) continue;
    const rest = list.filter((x) => x !== other).map((x) => q(x.rel, 80));
    const name = str(other.doc.frontmatter.data!["name"])!.trim();
    ctx.report(
      other.doc.path,
      {
        line: other.doc.frontmatter.keyLines["name"] ?? 1,
        severity: "warning",
        rule: "agent-name-duplicate",
        message: `name ${q(name, 60)} is also used by ${rest.slice(0, 3).join(", ")}${rest.length > 3 ? ` and ${rest.length - 3} more` : ""} in the same .claude/agents folder, and the files differ. Claude Code loads only one of them and says which only in its debug log; give each its own name, or delete the ones you don't want`,
      },
      { kind: other.doc.kind.kind },
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Hooks, shared by settings files and frontmatter

function unknownEvent(event: string): Omit<Issue, "line"> {
  const near = nearestEvent(event);
  return {
    severity: "warning",
    rule: "hook-event-unknown",
    message: `${q(event, 60)} is not a hook event, so Claude Code skips these hooks and they never run${near ? `; did you mean ${near}?` : "; see the event list at code.claude.com/docs/en/hooks"}`,
  };
}

/** Plain-name alternatives in a matcher, or null when it is a real regular expression. */
function matcherNames(m: string): string[] | null {
  if (/^[A-Za-z0-9_\- ,|]*$/.test(m)) return m.split(/[|,]/).map((s) => s.trim()).filter(Boolean);
  // ^(Edit|MultiEdit)$ is a regex, but anchored at both ends each alternative is still a whole name.
  // Unanchored ones match inside other names (Edit matches NotebookEdit), so they are left alone.
  const a = /^\^\(?([A-Za-z0-9_]+(?:\|[A-Za-z0-9_]+)*)\)?\$$/.exec(m);
  return a ? a[1]!.split("|") : null;
}

function matcherIssue(event: string, matcher: unknown): Omit<Issue, "line"> | null {
  if (HOOK_EVENTS.get(event) !== "tool" || typeof matcher !== "string") return null;
  const m = matcher.trim();
  if (m === "" || m === "*") return null;
  const names = matcherNames(m);
  if (!names) return null;
  // mcp__memory on its own is an exact string and matches no tool (hooks docs, Match MCP tools).
  const bareMcp = names.filter((n) => /^mcp__[^_].*$/.test(n) && !/^mcp__.+?__./.test(n));
  const hits = problems(names.filter((n) => !n.startsWith("mcp__")));
  if (!hits.length && !bareMcp.length) return null;
  const parts = [...(hits.length ? [summarize(hits)] : []), ...bareMcp.slice(0, 2).map((n) => `${q(n, 60)} is a server name, not a tool, so it matches nothing (write ${n}__.* for every tool from that server)`)];
  const dead = hits.length + bareMcp.length;
  const all = dead === names.length;
  return {
    severity: all || hits.some((h) => h.problem.kind === "case") || bareMcp.length ? "warning" : "info",
    rule: "claude-tool-name-unknown",
    message: `${event} matcher ${q(m, 60)}: ${parts.join("; ")}. Matchers compare the exact tool name, so ${all ? "this hook never runs" : `that part never matches`}`,
  };
}

// ---------------------------------------------------------------------------------------------
// Settings files (include "config")

interface FileCtx {
  ctx: CheckContext;
  rel: string;
  root: JsonNode;
  locate: (node: JsonNode) => JsonLocation;
  lines: string[];
  /** Folder ${CLAUDE_PROJECT_DIR} or ${CLAUDE_PLUGIN_ROOT} points at, root-relative ("" for the root). */
  base: string;
  plugin: boolean;
  /** .claude/settings.local.json */
  local: boolean;
}

function emit(fc: FileCtx, ptr: Array<string | number>, issue: Omit<Issue, "line">, useKey = true): void {
  const node = fc.locate(nodeAt(fc.root, ptr.length ? "/" + ptr.map((p) => pointerKey(String(p))).join("/") : "") ?? fc.root);
  const line = useKey && node.keyLine !== undefined ? node.keyLine : node.line;
  const column = useKey && node.keyColumn !== undefined ? node.keyColumn : node.column;
  const sameLine = node.endLine === line;
  fc.ctx.report(
    fc.rel,
    { ...issue, line, column, endLine: sameLine ? node.endLine : line, endColumn: sameLine ? node.endColumn : (fc.lines[line - 1] ?? "").length + 1 },
    { kind: "agent-config", lineText: (l) => fc.lines[l - 1] ?? "" },
  );
}

const SETTINGS_FILE = /^(?:(.*)\/)?\.claude\/settings\.json$/;
const PLUGIN_HOOKS = /^(?:(.*)\/)?hooks\/hooks\.json$/;

async function checkSettingsFiles(ctx: CheckContext, names: readonly string[], plugins: readonly string[]): Promise<void> {
  const files: Array<{ rel: string; base: string; plugin: boolean; local: boolean }> = [];
  const push = (rel: string): void => {
    const lower = rel.toLowerCase();
    if (files.some((f) => f.rel === rel) || files.length >= MAX_FILES) return;
    const s = SETTINGS_FILE.exec(rel);
    if (s) return void files.push({ rel, base: s[1] ?? "", plugin: false, local: false });
    if (lower === AGENT_CONFIG_LOCAL_FILE) return void files.push({ rel, base: "", plugin: false, local: true });
    const h = PLUGIN_HOOKS.exec(rel);
    if (h && plugins.includes(h[1] ?? "")) files.push({ rel, base: h[1] ?? "", plugin: true, local: false });
  };
  if (ctx.discovered) {
    for (const n of names) push(n);
    if (ctx.include.has("config-local") && names.includes(AGENT_CONFIG_LOCAL_FILE)) push(AGENT_CONFIG_LOCAL_FILE);
  } else {
    for (const t of ctx.otherTargets) {
      const lex = ctx.sandbox.lexical(t);
      if (!lex || lex.root !== ctx.sandbox.primary) continue;
      const rel = lex.rel;
      const before = files.length;
      if (rel.toLowerCase() === AGENT_CONFIG_LOCAL_FILE && !ctx.include.has("config-local")) continue;
      // A named hooks.json counts as a plugin's when the folder above it has .claude-plugin/.
      if (PLUGIN_HOOKS.test(rel)) {
        const base = PLUGIN_HOOKS.exec(rel)![1] ?? "";
        const p = await ctx.sandbox.probe(path.posix.join(base, ".claude-plugin/plugin.json"), ctx.sandbox.primary.real);
        if (p.state === "ok") files.push({ rel, base, plugin: true, local: false });
      } else push(rel);
      if (files.length > before) ctx.claim(t);
    }
  }
  for (const f of files) {
    if (ctx.deadline.expired) return;
    let text: string;
    try {
      const opened = await ctx.sandbox.openAs("agent-config", f.rel, { grants: ctx.include });
      text = new TextDecoder("utf-8").decode(opened.buf);
    } catch (e) {
      if (e instanceof UserError) continue;
      throw e;
    }
    const parsed = parseJsonMap(text, {});
    // A file that does not parse is reported by config-json-invalid (root settings) or not at all.
    if (!parsed.ok || !isObj(parsed.value)) continue;
    const lines = text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
    const fc: FileCtx = { ctx, rel: f.rel, root: parsed.root, locate: parsed.locate, lines, base: f.base, plugin: f.plugin, local: f.local };
    const doc = parsed.value;
    if (!f.plugin) {
      checkKeys(fc, doc);
      await checkPermissions(fc, doc);
    }
    await checkHooks(fc, doc);
  }
}

// --- Keys -----------------------------------------------------------------------------------

const KEY_BY_LOWER: ReadonlyMap<string, string> = new Map([...SETTINGS_KEYS.keys()].map((k) => [k.toLowerCase(), k]));

const SCOPE_WORDS: Record<Exclude<KeyScope, "any">, string> = {
  "user-managed": "user settings (~/.claude/settings.json) and managed settings",
  managed: "managed settings that an organization deploys",
  global: "~/.claude.json",
  "user-local-managed": "user, local (.claude/settings.local.json) and managed settings",
  user: "user settings (~/.claude/settings.json)",
};

function checkKeys(fc: FileCtx, doc: Obj): void {
  for (const key of Object.keys(doc)) {
    if (key === "mcpServers") {
      emit(fc, [key], {
        severity: "warning",
        rule: "claude-settings-key-ignored",
        message: "mcpServers in a settings file is not read: Claude Code starts no server from it and prints no warning. Move the servers to .mcp.json at the project root (claude mcp add --scope project does it)",
      });
      continue;
    }
    if (key === "includeCoAuthoredBy") {
      const att = doc["attribution"];
      const overridden = isObj(att) && (att["commit"] !== undefined || att["pr"] !== undefined);
      emit(fc, [key], {
        severity: overridden ? "warning" : "info",
        rule: "claude-settings-key-ignored",
        message: overridden
          ? "includeCoAuthoredBy is ignored because attribution.commit or attribution.pr is set; delete it and set the attribution text there (an empty string hides it)"
          : 'includeCoAuthoredBy is deprecated; Claude Code still honors false here, but the replacement is attribution: { "commit": "", "pr": "" }',
      });
      continue;
    }
    const scope = SETTINGS_KEYS.get(key);
    if (scope === undefined) {
      const right = KEY_BY_LOWER.get(key.toLowerCase());
      emit(fc, [key], right
        ? { severity: "warning", rule: "claude-settings-key-ignored", message: `${q(key, 60)} is not a Claude Code setting, so it is skipped: keys are case-sensitive, write ${right}` }
        : { severity: "info", rule: "claude-settings-key-ignored", message: `${q(key, 60)} is not in Claude Code's settings reference (read 23 December 2026, version 2.1.355), and Claude Code skips keys it does not know without a warning; remove it, or move it to the file of the tool that reads it` });
      continue;
    }
    if (scope === "any") continue;
    if (scope === "user-local-managed" && fc.local) continue;
    emit(fc, [key], {
      severity: "info",
      rule: "claude-settings-key-ignored",
      message: `${key} is read only from ${SCOPE_WORDS[scope]}, not from a project settings file, so it has no effect here (settings reference, Scope column)`,
    });
  }
}

// --- Permissions ----------------------------------------------------------------------------

/** Tools whose path rules Claude Code accepts but never matches (permissions docs); Edit and Read rules cover them. */
const PATH_RULE_INSTEAD: Record<string, string> = { Write: "Edit", NotebookEdit: "Edit", MultiEdit: "Edit", Glob: "Read", Grep: "Read" };

/** Folders at the top of a Unix or macOS disk that a project seldom has. */
const DISK_ROOTS = new Set(["etc", "usr", "home", "root", "proc", "Users", "Volumes"]);

/**
 * The disk folder a Read or Edit path with one leading slash was most likely meant for, or null. Only
 * in allow does /tmp count: deny Read(/tmp/**) is a normal way to keep a project's own tmp out.
 */
function diskRoot(content: string, list: "allow" | "ask" | "deny"): string | null {
  const m = /^\/([A-Za-z]+)(?:\/|$)/.exec(content);
  if (!m) return null;
  const top = m[1]!;
  return DISK_ROOTS.has(top) || (top === "tmp" && list === "allow") ? top : null;
}

/** $CLAUDE_PROJECT_DIR/x and $HOME/x in the form a path rule understands, or null. */
function withoutVariable(content: string): { variable: string; path: string } | null {
  const m = /^\$(?:(CLAUDE_PROJECT_DIR|HOME)|\{(CLAUDE_PROJECT_DIR|HOME)\})(\/.*)$/s.exec(content);
  if (!m) return null;
  const variable = (m[1] ?? m[2])!;
  return { variable: `$${variable}`, path: (variable === "HOME" ? "~" : "") + m[3]! };
}

async function checkPermissions(fc: FileCtx, doc: Obj): Promise<void> {
  const perms = doc["permissions"];
  if (!isObj(perms)) return;
  for (const list of ["allow", "ask", "deny"] as const) {
    const arr = perms[list];
    if (!Array.isArray(arr)) continue;
    for (let i = 0; i < arr.length; i++) {
      const r: unknown = arr[i];
      if (typeof r !== "string" || !r.trim()) continue;
      const issue = ruleIssue(r.trim(), list) ?? (await slashIssue(fc, r.trim(), list));
      if (issue) emit(fc, ["permissions", list, i], issue, false);
    }
  }
}

const noEffect = (list: "allow" | "ask" | "deny"): string => (list === "deny" ? "this blocks nothing" : list === "ask" ? "this never prompts" : "this allows nothing");

/** Read(/etc/**): one leading slash is the project folder, not the disk. Quiet when the project has that folder. */
async function slashIssue(fc: FileCtx, rule: string, list: "allow" | "ask" | "deny"): Promise<Omit<Issue, "line"> | null> {
  const m = /^(Read|Edit)\((.+)\)$/s.exec(rule);
  const content = m?.[2]!.trim();
  const top = content ? diskRoot(content, list) : null;
  if (!m || !content || !top) return null;
  const sb = fc.ctx.sandbox;
  if ((await sb.probe(path.posix.join(fc.base, top), sb.primary.real)).state !== "missing") return null;
  return {
    severity: "warning",
    rule: "claude-permission-rule-dead",
    message: `${q(rule, 60)} is not about /${top} on the disk: in project settings a single leading / is the project folder, which has no ${top} here, so ${noEffect(list)}. Write ${q(`${m[1]}(/${content})`, 70)}, with two slashes, for the absolute path`,
  };
}

function ruleIssue(rule: string, list: "allow" | "ask" | "deny"): Omit<Issue, "line"> | null {
  const m = /^([^()\s]+)(?:\((.*)\))?$/s.exec(rule);
  if (!m) {
    if (!/^[^()\s]+\(/.test(rule)) return null;
    return { severity: "warning", rule: "claude-permission-rule-dead", message: `${q(rule, 60)} is not a valid rule, so Claude Code skips it: rules are Tool or Tool(content) and must end at the closing ")"` };
  }
  const tool = m[1]!;
  const content = m[2];
  if (tool.startsWith("mcp__")) {
    const parts = tool.split("__");
    const server = parts[1] ?? "";
    if (tool.includes(":")) {
      return { severity: "warning", rule: "claude-permission-rule-dead", message: `${q(rule, 60)} matches no tool: ":*" is only a suffix for Bash rules, so after an MCP prefix it is a literal colon. Write ${q(`mcp__${server}`, 60)} or ${q(`mcp__${server}__*`, 60)} for every tool from that server` };
    }
    if (list === "allow" && /[*?]/.test(server)) {
      return { severity: "warning", rule: "claude-permission-rule-dead", message: `${q(rule, 60)} is skipped: an allow rule must name the MCP server, and a wildcard is allowed only in the tool part, as in mcp__github__*` };
    }
    return null;
  }
  const p = toolNameProblem(tool);
  if (p) {
    return {
      severity: p.kind === "removed" ? "info" : "warning",
      rule: "claude-tool-name-unknown",
      message: `permissions.${list}: ${q(rule, 60)} matches nothing because ${describe(tool, p)}`,
    };
  }
  if (tool === "Bash" && content !== undefined) {
    const before = /^(.*):\*$/s.exec(content.trim())?.[1];
    // \* is an asterisk on purpose, so plain text is what the author wants.
    if (before !== undefined && /(?:^|[^\\])\*/.test(before)) {
      // Deny and ask only: a live allow rule in place of a dead one would approve more than today.
      // "git push * :*" means a colon followed by anything (delete a remote branch), so keep the colon.
      // A command can hold a password, so it is quoted with secrets masked, and then not rewritten.
      const secrets = permissionSecrets(rule);
      const better = list === "allow" || secrets.length || before.endsWith("*") ? null : before.endsWith(" ") ? `Bash(${before}:**)` : `Bash(${before}*)`;
      return {
        severity: "warning",
        rule: "claude-permission-rule-dead",
        message: `${q(maskSecrets(rule, secrets), 60)} does not work as a pattern: with ":*" at the end Claude Code compares everything before it as plain text, so the earlier * stands for a real asterisk and in practice ${noEffect(list)}. ${better ? `Write ${q(better, 70)}` : 'Use * on its own, without ":*"'}`,
      };
    }
  }
  const viaVariable = (tool === "Read" || tool === "Edit" || PATH_RULE_INSTEAD[tool]) && content ? withoutVariable(content.trim()) : null;
  if (viaVariable) {
    return {
      severity: "warning",
      rule: "claude-permission-rule-dead",
      message: `${q(rule, 60)} never matches: Claude Code does not expand ${viaVariable.variable} in a permission rule, so ${noEffect(list)}. Write ${q(`${PATH_RULE_INSTEAD[tool] ?? tool}(${viaVariable.path})`, 70)}`,
    };
  }
  const instead = PATH_RULE_INSTEAD[tool];
  if (instead && content !== undefined && content.trim() !== "" && content.trim() !== "*") {
    return {
      severity: "warning",
      rule: "claude-permission-rule-dead",
      message: `${q(rule, 60)} never matches: Claude Code checks file paths against ${instead}(path) rules only, so ${list === "deny" ? "this does not block anything" : list === "ask" ? "this never prompts" : "this allows nothing"}. Write ${q(`${instead}(${content})`, 70)} instead${/^\/[^/]/.test(content.trim()) ? ", and note that a single leading / is relative to the settings file's project; //tmp/** is the absolute form" : ""}`,
    };
  }
  return null;
}

// --- Hooks ----------------------------------------------------------------------------------

async function checkHooks(fc: FileCtx, doc: Obj): Promise<void> {
  const hooks = doc["hooks"];
  if (hooks === undefined) return;
  if (!isObj(hooks)) {
    emit(fc, ["hooks"], { severity: "error", rule: "claude-hook-shape", message: "hooks must be an object of event names, so Claude Code does not load this file; see the format at code.claude.com/docs/en/hooks" });
    return;
  }
  for (const [event, groups] of Object.entries(hooks)) {
    if (!HOOK_EVENTS.has(event)) {
      emit(fc, ["hooks", event], unknownEvent(event));
      continue;
    }
    if (!Array.isArray(groups)) {
      emit(fc, ["hooks", event], {
        severity: "warning",
        rule: "claude-hook-shape",
        message: `${event} must be a list of matcher groups, [{ "matcher": ..., "hooks": [{ "type": "command", "command": ... }] }], so Claude Code skips every hook under it`,
      });
      continue;
    }
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      if (!isObj(g) || !Array.isArray(g["hooks"])) {
        const flat = isObj(g) && (g["command"] !== undefined || g["type"] !== undefined);
        emit(fc, ["hooks", event, gi], {
          severity: "error",
          rule: "claude-hook-shape",
          message: `${event} entry ${gi + 1} has no "hooks" list${flat ? ` (it is the old flat {"command": ...} shape)` : ""}, and Claude Code then loads nothing from this file: no hooks, no permission rules, no other settings. Wrap the handler: { ${isObj(g) && typeof g["matcher"] === "string" ? '"matcher": ..., ' : ""}"hooks": [{ "type": "command", "command": ... }] }`,
        });
        continue;
      }
      const matcher = g["matcher"];
      if (matcher !== undefined && typeof matcher !== "string") {
        emit(fc, ["hooks", event, gi, "matcher"], {
          severity: "warning",
          rule: "claude-hook-shape",
          message: `The ${event} matcher must be a string such as "Edit|Write", so Claude Code skips this group and its hooks never run. Some older versions dropped every hook in the file over this (anthropics/claude-code issue 75071)`,
        }, false);
        continue;
      }
      const mi = matcherIssue(event, matcher);
      if (mi) emit(fc, ["hooks", event, gi, "matcher"], mi, false);
      const handlers = g["hooks"] as unknown[];
      for (let hi = 0; hi < handlers.length; hi++) {
        const h = handlers[hi];
        if (!isObj(h)) continue;
        const ptr = ["hooks", event, gi, "hooks", hi];
        if (h["type"] === undefined) {
          emit(fc, ptr, { severity: "warning", rule: "claude-hook-shape", message: `This ${event} handler has no "type", so Claude Code skips it; add "type": "command" (or http, mcp_tool, prompt, agent)` }, false);
          continue;
        }
        const cond = str(h["if"]);
        if (cond) {
          const p = toolNameProblem(entryTool(cond));
          if (p) emit(fc, [...ptr, "if"], { severity: "warning", rule: "claude-tool-name-unknown", message: `if: ${describe(entryTool(cond), p)}, so this ${event} hook never runs` }, false);
        }
        if (h["type"] === "command") await checkScript(fc, ptr, h);
      }
    }
  }
}

// --- Hook scripts ---------------------------------------------------------------------------

/** Commands that run a script given as their next argument, so the script needs no execute bit. */
const RUNNERS = /^(?:sh|bash|zsh|dash|ksh|fish|python\d?(?:\.\d{1,2})?|node|nodejs|deno|bun|tsx|ts-node|ruby|perl|php|pwsh|powershell|uv|npx|bunx|pnpm|yarn|npm|source|\.)$/i;
const PLACEHOLDER = /^(?:\$\{?CLAUDE_PROJECT_DIR\}?|\$\{?CLAUDE_PLUGIN_ROOT\}?)(?=\/)/;
/** A path inside the repo or plugin we can check: a placeholder path, ./x, or a relative path with a script extension. */
const SCRIPT_EXT = /\.(?:sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|ps1|php)$/i;

interface ScriptRef {
  /** As written, for the message. */
  shown: string;
  /** Root-relative POSIX path. */
  rel: string;
  /** Run directly (needs the execute bit), or through an interpreter. */
  direct: boolean;
}

function firstSegment(cmd: string): string | null {
  // Only the command before any &&, ||, ;, | or newline, and only if no cd came first.
  const seg = cmd.split(/&&|\|\||;|\||\n/)[0] ?? "";
  if (/\bcd\b/.test(seg)) return null;
  return seg.trim();
}

function words(seg: string): string[] {
  const out: string[] = [];
  for (const m of seg.slice(0, 2048).matchAll(/"((?:[^"\\]|\\.){0,1000})"((?:[^\s"']){0,500})|'([^']{0,1000})'(\S{0,500})|(\S{1,1000})/g)) {
    out.push(m[1] !== undefined ? m[1] + (m[2] ?? "") : m[3] !== undefined ? m[3] + (m[4] ?? "") : m[5]!);
  }
  return out.map((w) => w.replace(/"/g, ""));
}

function resolveRef(fc: FileCtx, raw: string, direct: boolean): ScriptRef | null {
  let p = raw;
  const ph = PLACEHOLDER.exec(p);
  if (ph) {
    // ${CLAUDE_PLUGIN_ROOT} means something only in a plugin's hooks; ${CLAUDE_PROJECT_DIR} anywhere.
    if (/PLUGIN/.test(ph[0]) !== fc.plugin && /PLUGIN/.test(ph[0])) return null;
    p = p.slice(ph[0].length + 1);
  } else {
    if (/[$`~*?{}]/.test(p) || p.startsWith("/") || /^[A-Za-z]:/.test(p) || p.startsWith("-")) return null;
    if (!p.includes("/") || !(SCRIPT_EXT.test(p) || p.startsWith("./"))) return null;
    // A plugin's shell-form hooks run in the user's project, not the plugin folder.
    if (fc.plugin) return null;
  }
  if (/[$`*?{}]/.test(p)) return null;
  const rel = path.posix.normalize(path.posix.join(fc.base, p));
  if (rel.startsWith("..") || rel.startsWith("/")) return null;
  return { shown: raw, rel, direct };
}

function scriptOf(fc: FileCtx, h: Obj): ScriptRef | null {
  const command = str(h["command"]);
  if (!command) return null;
  if (Array.isArray(h["args"])) {
    // Exec form: command is the executable, args the argument vector.
    const args = (h["args"] as unknown[]).filter((a): a is string => typeof a === "string");
    if (RUNNERS.test(path.posix.basename(command))) return args[0] ? resolveRef(fc, args[0], false) : null;
    return resolveRef(fc, command, true);
  }
  // A hook that tests for its own script first means it to be optional.
  if (/(?:\[\[?|\btest)\s+-[efx]\b|\bcommand -v\b|\bwhich\b/.test(command)) return null;
  const seg = firstSegment(command);
  if (!seg) return null;
  const w = words(seg).filter((x) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(x));
  if (!w.length) return null;
  if (RUNNERS.test(path.posix.basename(w[0]!))) {
    // python3 -u script.py: the first argument that is not a flag. uv run, npx tsx: skip the subcommand.
    const rest = w.slice(1).filter((x) => !x.startsWith("-"));
    const cand = rest.find((x) => x.includes("/"));
    return cand ? resolveRef(fc, cand, false) : null;
  }
  return resolveRef(fc, w[0]!, true);
}

/** Generated folders: a script there may be built before the hook runs. */
const GENERATED = /(?:^|\/)(?:dist|build|out|target|node_modules|\.venv|venv)\//;

async function checkScript(fc: FileCtx, ptr: Array<string | number>, h: Obj): Promise<void> {
  const ref = scriptOf(fc, h);
  if (!ref || GENERATED.test(ref.rel + "/")) return;
  const sb = fc.ctx.sandbox;
  const probe = await sb.probe(ref.rel, sb.primary.real);
  if (probe.state === "outside") return;
  const block = h["onFailure"] === "block";
  if (probe.state === "missing") {
    emit(fc, [...ptr, "command"], {
      severity: block ? "error" : "warning",
      rule: "hook-script-missing",
      message: `${q(ref.shown, 80)} is not in the ${fc.plugin ? "plugin" : "repo"}, so ${block ? 'with onFailure "block" this hook blocks the action every time it fires' : "this hook fails every time it fires and Claude Code carries on without a word"}; commit the script or fix the path`,
    }, false);
    return;
  }
  if (!ref.direct || process.platform === "win32" || !probe.real) return;
  // probe.real is inside the root (the sandbox checked it); only the mode bits are read.
  const st = await fsp.stat(probe.real).catch(() => null);
  if (!st || !st.isFile() || (st.mode & 0o111) !== 0) return;
  emit(fc, [...ptr, "command"], {
    severity: block ? "error" : "warning",
    rule: "hook-script-not-executable",
    message: `${q(ref.shown, 80)} is run directly but is not executable, so the hook fails with "permission denied" and does nothing; run git update-index --chmod=+x on it (and chmod +x), or call it through its interpreter, as in ${pasteable(ref.rel) ? `"bash ${ref.rel}"` : "bash followed by its path"}`,
  }, false);
}
