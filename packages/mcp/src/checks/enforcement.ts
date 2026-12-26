// rule-not-enforced: a file Claude Code loads forbids a command or a path, and nothing in the
// project's own settings backs it. The parsing and the tested rules are in enforce.ts.
//
// Runs only with include "config", because it has to read .claude/settings.json. Three outcomes per
// prohibition, and they are kept apart:
// - a deny or ask rule in a settings file has to do with it: nothing is reported;
// - a PreToolUse hook could see the tool call, or the settings turn on plugins (which bring hooks we
//   can't see), or a settings file does not parse: we can't tell. One notice after the findings
//   says how many rules were left unjudged and why;
// - neither: a note on the rule's line with the rule to add, or a warning when an allow rule
//   or defaultMode "acceptEdits" pre-approves the very thing the text forbids.
//
// "Never X without asking" is different: Claude Code's default mode already asks before a command
// or an edit, so such a line is reported only when the settings take that prompt away (an allow
// rule that covers it, or acceptEdits for an edit), or when it is about a read, which never prompts.
//
// Which files: CLAUDE.md, .claude/CLAUDE.md, CLAUDE.local.md and .claude/rules, plus an AGENTS.md
// Claude Code reads (no CLAUDE.md in its folder or above, or a CLAUDE.md imports it). Files in
// example, template, fixture, test and vendored folders are left out. Skills, commands and
// subagents are left out too: their text applies only while they run.
//
// Which settings: .claude/settings.json in the file's folder and every folder above it. Claude Code
// reads only the one in the folder a session starts in (tested, see enforce.ts), so counting them
// all can miss a gap. It can't invent one.

import path from "node:path";
import { matchesAny } from "../config.js";
import type { Doc } from "../doc.js";
import { dp, q } from "../escape.js";
import { parseJsonMap } from "../jsonmap.js";
import { blockCommentSpans, importTargets } from "../load/files.js";
import type { Sandbox } from "../paths.js";
import { AGENT_CONFIG_LOCAL_FILE } from "../policy/agent-config.js";
import { inTestTree, notProjectInstructions } from "../places.js";
import type { CheckContext, ProjectCheck } from "../project.js";
import { findProhibitions, judge, pathAction, quoteRules, settingsView, type Action, type SettingsView, type Verdict } from "../enforce.js";

/** Up to this many findings per file are reported one by one; above it one finding lists them. */
const GROUP_AT = 3;
const LISTED = 6;
const MAX_DOCS = 400;

/** Vendored code, translated copies and generated test output: not this project's own instructions. */
const NOT_OURS = /(?:^|\/)(?:vendor|vendored|third[_-]party|external|node_modules|deps|\.devcontainer|translations?|i18n|locales?|e2e[_-]tests?|test[_-]outputs?|snapshots?|__snapshots__|goldens?)\//i;

/** The folder a steering file belongs to: the one that holds its .claude folder, or its own. */
export function holderOf(rel: string): string {
  const parts = rel.split("/").slice(0, -1);
  const at = parts.lastIndexOf(".claude");
  return (at >= 0 ? parts.slice(0, at) : parts).join("/");
}

const chain = (dir: string): string[] => {
  const out = [""];
  if (dir) dir.split("/").forEach((_, i, a) => out.push(a.slice(0, i + 1).join("/")));
  return out;
};

/** The steering files Claude Code loads as instructions in a session in this project. */
export function claudeLoaded(docs: readonly Doc[], sandbox: Sandbox): Doc[] {
  const own = docs.filter((d) => d.file.root === sandbox.primary && !notProjectInstructions(d.file.rel) && !inTestTree(d.file.rel) && !NOT_OURS.test(d.file.rel));
  const claude = own.filter((d) => (d.kind.kind === "claude-md" && d.kind.load !== "other") || d.kind.kind === "claude-rule");
  const claudeDirs = new Set(claude.filter((d) => d.kind.kind === "claude-md").map((d) => holderOf(d.file.rel)));
  const imported = new Set<string>();
  for (const d of claude) for (const t of importTargets(d)) imported.add(t);
  const out = [...claude];
  for (const d of own) {
    if (d.kind.kind !== "agents-md") continue;
    const dir = holderOf(d.file.rel);
    if (imported.has(d.file.rel) || !chain(dir).some((c) => claudeDirs.has(c))) out.push(d);
  }
  return out;
}

/** Code fences, frontmatter and the block HTML comments Claude Code strips before it loads the file. */
function skipMask(doc: Doc): Uint8Array {
  const spans = blockCommentSpans(doc);
  if (!spans.length) return doc.fence;
  const mask = Uint8Array.from(doc.fence);
  for (const sp of spans) {
    const last = doc.lines.lineOf(Math.max(sp.from, sp.to - 1));
    for (let i = doc.lines.lineOf(sp.from); i <= last; i++) mask[i] = 1;
  }
  return mask;
}

/**
 * True when the finding is worth showing. A "not without asking" rule about a command or an edit
 * is one Claude Code's default mode already keeps by prompting, so it counts only when something in
 * the settings takes the prompt away. Reads never prompt, so those always count.
 */
export function worthReporting(s: Pick<Surveyed, "mode" | "action" | "verdict">): boolean {
  if (s.verdict.state === "enforced") return false;
  return s.mode === "deny" || s.action.tool === "Read" || !!s.verdict.allowedBy;
}

export interface Surveyed {
  doc: Doc;
  /** 0-based. */
  line: number;
  col: number;
  text: string;
  mode: "deny" | "ask";
  action: Action;
  verdict: Verdict;
  /** Settings files that were read for this file; empty when the project has none. */
  settings: string[];
}

/** Every prohibition in the loaded files, with what the project's settings do about it. */
export async function survey(sandbox: Sandbox, docs: readonly Doc[], names: readonly string[] | null, include: ReadonlySet<string>, expired: () => boolean = () => false): Promise<Surveyed[]> {
  const views = new Map<string, Promise<SettingsView | "broken" | null>>();
  const read = (rel: string): Promise<SettingsView | "broken" | null> => {
    let v = views.get(rel);
    if (!v) {
      v = (async () => {
        const probe = await sandbox.probe(path.join(sandbox.primary.real, rel), sandbox.primary.real).catch(() => null);
        if (probe?.state !== "ok") return null;
        try {
          const f = await sandbox.openAs("agent-config", rel, { grants: include });
          const parsed = parseJsonMap(new TextDecoder("utf-8").decode(f.buf), {});
          return parsed.ok ? settingsView(rel, parsed.value) : "broken";
        } catch {
          return "broken";
        }
      })();
      views.set(rel, v);
    }
    return v;
  };
  let tree: { files: Set<string>; dirs: Set<string> } | null = null;
  const exists = (rel: string): "file" | "dir" | null => {
    if (!names) return null;
    if (!tree) {
      tree = { files: new Set(names), dirs: new Set() };
      for (const n of names) for (let i = n.indexOf("/"); i > 0; i = n.indexOf("/", i + 1)) tree.dirs.add(n.slice(0, i));
    }
    return tree.dirs.has(rel) ? "dir" : tree.files.has(rel) ? "file" : null;
  };

  const out: Surveyed[] = [];
  const verdicts = new Map<string, Verdict>();
  let n = 0;
  for (const doc of claudeLoaded(docs, sandbox)) {
    if (expired() || n++ >= MAX_DOCS) break;
    const raw = findProhibitions(doc.text, (i) => doc.lines.start(i), (i) => doc.lines.end(i), doc.lines.count, skipMask(doc));
    if (!raw.length) continue;
    const holder = holderOf(doc.file.rel);
    const settings: SettingsView[] = [];
    let broken = "";
    for (const dir of chain(holder)) {
      const files = [path.posix.join(dir, ".claude/settings.json")];
      if (dir === "" && include.has("config-local")) files.push(AGENT_CONFIG_LOCAL_FILE);
      for (const f of files) {
        const v = await read(f);
        if (v === "broken") broken = f;
        else if (v) settings.push(v);
      }
    }
    const seen = new Set<string>();
    const chainKey = settings.map((s) => s.file).join("|");
    for (const r of raw) {
      const actions = [...r.actions];
      for (const p of r.paths) {
        if (p.ref.path.includes("*")) {
          // A glob is kept as written when it matches at any depth: *.lock, **/gen.ts.
          if (!p.ref.nested || p.ref.path.startsWith("**/")) actions.push(pathAction(p.tool, p.ref, null));
          continue;
        }
        // Written from the file's own folder or from the root.
        const cands = [...new Set([path.posix.join(holder, p.ref.path), p.ref.path])];
        const hit = cands.map((c) => ({ c, kind: exists(c) })).find((x) => x.kind);
        if (p.ref.nested) {
          // A path that is nowhere in the tree gets no rule; stale-path reports those.
          if (hit) actions.push(pathAction(p.tool, { ...p.ref, dir: hit.kind === "dir" }, hit.c));
        } else if (hit?.kind === "dir") actions.push(pathAction(p.tool, { ...p.ref, dir: true }, hit.c));
        else actions.push(pathAction(p.tool, hit ? { ...p.ref, dir: false } : p.ref, null));
      }
      for (const action of actions) {
        const key = action.rules.join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        const ck = `${chainKey}\0${key}\0${action.probes.join("|")}`;
        let verdict = verdicts.get(ck);
        // A settings file we could not read or parse: its rules are unknown, so nothing is claimed.
        if (broken) verdict = { state: "cant-tell", why: "unreadable", file: broken };
        else if (!verdict) verdicts.set(ck, (verdict = judge(action, settings)));
        out.push({ doc, line: r.line, col: r.col, text: r.text, mode: r.mode, action, verdict, settings: settings.map((s) => s.file) });
      }
    }
  }
  return out;
}

const NOT_VISIBLE = "Settings outside the repo (personal, local, managed) aren't checked";

function what(s: Surveyed): string {
  const a = s.action;
  if (a.tool !== "Bash") return `${a.tool === "Edit" ? "edits to" : "reads of"} ${a.label}`;
  if (a.label === "--no-verify") return "a commit or push with --no-verify";
  return a.label.startsWith("push to ") ? `a ${a.label}` : a.label;
}

function where(s: Surveyed): string {
  return s.settings.length ? s.settings.map(dp).join(" or ") : "this project (it has no .claude/settings.json)";
}

function fixOf(s: Surveyed): string {
  const list = s.mode === "ask" ? "permissions.ask" : "permissions.deny";
  return `add ${quoteRules(s.action.rules)} to ${list}`;
}

function single(s: Surveyed): string {
  const a = s.action;
  const hook = `no PreToolUse hook runs on ${a.tool === "Edit" ? "Edit or Write" : a.tool}`;
  const target = s.settings.length ? "" : " in .claude/settings.json";
  const v = s.verdict;
  if (v.state === "none" && v.allowedBy) {
    const by = v.allowedBy.mode
      ? `permissions.defaultMode ${q(v.allowedBy.mode, 30)} in ${dp(v.allowedBy.file)} lets ${a.tool === "Edit" ? "file edits" : "this command"} through without a prompt`
      : `${q(v.allowedBy.rule, 60)} in permissions.allow (${dp(v.allowedBy.file)}) pre-approves what this line ${s.mode === "ask" ? "wants asked first" : "forbids"}`;
    const does = a.tool === "Edit" ? `makes ${what(s)}` : `runs ${what(s)}`;
    return `${by}, so Claude Code ${does} without asking; no deny or ask rule matches it and ${hook}. To back the text, ${fixOf(s)} (deny and ask win over allow and over the mode; ${a.gap}). ${NOT_VISIBLE}`;
  }
  if (s.mode === "ask") {
    // Only reads get here: the default mode never asks before one.
    return `Nothing in ${where(s)} makes Claude Code ask before ${what(s)}: reads in the project need no approval, no ask or deny rule matches it and ${hook}. To get the prompt, ${fixOf(s)}${target} (${a.gap}). ${NOT_VISIBLE}`;
  }
  return `Nothing in ${where(s)} stops ${what(s)}: no deny or ask rule matches it and ${hook}, so this line holds only while Claude follows it. To block it, ${fixOf(s)}${target} (${a.gap}). ${NOT_VISIBLE}`;
}

async function check(ctx: CheckContext): Promise<void> {
  const all = await survey(ctx.sandbox, ctx.docs, ctx.walk?.names ?? null, ctx.include, () => ctx.deadline.expired);
  const byDoc = new Map<Doc, Surveyed[]>();
  let unjudged = 0;
  const unjudgedFiles = new Set<string>();
  const reasons = new Set<string>();
  for (const s of all) {
    if (!worthReporting(s)) continue;
    if (s.verdict.state === "cant-tell") {
      unjudged++;
      unjudgedFiles.add(s.doc.path);
      reasons.add(`${dp(s.verdict.file)} ${s.verdict.why === "hook" ? "has a PreToolUse hook that sees the tool call, and hook scripts are not read" : s.verdict.why === "plugins" ? "turns on plugins, which can bring hooks that are not in the repo" : "could not be read as JSON"}`);
      continue;
    }
    const g = byDoc.get(s.doc);
    if (g) g.push(s);
    else byDoc.set(s.doc, [s]);
  }
  for (const [doc, list] of byDoc) {
    // Pre-approved ones are warnings and always stand alone.
    const warn = list.filter((s) => s.verdict.state === "none" && s.verdict.allowedBy);
    const notes = list.filter((s) => !warn.includes(s));
    for (const s of warn) emit(ctx, doc, s, "warning", single(s), [s]);
    const own = doc.text.includes("asitis-disable") || matchesAny(ctx.config?.ignore ?? [], doc.file.rel) || (ctx.config?.overrides ?? []).some((o) => matchesAny(o.files, doc.file.rel));
    if (notes.length <= GROUP_AT || own) {
      for (const s of notes) emit(ctx, doc, s, "info", single(s), [s]);
      continue;
    }
    const first = notes[0]!;
    const asks = notes.some((s) => s.mode === "ask");
    const shown = notes.slice(0, LISTED).map((s) => `line ${s.line + 1} ${quoteRules(s.action.rules)}${s.mode === "ask" ? " (ask)" : ""}`);
    const more = notes.length > LISTED ? `; and ${notes.length - LISTED} more` : "";
    const target = first.settings.length ? "" : " in .claude/settings.json";
    emit(
      ctx,
      doc,
      first,
      "info",
      `${notes.length} rules in this file forbid a command or a path that nothing in ${where(first)} stops: no deny or ask rule matches and no PreToolUse hook runs on the tool, so they hold only while Claude follows them. To back them, add these to permissions.deny${target}${asks ? ', or to permissions.ask where marked "ask"' : ""}: ${shown.join("; ")}${more}. A Bash rule matches the command as written, not sh -c or a script. ${NOT_VISIBLE}`,
      notes,
    );
  }
  if (unjudged) {
    const files = [...unjudgedFiles].sort();
    const why = [...reasons].sort().join(" and ");
    ctx.note(
      `rule-not-enforced: ${unjudged} ${unjudged === 1 ? "rule" : "rules"} in ${files.slice(0, 3).map(dp).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more files` : ""} ${unjudged === 1 ? "forbids" : "forbid"} a command or a path and ${unjudged === 1 ? "was" : "were"} not judged: ${why}, so whether anything enforces ${unjudged === 1 ? "it" : "them"} is unknown.`,
    );
  }
}

function emit(ctx: CheckContext, doc: Doc, s: Surveyed, severity: "warning" | "info", message: string, group: readonly Surveyed[]): void {
  ctx.report(doc.path, {
    severity,
    rule: "rule-not-enforced",
    message,
    line: s.line + 1,
    column: s.col + 1,
    // The rules are in the fingerprint, so a baseline does not cover a prohibition added later.
    fingerprintText: `rule-not-enforced:${group.map((x) => x.action.rules.join(",")).join("|")}`,
  });
}

export const ENFORCEMENT_CHECK: ProjectCheck = { id: "enforcement", include: "config", ready: true, run: check };
