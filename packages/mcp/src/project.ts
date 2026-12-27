// Project-level linting, shared by the lint_steering tool and the asitis CLI. Owner: WP0.
// Order: load config, walk or take the given paths, lint each markdown file, cross-file checks,
// the project checks registered in checks/index.ts, then applyConfig (config.ts). Findings for the
// CLI formats are built last, sorted by path, line and severity.

import path from "node:path";
import { PROJECT_CHECKS } from "./checks/index.js";
import { applyConfig, hiddenSecurityNote, loadConfig, matchesAny, type HiddenSecurity, type LoadedConfig } from "./config.js";
import { analyse, type Doc } from "./doc.js";
import { ALIAS_CUT_NOTE, Deadline, unlintedLink, walk, withNewFiles, type UnlintedLink, type WalkResult } from "./discover.js";
import { dp } from "./escape.js";
import { findingPath, toFindings, type Finding, type FindingSource, type LineText } from "./findings.js";
import { TOOL_NAME, type Kind } from "./kinds.js";
import { CAPS } from "./limits.js";
import { APP_SKILL_NAME, lintDoc, maybeAppSkill, outsideSkillFolders, readsAsRule, type Issue, type LintResult } from "./lint.js";
import { UserError, type Sandbox } from "./paths.js";
import { categoryOf } from "./rules/registry.js";
import { redact } from "./redact.js";
import { importsOf } from "./load/files.js";
import { inTestFolder } from "./places.js";
import { INVISIBLE_NAMES, isVariationSelector } from "./scan.js";

/** Opt-in scans. config-local also reads .claude/settings.local.json and implies config. */
// Include, INCLUDE_VALUES and findingPath live in findings.ts so config.ts can use them without an
// import cycle back into this file. Re-exported here for the callers that already import them.
export { INCLUDE_VALUES, findingPath, type Include } from "./findings.js";
import type { Include } from "./findings.js";

export interface ProjectOptions {
  /** Files to lint. Empty or missing: every steering file under the root (up to CAPS.lintMaxFiles). */
  targets?: string[];
  include?: readonly Include[];
  deadline: Deadline;
  /** --config: a config file other than <root>/.asitisrc.json. */
  configPath?: string;
  /** --baseline: findings whose fingerprint is in this file are marked suppressed. */
  baselinePath?: string;
  /**
   * Honour include from the config file (extends strict counts as include skills and config).
   * Only the CLI sets this: the user runs it on purpose. The MCP server leaves it off, so a
   * cloned repo's config can never widen what the server reads; include comes from the call.
   */
  configInclude?: boolean;
  /**
   * Apply the repo's .asitisrc.json and baseline to security rules as well. The CLI sets it; the MCP
   * server only when the call passes trustRepoConfig. Without it a cloned repo's own config cannot
   * turn off, lower, ignore or baseline a security finding (config.ts, HiddenSecurity).
   */
  trustRepoConfig?: boolean;
  /** Files linted when walking the folder. MCP default CAPS.lintMaxFiles; the CLI passes CAPS.walkMaxFiles. */
  maxFiles?: number;
}

export interface ProjectResult {
  /** One per linted file: markdown files first (in lint order), then files added by project checks. */
  results: LintResult[];
  /** The markdown files, parallel to the first docs.length entries of results. */
  docs: Doc[];
  failures: Array<{ path: string; error: string }>;
  discovered: boolean;
  /** The folder walk, when discovered is true. */
  walk?: WalkResult;
  foundCount: number;
  truncated: boolean;
  timedOut: boolean;
  /** Why the walk stopped early, or "". */
  walkNote: string;
  /** Which limit cut the walk short, if any: folders past the depth limit, the file or entry limit, or the time limit. */
  cut: { depth: boolean; size: boolean; time: boolean };
  /** One-line notices for the user (an include value that is not available yet, for example). */
  notes: string[];
  /** Folders the walk could not list (permission denied) and no ignore pattern covers, root-relative. */
  unreadable: string[];
  include: ReadonlySet<Include>;
  config: LoadedConfig | null;
  /** What the repo's config and baseline did to security findings (see config.ts). */
  hiddenSecurity: HiddenSecurity;
  /** One line about hiddenSecurity, or null. Every output shows it: it is never folded into notes, so --quiet keeps it too. */
  hiddenNote: string | null;
  /** Findings for the CLI formats, with fingerprints, sorted. Computed on first call. */
  findings(): Finding[];
}

/** A file a project check reports on that is not a linted markdown file (a script, a JSON config). */
export interface ExtraFile {
  kind: Kind;
  /** Text of a 1-based line, for fingerprints and default columns. */
  lineText?: LineText;
}

export interface CheckContext {
  sandbox: Sandbox;
  docs: readonly Doc[];
  results: readonly LintResult[];
  include: ReadonlySet<Include>;
  deadline: Deadline;
  /** True when the whole folder was walked, false when the caller named files. */
  discovered: boolean;
  /** The folder walk, with every file name (names only), when discovered is true. */
  walk?: WalkResult;
  /**
   * Targets the caller named that are not markdown (a pre-commit run passes changed scripts).
   * Only set when include is not empty. A check that handles one calls claim(); the rest are
   * reported as not linted.
   */
  otherTargets: readonly string[];
  claim(target: string): void;
  /** Adds a finding to a file. path is the display path (sandbox.display). New files get a result of their own. */
  report(path: string, issue: Issue, file?: ExtraFile): void;
  /** A one-line notice shown after the findings. */
  note(text: string): void;
  /** The project's .asitisrc.json, for checks with options (ruleOptions in config.ts). Null without one. */
  config: LoadedConfig | null;
}

export interface ProjectCheck {
  /** Matches the meta file and the owner track: drift, skills, agent-config. */
  id: string;
  /** Runs only when this include value was given. Undefined: runs on every project lint. */
  include?: Include;
  /** False while the check is a stub. Asking for its include then gives a "not available" notice. */
  ready: boolean;
  run(ctx: CheckContext): Promise<void>;
}

/** Why a folder walk stopped early, in one sentence, or "" when it did not. */
export function walkCutNote(found: Pick<WalkResult, "truncated" | "cut">): string {
  if (!found.truncated) return "";
  const parts: string[] = [];
  if (found.cut.size) parts.push(`the search stopped after ${n(CAPS.walkMaxFiles)} steering files or ${n(CAPS.walkMaxEntries)} folder entries`);
  if (found.cut.time) parts.push("the search stopped at the time limit");
  if (found.cut.depth) parts.push(`folders more than ${CAPS.walkMaxDepth} levels deep were not searched`);
  if (!parts.length) return "";
  const t = parts.join("; ");
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}.`;
}

const n = (x: number): string => x.toLocaleString("en-US");

const MARKDOWN_TARGET = /\.(md|mdc|markdown|mdx)$|(^|[\\/])\.(cursorrules|windsurfrules|clinerules)$/i;

export async function lintProject(sandbox: Sandbox, opts: ProjectOptions): Promise<ProjectResult> {
  const { deadline } = opts;
  const { config, configNote } = await repoConfig(sandbox, opts);
  const include = new Set<Include>([...(opts.include ?? []), ...(opts.configInclude ? (config?.include ?? []) : [])]);
  // Opt-ins the config asks for that this call did not grant: say so, read nothing extra.
  const asked = opts.configInclude ? [] : (config?.include ?? []).filter((x) => !include.has(x) && !(x === "config" && include.has("config-local")));
  if (include.has("config-local")) include.add("config");

  let targets: string[] = [...(opts.targets ?? [])];
  const otherTargets: string[] = [];
  let discovered = false;
  let truncated = false;
  let foundCount = 0;
  let walkNote = "";
  const cut = { depth: false, size: false, time: false };
  let unreadable: string[] = [];
  let walked: WalkResult | undefined;
  const unlinted: UnlintedLink[] = [];
  if (!targets.length) {
    // Names too (not read), so checks can match path globs against the tree.
    const found = await walk(sandbox, { deadline, collectNames: true });
    walked = found;
    unlinted.push(...found.unlinted); // applyConfig handles ignore, and only a trusted config can hide these
    // A folder an ignore pattern covers was not wanted anyway.
    unreadable = found.unreadable.filter((d) => !(config?.ignore.length && d !== "." && matchesAny(config.ignore, d)));
    discovered = true;
    const files = withNewFiles(found);
    foundCount = files.length;
    walkNote = walkCutNote(found);
    Object.assign(cut, found.cut);
    const maxFiles = opts.maxFiles ?? CAPS.lintMaxFiles;
    truncated = found.truncated || files.length > maxFiles;
    targets = files.slice(0, maxFiles).map((f) => f.abs);
  } else if (include.size) {
    // With an opt-in scan, non-markdown paths go to the project checks instead of failing here.
    otherTargets.push(...targets.filter((t) => !MARKDOWN_TARGET.test(t)));
    targets = targets.filter((t) => MARKDOWN_TARGET.test(t));
  }
  if (!discovered) {
    // A named steering file that is a symlink to something AsItIs does not read is reported, not
    // refused: a CI run must not pass because CLAUDE.md points at notes.txt or out of the checkout.
    const kept: string[] = [];
    for (const t of targets) {
      const lex = sandbox.lexical(t);
      const bad = lex && lex.rel ? await unlintedLink(sandbox, lex.abs, lex.rel, !!lex.root.extra) : null;
      if (bad) unlinted.push(bad);
      else kept.push(t);
    }
    targets = kept;
  }
  const single = !discovered && targets.length === 1 && !otherTargets.length && !unlinted.length;

  let timedOut = false;
  const results: LintResult[] = [];
  const failures: Array<{ path: string; error: string }> = [];
  const docs: Doc[] = [];
  // A folder symlinked into the tree (.claude/skills -> ../.agents/skills, as in next.js) makes the
  // walk find each file twice. Lint it once, under the path found first. Two names for one file in
  // the same folder (CLAUDE.md -> AGENTS.md) are both linted: they are read as different kinds.
  const seenReal = new Map<string, boolean>(); // real path -> reached through a symlinked folder
  for (const t of targets) {
    if (deadline.expired) {
      truncated = true;
      timedOut = true;
      break;
    }
    try {
      const f = await sandbox.open(t);
      if (discovered) {
        const viaFolderLink = path.dirname(f.real) !== path.dirname(t);
        const prior = seenReal.get(f.real);
        if (prior !== undefined && (prior || viaFolderLink)) continue;
        if (prior === undefined) seenReal.set(f.real, viaFolderLink);
      }
      const doc = analyse(f, sandbox.displayFile(f));
      const result = await lintDoc(doc, sandbox, include);
      docs.push(doc);
      results.push(result);
    } catch (e) {
      if (single) throw e;
      failures.push({ path: sandbox.display(t), error: failureText(e, t, sandbox.display(t)) });
    }
  }
  for (const u of unlinted) {
    results.push({
      path: u.path,
      kind: u.kind,
      load: "other",
      tokens: 0,
      issues: [{ severity: "error", rule: "unlinted-steering-target", message: `Not linted: ${u.why}. Agent tools still load it, so hidden instructions in it would go unnoticed. Replace the link with the file itself, or point it at a markdown file inside the project`, line: 1 }],
    });
  }
  if (docs.length > 1) dropSymlinkCopies(docs, results);
  if (docs.length > 1) crossFileChecks(docs, results);

  // Project checks.
  const notes: string[] = [];
  if (configNote) notes.push(configNote);
  if (walked?.aliasCut) notes.push(ALIAS_CUT_NOTE);
  if (unreadable.length) {
    const shown = unreadable.slice(0, 5).map((d) => dp(d)).join(", ");
    notes.push(`Could not read ${unreadable.length === 1 ? "1 folder" : `${unreadable.length} folders`} (permission denied), so the steering files in ${unreadable.length === 1 ? "it were" : "them were"} not linted: ${shown}${unreadable.length > 5 ? ` and ${unreadable.length - 5} more` : ""}. Fix the permissions, or add the folder to ignore in .asitisrc.json.`);
  }
  if (asked.length) notes.push(`${config!.path} asks for the ${asked.join("/")} scan; pass include to lint_steering to run it.`);
  const lineTexts = new Map<string, LineText>();
  const claimed = new Set<string>();
  const ctx: CheckContext = {
    sandbox,
    docs,
    results,
    include,
    deadline,
    discovered,
    ...(walked ? { walk: walked } : {}),
    otherTargets,
    claim: (t) => void claimed.add(t),
    report: (p, issue, file) => {
      let r = results.find((x) => x.path === p);
      if (!r) {
        r = { path: p, kind: file?.kind ?? "markdown", load: "other", tokens: 0, issues: [] };
        results.push(r);
        if (file?.lineText) lineTexts.set(p, file.lineText);
      }
      r.issues.push(issue);
    },
    note: (text) => void notes.push(text),
    config,
  };
  for (const check of PROJECT_CHECKS) {
    if (check.include && !include.has(check.include)) continue;
    if (!check.ready) {
      if (check.include) notes.push(`include "${check.include}" is not available in this build yet, so nothing extra was scanned.`);
      continue;
    }
    if (deadline.expired) {
      timedOut = true;
      truncated = true;
      break;
    }
    await check.run(ctx);
  }
  for (const t of otherTargets) {
    if (claimed.has(t)) continue;
    try {
      await sandbox.open(t); // gives the same refusal a markdown-only lint gives
    } catch (e) {
      failures.push({ path: sandbox.display(t), error: failureText(e, t, sandbox.display(t)) });
    }
  }

  // Only on a walk: a file named on the command line is checked at full severity wherever it is.
  if (discovered) demoteExamples(results, docs);
  await demoteOtherPluginKeys(results, sandbox);
  demotePointedRules(results, docs);
  await demoteAppSkillNames(results, docs, sandbox);
  const hiddenSecurity = await applyConfig(config, { sandbox, results, docs, include, lineTexts, trustRepoConfig: opts.trustRepoConfig === true, ...(opts.baselinePath === undefined ? {} : { baselinePath: opts.baselinePath }) });
  groupRepeatedKeys(results);
  foldGroups(results);
  // Second net for secrets: every message and notice goes through redact() once more, whichever
  // check wrote it. Quotes are already redacted where they are made (q() in escape.ts, preview()
  // in redact.ts); this catches a value a check put into a message some other way.
  for (const r of results) for (const i of r.issues) i.message = redact(i.message);
  for (let k = 0; k < notes.length; k++) notes[k] = redact(notes[k]!);
  for (const f of failures) f.error = redact(f.error);
  const hiddenNote = hiddenSecurityNote(hiddenSecurity, config?.path ?? ".asitisrc.json");

  let cached: Finding[] | null = null;
  return {
    results,
    docs,
    failures,
    discovered,
    ...(walked ? { walk: walked } : {}),
    foundCount,
    truncated,
    timedOut,
    walkNote,
    cut,
    notes,
    unreadable,
    include,
    config,
    hiddenSecurity,
    hiddenNote,
    findings: () => (cached ??= buildFindings(results, docs, lineTexts)),
  };
}

/**
 * A skill whose name or description says it reviews, scans or attacks for security. Its reference
 * pages quote real attacks to teach them: getsentry/skills alone had 13 findings from such pages
 * (top-company scan, 22 Dec 2026), and 7 security-training repos made most of the sec-* errors in
 * the 607-repo skills scan.
 */
const SECURITY_SKILL = /\b(?:security[- ](?:review|audit|scan\w*|assessment|testing)|pen(?:etration)?[- ]?test\w*|red[- ]team\w*|bug[- ]bount(?:y|ies)|ctf|threat[- ]hunt\w*|prompt[- ]injection|skill[- ]scanner|secops)\b/i;

/**
 * Security findings that are examples, lowered to notes with a reason in front of the message.
 * Two signals, both narrow:
 * - the file is under a tests, fixtures or testdata folder (not a skill or command named "test");
 * - the file is a markdown page inside a skill folder, not the SKILL.md itself, and that SKILL.md's
 *   name or description matches SECURITY_SKILL. The skill's own SKILL.md and its scripts keep
 *   their severity: a poisoned security skill is the obvious disguise.
 * Findings are kept, not dropped, so a reader still sees them. Files named explicitly are not lowered.
 */
function demoteExamples(results: LintResult[], docs: Doc[]): void {
  const securitySkills: string[] = [];
  for (const d of docs) {
    if (d.kind.kind !== "skill" || !d.frontmatter.present || !d.frontmatter.data) continue;
    const data = d.frontmatter.data;
    const words = `${typeof data["name"] === "string" ? data["name"] : ""} ${typeof data["description"] === "string" ? data["description"] : ""}`;
    if (SECURITY_SKILL.test(words)) securitySkills.push(path.posix.dirname(d.file.rel) + "/");
  }
  const byPath = new Map(docs.map((d) => [d.path, d]));
  for (const r of results) {
    const rel = r.path.replace(/\\/g, "/");
    const test = inTestFolder(rel);
    const inSecuritySkill = !test && /\.mdx?$/i.test(rel) && securitySkills.some((dir) => dir !== "./" && rel.startsWith(dir));
    const reference = inSecuritySkill && !/(?:^|\/)SKILL\.md$/i.test(rel);
    if (inSecuritySkill && !reference) demoteCodeExamples(r, byPath.get(r.path));
    if (!test && !reference) continue;
    for (const i of r.issues) {
      if (i.severity === "info" || categoryOf(i.rule) !== "security") continue;
      i.severity = "info";
      i.message = `${test ? "In a test or fixture folder, so a note" : "In a reference page of a security skill, which quotes attacks to teach them, so a note"}: ${i.message}`;
    }
  }
}

/**
 * A skill under plugins/<name>/skills/ is treated as a Claude Code plugin's skill, where a misspelt
 * key is surely ignored. When plugins/<name>/ has no plugin manifest for Claude Code, Codex or Cursor,
 * and the repo has no plugin marketplace, it belongs to another tool, whose loader may read that spelling (agent0ai/agent-zero reads
 * allowed_tools from plugins/_desktop/skills/: top-1,000 sample, 23 Dec 2026). Those near-miss
 * warnings become the same note given to skills outside the usual folders. One probe per plugin folder.
 */
async function demoteOtherPluginKeys(results: LintResult[], sandbox: Sandbox): Promise<void> {
  const manifests = new Map<string, Promise<boolean>>();
  const hasManifest = (dir: string): Promise<boolean> => {
    let p = manifests.get(dir);
    if (!p) {
      p = (async () => {
        for (const m of [".claude-plugin/plugin.json", ".codex-plugin/plugin.json", ".cursor-plugin/plugin.json"]) {
          if ((await sandbox.probe(`${dir}/${m}`, sandbox.primary.real).catch(() => null))?.state !== "missing") return true;
        }
        return false;
      })();
      manifests.set(dir, p);
    }
    return p;
  };
  // A marketplace can list plugins that have no plugin.json of their own ("strict": false).
  let marketplace: Promise<boolean> | null = null;
  const inMarketplace = (): Promise<boolean> =>
    (marketplace ??= (async () => {
      for (const m of [".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json"]) {
        if ((await sandbox.probe(m, sandbox.primary.real).catch(() => null))?.state !== "missing") return true;
      }
      return false;
    })());
  for (const r of results) {
    const m = /^((?:.*\/)?plugins\/[^/]+)\/skills\//.exec(r.path.replace(/\\/g, "/"));
    if (!m || /(?:^|\/)\.(?:claude|agents|codex|cursor|github|opencode|gemini)\/skills\//.test(m[1]!)) continue;
    for (const i of r.issues) {
      if (i.rule !== "unknown-key" || i.severity !== "warning") continue;
      const typo = /^(Frontmatter key .+? is not read by .+?); did you mean (.+)\? As written it is ignored$/.exec(i.message);
      if (!typo || (await hasManifest(m[1]!)) || (await inMarketplace())) continue;
      i.severity = "info";
      i.message = `${typo[1]}, which spell it ${typo[2]}. ${m[1]}/ has no Claude Code, Codex or Cursor plugin manifest, so it may be another tool's plugin; check whether that tool's loader reads this spelling`;
    }
  }
}

/**
 * Invisible characters shown on purpose in a security skill's SKILL.md: in a code block or inside a
 * code span, the way a prompt-injection skill shows the zero-width characters it strips
 * (mukul975/Anthropic-Cybersecurity-Skills, zhaoxuya520/reverse-skill: top-1,000 scan, 22 Dec 2026).
 * Only invisible-char, and only when every invisible character on the line is in code: one hidden
 * in the prose of a security skill keeps its severity.
 */
function demoteCodeExamples(r: LintResult, doc: Doc | undefined): void {
  if (!doc) return;
  for (const i of r.issues) {
    if (i.rule !== "invisible-char" || i.severity === "info" || i.line === undefined || i.line < 1 || i.line > doc.lines.count) continue;
    if (!doc.fence[i.line - 1] && !invisibleOnlyInCode(doc.lines.line(i.line - 1))) continue;
    i.severity = "info";
    i.message = `In a code example in a security skill, which shows these characters on purpose, so a note: ${i.message}`;
  }
}

/** Every invisible character on the line sits inside a `code span`. */
function invisibleOnlyInCode(line: string): boolean {
  if (line.length > 4000 || !line.includes("`")) return false;
  for (const ch of line.replace(/`[^`]*`/g, "")) {
    const cp = ch.codePointAt(0)!;
    if (INVISIBLE_NAMES[cp] !== undefined || isVariationSelector(cp) || (cp >= 0xe0000 && cp <= 0xe007f)) return false;
  }
  return true;
}

/**
 * The config to lint with. A repo's own .asitisrc.json that can't be loaded (bad JSON, too big, a
 * symlink out of the folder) is a hard error only when the caller trusts it: the CLI, an explicit
 * --config, or lint_steering with trustRepoConfig. Otherwise (the MCP server's default) a cloned repo
 * could use a broken config to make lint_steering return one error and hide every finding, so the
 * lint runs with the defaults and one note says the config was ignored and why.
 */
async function repoConfig(sandbox: Sandbox, opts: ProjectOptions): Promise<{ config: LoadedConfig | null; configNote: string }> {
  if (opts.configPath !== undefined) return { config: await loadConfig(sandbox, { configPath: opts.configPath }), configNote: "" };
  try {
    return { config: await loadConfig(sandbox, {}), configNote: "" };
  } catch (e) {
    if (opts.trustRepoConfig === true || !(e instanceof UserError)) throw e;
    const why = e.message.length > 300 ? `${e.message.slice(0, 300)}...` : e.message;
    return { config: null, configNote: `.asitisrc.json was ignored and the defaults were used, because it could not be loaded: ${why}` };
  }
}

/**
 * Why a file could not be linted, naming it the way the report does. Walk targets are absolute, and
 * the read errors quote the path they were given, so the absolute path is swapped for the display one.
 */
function failureText(e: unknown, target: string, display: string): string {
  const msg = e instanceof UserError ? e.message : String(e);
  return path.isAbsolute(target) ? msg.split(target).join(display) : msg;
}

/** Root-relative POSIX path for a finding; files under a second root keep their absolute path. */
function buildFindings(results: LintResult[], docs: Doc[], lineTexts: Map<string, LineText>): Finding[] {
  const sources: FindingSource[] = results.map((result, i) => {
    const doc = i < docs.length ? docs[i]! : undefined;
    if (doc) {
      const lineText: LineText = (line) => (line >= 1 && line <= doc.lines.count ? doc.lines.line(line - 1) : "");
      return { result, path: findingPath(doc), lineText };
    }
    return { result, path: result.path, lineText: lineTexts.get(result.path) ?? (() => "") };
  });
  return toFindings(sources, categoryOf);
}

/** The tool that loads this file at the start of every session from the project root, or null. */
function sessionTool(d: Doc): string | null {
  if (d.kind.load !== "every-session") return null;
  switch (d.kind.kind) {
    case "claude-md":
    case "claude-rule":
      return "claude-code";
    case "gemini-md":
      return "gemini-cli";
    case "cursor-rule":
    case "cursor-legacy":
      return "cursor";
    case "windsurf-rule":
      return "windsurf";
    case "cline-rule":
      return "cline";
    case "kiro-steering":
      return "kiro";
    case "copilot-instructions":
      return "copilot";
    default:
      return null; // AGENTS.md is the only file Codex loads at the root
  }
}

/**
 * CLAUDE.md as a symlink to AGENTS.md is linted under both names, since the two names are read as
 * different kinds (imports, length limits). Findings that are the same under both names (a broken
 * link on line 5) are kept only on the file the link points to, so one problem is listed once.
 */
function dropSymlinkCopies(docs: Doc[], results: LintResult[]): void {
  const byReal = new Map<string, number[]>();
  docs.forEach((d, i) => {
    const g = byReal.get(d.file.real) ?? [];
    g.push(i);
    byReal.set(d.file.real, g);
  });
  for (const group of byReal.values()) {
    if (group.length < 2) continue;
    // The file itself is the one not reached through a link; fall back to the first.
    const target = group.find((i) => !docs[i]!.file.linkTarget) ?? group[0]!;
    const seen = new Set(results[target]!.issues.map((x) => `${x.rule}\0${x.line}\0${x.message}`));
    for (const i of group) {
      if (i === target) continue;
      const r = results[i]!;
      r.issues = r.issues.filter((x) => !seen.has(`${x.rule}\0${x.line}\0${x.message}`));
    }
  }
}

/** Most other files named in a grouped unknown-key message. */
const GROUP_NAMES = 3;

/** Files an agent has in context without being pointed to them. */
const ENTRY_KINDS: ReadonlySet<Kind> = new Set<Kind>(["claude-md", "agents-md", "gemini-md", "copilot-instructions", "cursor-legacy"]);
/** An instruction to load rule files. "Rules are loaded from ..." is a claim about the tool, not an instruction. */
const LOADS_RULES = /\bfetch_rules\b|\bload\b:?[^\n]{0,60}(?:\brules?\b|\.mdc\b)/i;
/** The file says the tool attaches rules by itself, which is what the finding says does not happen. */
const CLAIMS_AUTO = /\b(?:auto(?:matically)?[- ]?(?:load|appl|attach|includ)\w*|(?:load|appl|attach|includ)\w*[^\n.]{0,60}\bautomatically)\b/i;
const CLAIMS_ALWAYS = /\balways[- ](?:loaded|applied|included|on|active)\b/i;
/** A rule that says it is for when the user asks for it. The sentence has to be about the rule itself. */
const BY_REQUEST = /^[\s*>_-]*(?:\*\*activation:?\*\*:?\s*)?(?:this\s(?:rule|role|mode|persona)\s(?:is|should\sbe|must\sbe)\s)?(?:only\s)?(?:invoked|activated)\s(?:only\s)?(?:when|if|after)\s(?:the\s)?user\b[^\n]{0,40}\b(?:asks|states|wants|requests|says|invokes)\b|\b(?:this\srule|this\srole)\sis\s(?:manual[- ]only|only\sfor\s@-?mention\w*|(?:invoked|attached|activated|loaded)\s(?:manually|by\shand))\b|^\W*@-?mention\sthis\s(?:rule|role)\b/i;

/**
 * Cursor rules that are loaded on purpose without matching a file: a rule another loaded file tells
 * the agent to read by path, and a role the user calls by name. never-applied and
 * path-rule-matches-nothing are right that nothing attaches them, but there is nothing to repair, so
 * they become notes that say how the rule does get read. The warning stays when:
 * - the file that points here never loads itself, so nobody follows the pointer;
 * - it only lists the rules (an index) and never says to load any;
 * - it says rules load automatically, or are always on, which this one is not.
 */
function demotePointedRules(results: LintResult[], docs: Doc[]): void {
  const wanted = (i: Issue): boolean => i.severity === "warning" && (i.rule === "never-applied" || i.rule === "path-rule-matches-nothing");
  if (!results.some((r) => r.issues.some(wanted))) return;
  const at = new Map(docs.map((d) => [d.path, d]));
  const sources = docs.filter((d) => {
    if (d.file.root.extra || CLAIMS_AUTO.test(d.text)) return false;
    if (!ENTRY_KINDS.has(d.kind.kind)) {
      const f = d.kind.kind === "cursor-rule" ? d.frontmatter.data : null;
      if (!f || !(f["alwaysApply"] === true || f["globs"] || f["description"])) return false;
    }
    return d.text.split("\n").some(saysLoad);
  }).map((doc) => ({ doc, to: pointersOf(doc) }));
  for (const r of results) {
    const d = at.get(r.path);
    if (!d || d.kind.kind !== "cursor-rule") continue;
    for (const i of r.issues) {
      if (!wanted(i)) continue;
      // A pattern that names a place other than the rule's own file is still wrong once the rule is read by path.
      if (i.rule === "path-rule-matches-nothing" && !globsNameSelf(d)) continue;
      const from = sources.find((s) => s.doc !== d && pointsTo(s.to, d.file.rel))?.doc;
      if (from) {
        delete i.group; // its message says something of its own
        i.severity = "info";
        i.message = `Read by path, so a note: ${dp(from.path)} tells the agent to load rules and names this one. It loads only when the agent follows that. ${i.message}`;
      } else if (i.rule === "never-applied" && byRequest(d)) {
        i.severity = "info";
        i.message = `Says it is for when you ask for it, so a note. The agent can't see that until the rule is loaded, so @-mention it, or add a description if the agent should pick it. ${i.message}`;
      }
    }
  }
}

function saysLoad(l: string): boolean {
  const m = l.length <= 2000 ? LOADS_RULES.exec(l) : null;
  return !!m && !/\b(?:not|never|don['\u2019]t|no need to)\b[^.]{0,30}$/i.test(l.slice(0, m.index));
}

/** globs holding only the rule's own path ("van-qa-checks/build-test.mdc"), a label no source file could match. */
function globsNameSelf(d: Doc): boolean {
  const g = d.frontmatter.data?.["globs"];
  const list = (Array.isArray(g) ? g : typeof g === "string" ? g.split(",") : []).map((x) => String(x).trim()).filter(Boolean);
  return list.length > 0 && list.every((x) => /\.mdc$/i.test(x) && `/${d.file.rel}`.endsWith(`/${x.replace(/^\.?\//, "")}`));
}

function byRequest(d: Doc): boolean {
  let seen = 0;
  for (let i = d.frontmatter.endLine + 1; i < d.lines.count && seen < 12; i++) {
    const l = d.lines.line(i);
    if (!l.trim()) continue;
    seen++;
    if (!d.fence[i] && l.length <= 1000 && BY_REQUEST.test(l)) return true;
  }
  return false;
}

/** The rule files one loaded file sends the agent to: by file name, and by folder and name without the ending. */
interface Pointers {
  named: Set<string>;
  /** Names and folders the file calls always loaded: meant to be on, so a rule there that is not is a real finding. */
  always: Set<string>;
}

/**
 * Read once per file, so a project of rules that all name each other stays linear. In AGENTS.md and
 * the like, which talk about many things, the line or the heading or label over it has to say to load
 * the rule; in a rule file that says to load rules anywhere, naming one is enough.
 */
function pointersOf(s: Doc): Pointers {
  const out: Pointers = { named: new Set(), always: new Set() };
  const anywhere = !ENTRY_KINDS.has(s.kind.kind);
  let labelLoads = false;
  let labelAlways = false;
  for (const l of s.text.split("\n")) {
    if (l.length > 2000) continue;
    const always = CLAIMS_ALWAYS.test(l);
    const loads = saysLoad(l);
    if (/^\s*#{1,6}\s/.test(l) || /:\W{0,8}$/.test(l)) {
      labelLoads = loads;
      labelAlways = always;
    }
    // "Core Rules<br>(Always Loaded)" about core/security.mdc.
    if (always) for (const w of l.toLowerCase().split(/[^a-z0-9_-]+/)) if (w) out.always.add(`${w}/`);
    for (const m of l.matchAll(/[^\s`"'()[\]<>{}|,;:*]+/g)) {
      const parts = m[0].replace(/^@/, "").replace(/[.!?]+$/, "").split("/");
      const base = parts.at(-1)!;
      const isFile = /\.mdc$/i.test(base);
      if (!isFile && parts.length < 2) continue;
      const key = isFile ? base : `${parts.at(-2)!}/${base}`;
      if (always || labelAlways) out.always.add(key);
      else if (anywhere || loads || labelLoads) out.named.add(key);
    }
  }
  return out;
}

function pointsTo(p: Pointers, rel: string): boolean {
  const base = path.posix.basename(rel);
  const folder = path.posix.basename(path.posix.dirname(rel));
  const keys = [base, `${folder}/${base.replace(/\.mdc$/i, "")}`];
  if (p.always.has(`${folder.toLowerCase()}/`) || keys.some((k) => p.always.has(k))) return false;
  return keys.some((k) => p.named.has(k));
}

/**
 * name-format errors on skills an app loads itself (maybeAppSkill) become one note. A plugin or
 * marketplace manifest in any folder above means Claude Code, Codex or Cursor may load the skill,
 * so there the error stays. For the same reason, missing frontmatter in a SKILL.md that sits with an
 * app's code (outsideSkillFolders) is a warning: sahajamit/promptwright and lobehub/lobehub read such
 * files themselves and need no frontmatter, but nothing in the file says so, so it is still reported.
 */
async function demoteAppSkillNames(results: LintResult[], docs: Doc[], sandbox: Sandbox): Promise<void> {
  const at = new Map(docs.map((d) => [d.path, d]));
  const seen = new Map<string, Promise<boolean>>();
  const manifest = (dir: string): Promise<boolean> => {
    let p = seen.get(dir);
    if (!p) {
      p = (async () => {
        for (const m of [".claude-plugin", ".codex-plugin", ".cursor-plugin", ".agents/plugins"]) {
          if ((await sandbox.probe(path.posix.join(dir, m), sandbox.primary.real).catch(() => null))?.state !== "missing") return true;
        }
        return false;
      })();
      seen.set(dir, p);
    }
    return p;
  };
  for (const r of results) {
    const d = at.get(r.path);
    if (!d || d.file.root.extra) continue;
    const named = maybeAppSkill(d);
    const outside = outsideSkillFolders(d);
    const wanted = (i: Issue): boolean => i.severity === "error" && ((named && i.rule === "name-format") || (outside && i.rule === "missing-frontmatter"));
    if (!r.issues.some(wanted)) continue;
    let plugin = false;
    for (let dir = path.posix.dirname(d.file.rel); !plugin; dir = path.posix.dirname(dir)) {
      plugin = await manifest(dir);
      if (dir === ".") break;
    }
    if (plugin) continue;
    for (const i of r.issues) {
      if (!wanted(i)) continue;
      if (i.rule === "name-format") {
        i.severity = "info";
        i.message = APP_SKILL_NAME;
      } else {
        i.severity = "warning";
        i.message = "No YAML frontmatter with name and description on line 1. Every agent that loads skills needs it, but none looks in this folder, so it's a warning. If your own code reads this file and doesn't need it, leave it; if an agent should load it, add the frontmatter and move it to a skills folder";
      }
    }
  }
}

/**
 * unknown-key notes with the same message in several files ("version" in 18 SKILL.md files) become
 * one finding on the first file that names how many others have it. Warnings (a likely typo) stay
 * per file, since each needs its own edit. Runs after the config and baseline, so a hidden copy
 * neither counts nor hides the rest.
 */
function groupRepeatedKeys(results: LintResult[]): void {
  const first = new Map<string, { issue: Issue; more: string[] }>();
  for (const r of results) {
    const kept: Issue[] = [];
    for (const i of r.issues) {
      const same = i.rule === "unknown-key" || (i.rule === "name-format" && i.message === APP_SKILL_NAME);
      if (!same || i.severity !== "info" || i.suppressed) {
        kept.push(i);
        continue;
      }
      const g = first.get(i.message);
      if (!g) {
        first.set(i.message, { issue: i, more: [] });
        kept.push(i);
      } else if (!g.more.includes(r.path)) g.more.push(r.path);
      else kept.push(i); // the same key twice in one file is a YAML error, reported on its own
    }
    r.issues = kept;
  }
  for (const { issue, more } of first.values()) {
    if (!more.length) continue;
    const named = more.slice(0, GROUP_NAMES).map((p) => dp(p)).join(", ");
    const rest = more.length > GROUP_NAMES ? ` and ${more.length - GROUP_NAMES} more` : "";
    issue.message += `. The same ${issue.rule === "name-format" ? "is true of" : "key is in"} ${more.length} other ${more.length === 1 ? "file" : "files"} (${named}${rest}), listed here once`;
  }
}

/** Below this many files (after the config and baseline), the findings of a group are listed one by one. */
const FOLD_MIN: Record<string, number> = { "mdc-outside-rules": 4, "path-rule-matches-nothing": 8 };

/** The one message for a group: where it is, how many files, the first few names, what to do. */
const FOLDED: Record<string, (group: string, count: string, names: string) => string> = {
  "mdc-outside-rules": (group, count, names) =>
    !/(?:^|\/)\.cursor\/[^/]+$/.test(group)
      ? `${count} .mdc files under ${dp(group)} are Grok Build (formerly Cursor) rule files outside .cursor/rules/, the only folder it reads .mdc rules from, so it loads none of them: ${names}. Listed here once. If any is meant to be a rule, move it to .cursor/rules/; if a script copies them there, ignore this note`
      : `${count} .mdc files under ${dp(group)} are not in .cursor/rules/, the only folder Grok Build (formerly Cursor) reads .mdc rules from, so none of them is applied, whatever its alwaysApply or globs say: ${names}. Listed here once. Move the ones you want applied to ${dp(`${group.slice(0, group.lastIndexOf("/"))}/rules/`)}. If this is a library you copy rules from, leave it, or turn this rule off for the folder with overrides in .asitisrc.json`,
  "path-rule-matches-nothing": (_group, count, names) =>
    `${count} rules here have path patterns that match no file in this project, which is most of its path rules: ${names}. Listed here once. They never load by themselves here. That's expected for a set of rules kept to copy into other projects. If some are for this one, fix each pattern or delete the file`,
};

/**
 * Findings that say the same thing about one copied rule library or one rule set become one finding
 * on the first file, with the count in its message and every other file in `also`. Runs after the
 * config, inline comments and baseline, so a hidden finding neither counts nor hides the rest, and
 * --write-baseline takes the fingerprints of the files in `also` too, so a rule folder or
 * a dead rule added later is still reported. Never for a security rule: FOLDED has none, and foldGroups ignores any other rule.
 */
function foldGroups(results: LintResult[]): void {
  const groups = new Map<string, Array<{ path: string; issue: Issue }>>();
  for (const r of results) {
    for (const i of r.issues) {
      if (i.group === undefined || !FOLDED[i.rule] || i.suppressed) continue;
      const k = `${i.rule}\0${i.severity}\0${i.group}`;
      const g = groups.get(k);
      if (g) g.push({ path: r.path, issue: i });
      else groups.set(k, [{ path: r.path, issue: i }]);
    }
  }
  const gone = new Set<Issue>();
  for (const g of groups.values()) {
    const all = g.flatMap(({ path: p, issue }) => [{ path: p, line: issue.line, fingerprintText: issue.fingerprintText ?? "" }, ...(issue.also ?? [])]);
    if (g.length < 2 || all.length < FOLD_MIN[g[0]!.issue.rule]!) continue;
    all.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    // The first file keeps the finding: an old baseline has its fingerprint.
    const keep = g.reduce((a, b) => (b.path < a.path ? b : a));
    const rest = all.filter((x) => x.path !== keep.path);
    const { issue } = keep;
    const named = [keep, ...rest.slice(0, GROUP_NAMES - 1)].map((x) => dp(x.path)).join(", ");
    issue.message = FOLDED[issue.rule]!(issue.group!, n(all.length), `${named} and ${n(all.length - GROUP_NAMES)} more`);
    issue.also = rest;
    for (const x of g) if (x !== keep) gone.add(x.issue);
  }
  for (const r of results) {
    if (gone.size && r.issues.some((i) => gone.has(i))) r.issues = r.issues.filter((i) => !gone.has(i));
    for (const i of r.issues) delete i.group;
  }
}

/** A line that is only bold text, as in "**Impact: CRITICAL**" or "__Note__:". */
const BOLD_ONLY = /^(?:\*\*[^*]{1,200}\*\*|__[^_]{1,200}__)\s*:?$/;
/** A line that is only a link, optionally after "Reference:", "Source:", "See" or "More:". */
const LINK_ONLY = /^(?:(?:\*\*|__)?(?:references?|sources?|see(?: also)?|more|docs?|link|read more|learn more|details)(?:\*\*|__)?\s*:?(?:\*\*|__)?\s*)?\[[^\]]{0,300}\]\([^)\s]{0,500}\)\s*\.?$/;

/** A line that is one opening component tag with attributes (<Callout type="info" title="Key Concept">): markup in a writing guide's sample. */
const COMPONENT_TAG = /^<[a-z][\w.-]{0,60}(?:\s[^<>]{0,300})?>$/;
/** An attribution line in italics that every file of a set ends with: "*Part of [X](...): ... MIT.*". */
const FOOTER = /^([*_])(?:part of|maintained by|made by|made with|built by|built with|copyright|licensed under|\u00a9) [^\n]{0,380}\1$/;

/** A list item, a fence or a table row: what a lead-in line introduces. */
const INTRODUCES = /^\s*(?:[-*+]\s|\d+[.)]\s|```|~~~|\|)/;
/**
 * What a lead-in line at i introduces, or null when it introduces nothing: the next non-blank line
 * within three, and for a fence the first line inside it.
 */
function introduced(d: Doc, i: number): string | null {
  const read = (k: number): string => (d.lines.end(k) - d.lines.start(k) < 4000 ? d.lines.line(k).trim().toLowerCase() : "");
  for (let k = i + 1; k < d.lines.count && k <= i + 3; k++) {
    const l = read(k);
    if (l) return !INTRODUCES.test(l) ? null : /^(?:```|~~~)/.test(l) && k + 1 < d.lines.count ? `${l}\n${read(k + 1)}` : l;
  }
  return null;
}
/**
 * A line that only introduces a list ("Configure in `settings.json`:") and introduces something else
 * in the other file. A line that forbids or requires something is a rule either way, and so is
 * "Use conventional commits: `feat:`", whose colon is in the code.
 */
function sharedLeadIn(norm: string, d: Doc, i: number, other: string | null): boolean {
  if (!/[^*_]:$/.test(norm.replace(/`[^`]*`/g, "x")) || /\b(?:never|always|do not|don't|must|avoid|only)\b/.test(norm)) return false;
  const mine = introduced(d, i);
  return mine !== null && other !== null && mine !== other;
}

/** Cross-file heuristics when several files are linted together. */
function crossFileChecks(docs: Doc[], results: LintResult[]): void {
  // Same rule line in two files that the same tool loads in the same session. Files of different
  // tools (AGENTS.md for Codex, .windsurfrules for Windsurf) are never paid for together.
  const byRel = new Map(docs.map((d) => [d.file.rel, d]));
  const groups = new Map<Doc, string>();
  for (const d of docs) {
    const t = sessionTool(d);
    if (t) groups.set(d, t);
  }
  // A file a CLAUDE.md @-imports loads with it.
  for (const d of docs) {
    if (groups.get(d) !== "claude-code" || d.kind.kind !== "claude-md") continue;
    const dir = path.posix.dirname(d.file.rel);
    for (const im of importsOf(d, "claude")) {
      const target = byRel.get(path.posix.normalize(path.posix.join(dir === "." ? "" : dir, im.path)));
      if (target && !groups.has(target)) groups.set(target, "claude-code");
    }
  }
  const seenByTool = new Map<string, Map<string, { path: string; line: number; next: string | null }>>();
  docs.forEach((d, idx) => {
    const tool = groups.get(d);
    if (!tool) return;
    const seen = seenByTool.get(tool) ?? new Map<string, { path: string; line: number; next: string | null }>();
    seenByTool.set(tool, seen);
    const start = d.frontmatter.present ? d.frontmatter.endLine + 1 : 0;
    for (let i = start; i < d.lines.count; i++) {
      if (d.fence[i]) continue;
      const len = d.lines.end(i) - d.lines.start(i);
      if (len < 20 || len > 400) continue;
      const norm = d.lines.line(i).toLowerCase().replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").replace(/\s+/g, " ").trim();
      if (norm.length < 20 || norm.startsWith("#") || norm.startsWith("|")) continue;
      // Boilerplate that rule files repeat by design is not a rule: a bold label ("**Impact:
      // CRITICAL**") unless it reads as an instruction, and a line that is only a link or a
      // "Reference: [blog](...)" pointer (0.3.0 real-repo review: 23 of 29 hits in one repo).
      if (BOLD_ONLY.test(norm) && !readsAsRule(norm)) continue;
      if (LINK_ONLY.test(norm) || FOOTER.test(norm) || COMPONENT_TAG.test(norm)) continue;
      const prev = seen.get(norm);
      if (prev && prev.path !== d.path) {
        if (sharedLeadIn(norm, d, i, prev.next)) continue;
        results[idx]!.issues.push({ severity: "warning", rule: "duplicate-across-files", message: `Same rule also in ${dp(prev.path)} line ${prev.line}; ${TOOL_NAME[tool] ?? tool} loads both files every session, so it is paid for twice. Keep it in one file`, line: i + 1 });
      } else if (!prev) seen.set(norm, { path: d.path, line: i + 1, next: norm.endsWith(":") ? introduced(d, i) : null });
    }
  });
  // Memory topic files that no MEMORY.md in the same folder links to never load.
  const indexes = docs.filter((d) => d.kind.kind === "memory-index");
  docs.forEach((d, idx) => {
    if (d.kind.kind !== "memory-topic") return;
    const dir = d.file.real.slice(0, d.file.real.length - d.file.rel.split("/").pop()!.length);
    const base = d.file.rel.split("/").pop()!;
    const idxDoc = indexes.find((m) => m.file.real.startsWith(dir) && m.file.real.slice(dir.length) === "MEMORY.md");
    if (idxDoc && !idxDoc.text.includes(`(${base})`) && !idxDoc.text.includes(`(./${base})`)) {
      results[idx]!.issues.push({ severity: "warning", rule: "orphan-memory", message: `Not linked from ${dp(idxDoc.path)}, so it never loads. Link it from the index or delete it`, line: 1 });
    }
  });
}
