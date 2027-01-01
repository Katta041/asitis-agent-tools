// Steering files that no tool loads because of where they sit or how they're named, plus the spec
// rules about renamed or legacy formats. Rule texts and sources are in rules/unloaded.meta.ts and
// rules/spec.meta.ts.
//
// Path rules read file names only (the folder walk's name list, or the files the caller named), so
// nothing extra is opened. The others look at linted docs: frontmatter of prompt files, empty
// instruction files, .cursorrules.
//
// What was tested (23 December 2026, Claude Code 2.1.355, one folder on the normal macOS disk and one
// on a case-sensitive APFS disk image, two runs each, model haiku):
// - .claude/skills/flatskill.md: not listed as a skill on either disk.
// - .claude/skills/lowerskill/skill.md: listed on macOS, not on the case-sensitive disk.
// - claude.md and CLAUDE.MD at the root: loaded on macOS, not on the case-sensitive disk.
// Codex (codex-rs/core/src/agents_md.rs) and Gemini CLI (memoryDiscovery.ts) join the exact file
// name to the folder and stat it, so they behave the same way.

import path from "node:path";
import type { Doc } from "../doc.js";
import { dp, pasteable, q } from "../escape.js";
import type { Issue } from "../lint.js";
import { inNotProjectFolder, inTestTree, notProjectInstructions } from "../places.js";
import type { CheckContext, ProjectCheck } from "../project.js";

/** Claude Code version the canary ran on. */
const TESTED = "Claude Code 2.1.355";

/** Skill folders each tool reads, and who reads them. */
const SKILL_HOLDERS: ReadonlyArray<[string, string]> = [
  [".claude/skills", "Claude Code"],
  [".agents/skills", "Codex and VS Code"],
  [".github/skills", "Copilot"],
  [".cursor/skills", "Grok Build (formerly Cursor)"],
  [".gemini/skills", "Gemini CLI"],
  [".codex/skills", "Codex"],
  [".kiro/skills", "Kiro"],
  [".opencode/skills", "OpenCode"],
  // Copilot CLI 1.0.129 (18 December 2026): "Load project skills from .copilot/skills/".
  [".copilot/skills", "Copilot CLI"],
];

/** Loose files in a skills folder that are docs about the folder, not skills. */
const SKILL_FOLDER_DOC = /^(?:index|license|changelog|contributing|agents|claude|gemini|overview|notes|catalog|skills?)\.md$|^_|readme/i;

/** Wrong-case root files: lower-case name -> the name the tool looks for, and who looks. */
const ROOT_NAMES: Record<string, { want: string; who: string; tested: boolean }> = {
  "claude.md": { want: "CLAUDE.md", who: "Claude Code", tested: true },
  "claude.local.md": { want: "CLAUDE.local.md", who: "Claude Code", tested: true },
  "agents.md": { want: "AGENTS.md", who: "Codex", tested: false },
  "agents.override.md": { want: "AGENTS.override.md", who: "Codex", tested: false },
  "gemini.md": { want: "GEMINI.md", who: "Gemini CLI", tested: false },
};

/**
 * Agent tool folders where a .mdc file outside .cursor/rules is a note. Elsewhere a .mdc is almost
 * always content for others: a Cursor plugin's rules/ folder, a downloadable rules file on a docs
 * site (angular's adev/src/context), an integration package. In the 1,000-repo scan none of those
 * were mistakes, so they're not reported.
 */
const AGENT_DIR = /(?:^|\/)\.(?:agents|claude|github|gemini|codex|kiro|opencode|grok)\//;

/** Above this many .mdc files in one folder, one finding speaks for the folder. */
const GROUP_AT = 3;

function fileIssue(rel: string, issue: Omit<Issue, "line" | "column" | "endLine" | "endColumn" | "fingerprintText">, line = 1): Issue {
  return { ...issue, line, fingerprintText: `${issue.rule}:${rel}` };
}

const base = (rel: string): string => rel.slice(rel.lastIndexOf("/") + 1);
const dir = (rel: string): string => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
const join = (d: string, n: string): string => (d ? `${d}/${n}` : n);
const skipPlace = (rel: string): boolean => inNotProjectFolder(rel) || inTestTree(rel);

/** With some second links not followed, a file may load through one of them, so say nothing about it. */
const sure = (ctx: CheckContext): boolean => !ctx.walk?.aliasCut;

/** The git mv command, with mv for a file Git doesn't track yet, or the same in words when a name could mean something to a shell. */
const renameTo = (from: string, to: string, verb = "Rename"): string => (pasteable(from) && pasteable(to) ? `${verb} it: git mv ${from} ${to} (or mv, if Git doesn't track it yet)` : `${verb} it to ${dp(to)} with git mv, or mv if Git doesn't track it yet`);

interface Files {
  /** Every file name known: the walk's list plus the linted docs, root-relative. */
  names: Set<string>;
  /** Linted docs of the primary root, by rel. */
  docs: Map<string, Doc>;
}

function filesOf(ctx: CheckContext): Files {
  const docs = new Map<string, Doc>();
  for (const d of ctx.docs) if (d.file.root === ctx.sandbox.primary) docs.set(d.file.rel, d);
  const names = new Set<string>(ctx.walk?.names ?? []);
  for (const rel of docs.keys()) names.add(rel);
  return { names, docs };
}

function reportAt(ctx: CheckContext, f: Files, rel: string, issue: Issue): void {
  const doc = f.docs.get(rel);
  if (doc) ctx.report(doc.path, issue);
  else ctx.report(ctx.sandbox.display(path.join(ctx.sandbox.primary.real, rel)), issue, { kind: "markdown", lineText: () => "" });
}

// ---------------------------------------------------------------- skills

function skillHolder(rel: string): { holder: string; who: string; rest: string[] } | null {
  for (const [h, who] of SKILL_HOLDERS) {
    // The last match wins, so a/.claude/skills/b/.claude/skills/x.md belongs to the inner folder.
    const at = rel.startsWith(`${h}/`) ? 0 : rel.lastIndexOf(`/${h}/`) + 1;
    if (at === 0 && !rel.startsWith(`${h}/`)) continue;
    const holder = rel.slice(0, at + h.length);
    return { holder, who, rest: rel.slice(holder.length + 1).split("/") };
  }
  return null;
}

/** Longest text read from a candidate file when following links between candidates. */
const MENTION_READ_BYTES = 256 * 1024;

/**
 * The candidates an agent can reach by name: mentioned in a linted file, or in a candidate that is
 * itself reached (copilot-instructions.md links instructions/index.md, which links pr-labels.md).
 * Such a file is a reference page the agent opens on demand, not a broken rule. Follows at most
 * three hops and reads candidate files only (markdown, through the sandbox).
 */
async function reachable(ctx: CheckContext, f: Files, candidates: readonly string[]): Promise<Set<string>> {
  const reached = new Set<string>();
  if (!candidates.length) return reached;
  const mark = (text: string, self: string): boolean => {
    let added = false;
    for (const c of candidates) if (c !== self && !reached.has(c) && text.includes(base(c))) { reached.add(c); added = true; }
    return added;
  };
  for (const [r, d] of f.docs) mark(d.text, r);
  const read = new Map<string, string>();
  for (let hop = 0; hop < 3; hop++) {
    let added = false;
    for (const c of [...reached]) {
      if (read.has(c)) continue;
      let text = f.docs.get(c)?.text;
      if (text === undefined) {
        const opened = await ctx.sandbox.open(path.join(ctx.sandbox.primary.real, c)).catch(() => null);
        text = opened ? opened.buf.subarray(0, MENTION_READ_BYTES).toString("utf8") : "";
      }
      read.set(c, text);
      if (mark(text, c)) added = true;
    }
    if (!added) break;
  }
  return reached;
}

async function looseSkills(ctx: CheckContext, f: Files): Promise<void> {
  if (!sure(ctx)) return;
  const found: Array<{ rel: string; h: NonNullable<ReturnType<typeof skillHolder>> }> = [];
  // Second links count only for a folder no first path already showed as a skills folder, so a file
  // linked into .agents/skills and .claude/skills is reported once.
  const links = [...new Set(ctx.walk?.aliasNames ?? [])].filter((rel) => skillHolder(rel)?.rest.length === 1);
  const seen = new Set<string | null>();
  for (const rel of [...f.names, ...links]) {
    if (!rel.toLowerCase().endsWith(".md") || skipPlace(rel)) continue;
    const h = skillHolder(rel);
    if (!h || h.rest.length !== 1) continue;
    if (links.length) {
      const real = await realRel(ctx, rel);
      if (real !== null && seen.has(real)) continue;
      seen.add(real);
    }
    const name = h.rest[0]!;
    const stem = name.slice(0, -3);
    // FOLLOW-UPS.md, UPSTREAM.md: notes about the folder, not skills.
    if (SKILL_FOLDER_DOC.test(name) || stem === stem.toUpperCase()) continue;
    found.push({ rel, h });
  }
  const reached = await reachable(ctx, f, found.map((x) => x.rel));
  for (const { rel, h } of found) {
    if (reached.has(rel)) continue;
    const name = h.rest[0]!;
    const stem = name.slice(0, -3);
    const command = h.holder.endsWith(".claude/skills") ? `, or to ${dp(join(dir(h.holder), `commands/${name}`))} if it's meant as a slash command` : "";
    const tested = h.who === "Claude Code" ? ` (tested with ${TESTED})` : "";
    reportAt(ctx, f, rel, fileIssue(rel, {
      severity: "warning",
      rule: "skill-not-in-folder",
      message: `${dp(rel)} sits loose in the skills folder. ${h.who} only ${h.who.includes(" and ") ? "load" : "loads"} skills from ${dp(h.holder)}/<name>/SKILL.md, so ${h.who.includes(" and ") ? "they never load" : "it never loads"} this file${tested}. Move it to ${dp(`${h.holder}/${stem}/SKILL.md`)} with name and description in its frontmatter${command}`,
    }));
  }
}

function skillFileCase(ctx: CheckContext, f: Files): void {
  for (const rel of f.names) {
    const name = base(rel);
    if (name.toLowerCase() !== "skill.md" || name === "SKILL.md" || skipPlace(rel)) continue;
    const parts = rel.split("/");
    if (parts.length < 3 || parts[parts.length - 3] !== "skills") continue;
    if (f.names.has(join(dir(rel), "SKILL.md"))) continue;
    reportAt(ctx, f, rel, fileIssue(rel, {
      severity: "warning",
      rule: "skill-filename-case",
      message: `${dp(rel)} must be named SKILL.md. Tools look the file up by its exact name: in a test with ${TESTED} a skill.md loaded on macOS, where file names ignore case, and didn't load on a case-sensitive disk like Linux, CI or a cloud sandbox. ${renameTo(rel, join(dir(rel), "SKILL.md"))}`,
    }));
  }
}

// ---------------------------------------------------------------- .mdc outside .cursor/rules

/** Root-relative real path of a folder, or null. */
async function realRel(ctx: CheckContext, rel: string): Promise<string | null> {
  const p = await ctx.sandbox.probe(path.join(ctx.sandbox.primary.real, rel), ctx.sandbox.primary.real).catch(() => null);
  return p?.state === "ok" && p.rel !== undefined ? p.rel.split(path.sep).join("/") : null;
}

const within = (child: string, parent: string): boolean => child === parent || child.startsWith(`${parent}/`);

/** True when the folder is .cursor/rules (or below it) through a symlink on either side. */
async function linkedIntoRules(ctx: CheckContext, folder: string, cache: Map<string, string | null>): Promise<boolean> {
  const real = await realRel(ctx, folder || ".");
  if (real === null) return false;
  const parts = folder ? folder.split("/") : [];
  for (let i = 0; i <= parts.length; i++) {
    const rules = join(parts.slice(0, i).join("/"), ".cursor/rules");
    if (!cache.has(rules)) cache.set(rules, await realRel(ctx, rules));
    const r = cache.get(rules);
    if (r && within(real, r)) return true;
  }
  return false;
}

/** A README or licence at the top of a repository, by name without its extension. */
const README = /^readme(?:\.[a-z]+)?$/i;
const LICENCE = /^(?:licen[cs]e|copying|unlicense)(?:[-.][\w.-]+)?$/i;

/**
 * Folders below a .cursor/ that hold both a README and a licence: another repository copied in whole.
 * innexar-plat/innexar-usa keeps two rule libraries under .cursor/rules-sources/ this way, 358 findings.
 */
function copiedRepos(names: Iterable<string>): Set<string> {
  const readme = new Set<string>();
  const licence = new Set<string>();
  for (const rel of names) {
    if (!/(?:^|\/)\.cursor\/[^/]+\//.test(rel)) continue;
    const name = base(rel);
    if (README.test(name)) readme.add(dir(rel));
    else if (LICENCE.test(name)) licence.add(dir(rel));
  }
  return new Set([...readme].filter((d) => licence.has(d)));
}

/** The copied repository a folder is in, or null. */
function copiedRepo(folder: string, repos: ReadonlySet<string>): string | null {
  for (let d = folder; d; d = dir(d)) if (repos.has(d)) return d;
  return null;
}

async function strayMdc(ctx: CheckContext, f: Files): Promise<void> {
  if (!sure(ctx)) return;
  // Files Grok Build reads through a path in .cursor/rules, by where they really are.
  const read = new Set([...(ctx.walk?.files ?? []), ...(ctx.walk?.aliases ?? [])].filter((x) => x.root === ctx.sandbox.primary && /(?:^|\/)\.cursor\/rules\//.test(x.rel)).map((x) => x.real));
  const byFolder = new Map<string, string[]>();
  for (const rel of f.names) {
    if (!rel.toLowerCase().endsWith(".mdc") || skipPlace(rel)) continue;
    // .cursor/commands takes .md commands; whether Grok Build reads a .mdc there isn't documented, so leave it.
    if (/(?:^|\/)\.cursor\/(?:rules|commands)\//.test(rel)) continue;
    if (!/(?:^|\/)\.cursor\//.test(rel) && !AGENT_DIR.test(rel)) continue;
    if (read.size) {
      const p = await ctx.sandbox.probe(path.join(ctx.sandbox.primary.real, rel), ctx.sandbox.primary.real).catch(() => null);
      if (p?.real !== undefined && read.has(p.real)) continue;
    } else if (!ctx.walk) {
      // Named files only, so no list of links: look where the same file would be under .cursor/rules.
      const real = await realRel(ctx, rel);
      const at = /^(.*?)(?:^|\/)\.[a-z]+\/(?:rules\/)?(.+)$/.exec(rel);
      if (real !== null && at && (await realRel(ctx, join(at[1]!, `.cursor/rules/${at[2]!}`))) === real) continue;
    }
    const d = dir(rel);
    const list = byFolder.get(d);
    if (list) list.push(rel);
    else byFolder.set(d, [rel]);
  }
  const cache = new Map<string, string | null>();
  const repos = byFolder.size ? copiedRepos(ctx.walk?.names ?? f.names) : new Set<string>();
  for (const [folder, files] of [...byFolder].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (await linkedIntoRules(ctx, folder, cache)) continue;
    files.sort();
    const cursorDir = /(?:^|\/)\.cursor(?:\/|$)/.exec(folder);
    const cursorRoot = cursorDir ? folder.slice(0, cursorDir.index + cursorDir[0].length).replace(/\/$/, "") : null;
    // A copy whose name is already in .cursor/rules is the source a sync script copies from.
    const synced = (rel: string): boolean => f.names.has(`.cursor/rules/${base(rel)}`) || (cursorRoot !== null && f.names.has(`${cursorRoot}/rules/${base(rel)}`));
    const grouped = files.length > GROUP_AT;
    // One finding speaks for a big folder, on its first file. When that one is a copy, on the first that
    // isn't, and then only the others that aren't copies are counted.
    const stray = grouped && synced(files[0]!) ? files.filter((rel) => !synced(rel)) : files;
    const others = stray.length - 1;
    const repo = copiedRepo(folder, repos);
    for (const rel of grouped ? stray.slice(0, 1) : stray) {
      const name = base(rel);
      if (synced(rel)) continue;
      const more = grouped && others > 0 ? ` (and ${others} more .mdc ${others === 1 ? "file" : "files"} in ${dp(folder || ".")})` : "";
      if (cursorRoot !== null) {
        const target = `${cursorRoot}/rules/${name}`;
        if (repo) {
          reportAt(ctx, f, rel, fileIssue(rel, {
            severity: "info",
            rule: "mdc-outside-rules",
            message: `${dp(rel)}${more} is never applied, because Grok Build (formerly Cursor) reads .mdc rules only from .cursor/rules/. ${dp(repo)} has its own README and licence, so it looks like a rule library copied in to pick from. To use a rule from it, copy it to ${dp(`${cursorRoot}/rules/`)}`,
          }));
          continue;
        }
        reportAt(ctx, f, rel, fileIssue(rel, {
          severity: "warning",
          rule: "mdc-outside-rules",
          message: `${dp(rel)}${more} is not in .cursor/rules/, the only folder Grok Build (formerly Cursor) reads .mdc rules from, so it's never applied, whatever its alwaysApply or globs say. Move it to ${dp(target)}`,
        }));
      } else {
        reportAt(ctx, f, rel, fileIssue(rel, {
          severity: "info",
          rule: "mdc-outside-rules",
          message: `${dp(rel)}${more} is a Grok Build (formerly Cursor) rule file outside .cursor/rules/, and Grok Build only reads .mdc rules from there, so it doesn't load this one. If it's meant to be a rule, move it to ${dp(`.cursor/rules/${name}`)}; if a script copies it there, ignore this note`,
        }));
      }
    }
  }
}

// ---------------------------------------------------------------- Copilot suffixes

/** Frontmatter keys only a VS Code prompt file uses. */
const PROMPT_KEYS = /^(?:agent|mode|tools|argument-hint):/m;

/**
 * Whether a file in .github/prompts has VS Code prompt frontmatter (agent, mode, tools or
 * argument-hint). Without it the file is almost always a prompt a GitHub Actions workflow feeds to a
 * model: all 31 such files in the 1,000-repo scan were (cockroach, onyx, iDroid, mattermost).
 */
async function looksLikeVsCodePrompt(ctx: CheckContext, rel: string): Promise<boolean> {
  const opened = await ctx.sandbox.open(path.join(ctx.sandbox.primary.real, rel)).catch(() => null);
  if (!opened) return false;
  const head = opened.buf.subarray(0, 4096).toString("utf8").replace(/^\uFEFF/, "");
  if (!head.startsWith("---")) return false;
  const end = head.indexOf("\n---", 3);
  return end > 0 && PROMPT_KEYS.test(head.slice(3, end));
}

async function copilotSuffix(ctx: CheckContext, f: Files): Promise<void> {
  const found: string[] = [];
  const indexes: string[] = [];
  for (const rel of f.names) {
    const lower = rel.toLowerCase();
    if (!lower.endsWith(".md") || !(rel.startsWith(".github/instructions/") || rel.startsWith(".github/prompts/"))) continue;
    if (base(lower) === "readme.md" || base(lower) === "index.md") indexes.push(rel);
    else if (!lower.endsWith(".instructions.md") && !lower.endsWith(".prompt.md")) found.push(rel);
  }
  // A page that a loaded file links to is read on demand (Babylon.js keeps workflow pages next to its
  // .instructions.md files and links them from an index), so it's not reported.
  const reached = await reachable(ctx, f, [...found, ...indexes]);
  for (const rel of found) {
    if (reached.has(rel)) continue;
    if (rel.startsWith(".github/instructions/")) {
      const fixed = `${rel.slice(0, -3)}.instructions.md`;
      reportAt(ctx, f, rel, fileIssue(rel, {
        severity: "warning",
        rule: "instructions-suffix-missing",
        message: `${dp(rel)} is in .github/instructions but its name doesn't end with .instructions.md, so Copilot skips it (GitHub's docs: "The file name must end with .instructions.md"), and no loaded file links to it. ${renameTo(rel, fixed)}, and give it an applyTo glob in its frontmatter`,
      }));
    } else {
      if (!(await looksLikeVsCodePrompt(ctx, rel))) continue;
      const fixed = `${rel.slice(0, -3)}.prompt.md`;
      reportAt(ctx, f, rel, fileIssue(rel, {
        severity: "info",
        rule: "prompt-suffix-missing",
        message: `${dp(rel)} is in .github/prompts but doesn't end with .prompt.md, so VS Code doesn't offer it as a / prompt, though its frontmatter is written for one. Rename it to ${dp(fixed)}`,
      }));
    }
  }
}

// ---------------------------------------------------------------- wrong-case root files

function rootCase(ctx: CheckContext, f: Files): void {
  for (const rel of f.names) {
    const name = base(rel);
    const d = dir(rel);
    if (d !== "" && !(d === ".claude" && name.toLowerCase() === "claude.md")) continue;
    const want = ROOT_NAMES[name.toLowerCase()];
    if (!want || name === want.want || f.names.has(join(d, want.want))) continue;
    const fixed = join(d, want.want);
    const how = want.tested
      ? `In a test with ${TESTED}, ${dp(name)} loaded on macOS and didn't load on a case-sensitive disk`
      : `It loads on macOS and Windows, where file names ignore case, but not on a case-sensitive disk`;
    reportAt(ctx, f, rel, fileIssue(rel, {
      severity: "warning",
      rule: "steering-file-case",
      message: `${dp(rel)}: ${want.who} looks for ${want.want} by its exact name. ${how}, so CI and cloud agents running on Linux never load it. ${renameTo(rel, fixed)}`,
    }));
  }
}

// ---------------------------------------------------------------- plugin CLAUDE.md

function pluginClaudeMd(ctx: CheckContext, f: Files): void {
  for (const rel of f.names) {
    if (!rel.endsWith("/.claude-plugin/plugin.json")) continue;
    const root = rel.slice(0, -"/.claude-plugin/plugin.json".length);
    // A plugin at the repo root: its CLAUDE.md is also the repo's own, which loads for anyone working here.
    if (!root || skipPlace(rel)) continue;
    const md = `${root}/CLAUDE.md`;
    if (!f.names.has(md)) continue;
    reportAt(ctx, f, md, fileIssue(md, {
      severity: "warning",
      rule: "plugin-claude-md-ignored",
      message: `${dp(md)} is at the root of the plugin in ${dp(root)}. Claude Code doesn't load a plugin's CLAUDE.md for people who install it (the plugins reference says so, and claude plugin validate warns); it only loads when someone works in this folder of the repo. Put instructions users need in a skill, ${dp(`${root}/skills/<name>/SKILL.md`)}`,
    }));
  }
}

// ---------------------------------------------------------------- linted docs

function emptyFiles(ctx: CheckContext, f: Files): void {
  for (const [rel, d] of f.docs) {
    const k = d.kind.kind;
    if (k !== "claude-md" && k !== "agents-md" && k !== "gemini-md" && k !== "copilot-instructions") continue;
    if (notProjectInstructions(rel) || d.text.replace(/^﻿/, "").trim() !== "") continue;
    const who = k === "agents-md" ? "Codex skips an empty AGENTS.md and the other tools get nothing from it" : k === "claude-md" ? "Claude Code gets nothing from it" : k === "gemini-md" ? "Gemini CLI gets nothing from it" : "Copilot gets nothing from it";
    ctx.report(d.path, fileIssue(rel, { severity: "info", rule: "empty-instructions", message: `${dp(rel)} is empty. ${who}. Add the instructions or delete the file` }));
  }
}

function legacyFormats(ctx: CheckContext, f: Files): void {
  const reals = new Set<string>();
  for (const [rel, d] of f.docs) if (!rel.endsWith(".cursorrules")) reals.add(d.file.linkTarget ?? rel);
  for (const [rel, d] of f.docs) {
    const k = d.kind.kind;
    if (k === "cursor-legacy") {
      // A .cursorrules symlinked to AGENTS.md or CLAUDE.md is a deliberate bridge for old Cursor builds.
      if (d.file.linkTarget && reals.has(d.file.linkTarget)) continue;
      if (skipPlace(rel)) continue;
      ctx.report(d.path, fileIssue(rel, {
        severity: "info",
        rule: "cursor-legacy-deprecated",
        message: `${dp(rel)} is Cursor's legacy rules file. Grok Build (formerly Cursor) still reads it, but its docs say it "is legacy and will be deprecated". Move the rules to .cursor/rules/<name>.mdc with alwaysApply: true, or into AGENTS.md, which Grok Build also reads`,
      }));
    }
    if (k === "prompt-file" && d.frontmatter.data && Object.hasOwn(d.frontmatter.data, "mode")) {
      const mode = d.frontmatter.data["mode"];
      const shown = typeof mode === "string" ? q(mode, 40) : "";
      const hasAgent = Object.hasOwn(d.frontmatter.data, "agent");
      ctx.report(d.path, fileIssue(rel, {
        severity: "info",
        rule: "prompt-mode-deprecated",
        message: hasAgent
          ? `mode is deprecated in VS Code prompt files, and agent is set too, so VS Code ignores mode here. Delete the mode line`
          : `mode is deprecated in VS Code prompt files; VS Code still reads it for now and shows "The 'mode' attribute has been deprecated. Please rename it to 'agent'". Rename mode to agent${shown ? ` and keep the value, ${shown}` : ""}`,
      }, d.frontmatter.keyLines["mode"] ?? 1));
    }
    if (rel.endsWith(".chatmode.md")) {
      const stem = base(rel).slice(0, -".chatmode.md".length);
      ctx.report(d.path, fileIssue(rel, {
        severity: "info",
        rule: "chatmode-renamed",
        message: `Chat modes are now custom agents, and VS Code's docs say to rename .chatmode.md files to .agent.md. VS Code only finds .github/chatmodes through a deprecated setting of its Local harness, which goes away in February 2027. ${renameTo(rel, `.github/agents/${stem}.agent.md`, "Move")}`,
      }));
    }
  }
}

export const UNLOADED_CHECK: ProjectCheck = {
  id: "unloaded",
  ready: true,
  async run(ctx: CheckContext): Promise<void> {
    const f = filesOf(ctx);
    await looseSkills(ctx, f);
    skillFileCase(ctx, f);
    await strayMdc(ctx, f);
    await copilotSuffix(ctx, f);
    rootCase(ctx, f);
    pluginClaudeMd(ctx, f);
    emptyFiles(ctx, f);
    legacyFormats(ctx, f);
  },
};
