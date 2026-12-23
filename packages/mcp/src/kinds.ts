// Recognises steering files by path and says when each one loads.

export type Kind =
  | "claude-md"
  | "agents-md"
  | "gemini-md"
  | "skill"
  | "claude-agent"
  | "claude-command"
  | "claude-rule"
  | "cursor-rule"
  | "cursor-legacy"
  | "grok-rule"
  | "windsurf-rule"
  | "cline-rule"
  | "kiro-steering"
  | "copilot-instructions"
  | "copilot-scoped"
  | "prompt-file"
  | "custom-agent"
  | "review-md"
  | "memory-index"
  | "memory-topic"
  | "markdown"
  // Reserved for later tracks; classify() does not return these yet. New classification goes
  // through the WP0 owner (kinds.ts is a shared file).
  | "claude-output-style"
  | "agents-override"
  | "cursor-command"
  | "windsurf-workflow"
  | "cline-workflow"
  // Files the opt-in scans report on: scripts in skill folders, and agent config JSON.
  | "skill-script"
  | "agent-config";

export type LoadGroup = "every-session" | "on-match" | "on-invocation" | "on-demand" | "memory" | "other";

export const LOAD_GROUP_LABEL: Record<LoadGroup, string> = {
  "every-session": "Loads every session",
  "on-match": "Loads on match (paths, globs or applyTo)",
  "on-invocation": "Loads on invocation (skills, commands, agents, prompts)",
  "on-demand": "Loads on demand (nested instruction files, when the agent works in that folder)",
  memory: "Memory",
  other: "Other markdown",
};

/** Short form of the load group for use inside a sentence or a file header. */
export const LOAD_SHORT: Record<LoadGroup, string> = {
  "every-session": "loads every session",
  "on-match": "loads on match",
  "on-invocation": "loads on invocation",
  "on-demand": "loads on demand",
  memory: "memory",
  other: "not loaded by agents",
};

/** What each kind is, in words a person reads. */
export const KIND_LABEL: Record<Kind, string> = {
  "claude-md": "Claude Code instructions",
  "agents-md": "AGENTS.md instructions",
  "gemini-md": "Gemini CLI instructions",
  skill: "skill",
  "claude-agent": "Claude Code subagent",
  "claude-command": "Claude Code command",
  "claude-rule": "Claude Code rule",
  "cursor-rule": "Cursor rule",
  "cursor-legacy": "legacy .cursorrules",
  "grok-rule": "Grok Build Terminal UI rule (plain .md)",
  "windsurf-rule": "Devin (Windsurf) rule",
  "cline-rule": "Cline rule",
  "kiro-steering": "Kiro steering file",
  "copilot-instructions": "Copilot instructions",
  "copilot-scoped": "Copilot scoped instructions",
  "prompt-file": "Copilot prompt file",
  "custom-agent": "Copilot custom agent",
  "review-md": "code review instructions (REVIEW.md)",
  "memory-index": "memory index",
  "memory-topic": "memory topic",
  markdown: "markdown",
  "claude-output-style": "Claude Code output style",
  "agents-override": "AGENTS.override.md instructions",
  "cursor-command": "Cursor command",
  "windsurf-workflow": "Windsurf workflow",
  "cline-workflow": "Cline workflow",
  "skill-script": "skill script",
  "agent-config": "agent config",
};

/** Display names for the tool ids used in results. */
export const TOOL_NAME: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "gemini-cli": "Gemini CLI",
  cursor: "Cursor",
  "grok-tui": "Grok Build Terminal UI",
  copilot: "Copilot",
  windsurf: "Devin Desktop (Windsurf)",
  cline: "Cline",
  kiro: "Kiro",
};

export interface Classified {
  kind: Kind;
  tools: string[];
  load: LoadGroup;
  note?: string;
}

/**
 * Whether a file sits where Claude Code keeps auto memory: under a second --root, or under
 * .claude/projects/<project>/memory/. Claude Code reads auto memory only from
 * ~/.claude/projects/<project>/memory/, so only files there count toward its session budget.
 */
export function inMemoryFolder(rel: string, extraRoot: boolean): boolean {
  return extraRoot || /(?:^|\/)\.claude\/projects\/[^/]+\/memory\//.test(rel);
}

/** Classifies a root-relative POSIX path. Content-dependent refinement happens in refineLoad. */
export function classify(rel: string, memory = false): Classified {
  const parts = rel.split("/");
  const base = parts[parts.length - 1] ?? "";
  const lower = base.toLowerCase();
  const dirs = parts.slice(0, -1);
  const atRoot = dirs.length === 0;
  const inDotClaudeRoot = dirs.length === 1 && dirs[0] === ".claude";
  const has = (seq: string[]): boolean => {
    for (let i = 0; i + seq.length <= dirs.length; i++) if (seq.every((s, k) => dirs[i + k] === s)) return true;
    return false;
  };

  // Who reads CLAUDE.md and AGENTS.md (rechecked 22 December 2026):
  // - Claude Code memory docs (#agents-md): from v2.1.277 Claude Code reads AGENTS.md directly when there
  //   is no CLAUDE.md, .claude/CLAUDE.md or CLAUDE.local.md in the working folder or above it, and a
  //   subfolder's AGENTS.md once Claude reads a file there and that folder has none of the three.
  // - Grok Build (formerly Cursor), https://docs.grok.com/build/agents-window/help/customization/rules:
  //   the Agents Window reads CLAUDE.md "the same way it reads AGENTS.md", always applied. The Terminal
  //   UI (https://docs.grok.com/build/features/project-rules) reads AGENTS.md, AGENT.md, CLAUDE.md and
  //   CLAUDE.local.md from the repo root down to the working folder.
  // Claude Code memory docs list ./CLAUDE.md, ./.claude/CLAUDE.md and ./CLAUDE.local.md; .claude/CLAUDE.local.md is not a location it reads.
  if (base === "CLAUDE.local.md" && inDotClaudeRoot) {
    return { kind: "claude-md", tools: [], load: "other", note: "Claude Code does not read CLAUDE.local.md inside .claude/; move it to the project root" };
  }
  if (base === "CLAUDE.md" || base === "CLAUDE.local.md") {
    // Grok Build reads CLAUDE.md in a folder, not in .claude/; the Agents Window does not list CLAUDE.local.md.
    // Devin CLI rules page: CLAUDE.md is read like AGENTS.md, as an always-on rule.
    // Devin CLI changelog v3000.18.2 (22 December 2026): "A project's .claude/CLAUDE.md is now loaded as an always-on rule".
    const tools = inDotClaudeRoot ? (base === "CLAUDE.md" ? ["claude-code", "windsurf (Devin CLI v3000.18.2 and later)"] : ["claude-code"]) : base === "CLAUDE.md" ? ["claude-code", "cursor", "grok-tui", "windsurf"] : ["claude-code", "grok-tui (unless .gitignore covers it)"];
    return atRoot || inDotClaudeRoot
      ? { kind: "claude-md", tools, load: "every-session" }
      : { kind: "claude-md", tools, load: "on-demand", note: "Loads when Claude works in this folder" };
  }
  if (base === "AGENTS.md") {
    return atRoot || inDotClaudeRoot
      ? { kind: "agents-md", tools: ["codex", "cursor", "grok-tui", "copilot", "windsurf", "gemini-cli (if configured)", "claude-code (when no CLAUDE.md or CLAUDE.local.md is in the start folder or above it; otherwise only through @AGENTS.md)"], load: "every-session" }
      : { kind: "agents-md", tools: ["codex", "cursor", "grok-tui", "copilot", "windsurf", "claude-code (once Claude reads a file here, when no CLAUDE.md or CLAUDE.local.md shadows it)"], load: "on-demand", note: "The closest AGENTS.md to the edited file applies" };
  }
  if (base === "GEMINI.md") {
    return atRoot
      ? { kind: "gemini-md", tools: ["gemini-cli"], load: "every-session" }
      : { kind: "gemini-md", tools: ["gemini-cli"], load: "on-demand" };
  }
  if (base === "REVIEW.md") return classifyReviewMd(dirs);
  if (base === "SKILL.md") {
    // Cline v4.1.29 and CLI 3.0.77 (16 December 2026): "the model now sees each skill's description".
    return { kind: "skill", tools: ["claude-code", "codex", "cursor", "copilot", "gemini-cli", "cline"], load: "on-invocation", note: "name and description load every session in the skill listing; the body loads when the skill runs" };
  }
  if (base === "MEMORY.md") {
    return { kind: "memory-index", tools: ["claude-code"], load: "memory", note: "First 200 lines or 25,000 characters load every session" };
  }
  if (lower.endsWith(".md") && has([".claude", "agents"])) return { kind: "claude-agent", tools: ["claude-code"], load: "on-invocation" };
  if (lower.endsWith(".md") && has([".claude", "commands"])) return { kind: "claude-command", tools: ["claude-code"], load: "on-invocation" };
  // Grok Build Terminal UI: plain .md files directly in .claude/rules load every session too, frontmatter stripped.
  const directIn = (a: string, b: string): boolean => dirs.length >= 2 && dirs[dirs.length - 2] === a && dirs[dirs.length - 1] === b;
  if (lower.endsWith(".md") && has([".claude", "rules"])) return { kind: "claude-rule", tools: directIn(".claude", "rules") ? ["claude-code", "grok-tui (every session, paths ignored)"] : ["claude-code"], load: "every-session" };
  if (lower.endsWith(".mdc") && has([".cursor", "rules"])) return { kind: "cursor-rule", tools: directIn(".cursor", "rules") ? ["cursor", "grok-tui"] : ["cursor"], load: "on-invocation" };
  // Grok Build Terminal UI (project-rules docs, read 22 December 2026): every *.md in .grok/rules/, and the
  // plain *.md directly in .cursor/rules/ "for compatibility", load in full every session with frontmatter
  // stripped; subfolders are not searched. The Agents Window ignores .md files in .cursor/rules.
  if (lower.endsWith(".md") && (directIn(".grok", "rules") || directIn(".cursor", "rules"))) {
    const note = dirs[0] === ".grok" || dirs[0] === ".cursor"
      ? "Grok Build's Terminal UI loads this in full every session, frontmatter stripped; the Agents Window reads only .mdc rules"
      : "In a subfolder: Grok Build's Terminal UI loads it when a session starts in this folder or below";
    return { kind: "grok-rule", tools: ["grok-tui"], load: dirs.length === 2 ? "every-session" : "on-demand", note };
  }
  // Kiro steering docs: workspace steering is .kiro/steering/ in the project root. A .kiro folder
  // further down belongs to whichever workspace is opened there.
  if (lower.endsWith(".md") && has([".kiro", "steering"])) {
    return dirs[0] === ".kiro" && dirs[1] === "steering"
      ? { kind: "kiro-steering", tools: ["kiro"], load: "every-session" }
      : { kind: "kiro-steering", tools: ["kiro"], load: "on-demand", note: "In a subfolder: applies when Kiro opens that folder as the workspace" };
  }
  // Only the project's own root files load every session; copies in subfolders (templates, examples,
  // nested packages) apply when the editor works in that folder, if at all.
  const nestedNote = "In a subfolder: applies when the editor works there, not every session";
  // Devin Desktop (formerly Windsurf) and Devin CLI share one harness. Customizations page and CLI rules
  // page, read 22 December 2026: rule files go in .devin/rules/*.md (trigger frontmatter like
  // .windsurf/rules), .devin/global_rules.md is "a single always-on file", and the legacy
  // .windsurf/rules/*.md, .windsurf/global_rules.md and .windsurfrules are still imported. Both read
  // at the workspace root and in each folder down to the working folder.
  if (lower.endsWith(".md") && (has([".devin", "rules"]) || (dirs[dirs.length - 1] === ".devin" && lower === "global_rules.md") || (dirs[dirs.length - 1] === ".windsurf" && lower === "global_rules.md"))) {
    const rootLevel = dirs[0] === ".devin" || dirs[0] === ".windsurf";
    const legacy = dirs.includes(".windsurf");
    const note = rootLevel ? (legacy ? "Legacy Windsurf location, still imported by Devin" : undefined) : "In a subfolder: Devin reads it when it works in this folder or below";
    return { kind: "windsurf-rule", tools: ["windsurf"], load: rootLevel ? "every-session" : "on-demand", ...(note ? { note } : {}) };
  }
  if (lower === ".cursorrules") return atRoot ? { kind: "cursor-legacy", tools: ["cursor"], load: "every-session", note: "Legacy format; Cursor recommends .cursor/rules/*.mdc" } : { kind: "cursor-legacy", tools: ["cursor"], load: "on-demand", note: nestedNote };
  if (lower === ".windsurfrules" || (lower.endsWith(".md") && has([".windsurf", "rules"]))) {
    const rootLevel = atRoot || (dirs[0] === ".windsurf" && dirs[1] === "rules");
    return rootLevel ? { kind: "windsurf-rule", tools: ["windsurf"], load: "every-session" } : { kind: "windsurf-rule", tools: ["windsurf"], load: "on-demand", note: nestedNote };
  }
  // Cline docs (getting-started/config): .clinerules/workflows/*.md are workflows run on demand, not rules.
  if (lower.endsWith(".md") && has([".clinerules", "workflows"])) return { kind: "cline-rule", tools: ["cline"], load: "on-invocation", note: "Cline workflow: runs when you invoke it" };
  if (lower === ".clinerules" || (lower.endsWith(".md") && dirs.includes(".clinerules"))) return { kind: "cline-rule", tools: ["cline"], load: "every-session" };
  if (rel === ".github/copilot-instructions.md") return { kind: "copilot-instructions", tools: ["copilot"], load: "every-session" };
  if (lower.endsWith(".instructions.md")) return { kind: "copilot-scoped", tools: ["copilot"], load: "on-match" };
  if (lower.endsWith(".prompt.md")) return { kind: "prompt-file", tools: ["copilot"], load: "on-invocation" };
  if (lower.endsWith(".agent.md") || lower.endsWith(".chatmode.md") || (lower.endsWith(".md") && has([".github", "agents"]))) {
    return { kind: "custom-agent", tools: ["copilot"], load: "on-invocation" };
  }
  // Topic files: anything in a memory location, or in a memory/ folder at the top of the root. A deeper
  // folder that happens to be called memory (src/lib/memory/README.md) is ordinary markdown.
  if (lower.endsWith(".md") && (memory || (dirs.length === 1 && dirs[0] === "memory"))) return { kind: "memory-topic", tools: ["claude-code"], load: "memory", note: "Loads when the agent reads it from the memory index" };
  return { kind: "markdown", tools: [], load: "other" };
}

/**
 * Folder names Code Review skips a REVIEW.md in or below, matched against whole folder names at any
 * depth, ignoring case. Code Review docs, "When a subdirectory REVIEW.md doesn't apply" (read 23
 * December 2026): https://code.claude.com/docs/en/code-review-customize
 */
export const REVIEW_SKIP_DIRS: ReadonlySet<string> = new Set([
  "test", "tests", "__tests__", "testdata", "fixtures", "__fixtures__", "golden", "corpus", "snapshots", "__snapshots__",
  "example", "examples", "sample", "samples", "demo", "demos",
  "generated",
  "vendor", "third_party", "third-party", "thirdparty", "node_modules", "bower_components", "external", "extern", "deps", "godeps", "pods", "carthage", "site-packages", "contrib",
]);

/** The first folder on a REVIEW.md's path that makes Code Review skip it, as written, or null. */
export function reviewSkipDir(dirs: readonly string[]): string | null {
  return dirs.find((d) => REVIEW_SKIP_DIRS.has(d.toLowerCase())) ?? null;
}

// REVIEW.md (read 23 December 2026). Claude Code's Code Review and its local /code-review (v2.1.333 and
// later for the root file, v2.1.334 for subfolder files) read it when a review runs, never in a coding
// session: https://code.claude.com/docs/en/code-review-customize and .../code-review-local. GitHub's
// custom instructions support page lists REVIEW.md for Copilot code review, without saying which
// folders: https://docs.github.com/en/copilot/reference/custom-instructions-support
function classifyReviewMd(dirs: string[]): Classified {
  if (dirs.length === 0) {
    return { kind: "review-md", tools: ["claude-code (Code Review, and /code-review in v2.1.333 and later)", "copilot (code review on GitHub.com)"], load: "on-invocation", note: "Read when a code review runs, not in coding sessions" };
  }
  const skip = reviewSkipDir(dirs);
  // Never read by any review, so not a steering file (fixtures and examples often hold one). The
  // review-md-skipped-dir check finds these by name.
  if (skip) return { kind: "markdown", tools: [], load: "other" };
  const scope = dirs.join("/");
  return {
    kind: "review-md",
    tools: ["claude-code (Code Review on a protected branch, and /code-review in v2.1.334 and later)"],
    load: "on-demand",
    note: `Adds review checks for changes under ${scope}/ only${scope === ".claude" ? "; the whole-repo file is REVIEW.md at the repository root" : ""}`,
  };
}

export function isSteering(kind: Kind): boolean {
  return kind !== "markdown";
}

type Data = Record<string, unknown> | null;

const truthy = (v: unknown): boolean => v === true || v === "true";
const nonEmpty = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : typeof v === "string" ? v.trim().length > 0 : v !== undefined && v !== null);

/** Refines the load group from frontmatter, for kinds whose load depends on it. */
export function refineLoad(c: Classified, data: Data, rel = ""): Classified {
  const nested = rel !== "" && !rel.startsWith(".cursor/");
  if (c.kind === "claude-rule") {
    return data && nonEmpty(data["paths"]) ? { ...c, load: "on-match", note: "Loads when Claude works with files matching paths" } : { ...c, load: "every-session" };
  }
  if (c.kind === "cursor-rule") {
    if (nested) return { ...c, load: "on-demand", note: "Nested rule: applies when Cursor works with files in this folder" };
    if (data && truthy(data["alwaysApply"])) return { ...c, load: "every-session", note: "Rule type: Always Apply" };
    if (data && nonEmpty(data["globs"])) return { ...c, load: "on-match", note: "Rule type: Apply to Specific Files (globs)" };
    if (data && nonEmpty(data["description"])) return { ...c, load: "on-invocation", note: "Rule type: Apply Intelligently (description)" };
    return { ...c, load: "on-invocation", note: "Rule type: Apply Manually, only when @-mentioned" };
  }
  // Cline rules docs: paths frontmatter ("an array of glob patterns") scopes a rule; paths: [] never activates.
  if (c.kind === "cline-rule" && c.load === "every-session" && data && data["paths"] !== undefined) {
    if (Array.isArray(data["paths"]) && data["paths"].length === 0) return { ...c, load: "other", note: "paths is empty, so Cline never applies this rule" };
    if (nonEmpty(data["paths"])) return { ...c, load: "on-match", note: "Applies when Cline works with files matching paths" };
  }
  // Kiro steering docs: inclusion is always (the default), fileMatch, manual or auto.
  if (c.kind === "kiro-steering" && data && c.load === "every-session") {
    const mode = data["inclusion"];
    if (mode === "fileMatch") return { ...c, load: "on-match", note: "inclusion: fileMatch, loads when Kiro works with files matching fileMatchPattern" };
    if (mode === "manual") return { ...c, load: "on-invocation", note: "inclusion: manual, loads when you type #name or pick it from the / menu" };
    if (mode === "auto") return { ...c, load: "on-invocation", note: "inclusion: auto, loads when the request matches its description" };
  }
  if (c.kind === "windsurf-rule" && data && c.load === "every-session") {
    const t = String(data["trigger"] ?? "");
    if (t === "glob") return { ...c, load: "on-match" };
    if (t === "model_decision" || t === "manual") return { ...c, load: "on-invocation" };
  }
  return c;
}
