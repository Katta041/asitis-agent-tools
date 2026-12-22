// skill-file-missing (0.4.14): a skill tells the agent to read or run a file that should ship with
// the skill (references/x.md, scripts/x.py) and the file is not there.
//
// Sources:
// - Claude Code skills docs, "Add supporting files" (https://code.claude.com/docs/en/skills, read
//   23 December 2026): "Skills can include multiple files in their directory", "Reference supporting
//   files from SKILL.md so Claude knows what each file contains and when to load it", with
//   scripts/helper.py "executed, not loaded". ${CLAUDE_SKILL_DIR} is "the directory containing the
//   skill's SKILL.md file" and ${CLAUDE_PLUGIN_ROOT} "the plugin's installation directory".
// - Tested with Claude Code 2.1.355 on 23 December 2026: a project skill that says to run
//   `bash scripts/hello.sh` ran the script from the skill's folder when it was there (2 of 2 runs),
//   and failed with "bash: scripts/hello.sh: No such file or directory", exit 127, when it was not
//   (2 of 2 runs).
//
// Two halves:
// - Links. lint.ts checkLinks reports a SKILL.md link whose target is missing inside the skill folder
//   under this rule instead of broken-link; skillLinkTarget below decides, one finding per path.
//   This check adds the links in the markdown files SKILL.md links to (one level, as the docs show).
// - Runs. A path after an interpreter in a code span or a shell code block (`python scripts/x.py`,
//   `bash scripts/x.sh`, `uv run scripts/x.py`, `npx tsx scripts/x.ts`, `./scripts/x.sh`,
//   "${CLAUDE_SKILL_DIR}/scripts/x.sh"), in SKILL.md and the files it links to.
//
// Precision comes first. In the misses research (1,000 repos, 23 December 2026) about half of the
// bare path mentions in skills were real, so bare mentions are not checked. Not reported: a path
// that exists from the skill folder or any folder above it (a project skill may run the repo's own
// scripts/x.py from the root, a plugin skill one from the plugin root), placeholders (<x>, {x}, $X,
// your-, example, path/to), a path the skill says to create, write or output anywhere in the file,
// .gitignore'd paths, build output and dot folders other than the skill's own, a run the lines just
// above say to copy into the project first ("copy references/x.py into ./scripts/"), runs after a cd to
// another folder in the same block, code inside an example markdown block (```markdown, including
// one whose inner fence closes it early), skills in test, fixture and template folders, and any
// path whose first folder is neither a usual bundle folder (scripts, references, assets, templates
// and the like) nor a folder the skill has.

import path from "node:path";
import { analyse, type Doc } from "../doc.js";
import { q } from "../escape.js";
import type { Issue } from "../lint.js";
import { inFixtureTree, inTestTree } from "../places.js";
import type { CheckContext, ProjectCheck } from "../project.js";
import { codeSpans, existsSomewhere, gitignored, repoIndex } from "../refs.js";
import { extractLinks } from "../scan.js";
import type { Sandbox } from "../paths.js";

export const RULE = "skill-file-missing";

/** Distinct run paths looked up per document. Each one may search the text and the file system. */
const MAX_PATHS = 200;

/** Folders a skill bundles files in. A link into another folder must name a folder the skill has. */
const BUNDLE_DIRS = /^(?:scripts?|bin|references?|refs|assets|templates?|resources|helpers|examples?)$/;

/** Script files an interpreter runs. */
const SCRIPT_EXT = /\.(?:py|sh|bash|zsh|js|mjs|cjs|ts|mts|cts|rb|pl|php|ps1|lua|r|R|jl)$/;

/** A path the skill says is made, not shipped. Checked on every line that names the path. */
const CREATE_WORDS = /\b(?:creat(?:e|es|ed|ing)|generat(?:e|es|ed|ing)|writ(?:e|es|ing)|written|sav(?:e|es|ed|ing)|outputs?|produc(?:e|es|ed|ing)|scaffold(?:s|ed|ing)?|new file|add (?:a|the) (?:file|script)|will be|touch|mkdir|copy|cp|mv|move|download(?:s|ed)?)\b/i;
/** How far before a path the create words count: "Create `scripts/x.py` with", "saved to scripts/x.py". */
const CREATE_WINDOW = 80;

/** Redirects and output flags that write the path: > x, >> x, tee x, -o x, --output x. */
const WRITE_OP = /(?:>{1,2}|\btee(?:\s+-a)?|\s-o|--output(?:-file)?|--out|-O)\s*["']?$/;

/** Fence languages that hold shell commands. A fence with no language counts too. */
const SHELL_LANG = /^(?:bash|sh|shell|zsh|console|terminal|shell-session|shellsession|sh-session|fish|ksh|text|txt|plaintext|cmd|bat|powershell|ps1|pwsh)$/i;
/** Fence languages that hold an example markdown file: nothing inside is an instruction to run. */
const MARKDOWN_LANG = /^(?:markdown|md|mdx|gfm)$/i;

/** Placeholders that stand for the skill folder. $SKILL_DIR is a shell variable the file may set elsewhere (see setsSkillDir). */
const SKILL_DIR_VAR = /^(?:\$\{CLAUDE_SKILL_DIR\}|\$CLAUDE_SKILL_DIR|\$\{SKILL_DIR\}|\$SKILL_DIR|\{baseDir\}|\{basedir\}|\{base_dir\}|\{skillDir\}|\{skill_dir\}|\{SKILL_DIR\})\//;
/** A file that sets SKILL_DIR itself (SKILL_DIR="$HOME/.codex/skills/x") means some other copy of the skill. */
const SETS_SKILL_DIR = /(?:^|[\s;(])(?:export\s+)?SKILL_DIR=/m;
/** Placeholders that stand for the plugin root, which is one of the folders above the skill. */
const PLUGIN_ROOT_VAR = /^(?:\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT)\//;

/** A segment that stands for a name the reader fills in. */
const PLACEHOLDER = /^(?:path|to|foo|bar|baz|xxx+|your[-_.].*|my[-_.].*|some[-_.].*|example[-_.].*|sample[-_.].*|.*[-_]name|name|file(?:name)?|script(?:[-_]name)?|tbd|todo)(?:\.[A-Za-z0-9]{1,8})?$/i;

/** Commands that run the file named after them. Value: how many words make the command. */
const RUNNERS: ReadonlyArray<readonly [RegExp, number]> = [
  [/^(?:python(?:\d(?:\.\d{1,2})?)?|py|node|nodejs|bash|sh|zsh|ksh|fish|bun|tsx|ts-node|ruby|perl|php|pwsh|powershell|source|Rscript|julia|lua|deno)$/, 1],
  [/^(?:uv|poetry|pipenv|deno|bun)$/, 2], // uv run x.py, poetry run python x.py is handled by recursion below
  [/^(?:npx|bunx|pnpx|uvx)$/, 2], // npx tsx x.ts
];

/** Flags of a runner that take a value: uv run --with requests x.py. */
const VALUE_FLAGS = new Set(["--with", "--python", "-p", "--from", "--project", "--directory", "--env-file", "--config", "--import", "--require", "-r", "--loader", "-File", "-f"]);
/** Flags after which the next word is code or a module, not a file: python -m x, node -e "...". */
const STOP_FLAGS = new Set(["-m", "-c", "-e", "--eval", "--print", "-Command", "--module"]);

export interface RunRef {
  /** The path as written, quotes removed. */
  raw: string;
  /** Where to look: "skill" only in the skill folder, "up" in the skill folder and every folder above it. */
  from: "skill" | "up";
  /** The path with any placeholder removed, POSIX, relative. */
  rel: string;
}

/** Splits a command line into words, keeping quoted words whole; quotes removed. Bounded by the line length. */
function words(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote = "";
  let has = false;
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = "";
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      has = true;
      continue;
    }
    if (ch === " " || ch === "\t") {
      if (cur || has) out.push(cur);
      cur = "";
      has = false;
      continue;
    }
    cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}

/** The script path a runner word list starts, or null. ws[0] is the command. */
function scriptOf(ws: string[]): string | null {
  let i = 0;
  // VAR=value prefixes and sudo, env, time, exec.
  while (i < ws.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i]!) || /^(?:sudo|env|time|exec|nohup|command)$/.test(ws[i]!))) i++;
  const cmd = ws[i];
  if (!cmd) return null;
  // ./scripts/x.sh, scripts/x.sh run directly only with ./ or a skill-folder placeholder.
  if (cmd.startsWith("./") || SKILL_DIR_VAR.test(cmd) || PLUGIN_ROOT_VAR.test(cmd)) return cmd;
  const base = cmd.replace(/^.*\//, "");
  let n = 0;
  for (const [re, len] of RUNNERS) if (re.test(base)) { n = len; break; }
  if (!n) return null;
  if (n === 2) {
    const sub = ws[i + 1] ?? "";
    // uv run, poetry run, pipenv run, deno run, bun run; npx tsx, npx ts-node, uvx python.
    if (/^(?:uv|poetry|pipenv|deno|bun)$/.test(base)) {
      if (sub !== "run") return base === "bun" || base === "deno" ? pathAfter(ws, i + 1) : null;
      // poetry run python x.py: the next word may be a runner itself.
      const rest = ws.slice(i + 2);
      if (rest.length && RUNNERS[0]![0].test(rest[0]!.replace(/^.*\//, "")) && !/^(?:bun|deno)$/.test(rest[0]!)) return scriptOf(rest);
      return pathAfter(ws, i + 2);
    }
    if (!/^(?:tsx|ts-node|python3?|node)$/.test(sub.replace(/@.*$/, ""))) return null;
    return pathAfter(ws, i + 2);
  }
  return pathAfter(ws, i + 1);
}

/** The first word from k that is not a flag; null at a flag that ends file arguments. */
function pathAfter(ws: string[], k: number): string | null {
  for (let i = k; i < ws.length && i < k + 8; i++) {
    const w = ws[i]!;
    if (STOP_FLAGS.has(w)) return null;
    if (w.startsWith("-")) {
      if (VALUE_FLAGS.has(w)) i++;
      continue;
    }
    return w;
  }
  return null;
}

/** Shell separators that start a new command: && || ; | and a subshell's ( or $(. */
const SEPARATORS = /\s*(?:&&|\|\||;|\||\$\(|`)\s*/;

/**
 * Every bundled-file run on one command line: `python scripts/x.py`, `./scripts/x.sh`. Returns the
 * path refs and whether the line changes folder (cd somewhere other than the skill folder).
 */
export function runsIn(line: string): { refs: RunRef[]; cd: boolean } {
  const refs: RunRef[] = [];
  let cd = false;
  if (line.length > 2000) return { refs, cd };
  const cmdLine = line.replace(/^\s*(?:[$>%#]|PS>)\s+/, "");
  for (const part of cmdLine.split(SEPARATORS).slice(0, 20)) {
    const ws = words(part.trim().replace(/^\(+\s*/, ""));
    if (!ws.length) continue;
    if (ws[0] === "cd" || ws[0] === "pushd") {
      const to = ws[1] ?? "";
      if (!SKILL_DIR_VAR.test(to + "/") && !/dirname/.test(part)) cd = true;
      continue;
    }
    if (cd) continue;
    const p = scriptOf(ws);
    if (!p) continue;
    const ref = refOf(p);
    if (ref) refs.push(ref);
  }
  return { refs, cd };
}

/** A run path as a RunRef, or null when it is not clearly a bundled file. */
export function refOf(p: string): RunRef | null {
  let t = p.trim().replace(/[),;]+$/, "");
  let from: RunRef["from"] = "up";
  const sd = SKILL_DIR_VAR.exec(t);
  if (sd) {
    t = t.slice(sd[0].length);
    from = "skill";
  } else if (PLUGIN_ROOT_VAR.test(t)) {
    // ${CLAUDE_PLUGIN_ROOT}: in the corpus these were mostly examples about the reader's own plugin
    // (hook-development's "bash ${CLAUDE_PLUGIN_ROOT}/scripts/validate.sh"), so not checked.
    return null;
  }
  while (t.startsWith("./")) t = t.slice(2);
  if (!t || t.length > 300) return null;
  // Placeholders, variables, globs, home and absolute paths, Windows paths.
  if (/[<>{}$*?[\]%~\\|&;=@!^`'"(),]/.test(t) || t.startsWith("/") || t.includes("//") || t.includes("..")) return null;
  if (!SCRIPT_EXT.test(t)) return null;
  const segs = t.split("/");
  if (segs.length < 2 && from === "up") return null; // a bare x.py is usually the user's file
  if (segs.some((s) => s === "" || PLACEHOLDER.test(s) || /^x+\./i.test(s))) return null;
  // Build output and dependency folders are made by a build; dot folders hold tool state.
  if (segs.slice(0, -1).some((s) => /^(?:dist|build|out|target|node_modules|\.venv|venv|__pycache__|coverage|tmp|temp|output|outputs|results)$/i.test(s))) return null;
  return { raw: p, from, rel: t };
}

/** Per line: 0 outside a fence, 1 in a shell fence, 2 in any other fence, 3 in an example markdown block. */
export function fenceKinds(doc: Pick<Doc, "lines" | "frontmatter">): Uint8Array {
  const n = doc.lines.count;
  const out = new Uint8Array(n);
  const start = doc.frontmatter.present ? doc.frontmatter.endLine + 1 : 0;
  let char = "";
  let len = 0;
  let kind = 0;
  let nested = 0; // inner fences opened inside an example markdown block, by intent
  for (let i = start; i < n; i++) {
    const s = doc.lines.line(i);
    const m = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(s.length > 300 ? s.slice(0, 300) : s);
    if (!char) {
      if (m) {
        char = m[1]![0]!;
        len = m[1]!.length;
        const lang = m[2]!.replace(/^\{\.?|\}$/g, "").split(/[,{]/)[0]!;
        kind = MARKDOWN_LANG.test(lang) ? 3 : !lang || SHELL_LANG.test(lang) ? 1 : 2;
        nested = 0;
        out[i] = kind;
        // An example SKILL.md (a markdown block that starts with frontmatter): its inner fences are
        // seldom nested right, so everything after it is read as part of the example.
        if (kind === 3 && i + 1 < n && /^\s*---\s*$/.test(doc.lines.line(i + 1))) {
          out.fill(3, i);
          return out;
        }
      }
      continue;
    }
    out[i] = kind;
    if (!m || m[1]![0] !== char) continue;
    const closing = m[1]!.length >= len && /^ {0,3}(?:`{3,}|~{3,})\s*$/.test(s);
    if (kind === 3) {
      // Inside an example markdown block, ```lang opens an inner block and a bare ``` closes it,
      // even when the outer fence uses the same three backticks (a common way to write one).
      if (!closing && m[2]) { nested++; continue; }
      if (closing && nested > 0) { nested--; continue; }
    }
    if (closing) char = "";
  }
  return out;
}

/** Whether a line says the path is made rather than shipped. */
function saysCreated(line: string, at: number): boolean {
  const before = line.slice(Math.max(0, at - CREATE_WINDOW), at);
  return CREATE_WORDS.test(before) || WRITE_OP.test(before.slice(-40));
}

/** A path-like word: scripts/x.py, ./x.sh, ${CLAUDE_SKILL_DIR}/x.py, references/a.md. */
const PATH_WORD = /(?:\$\{?[A-Za-z_]\w*\}?\/|\{[A-Za-z_]\w*\}\/)?[\w.@+-]+(?:\/[\w.@+-]+)*/g;
/** Text before a path that tests whether it exists: [ -f x ], test -x x, os.path.exists(x, Test-Path x. */
const EXISTENCE_TEST = /(?:\[\[?\s*!?\s*-[efsxr]\s+|test\s+-[efsxr]\s+|exists?\(|is_file\(|Test-Path\s+)["']?$/;

/** The paths a document says it makes, and the paths it tests for, each read in one pass over the text. */
interface DocPaths {
  created: Set<string>;
  tested: Set<string>;
}
const docPaths = new WeakMap<object, DocPaths>();
function pathsOf(doc: Pick<Doc, "lines">): DocPaths {
  let d = docPaths.get(doc);
  if (d) return d;
  d = { created: new Set(), tested: new Set() };
  for (let i = 0; i < doc.lines.count; i++) {
    const line = doc.lines.line(i);
    if (line.length > 4000 || !line.includes(".")) continue;
    for (const m of line.matchAll(PATH_WORD)) {
      const w = m[0];
      if (!/\.[A-Za-z0-9]{1,10}$/.test(w)) continue;
      const key = w.replace(/^(?:\$\{?[A-Za-z_]\w*\}?\/|\{[A-Za-z_]\w*\}\/)/, "").replace(/^(?:\.\/)+/, "");
      if (saysCreated(line, m.index)) d.created.add(key);
      if (EXISTENCE_TEST.test(line.slice(Math.max(0, m.index - 60), m.index))) d.tested.add(key);
    }
  }
  docPaths.set(doc, d);
  return d;
}

/** Whether any line of the document that names this path says the path is made, not shipped. */
export function createdInDoc(doc: Pick<Doc, "lines">, rel: string): boolean {
  return pathsOf(doc).created.has(rel.replace(/^(?:\.\/)+/, ""));
}

/** An existence test on the path ([ -f x ], test -x x, os.path.exists): the skill copes when it is missing. */
function testedInDoc(doc: Pick<Doc, "lines">, rel: string): boolean {
  return pathsOf(doc).tested.has(rel.replace(/^(?:\.\/)+/, ""));
}

/** A finding found while reading a skill, before it is reported once per path. */
interface Hit {
  display: string;
  doc: Doc;
  extra: boolean; // a file the lint did not read (a reference page), reported with its own line text
  line: number; // 1-based
  rel: string;
  how: "link" | "run";
  onlySkill: boolean;
}

/** Paths lint.ts already reported for a SKILL.md, skill-relative, so this check does not repeat them. */
export const reportedLinks = new WeakMap<Doc, Set<string>>();

/**
 * Whether another copy of this skill in the repository has the file (skills/x/scripts/a.py next to
 * a plugin's skills/x/SKILL.md): a mirror that a build step fills in, not a file nobody has. Only
 * asked when a path is about to be reported; the index is built once per run. An index cut short
 * by its size limit counts as "has it", so nothing is reported on a guess.
 */
export async function mirrored(sandbox: Sandbox, skillDirRel: string, rel: string): Promise<boolean> {
  const idx = await repoIndex(sandbox);
  if (!idx.complete) return true;
  return existsSomewhere(idx, `${path.posix.basename(skillDirRel === "." ? "" : skillDirRel) || "."}/${rel}`.replace(/^\.\//, ""));
}

/** Names in each skill folder, read once per SKILL.md. */
const topCache = new WeakMap<Doc, Promise<Set<string>>>();
function skillTop(doc: Doc, sandbox: Sandbox): Promise<Set<string>> {
  let p = topCache.get(doc);
  if (!p) {
    p = sandbox.listDir(path.dirname(doc.file.real)).then((l) => new Set(l.entries.map((e) => e.name)), () => new Set<string>());
    topCache.set(doc, p);
  }
  return p;
}

/**
 * For lint.ts: the skill-relative path a missing SKILL.md link target names when it is a file the
 * skill should ship, so the link is reported as skill-file-missing; null to leave it to broken-link.
 * t is the decoded target without its #fragment. A file counts when its first folder is a usual
 * bundle folder (references/, scripts/, assets/, templates/, examples/) or one the skill has, or it
 * sits next to SKILL.md in a skill that ships other files. A link to the repo's own source
 * (src/app.ts, docs/x.md) stays a broken-link.
 */
export async function skillLinkTarget(doc: Doc, sandbox: Sandbox, t: string, line: number, kinds: Uint8Array): Promise<string | null> {
  if (doc.kind.kind !== "skill" || doc.file.root.extra || !skillInScope(doc.file.rel)) return null;
  const rel = path.posix.normalize(t.replace(/\\/g, "/"));
  if (rel.startsWith("../") || rel === ".." || rel.startsWith("/") || rel === ".") return null;
  if (kinds[line - 1] === 3) return null; // inside an example markdown block
  const segs = rel.split("/");
  if (/[[\]<>{}$*]/.test(rel) || segs.some((x) => PLACEHOLDER.test(x))) return null;
  const top = await skillTop(doc, sandbox);
  if (segs.length === 1 ? ![...top].some((n) => n !== "SKILL.md") : !BUNDLE_DIRS.test(segs[0]!) && !top.has(segs[0]!)) return null;
  if (createdInDoc(doc, t)) return null;
  const dirRel = path.posix.dirname(doc.file.rel);
  if (await gitignored(sandbox, new Set(), dirRel === "." ? rel : `${dirRel}/${rel}`)) return null;
  if (await mirrored(sandbox, dirRel, rel)) return null;
  return rel;
}

/** Skills checked: not under a tests, fixtures or template folder (a template skill names files the copy will have). */
export function skillInScope(rel: string): boolean {
  if (inTestTree(rel) || inFixtureTree(rel)) return false;
  return !rel.split("/").slice(0, -1).some((p) => /^(?:templates?|scaffolds?|boilerplates?|skill[_-]templates?|starters?)$/i.test(p) || LOCALE_DIR.test(p));
}

/**
 * Translated copies of skills (docs/ja-JP/skills/x, i18n/hi/skills/x): documentation, usually
 * without the scripts the original ships.
 */
const LOCALE_DIR = /^(?:i18n|l10n|locales?|translations?|(?:ar|bn|cs|de|el|es|fa|fr|he|hi|id|it|ja|ko|ms|nl|pl|pt|ro|ru|sv|th|tr|uk|ur|vi|zh)(?:[-_](?:[A-Z]{2}|Hans|Hant|hans|hant|[a-z]{2}))?)$/;

/** Message for one missing path. */
export function message(rel: string, how: "link" | "run", more: number, onlySkill = false): string {
  const also = more > 0 ? ` It is named on ${more} more ${more === 1 ? "line" : "lines"} of this skill.` : "";
  const what = how === "run"
    ? `This step runs ${q(rel, 200)}, which is not in the skill's folder${onlySkill ? "" : " or any folder above it"}, so the command fails when the agent follows it (Claude Code runs bundled scripts from the skill's folder).`
    : `${q(rel, 200)} is not in the skill's folder, so an agent that follows this link to the skill's bundled file finds nothing and carries on without it (Claude Code reads a skill's supporting files from the skill's folder).`;
  return `${what}${also} Add the file to the skill, or remove the reference`;
}

// ---------------------------------------------------------------------------------------------

interface SkillCtx {
  sandbox: Sandbox;
  grants: ReadonlySet<string>;
  /** Skill folder, root-relative POSIX ("." at the root). */
  dir: string;
  /** Folders a run may resolve from: the skill folder and every folder above it. */
  up: string[];
  /** Names in the skill folder (files and folders). */
  top: Set<string>;
  probes: Map<string, boolean>;
}

async function exists(s: SkillCtx, rel: string, from: string): Promise<boolean> {
  const key = `${from}\0${rel}`;
  let v = s.probes.get(key);
  if (v === undefined) {
    const abs = path.join(s.sandbox.primary.real, from === "." ? "" : from);
    v = (await s.sandbox.probe(rel, abs)).state === "ok";
    s.probes.set(key, v);
  }
  return v;
}

/** Whether a run path is missing everywhere the agent might look. */
async function runMissing(s: SkillCtx, r: RunRef): Promise<boolean> {
  const key = `run\0${r.from}\0${r.rel}`;
  let v = s.probes.get(key);
  if (v === undefined) {
    v = await runMissingUncached(s, r);
    s.probes.set(key, v);
  }
  return v;
}
async function runMissingUncached(s: SkillCtx, r: RunRef): Promise<boolean> {
  const first = r.rel.split("/")[0]!;
  // A bare path counts only when the skill has its first folder (scripts/ is there, scripts/x.py is
  // not). Without it, "python scripts/train.py" is as likely the user's project or another repo
  // (a model's training script, the repo the skill clones) as a file the skill forgot.
  if (r.from === "up" && !s.top.has(first)) return false;
  if (r.from === "up" && first.startsWith(".")) {
    // .claude/skills/x/scripts/y.py: written from the repo root.
    return !(await exists(s, r.rel, "."));
  }
  for (const d of r.from === "skill" ? [s.dir] : s.up) if (await exists(s, r.rel, d)) return false;
  const full = s.dir === "." ? r.rel : `${s.dir}/${r.rel}`;
  if (await gitignored(s.sandbox, s.grants, full)) return false;
  return !(await mirrored(s.sandbox, s.dir, r.rel));
}

/**
 * Lines of a shell block that work on a project, not on the skill: src/, tests/, k8s/, docker build,
 * kubectl. "python scripts/train.py" next to "python -m pytest tests/" is the reader's own repo.
 */
const PROJECT_BLOCK = /(?:^|[\s"'=(])(?:\.\/)?(?:src|tests?|apps?|packages|k8s|charts|deploy|migrations)\/|\b(?:docker(?:-compose)?\s+(?:build|compose|run)|kubectl|helm|terraform|npm\s+(?:run|test|install)|pnpm|yarn|cargo|go\s+(?:build|test|run)|make)\b/;

/** Words before a path that make it an example or optional: "e.g.", "such as", "if it exists". */
const HEDGED = /\b(?:e\.g\.|i\.e\.|eg[,:]|(?:for example|for instance|such as|like|similar to|if (?:it |they |the scripts? |scripts? )?(?:exists?|is present|are present|available)|if present|when available|(?:its|their) own)\b)/i;

/** Words that put a file somewhere before it runs: "copy x into ./scripts/", "cp x scripts/", "download x to". */
const COPY_WORDS = /\b(?:cop(?:y|ies|ied|ying)|cp|mv|mov(?:e|es|ed|ing)|install(?:s|ed|ing)?|download(?:s|ed|ing)?|curl|wget)\b/i;
/** How many lines before a run a copy step may sit (same line included): a comment above the command, the list item before. */
const COPY_LOOKBACK = 4;
/** How far up a shell block the copy step may be. */
const BLOCK_LOOKBACK = 40;
/** Copy-step lookups per document, so a file that repeats one missing run thousands of times stays linear. Past it, runs are reported as before. */
const MAX_COPY_LOOKUPS = 200;
/** A path-like word ending in a file name, for finding the copy's source on the copy line. */
const FILE_WORD = /[\w.@+-]+(?:\/[\w.@+-]+)*\.[A-Za-z0-9]{1,10}/g;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const clip = (t: string): string => (t.length > 2000 ? t.slice(0, 2000) : t);

/**
 * The lines a copy step for the run on line i may be on: that line, the lines above it in the same
 * shell block (a "# copy x into ./scripts/" comment at the top covers every run below it), and the
 * few non-blank lines above that, stopping at a heading.
 */
function copyWindow(doc: Doc, kinds: Uint8Array, i: number, body: number): string[] {
  const out = [clip(doc.lines.line(i))];
  let j = i - 1;
  if (kinds[i] === 1) {
    for (; j >= body && kinds[j] === 1; j--) {
      const t = doc.lines.line(j);
      if (/^ {0,3}(?:`{3,}|~{3,})/.test(t)) break;
      if (i - j > BLOCK_LOOKBACK) return out;
      out.push(clip(t));
    }
  }
  for (let prose = 0; j >= body && prose < COPY_LOOKBACK - 1; j--) {
    const t = doc.lines.line(j);
    if (!t.trim() || /^ {0,3}(?:`{3,}|~{3,})/.test(t)) continue;
    if (kinds[j] === 0 && /^ {0,3}#{1,6}\s/.test(t)) break;
    out.push(clip(t));
    prose++;
  }
  return out;
}

/**
 * Whether the text before a run says to copy the file into the reader's project first: "copy
 * references/check.py from this skill into ./scripts/", then `python ./scripts/check.py`. The run is
 * then about the project, not the skill folder. Two of three must hold on a line with a copy word:
 * it names the file, it names the run's folder (or the project) as where the copy goes, and the skill
 * ships a file of that name somewhere else. One alone ("install the deps", "copy the output") is not enough.
 */
async function copiedFirst(s: SkillCtx, doc: Doc, kinds: Uint8Array, i: number, body: number, rel: string): Promise<boolean> {
  const base = path.posix.basename(rel);
  const dir = path.posix.dirname(rel);
  const named = new RegExp(`(?:^|[^\\w.-])${escapeRe(base)}(?![\\w-])`);
  const dest = new RegExp(`(?:\\b(?:into|to|under|in)\\s+(?:the\\s+|your\\s+)?[\`"']?(?:\\./)?${escapeRe(dir)}/?(?:[\\s\`"'.,:;)]|$)|\\b(?:into|to|in)\\s+(?:the\\s+|your\\s+)(?:own\\s+)?(?:project|repo|repository|workspace|working (?:directory|folder))\\b)`, "i");
  const cpTo = new RegExp(`\\s(?:\\./)?${escapeRe(dir)}/?$`);
  let ships: boolean | undefined;
  for (const line of copyWindow(doc, kinds, i, body)) {
    if (!COPY_WORDS.test(line)) continue;
    const n = named.test(line);
    const d = dir !== "." && (dest.test(line) || (/\b(?:cp|mv)\s/.test(line) && cpTo.test(line.trimEnd())));
    if (n && d) return true;
    if (!n && !d) continue;
    ships ??= await shipsElsewhere(s, line, rel, base);
    if (ships) return true;
  }
  return false;
}

/** Whether the skill has a file named base at another path: one the copy line names, or one in a bundle folder or next to SKILL.md. */
async function shipsElsewhere(s: SkillCtx, line: string, rel: string, base: string): Promise<boolean> {
  const tried = new Set<string>([rel]);
  const candidates: string[] = [];
  for (const m of line.matchAll(FILE_WORD)) {
    const p = m[0].replace(/^(?:\.\/)+/, "");
    if (path.posix.basename(p) === base && !p.includes("..")) candidates.push(p);
  }
  candidates.push(base);
  for (const d of s.top) if (BUNDLE_DIRS.test(d)) candidates.push(`${d}/${base}`);
  for (const c of candidates) {
    if (tried.has(c)) continue;
    tried.add(c);
    if (await exists(s, c, s.dir)) return true;
  }
  return false;
}

/** Runs in one document: code spans outside fences and lines of shell fences. */
async function scanRuns(s: SkillCtx, doc: Doc, display: string, extra: boolean, hits: Hit[]): Promise<void> {
  const kinds = fenceKinds(doc);
  const body = doc.frontmatter.present ? doc.frontmatter.endLine + 1 : 0;
  const ownSkillDir = !SETS_SKILL_DIR.test(doc.text.length > 2_000_000 ? doc.text.slice(0, 2_000_000) : doc.text);
  const seen = new Set<string>(); // distinct paths looked at, capped so a huge file stays linear
  let copyLookups = 0;
  let moved = false; // a cd earlier in this shell block went somewhere other than the skill folder
  let project = false; // this shell block works on a project (see PROJECT_BLOCK)
  for (let i = body; i < doc.lines.count; i++) {
    const k = kinds[i]!;
    const line = doc.lines.line(i);
    if (k !== 1) moved = false;
    if (k === 2 || k === 3) continue;
    if (k === 1 && /^ {0,3}(?:`{3,}|~{3,})/.test(line)) {
      // A block starts or ends here. Read ahead once to see whether it is about a project.
      moved = false;
      project = false;
      if (i + 1 < doc.lines.count && kinds[i + 1] === 1 && (i === body || kinds[i - 1] !== 1 || /^ {0,3}(?:`{3,}|~{3,})\S/.test(line))) {
        for (let j = i + 1; j < doc.lines.count && kinds[j] === 1 && j < i + 200; j++) {
          const t = doc.lines.line(j);
          if (/^ {0,3}(?:`{3,}|~{3,})\s*$/.test(t)) break;
          if (!/^\s*#/.test(t) && PROJECT_BLOCK.test(t)) { project = true; break; }
        }
      }
      continue;
    }
    if (k === 1 && project) continue;
    const cmds = k === 1 ? [{ c: line, at: 0 }] : codeSpans(line).map(([a, b]) => ({ c: line.slice(a, b), at: a }));
    let lineMoved = false; // prose: a `cd x` span earlier on this line
    for (const { c, at } of cmds) {
      if (/^\s*#/.test(c)) continue; // a shell comment
      const { refs, cd } = runsIn(c);
      if (!moved && !lineMoved) {
        for (const r of refs) {
          if (!seen.has(r.rel)) {
            if (seen.size >= MAX_PATHS) continue;
            seen.add(r.rel);
          }
          if (r.from === "skill" && /^\$\{?SKILL_DIR\b/.test(r.raw) && !ownSkillDir) continue;
          if (k === 0 && HEDGED.test(line.slice(Math.max(0, at - 60), at))) continue;
          if (createdInDoc(doc, r.rel) || testedInDoc(doc, r.rel)) continue;
          if (!(await runMissing(s, r))) continue;
          if (copyLookups++ < MAX_COPY_LOOKUPS && (await copiedFirst(s, doc, kinds, i, body, r.rel))) continue;
          hits.push({ display, doc, extra, line: i + 1, rel: r.rel, how: "run", onlySkill: r.from === "skill" });
        }
      }
      if (cd && k === 1) moved = true;
      if (cd && k === 0) lineMoved = true;
    }
  }
}

/** Template extensions a build renders away (x.md.j2 renders x.md), as broken-link reads them. */
const TEMPLATE_EXTS = [".j2", ".jinja", ".jinja2", ".tmpl", ".tpl", ".template", ".hbs", ".mustache", ".ejs", ".njk", ".liquid", ".erb"];
async function rendered(s: SkillCtx, t: string, from: string): Promise<boolean> {
  if (!/\.[A-Za-z0-9]{1,10}$/.test(t)) return false;
  for (const ext of TEMPLATE_EXTS) if (await exists(s, t + ext, from)) return true;
  return false;
}

/**
 * Pages that are material, not instructions: a template the skill copies into the user's project
 * (assets/decision-record.md, templates/spec.md), or a sample of the output (references/example/).
 * Their links point at the user's files.
 */
const MATERIAL_PAGE = /(?:^|\/)(?:assets|templates?|examples?|samples?)\/|template/i;

/** Placeholder link targets, as broken-link skips them. */
function placeholderTarget(t: string): boolean {
  return /\$\{|\{\{|\{[A-Za-z_][\w.-]{0,40}\}|<%|^%.*%$|^<.*>$/.test(t) || /^[A-Z][A-Z0-9_]*$/.test(t) || /^\.{3,}$|…/.test(t) || (/^[\w -]{1,40}$/.test(t) && !/\./.test(t));
}

/** Links in a reference page that point at a missing file inside the skill folder. */
async function scanLinks(s: SkillCtx, doc: Doc, display: string, hits: Hit[]): Promise<void> {
  const kinds = fenceKinds(doc);
  const fileDir = path.posix.dirname(doc.file.rel);
  for (const l of extractLinks(doc.lines, doc.fence)) {
    if (kinds[l.line - 1] === 3) continue;
    let t = l.target;
    if (t.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(t) || placeholderTarget(t)) continue;
    const h = t.search(/[#?]/);
    if (h >= 0) t = t.slice(0, h);
    if (!t || t.startsWith("/")) continue;
    try {
      t = decodeURIComponent(t);
    } catch {
      continue;
    }
    const fromRoot = path.posix.normalize(path.posix.join(fileDir, t));
    const inSkill = s.dir === "." ? !fromRoot.startsWith("../") : fromRoot.startsWith(s.dir + "/");
    if (!inSkill) continue;
    const rel = s.dir === "." ? fromRoot : fromRoot.slice(s.dir.length + 1);
    if (/[[\]<>{}$*]/.test(t) || rel.split("/").some((x) => PLACEHOLDER.test(x))) continue;
    // Only files the skill would ship: a sibling of the page, or a path into a usual bundle folder or
    // one the skill has. A reference page copied from upstream docs keeps that site's links
    // (docs/source/cli.md, ../model_doc/vit), which were never meant to resolve here.
    const written = t.replace(/^(?:\.\/)+/, "").split("/");
    const first = written[0] === ".." ? rel.split("/")[0]! : written[0]!;
    if (written.length > 1 && !BUNDLE_DIRS.test(first) && !s.top.has(first)) continue;
    if (written.length === 1 && !/\.[A-Za-z0-9]{1,10}$/.test(t)) continue;
    // Missing next to the page, but written from the skill folder or above, or rendered from a
    // template next to it (x.md from x.md.j2): an agent finds it.
    let found = false;
    for (const d of [fileDir, ...s.up]) if ((await exists(s, t, d)) || (await rendered(s, t, d))) { found = true; break; }
    if (found || createdInDoc(doc, t)) continue;
    if (await gitignored(s.sandbox, s.grants, fromRoot) || (await mirrored(s.sandbox, s.dir, rel))) continue;
    hits.push({ display, doc, extra: true, line: l.line, rel: written[0] === ".." ? rel : t.replace(/^(?:\.\/)+/, ""), how: "link", onlySkill: true });
  }
}

/** Markdown files SKILL.md links to that are inside the skill folder, exist, and were not linted. */
async function linkedPages(s: SkillCtx, doc: Doc, linted: Set<string>): Promise<Doc[]> {
  const out: Doc[] = [];
  const seen = new Set<string>();
  for (const l of extractLinks(doc.lines, doc.fence)) {
    if (out.length >= 30) break;
    let t = l.target.replace(/[#?].*$/, "");
    if (!/\.(?:md|markdown)$/i.test(t) || /^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith("/")) continue;
    const sd = SKILL_DIR_VAR.exec(t);
    if (sd) t = t.slice(sd[0].length);
    const rel = path.posix.normalize(t);
    if (rel.startsWith("../") || seen.has(rel)) continue;
    seen.add(rel);
    try {
      const f = await s.sandbox.open(rel, path.join(s.sandbox.primary.real, s.dir === "." ? "" : s.dir));
      if (linted.has(f.real)) continue;
      out.push(analyse(f, s.sandbox.displayFile(f)));
    } catch {
      // missing (the link half reports it), refused or unreadable
    }
  }
  return out;
}

async function checkSkill(ctx: CheckContext, doc: Doc, linted: Set<string>): Promise<void> {
  const dir = path.posix.dirname(doc.file.rel);
  const up: string[] = [];
  for (let d = dir; ; d = path.posix.dirname(d)) {
    up.push(d);
    if (d === "." || up.length > 12) break;
  }
  let top = new Set<string>();
  try {
    top = new Set((await ctx.sandbox.listDir(dir)).entries.map((e) => e.name));
  } catch {
    // unlistable: only usual bundle folder names count
  }
  const s: SkillCtx = { sandbox: ctx.sandbox, grants: ctx.include, dir, up, top, probes: new Map() };
  const hits: Hit[] = [];
  await scanRuns(s, doc, doc.path, false, hits);
  for (const page of await linkedPages(s, doc, linted)) {
    if (ctx.deadline.expired) break;
    if (MATERIAL_PAGE.test(dir === "." ? page.file.rel : page.file.rel.slice(dir.length + 1))) continue;
    await scanLinks(s, page, page.path, hits);
    await scanRuns(s, page, page.path, true, hits);
  }
  // One finding per path in a skill: the first place it is named, with a count of the others.
  const done = reportedLinks.get(doc) ?? new Set<string>();
  const byPath = new Map<string, Hit[]>();
  for (const h of hits) {
    if (done.has(h.rel)) continue;
    const g = byPath.get(h.rel) ?? [];
    g.push(h);
    byPath.set(h.rel, g);
  }
  for (const [rel, g] of byPath) {
    const first = g[0]!;
    const lines = new Set(g.map((h) => `${h.display}\0${h.line}`));
    const issue: Issue = { severity: "warning", rule: RULE, message: message(rel, first.how, lines.size - 1, first.onlySkill), line: first.line };
    if (first.extra) {
      const d = first.doc;
      ctx.report(first.display, issue, { kind: "markdown", lineText: (n) => (n >= 1 && n <= d.lines.count ? d.lines.line(n - 1) : "") });
    } else ctx.report(first.display, issue);
  }
}

export const SKILL_FILES_CHECK: ProjectCheck = {
  id: "skill-files",
  ready: true,
  async run(ctx) {
    const linted = new Set(ctx.docs.map((d) => d.file.real));
    for (const doc of ctx.docs) {
      if (ctx.deadline.expired) break;
      if (doc.kind.kind !== "skill" || doc.file.root.extra || !skillInScope(doc.file.rel)) continue;
      await checkSkill(ctx, doc, linted);
    }
  },
};
