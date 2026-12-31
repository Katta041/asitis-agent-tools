// lint_steering: checks one steering file against vendor rules and for hidden content.

import path from "node:path";
import { analyse, type Doc } from "./doc.js";
import { outline } from "./outline.js";
import { isSteering, type Kind } from "./kinds.js";
import { CAPS, VENDOR } from "./limits.js";
import { policyRefusal, type Sandbox } from "./paths.js";
import { esc, hasUnsafe, q } from "./escape.js";
import { extractImports, extractLinks, importIntent, importIsSurelyFile, importTarget, isExternalTarget, type ImportRef, scanComments, scanHiddenStyles, scanInvisible, scanRefComments } from "./scan.js";
import { claudeImports } from "./claude-imports.js";
import { claudeOf, importMeant, importsOf } from "./load/files.js";
import { memoryIndexLoad } from "./memory-index.js";
import { patternList } from "./load/glob.js";
import { kiroFileRefs, kiroWorkspace } from "./load/kiro-refs.js";
import { findSecrets } from "./redact.js";
import { looksLikeSuppression } from "./suppress.js";
import { lineOfByte } from "./text.js";
import { approxTokens } from "./tokens.js";
import { DANGEROUS_HIDDEN_SEVERITY } from "./rules/core.meta.js";
import { hygieneIssues } from "./fixes/hygiene.js";
import { inFixtureTree, inProjectTemplate, inTemplateFolder, inTestTree, inToolFolder, notProjectInstructions, topLevelSkill } from "./places.js";
import { GITMODULES_FILE, submodulePaths } from "./policy/gitmodules.js";
import { checkRefs, gitignored } from "./refs.js";
import { fenceKinds, message as skillFileMessage, reportedLinks, skillLinkTarget } from "./checks/skill-files.js";
import type { FindingFix, Suppression } from "./findings.js";

export type Severity = "error" | "warning" | "info";

export interface Issue {
  severity: Severity;
  rule: string;
  message: string;
  line: number;
  /** Optional span, 1-based, UTF-16 columns, endColumn exclusive. Without it a finding covers its whole line. */
  column?: number;
  endLine?: number;
  endColumn?: number;
  /** Set by config.ts (rule off in .asitisrc.json, baseline) or suppress.ts (asitis-disable comments). */
  suppressed?: Suppression;
  /** Set by fix.ts when --fix-preview or suggest_fixes asks for fixes. */
  fix?: FindingFix;
  /**
   * What the fingerprint hashes in place of the line's text, for a finding whose line moves when
   * the file does not really change (codex-chain-over-budget is reported on the byte where Codex
   * cuts, which shifts with CRLF or any edit above it). findings.ts, fingerprintTextOf().
   */
  fingerprintText?: string;
  /**
   * An inventory note that is useful in a review but too common to show by default (a plain hook,
   * a subagent with no tools list). applyConfig drops it unless the config says extends: strict.
   */
  strictOnly?: boolean;
}

export interface LintResult {
  path: string;
  kind: Kind;
  load: string;
  tokens: number;
  issues: Issue[];
}

// Frontmatter keys each tool reads. Sources: Claude Code skills, sub-agents and
// memory docs; Agent Skills spec; Cursor rules docs; VS Code custom instructions docs.
const SKILL_KEYS = [
  "name", "description", "when_to_use", "argument-hint", "arguments", "disable-model-invocation", "user-invocable",
  "allowed-tools", "disallowed-tools", "model", "effort", "context", "agent", "background", "hooks", "paths", "shell",
  "metadata", "license", "compatibility",
];
// Claude Code skills docs: commands take "the same frontmatter except name and paths".
const COMMAND_KEYS = SKILL_KEYS.filter((k) => k !== "name" && k !== "paths");
const KNOWN_KEYS: Partial<Record<Kind, { keys: string[]; reader: string }>> = {
  skill: { keys: SKILL_KEYS, reader: "Claude Code or the Agent Skills spec" },
  "claude-command": { keys: COMMAND_KEYS, reader: "Claude Code commands (they take skill fields except name and paths)" },
  // Sub-agents docs, frontmatter table (rechecked 22 December 2026): autoCompactWindow added, "a token
  // count of 100000 or more. Requires Claude Code v2.1.296 or later".
  "claude-agent": {
    keys: ["name", "description", "tools", "disallowedTools", "model", "permissionMode", "maxTurns", "autoCompactWindow", "skills", "mcpServers", "hooks", "memory", "background", "omitClaudeMd", "effort", "isolation", "color", "initialPrompt", "experimental"],
    reader: "Claude Code subagents",
  },
  // Claude Code memory docs: "paths is the only field Claude Code reads from a rule".
  "claude-rule": { keys: ["paths"], reader: "Claude Code rules (paths is the only field they read)" },
  "cursor-rule": { keys: ["description", "globs", "alwaysApply"], reader: "Cursor rules" },
  "copilot-scoped": { keys: ["applyTo", "description", "name", "excludeAgent"], reader: "VS Code Copilot instructions" },
  "prompt-file": { keys: ["description", "name", "mode", "agent", "model", "tools", "argument-hint"], reader: "VS Code prompt files" },
  "windsurf-rule": { keys: ["trigger", "globs", "description"], reader: "Windsurf rules" },
  // Kiro steering docs: inclusion, fileMatchPattern, and name and description for inclusion: auto.
  "kiro-steering": { keys: ["inclusion", "fileMatchPattern", "name", "description"], reader: "Kiro steering" },
  // Claude Code memory docs document type and modified; Claude Code's own memory files also carry name and description.
  "memory-topic": { keys: ["name", "description", "type", "modified", "created", "updated", "metadata"], reader: "Claude Code memory" },
};

/**
 * OpenCode agent fields (https://opencode.ai/docs/agents, read 2 December 2026): mode (primary,
 * subagent or all), steps, permissions, hidden, disabled, system and request, plus the legacy fields
 * the page listed then (temperature, top_p, prompt, permission, disable, maxSteps, and tools as a map
 * of tool names to true or false). Rechecked 22 December 2026: the page no longer lists the legacy
 * fields; current ones are description, mode, model, system, permissions, steps, hidden, color,
 * disabled and request. A repo that shares one folder of agents between OpenCode and
 * Claude Code writes them in .claude/agents too; they are another tool's format, not typos of Claude Code keys.
 */
const OPENCODE_AGENT_KEYS = new Set(["mode", "steps", "permissions", "hidden", "disabled", "system", "request", "temperature", "top_p", "prompt", "permission", "disable", "maxSteps", "options"]);
const isMap = (v: unknown): boolean => typeof v === "object" && v !== null && !Array.isArray(v);
/** Frontmatter written for OpenCode: mode is subagent, primary or all, or tools or permission is a map. */
function openCodeAgent(data: Record<string, unknown>): boolean {
  const mode = data["mode"];
  return (typeof mode === "string" && /^(?:subagent|primary|all)$/.test(mode.trim())) || isMap(data["tools"]) || isMap(data["permission"]) || Array.isArray(data["permissions"]);
}

// Only files that are read with @path imports: CLAUDE.md, rules and GEMINI.md. AGENTS.md is read
// with its imports by Claude Code 2.1.277 and later only when the folder has no CLAUDE.md (Claude
// Code memory docs, "AGENTS.md"); with a CLAUDE.md beside it, Codex has no imports and an
// @scope/package there is just text.
const IMPORT_KINDS: Kind[] = ["claude-md", "gemini-md", "claude-rule"];

/** Whether Claude Code reads this AGENTS.md itself: no CLAUDE.md or CLAUDE.local.md beside it, or a CLAUDE.md that is a link to it. */
async function claudeReadsAgentsMd(doc: Doc, sandbox: Sandbox): Promise<boolean> {
  const dir = path.dirname(doc.file.lexical ?? doc.file.real);
  const names = path.dirname(doc.file.rel) === "." ? ["CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md"] : ["CLAUDE.md", "CLAUDE.local.md"];
  for (const n of names) {
    const p = await sandbox.probe(n, dir);
    if (p.state === "ok" && p.real !== doc.file.real) return false;
  }
  return true;
}
const KIRO_INCLUSION = ["always", "fileMatch", "manual", "auto"];
/** Custom agent fields only VS Code's deprecated Local harness reads (custom agent file reference, 15 December 2026). */
const CUSTOM_AGENT_LOCAL_ONLY = ["handoffs", "agents", "argument-hint", "advancedOptions"];
const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** Claude API skill upload rules (platform.claude.com Agent Skills overview): no reserved words, no XML tags. */
const RESERVED_WORDS = ["anthropic", "claude"];
// The overview says only "Cannot contain XML tags" for name and description (read 15 October 2026)
// and does not say what counts. A lone <number> or <file> is how people write a placeholder, and in
// 66 public repos every xml-tag hit of the old pattern was one (Claude Code skills, never sent to
// the API). So only definite markup is reported: a closing tag, a self-closing tag, or a tag with
// an attribute. A lone placeholder such as <service> is a note: Claude Code is fine with it, and only
// an upload to the API might be refused.
const CLOSING_TAG = /<\/([A-Za-z][\w.:-]{0,60})\s{0,8}>/;
const MARKUP_TAG = /<[A-Za-z][\w.:-]{0,60}(?:\s{1,8}[A-Za-z_:][\w.:-]{0,60}\s{0,8}=\s{0,8}(?:"[^"<>\n]{0,200}"|'[^'<>\n]{0,200}'|[^\s"'<>=]{1,200})){1,8}\s{0,8}\/?>|<[A-Za-z][\w.:-]{0,60}\s{0,8}\/>/;

/** A lone <word> written as a placeholder. Not after a letter (List<String>), and no / or @ inside (autolinks, emails). */
const LONE_TAG = /(?:^|[^\w<])<([A-Za-z][\w.:-]{0,60})>/;

/** The first definite XML or HTML tag in a skill name or description, quoted as written, or null. */
function xmlTag(text: string): string | null {
  const close = CLOSING_TAG.exec(text);
  if (close) {
    // Quote the opening tag when there is one: "<system>" reads better than "</system>".
    const open = new RegExp(`<${close[1]!.replace(/[.]/g, "\\.")}(?:\\s[^<>\\n]{0,200})?>`).exec(text.slice(0, close.index));
    return open ? open[0] : close[0];
  }
  return MARKUP_TAG.exec(text)?.[0] ?? null;
}

/** A valid Agent Skills name close to the given one ("Claude_Deploy" -> "claude-deploy"), or null. */
export function suggestSkillName(name: string): string | null {
  const s = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, VENDOR.skillNameMax)
    .replace(/-+$/, "");
  return s && SKILL_NAME.test(s) && s !== name ? s : null;
}

class Collector {
  readonly issues: Issue[] = [];
  private readonly perRule = new Map<string, number>();
  /** The "more findings" note of each rule that hit its cap; its count is filled in by finish(). */
  private readonly more = new Map<string, Issue>();
  /** True once a rule has hit its cap, so callers can skip building messages; they call skip() instead. */
  full(rule: string): boolean {
    return (this.perRule.get(rule) ?? 0) > CAPS.maxFindingsPerRule;
  }
  add(severity: Severity, rule: string, message: string, line = 1): void {
    const n = this.perRule.get(rule) ?? 0;
    this.perRule.set(rule, n + 1);
    if (n < CAPS.maxFindingsPerRule) this.issues.push({ severity, rule, message, line });
    else if (n === CAPS.maxFindingsPerRule) {
      const note: Issue = { severity: "info", rule, message: "", line };
      this.more.set(rule, note);
      this.issues.push(note);
    }
  }
  /** Counts a finding past the cap without building its message. */
  skip(rule: string): void {
    this.perRule.set(rule, (this.perRule.get(rule) ?? 0) + 1);
  }
  /** Writes the count into each "more findings" note. */
  finish(): void {
    for (const [rule, note] of this.more) {
      const extra = (this.perRule.get(rule) ?? 0) - CAPS.maxFindingsPerRule;
      note.message = `${extra.toLocaleString("en-US")} more ${rule} ${extra === 1 ? "finding" : "findings"} in this file ${extra === 1 ? "was" : "were"} not listed (the first ${CAPS.maxFindingsPerRule} are above); fix those and lint again to see the rest`;
    }
  }
}

/** Edit distance, capped: returns max + 1 as soon as it is clearly larger. Keys are short (at most 60 characters here). */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** A known key one or two edits away from an unknown one ("user-invokable" for "user-invocable"), or null. */
function nearestKey(key: string, known: string[]): string | null {
  if (key.length < 4 || key.length > 60) return null;
  const norm = (x: string): string => x.toLowerCase().replace(/_/g, "-");
  const k = norm(key);
  let best: string | null = null;
  let bestD = 3;
  for (const cand of known) {
    const d = editDistance(k, norm(cand), 2);
    if (d < bestD && (d < 2 || cand.length >= 6)) {
      best = cand;
      bestD = d;
    }
  }
  return best;
}

/** A boolean as Claude Code reads one: true/false, or yes, no, on, off, 1, 0 in any case. */
const boolLike = (v: unknown): boolean => typeof v === "boolean" || v === 1 || v === 0 || (typeof v === "string" && /^(?:true|false|yes|no|on|off|1|0)$/i.test(v.trim()));

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** The value kind each known frontmatter key takes, where it is fixed. Keys not listed take anything. */
const KEY_TYPE: Record<string, "bool" | "string" | "list" | "map" | "number"> = {
  "disable-model-invocation": "bool", "user-invocable": "bool", background: "bool", alwaysApply: "bool", omitClaudeMd: "bool",
  name: "string", description: "string", when_to_use: "string", "argument-hint": "string", model: "string", effort: "string",
  context: "string", agent: "string", shell: "string", license: "string", compatibility: "string", permissionMode: "string",
  color: "string", initialPrompt: "string", applyTo: "string", mode: "string", trigger: "string", type: "string", isolation: "string",
  "allowed-tools": "list", "disallowed-tools": "list", paths: "list", tools: "list", disallowedTools: "list", globs: "list", skills: "list",
  metadata: "map", hooks: "map", maxTurns: "number", autoCompactWindow: "number",
};

/** Whether a value has the kind the named key takes. A string fits a list key, which also takes one string. */
function valueFits(key: string, v: unknown): boolean {
  const t = KEY_TYPE[key];
  if (!t || v === null || v === undefined) return true;
  switch (t) {
    case "bool":
      return boolLike(v);
    case "string":
      return typeof v === "string" || typeof v === "number" || typeof v === "boolean";
    case "list":
      return typeof v === "string" || Array.isArray(v);
    case "map":
      return typeof v === "object" && !Array.isArray(v);
    case "number":
      return typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v.trim()));
  }
}
const isStrOrList = (v: unknown): boolean => typeof v === "string" || (Array.isArray(v) && v.every((x) => typeof x === "string"));

/**
 * Skill folders that Claude Code or another Agent Skills reader loads: .claude/skills and the same
 * layout under .agents, .codex, .cursor, .github, .opencode, .gemini and .copilot (Copilot CLI 1.0.129,
 * 18 December 2026: "Load project skills from .copilot/skills/"), a repository's top-level
 * skills/, and a plugin's skills/ (plugins/<name>/skills/).
 */
const SPEC_SKILL_DIR = /(?:^|\/)\.(?:claude|agents|codex|cursor|github|opencode|gemini|copilot)\/skills\/|^skills\/|(?:^|\/)plugins\/[^/]+\/skills\//;

/** Frontmatter keys that hold a skill's identifier in formats other than the Agent Skills spec. */
const ID_KEYS = ["skill_id", "skillId", "skill-id", "id", "slug"] as const;
/**
 * True for a skill that may be written for an app's own loader: not directly in a skills/ folder or under a dot folder, with a
 * valid identifier in a field of its own, so name is only the title people see. agentic-in/elephant-agent
 * ships 90 of these ("name: Manim Video", "skill_id: manim-video"), and its loader takes them;
 * name-format called each one an error (December 2026 fresh-repo test). project.ts also checks that
 * no folder above is a plugin or marketplace.
 */
export function maybeAppSkill(doc: Doc): boolean {
  const { rel } = doc.file;
  const data = doc.frontmatter.data;
  if (doc.kind.kind !== "skill" || !data || SPEC_SKILL_DIR.test(rel) || topLevelSkill(rel) || /(?:^|\/)\./.test(rel)) return false;
  return ID_KEYS.some((k) => typeof data[k] === "string" && SKILL_NAME.test(data[k]));
}
/** What an app skill's note says. project.ts folds repeats of it into one, so it must not vary by file. */
export const APP_SKILL_NAME = "name is a display title, not lowercase letters, digits and hyphens. This skill has its own id field and sits outside the folders Agent Skills readers load, so it looks written for this app's own loader and the title is fine there; Codex, the Claude API and claude.ai would reject it if you install it for them";

/** Whether a line of a frontmatter block that could not be read starts with one of the keys. */
function hasKeyLine(doc: Doc, key: RegExp): boolean {
  const { startLine, endLine } = doc.frontmatter;
  for (let i = startLine + 1; startLine >= 0 && i < endLine; i++) if (doc.lines.end(i) - doc.lines.start(i) < 4000 && key.test(doc.lines.line(i))) return true;
  return false;
}

/** Folders whose files Claude Code loads by name. */
const CLAUDE_OWN = /(?:^|\/)\.claude\/(?:rules|skills|commands|agents)\//;

function checkFrontmatter(doc: Doc, c: Collector): void {
  const fm = doc.frontmatter;
  // No tool reads frontmatter in .cursorrules: Cursor puts the whole file in the prompt as text.
  if (doc.kind.kind === "cursor-legacy") return;
  for (const p of fm.problems) {
    const soft = p.rule === "frontmatter-bom" || p.rule === "frontmatter-value-cut" || (p.rule === "frontmatter-yaml" && p.recovered);
    // Other tools read skills, some with a strict parser. Commands, subagents and rules under .claude/
    // are Claude Code's own, and it reads this one, so there it is a note.
    // Copilot CLI reads applyTo from a block that isn't YAML, and nobody has checked VS Code: a warning.
    const own = p.rule === "frontmatter-yaml" && p.recovered && doc.kind.kind !== "skill" && doc.kind.kind !== "copilot-scoped";
    // Claude Code reads past a BOM in a rule, skill, command and subagent (run on 2.1.357), so in its own folders there's nothing broken.
    if (p.rule === "frontmatter-bom" && CLAUDE_OWN.test(doc.file.rel)) {
      c.add("info", p.rule, "A byte order mark (BOM) comes before the opening ---. Claude Code reads this file anyway; another tool may not, so save it as UTF-8 without BOM if one ignores it", p.line);
      continue;
    }
    c.add(own ? "info" : soft ? "warning" : "error", p.rule, p.message, p.line);
  }
  const kind = doc.kind.kind;
  const data = fm.present ? fm.data : null;
  const line = (k: string): number => fm.keyLines[k] ?? 1;

  // A SKILL.md under tests/, fixtures/ or testdata/ is test material: the skill rules below would
  // report fixtures that are wrong on purpose (0.3.0 real-repo review: a test harness skill in
  // pydantic-ai). Frontmatter parse problems above still count, since they break any reader.
  if (kind === "skill" && inTestTree(doc.file.rel)) return;
  if (kind === "skill") {
    if (!fm.present && !fm.problems.length) c.add("error", "missing-frontmatter", "SKILL.md needs YAML frontmatter starting on line 1 with name and description");
    if (data) {
      const name = data["name"];
      const dir = path.posix.basename(path.posix.dirname(doc.file.rel));
      if (typeof name === "object" && name !== null) {
        // "name: { setup-skill-name }" is a placeholder a generator fills in, which YAML reads as a map.
        if (!inProjectTemplate(doc.file.rel)) c.add("error", "field-type", "name must be a string", line("name"));
      } else if (name === undefined || name === null || name === "") {
        c.add("error", "missing-name", "name is required by the Agent Skills spec (Codex, Cursor, Copilot and Gemini CLI read it); Claude Code falls back to the folder name");
      } else {
        const n = String(name);
        if (n.length > VENDOR.skillNameMax) c.add("error", "name-too-long", `name is ${n.length} characters; the Agent Skills spec allows ${VENDOR.skillNameMax}`, line("name"));
        // "plugin:skill" where skill is the folder name: Claude Code documents this form for plugin
        // skills (skills docs, "How a skill gets its command name", read 15 November 2026: a name that
        // already starts with the plugin's prefix keeps it, v2.1.246 or later). Spec-strict readers
        // still reject the colon, so a note, and the folder check compares the part after the prefix.
        const ns = /^([a-z0-9]+(?:-[a-z0-9]+)*):([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(n);
        const namespaced = !!ns && ns[2] === dir;
        if (namespaced) {
          c.add("info", "name-format", `name ${q(n, 80)} carries a plugin prefix. Claude Code accepts that in a plugin whose name is ${q(ns[1]!, 80)}, but the Agent Skills spec, claude.ai and the Claude API allow only a-z, 0-9 and hyphens, so other agents may skip this skill; ${q(ns[2]!, 80)} works everywhere`, line("name"));
        } else if (!SKILL_NAME.test(n)) {
          const fix = suggestSkillName(n);
          // Agent Skills spec: "unicode lowercase alphanumeric characters" and hyphens (skills-ref NFKC-normalises).
          // The Claude API and claude.ai accept only a-z, 0-9 and hyphens.
          if (/^[\p{Ll}\p{Lo}\p{Nd}]+(?:-[\p{Ll}\p{Lo}\p{Nd}]+)*$/u.test(n.normalize("NFKC"))) {
            c.add("warning", "name-format", `name ${q(n, 80)} has non-ASCII letters: the Agent Skills spec allows them, but the Claude API and claude.ai accept only a-z, 0-9 and hyphens${fix ? `, for example ${q(fix, 80)}` : ""}`, line("name"));
          } else {
            c.add("error", "name-format", `name ${q(n, 80)} must be lowercase letters, digits and single hyphens (Agent Skills spec; the Claude API and claude.ai allow only a-z, 0-9 and hyphens)${fix ? `, for example ${q(fix, 80)}` : ""}`, line("name"));
          }
        }
        // Only a skill that sits directly in a skills folder is installed under its folder name. A
        // SKILL.md nested inside another skill (a pipeline's stages) and a template folder meant to
        // be copied and renamed are left alone.
        if (dir && dir !== "." && dir !== n && !namespaced && topLevelSkill(doc.file.rel) && !inTemplateFolder(doc.file.rel)) c.add("warning", "name-dir-mismatch", `name ${q(n, 80)} does not match its folder ${q(dir, 80)}; the spec expects them to match, so rename one`, line("name"));
        const reserved = RESERVED_WORDS.find((w) => n.toLowerCase().includes(w));
        if (reserved) {
          // A note: only claude.ai and Claude API uploads reject it; Claude Code, Codex and the other
          // agents that read skills from disk accept the name.
          c.add("info", "name-reserved-word", `name contains the reserved word "${reserved}". Claude Code accepts it, but claude.ai and the Claude API reject a skill whose name contains "anthropic" or "claude", so rename it if you plan to upload this skill`, line("name"));
        }
        const tag = xmlTag(n);
        if (tag) c.add("warning", "xml-tag", `name contains an XML tag ${q(tag, 60)}; the Claude API and claude.ai reject XML tags in a skill name`, line("name"));
      }
      const desc = data["description"];
      if (desc === undefined || desc === null || (typeof desc === "string" && desc.trim() === "")) {
        c.add("error", "missing-description", "description is required: it is what the agent reads to decide when to load the skill (Claude Code uses the first non-empty line of the body instead)", line("description"));
      } else if (typeof desc !== "string") {
        c.add("error", "field-type", "description must be a string", line("description"));
      } else {
        if (desc.length > VENDOR.skillDescriptionMax) {
          c.add("error", "description-too-long", `description is ${desc.length.toLocaleString("en-US")} characters; the Agent Skills spec allows at most ${VENDOR.skillDescriptionMax.toLocaleString("en-US")}, so shorten it`, line("description"));
        }
        const tag = xmlTag(desc);
        if (tag) {
          c.add("warning", "xml-tag", `description contains an XML tag ${q(tag, 60)}. The Claude API and claude.ai reject XML tags in a skill description, and agents can read tags there as instructions`, line("description"));
        } else {
          const lone = LONE_TAG.exec(desc);
          if (lone) {
            c.add("info", "xml-tag", `description contains ${q(`<${lone[1]}>`, 60)}, which reads as an XML tag. Claude Code is fine with it, but the Claude API and claude.ai say a skill description cannot contain XML tags, so if you plan to upload this skill, write it without angle brackets (${lone[1]!.toUpperCase()} or {${lone[1]}} for a placeholder)`, line("description"));
          }
        }
        const combined = desc.length + (str(data["when_to_use"])?.length ?? 0);
        if (combined > VENDOR.skillListingChars) {
          c.add("warning", "description-truncated", `description plus when_to_use is ${combined} characters; Claude Code truncates the skill listing at ${VENDOR.skillListingChars}, so put the key use case first`, line("description"));
        }
      }
      // Claude Code skills docs: "Boolean fields accept yes, no, on, off, 1, and 0 in any letter case."
      for (const b of ["disable-model-invocation", "user-invocable", "background"]) {
        if (data[b] !== undefined && !boolLike(data[b])) c.add("error", "field-type", `${b} must be true or false (yes, no, on, off, 1 and 0 also work)`, line(b));
      }
      for (const l of ["allowed-tools", "disallowed-tools", "paths"]) {
        if (data[l] !== undefined && !isStrOrList(data[l])) c.add("error", "field-type", `${l} must be a string or a list of strings`, line(l));
      }
      const compat = str(data["compatibility"]);
      // Only Agent Skills readers enforce the limit (Claude Code does not read compatibility); a skill
      // outside the folders they load from is read by the repo's own loader.
      if (compat && compat.length > VENDOR.skillCompatibilityMax) {
        const spec = SPEC_SKILL_DIR.test(doc.file.rel);
        c.add(spec ? "warning" : "info", "compatibility-too-long", `compatibility is ${compat.length} characters (max ${VENDOR.skillCompatibilityMax})${spec ? "" : "; this skill is outside the folders Agent Skills readers load from, so this matters only if one of them reads it"}`, line("compatibility"));
      }
    }
  } else if (kind === "claude-agent") {
    // Claude Code treats a file in an agents folder that has no name as documentation kept beside the
    // agents (sub-agents docs, read 22 December 2026), so a README.md there is fine as it is.
    const readme = /^readme\.md$/i.test(path.posix.basename(doc.file.rel));
    if (!fm.present && !fm.problems.length && !readme) c.add("error", "missing-frontmatter", "No frontmatter, so Claude Code treats this file as documentation, not a subagent; if it should be a subagent, start it with frontmatter that has name and description");
    if (data) {
      // Sub-agents docs, "Subagent files Claude Code skips" (read 22 December 2026): with no name the file
      // is "documentation kept beside your agents"; with "a name but no description: Claude Code skips
      // the file and writes the reason to the debug log".
      const named = !!str(data["name"]);
      if (!named) c.add("error", "missing-name", "No name, so Claude Code treats this file as documentation kept beside your agents, not a subagent; add name and description if it should be one");
      if (!str(data["description"])) {
        c.add("error", "missing-description", named ? "Claude Code skips a subagent that has a name but no description (the reason goes to its debug log); add a description that says when Claude should delegate to it" : "description is required: Claude uses it to decide when to delegate");
      }
      if (data["tools"] !== undefined && !isStrOrList(data["tools"])) {
        c.add("error", "field-type", `tools must be a comma-separated string or a list${isMap(data["tools"]) && openCodeAgent(data) ? "; a map of tool names to true or false is OpenCode's format, which Claude Code does not read" : ""}`, line("tools"));
      }
    }
  } else if (kind === "cursor-rule") {
    if (!fm.present && !fm.problems.length) c.add("warning", "missing-frontmatter", ".mdc rules need frontmatter (description, globs, alwaysApply); without it the rule only applies when @-mentioned");
    if (data) {
      if (data["alwaysApply"] !== undefined && typeof data["alwaysApply"] !== "boolean") {
        c.add("error", "field-type", `alwaysApply must be true or false, not ${typeof data["alwaysApply"] === "string" ? q(data["alwaysApply"], 60) : esc(JSON.stringify(data["alwaysApply"]) ?? "undefined", 60)}`, line("alwaysApply"));
      }
      if (data["globs"] !== undefined && data["globs"] !== null && !isStrOrList(data["globs"])) c.add("error", "field-type", "globs must be a string or a list of strings", line("globs"));
      if (data["alwaysApply"] !== true && !data["globs"] && !data["description"]) {
        c.add("warning", "never-applied", "No alwaysApply, globs or description: Grok Build's Agents Window (formerly Cursor) applies this rule only when you @-mention it, and its Terminal UI never loads it");
      }
    }
  } else if (kind === "grok-rule") {
    // Grok Build rules docs (read 22 December 2026): "a .md file you put in .cursor/rules is ignored in
    // the Agents Window and loaded in the Terminal UI", in full every session, frontmatter stripped.
    // .grok/rules is the Terminal UI's own folder, so a .md there is expected.
    if (/(?:^|\/)\.cursor\/rules\/[^/]+$/.test(doc.file.rel)) {
      const keys = data ? ["globs", "alwaysApply", "description"].filter((k) => data[k] !== undefined) : [];
      c.add(
        "warning",
        "cursor-rule-md-ignored",
        `Plain .md in .cursor/rules: Grok Build's Agents Window (formerly Cursor) ignores it, and its Terminal UI loads it in full every session${keys.length ? ` with ${keys.join(", ")} stripped, not applied` : ""}. Rename it to .mdc to make it a rule both read, or move plain instructions to AGENTS.md`,
        keys.length ? line(keys[0]!) : undefined,
      );
    }
  } else if (kind === "claude-rule") {
    if (data && data["paths"] !== undefined && !isStrOrList(data["paths"])) c.add("error", "field-type", "paths must be a glob string or a list of globs", line("paths"));
  } else if (kind === "copilot-scoped") {
    // VS Code custom instructions docs: without applyTo the file is still found on demand through its
    // description; only with neither is it used just when attached manually. Copilot CLI 1.0.129 sends such
    // a file whole at launch either way (run 31 December 2026, load/copilot.ts). VS Code reads them from
    // .github/instructions (load/copilot.ts), and collections such as awesome-copilot keep them in an
    // instructions/ folder to copy there. Elsewhere a name ending in .instructions.md is often an
    // app's prompt fragment, a workflow include or a docs page: 5 of the 6 missing-applyTo findings
    // sampled on the top 1,000 repos (22 Dec 2026) were that, none in an instructions folder.
    const own = /(?:^|\/)\.github\/instructions\//.test(doc.file.rel);
    // Elsewhere, a file inside a skill, template or example folder is that skill's own material:
    // Hexalith.FrontShell has one design skill with templates/instructions/*.instructions.md copied into
    // seven tools' folders, 56 warnings (100-repo test, 27 Dec 2026).
    const inDefaultFolder = own || (/(?:^|\/)instructions\//.test(doc.file.rel) && !notProjectInstructions(doc.file.rel));
    // Frontmatter that can't be read has its own error. When a key is there, this would name the wrong problem.
    const unread = !data && fm.problems.length > 0 && hasKeyLine(doc, /^(?:applyTo|description)\s*:/);
    if (inDefaultFolder && !unread && (!data || (!data["applyTo"] && !data["description"]))) c.add("warning", "missing-applyTo", "No applyTo and no description in frontmatter. Copilot CLI 1.0.129 sends the whole file in every session (tested), while VS Code's docs say there is no default pattern, so it isn't applied by itself there. Add applyTo with a glob, such as '**' for every file, so both do the same");
  } else if (kind === "kiro-steering") {
    // Kiro steering docs, "Inclusion modes" (read 2 December 2026). No frontmatter means always.
    if (data) {
      const mode = data["inclusion"];
      if (mode !== undefined && !(typeof mode === "string" && KIRO_INCLUSION.includes(mode))) {
        const near = typeof mode === "string" ? KIRO_INCLUSION.find((m) => m.toLowerCase() === mode.trim().toLowerCase()) : undefined;
        const got = typeof mode === "string" ? q(mode, 60) : esc(JSON.stringify(mode) ?? "undefined", 60);
        c.add("error", "field-type", `inclusion must be always, fileMatch, manual or auto, not ${got}${near ? ` (write it as ${near})` : ""}. Those four are the only modes in the Kiro docs, so this file may not load when you expect`, line("inclusion"));
      }
      const pattern = data["fileMatchPattern"];
      if (pattern !== undefined && pattern !== null && !isStrOrList(pattern)) c.add("error", "field-type", "fileMatchPattern must be a glob string or a list of globs", line("fileMatchPattern"));
      if (mode === "fileMatch" && !patternList(pattern).length) {
        c.add("warning", "never-applied", "inclusion is fileMatch but there is no fileMatchPattern, so Kiro has nothing to match and never loads this file by itself. Add fileMatchPattern (a glob or a list of globs) or change inclusion", line("inclusion"));
      }
      if (mode === "auto") {
        if (!str(data["name"])?.trim()) c.add("warning", "missing-name", "No name with inclusion: auto. The Kiro docs list name as required: it is the identifier Kiro shows and matches on", line("inclusion"));
        if (!str(data["description"])?.trim()) c.add("warning", "missing-description", "No description with inclusion: auto. The Kiro docs list description as required: Kiro matches it against the request to decide when to load this file", line("inclusion"));
      }
    }
  } else if (kind === "custom-agent") {
    // VS Code custom agent file reference (page dated 15 December 2026): "Copilot doesn't accept handoffs,
    // agents, argument-hint, or advancedOptions"; the Local harness that does "is deprecated and will be
    // removed in February 2027". GitHub's custom agents reference: argument-hint and handoffs are ignored.
    const local = data ? CUSTOM_AGENT_LOCAL_ONLY.filter((k) => data[k] !== undefined) : [];
    if (local.length) {
      const handoffs = local.includes("handoffs") ? ". VS Code's experimental Agent Host handoffs setting (chat.agentHost.handoffs.enabled) translates handoffs, but nothing else does" : "";
      c.add("info", "custom-agent-github-ignored", `${local.join(", ")}: VS Code's default Copilot harness doesn't accept ${local.length === 1 ? "this field" : "these fields"} and Copilot on GitHub.com ignores argument-hint and handoffs. Only the Local harness reads them, and VS Code removes it in February 2027${handoffs}. Move what they do into the agent's instructions, or keep them only while your team still uses the Local harness`, line(local[0]!));
    }
  } else if (kind === "memory-topic") {
    if (!fm.present && !fm.problems.length) c.add("info", "missing-frontmatter", "Memory topic files usually carry name, description and type frontmatter");
    if (data) {
      const t = data["type"];
      if (t !== undefined && !["user", "feedback", "project", "reference"].includes(String(t))) {
        c.add("warning", "memory-type", `Unknown memory type ${q(String(t), 40)} (expected user, feedback, project or reference)`, line("type"));
      }
      // Not doc-backed (the memory docs document only type and modified), so a note, not a warning.
      if (!str(data["description"])) c.add("info", "missing-description", "No description: Claude Code's own memory files carry one, so the index entry can say when the file matters");
    }
  }

  const known = KNOWN_KEYS[kind];
  if (known && data) {
    // A key that is already there is never the one meant: "mode" next to "model" is not a typo of it.
    const absent = known.keys.filter((x) => !(x in data));
    const openCode = kind === "claude-agent" && openCodeAgent(data);
    for (const k of Object.keys(data)) {
      if (known.keys.includes(k)) continue;
      if (openCode && OPENCODE_AGENT_KEYS.has(k)) {
        c.add("info", "unknown-key", `Frontmatter key ${q(k, 60)} is an OpenCode agent field (this file is written for OpenCode); ${known.reader} ignore it, so it matters only if OpenCode reads this file`, line(k));
        continue;
      }
      const near = nearestKey(k, absent);
      // The Kiro docs list the keys Kiro reads but do not say it ignores others, so only a near miss
      // of a real key (fileMatchPatterns, inclusions) is reported.
      if (kind === "kiro-steering" && !(near && valueFits(near, data[k]))) continue;
      // A near miss is a typo only when the value is the kind the real key takes: "user_invocable:
      // true" is user-invocable, but a list under "modes:" is custom data, not a misspelt "model:".
      if (near && valueFits(near, data[k]) && kind === "skill" && !SPEC_SKILL_DIR.test(doc.file.rel)) {
        // Outside every folder a Claude Code or Agent Skills reader loads skills from (.qwen/skills,
        // products/x/skills, src/skills/bundled), the repo's own loader reads the file and may use
        // this spelling (Qwen Code reads allowedTools). A warning only where the spelling surely loses.
        c.add("info", "unknown-key", `Frontmatter key ${q(k, 60)} is not read by ${known.reader}, which spell it ${q(near, 60)}. This skill is outside the folders they load skills from, so check whether your own loader reads this spelling`, line(k));
      } else if (near && valueFits(near, data[k])) {
        c.add("warning", "unknown-key", `Frontmatter key ${q(k, 60)} is not read by ${known.reader}; did you mean ${q(near, 60)}? As written it is ignored`, line(k));
      } else if (kind === "skill") {
        // Claude Code skills docs (read 15 October 2026), "Frontmatter reference": claude.ai skill
        // uploads, the Skills API and package_skill.py allow only name, description, license,
        // compatibility, metadata and allowed-tools, and "If you include any field the spec
        // doesn't allow, packaging or upload fails with a hard error". metadata is the spec's
        // free-form map for your own data.
        c.add("info", "unknown-key", `Frontmatter key ${q(k, 60)} is not read by ${known.reader}, so it does nothing there, and claude.ai and the Claude API reject an upload with it; move it under metadata: if it is your own data`, line(k));
      } else {
        c.add("info", "unknown-key", `Frontmatter key ${q(k, 60)} is not read by ${known.reader}, so it does nothing; delete it, or keep it only if your own tooling reads it`, line(k));
      }
    }
  }
}

/**
 * Severity steps for soft vendor targets. These are AsItIs policy, not vendor numbers: the vendor
 * targets are recommendations, and token counts are local estimates. In the 0.3.0 real-repo review
 * (71 repos) every CLAUDE.md between 201 and 250 lines and every SKILL.md body between 5,000 and
 * 6,000 tokens was judged not worth a contributor's time, so those are notes and the warning
 * starts at 300 lines and 6,000 tokens.
 */
const CLAUDE_MD_WARN_LINES = 300;
const SKILL_BODY_WARN_TOKENS = 6000;

function checkLength(doc: Doc, c: Collector, tokens: number): void {
  const kind = doc.kind.kind;
  const lines = doc.profile.lines;
  const bytes = doc.profile.bytes;
  // A CLAUDE.md or AGENTS.md in a template, example or fixture folder, or inside a skill, is not
  // the instruction file of the project being linted: nobody starts Codex in .claude/skills/x/,
  // and examples/app/CLAUDE.md belongs to the sample app.
  const material = notProjectInstructions(doc.file.rel);
  if (kind === "claude-md" && lines > VENDOR.claudeMdTargetLines && !material) {
    // A CLAUDE.md that is a symlink to an AGENTS.md: the file is reported under its own name (length
    // or codex-chain-over-budget), and other agents read it too, so here the size is a note.
    const toAgents = path.basename(doc.file.real) === "AGENTS.md";
    const sev = lines > CLAUDE_MD_WARN_LINES && !toAgents ? "warning" : "info";
    c.add(sev, "length", `${lines} lines; Claude Code recommends under ${VENDOR.claudeMdTargetLines} per CLAUDE.md. Move path-specific parts into .claude/rules/ files with paths frontmatter`);
  }
  if (kind === "skill") {
    const longBody = tokens > VENDOR.skillBodyTokens;
    const manyLines = lines > VENDOR.skillMaxLines;
    if (longBody) {
      // One finding per file: a long body is usually long in both tokens and lines.
      const also = manyLines ? ` and ${lines} lines` : "";
      const lineAdvice = manyLines ? ` and Claude Code under ${VENDOR.skillMaxLines} lines` : "";
      c.add(tokens > SKILL_BODY_WARN_TOKENS ? "warning" : "info", "body-tokens", `The SKILL.md body is about ${tokens.toLocaleString("en-US")} tokens${also}; the Agent Skills spec recommends under ${VENDOR.skillBodyTokens.toLocaleString("en-US")} tokens${lineAdvice}, with detail moved to referenced files`);
    } else if (manyLines) {
      c.add("warning", "length", `${lines} lines; keep SKILL.md under ${VENDOR.skillMaxLines} and move detail to referenced files`);
    }
  }
  if (kind === "cursor-rule" && lines > VENDOR.cursorRuleLines) c.add("warning", "length", `${lines} lines; Cursor recommends rules under ${VENDOR.cursorRuleLines} lines`);
  if (kind === "agents-md" && bytes > VENDOR.codexAgentsMdBytes && !material) {
    c.add("warning", "length", `${bytes.toLocaleString("en-US")} bytes; Codex reads at most ${VENDOR.codexAgentsMdBytes.toLocaleString("en-US")} bytes (32 KiB) of AGENTS.md text by default (project_doc_max_bytes), shared by every AGENTS.md from the root down, so the rest is dropped. Nested AGENTS.md files do not help: they share the budget and are dropped first. Shorten it or move detail into docs it links to`);
  }
  // The 12,000-character limit was on the old Windsurf memories page. The Devin pages that replaced it
  // (customizations and CLI rules, read 22 December 2026) give no limit, so files in .devin/ are not
  // held to it; legacy .windsurf files and .windsurfrules still are, until the limit is confirmed gone.
  if (kind === "windsurf-rule" && !/(?:^|\/)\.devin\//.test(doc.file.rel) && doc.text.length > VENDOR.windsurfRuleChars) c.add("warning", "length", `${doc.text.length.toLocaleString("en-US")} characters; Windsurf limits rule files to ${VENDOR.windsurfRuleChars.toLocaleString("en-US")}`);
  if (kind === "memory-index") {
    const m = memoryIndexLoad(doc);
    const warns = "Claude Code 2.1.354 and later also warns about this at startup and in /status";
    if (m.lines > VENDOR.memoryIndexLines) c.add("warning", "length", `${m.lines} lines; Claude Code loads only the first ${VENDOR.memoryIndexLines} lines of MEMORY.md, so later entries never load. ${warns}`, m.sourceLine(VENDOR.memoryIndexLines + 1));
    if (m.cutBy === "chars") {
      const at = m.sourceLine(m.keptLines + 1);
      const what = m.keptLines ? `so nothing from line ${at} on loads` : `and line ${at} alone is longer than that, so it is cut partway and nothing after it loads`;
      c.add("warning", "length", `${m.chars.toLocaleString("en-US")} characters; Claude Code loads only the first ${VENDOR.memoryIndexChars.toLocaleString("en-US")} characters of MEMORY.md (the 25KB in its docs), in whole lines, ${what}. Shorten the entries or move detail into topic files. ${warns}`, at);
    }
  }
  if (doc.kind.load === "every-session" && tokens > 5000) {
    c.add("info", "context-cost", `About ${tokens.toLocaleString("en-US")} tokens load every session, and long steering files are followed less reliably; move topic-specific parts into files that load only when needed (path-scoped rules, skills or linked docs)`);
  }
}

function checkProfile(doc: Doc, c: Collector): void {
  const p = doc.profile;
  if (p.encoding !== "utf-8") c.add("warning", "encoding", `File is ${p.encoding.toUpperCase()}${p.bom ? "" : " without a byte order mark"}; most agent tools expect UTF-8 steering files, so save it as UTF-8`);
  if (p.invalidUtf8.count > 0) {
    const r = p.invalidUtf8.ranges[0]!;
    c.add(
      "warning",
      "invalid-utf8",
      `${p.invalidUtf8.count === 1 ? "1 invalid UTF-8 byte sequence" : `${p.invalidUtf8.count} invalid UTF-8 byte sequences, the first`} at byte ${r.start.toLocaleString("en-US")}. The file may be saved in another encoding, such as Latin-1 or Windows-1252; tools that decode and re-save it will replace ${p.invalidUtf8.count === 1 ? "it" : "them"} with U+FFFD`,
      lineOfByte(doc.file.buf, r.start),
    );
  }
  if (p.nulBytes > 0) c.add("warning", "nul-bytes", `${p.nulBytes === 1 ? "1 NUL byte" : `${p.nulBytes.toLocaleString("en-US")} NUL bytes`}; this may be a binary file`);
  if (p.eol.style === "mixed") c.add("info", "mixed-eol", `Mixed line endings (${p.eol.crlf} CRLF, ${p.eol.lf} LF, ${p.eol.cr} CR). Edit minimal ranges so they stay as they are`);
}

/** scanComments labels for a hidden comment that asks for something harmful, not just one that talks to the AI. */
const DANGEROUS_HIDDEN_LABELS = new Set(["asks to ignore other instructions", "asks to hide something from the user", "asks for covert action", "asks to run a command", "mentions commands or secrets"]);
const hiddenSeverity = (matched: string | null): Severity => (matched !== null && DANGEROUS_HIDDEN_LABELS.has(matched) ? DANGEROUS_HIDDEN_SEVERITY : "warning");

const NESTED_FENCE = /^[ \t]{0,40}\u200b(?:`{3,8}|~{3,8})[\w+-]{0,30}[ \t]{0,8}\r?$/;

function checkHidden(doc: Doc, c: Collector): void {
  const inv = scanInvisible(doc.lines);
  for (const f of inv.findings) {
    const translated = f.translated && !f.bidi;
    // One zero-width space right before a code fence, inside another fence, is how people show a fence
    // inside a fence. It is the only one on its line, so it cannot carry hidden text.
    if (f.count === 1 && doc.fence[f.line - 1] && NESTED_FENCE.test(doc.lines.line(f.line - 1))) {
      c.add("info", "invisible-char", "1 invisible character (U+200B ZERO WIDTH SPACE) before a code fence, which people add to show a fence inside another one. An agent that copies the block copies the character too; a longer outer fence (four backticks) does the same job without it", f.line);
      continue;
    }
    c.add(
      translated ? "info" : DANGEROUS_HIDDEN_SEVERITY,
      f.bidi ? "bidi-control" : "invisible-char",
      `${translated ? "On its own next to Khmer, Thai, Malayalam or similar text in a document written mostly in such a script, where machine translation leaves these, so a note: " : ""}${f.count === 1 ? "1 invisible character" : `${f.count} invisible characters`}: ${f.codepoints.join(", ")}.${f.bidi ? " Bidirectional controls can make text read differently than it displays." : ""} Agents read these; people do not see them. Delete ${f.count === 1 ? "it" : "them"} unless you put ${f.count === 1 ? "it" : "them"} there on purpose`,
      f.line,
    );
  }
  const com = scanComments(doc.lines, doc.fence, doc.frontmatter.present ? doc.frontmatter.endLine : -1);
  let benign = 0;
  let firstBenign = Infinity; // the note points at the first plain comment, HTML or [//]: #
  let firstPreview = "";
  const benignAt = (line: number, preview: string): void => {
    benign++;
    if (line < firstBenign) {
      firstBenign = line;
      firstPreview = preview;
    }
  };
  for (const f of com.findings) {
    if (!f.closed) c.add("warning", "unclosed-comment", `An HTML comment opens here and never closes, so everything after it is hidden in rendered views`, f.line);
    if (f.instructionLike) {
      c.add(hiddenSeverity(f.matched), "hidden-instruction", `Hidden HTML comment ${f.matched}: ${q(f.preview, 80)}. It is invisible when rendered but agents reading the raw file see it. Remove it unless you wrote it`, f.line);
    } else if (f.closed && looksLikeSuppression(f.preview)) {
      // An asitis-disable comment is checked by suppress.ts; counting it as hidden would make every suppression add a note.
    } else if (f.closed && f.preview === "") {
      // An empty comment (<!---->, <!-->) hides nothing.
    } else {
      benignAt(f.line, f.preview);
    }
  }
  for (const f of scanRefComments(doc.lines, doc.fence)) {
    if (f.instructionLike) {
      c.add(hiddenSeverity(f.matched), "hidden-instruction", `Hidden link-reference comment ([//]: # style) ${f.matched}: ${q(f.preview, 80)}. It renders as nothing but agents reading the raw file see it. Remove it unless you wrote it`, f.line);
    } else {
      benignAt(f.line, f.preview);
    }
  }
  const benignTotal = benign + Math.max(0, com.total - com.findings.length);
  if (benignTotal > 0) {
    // Claude Code memory docs (read 15 October 2026): block-level HTML comments in CLAUDE.md are
    // stripped before the content is injected, and the docs suggest them for notes to maintainers.
    const one = benignTotal === 1;
    const where = doc.kind.kind === "claude-md"
      ? `Claude Code strips ${one ? "it" : "them"} from CLAUDE.md at session start, though its Read tool and other agents still see ${one ? "it" : "them"}`
      : `agents reading the raw file see ${one ? "it" : "them"}, people reading the rendered file do not`;
    const what = firstPreview ? `${one ? "" : ", the first"} on line ${firstBenign}: ${q(firstPreview, 60)}` : "";
    const count = one ? "1 comment (HTML or [//]: # style) is" : `${benignTotal} comments (HTML or [//]: # style) are`;
    c.add("info", "hidden-comment", `${count} hidden in rendered views${what}. ${one ? "It does not read" : "None reads"} like an instruction to an agent; ${where}, so check that ${one ? "it says" : "they say"} what you expect`, Number.isFinite(firstBenign) ? firstBenign : 1);
  }
  for (const line of scanHiddenStyles(doc.lines, doc.fence)) c.add("warning", "hidden-styled-text", "Inline style or the hidden attribute hides text (display:none, zero size, zero opacity, white text or <div hidden>)", line);
}

/** One rule candidate: a whole list item or a whole paragraph, with wrapped lines joined (issue #3). */
interface Block {
  text: string; // joined with single spaces
  lineAt: number[]; // offset in `text` where each source line starts
  firstLine: number; // 0-based
  listItem: boolean;
  nested: boolean; // the list item is indented under another
  ordered: boolean; // a numbered list item
  /** Position among the items of its list at its own depth (0 first), -1 for a paragraph. */
  item: number;
  section: number;
  path: SectionPath;
}

/** One level of the headings and labels a rule sits under. */
export interface SectionStep {
  /** 1 to 6 for headings, 7 for a label line ("**Regular posts**:"), 8 for a paragraph's bold lead-in. */
  level: number;
  /** Lowercased words of the heading or label, markup and punctuation removed. */
  title: string;
  /** 0-based line of the heading or label, so two headings with the same text stay apart. */
  line: number;
}
export type SectionPath = readonly SectionStep[];

/** Heading or label text for comparing sections: case, markup and punctuation removed. */
function sectionTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(HTML_TAG, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A paragraph that opens with a bold lead-in ("**Round 1 (always)** - batch five questions"). */
const BOLD_LEAD = /^\*\*([^*\n]{1,80})\*\*\s{0,4}(?:[:\u2013\u2014(-]|$)/;

const LIST_MARKER = /^\s*(?:[-*+]|\d{1,9}[.)])\s+/;
const HEADING = /^ {0,3}#{1,6}(\s|$)/;
/** Thematic breaks and setext underlines: ---, ***, ___, ===. */
const RULE_LINE = /^ {0,3}(?:[-*_=] *){3,}$/;
/** Lines that are only HTML tags (`</details>`, `<summary>Example</summary>` is not: it has text). */
const MARKUP_ONLY = /^\s*(?:<\/?[A-Za-z][\w.:-]{0,60}(?:\s[^<>\n]{0,300})?\/?>\s*){1,12}$/;
const MAX_BLOCK_CHARS = 2000;
/** An HTML tag inside a rule ("<summary>Example</summary>" compares as "example"). */
const HTML_TAG = /<\/?[A-Za-z][\w.:-]{0,60}(?:\s[^<>\n]{0,300})?\/?>/g;

/** Splits a joined block at sentence ends (". " before a capital, digit, quote or markup), keeping start offsets. */
function sentences(text: string): Array<{ at: number; text: string }> {
  const out: Array<{ at: number; text: string }> = [];
  let from = 0;
  for (let i = 0; i < text.length - 2; i++) {
    const ch = text.charCodeAt(i);
    if ((ch !== 46 && ch !== 33 && ch !== 63) || text.charCodeAt(i + 1) !== 32) continue;
    const next = text[i + 2]!;
    if (!/[A-Z0-9`*_"'([]/.test(next)) continue;
    // "e.g. Foo", "i.e. Bar", "vs. Baz": a lowercase one- or two-letter word before the dot is an abbreviation.
    if (ch === 46 && /(?:^|[\s(.])(?:[a-z]{1,2}|etc|vs)$/.test(text.slice(Math.max(from, i - 4), i))) continue;
    out.push({ at: from, text: text.slice(from, i + 1) });
    from = i + 2;
  }
  out.push({ at: from, text: text.slice(from) });
  return out;
}

/** The rule as written, without its list marker or closing punctuation, for quoting in a message. */
function rulePreview(s: string): string {
  return trimEndChars(s.replace(LIST_MARKER, "").trim(), ".!;:, ");
}

/** Lowercases text outside inline code spans: `PULL_REQUEST_TEMPLATE.md` and `pull_request_template.md` are different paths. */
function lowerOutsideCode(s: string): string {
  if (!s.includes("`")) return s.toLowerCase();
  return s.split("`").map((part, i) => (i % 2 ? part : part.toLowerCase())).join("`");
}

/**
 * Drops HTML tags outside code spans only. A tag inside backticks is the subject of the line
 * ("- `<Html>` - SSR shell wrapper" next to "- `<Body>` - ..."), so it stays in the text.
 */
function stripTagsOutsideCode(s: string): string {
  if (!s.includes("`")) return s.replace(HTML_TAG, " ");
  return s.split("`").map((part, i) => (i % 2 ? part : part.replace(HTML_TAG, " "))).join("`");
}

function normRule(s: string): string {
  return trimEndChars(
    stripTagsOutsideCode(lowerOutsideCode(s).replace(LIST_MARKER, ""))
      .replace(/[*_`]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      // "A cohesive palette" and "Cohesive palette" are the same rule.
      .replace(/^(?:a|an|the) /, ""),
    ".!;:, ",
  );
}

/**
 * Verbs that start an instruction ("Run `pnpm test` before every commit", "Keep PRs small").
 * Words that often start a label instead ("Commit messages", "Release notes", "Test coverage",
 * "Open questions", "Build output") are left out on purpose; a short item that starts with one
 * of those still counts as a rule when it says always, never, must or should, or holds a command.
 */
const IMPERATIVE = new Set(
  (
    "use run keep prefer avoid add write follow check make ensure put include remove delete update read create push install " +
    "wrap pass ask verify validate handle define declare mark prefix leave let stop skip ignore treat consider split move rename " +
    "reuse replace extract cite explain describe mention fix refactor rebase squash sign bump pin lock sort throw raise await wait " +
    "rerun regenerate compile restart reset edit modify configure enable disable set favor favour stick stay prefer double-check " +
    "re-run look search grep execute invoke apply append insert rewrite review confirm keep"
  ).split(" "),
);
const MODAL = /\b(?:always|never|don'?t|do not|must|mustn'?t|should|shouldn'?t)\b/;
/** An inline code span that holds a command: a known tool followed by arguments, or ./script. */
const CODE_COMMAND = /`(?:\.\/[\w.-]+|(?:npm|pnpm|yarn|npx|bun|bunx|git|make|cargo|go|python3?|pip3?|uv|uvx|poetry|docker|just|deno|node|pytest|tox|gradlew?|\.\/gradlew|mvn|dotnet|bazel|rake|bundle|composer|mix|swift|xcodebuild|turbo|nx|ruff|mypy|tsc|eslint|prettier|vitest|jest|rustup|kubectl|helm|terraform)\s[^`]+)`/;

/** Whether a short list item reads as an instruction rather than a label such as "Quality checklist". */
export function readsAsRule(text: string): boolean {
  const t = text.replace(LIST_MARKER, "").replace(/[*_]/g, "").trim();
  const lower = t.toLowerCase();
  const first = /^[a-z][a-z-]*/.exec(lower)?.[0] ?? "";
  if (IMPERATIVE.has(first) && /\s\S/.test(t) && !/^use cases?\b/.test(lower)) return true;
  if (MODAL.test(lower)) return true;
  return CODE_COMMAND.test(t);
}

/** Section headings and parent bullets that list things to avoid ("## Don'ts", "- Avoid:"): their items are written positively but mean "do not". */
const NEGATIVE_CONTEXT = /\b(?:don'?ts?|do not|avoid|never|not allowed|anti-?patterns?|bad|wrong|forbidden|prohibited|banned|mistakes?|pitfalls?)\b|\u274c|\u{1f6ab}|\u26d4/iu;

/** Rule text for the contradiction check: case, markup, backticks and punctuation removed, contractions expanded. */
function contraNorm(s: string): string {
  return s
    .toLowerCase()
    .replace(LIST_MARKER, "")
    .replace(HTML_TAG, " ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\bdon'?t\b/g, "do not")
    .replace(/\bmustn'?t\b/g, "must not")
    .replace(/\bshouldn'?t\b/g, "should not")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
/** "Prefer X" against "Avoid X" is its own pair: neither is the plain opposite of "Use X" or "Never X". */
const PREFER_RULE = /^(?:please )?(?:always )?(?:prefer|favou?r) (.+)$/;
const AVOID_RULE = /^(?:please )?(?:always )?avoid (.+)$/;
const NEG_RULE = /^(?:please )?(?:you )?(?:never|do not|must not|must never|should not|should never)(?: ever)? (.+)$/;
const POS_RULE = /^(?:please )?(?:you )?(?:always|must always|must|should always|should|do)(?: always)? (.+)$/;

/**
 * "Do: ..." and "Don't: ..." written as labels are examples, usually a pair that differs on
 * purpose (n8n's content-design skill: "Do: Connect apps, databases, and APIs." against "Don't:
 * Connect apps, databases and APIs.", showing the serial comma). Top 1,000 repos, 22 Dec 2026.
 */
const EXAMPLE_LABEL = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|__|\*|_)?\s*(?:do|don['\u2019]?t|do not)\s*(?:\*\*|__|\*|_)?\s*(?::|\u2013|\u2014|-\s)/i;

/** Splits a rule into its polarity and the action it is about, or null when it is not a do or do-not rule. */
function polarity(text: string, negativeContext: boolean): { neg: boolean; core: string; explicit: boolean } | null {
  if (EXAMPLE_LABEL.test(text.trimStart().slice(0, 40))) return null;
  const norm = contraNorm(text);
  const avoid = AVOID_RULE.exec(norm);
  if (avoid) return { neg: true, core: `prefer: ${avoid[1]!}`, explicit: true };
  const prefer = PREFER_RULE.exec(norm);
  if (prefer) return negativeContext ? null : { neg: false, core: `prefer: ${prefer[1]!}`, explicit: true };
  const n = NEG_RULE.exec(norm);
  if (n) return { neg: true, core: n[1]!, explicit: true };
  const p = POS_RULE.exec(norm);
  if (p) return { neg: false, core: p[1]!, explicit: true };
  // A bare imperative ("Use named exports") is a "do" rule, unless it sits under a list of things to avoid.
  const first = /^[a-z][a-z-]*/.exec(norm)?.[0] ?? "";
  if (!negativeContext && IMPERATIVE.has(first) && norm.includes(" ")) return { neg: false, core: norm, explicit: false };
  return null;
}

/** One rule candidate found by forEachRule: a list item, or one sentence of a paragraph. */
export interface RuleUnit {
  /** 1-based line where the rule starts. */
  line: number;
  /** Normalised text used to compare rules (case, markup and closing punctuation removed). */
  norm: string;
  /** The rule as written, for quoting in a message. */
  preview: string;
  /** Reads as an instruction (imperative verb, always/never/must/should, or a command). */
  rule: boolean;
  /** Do or do-not polarity and the action it is about, after the list-of-things-to-avoid context is applied. */
  pol: { neg: boolean; core: string; explicit: boolean } | null;
  section: number;
  listItem: boolean;
  nested: boolean;
  /** Normalised parent bullet for nested list items, else "". */
  parent: string;
  /** Headings and labels above the rule, outermost first. */
  path: SectionPath;
  /** Counts the list items and paragraphs of the file; units of one paragraph share it. */
  block: number;
  /** A numbered list item. */
  ordered: boolean;
  /** Position among the items of its list at its own depth (0 first), -1 for a paragraph. */
  item: number;
}

/**
 * Walks the rule candidates of a file in order. A rule is a whole list item or a sentence of a
 * paragraph, with wrapped lines joined first, so the continuation lines of two different
 * sentences ("the contribution guide.") never match. Markup-only lines (`</details>`), headings,
 * tables, comments, thematic breaks, bold labels and short labels are not rules. Used by the
 * per-file duplicate and contradiction checks and by the cross-file drift checks.
 */
export function forEachRule(doc: Doc, visit: (u: RuleUnit) => void): void {
  const start = doc.frontmatter.present ? doc.frontmatter.endLine + 1 : 0;
  let section = 0;
  let negSection = false;
  let parent = ""; // the last top-level list item, for nested items
  let lead = false; // the paragraph before this list introduces things to avoid ("Avoid these:")
  let block: Block | null = null;
  let blocks = 0;
  // Item counters of the current list: top-level items, and nested items under the last top-level one.
  let topItem = -1;
  let subItem = -1;
  // Headings above the current line, the bold label line ("**Apple fields:**") under the last
  // one, and a plain label line ("Summary shown first:") that names only the list right after it.
  const heads: SectionStep[] = [];
  let boldLabel: SectionStep | null = null;
  let colonLabel: SectionStep | null = null;
  // The path is built when a rule needs it, not at every heading: a file can have millions of
  // headings and no rules. Every change to heads or a label calls setPath, so it is never stale.
  let curPath: SectionPath | null = [];
  const setPath = (): void => {
    curPath = null;
  };
  const pathNow = (): SectionPath => (curPath ??= [...heads, ...(boldLabel ? [boldLabel] : []), ...(colonLabel ? [colonLabel] : [])]);
  // Steering files repeat lines; a hostile one repeats a pair 100,000 times. Each distinct text
  // is analysed once (bounded cache).
  type Facts = { norm: string; rule: boolean; pos: ReturnType<typeof polarity> };
  const analysed = new Map<string, Facts>();
  const analyse = (text: string): Facts => {
    let a = analysed.get(text);
    if (!a) {
      a = { norm: normRule(text), rule: readsAsRule(text), pos: polarity(text, false) };
      if (analysed.size < 50_000) analysed.set(text, a);
    }
    return a;
  };

  // Headings repeat too ("## Examples" in every section), so each distinct heading line is read once.
  type HeadingFacts = { level: number; title: string; neg: boolean };
  const headings = new Map<string, HeadingFacts>();
  const heading = (trimmed: string): HeadingFacts => {
    let h = headings.get(trimmed);
    if (!h) {
      let level = 0;
      while (trimmed.charCodeAt(level) === 35) level++;
      h = { level, title: sectionTitle(trimmed.replace(/^#{1,6}/, "").replace(/#+\s*$/, "")), neg: NEGATIVE_CONTEXT.test(trimmed) };
      if (headings.size < 50_000) headings.set(trimmed, h);
    }
    return h;
  };

  const flush = (): void => {
    const b = block;
    block = null;
    if (!b) return;
    const id = blocks++;
    if (b.listItem && !b.nested) parent = b.text;
    if (!b.listItem) lead = NEGATIVE_CONTEXT.test(b.text) && /:[*_\s]*$/.test(b.text);
    const negativeContext = negSection || (b.listItem && lead) || (b.nested && NEGATIVE_CONTEXT.test(parent));
    // A label line names what follows it, the way a heading names a section, so parallel lists stay
    // apart: a bold label ("**Regular posts**:", or a bold first line of a paragraph) holds until
    // the next heading or label, a plain one ("**@scope/ui** sub-path exports:") only for the list
    // right after it.
    if (!b.listItem) {
      const firstLine = b.lineAt.length > 1 ? b.text.slice(0, b.lineAt[1]! - 1) : b.text;
      const bold = firstLine.length <= 120 && BOLD_LABEL.test(firstLine);
      colonLabel = null;
      if (bold) {
        boldLabel = { level: 7, title: sectionTitle(firstLine), line: b.firstLine };
      } else if (b.lineAt.length === 1 && b.text.length <= 120 && /:[*_\s]*$/.test(b.text)) {
        colonLabel = { level: 7, title: sectionTitle(b.text), line: b.firstLine };
      }
      setPath();
    }
    if (b.lineAt.length === 1 && BOLD_LABEL.test(b.text)) return;
    // A paragraph with a bold lead-in ("**Round 1** - ask five questions") is its own sub-section.
    const base = b.listItem ? b.path : pathNow();
    const leadIn = b.listItem ? null : BOLD_LEAD.exec(b.text);
    const path: SectionPath = leadIn ? [...base, { level: 8, title: sectionTitle(leadIn[1]!), line: b.firstLine }] : base;
    // Sentences come in order, so one forward pointer maps offsets to lines.
    let k = 0;
    const lineOf = (at: number): number => {
      while (k + 1 < b.lineAt.length && b.lineAt[k + 1]! <= at) k++;
      return b.firstLine + k + 1;
    };
    // A list item is one rule; a paragraph is a run of sentences.
    const parts = b.listItem ? [{ at: 0, text: b.text }] : sentences(b.text);
    for (const part of parts) {
      const facts = analyse(part.text);
      const norm = facts.norm;
      if (norm.startsWith("#") || norm.startsWith("|") || norm.startsWith("<!--")) continue;
      // Text with no letter or digit in any script (the "+----+----+" borders of a drawn table), and a
      // bare JSON setting pasted without a fence ("enabled": true,), are not rules.
      if (!/[\p{L}\p{N}]/u.test(part.text) || JSON_SETTING.test(part.text)) continue;
      // A line that introduces a list or code ("Code comments:", "Always apply these, just do them:")
      // is not a rule: what follows it is.
      if (part.text.replace(/[*_`\s]+$/, "").endsWith(":")) continue;
      const words = norm.split(" ").length;
      const rule = facts.rule;
      // Very short text is a rule only when it reads as one ("Use pnpm", "Never use tabs").
      if (norm.length < 12 && !(rule && words >= 2)) continue;
      // A sentence taken out of a longer paragraph needs four words to be a rule:
      // emphasis such as "No exceptions." or "Every single time." repeats by design.
      if (parts.length > 1 && words < 4) continue;
      // Under a list of things to avoid, polarity() drops a bare imperative ("Use X") and "Prefer X"; the rest stands.
      const p0 = facts.pos;
      const pol = negativeContext && p0 && !p0.neg && (!p0.explicit || p0.core.startsWith("prefer: ")) ? null : p0;
      visit({
        line: lineOf(part.at),
        norm,
        preview: rulePreview(part.text),
        rule,
        pol,
        section: b.section,
        listItem: b.listItem,
        nested: b.nested,
        parent: b.listItem && b.nested ? normRule(parent) : "",
        path,
        block: id,
        ordered: b.ordered,
        item: b.item,
      });
    }
  };

  // Inside a JSDoc block written outside a code fence: "/**", then lines that start with "*".
  // Generated API references paste them as plain text (windmill-labs/windmill's write-script skills,
  // 30 duplicate-rule warnings on "* @param tag - ..." lines, top-1,000 scan 22 Dec 2026); the
  // "* " lines read as list items but are signatures, not rules.
  let jsdoc = false;
  for (let i = start; i < doc.lines.count; i++) {
    if (doc.fence[i]) { jsdoc = false; flush(); continue; }
    const len = doc.lines.end(i) - doc.lines.start(i);
    if (len > MAX_BLOCK_CHARS) { flush(); continue; } // too long to compare; it ends the block it belongs to
    const raw = doc.lines.line(i);
    const trimmed = raw.trim();
    if (jsdoc && trimmed.startsWith("*")) {
      flush();
      if (trimmed.includes("*/")) jsdoc = false;
      continue;
    }
    jsdoc = false;
    if (trimmed.startsWith("/**") && !trimmed.includes("*/")) {
      flush();
      jsdoc = true;
      continue;
    }
    if (HEADING.test(raw)) {
      flush();
      section = i;
      // HEADING matched, so trimmed starts with the 1 to 6 hashes of the heading.
      const h = heading(trimmed);
      while (heads.length && heads[heads.length - 1]!.level >= h.level) heads.pop();
      // In place is safe: pathNow copies heads.
      heads.push({ level: h.level, title: h.title, line: i });
      boldLabel = null;
      colonLabel = null;
      setPath();
      negSection = h.neg;
      parent = "";
      lead = false;
      topItem = -1;
      subItem = -1;
      continue;
    }
    if (!trimmed || RULE_LINE.test(raw) || MARKUP_ONLY.test(raw) || trimmed.startsWith("|") || trimmed.startsWith("<!--")) { flush(); continue; }
    const marker = LIST_MARKER.exec(raw);
    if (marker || !block) {
      flush();
      if (!marker) parent = "";
      const text = trimmed.replace(/\s+/g, " ");
      const nested = !!marker && /^\s+/.test(raw);
      let item = -1;
      if (!marker) {
        // A paragraph indented under a list item (a numbered step's own text) keeps the list going.
        if (!/^\s/.test(raw)) topItem = -1;
        subItem = -1;
      } else if (nested) item = ++subItem;
      else {
        item = ++topItem;
        subItem = -1;
      }
      block = { text, lineAt: [0], firstLine: i, listItem: !!marker, nested, ordered: !!marker && /^\s*\d/.test(raw), item, section, path: pathNow() };
      continue;
    }
    // A wrapped continuation line of the current list item or paragraph.
    const b: Block = block;
    if (b.text.length + 1 + trimmed.length > MAX_BLOCK_CHARS) {
      // A very long paragraph is compared in pieces, which keeps the work per block bounded.
      flush();
      block = { text: trimmed.replace(/\s+/g, " "), lineAt: [0], firstLine: i, listItem: false, nested: false, ordered: false, item: -1, section, path: pathNow() };
      continue;
    }
    b.lineAt.push(b.text.length + 1);
    b.text += " " + trimmed.replace(/\s+/g, " ");
  }
  flush();
}

/** Words that do not make two headings related ("Add a feature" and "Fix the build" share none). */
const TITLE_STOP = new Set("a an the of for to in on at by as is are be and or if not no with from into this that these those your you it its via vs".split(" "));

/** The words of a heading that carry meaning, for telling parallel sibling sections apart from unrelated ones. */
function titleWords(title: string): string[] {
  return title.split(" ").filter((w) => w.length >= 3 && !TITLE_STOP.has(w) && !/^\d+$/.test(w));
}

type DupKind = "same-section" | "copied" | "elsewhere" | "shared";

/**
 * How the sections of two copies of a rule relate. "same" when they sit in one section; "parallel"
 * when they are sibling sections of one shape (Regular posts / Video posts, Phase 1: Scan / Phase 3:
 * Issue, If using artifacts / If using a file), where shared steps are the point; else "other".
 */
function sectionRelation(a: SectionPath, b: SectionPath): "same" | "same-topic" | "parallel" | "other" {
  const n = Math.min(a.length, b.length);
  let d = 0;
  while (d < n && a[d]!.line === b[d]!.line) d++;
  if (d === a.length && d === b.length) return "same";
  if (d === n) return "other"; // one section holds the other: a summary and its detail
  const ta = a[d]!.title;
  const tb = b[d]!.title;
  // The same heading twice, or one inside the other ("Session Completion" in "Landing the Plane
  // (Session Completion)"), is one topic written twice.
  if (ta === tb || (ta.length >= 4 && tb.length >= 4 && (ta.includes(tb) || tb.includes(ta)))) return "same-topic";
  const wa = new Set(titleWords(ta));
  return titleWords(tb).some((w) => wa.has(w)) ? "parallel" : "other";
}

/**
 * A heading or label that names a case or a variant ("If any artifacts are not done", "When tests
 * fail", "For Codex"). Two sibling sections named like this are alternatives, and shared steps are the point.
 */
const CONDITION_TITLE = /^(?:if|when|whenever|unless|once|for|on|in case|case|option|mode|with|without|using|via|otherwise|else|scenario|variant)\b/;
/** Duplicates reported as a note (under another heading, or one sentence in two paragraphs) need this many words unless they read as an instruction. */
const MIN_NOTE_WORDS = 5;

/** Each heading's line mapped to the titles of the headings directly under it. One pass; at most 64 titles per heading. */
function childHeadings(doc: Doc, start: number): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  const stack: Array<{ level: number; line: number }> = [];
  for (let i = start; i < doc.lines.count; i++) {
    if (doc.fence[i]) continue;
    const raw = doc.lines.line(i);
    if (raw.length > MAX_BLOCK_CHARS || !HEADING.test(raw)) continue;
    const t = raw.trim();
    let level = 0;
    while (t.charCodeAt(level) === 35) level++;
    while (stack.length && stack[stack.length - 1]!.level >= level) stack.pop();
    const up = stack[stack.length - 1];
    if (up) {
      let set = out.get(up.line);
      if (!set) out.set(up.line, (set = new Set()));
      if (set.size < 64) set.add(sectionTitle(t.replace(/^#{1,6}/, "").replace(/#+\s*$/, "")));
    }
    stack.push({ level, line: i });
  }
  return out;
}

/** A task-list item: "[ ] Run the tests", "[x] Done". */
const CHECKBOX = /^\[[ xX]\]\s/;

/** A template line whose words are mostly placeholders ("- [Finding from Phase 1] -> [explains this choice]", "> [Example]"). */
function placeholderOnly(text: string): boolean {
  if (!text.includes("[") || !text.includes("]")) return false;
  const rest = text.replace(/\[[^\]\n]{1,80}\](?![(\[:])/g, " ").replace(LIST_MARKER, "");
  if (rest.length === text.length) return false;
  return (rest.match(/[\p{L}\p{N}]{2,}/gu) ?? []).length < 4;
}

/**
 * A list item that is only code spans ("- `norm_out.linear`", "- `proj_out`"): a value in a list of
 * names, not a rule. Two lists of layers or keys for two models share entries on purpose, so two
 * such lists in one section are not duplicates. A block copied under a repeated heading still is.
 */
function codeOnly(text: string): boolean {
  if (!text.includes("`")) return false;
  return !/[\p{L}\p{N}]/u.test(text.replace(/`[^`\n]*`/g, "").replace(LIST_MARKER, ""));
}

/**
 * Sample code pasted without a fence: a whole def or function header ("def total(price): ..."), or text
 * that ends with a statement and its closing brace (`console.log("Done"); }`). A brace alone isn't
 * enough: "secrets come from the vault client {getSecret(name)}" is prose. Neither is text with a code span.
 */
function unfencedCode(text: string): boolean {
  if (text.includes("`")) return false;
  const t = text.trim();
  return /^(?:async\s{1,4})?(?:def|function)\s{1,4}[\w$]{1,80}\s{0,4}\([^()]{0,300}\)\s{0,4}(?:->[^:{]{0,80})?[:{]/.test(t) || /;\s{0,4}\}\)?;?$/.test(t.slice(-12));
}

/** One line of JSON whose value is a literal: "enabled": true, */
const JSON_SETTING = /^\s*"[\w$.-]{1,80}"\s*:\s*(?:true|false|null|-?\d[\d.]{0,20})\s*,?\s*$/;

/** A list item that documents a field: "- Type: number", "- align: Must be one of: 'start', 'end'", "- `timeout`: seconds", "- **Content-Type**: application/json" (an HTTP header of one endpoint). */
const FIELD_ITEM = /^(?:`?[A-Za-z_$][\w$.-]{0,40}`?\??:|\*\*(?:description|purpose|examples?|parameters?|params|arguments?|args|inputs?|outputs?|returns?|type|defaults?)(?::\*\*|\*\*:)|\*\*(?:x-[a-z\d-]{1,60}|accept|authorization|content-type)\*\*(?:\s\((?:optional|required)\))?:(?!\s{1,4}(?:never|always|must|do not|don't)\b))\s+\S/i;

/**
 * For each unit, an id for the run of field items it sits in (two or more items of one list, each
 * "key: value"; items too short to be rules, such as "Default: 10", are not units and do not break
 * the run), or -1. Runs with the same text share an id. Two specs share fields
 * ("Type: number" under two questions, "align: ..." under Box and Card in a component reference:
 * CopilotKit and claude-code-templates, top-1,000 scan 22 Dec 2026), and that is not a rule said
 * twice. A spec list copied whole is still a duplicate: its two copies have the same id. Each run's
 * text is hashed once, so this stays linear.
 */
function fieldRuns(units: RuleUnit[]): { run: Int32Array; text: Int32Array } {
  const run = new Int32Array(units.length).fill(-1);
  const text = new Int32Array(units.length).fill(-1);
  const ids = new Map<string, number>();
  const keyOf = (u: RuleUnit): string | null => {
    if (!u.listItem) return null;
    const m = FIELD_ITEM.exec(u.preview.replace(LIST_MARKER, ""));
    return m ? m[0].slice(0, m[0].indexOf(":")).toLowerCase() : null;
  };
  for (let j = 0; j < units.length; ) {
    const first = keyOf(units[j]!);
    if (first === null) {
      j++;
      continue;
    }
    // A key that comes back starts the next spec: "Card(...)" written right under Box's last item
    // joins that item, so the item numbers alone do not show where Box's fields end.
    const keys = new Set([first]);
    let e = j;
    for (;;) {
      const next = units[e + 1];
      if (!next || next.section !== units[j]!.section || next.nested !== units[e]!.nested || next.item <= units[e]!.item) break;
      const k = keyOf(next);
      if (k === null || keys.has(k)) break;
      keys.add(k);
      e++;
    }
    if (e > j) {
      const key = units.slice(j, e + 1).map((u) => u.norm).join("\n");
      let id = ids.get(key);
      if (id === undefined) ids.set(key, (id = ids.size));
      for (let k = j; k <= e; k++) {
        run[k] = j;
        text[k] = id;
      }
    }
    j = e + 1;
  }
  return { run, text };
}

function checkRules(doc: Doc, c: Collector): void {
  // Heuristics: duplicate rules, and "do X" against "do not X".
  // Noise control: bold labels ("**Instructions:**") and short labels ("Code comments:")
  // repeat by design, and a short list item repeated under another heading or parent
  // bullet is structure ("- Quality checklist"), unless it reads as an instruction
  // ("- Run `pnpm test` before every commit"), which is exactly what steering files repeat by mistake.
  //
  // Where the two copies sit decides what is reported (0.3.0 real-repo review, 93 duplicate-rule
  // warnings in 71 repos, 10% worth fixing):
  // - one section: a warning, the copy is almost always a mistake;
  // - a block copied from a section with the same heading (the rules before or after it repeat too): a warning;
  // - parallel sibling sections (two procedures, two variants) share steps on purpose: nothing;
  // - any other two sections, such as a summary and its detail: a note.
  // A paragraph gives at most one finding, and an AGENTS.md that is skill or template material is
  // not checked for duplicates (it is reference text, not instructions loaded into a session).
  const units: RuleUnit[] = [];
  forEachRule(doc, (u) => void units.push(u));
  // Neither is a .cursorrules inside a tool's own folder: it is read at the top of a project only, so one
  // under .cursor/rules-sources/ is part of a copied library (32 warnings in one repo, 27 Dec 2026).
  const checkDups = !(doc.kind.kind === "agents-md" && notProjectInstructions(doc.file.rel)) && !(doc.kind.kind === "cursor-legacy" && inToolFolder(doc.file.rel));
  const firstOf = new Int32Array(units.length).fill(-1);
  if (checkDups) {
    const seen = new Map<string, number>();
    units.forEach((u, j) => {
      const f = seen.get(u.norm);
      if (f === undefined) seen.set(u.norm, j);
      else firstOf[j] = f;
    });
  }
  // Units of each paragraph, to tell one shared sentence apart from a repeated paragraph.
  const unitsOf = new Map<number, number[]>();
  units.forEach((u, j) => {
    const list = unitsOf.get(u.block);
    if (list) list.push(j);
    else unitsOf.set(u.block, [j]);
  });
  // The same sentence inside two different paragraphs of several sentences ("A failed check changes
  // the verdict." closing two paragraphs about different checks) is a shared phrase, not a copied rule.
  const sharedSentence = (j: number): boolean => {
    const u = units[j]!;
    const f = units[firstOf[j]!]!;
    if (u.listItem || f.listItem || u.block === f.block) return false;
    const a = unitsOf.get(u.block)!;
    const b = unitsOf.get(f.block)!;
    if (a.length < 2 || b.length < 2) return false;
    return !(a.length === b.length && a.every((k) => firstOf[k]! >= 0 && units[firstOf[k]!]!.block === f.block));
  };
  const copied = (j: number): boolean => {
    const f = firstOf[j]!;
    return (j > 0 && f > 0 && firstOf[j - 1] === f - 1) || (j + 1 < units.length && firstOf[j + 1]! >= 0 && firstOf[j + 1] === f + 1);
  };
  let children: Map<number, Set<string>> | null = null;
  /**
   * Two sibling sections that are alternatives, where a shared step is on purpose: both named as cases
   * ("If any artifacts are not done" / "If incomplete tasks found"), both laid out alike (a Claude
   * Code section and a Codex section, each with Install, Verify and Configure), or the same step at
   * the same position right under two labels, after different steps.
   */
  const alternatives = (j: number): boolean => {
    const u = units[j]!;
    const f = firstOf[j]!;
    const a = units[f]!.path;
    const b = u.path;
    const n = Math.min(a.length, b.length);
    let d = 0;
    while (d < n && a[d]!.line === b[d]!.line) d++;
    if (d === n || a[d]!.level !== b[d]!.level) return false;
    if (CONDITION_TITLE.test(a[d]!.title) && CONDITION_TITLE.test(b[d]!.title)) return true;
    if (a[d]!.level <= 6) {
      children ??= childHeadings(doc, doc.frontmatter.present ? doc.frontmatter.endLine + 1 : 0);
      const ca = children.get(a[d]!.line);
      const cb = children.get(b[d]!.line);
      let shared = 0;
      if (ca && cb) for (const t of ca) if (cb.has(t) && ++shared >= 2) return true;
    }
    const first = units[f]!;
    // Labels only: under two headings, the same position is more often chance ("Avoid circular
    // dependencies" as item 6 of two unrelated lists).
    return a[d]!.level >= 7 && u.listItem && first.listItem && u.item >= 1 && u.item === first.item && d === a.length - 1 && d === b.length - 1 && !(j > 0 && f > 0 && firstOf[j - 1] === f - 1);
  };
  // Two different field lists that share a field. Two copies of one whole list are still reported.
  let runs: { run: Int32Array; text: Int32Array } | null = null;
  const inOtherSpec = (j: number, f: number): boolean => {
    runs ??= fieldRuns(units);
    return runs.run[f]! >= 0 && runs.run[j]! >= 0 && runs.run[f] !== runs.run[j] && runs.text[f] !== runs.text[j];
  };
  // The finding for each paragraph or list item: the strongest of its sentences.
  const best = new Map<number, { j: number; kind: DupKind }>();
  const rank: Record<DupKind, number> = { "same-section": 2, copied: 2, elsewhere: 1, shared: 0 };
  // Copies of a rule share their text, so the placeholder test runs once per text, not once per copy
  // (10 MB of "[a]" lines is 2.6 million copies).
  const placeholder = new Map<string, boolean>();
  const isPlaceholder = (text: string): boolean => {
    let v = placeholder.get(text);
    if (v === undefined) placeholder.set(text, (v = placeholderOnly(text)));
    return v;
  };
  for (let j = 0; j < units.length; j++) {
    const f = firstOf[j]!;
    if (f < 0) continue;
    const u = units[j]!;
    const first = units[f]!;
    const rule = u.rule;
    // Short list items that are labels ("- Quality checklist") repeat as structure under another
    // heading or parent bullet. A short sub-item under a different parent bullet ("Feature PRs:" /
    // "Bugfix PRs:" each with "- Add a changelog entry") is a per-parent checklist, even when it is an instruction.
    const rel = sectionRelation(first.path, u.path);
    // A sub-item under two different parent bullets ("Use <param>" / "Use <returns>", each with "The
    // description should be a noun phrase") belongs to its parent, at any length.
    const perParent = u.nested && first.nested && first.parent !== u.parent;
    const structural = perParent || (u.listItem && u.norm.length < 40 && ((!rule && (rel !== "same" || u.nested)) || (u.nested && first.parent !== u.parent)));
    // Steps (numbered or checkbox items) repeat across procedures and loops on purpose ("Wait for
    // execution to complete" in two test runs, "Repeat the tests" twice); a copied run of steps still counts.
    const step = (x: RuleUnit): boolean => x.listItem && (x.ordered || CHECKBOX.test(x.preview));
    if (inOtherSpec(j, f)) continue;
    // Only here: the contradiction and cross-file checks still read these lines.
    if (!rule && !u.pol && unfencedCode(u.preview)) continue;
    if (structural || isPlaceholder(u.preview) || (rel === "same" && u.block !== first.block && codeOnly(u.preview)) || rel === "parallel" || (step(u) && step(first) && !copied(j))) continue;
    if (rel === "other" && alternatives(j)) continue;
    const kind: DupKind = sharedSentence(j) ? "shared" : rel === "same" ? "same-section" : rel === "same-topic" && copied(j) ? "copied" : "elsewhere";
    // A short line that is not an instruction ("Works offline.", "Both are optional") repeated far
    // apart is a shared phrase, not a copied rule. Short instructions ("Never force-push") still count.
    if ((kind === "elsewhere" || kind === "shared") && !rule && u.norm.split(" ").length < MIN_NOTE_WORDS) continue;
    const prev = best.get(u.block);
    if (!prev || rank[kind] > rank[prev.kind]) best.set(u.block, { j, kind });
  }
  for (const { j, kind } of [...best.values()].sort((x, y) => x.j - y.j)) {
    if (c.full("duplicate-rule")) {
      c.skip("duplicate-rule");
      continue;
    }
    const u = units[j]!;
    const first = units[firstOf[j]!]!;
    const quote = q(u.preview, 60);
    if (kind === "same-section") {
      c.add("warning", "duplicate-rule", `Same rule as line ${first.line}: ${quote}. Duplicates cost context and drift apart when one is edited; keep one`, u.line);
    } else if (kind === "copied") {
      c.add("warning", "duplicate-rule", `Same rule as line ${first.line}, in a block of text that repeats from there: ${quote}. Duplicates cost context and drift apart when one is edited; keep one copy`, u.line);
    } else if (kind === "shared") {
      c.add("info", "duplicate-rule", `Same sentence as line ${first.line}, inside a different paragraph: ${quote}. Fine when the two paragraphs are about different things; otherwise keep one`, u.line);
    } else {
      c.add("info", "duplicate-rule", `Same rule as line ${first.line}, under another heading: ${quote}. If one section summarises the other, or they never apply together, this can be on purpose; otherwise keep one`, u.line);
    }
  }

  const pos = new Map<string, { line: number; text: string }>();
  const neg = new Map<string, { line: number; text: string }>();
  for (const u of units) {
    const pol = u.pol;
    if (!pol || pol.core.length < 4) continue;
    const mine = pol.neg ? neg : pos;
    const other = (pol.neg ? pos : neg).get(pol.core);
    if (other !== undefined) {
      if (c.full("contradiction")) c.skip("contradiction");
      else c.add("warning", "contradiction", `Contradicts line ${other.line}: line ${other.line} says ${q(other.text, 60)} and line ${u.line} says ${q(u.preview, 60)}. Keep the one you mean`, u.line);
    }
    if (!mine.has(pol.core)) mine.set(pol.core, { line: u.line, text: u.preview });
  }
}

/** A line that is only a bold label, such as "**Instructions to user:**" or "- __Note__". Bounded by the line cap. */
const BOLD_LABEL = /^\s*(?:[-*+]\s+)?(?:\*\*[^*\n]{1,120}\*\*|__[^_\n]{1,120}__)\s*:?\s*$/;

/** Trims trailing characters from a set without a backtracking regex. */
function trimEndChars(s: string, chars: string): string {
  let e = s.length;
  while (e > 0 && chars.includes(s[e - 1]!)) e--;
  return s.slice(0, e);
}

function safeDecode(t: string): string {
  try {
    return decodeURIComponent(t);
  } catch {
    return t;
  }
}

/** Emoji variation selectors (U+FE00 to U+FE0F): GitHub keeps U+FE0F in anchors, VS Code and most other renderers drop it. */
const stripSelectors = (s: string): string => s.replace(/[\uFE00-\uFE0F]/g, "");

/** GitHub-style heading anchors: lowercase, punctuation dropped, spaces to hyphens. */
function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/**
 * Every anchor a renderer could give this file: each heading's slug (with the -1, -2 suffixes
 * GitHub adds to repeats, and with and without emphasis underscores), explicit {#id} heading
 * ids, and id= or name= attributes in HTML. Matching is case-insensitive.
 */
function anchorsOf(doc: Doc): Set<string> {
  const out = new Set<string>();
  const counts = new Map<string, number>();
  const add = (a: string): void => {
    if (!a) return;
    const n = counts.get(a) ?? 0;
    counts.set(a, n + 1);
    out.add(a);
    out.add(`${a}-${n}`);
    out.add(`${a}-${n + 1}`);
  };
  for (const h of outline(doc.lines, doc.fence, doc.frontmatter.present ? doc.frontmatter.endLine : -1).headings) {
    const custom = /\{#([^}\s]{1,200})\}\s*$/.exec(h.text);
    if (custom) out.add(custom[1]!.toLowerCase());
    // Elastic's docs-builder takes the id from brackets after the text ("### Index sorting
    // [index-sorting]", elastic/elasticsearch, top-1,000 scan 22 Dec 2026) and drops them from the title.
    const bracket = /\s\[([A-Za-z0-9][\w.-]{0,199})\]\s*$/.exec(h.text);
    if (bracket) {
      out.add(bracket[1]!.toLowerCase());
      out.add(slug(h.text.slice(0, bracket.index).replace(/[`*~]/g, "").trim()));
    }
    const plain = h.text.replace(/\{#[^}]*\}\s*$/, "").replace(/!?\[([^\]]{0,300})\]\([^)]{0,500}\)/g, "$1");
    // GitHub shows a tag inside a code span as text, so "Per-directory overrides - `paths.<prefix>`"
    // keeps "prefix" in its anchor (hindsightai/hindsight); other renderers drop it there too
    // (crewAIInc/crewAI links "#method-methods" for "Method (`methods.<name>`)"). Both count.
    const inCode = plain
      .split("`")
      .map((part, k) => (k % 2 === 1 ? part : part.replace(HTML_TAG, "")))
      .join("`")
      .replace(/[`*~]/g, "")
      .trim();
    if (inCode !== plain.replace(HTML_TAG, "").replace(/[`*~]/g, "").trim()) add(slug(inCode));
    const text = plain
      .replace(HTML_TAG, "")
      .replace(/[`*~]/g, "")
      .trim();
    add(slug(text));
    add(slug(text.replace(/_/g, "")));
    if (stripSelectors(text) !== text) add(slug(stripSelectors(text)));
  }
  for (let i = 0; i < doc.lines.count; i++) {
    if (doc.fence[i]) continue;
    const line = doc.lines.line(i);
    if (line.length > 4000 || (!line.includes("id=") && !line.includes("name="))) continue;
    for (const m of line.matchAll(/\b(?:id|name)\s*=\s*["']([^"'\s]{1,200})["']/g)) out.add(m[1]!.toLowerCase());
  }
  return out;
}

/**
 * A link target named like a placeholder: "../related-skill-1/", "your-skill/SKILL.md",
 * "path/to/file.md". ruvnet/ruflo's skill-builder writes a skill template in a markdown fence that
 * a nested bash fence closes early, so its "Related Skill 1" links render as real links (top-1,000
 * sample, 23 Dec 2026). Lower case only: MY-STYLES.md is a real file in lemomo-ai/lemo-opuscar.
 */
const PLACEHOLDER_TARGET = /(?:^|\/)(?:related-[a-z]+-\d+|your[-_][\w.-]+|path\/to|placeholder[\w-]*)(?:\/|\.|$)/;

/** An npm package with a subpath and no file extension: scope/name/sub, written after an @. */
const NPM_SUBPATH = /^[a-z0-9][\w.-]{0,100}\/[a-z0-9][\w-]{0,100}(?:\/[\w-]{1,100}){1,4}$/i;

const MARKDOWN_TARGET = /\.(?:md|markdown|mdx|mdc)$/i;

/** Files people link to that have no extension. */
const EXTENSIONLESS_FILE = /^(?:Makefile|GNUmakefile|Dockerfile|Containerfile|Justfile|justfile|Gemfile|Rakefile|Procfile|Brewfile|Vagrantfile|Jenkinsfile|Caddyfile|Taskfile|LICENSE|LICENCE|COPYING|NOTICE|AUTHORS|CODEOWNERS|README|CHANGELOG|CONTRIBUTING|SECURITY|VERSION)$/;

/** Submodule folders from the root .gitmodules, read once per sandbox. Empty when there is none or it cannot be read. */
const submoduleCache = new WeakMap<Sandbox, Promise<string[]>>();
export function submodulesOf(sandbox: Sandbox): Promise<string[]> {
  let p = submoduleCache.get(sandbox);
  if (!p) {
    p = (async () => {
      const probe = await sandbox.probe(GITMODULES_FILE, sandbox.primary.real);
      if (probe.state !== "ok") return [];
      try {
        const f = await sandbox.openAs("gitmodules", GITMODULES_FILE);
        return submodulePaths(new TextDecoder("utf-8").decode(f.buf));
      } catch {
        return [];
      }
    })();
    submoduleCache.set(sandbox, p);
  }
  return p;
}

/** A leading skill-folder placeholder: {baseDir}/, {skillDir}/, ${CLAUDE_SKILL_DIR}/, ${SKILL_DIR}/. */
const SKILL_DIR_PLACEHOLDER = /^(?:\{(?:baseDir|basedir|base_dir|skillDir|skill_dir|SKILL_DIR)\}|\$\{(?:CLAUDE_SKILL_DIR|SKILL_DIR)\})(?:\/|$)/;

/** Template extensions that render to the file name without them (x.md.j2 renders x.md). */
const TEMPLATE_EXTS = [".j2", ".jinja", ".jinja2", ".tmpl", ".tpl", ".template", ".hbs", ".handlebars", ".mustache", ".ejs", ".njk", ".liquid", ".erb", ".eta"];

/** Whether a missing link target has a template next to it that a build renders into it. */
async function renderedFromTemplate(sandbox: Sandbox, t: string, dir: string): Promise<boolean> {
  if (!/\.[A-Za-z0-9]{1,10}$/.test(t)) return false;
  for (const ext of TEMPLATE_EXTS) {
    if ((await sandbox.probe(t + ext, dir)).state === "ok") return true;
  }
  return false;
}

/** ../blob/<ref>/<path> or ../tree/<ref>/<path>: relative to a GitHub issue or pull request page. */
const GITHUB_WEB_PATH = /^(?:\.\.\/)+(?:blob|tree)\/[^/]+\/(.+)$/;

/** What a missing link target turned out to be; an object when it exists from a folder above this file. */
type MissingVerdict = "skip" | "from-root" | "broken" | { folder: string; as: string };

async function checkLinks(doc: Doc, sandbox: Sandbox, c: Collector): Promise<void> {
  // A file under a fixtures or testdata folder is test input: its links point at files the test never
  // copies (a fixture skill listing references/*.md it does not ship), and nobody fixes them. A
  // tests/AGENTS.md is still checked: that one is instructions.
  if (inFixtureTree(doc.file.rel)) return;
  const dir = path.dirname(doc.file.real);
  // Instructions in a project template link into the project it creates. Skills kept in a folder
  // called templates (nexu-io/openmotion's design templates) are still checked in full.
  const template = doc.kind.kind !== "skill" && doc.kind.kind !== "markdown" && inProjectTemplate(doc.file.rel);
  const links = extractLinks(doc.lines, doc.fence);
  const cache = new Map<string, { state: string; real?: string }>();
  // What a missing target turned out to be. A 10 MB file can repeat one dead link 400,000 times,
  // and each check below costs a few filesystem calls (slow on Windows).
  const missingCache = new Map<string, MissingVerdict>();
  const missingVerdict = async (t: string): Promise<MissingVerdict> => {
    const fromRoot = path.posix.normalize(path.posix.join(path.posix.dirname(doc.file.rel), t.replace(/\\/g, "/")));
    // A link into a git submodule that is not checked out: a plain clone leaves the folder empty.
    const subs = await submodulesOf(sandbox);
    if (subs.some((m) => fromRoot === m || fromRoot.startsWith(m + "/"))) return "skip";
    // Rendered at build time from a template next to it (references/x.md from references/x.md.j2).
    if (await renderedFromTemplate(sandbox, t, dir)) return "skip";
    // A GitHub page link written for an issue or PR comment ("../blob/main/CONTRIBUTING.md"):
    // fine when the rest of the path exists from the repository root.
    const web = GITHUB_WEB_PATH.exec(t.replace(/\\/g, "/"));
    if (web && (await sandbox.probe(web[1]!, sandbox.primary.real)).state === "ok") return "skip";
    // Written from the repository root instead of from this file ("docs/x.md" in .cursor/rules/a.mdc):
    // an agent working from the root finds it, editors and Markdown viewers do not.
    if (!/^\.\.?\//.test(t) && path.posix.dirname(doc.file.rel) !== ".") {
      if ((await sandbox.probe(t, sandbox.primary.real)).state === "ok") return "from-root";
      // Written from a folder between this file and the root: a .claude/CLAUDE.md whose links start
      // at the project folder above .claude/, or a skill inside an app that links from the app's
      // folder, sometimes without the extension (a site route such as blog/posts/x for x.markdoc).
      let up = path.posix.dirname(path.posix.dirname(doc.file.rel));
      for (let n = 0; up !== "." && n < 6; n++, up = path.posix.dirname(up)) {
        if ((await sandbox.probe(t, path.join(sandbox.primary.real, up))).state === "ok") return { folder: up, as: t };
        const name = path.posix.basename(t);
        if (/\.[A-Za-z0-9]{1,10}$/.test(name)) continue;
        try {
          const list = await sandbox.listDir(path.posix.join(up, path.posix.dirname(t)));
          const hits = list.entries.filter((e) => e.type === "file" && e.name.replace(/\.[A-Za-z0-9]{1,10}$/, "") === name);
          if (hits.length === 1) return { folder: up, as: path.posix.join(path.posix.dirname(t), hits[0]!.name) };
        } catch {
          // no such folder from here
        }
      }
    }
    return "broken";
  };
  const anchorCache = new Map<string, Set<string> | null>();
  let own: Set<string> | null = null;
  const missingAnchor = (anchors: Set<string>, frag: string): boolean => {
    const f = safeDecode(frag).toLowerCase();
    // Line anchors (#L10) and #top are provided by the renderer, not by headings.
    if (!f || f === "top" || /^l\d+(?:-l\d+)?$/.test(f)) return false;
    return !anchors.has(f) && !anchors.has(stripSelectors(f));
  };
  let skillFences: Uint8Array | null = null;
  const skillMissing = new Map<string, number[]>();
  const skillTargets = new Map<string, string | null>();
  for (const l of links) {
    if (l.target.startsWith("#")) {
      own ??= anchorsOf(doc);
      if (missingAnchor(own, l.target.slice(1))) {
        c.add("warning", "broken-link", `No heading in this file has the anchor ${q(l.target, 200)}. Fix the link or the heading it points to`, l.line);
      }
      continue;
    }
    if (isExternalTarget(l.target)) continue;
    // A skill-folder placeholder ({baseDir}/references/x.md, ${CLAUDE_SKILL_DIR}/x.md) stands for the
    // folder that holds SKILL.md: check the rest of the path from there.
    let target = l.target;
    const skillDir = doc.kind.kind === "skill" ? SKILL_DIR_PLACEHOLDER.exec(target) : null;
    if (skillDir) target = target.slice(skillDir[0].length) || ".";
    // Placeholders in examples and templates: [Title](URL), [run](${GITHUB_SERVER_URL}/...), [x]({{ link }}),
    // [x](<path>), [x]({repo}/docs), [x](<%= url %>), and "..." for a link left out of an example.
    if (/\$\{|\{\{|\{[A-Za-z_][\w.-]{0,40}\}|<%|^%.*%$|^<.*>$/.test(target) || /^[A-Z][A-Z0-9_]*$/.test(target) || /^\.{3,}$|\u2026/.test(target)) continue;
    // A single word with no dot or slash ("[Smith et al., 2025](url)", "[docs](link)", "[TEAM-1](<ticket url>)") is a
    // placeholder far more often than a file, unless it is a well-known file without an extension.
    if (/^[\w -]{1,40}$/.test(target) && !EXTENSIONLESS_FILE.test(target)) continue;
    let t = target;
    const h = t.search(/[#?]/);
    const frag = h >= 0 && t[h] === "#" ? t.slice(h + 1) : "";
    if (h >= 0) t = t.slice(0, h);
    if (!t) continue;
    t = safeDecode(t);
    if (t.startsWith("/")) continue; // site-absolute paths depend on the renderer
    let probe = cache.get(t);
    if (!probe) {
      const p = await sandbox.probe(t, dir);
      probe = { state: p.state, ...(p.real ? { real: p.real } : {}) };
      cache.set(t, probe);
    }
    const state = probe.state;
    if (state === "missing") {
      let verdict = missingCache.get(t);
      if (!verdict) {
        verdict = await missingVerdict(t);
        missingCache.set(t, verdict);
      }
      if (verdict === "from-root") {
        c.add("info", "broken-link", `${q(l.target, 200)} is not found next to this file but exists from the repository root; agents working from the root find it, but editors and Markdown viewers do not, so write it relative to this file`, l.line);
      } else if (typeof verdict === "object") {
        const as = verdict.as === t ? "" : ` as ${q(verdict.as, 200)}`;
        c.add("info", "broken-link", `${q(l.target, 200)} is not found next to this file but exists from ${q(verdict.folder + "/", 200)}${as}; an agent working in that folder finds it, but editors and Markdown viewers do not, so write the path relative to this file`, l.line);
      } else if (verdict === "broken" && PERSONAL_IMPORT.test(t)) {
        c.add("info", "broken-link", optionalMessage(`Relative link target ${q(l.target, 200)}`), l.line);
      } else if (verdict === "broken" && PLACEHOLDER_TARGET.test(t)) {
        c.add("info", "broken-link", `Relative link target not found: ${q(l.target, 200)}. It reads as a placeholder in a template or example, so a note; if it is a real link, fix the path`, l.line);
      } else if (verdict === "broken" && template) {
        c.add("info", "broken-link", `Relative link target not found: ${q(l.target, 200)}. This file is in a project template, so the link may work in the project it creates; check it there`, l.line);
      } else if (verdict === "broken") {
        // A file the skill should ship (references/x.md): skill-file-missing, once per path.
        let own: string | null = null;
        if (doc.kind.kind === "skill") {
          const key = `${t}\0${(skillFences ??= fenceKinds(doc))[l.line - 1] === 3 ? 1 : 0}`;
          if (!skillTargets.has(key)) skillTargets.set(key, await skillLinkTarget(doc, sandbox, t, l.line, skillFences));
          own = skillTargets.get(key)!;
        }
        if (own) {
          const at = skillMissing.get(own);
          if (at) at.push(l.line);
          else skillMissing.set(own, [l.line]);
        }
        else c.add("warning", "broken-link", `Relative link target not found: ${q(l.target, 200)}. Fix the path or remove the link`, l.line);
      }
    }
    else if (state === "outside") c.add("info", "link-outside-root", `Link points outside the allowed folder and was not checked: ${q(l.target, 200)}`, l.line);
    else if (frag && probe.real && MARKDOWN_TARGET.test(t)) {
      let anchors = anchorCache.get(probe.real);
      if (anchors === undefined) {
        try {
          const f = await sandbox.open(probe.real);
          anchors = anchorsOf(analyse(f, sandbox.displayFile(f)));
        } catch {
          anchors = null; // unreadable or refused: not checked
        }
        anchorCache.set(probe.real, anchors);
      }
      if (anchors && missingAnchor(anchors, frag)) {
        c.add("warning", "broken-link", `${q(t, 200)} exists, but no heading in it has the anchor ${q("#" + frag, 200)}. Fix the link or the heading it points to`, l.line);
      }
    }
  }
  for (const [rel, at] of skillMissing) c.add("warning", "skill-file-missing", skillFileMessage(rel, "link", at.length - 1), at[0]!);
  if (skillMissing.size) reportedLinks.set(doc, new Set(skillMissing.keys()));
  if (doc.kind.kind === "kiro-steering") await checkKiroRefs(doc, sandbox, c);
  if (!IMPORT_KINDS.includes(doc.kind.kind) && !(doc.kind.kind === "agents-md" && (await claudeReadsAgentsMd(doc, sandbox)))) return;
  const tool = doc.kind.kind === "gemini-md" ? "gemini" : "claude";
  const imports = importsOf(doc, tool);
  // AGENTS.md is also read by Codex and others, where @ is plain text (@user, @next/rspack-core,
  // @transaction()). There, only an @path naming a file with an extension is treated as an import.
  const agents = doc.kind.kind === "agents-md";
  const loaded: Array<{ im: ImportRef; real: string }> = [];
  for (const im of imports) {
    if (agents && !(importIsSurelyFile(im) && /\.[A-Za-z0-9]{1,10}$/.test(im.path))) continue;
    if (im.path.startsWith("~")) {
      c.add(sharedNote(im.path, doc) ? "info" : "warning", "import-outside-root", `${q("@" + im.path, 200)} imports from your home folder. Claude Code asks for approval of external imports; teammates will not have this file`, im.line);
      continue;
    }
    if (TS_ALIAS.test(im.path) && /[A-Za-z]{2}/.test(doc.lines.line(im.line - 1).replace(/@\/[\w/-]*/g, ""))) continue;
    // Template placeholders (@<CONTEXT_DIR>/team.md, @{dir}/x.md) and possessives in prose
    // ("@babel/parser's output") name no file.
    if (/[<>{}]/.test(im.path) || /['\u2019]s$/.test(im.path)) continue;
    const want = await importMeant(im, tool, sandbox, dir);
    if (!want) continue;
    const probe = await sandbox.probe(want, dir);
    if (probe.state === "missing") {
      if (im.mention) continue; // a person or a package, as far as anyone can tell
      // @scope/package (an npm name: one slash, no file extension, not ./ or ../) is far more often a package than a file.
      let sure = importIsSurelyFile(im);
      // @scope/name/subpath ("@superset-ui/core/components", apache/superset) is an npm import path
      // too, when there is no folder named like the scope.
      if (sure && NPM_SUBPATH.test(want) && (await sandbox.probe(want.slice(0, want.indexOf("/")), dir)).state === "missing") sure = false;
      // A heading such as "# @cypress/angular" names the package the file is about.
      if (!sure && HEADING.test(doc.lines.line(im.line - 1))) continue;
      const npmName = im.looksLikePath && !sure;
      if (sure && (await optionalImport(want, dir, sandbox))) {
        c.add("info", "broken-import", optionalMessage(`@${want}`), im.line);
        continue;
      }
      c.add(
        sure ? "warning" : "info",
        "broken-import",
        `${q("@" + want, 200)} is read as an import but the file does not exist${sure ? ". Fix the path or remove the line" : npmName ? ". If this is an npm package name, not a file, wrap it in backticks" : ". If this is not a file, wrap it in backticks"}`,
        im.line,
      );
    } else if (probe.state === "outside") {
      const slip = await oneUpTooMany(im.path, doc, sandbox);
      if (slip) c.add("warning", "import-outside-root", `${q("@" + im.path, 200)} climbs out of the project, but ${q(slip, 200)} is at the top of it. There is one ../ too many`, im.line);
      else if (sharedNote(im.path, doc)) c.add("info", "import-outside-root", `${q("@" + im.path, 200)} is outside this folder, so it wasn't checked. Claude Code asks before loading it, and \`claude -p\` leaves it out unless someone has approved it. Fine if everyone who uses this repo has that file`, im.line);
      else c.add("warning", "import-outside-root", `${q("@" + im.path, 200)} resolves outside the allowed folder; Claude Code shows an approval dialog for external imports`, im.line);
    } else {
      const why = await notLoadedAsWritten(im, want, tool, dir, sandbox, probe.file);
      if (why) c.add("warning", "broken-import", `${q("@" + im.raw, 200)} is not loaded: ${why}`, im.line);
      else if (probe.real && (tool !== "claude" || loadsByImport(importTarget(im, tool) || want))) loaded.push({ im, real: probe.real });
    }
  }
  if (loaded.length) await checkImportChains(doc, loaded, tool, sandbox, c);
  if (tool === "claude") await importsInHtmlBlocks(doc, agents, dir, sandbox, c);
}

/**
 * A personal file each developer keeps out of git: CLAUDE.local.md and other *.local.md, *.private.md,
 * a name with PERSONAL in it, or a target a .gitignore covers. Claude Code's memory docs (read 22
 * Dec 2026) describe CLAUDE.local.md as "private per-project preferences that shouldn't be checked
 * into version control" and say to add it to .gitignore, so an @import of one is missing from every
 * clone by design. 4 of the 5 broken-import warnings sampled on the top 1,000 repos were this.
 */
const PERSONAL_IMPORT = /(?:\.local|\.private)\.md$|(?:^|\/|[-_.])personal(?:[-_.][^/]*)?\.md$/i;
/** Answers per sandbox and resolved path: a 10 MB file can repeat one missing import 2,500 times. */
const optionalCache = new WeakMap<Sandbox, Map<string, Promise<boolean>>>();
async function optionalImport(want: string, dir: string, sandbox: Sandbox): Promise<boolean> {
  if (PERSONAL_IMPORT.test(want)) return true;
  const rel = path.relative(sandbox.primary.real, path.resolve(dir, want)).split(path.sep).join("/");
  // A real file sits a few folders down; a path dozens of folders deep is junk, not worth the lookups.
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.length > 400 || rel.split("/").length > 16) return false;
  let cache = optionalCache.get(sandbox);
  if (!cache) optionalCache.set(sandbox, (cache = new Map()));
  let hit = cache.get(rel);
  if (!hit) {
    if (cache.size >= 2000) return false;
    cache.set(rel, (hit = gitignored(sandbox, new Set(), rel)));
  }
  return hit;
}
const optionalMessage = (what: string): string => `${what} does not exist here, which is normal for a personal file each developer creates and keeps out of git. If it is meant to be shared, commit it`;

/** The file at the top of the project that an import missed by climbing exactly one folder past it, or null. A file at the top can only climb out on purpose. */
async function oneUpTooMany(target: string, doc: Doc, sandbox: Sandbox): Promise<string | null> {
  const parts = target.replace(/^\.\//, "").split("/");
  const ups = parts.findIndex((p) => p !== "..");
  const depth = doc.file.rel.split("/").length - 1;
  if (depth < 1 || ups !== depth + 1) return null;
  const rest = parts.slice(ups).join("/");
  return (await sandbox.probe(rest, doc.file.root.real)).state === "ok" ? rest : null;
}
/**
 * Whether an import from outside the project is a markdown file shared on purpose: @~/.claude/prefs.md, or
 * @../shared/ORG.md in a folder next to the project or one level above that. The file isn't opened, so a dot
 * folder, a system folder and a longer climb stay a warning.
 */
function sharedNote(target: string, doc: Doc): boolean {
  if (!/\.md$/i.test(target)) return false;
  if (target.startsWith("~")) return /^~\/\.claude\/(?!.*\.\.\/)/.test(target);
  const m = /^(?:\.\/)?((?:\.\.\/)+)(?!.*\.\.\/)(?!(?:etc|proc|sys|dev|root|run|var|private)\/)(.*)$/.exec(target);
  if (!m || /(?:^|\/)\.(?!claude\/)/.test(m[2]!)) return false;
  return m[1]!.length / 3 <= doc.file.rel.split("/").length + 1;
}
/**
 * "@/routes", "@/": the TypeScript and Vite alias for the source folder, written in a sentence. Read as an
 * import it would be a file at the top of the disk. One on a line of its own, a path with an extension and
 * a folder an operating system has there (@/srv/shared/rules, @/proc/self/environ) still count as imports.
 */
const TS_ALIAS = /^\/(?!(?:Users|home|root|etc|opt|usr|var|tmp|srv|mnt|media|private|Volumes|workspaces?|proc|sys|dev|run|boot|bin|sbin|lib64|secrets|Library|System|Applications|Network|cores|nix|snap)(?:\/|$))[\w/-]*$/;

/**
 * An @import Claude Code leaves as plain text because it sits in an HTML block: the line above it
 * holds only a tag such as <role> (or a block tag such as <div>), and no blank line comes between.
 * Checked with Claude Code 2.1.328 (anthropics/claude-code#110857). Reported only for an @path that
 * is surely a file and exists, since that is an import the author expects to load.
 */
async function importsInHtmlBlocks(doc: Doc, agents: boolean, dir: string, sandbox: Sandbox, c: Collector): Promise<void> {
  const skip = doc.frontmatter.present ? doc.frontmatter.endLine : -1;
  const imports = extractImports(doc.lines, doc.fence, skip);
  if (!imports.length) return;
  const html = new Uint32Array(doc.lines.count);
  claudeImports(doc.lines, doc.fence, claudeOf(doc).bodyAt, html);
  for (const im of imports) {
    const top = html[im.line - 1]!;
    if (!top || !importIsSurelyFile(im) || (agents && !/\.[A-Za-z0-9]{1,10}$/.test(im.path))) continue;
    if (/[<>{}]/.test(im.path) || im.path.startsWith("~")) continue;
    const want = importIntent(im, "claude");
    if (!want || (await sandbox.probe(want, dir)).state !== "ok") continue;
    // Out of the block x.mdc wouldn't load either, so say that, and nothing about a picture.
    if (!loadsByImport(importTarget(im, "claude") || want)) {
      const why = await notLoadedAsWritten(im, want, "claude", dir, sandbox);
      if (why) c.add("warning", "broken-import", `${q("@" + im.raw, 200)} is not loaded: ${why}`, im.line);
      continue;
    }
    const tag = doc.lines.line(top - 1).trim().slice(0, 40);
    c.add("warning", "broken-import", `${q("@" + im.raw, 200)} is not loaded: Claude Code does not expand an @import inside an HTML block, and ${q(tag, 60)} on line ${top} starts one. A tag line's block runs to the next blank line, so put a blank line after line ${top} or move the import out of the block`, im.line);
  }
}

/**
 * Kiro file references in a steering file: #[[file:path]], with an optional :line or :start-end, and
 * #[[folder:path]]. Kiro steering docs, "File references" (read 2 December 2026): workspace steering
 * resolves them from the workspace root, and one that cannot be resolved is left as an
 * unresolved-reference marker, so the file it was meant to pull in is missing from the context.
 */
async function checkKiroRefs(doc: Doc, sandbox: Sandbox, c: Collector): Promise<void> {
  const workspace = kiroWorkspace(doc.file.rel);
  if (workspace === null || doc.file.root.extra) return;
  const base = workspace ? path.join(doc.file.root.real, workspace) : doc.file.root.real;
  const seen = new Map<string, string>();
  for (const r of kiroFileRefs(doc)) {
    let state = seen.get(r.path);
    if (state === undefined) {
      state = (await sandbox.probe(r.path, base)).state;
      seen.set(r.path, state);
    }
    const from = workspace ? `the workspace root, ${workspace}` : "the workspace root";
    if (state === "missing") {
      c.add("warning", "broken-import", `${q(r.raw, 200)} names a ${r.kind} that does not exist (Kiro resolves it from ${from}). Kiro leaves an unresolved-reference marker in its place, so that context is missing. Fix the path or remove the reference`, r.line);
    } else if (state === "outside") {
      c.add("warning", "import-outside-root", `${q(r.raw, 200)} points outside the project and was not checked. Teammates and cloud sessions will not have that ${r.kind}`, r.line);
    }
  }
}

const TOOL_NAME = { claude: "Claude Code", gemini: "Gemini CLI" } as const;

/** Markdown by a name Claude Code doesn't load through an import. */
const OTHER_MARKDOWN = /\.(?:mdc|mdx|markdown)$/i;

/** Why an import whose file exists still loads nothing, or null when it loads. */
async function notLoadedAsWritten(im: ImportRef, want: string, tool: "claude" | "gemini", dir: string, sandbox: Sandbox, file = true): Promise<string | null> {
  const read = importTarget(im, tool);
  if (read === null) {
    return `${TOOL_NAME[tool]} only reads an @import that starts a line or follows a space, and this one comes right after "("${tool === "claude" ? " (checked in Claude Code 2.1.357)" : ""}. Take it out of the parentheses or put a space on both sides`;
  }
  if (read === "") return null;
  if (read === want || (await sandbox.probe(read, dir)).state !== "missing") {
    // Only for markdown by another name: whoever imports a picture hardly expects text from it.
    if (tool !== "claude" || !file || !OTHER_MARKDOWN.test(read)) return null;
    return `${TOOL_NAME[tool]} doesn't load an import whose name ends in ${path.posix.extname(read)} (checked in Claude Code 2.1.357). Import a .md file instead. If the file has to keep its name, a link to it with a name ending in .md loads`;
  }
  const extra = read.slice(want.length);
  return `${TOOL_NAME[tool]} reads the path as ${q(read, 200)}, with the ${q(extra, 20)} on the end, and no file has that name. Put a space before the ${q(extra, 20)} or drop it`;
}

/** Imported files opened per linted file when following import chains. */
const MAX_CHAIN_FILES = 100;
/**
 * Extensions Claude Code loads through an import (2.1.312, and 48 of them tried again in 2.1.357); anything else ("@figures/plot.png") is
 * skipped as a non-text file, so whether it exists does not matter.
 */
const IMPORTED_TEXT = /\.(?:md|txt|text|json|ya?ml|toml|xml|csv|html?|css|scss|sass|less|[cm]?[jt]sx?|mts|cts|py[iw]?|rb|erb|rake|go|rs|java|kts?|scala|c|cpp|cc|cxx|h|hpp|hxx|cs|swift|sh|bash|zsh|fish|ps1|bat|cmd|env|ini|cfg|conf|config|properties|sql|graphql|gql|proto|vue|svelte|astro|ejs|hbs|pug|jade|php|pl|pm|lua|r|dart|exs?|erl|hrl|clj[sc]?|edn|l?hs|elm|mli?|f|f9[05]|for|cmake|make|makefile|gradle|sbt|rst|adoc|asciidoc|org|tex|latex|lock|log|diff|patch)$/i;
/** Whether Claude Code loads an import written with this name. The name decides, not the file a link leads to (2.1.357, 30 December 2026). */
export const loadsByImport = (name: string): boolean => path.posix.extname(name) === "" || IMPORTED_TEXT.test(name.replace(/\/{1,9}$/, ""));
/** Template placeholders in an imported file: "@epics/[current-epic]/EPIC.md", "@docs/001-xxx.md", "@<file>.md". */
const IMPORT_PLACEHOLDER = /[[\]<>{}$]|\b(?:x{3,}|X{3,}|N{3,})\b|\.\.\./;

/**
 * Imports inside imported files. Claude Code loads them depth first, each file once, and stops 4
 * hops from the file it started from (canary chain in 2.1.312: d1 to d4 loaded, d5 not); Gemini
 * CLI stops at 5. A problem is reported on this file's import that starts the chain, with the
 * chain spelled out. Files the linter checks on their own (another CLAUDE.md, GEMINI.md or rule)
 * are not followed, so a broken import is reported once. Only @paths that are surely files and
 * have an extension count in imported files, which are often plain docs that mention @people.
 */
async function checkImportChains(doc: Doc, tops: Array<{ im: ImportRef; real: string }>, tool: "claude" | "gemini", sandbox: Sandbox, c: Collector): Promise<void> {
  const maxHops = tool === "gemini" ? VENDOR.geminiImportMaxDepth : VENDOR.importMaxHops;
  const seen = new Set<string>([doc.file.real]);
  const tooDeep: Array<{ real: string; line: number; message: string }> = [];
  let opened = 0;
  const visit = async (real: string, chain: string[], depth: number, topLine: number): Promise<void> => {
    if (seen.has(real)) return;
    seen.add(real);
    const rel = sandbox.display(real);
    const refused = policyRefusal(rel.replace(/\\/g, "/"));
    if (refused) {
      // Claude Code loads any text file through an import, but AsItIs reads only markdown, so say
      // that this one went unchecked instead of passing it over (it could hide an instruction).
      if (IMPORTED_TEXT.test(rel)) {
        const why = refused.includes("is not a markdown file") ? "it only reads markdown" : "it never reads .env files, git internals, dependencies or settings";
        c.add("warning", "unlinted-steering-target", `${q(chain.join(" -> "), 300)} loads a file AsItIs does not read (${why}), so it was not checked for hidden instructions or invisible characters. Review it by hand, or make it a .md file`, topLine);
      }
      return;
    }
    if (++opened > MAX_CHAIN_FILES) return;
    let child: Doc;
    try {
      const f = await sandbox.open(real);
      child = analyse(f, sandbox.displayFile(f));
    } catch {
      return; // unreadable, refused or not text: not followed
    }
    if (IMPORT_KINDS.includes(child.kind.kind)) return;
    const childDir = path.dirname(child.file.real);
    for (const im of importsOf(child, tool)) {
      const other = tool === "claude" && OTHER_MARKDOWN.test(importIntent(im, tool));
      if (!importIsSurelyFile(im) || !(other || IMPORTED_TEXT.test(im.path)) || IMPORT_PLACEHOLDER.test(im.path) || im.path.startsWith("~")) continue;
      const want = await importMeant(im, tool, sandbox, childDir);
      if (!want) continue;
      const label = q([...chain, `@${want}`].join(" -> "), 300);
      const where = `${child.path} line ${im.line}`;
      const probe = await sandbox.probe(want, childDir);
      // Whether x.mdx is there or not, it never loads. Said only when it is: a doc may name one in passing.
      if (other && !probe.file) continue;
      if (probe.state === "missing") {
        if (await optionalImport(want, childDir, sandbox)) c.add("info", "broken-import", `${label}: ${optionalMessage("the last file")}`, topLine);
        else c.add("warning", "broken-import", `${label}: the last file does not exist (imported at ${where}), so that part of the instructions never loads. Fix the path there or remove the import`, topLine);
      } else if (probe.state === "ok" && probe.real) {
        const why = await notLoadedAsWritten(im, want, tool, childDir, sandbox);
        if (why) c.add("warning", "broken-import", `${label}: the import at ${where} is not loaded: ${why}`, topLine);
        else if (depth + 1 > maxHops) {
          tooDeep.push({ real: probe.real, line: topLine, message: `${label}: the last file is ${depth + 1} hops from this one and ${TOOL_NAME[tool]} follows imports only ${maxHops} hops deep, so it is not loaded. Import it from a file closer to this one` });
        } else await visit(probe.real, [...chain, `@${want}`], depth + 1, topLine);
      }
    }
  };
  for (const { im, real } of tops) await visit(real, [`@${importIntent(im, tool)}`], 1, im.line);
  // A file cut off on one path may still load through another, shorter one.
  for (const d of tooDeep) if (!seen.has(d.real)) c.add("warning", "broken-import", d.message, d.line);
}

// secret-in-steering (F13). findSecrets() in redact.ts knows exact key shapes only, so a hit is a
// key format, not a guess. Docs and steering files also carry placeholder keys on purpose
// (AKIAIOSFODNN7EXAMPLE from the AWS docs, sk-ant-xxxx...), and a PEM header with no key under it
// is prose about keys, so those are skipped. The message names the type, line and column, never a
// single character of the key, and the fingerprint hashes the type instead of the line, so a
// baseline file holds nothing derived from the key either.

/** A token that is shaped like a key but was written by a person: a placeholder or an example. */
export function placeholderKey(value: string): boolean {
  if (/example|x{4}|X{4}|your|placeholder|dummy|fake|sample|redacted|changeme|\.\.\.|<|\*{3}/i.test(value)) return true;
  // The random part: what follows the fixed prefix (ghp_, sk-ant-, AKIA, xoxb-, sk_live_).
  const body = value.replace(/^(?:sk-ant-[a-z0-9]{0,8}-?|sk-(?:proj|svcacct|admin)-|sk-|github_pat_|gh[pousr]_|xox[abposr]-|(?:sk|rk)_(?:live|test)_|npm_|AIza|AKIA|ASIA)/, "");
  if (body.length < 12) return true;
  // Words joined by hyphens ("sk-governance-specialist", "xoxb-your-bot-token") are names, not keys.
  if (/^[A-Za-z]{1,40}(?:[-_][A-Za-z]{1,40}){1,30}$/.test(body) && !/[A-Z].*[a-z].*[A-Z]|[a-z].*[A-Z].*[a-z]/.test(body)) return true;
  let run = 1;
  let up = 1;
  let triples = 0;
  const distinct = new Set<string>();
  for (let i = 0; i < body.length; i++) {
    distinct.add(body[i]!);
    if (i === 0) continue;
    const d = body.charCodeAt(i) - body.charCodeAt(i - 1);
    run = d === 0 ? run + 1 : 1;
    up = d === 1 ? up + 1 : 1;
    if (up === 3) triples++;
    // Five of one character, or six in a row like abcdef or 123456, is typed, not generated.
    // So are three short runs such as abc123def456 (a detecting-secrets skill's sample key).
    if (run >= 5 || up >= 6 || triples >= 3) return true;
  }
  return distinct.size < Math.min(10, Math.floor(body.length / 2));
}

/** True when the lines after a PEM header hold key material (a long base64 line), not prose or "...". */
function pemBodyFollows(doc: Doc, line: number): boolean {
  for (let k = line + 1; k <= Math.min(doc.lines.count - 1, line + 2); k++) {
    const t = doc.lines.line(k).trim();
    if (/^[A-Za-z0-9+/=]{40,}$/.test(t) && !placeholderKey(t)) return true;
  }
  return false;
}

/**
 * A code comment that marks a sample as the wrong way to do it: "// VULNERABLE: key visible in
 * source", "# BAD:", "<!-- INSECURE -->". Upper case only, as a label: "bad" in a sentence is not
 * this. Skills scan, 22 Dec 2026: both secret-in-steering errors were fake keys under such a comment.
 */
const SAMPLE_MARK = /(?:\/\/|#|<!--|\/\*|--)\s*(?:=+\s*)?(?:VULNERABLE|INSECURE|BAD|WRONG|UNSAFE|ANTI-?PATTERN)\b/;

function checkSecrets(doc: Doc, c: Collector): void {
  if (!isSteering(doc.kind.kind)) return;
  for (const s of findSecrets(doc.text, CAPS.maxFindingsPerRule)) {
    const value = doc.text.slice(s.start, s.end);
    const li = doc.lines.lineOf(s.start);
    if (s.type === "private key" ? !pemBodyFollows(doc, li) : placeholderKey(value)) continue;
    const column = s.start - doc.lines.start(li) + 1;
    const sample = SAMPLE_MARK.test(doc.lines.line(li)) || (li > 0 && SAMPLE_MARK.test(doc.lines.line(li - 1))) || (li > 1 && SAMPLE_MARK.test(doc.lines.line(li - 2)));
    c.issues.push({
      severity: sample ? "info" : "error",
      rule: "secret-in-steering",
      message: `${sample ? "Marked as a bad example (VULNERABLE, BAD, INSECURE) on this line or the two above, so a note: if it is a real key, the rest still applies. " : ""}Something shaped like a ${s.type} is on this line (column ${column}). Steering files are committed and sent to the model provider every session: revoke the key, delete it here and load it from an environment variable or a secret store. Deleting it does not remove it from git history, which is why it has to be revoked`,
      line: li + 1,
      column,
      endLine: li + 1,
      endColumn: column + (s.end - s.start),
      fingerprintText: `secret-in-steering ${s.type}`,
    });
  }
}

/**
 * Lints one file. grants are the call's include values: dead-command and the .gitignore lookups of
 * stale-path read package.json, Makefile and .gitignore files, so they run only with "config".
 */
export async function lintDoc(doc: Doc, sandbox: Sandbox, grants: ReadonlySet<string> = new Set()): Promise<LintResult> {
  const c = new Collector();
  const body = doc.frontmatter.present ? doc.text.slice(doc.lines.start(Math.min(doc.frontmatter.endLine + 1, doc.lines.count - 1))) : doc.text;
  const tokens = approxTokens(body);
  checkFrontmatter(doc, c);
  checkLength(doc, c, tokens);
  checkProfile(doc, c);
  c.issues.push(...hygieneIssues(doc)); // trailing-whitespace and final-newline (WP7), at most one each
  checkHidden(doc, c);
  checkSecrets(doc, c);
  checkRules(doc, c);
  await checkLinks(doc, sandbox, c);
  await checkRefs(doc, sandbox, c, await submodulesOf(sandbox), grants);
  if (hasUnsafe(doc.path)) {
    c.add("warning", "unsafe-path", `The path ${q(doc.path, 200)} contains control, bidirectional or invisible characters (shown escaped). They can make a name read differently to people and to agents`);
  }
  c.finish();
  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  c.issues.sort((a, b) => order[a.severity] - order[b.severity] || a.line - b.line);
  return { path: doc.path, kind: doc.kind.kind, load: doc.kind.load, tokens, issues: c.issues };
}
