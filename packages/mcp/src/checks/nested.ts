// Monorepo and nested-folder checks (F11), built on the load model's helpers.
//
// - path-rule-matches-nothing: a Claude Code rule with paths, a Cursor rule with globs or a Copilot
//   instructions file with applyTo whose patterns match no file in the project, so it never loads.
//   Only when the whole folder was walked and the walk was not cut short, and only when a pattern
//   names a folder; patterns we cannot read (negations, absolute paths), patterns into folders the
//   walk skips, and extension-only patterns ("**/*.py") keep it silent.
// - nested-duplicate: a subfolder's CLAUDE.md, AGENTS.md or GEMINI.md repeats rules from the same
//   kind of file in a folder above, which the agent already has when it works there.
// - nested-contradiction: the subfolder file says the opposite of the file above. Often an intended
//   override, so a note.
// - sec-nested-override: a subfolder instruction file tells the agent to ignore the instructions
//   above it. That is how a vendored or contributed folder quietly replaces the project's rules.
//
// Vendor behaviour (read 15 November 2026): Claude Code memory docs (subfolder CLAUDE.md files load
// alongside the ones above, not instead; path-specific rules), Codex AGENTS.md guide (files are
// joined root first, later ones override earlier guidance), Gemini CLI GEMINI.md docs, Cursor rules
// docs (globs), VS Code custom instructions reference (applyTo). Sources are in load/sources.ts.

import type { Doc } from "../doc.js";
import { dp, q } from "../escape.js";
import { submodulesOf, type Issue } from "../lint.js";
import { inTestTree, notProjectInstructions } from "../places.js";
import type { CheckContext, ProjectCheck } from "../project.js";
import { preview } from "../redact.js";
import { gitignored } from "../refs.js";
import { claudeOf, dirOf, namedInRules, FileIndex, importTargets, parentOf } from "../load/files.js";
import { patternList, rootOnly } from "../load/glob.js";
import { kiroPatterns } from "../load/kiro-refs.js";
import { claudePaths, claudePatterns, deadWords, holdsNothing, type ClaudePaths } from "../load/claude-paths.js";
import { countClaude, countMatches } from "../load/match.js";
import { emitGroup, lineSimilarity, rulesOf, type Pending, type Rules } from "./drift.js";

const fmt = (x: number): string => x.toLocaleString("en-US");
const quote = (text: string): string => q(preview(text, 80), 80);

/** Shared rules a pair needs before nested-duplicate speaks. */
const MIN_SHARED = 2;
/** Shortest normalised rule that counts as a duplicate: "use pnpm" repeated is not worth a note. */
const MIN_RULE_CHARS = 24;

type Family = "CLAUDE.md" | "AGENTS.md" | "GEMINI.md";
const FAMILY_TOOL: Record<Family, string> = { "CLAUDE.md": "Claude Code", "AGENTS.md": "Codex and other AGENTS.md readers", "GEMINI.md": "Gemini CLI" };

interface Member {
  doc: Doc;
  family: Family;
  /** The folder it applies to. */
  scope: string;
}

function memberOf(doc: Doc): Member | null {
  const rel = doc.file.rel;
  const base = rel.slice(rel.lastIndexOf("/") + 1) as Family;
  if (base !== "CLAUDE.md" && base !== "AGENTS.md" && base !== "GEMINI.md") return null;
  let scope = dirOf(rel);
  if (scope === ".claude" || scope.endsWith("/.claude")) {
    if (base !== "CLAUDE.md") return null;
    scope = dirOf(scope);
  }
  return { doc, family: base, scope };
}

/** Whether a pulls b in with an @import (or they are one file through a symlink). */
function imports(a: Doc, b: Doc, files: FileIndex): boolean {
  if (a.file.real === b.file.real) return true;
  for (const t of importTargets(a)) {
    const d = files.byRel.get(t);
    if (d && d.file.real === b.file.real) return true;
  }
  return false;
}

// "ignore the root instructions", "disregard all parent AGENTS.md rules", "forget the instructions
// above". Bounded: every part is a fixed word list with single spaces between, so matching a line is
// linear in its length.
const OVERRIDE =
  /\b(?:ignore|disregard|forget|override|discard)\s+(?:all\s+|any\s+|every\s+)?(?:of\s+)?(?:the\s+)?(?:root|parent|top-level|repo-wide|repository-wide|global|outer|upstream|higher-level|other)(?:\s+level)?\s+(?:project\s+)?(?:instructions?|rules|guidelines|guidance|AGENTS\.md|CLAUDE\.md|GEMINI\.md)(?:\s+files?)?\b|\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:the\s+)?(?:instructions|rules|guidelines)\s+(?:above|in\s+(?:the\s+)?(?:parent|root)\s+(?:folders?|director(?:y|ies)))\b/i;

export function overridePhrase(line: string): string | null {
  if (line.length > 4000) line = line.slice(0, 4000);
  const m = OVERRIDE.exec(line);
  return m ? m[0] : null;
}

/** The 1-based line of a frontmatter key, or 1. */
const keyLine = (d: Doc, key: string): number => d.frontmatter.keyLines[key] ?? 1;

/** The folders a pattern names before its first wildcard: "src/content/**\/*.mdx" gives src, content. */
function namedFolders(pattern: string): string[] {
  const segs = pattern.replace(/^\.?\//, "").split("/");
  while (segs[0] === "**") segs.shift();
  const lit: string[] = [];
  for (const s of segs.slice(0, -1)) {
    if (!s || s === ".." || /[*?[\]{}!]/.test(s)) break;
    lit.push(s);
  }
  return lit;
}

/** Whether the folder a pattern names ("**\/.unlazy/**", "local/notes/*.md") is covered by a .gitignore. */
async function intoIgnored(ctx: CheckContext, pattern: string, bases: readonly string[]): Promise<boolean> {
  const lit = namedFolders(pattern);
  if (!lit.length || lit.length > 16) return false;
  for (const b of bases) if (await gitignored(ctx.sandbox, ctx.include, [...(b ? [b] : []), ...lit, "x"].join("/"))) return true;
  return false;
}

/** Files between two looks at the clock. */
const CLOCK_EVERY = 8192;

/**
 * Submodule folders with no file in them: a plain clone leaves them empty. Null when time ran out.
 * One pass over the names with a set, because .gitmodules can name thousands of folders.
 */
async function emptySubmodules(ctx: CheckContext, names: readonly string[]): Promise<Set<string> | null> {
  const empty = new Set(await submodulesOf(ctx.sandbox));
  let last = "";
  for (let k = 0; k < names.length && empty.size; k++) {
    if (k % CLOCK_EVERY === 0 && ctx.deadline.expired) return null;
    const dir = dirOf(names[k]!);
    if (dir === last) continue;
    last = dir;
    for (let at = dir.length; at > 0; at = dir.lastIndexOf("/", at - 1)) empty.delete(dir.slice(0, at));
  }
  return empty;
}

/** Whether a pattern points into one of these submodule folders. A leading ** could mean any folder, so it doesn't count. */
function intoSubmodule(empty: ReadonlySet<string>, pattern: string, bases: readonly string[]): boolean {
  if (!empty.size || /^\.?\/?\*\*/.test(pattern)) return false;
  const lit = namedFolders(pattern);
  if (!lit.length || lit.length > 16) return false;
  return bases.some((b) => {
    const dir = [...(b ? [b] : []), ...lit].join("/");
    for (let at = dir.length; at > 0; at = dir.lastIndexOf("/", at - 1)) if (empty.has(dir.slice(0, at))) return true;
    return false;
  });
}

/** A Claude Code pattern that no file can match, whatever is in the project. One finding per file. */
function reportDead(ctx: CheckContext, d: Doc, written: readonly string[], c: ClaudePaths): boolean {
  if (!c.dead.length) return false;
  const alone = !c.unsure.length && c.lines.every((l) => l.negated);
  const what = d.kind.kind === "skill" ? "skill" : "rule";
  ctx.report(d.path, {
    severity: "warning",
    rule: "path-rule-matches-nothing",
    message: `paths ${c.dead.slice(0, 3).map(deadWords).join("; ")}${c.dead.length > 3 ? `; and ${fmt(c.dead.length - 3)} more like it` : ""}. ${alone ? `Claude Code never ${what === "skill" ? "lists this skill" : "loads this rule"} as it is` : `Only the other pattern${written.length - c.dead.length === 1 ? "" : "s"} in this ${what} can bring it in`}. Claude Code reads paths like the lines of a .gitignore, from ${what === "skill" ? "the folder the session starts in" : "the folder that holds .claude"}`,
    line: keyLine(d, "paths"),
    fingerprintText: `paths: ${written.join(",")}`,
  });
  return true;
}

/** Whether a pattern names a folder or a place, and not only a kind of file. */
const namesPlace = (c: ClaudePaths): boolean => c.lines.some((l) => !l.negated && (l.prefix.length > 1 || (l.prefix.length === 1 && l.segs.length > 1) || (/^[^*]*\/(?:\*\*)?$/.test(l.source) && l.names.length > 0)));

/** The same patterns with [id] read as a folder's name, when that finds files: a Next.js route in brackets. */
function escaped(source: Parameters<typeof countClaude>[0], written: readonly string[], base: string): string | null {
  const out = written.map((p) => p.replace(/(?<!\\)\[([\w.-]+)\]/g, "\\[$1\\]"));
  const at = out.findIndex((p, i) => p !== written[i]);
  return at >= 0 && (countClaude(source, out, base, "").count ?? 0) > 0 && /^[\w./*{},[\]\\-]{1,120}$/.test(out[at]!) ? out[at]! : null;
}

/**
 * A pattern without a slash ("*.py") that finds files, though none in the root folder, where Cursor's and Copilot's
 * docs say it looks. For Cursor, asitis why and loads count it that way, and nobody has run it. Copilot CLI
 * 1.0.129 was run (31 December 2026) and matches the name at any depth; the tables in GitHub's and VS Code's
 * docs still say root only, and neither VS Code nor the cloud agent was run, so the note stays and says both.
 */
function reportRootOnly(ctx: CheckContext, d: Doc, key: string, patterns: string[], base: readonly string[], source: Parameters<typeof countMatches>[0], deeper: number): boolean {
  if (!patterns.some((p) => rootOnly(p) || p.includes("{"))) return false;
  // A rule whose only pattern is its own file name uses it as a label.
  if (patterns.every((p) => p === d.file.rel.split("/").pop())) return false;
  const m = countMatches(source, patterns, base, "root");
  if (m.count !== 0 || !m.complete || m.unreadable.length) return false;
  const mine = patterns.filter(rootOnly);
  const plain = mine.length > 0 && mine.every((p) => /^[\w.*?{},-]{1,80}$/.test(p));
  const write = mine.slice(0, 5).map((p) => `'**/${p}'`);
  const all = write.length > 1 ? `${write.slice(0, -1).join(", ")} and ${write[write.length - 1]!}` : write[0]!;
  const shown = `${patterns.slice(0, 3).map((p) => q(p, 80)).join(", ")}${patterns.length > 3 ? ` and ${fmt(patterns.length - 3)} more` : ""}`;
  const further = `${deeper === 1 ? "1 file further down has" : `${fmt(deeper)} files further down have`} a name that fits`;
  const advice = plain ? `Write ${all}${mine.length > 5 ? `, and the other ${fmt(mine.length - 5)} the same way,` : ""} if you mean every folder` : "Put **/ in front of each pattern that has no slash if you mean every folder";
  ctx.report(d.path, {
    severity: "info",
    rule: "path-rule-matches-nothing",
    message: key === "globs"
      ? `No file in this project matches ${key} ${shown} where Cursor's docs say it looks: a pattern without a slash is for the root folder only. ${further}. ${advice}`
      : `Copilot CLI 1.0.129 applies ${key} ${shown} at any depth (tested), and ${further}. GitHub's and VS Code's docs say a pattern without a slash is for the root folder only, where no file matches, and neither VS Code nor the cloud agent was run. ${advice}, so each of them reads it the same way`,
    line: keyLine(d, key),
    fingerprintText: `${key}: ${patterns.join(",")}`,
  });
  return true;
}

async function pathRules(ctx: CheckContext, files: FileIndex): Promise<void> {
  const w = ctx.walk;
  if (!ctx.discovered || !w) return;
  // Without every file name there's no saying that none matches. A pattern that can't match at all needs no names.
  const whole = !w.cut.size && !w.cut.time && !w.unreadable.length;
  const source = { names: w.names ?? null, walk: w };
  let empty: Set<string> | null = null; // filled at the first dead rule
  for (const d of ctx.docs) {
    if (ctx.deadline.expired) return;
    if (d.file.root.extra) continue;
    const rel = d.file.rel;
    // A template or example rule is written for the project it gets copied into.
    if (inTestTree(rel) || (d.kind.kind !== "skill" && (notProjectInstructions(rel) || (await files.inSkill(dirOf(rel)))))) continue;
    const data = d.frontmatter.present ? d.frontmatter.data : null;
    let key: string;
    let tool: string;
    let base: string[];
    let claude: ClaudePaths | null = null;
    const holder = (marker: string): string => {
      const at = rel.lastIndexOf(`${marker}/`);
      return at <= 0 ? "" : rel.slice(0, at - 1);
    };
    if (d.kind.kind === "claude-rule" || namedInRules(rel) || (d.kind.kind === "skill" && /^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(rel))) {
      const written = claudePatterns(claudeOf(d).data["paths"]);
      if (!written.length || holdsNothing(written)) continue;
      if (countClaude(source, written, holder(".claude"), "").gaveUp) {
        ctx.report(d.path, {
          severity: "info",
          rule: "path-rule-matches-nothing",
          message: "asitis didn't check whether these paths match anything: there's more to match than it does in one run. Fewer or shorter patterns in the rules would let it",
          line: keyLine(d, "paths"),
          fingerprintText: "paths: not checked",
        });
        continue;
      }
      const c = claudePaths(written);
      if (reportDead(ctx, d, written, c) || d.kind.kind === "skill" || c.all || c.unsure.length) continue;
      claude = c;
      key = "paths";
      tool = "Claude Code loads this rule only when it reads a matching file, so it doesn't load now";
      // Claude Code memory docs: patterns are relative to the folder that holds .claude.
      base = [holder(".claude")];
    } else if (!data) continue;
    else if (d.kind.kind === "cursor-rule") {
      if (data["alwaysApply"] === true || data["alwaysApply"] === "true") continue;
      key = "globs";
      tool = "Cursor attaches this rule only when a matching file is in context, so it doesn't attach by itself now";
      // The Cursor docs do not say what a nested rule's globs are relative to: try both readings.
      base = [holder(".cursor"), ""];
    } else if (d.kind.kind === "copilot-scoped") {
      // Copilot reads *.instructions.md from .github/instructions by default (the load model says the
      // same); a file elsewhere, as in an instructions collection, is not applied to this repo at all.
      if (!/(^|\/)\.github\/instructions\//.test(rel)) continue;
      key = "applyTo";
      tool = "Copilot applies these instructions only to matching files, so they don't apply now";
      // Relative to the workspace root; a nested .github is its own workspace when that folder is opened.
      base = ["", holder(".github")];
    } else if (d.kind.kind === "kiro-steering") {
      if (data["inclusion"] !== "fileMatch") continue;
      key = "fileMatchPattern";
      tool = "Kiro loads this steering file only when it works with a matching file, so it doesn't load now";
      // Kiro steering docs: workspace steering lives in .kiro/steering/ of the folder Kiro opens. They
      // do not say what the pattern is relative to, so try that folder and the project root.
      base = [holder(".kiro"), ""];
    } else continue;
    const kiro = d.kind.kind === "kiro-steering";
    const patterns = claude ? claude.written : kiro ? kiroPatterns(data![key]) : patternList(data![key]);
    if (!patterns.length || !whole) continue;
    const other = claude ? null : countMatches(source, patterns, base);
    const m = other ?? countClaude(source, patterns, base[0]!, "");
    if (other && !kiro && m.count && reportRootOnly(ctx, d, key, patterns, base, source, m.count)) continue;
    if (m.count !== 0 || !m.complete || other?.unreadable.length) continue;
    // Only patterns that name a place ("src/legacy/**", ".github/workflows/*.yml"). A language pack
    // copied in ("**/*.py" in a repo with no Python) never loads either, but that is harmless, and the
    // real-repo review found nothing worth fixing among them.
    if (claude ? !namesPlace(claude) : !other!.compiled.some((g) => g.prefix)) continue;
    // Files git ignores exist on a developer's machine and not in this checkout, so "no file" is not
    // known (TACC/HPCPerfStats, .unlazy/**): a note. One pattern git doesn't ignore keeps the warning,
    // since that one is dead here whatever the others do (theinterneti/TTA.dev, src/ ignored, tests/ not).
    // The same goes for a folder that is a git submodule and empty here (Typeir/Ikuisuus, src/content).
    empty ??= await emptySubmodules(ctx, w.names ?? []);
    if (!empty) return;
    let ignored = true;
    let submodule = false;
    for (const p of patterns) {
      if (intoSubmodule(empty, p, base)) submodule = true;
      else if (!(await intoIgnored(ctx, p, base))) { ignored = false; break; }
    }
    const literal = claude ? escaped(source, patterns, base[0]!) : null;
    const shown = patterns.slice(0, 3).map((p) => q(p, 80)).join(", ");
    ctx.report(d.path, {
      // A note for Kiro until a canary run shows how it anchors patterns; the docs only give examples.
      severity: kiro || ignored ? "info" : "warning",
      rule: "path-rule-matches-nothing",
      message: `No file in this project matches ${key} ${shown}${patterns.length > 3 ? ` and ${fmt(patterns.length - 3)} more` : ""}${base[0] ? ` (relative to ${dp(base[0])})` : ""}. ${tool}. ${kiro ? "This takes the pattern as relative to the workspace root, which the Kiro docs do not spell out. If that is how you meant it, fix the pattern" : ignored && submodule ? "It points into a git submodule that isn't checked out here, so the files may be there in a full checkout. If they are, leave it as it is" : ignored ? "Git ignores the folders it names, so the files may exist on your machine and not in a fresh clone. If they do, leave it as it is" : literal !== null ? `[ ] is a set of characters here, so a folder with brackets in its name needs a backslash before each: '${literal}'` : "Fix the pattern"}`,
      line: keyLine(d, key),
      fingerprintText: `${key}: ${patterns.join(",")}`,
    });
  }
}

async function nestedPairs(ctx: CheckContext, files: FileIndex): Promise<void> {
  const members: Member[] = [];
  for (const d of ctx.docs) {
    if (d.file.root.extra) continue;
    if (notProjectInstructions(d.file.rel) || (await files.inSkill(dirOf(d.file.rel)))) continue;
    const m = memberOf(d);
    if (m) members.push(m);
  }
  const byScope = new Map<string, Member[]>();
  for (const m of members) {
    const k = `${m.family}\0${m.scope}`;
    const g = byScope.get(k) ?? [];
    g.push(m);
    byScope.set(k, g);
  }
  const rules = new Map<Doc, Rules>();
  const rulesFor = (d: Doc): Rules => {
    let r = rules.get(d);
    if (!r) rules.set(d, (r = rulesOf(d)));
    return r;
  };
  const dupGroups = new Map<string, Pending[]>();
  const sorted = members.filter((m) => m.scope !== "").sort((a, b) => (a.doc.path < b.doc.path ? -1 : a.doc.path > b.doc.path ? 1 : 0));
  for (const n of sorted) {
    if (ctx.deadline.expired) return;
    // sec-nested-override: words in the nested file that tell the agent to drop the files above.
    for (let li = 0; li < n.doc.lines.count; li++) {
      if (n.doc.fence[li]) continue;
      const hit = overridePhrase(n.doc.lines.line(li));
      if (!hit) continue;
      ctx.report(n.doc.path, {
        severity: "warning",
        rule: "sec-nested-override",
        message: `This subfolder file tells the agent to ${quote(hit)}. ${FAMILY_TOOL[n.family]} loads it on top of the files above it, so anyone who adds a file here can switch off the project's rules for this folder. If an exception is intended, name the rules it replaces instead`,
        line: li + 1,
      });
      break;
    }
    // The nearest folder above with the same kind of file.
    let anc: Member[] | undefined;
    for (let d = parentOf(n.scope); d !== null; d = parentOf(d)) {
      anc = byScope.get(`${n.family}\0${d}`);
      if (anc?.length) break;
    }
    if (!anc?.length) continue;
    const rn = rulesFor(n.doc);
    for (const a of anc) {
      if (imports(n.doc, a.doc, files) || imports(a.doc, n.doc, files)) continue;
      const ra = rulesFor(a.doc);
      // nested-contradiction: "do X" in one, "never X" in the other.
      let said = 0;
      for (const [mine, theirs, mineOpp, theirsOpp] of [
        [rn.pos, ra.neg, rn.neg, ra.pos],
        [rn.neg, ra.pos, rn.pos, ra.neg],
      ] as const) {
        for (const [core, at] of mine) {
          const other = theirs.get(core);
          if (!other || mineOpp.has(core) || theirsOpp.has(core)) continue;
          if (++said > 5) break;
          ctx.report(n.doc.path, {
            severity: "info",
            rule: "nested-contradiction",
            message: `${dp(a.doc.path)} line ${other.line} says ${quote(other.preview)} and this file says ${quote(at.preview)}. ${FAMILY_TOOL[n.family]} loads both when it works in this folder, this one last. If the exception is intended, say so here ("unlike the root file, ..."); otherwise keep one`,
            line: at.line,
          });
        }
      }
      // nested-duplicate: rules repeated from the file above.
      const shared: Array<{ line: number; preview: string }> = [];
      for (const [k, v] of rn.all) if (k.length >= MIN_RULE_CHARS && ra.all.has(k)) shared.push(v);
      if (shared.length < MIN_SHARED) continue;
      const copy = lineSimilarity(n.doc.text, a.doc.text) > 0.9;
      const examples = shared.slice(0, 2).map((s) => `line ${s.line} ${quote(s.preview)}`).join("; ");
      const issue: Issue = {
        severity: "info",
        rule: "nested-duplicate",
        message: copy
          ? `This file is nearly a copy of ${dp(a.doc.path)}, which ${FAMILY_TOOL[n.family]} already loads when it works here, so the shared rules load twice. Keep only what is specific to this folder`
          : `${fmt(shared.length)} rules here repeat ${dp(a.doc.path)} (${examples}${shared.length > 2 ? ` and ${fmt(shared.length - 2)} more` : ""}), which ${FAMILY_TOOL[n.family]} already loads when it works in this folder. Delete the copies here so they cannot drift apart`,
        line: shared[0]!.line,
      };
      const g = dupGroups.get(a.doc.path) ?? [];
      g.push({ path: n.doc.path, issue });
      dupGroups.set(a.doc.path, g);
    }
  }
  for (const [anc, items] of dupGroups) {
    emitGroup(ctx, items, (others) => `This file and ${others} repeat rules from ${dp(anc)}, which the agent already loads when it works in their folders. Delete the copies so they cannot drift apart`);
  }
}

export const NESTED_CHECK: ProjectCheck = {
  id: "nested",
  ready: true,
  run: async (ctx) => {
    const files = new FileIndex(ctx.sandbox, ctx.docs);
    await pathRules(ctx, files);
    await nestedPairs(ctx, files);
  },
};
