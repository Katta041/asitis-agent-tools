// What asitis lint says after the summary: the files a clean run checked, and one line on what the
// repo's agents load when a session starts. The second is for a person at a terminal. It is not
// printed when stdout is a pipe or a file, so the Action, pre-commit, CI logs and scripts that read
// the text format get the same lines on every run.

import type { Deadline } from "../discover.js";
import { dp } from "../escape.js";
import { TOOL_NAME } from "../kinds.js";
import { loadContext, plan, totals, type LoadContext, type ToolId } from "../load/index.js";
import { fileName } from "../load/view.js";
import type { Sandbox } from "../paths.js";
import { AGENT_CONFIG_FILES, UNREAD_MCP_FILES } from "../policy/agent-config.js";
import type { ProjectResult } from "../project.js";
import { fmtTokens } from "../tokens.js";

const n = (x: number): string => x.toLocaleString("en-US");
/** Files named after a clean run. */
const NAMES = 5;
/** Agents named in the closing line. */
const AGENTS = 2;

/** "Checked CLAUDE.md, AGENTS.md and 3 more." or "" when the user named the files or there is something to report. */
export function checkedLine(p: Pick<ProjectResult, "discovered" | "results">, open: number): string {
  if (!p.discovered || open || !p.results.length) return "";
  const paths = p.results.slice(0, NAMES).map((r) => fileName(r.path));
  const more = p.results.length - NAMES;
  if (more > 0) return `Checked ${paths.join(", ")} and ${n(more)} more.`;
  return `Checked ${paths.length > 1 ? `${paths.slice(0, -1).join(", ")} and ${paths[paths.length - 1]}` : paths[0]}.`;
}

/**
 * For a run that found no steering files: the agent settings and MCP files here that asitis reads only
 * when asked, and the command that reads them. "" when there are none. Looks at names and sizes, and
 * opens nothing. `rootArg` null: the root can't go in a command, so the line says what to add instead.
 */
export async function configHint(sandbox: Sandbox, project: Pick<ProjectResult, "walk">, rootArg: string | null): Promise<string> {
  const here: string[] = [];
  for (const rel of [...AGENT_CONFIG_FILES, ...UNREAD_MCP_FILES]) {
    const p = await sandbox.probe(rel, sandbox.primary.real);
    if (p.state === "ok" && p.size) here.push(rel);
  }
  // Settings of a project in a subfolder, which the scan reads too.
  for (const rel of project.walk?.names ?? []) if (/\/\.claude\/settings\.json$/.test(rel)) here.push(rel);
  if (!here.length) return "";
  const names = here.slice(0, 3).map(dp);
  const more = here.length - names.length;
  const list = more ? `${names.join(", ")} and ${n(more)} more` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]!;
  return `There ${here.length === 1 ? "is" : "are"} ${list}, which asitis reads only when you ask: ${rootArg === null ? "add --include config to this command" : `npx -y asitis lint --include config${rootArg}`}`;
}

/**
 * The agents this repo is set up for, going by the files it has. AGENTS.md on its own counts for Codex
 * only: Claude Code, Copilot and others read it too, but naming all of them says nothing about the repo.
 */
export function agentsUsed(ctx: LoadContext): ToolId[] {
  const out = new Set<ToolId>();
  for (const d of ctx.docs) {
    if (d.file.root !== ctx.sandbox.primary) continue;
    const rel = d.file.rel;
    const k = d.kind.kind;
    if (k === "claude-md" || k === "claude-rule" || k === "claude-command" || k === "claude-agent" || /(?:^|\/)\.claude\//.test(rel)) out.add("claude-code");
    else if (k === "agents-md" || k === "agents-override") out.add("codex");
    else if (k === "gemini-md") out.add("gemini-cli");
    else if (k === "cursor-rule" || k === "cursor-legacy") out.add("cursor");
    else if (k === "copilot-instructions" || k === "copilot-scoped") out.add("copilot");
    else if (k === "kiro-steering") out.add("kiro");
  }
  return [...out];
}

/**
 * "Claude Code loads about 26k tokens from 43 files when a session starts, Codex about 2.3k from 1.
 * See which: npx -y asitis loads". Empty when nothing loads at the start. Reuses the lint's walk and
 * parsed files, so it opens only files the lint didn't.
 */
export async function loadsLine(sandbox: Sandbox, project: ProjectResult, rootArg: string | null, deadline: Deadline): Promise<string> {
  // A partial walk would give a wrong total.
  if (!project.walk || project.walk.aliasCut) return "";
  const ctx = await loadContext(sandbox, deadline, project.walk, project.docs);
  const loading: Array<{ tool: ToolId; tokens: number; files: number }> = [];
  for (const tool of agentsUsed(ctx)) {
    const t = totals(await plan(ctx, "", tool));
    if (t.launchTokens > 0) loading.push({ tool, tokens: t.launchTokens, files: t.launchSteps });
  }
  if (!loading.length || deadline.expired) return "";
  loading.sort((a, b) => b.tokens - a.tokens);
  const name = (t: ToolId): string => TOOL_NAME[t] ?? t;
  const [first, ...rest] = loading.slice(0, AGENTS);
  const files = `${n(first!.files)} ${first!.files === 1 ? "file" : "files"}`;
  const others = rest.map((x) => `, ${name(x.tool)} ${fmtTokens(x.tokens).replace(/ tokens$/, "")} from ${n(x.files)}`).join("");
  return `${name(first!.tool)} loads ${fmtTokens(first!.tokens)} from ${files} when a session starts${others}. See which: ${rootArg === null ? "run npx -y asitis loads in that folder" : `npx -y asitis loads${rootArg}`}`;
}
