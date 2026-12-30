// stale-path and dead-command: a steering file that names a repo path or a package script that is
// no longer there. Both are per-file checks called from lintDoc().
//
// Source, read 16 November 2026: Claude Code memory docs (https://code.claude.com/docs/en/memory),
// "Review your CLAUDE.md files ... periodically to remove outdated or conflicting instructions", and
// its prompt audit looks for "references to files or commands that don't exist". npm run docs
// (https://docs.npmjs.com/cli/v11/commands/npm-run): without --if-present, running "a script that
// isn't defined" exits with an error. pnpm run docs (https://pnpm.io/cli/run) say the same of
// --if-present for pnpm run.
//
// Precision comes first, so both rules stay quiet whenever a reading other than "stale" is likely.
// The 0.4.4 real-repo review (26 public repos) drove each of these:
// - Paths come only from inline code spans outside fenced blocks, have two or more segments and end
//   in a file extension or a slash ("lib/track" is often an import, "tools/list" an RPC method). The
//   first segment must exist, in the same letter case, next to the file or at the root, so
//   "next/navigation", "Owner/repo" and "application/json" are never checked.
// - A path that exists anywhere under the root with the same ending is fine: nested files often
//   give paths relative to a package. So is one a .gitignore covers, one whose folder became a
//   module (handlers/ and handlers.py), and one in link text, which broken-link checks.
// - Skipped: globs, URLs, placeholders (<x>, {x}, $X, ..., path/to, your-x, NAME), home and absolute
//   paths, build output and dependency folders, dot folders other than .github (tool state such as
//   .claude/worktrees/), lines about creating, moving or removing files, sections headed Example or
//   Template, paths after a possessive ("the compiler's `docs/x.md`"), and blocks that name another repository
//   (`acme/sdk`, a github.com link, "the charts repo", or a path whose top folder is not here).
// - yarn, pnpm without "run" and bun run also start binaries from node_modules/.bin, so for those a
//   missing script is reported only for script-like names (build, test:unit) that are not a
//   dependency. Commands with workspace or folder flags, or after cd or pushd, are not checked. A
//   script defined in any package.json up to three folders deep counts as present.
// - make is checked only when a Makefile with no include and no pattern rule sits in the file's
//   folder or above it.
// - 0.4.8, from hand-labelling all 114 findings of 0.4.7 on the 71-repo corpus (17 were real): dot
//   folders at any depth, date and counter placeholders (YYYY, -N), PascalCase ...Name folders,
//   per-developer files (custom.ini, *.local.*), run-output folders even when .gitignore was read,
//   lines that say a path may be absent, "例如" lead-ins, sections whose files come from another repo
//   or from node_modules, and *.instructions.md outside .github/ (a collection, not loaded here).
// - From hand-checking findings on 16 small personal repos (1 of 6 stale-path findings was real):
//   .gitignore is read in default runs too, "e.g." and "If `a/b.ts` exists" now match (a trailing \b
//   and the dots in a file name broke both), text between generator markers (<!-- X START --> and
//   <!-- X END -->) is skipped, and so is a folder whose parent exists but holds three entries or
//   fewer (a tool's data folder; git keeps no empty folders).
// - From labelling the corpus for 0.4.9 (all 9 dead-command findings were wrong): a make target
//   defined in any Makefile up to three folders deep counts as present, as scripts already did
//   ("Run from `backend/`" in prose is not a cd). A trailing "..." on a script or target name is
//   dropped ("pnpm test:e2e..." means "and its arguments"). An inline command is skipped when an
//   earlier code span on the line changes folder (`cd ..`), as a cd in a fence already did.
// - For 0.5.1, from the 28 December 2026 set (stale-path 11 of 20 right, dead-command 0 of 3): files the
//   steering file itself says get written, example columns, published package
//   config and sample files above a code block are notes, because the path can be stale all the same.
//   Quiet only where the text says so: "not `x`" in Japanese, Chinese or Korean, "may be absent" above a
//   list, template token rows, "No `npm run x`", and the text of a file a skill writes.
// Skills, commands and agents are checked only inside the project's own tool folders (.claude/,
// .github/, .agents/, ...): a skill published for other repos talks about their paths.
// Only node:path and the sandbox are used: nothing is written, run or fetched.
//
// What each rule reads. stale-path is on by default. It asks whether paths exist, lists folders and
// reads files named exactly .gitignore (patterns only), so a path the build writes or a local file
// is not reported. It also skips paths under results/, output/, tmp/, logs/ and similar folders,
// which usually hold run output that a nested or global ignore covers (scripts/pr-status/results/
// in next.js). dead-command needs package.json and Makefile contents, so it runs only with include
// "config", like the other checks that read files other than markdown. The project-files policy
// refuses those reads without that grant.

import path from "node:path";
import type { Doc } from "./doc.js";
import { SKIP_DIRS } from "./discover.js";
import { q } from "./escape.js";
import { IgnoreTree, parseGitignore } from "./gitignore.js";
import { inNotProjectFolder, inTestTree } from "./places.js";
import type { Sandbox } from "./paths.js";

/** Where findings go: lint.ts passes its Collector. */
interface Sink {
  add(severity: "warning" | "info", rule: string, message: string, line: number): void;
}

/** Steering files that hold instructions for this repo. Skills, commands and agents count only in the project's own tool folders. */
const PROJECT_KINDS = new Set(["claude-md", "agents-md", "gemini-md", "claude-rule", "cursor-rule", "cursor-legacy", "windsurf-rule", "cline-rule", "kiro-steering", "copilot-instructions", "copilot-scoped"]);
const OWN_INVOKED_KINDS = new Set(["skill", "claude-agent", "claude-command", "prompt-file", "custom-agent"]);
const OWN_DIR = /^(?:\.claude|\.cursor|\.github|\.agents|\.codex|\.gemini|\.windsurf|\.clinerules)\//;

export function refsInScope(doc: Doc): boolean {
  if (doc.file.root.extra) return false;
  const rel = doc.file.rel;
  if (inTestTree(rel) || inNotProjectFolder(rel)) return false;
  const k = doc.kind.kind;
  // Copilot reads *.instructions.md only under .github/instructions/; elsewhere (a collection's
  // instructions/ folder) the file is written for other repos and talks about their paths.
  if (k === "copilot-scoped" && !rel.startsWith(".github/")) return false;
  if (PROJECT_KINDS.has(k)) return true;
  return OWN_INVOKED_KINDS.has(k) && OWN_DIR.test(rel);
}

/**
 * A line that describes a path rather than pointing at an existing one: an example, a file to create,
 * one that was moved. It ends in (?!\w), not \b, so "e.g.," and "i.e. " match: \b after a dot needs a
 * word character next.
 */
const CONTEXT_SKIP = /\b(?:e\.g\.|eg\.|i\.e\.|for example|for instance|such as|example|examples|sample|placeholder|template|create[sd]?|creating|generates?|generated|generating|new|will be|would be|output|outputs|writes?|written|produces?|rename[sd]?|renaming|moved?|removed?|deleted?|deprecated|legacy|formerly|previously|no longer|used to|old|instead of|replaced|migrat\w*|do not|don't|never|avoid|not|if exists|if present|installed)(?!\w)/i;
/**
 * stale-path only: a line that says the path may be absent ("if it exists", "is gone", "missing", "if
 * available"),
 * and Chinese example words (例如, 比如, 示例). dead-command keeps CONTEXT_SKIP alone. A dot inside a
 * word ("If `e2e/auth.config.ts` exists") does not end the "if" clause; a dot before a space does.
 */
const PATH_CONTEXT_SKIP = /\b(?:gone|isn't|aren't|missing)\b|\bif\b(?:[^.;]|\.(?=\S)){0,100}\b(?:exists?|is present)\b|例如|比如|示例|例子|假设|\bif available(?=\s*(?:[.,;)]|$))/i;
/**
 * The Chinese, Japanese and Korean words for missing, create and generate, as the English ones above
 * (Yomiamy/flutter_inspector_kit and dev-whitecrow/ark-context, December 2026). "TBD" and "Check for:"
 * aren't here on purpose: they can be about something other than the path (precision-1226.test.ts).
 */
const ABSENT_LINE = /\u4e0d\u5b58\u5728|\u521b\u5efa|\u5275\u5efa|\u5efa\u7acb|\u65b0\u5efa|\u751f\u6210|\u4f5c\u6210|\uc0dd\uc131/;
/** "there is no `hooks/lib/` layer": the word just before the path. */
const NO_BEFORE = /\bno\s*$/i;
/**
 * "Browser tests should live in `tests/Browser/`", "Place `*.test.ts` beside the code or under
 * `src/__tests__/`": where new files go. The folder may be made on first use (the first line is Laravel
 * Boost's, in every repo that installs it), or it may have moved, so a note. "Tests live in" states a
 * fact and stays a warning.
 */
const NEW_FILES_GO = /\bshould (?:live|go|sit|be (?:placed|put|stored|saved)) (?:in|under|inside)\s*$|^\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:place|put|save|store)\b(?:[^.;:]|\.(?=\S)){0,200}\b(?:in|under|inside)\s*$/i;
/** A line that introduces a list of files a run writes ("Read all 4 output files:"), for every item in the list. */
const RUN_FILES_LEAD = /\b(?:outputs?|generate[sd]?|creates?|created|writes?|written|produces?|produced|saves?)\b/i;
/**
 * "標準の `app/Models/` ではない", "不是 `src/old/`", "`src/old/` 가 아니라": the line says it isn't that
 * path. Only the words right next to it: the rest of the line can still point at real files.
 */
const NOT_AFTER = /^`\s{0,3}(?:(?:では|じゃ)(?:な|ありません)|でなく|(?:이|가)\s?아[니닌])/;
const NOT_BEFORE = /(?:不是|而非)\s{0,3}$/;
/** "Neither file below is created in advance, so it may be absent:" above a list. */
const ABSENT_LEAD = /\b(?:may|might) (?:be absent|not (?:exist|be there|be present))\b|\b(?:not|neither|none)\b[^.;:]{0,60}\bcreated in advance\b/i;

// Signs that a missing path is one a run, a tool or the reader makes. Each is weaker than the file
// saying so, so the finding drops to a note instead of going away. From the 28 December 2026 set.
/**
 * A verb that makes a file, up to 50 characters before the path: "append to `x`", "Log all new lessons to
 * `x`". Group 1 is the verb, group 2 what stands between. "log" and "record" are singular only, because
 * "logs" is usually the noun.
 */
const MAKES = /\b(writes?|creates?|generates?|scaffolds?|saves?|appends?|appended|promotes?|log|record|update)\b(?![-_/.])([^`.;|]{0,50})$/i;
/** Verbs that make any file. The others only count for notes and data: "save to `src/a.ts`" is an edit. */
const MAKES_CODE = /^(?:write|create|generate|scaffold)s?$/i;
/** Between the verb and the path: what the new file is made from, or a "never write to". */
const MADE_FROM = /\b(?:from|by|using|following|follow|like|based|with|via|per|see|uses?|matching|against|before|after|reads?|than)\b/i;
const NEVER_MAKE = /\b(?:never|not|don['\u2019]t|no|without)\b[^.;]{0,30}$/i;
/** "Update `working.md`" alone is an edit of a file that is there. With one of these words it's a file that keeps state. */
const RUN_STATE_WORDS = /\b(?:progress|state|memory|lessons?|sessions?|cycles?|counters?|blockers?|phase|save last)\b/i;
const DATA_EXT = /\.(?:md|json|jsonl|log|txt|csv|tsv|ya?ml|db|sqlite)$/i;
/** Names too common to mean one file when written without a folder. */
const COMMON_NAME = /^(?:readme|skill|agents|claude|gemini|index|config|package|settings|main|changelog|template|data|schema)\./i;
/** "All data stored inside the skill directory:", above a list. */
const DATA_LEAD = /\bdata (?:is |are |gets )?(?:stored|saved|kept|written)\b/i;
/** "Published to `config/x.php`", "Adopters copy that helper beside the workflow as `x`". */
const PUBLISHED_TO = /\bpublish(?:es|ed)? (?:it |them )?(?:to|as|into)\s*$|\bcop(?:y|ies) (?:it|them|that|this|the)\b[^`.;:]{0,80}\bas\s*$/i;
/** A package's config file in a Laravel app: the package has defaults, and the file is only there once published. */
const LARAVEL_CONFIG = /^config\/[\w-]+\.php$/;
/** "In a standard Bedframe project, `x` is": about a kind of project. */
const KIND_OF_PROJECT = /\bin an? (?:standard|typical|default|new|fresh|generated|scaffolded) (?:[\w.-]+ ){0,3}(?:project|app|repo|repository)\b[^.;`]{0,20}$/i;
/** A line with nothing but the path and a colon, above a code block: the name for the sample below it. */
const BARE_PATH_LINE = /^\s*(?:\*\*)?`[^`]+`(?:\*\*)?\s*[:\uff1a](?:\*\*)?\s*$/;
/** A folder an agent tool looks in, when the line lists another tool's folder too. */
const TOOL_FOLDER = /^\.github\/(?:skills|agents|prompts|instructions|chatmodes|hooks|extensions)\/$/;
const OTHER_TOOL_FOLDER = /`\.(?:claude|cursor|agents|codex|gemini|opencode|windsurf|kiro)\/[\w-]{1,40}\/?`/;
/** The next line of the same paragraph or list item: "Create it once and reuse it." */
const CREATE_IT = /^\s*(?:[^`]{0,120}[.;]\s+)?(?:create|write|generate|scaffold|add) (?:it|this|them)\b/i;
const EXAMPLE_COLUMN = /^[\s*_]*(?:examples?|samples?|例|示例|例子|サンプル)[\s*_]*$/i;
/** "cd <registry repo>": the file sends the reader to another repository. Not "cd <your-repo>", which is this one. */
const CD_OTHER_REPO = /\bcd\s+["']?<(?:the )?(?!(?:your|this|the|my|our|path|project|target|git|cloned?|new)\b)[\w.-]{2,40}[ _-]repo(?:sitory)?>/i;

/** The table cell offset a is in, counted from 0. A | inside a code span doesn't end a cell. */
function cellAt(line: string, a: number): number {
  let n = /^\s*\|/.test(line) ? -1 : 0;
  let code = false;
  for (let k = 0; k < a; k++) {
    const c = line[k];
    if (c === "\\") k++;
    else if (c === "`") code = !code;
    else if (c === "|" && !code) n++;
  }
  return n;
}

/** The files a steering file says get made, with their folders. */
interface Made {
  /** Paths and bare names after a verb such as "append to", with the line that says so. */
  files: Map<string, number>;
  /** The folders of those paths, with a trailing slash. */
  dirs: Map<string, number>;
}
const MAX_MADE = 2000;
function madeFiles(doc: Doc, start: number): Made {
  const made: Made = { files: new Map(), dirs: new Map() };
  for (let i = start; i < doc.lines.count && made.files.size < MAX_MADE; i++) {
    const l = doc.lines.line(i);
    if (doc.fence[i] || l.length > 4000 || !l.includes("`")) continue;
    for (const [a, b] of codeSpans(l)) {
      if (b - a > 300) continue;
      const before = l.slice(Math.max(0, a - 90), Math.max(0, a - 1));
      const m = MAKES.exec(before);
      if (!m || MADE_FROM.test(m[2]!) || NEVER_MAKE.test(before.slice(0, m.index))) continue;
      const t = l.slice(a, b).trim().replace(/^(?:\.\/)+/, "");
      if (!t || /\s/.test(t)) continue;
      if (!t.endsWith("/") && !DATA_EXT.test(t) && !MAKES_CODE.test(m[1]!)) continue;
      if (/^update$/i.test(m[1]!) && !RUN_STATE_WORDS.test(l)) continue;
      if (!made.files.has(t)) made.files.set(t, i);
      // Folders up to the first placeholder: `docs/plans/PLAN-{n}.md` makes docs/plans/.
      const segs = t.split("/");
      for (let k = 1; k < segs.length && k < 12 && /^[\w.-]+$/.test(segs[k - 1]!); k++) {
        const d = segs.slice(0, k).join("/") + "/";
        if (!made.dirs.has(d)) made.dirs.set(d, i);
      }
    }
  }
  return made;
}
/** The line that says t gets made, or -1. A bare name (`working.md`) counts only for a note or data file with a name of its own. */
function madeAt(made: Made, t: string): number {
  if (t.endsWith("/")) return made.dirs.get(t) ?? made.files.get(t.slice(0, -1)) ?? -1;
  const name = t.slice(t.lastIndexOf("/") + 1);
  return made.files.get(t) ?? (DATA_EXT.test(name) && !COMMON_NAME.test(name) ? made.files.get(name) : undefined) ?? -1;
}

/** Lines a list item looks back for the line that introduces its list. */
const LIST_LOOKBACK = 40;
const LIST_ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s/;

/**
 * The end of the text just before a path, when a wrapped line split "(e.g.," or "that would be"
 * from the path on the next line. Only these phrases: the whole previous line is too broad.
 */
const EXAMPLE_TAIL = /(?:\be\.g\.|\beg\.|\bi\.e\.|\bfor example|\bfor instance|\bsuch as|\bwould be|\bcould be|\bmight be)[,:]?\s*\(?\s*$/i;
/**
 * A tutorial's running example: the thing the reader is about to add ("Imagine we're implementing a
 * new `commit3` command", "We'll implement `scale(x, factor)`"). Files named after it are files to
 * create (gitbutler and sglang skills, December 2026 fresh-repo review). Group 1 is the name.
 */
const TUTORIAL_SUBJECT = /\b(?:implement(?:ing)?|we(?:'ll| will) (?:add|implement|build|create)|imagine (?:we're|we are|you're|you are) (?:adding|implementing|building|creating))\s+(?:a\s+|an\s+|the\s+)?(?:new\s+|simple\s+|hypothetical\s+|example\s+)?`([A-Za-z_][A-Za-z0-9_-]{2,40})(?:\(|`)|\bnew\s+`([A-Za-z_][A-Za-z0-9_-]{2,40})`/gi;
/** The lower-case word parts of a file or folder name: test_scale.py gives test and scale. */
function nameParts(seg: string): string[] {
  return seg.replace(FILE_EXT, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}
/** A section that holds examples or templates, not facts about this repo. */
const EXAMPLE_HEADING = /\b(?:examples?|samples?|templates?|scaffold\w*|placeholders?|illustrat\w*|hypothetical|format|output)\b|示例|例子|范例|样例|模板|サンプル/i;
const HEADING = /^ {0,3}#{1,6}\s+(.*)$/;
/**
 * A comment line that opens or closes a block another tool writes into the file and keeps up to date
 * ("<!-- BACKLOG.MD GUIDELINES START -->", "<!-- BEGIN BEADS INTEGRATION -->", "<!-- OPENSPEC:END -->").
 * Group 1 or 4 is the word, group 2 or 3 the name.
 */
const MARKER = /^\s{0,3}<!--\s{0,8}(?:(START|BEGIN|END)\b[\s:_-]{0,8}([^<>]{1,80}?)|([^<>]{1,80}?)[\s:_-]{0,8}\b(START|BEGIN|END))\s{0,8}-->\s*$/i;

/**
 * Lines inside generator marker pairs: a tool such as a task tracker or a spec kit pastes its own
 * guide between them, and that guide names the folders the tool would use, not ones this repo has.
 * Only a START or BEGIN with a later END of the same name counts. One pass over the lines.
 */
export function generatedLines(lines: { count: number; line(i: number): string }): Uint8Array | null {
  let out: Uint8Array | null = null;
  const open = new Map<string, number>();
  for (let i = 0; i < lines.count; i++) {
    const l = lines.line(i);
    if (l.length > 200 || !l.includes("<!--")) continue;
    const m = MARKER.exec(l);
    if (!m) continue;
    const word = (m[1] ?? m[4]!).toUpperCase();
    const name = (m[2] ?? m[3]!).toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (!name) continue;
    if (word !== "END") {
      if (!open.has(name)) open.set(name, i);
      continue;
    }
    const from = open.get(name);
    if (from === undefined) continue;
    open.delete(name);
    out ??= new Uint8Array(lines.count);
    out.fill(1, from, i + 1);
  }
  return out;
}

/** Inline code spans on one line, as [start, end) of their content. Linear in the line length. */
export function codeSpans(s: string): Array<[number, number]> {
  if (!s.includes("`")) return [];
  const runs: Array<[number, number]> = [];
  for (let i = 0; i < s.length; ) {
    if (s.charCodeAt(i) !== 96) { i++; continue; }
    let n = 0;
    while (i + n < s.length && s.charCodeAt(i + n) === 96) n++;
    runs.push([i, n]);
    i += n;
  }
  const next = new Int32Array(runs.length).fill(-1);
  const lastByLen = new Map<number, number>();
  for (let k = runs.length - 1; k >= 0; k--) {
    next[k] = lastByLen.get(runs[k]![1]) ?? -1;
    lastByLen.set(runs[k]![1], k);
  }
  const out: Array<[number, number]> = [];
  for (let k = 0; k < runs.length && out.length < 200; ) {
    const j = next[k]!;
    if (j < 0) { k++; continue; }
    out.push([runs[k]![0] + runs[k]![1], runs[j]![0]]);
    k = j + 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// stale-path

/** A segment that stands for a name the reader fills in. */
const PLACEHOLDER_SEGMENT = /^(?:path|to|foo|bar|baz|qux|xxx+|x+|y+|n+|your[-_.].*|my[-_.].*|some[-_.].*|example[-_.]?.*|sample[-_.]?.*|.*[-_]name|name|file(?:name)?|dir(?:name)?|folder|module|component|feature|thing|whatever|tbd|todo)(?:\.[A-Za-z0-9]{1,8})?$/i;
/**
 * Placeholder parts inside a segment: dates and counters (docs/changelog/YYYY-MM-DD-topic.mdx,
 * results/thread-N.md, releases/vYYYY.M.P/) and PascalCase names ending in Name (ComponentName/).
 */
const PLACEHOLDER_TOKEN = /(?:^|[-_.v])(?:YYYY|YY|MM|DD|HH|N|X|M\.P)(?=[-_.]|$)/;
const PASCAL_NAME = /^[A-Z][a-z]+(?:[A-Z][a-z]+)*Name$/;
/**
 * A metasyntactic word as one part of a camelCase, kebab or snake name: noFooBar.ts, foo-service.ts,
 * my_foo.py (a "how to add a rule" table names the file you are about to create). "bar" alone is a
 * real word (progress-bar.tsx), so it only counts next to foo.
 */
const META_WORD = /(?:^|[-_.])(?:foo|baz|qux)(?=[-_.A-Z]|$)|(?:^|[a-z0-9])Foo(?=[A-Z]|[-_.]|$)|(?:^|[a-z0-9])Baz(?=[A-Z]|[-_.]|$)/;
/** Xxx as one part of a camelCase name (useXxx.ts, XxxService.java) stands for the name you pick. */
const XXX_WORD = /(?:^|[a-z0-9])Xxx+(?=[A-Z]|[-_.]|$)/;
/** Two or more capital X that aren't part of a word: ChapXX/, XX-Z.md, ASP-XXX-spec.md. Not XXHash.ts or MAXX. */
const XX_TOKEN = /(?<![A-Z])X{2,}(?![A-Za-z])/;
/** An all-caps word (NAME, FEATURE_ID) that is not one of the usual all-caps files. */
const CAPS_SEGMENT = /^[A-Z][A-Z0-9_]{1,}$/;
const CAPS_FILES = /^(?:README|LICENSE|LICENCE|CHANGELOG|CONTRIBUTING|SECURITY|NOTICE|AUTHORS|CODEOWNERS|AGENTS|CLAUDE|GEMINI|MEMORY|SKILL|TODO|VERSION|API|CLI|UI|SDK|DB)$/;
/** A file extension on the last segment: what makes "lib/telemetry/track" (an import) differ from "lib/telemetry/track.ts" (a file). */
const FILE_EXT = /\.[A-Za-z][A-Za-z0-9]{0,7}$/;

/**
 * The path written in one code span, normalised, or null when it is not clearly a repo path. A
 * path has two or more segments and ends in a file extension or a slash: "packages/web/" and
 * "src/api/routes.ts" count, "next/navigation" and "tools/list" do not.
 */
export function pathCandidate(raw: string): string | null {
  let t = raw.trim();
  if (t.length < 3 || t.length > 300 || /\s/.test(t)) return null;
  // Line and symbol suffixes: src/a.ts:42, src/a.ts#L10-L20, api.py:emit_signal.
  t = t.replace(/#L\d+(?:-L?\d+)?$/, "").replace(/(\.[A-Za-z][A-Za-z0-9]{0,7}):(?:\d+(?::\d+)?(?:-\d+)?|[A-Za-z_][\w.]*)$/, "$1");
  // Globs, placeholders, variables, shell syntax, quotes, Windows paths, home paths and @scope names.
  if (/[*?[\]{}<>$%|&;=@!^~'"`(),\\+#:]/.test(t)) return null;
  if (t.startsWith("/") || t.includes("//") || t.includes("...") || t.includes("\u2026")) return null;
  while (t.startsWith("./")) t = t.slice(2);
  const dir = t.endsWith("/");
  const segs = t.replace(/\/$/, "").split("/");
  if (segs.length < 2 || segs.some((s) => s === "" || s === ".")) return null;
  if (!dir && !FILE_EXT.test(segs[segs.length - 1]!)) return null;
  // ".." only at the start.
  const firstReal = segs.findIndex((s) => s !== "..");
  if (firstReal < 0 || segs.length - firstReal < 2 || segs.slice(firstReal).includes("..")) return null;
  // "a/b/c.py maps to tests/a/b/test_a_b_c.py": letters in order stand for any folders.
  if (segs.some((s, k) => s === "a" && segs[k + 1] === "b")) return null;
  for (const s of segs.slice(firstReal)) {
    if (XX_TOKEN.test(s) || PLACEHOLDER_SEGMENT.test(s) || PLACEHOLDER_TOKEN.test(s) || META_WORD.test(s) || XXX_WORD.test(s) || PASCAL_NAME.test(s.replace(FILE_EXT, ""))) return null;
    const stem = s.replace(FILE_EXT, "");
    if (CAPS_SEGMENT.test(stem) && !CAPS_FILES.test(stem)) return null;
    if (SKIP_DIRS.has(s)) return null;
    if (/^\d+$/.test(s)) return null;
  }
  // A dotted first segment that is not a dot folder is a host (github.com/x, docs.rs/y).
  const first = segs[firstReal]!;
  // Dot folders other than .github hold tool state that tools create at run time (.claude/worktrees/,
  // symlinked .cursor/skills/, .agents/specs/), so a missing one is not stale.
  if (first.startsWith(".") && first !== ".github") return null;
  // The same deeper down: benchmarking/compare/.results/, apps/cli/.lobehub-dev/ hold run-time state.
  if (segs.slice(firstReal + 1).some((s) => s.startsWith(".") && s !== ".github")) return null;
  // Files GitHub tools fetch or read by convention, often listed without being in the repo:
  // gh-aw's .github/aw/ prompts, and the list of instruction files a tool looks for.
  if (/^\.github\/(?:aw\/|copilot-instructions\.md$)/.test(segs.slice(firstReal).join("/") + (dir ? "/" : ""))) return null;
  if (/^[\w-]+(?:\.[\w-]+)+$/.test(first) && !first.startsWith(".")) return null;
  return t;
}

/** A name in the repository, lower case, mapped to every root-relative path that ends in it. */
export interface RepoIndex {
  byName: Map<string, string[]>;
  complete: boolean;
}
const indexCache = new WeakMap<Sandbox, Promise<RepoIndex>>();
const INDEX_MAX_ENTRIES = 400_000;

/**
 * Every file and folder under the root except .git and node_modules, by name. Built once per
 * sandbox and only when a path is about to be reported: a path that exists anywhere under the
 * root ("test/x.test.ts" written relative to tools/build/) is not reported. complete is false when
 * the walk hit its limit, and then nothing is reported.
 */
export function repoIndex(sandbox: Sandbox): Promise<RepoIndex> {
  let p = indexCache.get(sandbox);
  if (!p) {
    p = (async () => {
      const byName = new Map<string, string[]>();
      let entries = 0;
      const queue: string[] = [""];
      for (let qi = 0; qi < queue.length; qi++) {
        const dir = queue[qi]!;
        let list;
        try {
          list = await sandbox.listDir(dir || ".");
        } catch {
          continue;
        }
        for (const e of list.entries) {
          if (++entries > INDEX_MAX_ENTRIES) return { byName, complete: false };
          if (e.name === ".git" || e.name === "node_modules") continue;
          const rel = dir ? `${dir}/${e.name}` : e.name;
          const key = e.name.toLowerCase();
          const at = byName.get(key);
          if (at) at.push(rel);
          else byName.set(key, [rel]);
          if (e.type === "dir") queue.push(rel);
        }
      }
      return { byName, complete: true };
    })();
    indexCache.set(sandbox, p);
  }
  return p;
}

/** Whether some file or folder in the repository ends with this path, in any letter case. */
export function existsSomewhere(idx: RepoIndex, t: string): boolean {
  const want = t.replace(/^(?:\.\.\/)+/, "").replace(/\/$/, "").toLowerCase();
  const name = want.slice(want.lastIndexOf("/") + 1);
  return (idx.byName.get(name) ?? []).some((p) => {
    const l = p.toLowerCase();
    return l === want || l.endsWith("/" + want);
  });
}

/** The .gitignore files read so far, by folder, read through the project-files class (allowed without a grant). */
class Ignores {
  readonly tree = new IgnoreTree();
  private readonly loaded = new Set<string>();
  constructor(private readonly sandbox: Sandbox, private readonly grants: ReadonlySet<string>) {}
  async load(dir: string): Promise<void> {
    if (this.loaded.has(dir)) return;
    this.loaded.add(dir);
    const rel = dir ? `${dir}/.gitignore` : ".gitignore";
    if ((await this.sandbox.probe(rel, this.sandbox.primary.real)).state !== "ok") return;
    try {
      const f = await this.sandbox.openAs("project-files", rel, { grants: this.grants });
      this.tree.add(dir, parseGitignore(new TextDecoder("utf-8").decode(f.buf)));
    } catch {
      // unreadable or refused: no patterns from it
    }
  }
}
const ignoresBySandbox = new WeakMap<Sandbox, Ignores>();

/** Whether a root-relative POSIX path is covered by a .gitignore in the repository (root down to its folder). */
export async function gitignored(sandbox: Sandbox, grants: ReadonlySet<string>, rel: string): Promise<boolean> {
  let ignores = ignoresBySandbox.get(sandbox);
  if (!ignores) {
    ignores = new Ignores(sandbox, grants);
    ignoresBySandbox.set(sandbox, ignores);
  }
  const parts = rel.split("/");
  for (let d = 0; d < parts.length; d++) await ignores.load(parts.slice(0, d).join("/"));
  return ignores.tree.ignored(rel, false);
}

/**
 * A folder name that usually holds files a script or a run writes (scripts/pr-status/results/).
 * Skipped even when no .gitignore covers it: the ignore may be global or in a folder not walked.
 */
const RUNTIME_SEGMENT = /^(?:results?|outputs?|tmp|temp|cache|logs?|generated|artifacts?|snapshots?|reports?|screenshots?|traces?|coverage|recordings?|downloads?|dumps?)$/i;
/**
 * A file or folder each developer creates for themselves and git ignores: conf/custom.ini,
 * settings.local.json, skills/custom/, credentials.json. Missing from a clone by design.
 */
const LOCAL_NAME = /^(?:local|custom|overrides?|secrets?|credentials?|private)$|[._-](?:local|overrides?)$|^local[._-]/i;

/** Root-relative POSIX path of base joined with t, or null when it leaves the root. */
function rootRel(sandbox: Sandbox, base: string, t: string): string | null {
  const rel = path.relative(sandbox.primary.real, path.resolve(base, t)).split(path.sep).join("/");
  return rel.startsWith("..") || path.isAbsolute(rel) ? null : rel;
}

/** A parent folder with at most this many entries is a tool's data folder, whose empty subfolders git drops. */
const SPARSE_ENTRIES = 3;

/** Distinct paths, and commands, checked in one file: each costs a few filesystem lookups. */
const MAX_CHECKED = 300;
/** "the compiler's `docs/x.md`": a path that belongs to something else. */
const POSSESSIVE_BEFORE = /\b[\w.-]+['\u2019]s\s*(?:`[^`\n]{1,300}`\s*(?:,|and|or|\+|&|\/)?\s*){0,4}$/;
/** "`Owner/repo`": a GitHub repository named on the line, so its paths may be in that repository. */
const REPO_REF = /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/;
/** "the charts repo", "in the SDK repository": another repository named in words. */
const OTHER_REPO_WORDS = /\b(?!(?:this|the|our|same|main|whole|a|an|your|each|every|its|mono)\b)[\w-]+`?\s+repo(?:sitory)?\b/i;
/** A section that says its paths are somewhere else: "Load these files from `github/gh-aw` (they are not available locally)", or a dependency's own docs under node_modules/. */
const ELSEWHERE_SECTION = /not (?:available|present|checked out) locally|\bnode_modules\/[\w@.-]/i;

async function checkStalePaths(doc: Doc, sandbox: Sandbox, out: Sink, submodules: string[], grants: ReadonlySet<string>): Promise<void> {
  const fileDir = path.dirname(doc.file.real);
  const bases = [...new Set([fileDir, sandbox.primary.real])];
  /** exact: exists as written; nocase: exists in another letter case (macOS, Windows); missing. */
  const cache = new Map<string, "exact" | "nocase" | "missing">();
  const look = async (t: string, base: string): Promise<"exact" | "nocase" | "missing"> => {
    const key = `${base}\0${t}`;
    let v = cache.get(key);
    if (v === undefined) {
      const p = await sandbox.probe(t, base);
      const want = rootRel(sandbox, base, t);
      if (p.state === "outside" || want === null) v = "exact"; // not ours to check
      else if (p.state === "missing") v = "missing";
      else v = p.rel === undefined || p.rel.toLowerCase() !== want.toLowerCase() || p.rel === want ? "exact" : "nocase";
      cache.set(key, v);
    }
    return v;
  };
  /** Whether the parent folder holds an entry with the same name up to its extension (handlers/ and handlers.py). */
  const siblingWithStem = async (rel: string): Promise<boolean> => {
    const clean = rel.replace(/\/$/, "");
    const parent = path.posix.dirname(clean);
    const stem = path.posix.basename(clean).replace(FILE_EXT, "").toLowerCase();
    try {
      const list = await sandbox.listDir(parent);
      return list.entries.some((e) => e.name.toLowerCase().replace(FILE_EXT, "") === stem);
    } catch {
      return false;
    }
  };
  /** Whether the folder holds the same name with something in front: Tiktok.md, now 0.Tiktok.md or 2026-01-02-tiktok.md. */
  const renamedHere = async (rel: string): Promise<boolean> => {
    const name = path.posix.basename(rel).toLowerCase();
    try {
      return (await sandbox.listDir(path.posix.dirname(rel))).entries.some((e) => {
        const l = e.name.toLowerCase();
        return l.length > name.length && l.endsWith(name) && /[-_. ]/.test(l[l.length - name.length - 1]!);
      });
    } catch {
      return false;
    }
  };
  // Only paths in code spans are checked, so a file without a backtick has nothing to report.
  if (!doc.lines.text.includes("`")) return;
  /** Whether a folder has at most SPARSE_ENTRIES entries: a tool's data folder, not part of the source tree. */
  const sparseFolder = async (rel: string, base: string): Promise<boolean> => {
    try {
      return (await sandbox.listDir(path.relative(sandbox.primary.real, path.resolve(base, rel)) || ".")).entries.length <= SPARSE_ENTRIES;
    } catch {
      return false;
    }
  };
  // .gitignore files are read in every run, for their patterns only: a local file the steering file
  // mentions (a gitignored e2e/auth.config.ts) is missing from every clone by design.
  let ignores = ignoresBySandbox.get(sandbox);
  if (!ignores) {
    ignores = new Ignores(sandbox, grants);
    ignoresBySandbox.set(sandbox, ignores);
  }
  await ignores.load("");
  const start = doc.frontmatter.present ? doc.frontmatter.endLine + 1 : 0;
  const generated = generatedLines(doc.lines);
  // Blocks: runs of non-blank lines outside fences and headings (a paragraph, a list, a table).
  // Built on first use, like sectionOf below: it walks every line.
  let blockOf: Int32Array | null = null;
  const blockStart: number[] = [];
  const blocks = (): Int32Array => {
    if (blockOf) return blockOf;
    const of = new Int32Array(doc.lines.count).fill(-1);
    for (let i = start, open = false; i < doc.lines.count; i++) {
      const l = doc.lines.line(i);
      if (doc.fence[i] || l.trim() === "" || HEADING.test(l)) { open = false; continue; }
      if (!open) { blockStart.push(i); open = true; }
      of[i] = blockStart.length - 1;
    }
    return (blockOf = of);
  };
  const foreignCache = new Map<number, boolean>();
  /**
   * Whether a block is about another repository: it names one (`acme/sdk`, a github.com link, "the
   * charts repo"), or it gives another path whose top folder exists nowhere in this one. Paths in
   * such a block are often in that other repository.
   */
  const foreign = async (block: number): Promise<boolean> => {
    let v = foreignCache.get(block);
    if (v !== undefined) return v;
    v = false;
    const of = blocks();
    for (let i = blockStart[block]!; i < doc.lines.count && of[i] === block && !v; i++) {
      const line = doc.lines.line(i);
      if (line.length > 4000) continue;
      if (/github\.com\/|gitlab\.com\/|bitbucket\.org\//.test(line) || OTHER_REPO_WORDS.test(line)) { v = true; break; }
      for (const [a, b] of codeSpans(line)) {
        const s = line.slice(a, b).trim();
        if (REPO_REF.test(s) && (await look(s.split("/")[0]!, sandbox.primary.real)) !== "exact") { v = true; break; }
        const c = pathCandidate(s);
        if (!c) continue;
        const top = [...c.split("/").filter((x) => x === ".."), c.replace(/^(?:\.\.\/)+/, "").split("/")[0]!].join("/");
        let here = false;
        for (const base of bases) if ((await look(top, base)) === "exact") { here = true; break; }
        if (!here) { v = true; break; }
      }
    }
    foreignCache.set(block, v);
    return v;
  };
  // Sections (runs of lines under one heading, fences included) that say their paths are elsewhere:
  // a repository named in a code span whose owner is not a folder here, "not available locally",
  // or a dependency's docs under node_modules/.
  // Built on first use: it walks every line, and most files never reach a path worth checking.
  let sectionOf: Int32Array | null = null;
  const elsewhereSections = new Set<number>();
  const buildSections = async (): Promise<Int32Array> => {
    const of = new Int32Array(doc.lines.count);
    for (let i = start, sec = 0; i < doc.lines.count; i++) {
      const l = doc.lines.line(i);
      if (!doc.fence[i] && HEADING.test(l)) sec++;
      of[i] = sec;
      if (elsewhereSections.has(sec) || l.length > 4000) continue;
      if (ELSEWHERE_SECTION.test(l)) { elsewhereSections.add(sec); continue; }
      if (doc.fence[i]) continue;
      for (const [a, b] of codeSpans(l)) {
        const span = l.slice(a, b).trim();
        if (REPO_REF.test(span) && !FILE_EXT.test(span) && /\bfrom\s*$/i.test(l.slice(Math.max(0, a - 40), Math.max(0, a - 1))) && (await look(span.split("/")[0]!, sandbox.primary.real)) !== "exact") {
          elsewhereSections.add(sec);
          break;
        }
      }
    }
    return of;
  };
  /** The nearest non-blank line above i within two lines, when it introduces what follows ("For example:", "例如："). */
  const leadIn = (i: number): string => {
    for (let k = i - 1; k >= Math.max(start, i - 2); k--) {
      const l = doc.lines.line(k).trim();
      if (l === "") continue;
      return /[:\uff1a]$/.test(l) ? l : "";
    }
    return "";
  };
  /**
   * The line that introduces the list line i is in: the nearest line above with less indentation, or
   * the paragraph line above the list. Empty when i isn't a list item or that line doesn't end in a colon.
   */
  const listLead = (i: number): string => {
    const indent = LIST_ITEM.exec(doc.lines.line(i))?.[1]!.length ?? -1;
    if (indent < 0) return "";
    for (let k = i - 1; k >= Math.max(start, i - LIST_LOOKBACK); k--) {
      const l = doc.lines.line(k);
      if (l.length > 4000 || doc.fence[k] || HEADING.test(l)) return "";
      if (l.trim() === "") continue;
      const at = LIST_ITEM.exec(l)?.[1]!.length ?? -1;
      // Wrapped text of an item above, or the item itself when it isn't a parent of this one.
      if (at < 0 ? /^\s/.test(l) : at >= indent) continue;
      return /[:\uff1a]\s*$/.test(l) ? l : "";
    }
    return "";
  };
  /** Whether the item above list line i, wrapped lines included, says the files under it may be absent. */
  const absentLead = (i: number): boolean => {
    const indent = LIST_ITEM.exec(doc.lines.line(i))?.[1]!.length ?? -1;
    for (let k = i - 1; indent >= 0 && k >= Math.max(start, i - LIST_LOOKBACK); k--) {
      const l = doc.lines.line(k);
      if (l.length > 4000 || doc.fence[k] || HEADING.test(l)) return false;
      if (ABSENT_LEAD.test(l)) return true;
      const at = LIST_ITEM.exec(l)?.[1]!.length ?? -1;
      if (at >= 0 ? at < indent : l.trim() !== "" && !/^\s/.test(l)) return false;
    }
    return false;
  };
  let made: Made | null = null;
  let otherRepo: boolean | null = null;
  /** Whether the column of a table that offset a of line i is in is headed Example. */
  const inExampleColumn = (i: number, a: number): boolean => {
    const line = doc.lines.line(i);
    const block = blocks()[i]!;
    if (block < 0 || !line.includes("|")) return false;
    const top = blockStart[block]!;
    if (top + 1 >= i || !/^[\s:|-]+$/.test(doc.lines.line(top + 1)) || !doc.lines.line(top + 1).includes("-")) return false;
    const head = doc.lines.line(top);
    if (head.length > 4000) return false;
    return EXAMPLE_COLUMN.test(head.trim().replace(/^\|/, "").split("|")[cellAt(line, a)] ?? "");
  };
  /** The first line after i that isn't blank opens a code block. */
  const fenceBelow = (i: number): boolean => {
    let k = i + 1;
    if (k < doc.lines.count && doc.lines.line(k).trim() === "") k++;
    return k < doc.lines.count && !!doc.fence[k];
  };
  /**
   * Why a missing path is more likely one that gets made than one that went stale, or null. whole: the
   * reason holds for every mention in the file, not only for this line.
   */
  const softer = async (i: number, a: number, t: string, base: string, rel: string, folderHere: boolean): Promise<{ why: string; whole: boolean } | null> => {
    const line = doc.lines.line(i);
    const own = line.slice(Math.max(0, a - 400), Math.max(0, a - 1));
    const whole = (why: string): { why: string; whole: boolean } => ({ why, whole: true });
    const here = (why: string): { why: string; whole: boolean } => ({ why, whole: false });
    if (t.endsWith("/") && NEW_FILES_GO.test(own)) return whole("The line says where files should go, so the folder may be made with the first one; if the folder moved, update the path");
    if (PUBLISHED_TO.test(own)) return whole("The line says where a copy goes, so it may not have been made here; if it was and it moved, update the path");
    made ??= madeFiles(doc, start);
    let at = madeAt(made, t);
    // "The contents of `docs/agents/a.md`, `docs/agents/b.md`": files named together in a folder that isn't
    // here either, one of which gets made. Not every file in that folder: a config file may be missing for real.
    const folder = t.slice(0, t.lastIndexOf("/") + 1);
    if (at < 0 && !folderHere && !t.endsWith("/")) {
      for (const [x, y] of codeSpans(line)) {
        const c = pathCandidate(line.slice(x, y));
        if (c && c !== t && !c.endsWith("/") && c.slice(0, c.lastIndexOf("/") + 1) === folder && (at = madeAt(made, c)) >= 0) break;
      }
    }
    // "Read `docs/adrs/` for existing ADRs" says the folder is there now, whatever gets written to it later.
    // And log.md next to 0.log.md was renamed.
    if (at >= 0 && !/\bexisting\b/i.test(line) && !(folderHere && (await renamedHere(rel)))) return whole(`Line ${at + 1} says to write there, so it may only exist after a run; if it moved, update the path`);
    if (DATA_LEAD.test(listLead(i))) return whole("The list is about stored data, so it may only exist after a run; if it moved, update the path");
    if (OWN_INVOKED_KINDS.has(doc.kind.kind) && LARAVEL_CONFIG.test(t) && (await look("artisan", base)) === "exact") return whole("A Laravel package's config file is only there once it's published; publish it if this app needs it");
    if (i + 1 < doc.lines.count && blocks()[i + 1] === blocks()[i] && !LIST_ITEM.test(doc.lines.line(i + 1)) && CREATE_IT.test(doc.lines.line(i + 1).slice(0, 400))) return whole("The next line says to create it; if it moved, update the path");
    if (otherRepo === null) {
      otherRepo = false;
      for (let k = start; k < doc.lines.count && !otherRepo; k++) otherRepo = doc.lines.line(k).length <= 4000 && CD_OTHER_REPO.test(doc.lines.line(k));
    }
    if (otherRepo) return whole("This file sends the reader to another repository, so the path may be there; if it means this one, update the path");
    if (KIND_OF_PROJECT.test(own)) return here("The line is about a kind of project, which may not be this one; if it is, update the path");
    if (BARE_PATH_LINE.test(line) && fenceBelow(i)) return here("It names the code sample below it, so it may be a file to write; if it means one that was here, update the path");
    if (TOOL_FOLDER.test(t) && OTHER_TOOL_FOLDER.test(line)) return here("The line lists folders several tools look in, so it may not be needed here; if it is, update the path");
    if (inExampleColumn(i, a)) return here("It's in a table column of examples; if it's meant to be a real file, update the path");
    return null;
  };
  // Names the file introduces as its running example, collected on first use.
  let subjects: string[][] | null = null;
  const tutorialFile = (seg: string): boolean => {
    if (!subjects) {
      subjects = [];
      for (let k = start; k < doc.lines.count && subjects.length < 8; k++) {
        const l = doc.lines.line(k);
        if (doc.fence[k] || l.length > 4000 || !l.includes("`")) continue;
        TUTORIAL_SUBJECT.lastIndex = 0;
        for (let m; (m = TUTORIAL_SUBJECT.exec(l)) && subjects.length < 8; ) subjects.push(nameParts(m[1] ?? m[2]!));
      }
    }
    if (!subjects.length) return false;
    const parts = nameParts(seg);
    return subjects.some((sp) => sp.length > 0 && parts.some((_, k) => sp.every((w, n) => parts[k + n] === w)));
  };
  // The level of the Example or Template heading we are under; its subheadings stay examples.
  let exampleLevel = 0;
  const reported = new Set<string>();
  const checked = new Set<string>();
  // Reported at the end, in file order. A note that rests on one line is dropped when a later line names
  // the same path as a real file.
  const found = new Map<string, { severity: "warning" | "info"; message: string; line: number; at: number }>();
  let again = 0;
  for (let i = start; i < doc.lines.count; i++) {
    if (doc.fence[i] || generated?.[i]) continue;
    const line = doc.lines.line(i);
    const h = HEADING.exec(line);
    if (h) {
      const level = /^ {0,3}(#+)/.exec(line)![1]!.length;
      if (exampleLevel && level <= exampleLevel) exampleLevel = 0;
      if (!exampleLevel && EXAMPLE_HEADING.test(h[1]!)) exampleLevel = level;
      continue;
    }
    if (exampleLevel || line.length > 4000 || !line.includes("`") || CONTEXT_SKIP.test(line) || PATH_CONTEXT_SKIP.test(line) || ABSENT_LINE.test(line) || TOKEN_ROW.test(line)) continue;
    sectionOf ??= await buildSections();
    if (elsewhereSections.has(sectionOf[i]!)) continue;
    const lead = leadIn(i);
    if (CONTEXT_SKIP.test(lead) || PATH_CONTEXT_SKIP.test(lead)) continue;
    const before = (a: number): string => {
      const own = line.slice(Math.max(0, a - 400), Math.max(0, a - 1));
      const of = blocks();
      return i > 0 && of[i - 1] === of[i] ? `${doc.lines.line(i - 1).slice(-300)} ${own}` : own;
    };
    for (const [a, b] of codeSpans(line)) {
      const t = pathCandidate(line.slice(a, b));
      if (!t || reported.has(t) || checked.has(t) || checked.size >= MAX_CHECKED) continue;
      const prior = before(a);
      if (POSSESSIVE_BEFORE.test(prior) || EXAMPLE_TAIL.test(prior)) continue;
      // The file says there is no such path, so a later line that names it knows that too.
      if (NO_BEFORE.test(line.slice(Math.max(0, a - 20), Math.max(0, a - 1))) || NOT_BEFORE.test(line.slice(Math.max(0, a - 20), Math.max(0, a - 1))) || NOT_AFTER.test(line.slice(b, b + 20))) { reported.add(t); continue; }
      checked.add(t);
      // Link text ([`docs/x.md`](docs/x.md)): broken-link reports the target.
      if (/\[`*$/.test(line.slice(Math.max(0, a - 20), a)) && /^`*\]\(/.test(line.slice(b))) continue;
      let exists = false;
      for (const base of bases) if ((await look(t, base)) !== "missing") { exists = true; break; }
      if (exists) continue;
      // The first segment must exist as written from one base: then the author clearly meant a path in this repo.
      const segs = t.replace(/\/$/, "").split("/");
      const lead = segs.filter((s) => s === "..").length;
      let base: string | null = null;
      for (const b of bases) if ((await look(segs.slice(0, lead + 1).join("/"), b)) === "exact") { base = b; break; }
      if (!base) continue;
      const rel = rootRel(sandbox, base, t);
      if (rel === null || submodules.some((m) => rel === m || rel.startsWith(m + "/"))) continue;
      const relParts = rel.split("/");
      for (let d = 0; d < relParts.length; d++) await ignores.load(relParts.slice(0, d).join("/"));
      if (ignores.tree.ignored(rel.replace(/\/$/, ""), t.endsWith("/"))) continue;
      // Run output and per-developer files are missing from a clone by design, .gitignore or not
      // (the rule may not read it, and nested ignores are easy to miss). A folder path counts its last part.
      const folders = t.endsWith("/") ? segs : segs.slice(0, -1);
      if (folders.some((x) => RUNTIME_SEGMENT.test(x))) continue;
      if (LOCAL_NAME.test(segs[segs.length - 1]!.replace(FILE_EXT, ""))) continue;
      if (tutorialFile(segs[segs.length - 1]!)) continue;
      const idx = await repoIndex(sandbox);
      if (!idx.complete || existsSomewhere(idx, t)) continue;
      const block = blocks()[i]!;
      if (block >= 0 && (await foreign(block))) continue;
      // "src/handlers/" when src/handlers.py exists: the folder became a module, the reader still finds it.
      if (await siblingWithStem(rel)) continue;
      // The deepest part that exists, for the message.
      let have = lead + 1;
      while (have < segs.length && (await look(segs.slice(0, have + 1).join("/"), base)) === "exact") have++;
      // A folder whose parent exists and holds almost nothing ("board/drafts/" next to "board/tasks/"
      // and "board/config.yml"): git does not keep empty folders, so a tool's folder with nothing in
      // it yet is missing from every clone. Under a busy parent ("src/shell/" in a src/ of 80
      // folders) a missing folder is usually one that moved, so it is still reported.
      if (t.endsWith("/") && have === segs.length - 1 && (await sparseFolder(segs.slice(0, have).join("/"), base))) continue;
      if (RUN_FILES_LEAD.test(listLead(i)) || absentLead(i)) continue;
      const soft = await softer(i, a, t, base, rel, have >= segs.length - 1);
      if (soft) {
        if (!found.has(t)) found.set(t, { severity: "info", message: `${q(t, 200)} is not in the repository. ${soft.why}`, line: i + 1, at: a });
        if (soft.whole) reported.add(t);
        else if (again++ < MAX_CHECKED) checked.delete(t);
        continue;
      }
      reported.add(t);
      found.set(t, { severity: "warning", message: `${q(t, 200)} is not in the repository: ${q(segs.slice(0, have).join("/") + "/", 200)} exists but has no ${q(segs.slice(have).join("/"), 200)}. Update the path or remove it`, line: i + 1, at: a });
    }
  }
  for (const f of [...found.values()].sort((x, y) => x.line - y.line || x.at - y.at)) out.add(f.severity, "stale-path", f.message, f.line);
}

// ---------------------------------------------------------------------------
// dead-command

/** A command that changes folder. */
const CD = /(?:^|[\s;&|(])(?:cd|pushd)\s/;
/** Fence info strings whose lines are shell commands. */
const SHELL_LANG = /^(?:|sh|bash|shell|console|zsh|terminal|shellsession|shell-session|fish)$/i;
const PNPM_BUILTINS = new Set(["add", "i", "install", "remove", "rm", "uninstall", "un", "update", "up", "upgrade", "link", "ln", "unlink", "import", "rebuild", "rb", "prune", "fetch", "patch", "patch-commit", "patch-remove", "audit", "list", "ls", "outdated", "why", "licenses", "exec", "dlx", "create", "init", "publish", "pack", "env", "store", "server", "root", "bin", "config", "c", "get", "set", "setup", "deploy", "doctor", "self-update", "help", "start", "test", "t", "tst", "run", "run-script", "recursive", "multi", "m", "dedupe", "cat-file", "cat-index", "find-hash", "ignored-builds", "approve-builds", "version", "login", "logout", "whoami", "owner", "dist-tag", "docs", "home", "repo", "search", "view", "info", "show", "access", "token", "team", "org", "profile", "sbom", "cache", "catalog"]);
const YARN_BUILTINS = new Set(["add", "install", "remove", "upgrade", "up", "upgrade-interactive", "init", "dlx", "run", "exec", "workspace", "workspaces", "why", "info", "link", "unlink", "pack", "publish", "set", "config", "cache", "constraints", "npm", "plugin", "version", "explain", "bin", "node", "rebuild", "dedupe", "patch", "patch-commit", "outdated", "audit", "list", "login", "logout", "owner", "tag", "team", "global", "create", "import", "licenses", "generate-lock-entry", "check", "autoclean", "policies", "help", "unplug", "stage", "search", "sdks"]);
/** Script names that are clearly scripts, not a binary from node_modules/.bin. */
const SCRIPT_LIKE = /^(?:dev|build|test|lint|format|fmt|typecheck|type-check|types|check|preview|e2e|clean|storybook|codegen|gen|generate|deploy|release|bootstrap|setup|ci|validate|coverage|bench|serve|watch|start)$|[:]/;
/** Flags that move a command to another package or folder. */
const ELSEWHERE = /(?:^|\s)(?:-w|--workspace|--workspaces|-ws|--prefix|-C|--dir|--cwd|--filter|-F|-r|--recursive|--if-present|-f|--file|--makefile|--directory)(?:[\s=]|$)/;

/** The skills folder of an agent tool itself: .claude/skills, .agents/skills. */
const SKILL_COLLECTION = /(?:^|\/)\.[\w-]+\/skills$/;
/** A comment in a shell block saying to pick the command that fits ("# Examples - use project-appropriate command"). */
const SAMPLE_COMMENT = /^\s*#+\s.*\b(?:project-appropriate|(?:appropriate|right|equivalent|matching) (?:command )?for (?:your|the) (?:project|stack|language)|depending on (?:your|the) (?:project|stack|language))\b/i;

/** A comment that makes the one command under it conditional: "# Test suite passes (if tests exist for this phase's code)". */
const IF_EXISTS_COMMENT = /^\s*#+\s.*\bif\b.{0,60}\b(?:exists?|defined)\b/i;
/** "npm test -- specific-test.js": a sample run in a general guide. Only for plain npm test; a named script is still checked. */
const SAMPLE_ARGUMENT = /^\s*npm\s+(?:test|t)\s+--\s+["']?(?:specific|your)[-_][\w./-]*["']?\s*(?:\|\|\s*(?:echo|break|exit|true)\b[^&;|]*)?$/;
/** "In the production consumer: `pnpm x`": the command belongs to another project. Tested on the text before the span. */
const OTHER_PROJECT_BEFORE = /\b(?:in|from|inside) (?:the|a|an|each|every|your) (?:[\w-]+ ){0,2}(?:consumer|consuming|downstream)(?:'s)?(?: (?:repo|repository|project|app|application|package|codebase))?`?\s*(?:[:,]|run\b)[^.`]{0,40}$/i;
/** "Simple format also accepted: `npm test` passes": shows how to write something down. */
const FORMAT_BEFORE = /\bformats?\b[^.`]{0,40}\baccept(?:ed|s)\b[^.`]{0,20}$/i;
/** A row that explains a template token: "| `{{CI_VALIDATE_COMMAND}}` | CI validation command | `npm run build` |". */
const TOKEN_ROW = /^\s*\|\s*`?\{\{\s*[\w.-]{1,60}\s*\}\}`?\s*\|/;

/** "- Good: `npm test` passes" next to "- Bad: ...": shows how to write a check down. */
const GOOD_BAD = /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:good|bad)(?:\*\*)?\s*:/i;
/** A command that names a file to write its text into: "### 4. Create `.husky/pre-commit`", "Write this file:". */
const FILE_TO_WRITE = /\b(?:create|write|add|save)\b[^`]{0,40}`[^`\s]{0,200}[./][^`\s]{0,200}`[^`]{0,80}$/i;
const WRITE_THIS_FILE = /^\s*(?:create|write|save|add) (?:this|the|that) (?:file|hook|script)\b/i;

interface CommandRef {
  tool: "npm" | "pnpm" | "yarn" | "bun" | "make";
  name: string;
  /** May also start a binary of that name. */
  binOk: boolean;
  text: string;
}

/** Package-manager script runs and make targets in one shell command string. */
export function commandsIn(s: string): CommandRef[] {
  if (s.length > 2000 || CD.test(s)) return [];
  const out: CommandRef[] = [];
  for (const part of s.split(/&&|\|\||[;|]|\$\(|`/)) {
    const m = /(?:^|\s)(npm|pnpm|yarn|bun|make)\s+([^\n]*)$/.exec(part.trim().replace(/^\$\s+/, ""));
    if (!m) continue;
    const tool = m[1] as CommandRef["tool"];
    const rest = m[2]!.trim();
    if (ELSEWHERE.test(" " + rest)) continue;
    const toks = rest.split(/\s+/);
    const text = `${tool} ${toks.slice(0, 3).join(" ")}`.trim();
    let name: string | undefined;
    let binOk = false;
    if (tool === "npm") {
      if (toks[0] === "run" || toks[0] === "run-script") name = toks[1];
      else if (toks[0] === "test" || toks[0] === "t") name = "test";
    } else if (tool === "pnpm") {
      if (toks[0] === "run" || toks[0] === "run-script") name = toks[1];
      else if (toks[0] && !PNPM_BUILTINS.has(toks[0])) { name = toks[0]; binOk = true; }
    } else if (tool === "yarn") {
      if (toks[0] === "run") { name = toks[1]; binOk = true; }
      else if (toks[0] && !YARN_BUILTINS.has(toks[0])) { name = toks[0]; binOk = true; }
    } else if (tool === "bun") {
      if (toks[0] === "run") { name = toks[1]; binOk = true; }
    } else {
      name = toks.find((x) => !x.startsWith("-") && !x.includes("="));
      if (toks.some((x) => x.startsWith("-") && x !== "-j" && !/^-j\d*$/.test(x) && x !== "-s" && x !== "-k" && x !== "-n")) name = undefined;
    }
    // "pnpm test:e2e..." is test:e2e plus arguments the author left out.
    name = name?.replace(/(?:\.{3,}|\u2026)$/, "");
    if (!name || !/^[A-Za-z0-9][\w:.-]{0,80}$/.test(name)) continue;
    // A file to run (bun run src/x.ts, make out.o) or a placeholder (npm run <script> was dropped above).
    if (/\.[A-Za-z0-9]{1,5}$/.test(name) || (tool === "make" && name.includes("."))) continue;
    if (PLACEHOLDER_SEGMENT.test(name) || /^(?:script|target|command|cmd|task)s?$/i.test(name)) continue;
    out.push({ tool, name, binOk, text: tool === "make" ? `make ${name}` : text });
  }
  return out;
}

interface Manifest {
  rel: string;
  scripts: Set<string>;
  deps: Set<string>;
}

interface ProjectIndex {
  manifests: Map<string, Manifest | null>;
  /** Script names defined in any package.json up to three folders below the root. */
  anyScripts: Promise<Set<string>> | null;
  /** Targets defined in any Makefile up to three folders below the root. */
  anyTargets: Promise<Set<string>> | null;
}
const projectCache = new WeakMap<Sandbox, ProjectIndex>();

async function readManifest(sandbox: Sandbox, idx: ProjectIndex, rel: string, grants: ReadonlySet<string>): Promise<Manifest | null> {
  if (idx.manifests.has(rel)) return idx.manifests.get(rel)!;
  let m: Manifest | null = null;
  if ((await sandbox.probe(rel, sandbox.primary.real)).state === "ok") {
    try {
      const f = await sandbox.openAs("project-files", rel, { grants });
      const j = JSON.parse(new TextDecoder("utf-8").decode(f.buf)) as Record<string, unknown>;
      const keys = (v: unknown): string[] => (v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : []);
      m = { rel, scripts: new Set(keys(j["scripts"])), deps: new Set([...keys(j["dependencies"]), ...keys(j["devDependencies"]), ...keys(j["peerDependencies"]), ...keys(j["optionalDependencies"])]) };
    } catch {
      m = null; // not JSON or unreadable: not checked
    }
  }
  idx.manifests.set(rel, m);
  return m;
}

const MAX_MANIFESTS = 400;

const MAKEFILE_NAMES = ["GNUmakefile", "makefile", "Makefile"];

/** Calls found(dir, names) for up to MAX_MANIFESTS folders, three deep at most, that hold one of the given files. */
async function walkProjectFiles(sandbox: Sandbox, wanted: readonly string[], found: (dir: string, names: string[]) => Promise<void>): Promise<void> {
  let seen = 0;
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (seen >= MAX_MANIFESTS) return;
    let list;
    try {
      list = await sandbox.listDir(dir || ".");
    } catch {
      return;
    }
    const names = wanted.filter((n) => list.entries.some((e) => e.name === n && e.type === "file"));
    if (names.length) {
      seen++;
      await found(dir, names);
    }
    if (depth >= 3) return;
    for (const e of list.entries) {
      if (e.type !== "dir" || e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
      await visit(dir ? `${dir}/${e.name}` : e.name, depth + 1);
    }
  };
  await visit("", 0);
}

async function allScripts(sandbox: Sandbox, idx: ProjectIndex, grants: ReadonlySet<string>): Promise<Set<string>> {
  idx.anyScripts ??= (async () => {
    const names = new Set<string>();
    await walkProjectFiles(sandbox, ["package.json"], async (dir) => {
      const m = await readManifest(sandbox, idx, dir ? `${dir}/package.json` : "package.json", grants);
      for (const s of m?.scripts ?? []) names.add(s);
    });
    return names;
  })();
  return idx.anyScripts;
}

/**
 * Targets of every Makefile the walk finds. "Run from `backend/`" in prose is not a cd, and a
 * steering file in scripts/ may mean the Makefile in backend/. A Makefile with include lines or
 * pattern rules still adds the targets it spells out.
 */
async function allTargets(sandbox: Sandbox, idx: ProjectIndex, grants: ReadonlySet<string>): Promise<Set<string>> {
  idx.anyTargets ??= (async () => {
    const names = new Set<string>();
    await walkProjectFiles(sandbox, MAKEFILE_NAMES, async (dir, files) => {
      // make reads the first of these that exists.
      const rel = dir ? `${dir}/${files[0]!}` : files[0]!;
      try {
        const f = await sandbox.openAs("project-files", rel, { grants });
        for (const t of scanMakefile(new TextDecoder("utf-8").decode(f.buf)).targets) names.add(t);
      } catch {
        // unreadable: adds nothing
      }
    });
    return names;
  })();
  return idx.anyTargets;
}

/** The targets a Makefile spells out. partial: it can define others we cannot see (include, pattern rules, $(var) names). */
function scanMakefile(text: string): { targets: Set<string>; partial: boolean } {
  const targets = new Set<string>();
  let partial = false;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.length > 2000 || raw.startsWith("\t") || /^\s*#/.test(raw)) continue;
    if (/^\s*-?s?include\s/.test(raw)) {
      partial = true;
      continue;
    }
    const m = /^([^\s:=#][^:=#]*?)\s*::?(?!=)/.exec(raw);
    if (!m) continue;
    // A target-specific variable (x: VAR = 1) still names x.
    for (const name of m[1]!.trim().split(/\s+/)) {
      if (name.includes("%") || name.includes("$")) partial = true;
      else targets.add(name);
    }
    if (/^\s*\.PHONY\s*:/.test(raw)) for (const n of raw.replace(/^\s*\.PHONY\s*:/, "").trim().split(/\s+/)) if (n && !n.includes("$")) targets.add(n);
  }
  return { targets, partial };
}

/** Targets of a Makefile, or null when it can define targets we cannot see (include, pattern rules, $(var) names). */
export function makeTargets(text: string): Set<string> | null {
  const m = scanMakefile(text);
  return m.partial ? null : m.targets;
}

async function checkDeadCommands(doc: Doc, sandbox: Sandbox, out: Sink, grants: ReadonlySet<string>): Promise<void> {
  let idx = projectCache.get(sandbox);
  if (!idx) {
    idx = { manifests: new Map(), anyScripts: null, anyTargets: null };
    projectCache.set(sandbox, idx);
  }
  const fileRel = path.posix.dirname(doc.file.rel);
  const chain: string[] = [];
  for (let d = fileRel === "." ? "" : fileRel; ; d = path.posix.dirname(d) === "." ? "" : path.posix.dirname(d)) {
    chain.push(d);
    if (d === "") break;
  }
  let nearest: Manifest | null | undefined;
  const pkg = async (): Promise<Manifest | null> => {
    if (nearest !== undefined) return nearest;
    nearest = null;
    for (const d of chain) {
      const m = await readManifest(sandbox, idx!, d ? `${d}/package.json` : "package.json", grants);
      // A package.json at the top of an installed skill collection (.agents/skills/package.json) builds
      // the collection. A skill in it that says "npm run dev" means the reader's project.
      if (m && SKILL_COLLECTION.test(d)) break;
      if (m) { nearest = m; break; }
    }
    return nearest;
  };
  let makefile: { rel: string; targets: Set<string> | null; dir: string } | null | undefined;
  const make = async (): Promise<typeof makefile> => {
    if (makefile !== undefined) return makefile;
    makefile = null;
    outer: for (const d of chain) {
      for (const n of MAKEFILE_NAMES) {
        const rel = d ? `${d}/${n}` : n;
        const p = await sandbox.probe(rel, sandbox.primary.real);
        if (p.state !== "ok" || !p.rel?.endsWith(n)) continue;
        try {
          const f = await sandbox.openAs("project-files", rel, { grants });
          makefile = { rel, targets: makeTargets(new TextDecoder("utf-8").decode(f.buf)), dir: d };
        } catch {
          makefile = null;
        }
        break outer;
      }
    }
    return makefile;
  };

  const start = doc.frontmatter.present ? doc.frontmatter.endLine + 1 : 0;
  /** Whether the code block that opens on line i holds the text of a file to write: the line above it, or the heading it sits right under, says so. */
  const fileText = (i: number): boolean => {
    let lead = "";
    for (let k = i - 1; k >= Math.max(start, i - 6); k--) {
      const l = doc.lines.line(k);
      if (l.length > 4000 || doc.fence[k]) return false;
      if (l.trim() === "") continue;
      if (HEADING.test(l)) return lead === "" ? FILE_TO_WRITE.test(l) : WRITE_THIS_FILE.test(lead) && FILE_TO_WRITE.test(l);
      if (lead === "") {
        // "Create `.husky/pre-commit`:" right above the block is enough on its own.
        if (/[:\uff1a]\s*$/.test(l) && FILE_TO_WRITE.test(l)) return true;
        lead = l;
      }
    }
    return false;
  };
  let otherRepo: boolean | null = null;
  /** Why a missing script may be fine, or null. */
  const softer = (line: number, m: Manifest | null): string | null => {
    if (otherRepo === null) {
      otherRepo = false;
      for (let k = start; k < doc.lines.count && !otherRepo; k++) otherRepo = doc.lines.line(k).length <= 4000 && CD_OTHER_REPO.test(doc.lines.line(k));
    }
    if (otherRepo) return "This file sends the reader to another repository, so the command may be for that one; if it's for this one, fix it";
    if (GOOD_BAD.test(doc.lines.line(line - 1))) return "The line shows how to word a check, so it may only be an example; if it's meant to be run here, fix it";
    // A skill, command or agent often works on another project, and a package.json without one script is hardly the project it means.
    if (m && m.scripts.size === 0 && OWN_INVOKED_KINDS.has(doc.kind.kind)) return "That package.json has no scripts at all, so the command may be for another project; if it's for this one, fix the command or add the script";
    return null;
  };
  let checkedCommands = 0;
  const check = async (s: string, line: number): Promise<void> => {
    for (const c of commandsIn(s)) {
      if (++checkedCommands > MAX_CHECKED) return;
      if (c.tool === "make") {
        const mk = await make();
        if (!mk || !mk.targets || mk.targets.has(c.name)) continue;
        if ((await sandbox.probe(mk.dir ? `${mk.dir}/${c.name}` : c.name, sandbox.primary.real)).state !== "missing") continue;
        if ((await allTargets(sandbox, idx!, grants)).has(c.name)) continue;
        const soft = softer(line, null);
        out.add(soft ? "info" : "warning", "dead-command", `${q(c.text, 120)} names a target that ${mk.rel} does not define. ${soft ?? "Fix the command or add the target"}`, line);
        continue;
      }
      const m = await pkg();
      if (!m || m.scripts.has(c.name)) continue;
      if (c.binOk && (!SCRIPT_LIKE.test(c.name) || m.deps.has(c.name))) continue;
      if ((await allScripts(sandbox, idx!, grants)).has(c.name)) continue;
      const have = [...m.scripts].slice(0, 8);
      const soft = softer(line, m);
      out.add(soft ? "info" : "warning", "dead-command", `${q(c.text, 120)} runs a script that ${m.rel} does not define${have.length ? ` (it has ${have.join(", ")}${m.scripts.size > have.length ? ", ..." : ""})` : " (it has no scripts)"}. ${soft ?? "Fix the command or add the script"}`, line);
    }
  };

  let exampleSection = false;
  let inFence = false;
  let shellFence = false;
  let fenceCd = false;
  let samples = false;
  let conditional = false;
  for (let i = start; i < doc.lines.count; i++) {
    const line = doc.lines.line(i);
    if (doc.fence[i]) {
      if (!inFence) {
        inFence = true;
        const info = /^\s*(?:`{3,}|~{3,})\s*([^\s{]*)/.exec(line)?.[1] ?? "";
        shellFence = SHELL_LANG.test(info) && !fileText(i);
        fenceCd = false;
        samples = false;
        conditional = false;
      } else if (shellFence && !exampleSection && line.length <= 2000) {
        if (/(?:^|[\s;&|($])(?:cd|pushd)\s/.test(line)) fenceCd = true;
        if (SAMPLE_COMMENT.test(line)) samples = true;
        // The condition covers the one line right under the comment, and only when npm test is all it runs.
        const maybe = conditional && /^\s*npm\s+(?:test|t)\b/.test(line) && !/\b(?:npm|npx|pnpm|yarn|bun|make)\b/.test(line.replace(/^\s*npm/, ""));
        conditional = /^\s*#/.test(line) && IF_EXISTS_COMMENT.test(line);
        if (!fenceCd && !samples && !maybe && !/^\s*#/.test(line) && !SAMPLE_ARGUMENT.test(line)) await check(line.replace(/^\s*(?:\$|>|%)\s+/, ""), i + 1);
      }
      if (i + 1 >= doc.lines.count || !doc.fence[i + 1]) inFence = false;
      continue;
    }
    inFence = false;
    const h = HEADING.exec(line);
    if (h) {
      exampleSection = EXAMPLE_HEADING.test(h[1]!);
      continue;
    }
    if (exampleSection || line.length > 4000 || !line.includes("`") || CONTEXT_SKIP.test(line)) continue;
    if (TOKEN_ROW.test(line)) continue;
    for (const [a, b] of codeSpans(line)) {
      const span = line.slice(a, b);
      const before = line.slice(Math.max(0, a - 160), a).replace(/`$/, "");
      if (OTHER_PROJECT_BEFORE.test(before) || FORMAT_BEFORE.test(before)) continue;
      // "No `pnpm run exercise` commands in readmes": the command must not be there.
      if (NO_BEFORE.test(before)) continue;
      // "`cd .. && pnpm install` and then `bun run x`": what follows runs in that other folder.
      if (CD.test(span)) break;
      await check(span, i + 1);
    }
  }
}

/** Whether this call may read package.json and Makefile files (include "config" or "config-local"). */
function readsProjectFiles(grants: ReadonlySet<string>): boolean {
  return grants.has("config") || grants.has("config-local");
}

/** Runs stale-path on one steering file, and dead-command too when the call includes "config". */
export async function checkRefs(doc: Doc, sandbox: Sandbox, out: Sink, submodules: string[], grants: ReadonlySet<string> = new Set()): Promise<void> {
  if (!refsInScope(doc)) return;
  await checkStalePaths(doc, sandbox, out, submodules, grants);
  if (readsProjectFiles(grants)) await checkDeadCommands(doc, sandbox, out, grants);
}
