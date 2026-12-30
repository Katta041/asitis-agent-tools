// Entry point of the asitis CLI (bin "asitis"). Owner: WP1. docs/cli-contract.md is the spec.
//
//   asitis lint [paths...] [options]    lint steering files, exit 0, 1, 2 or 3
//   asitis budget [file] [options]      what each agent loads every session
//   asitis loads [dir] [options]        what each agent loads when it starts in a folder, in order
//   asitis why <file> [options]         does each agent load this file, when, and if not why
//   asitis sends [dir] [options]        every place an agent setup can send data, by host
//
// Exit codes: 0 clean, 1 findings at or above --fail-on, 2 something the user can fix (one line on
// stderr, nothing on stdout), 3 a bug in asitis (one line, stack only with ASITIS_DEBUG=1). The
// CLI reads through the same Sandbox as the MCP server and prints to stdout and stderr only.

import path from "node:path";
import { baselineOf } from "../baseline.js";
import { hiddenTotal } from "../config.js";
import { ALIAS_CUT_NOTE, Deadline, incomplete } from "../discover.js";
import { esc, pasteable } from "../escape.js";
import { CAPS } from "../limits.js";
import { SEVERITY_RANK, buildReport, type Finding } from "../findings.js";
import { attachFixes, fixPreview } from "../fix.js";
import { formatGithub } from "../format/github.js";
import { formatJson } from "../format/json.js";
import { formatSarif } from "../format/sarif.js";
import { formatText, nothingLinted } from "../format/text.js";
import { logicalCwd, Sandbox, UserError } from "../paths.js";
import { lintProject } from "../project.js";
import { VERSION } from "../version.js";
import { parse, type BudgetArgs, type FailOn, type LintArgs, type LoadsArgs, type SendsArgs, type WhyArgs } from "./args.js";
import { defaultPlanTools, loadContext, plan, type ToolId } from "../load/index.js";
import { resolveCwd, viewPlans, viewSummary } from "../load/view.js";
import { MissingTarget, whyTarget } from "../load/why-target.js";
import { toolsFor, why } from "../load/why.js";
import { viewWhy } from "../load/why-view.js";
import { walkCutNote } from "../project.js";
import { checkedLine, configHint, loadsLine } from "./closing.js";
import { fileBudgetReport, projectBudgetReport } from "./budget.js";
import { budgetDiff, headContains } from "../budget-diff.js";
import { diffJson, diffMarkdown, diffText, notComparedJson, notComparedLine } from "./budget-diff.js";
import { homeFromEnv, scanFolder, scanHome } from "../sends/scan.js";
import { renderMarkdown, renderText, toJson } from "../sends/report.js";

/** Exit codes. 2 is anything the user can fix; 3 is a bug in asitis. */
export const EXIT = { ok: 0, findings: 1, usage: 2, internal: 3, partial: 4 } as const;

export const ISSUES_URL = "https://github.com/Katta041/asitis-agent-tools/issues";

/** The README badge --badge prints, the same snippet as in README.md and action/README.md. */
export const BADGE_MARKDOWN = "[![checked with AsItIs](https://img.shields.io/badge/checked%20with-AsItIs-007370)](https://asitis.app)";

/** Same floor as engines in package.json and the plugin launcher. */
const MIN_NODE = [22, 13, 0] as const;

/** Five minutes for one run; a run cut short exits 2, never 0. */
const RUN_BUDGET_MS = 300_000;

export const HELP = `asitis ${VERSION}: lint AI agent steering files (CLAUDE.md, AGENTS.md, SKILL.md, Cursor rules, ...).
Read-only: it never writes a file and makes no network calls.

Usage:
  asitis lint [paths...] [options]   lint the given files, or every steering file under the root
  asitis budget [file] [options]     tokens each agent loads at the start of every session
  asitis loads [dir] [options]       what each agent loads when a session starts in dir
  asitis why <file> [options]        whether each agent loads that file, when, and what stops it
  asitis sends [dir] [options]       every outside host the agent setup in dir can send data to
  asitis --version | --help

Options for lint:
  --root <dir>             the one folder asitis may read (default: the current folder)
  --format <f>             text (default), json, sarif or github
  --fail-on <level>        error (default), warning, note or never: lowest severity that exits 1
  --config <file>          config file inside the root (default: .asitisrc.json if present)
  --baseline <file>        hide findings whose fingerprint is listed in this file
  --write-baseline         print a baseline of the current findings (needs --format json)
  --include <list>         opt-in scans, comma-separated: skills, config, config-local
  --fix-preview[=safe]     attach suggested fixes; with text, print them as one unified diff
  --max-files <n>          most steering files to lint when walking the root (default and max 1,000)
  --max-file-mb <n>        largest file analysed, 1 to 64 (default 16)
  --quiet, -q              text and github: findings only, no summary or notices
  --notes                  text: list every note (a terminal shows a count when there are more than
                           10 under errors or warnings; a pipe always gets all of them)
  --annotate-notes         github: also annotate notes (by default only errors and warnings are)
  --allow-broad-root       allow your home folder or the filesystem root as --root
  --fail-on-hidden-security
                           exit 1 when .asitisrc.json or the baseline hides or lowers a security finding
  --badge                  text: after a run with no errors or warnings, print a README badge
  --allow-partial          exit 0 or 1 as usual when the walk stops at a limit (default: exit 4)

Options for budget: --root, --format text|json, --base <ref>, --head <ref>, --max-file-mb, --allow-broad-root.
Options for loads: --root, --tool <list>, --all, --format text|json, --max-file-mb, --allow-broad-root.
Options for why: --from <dir>, --root, --tool <list>, --format text|json, --max-file-mb, --allow-broad-root.
Options for sends: --home, --json, --md, --all, --fail-on high|medium|info|never, --allow-partial.

Exit codes: 0 no findings at or above --fail-on, 1 findings, 2 usage or input error, 3 internal error,
4 partial run (the walk stopped at a limit; what was found is reported).
Docs: https://github.com/Katta041/asitis-agent-tools/blob/main/docs/cli-contract.md
`;

export const HELP_LINT = `asitis lint [paths...] [options]

Lints the files you name, or every steering file under the root (CLAUDE.md, AGENTS.md, SKILL.md,
Cursor rules, Copilot instructions, GEMINI.md, ...). Prints one line per finding, then a summary.

  --root <dir>             the one folder asitis may read (default: the current folder)
  --format <f>             text (default), json, sarif or github
  --fail-on <level>        error (default), warning, note or never: lowest severity that exits 1
  --config <file>          config file inside the root (default: .asitisrc.json if present)
  --baseline <file>        hide findings whose fingerprint is listed in this file
  --write-baseline         print a baseline of the current findings (needs --format json)
  --include <list>         opt-in scans, comma-separated: skills (scripts in skill folders),
                           config (.claude/settings.json, MCP config, .gitignore files,
                           first 4 KB of <uuid>.jsonl transcripts, package.json and
                           Makefiles for dead-command), config-local
  --fix-preview[=safe]     attach suggested fixes; with text, print them as one unified diff
  --max-files <n>          most steering files to lint when walking the root (default and max 1,000)
  --max-file-mb <n>        largest file analysed, 1 to 64 (default 16)
  --quiet, -q              text and github: findings only, no summary or notices
  --notes                  text: list every note (a terminal shows a count when there are more than
                           10 under errors or warnings; a pipe always gets all of them)
  --annotate-notes         github: also annotate notes (by default only errors and warnings are)
  --allow-broad-root       allow your home folder or the filesystem root as --root
  --badge                  after a run with no errors or warnings, print a README badge snippet
  --allow-partial          exit 0 or 1 as usual when the walk stops at a limit (default: exit 4)

Exit codes: 0 no findings at or above --fail-on, 1 findings, 2 usage or input error, 3 internal error,
4 the folder was too big to search in full: what was found is linted and reported, the rest is not.
`;

export const HELP_BUDGET = `asitis budget [file] [options]

Counts the tokens each agent (Claude Code, Codex, Gemini CLI, Cursor, Copilot) loads at the start of
every session, largest first. With a file, counts that file and what it imports. Counts are local
estimates. Exits 0 when the count ran, 2 on a usage or input error.

  --root <dir>             the one folder asitis may read (default: the current folder)
  --format <f>             text (default) or json; with --base also md (a table for a PR comment)
  --base <ref>             compare with a branch, tag or commit (main, origin/main, HEAD~1, a SHA,
                           or main...HEAD for the merge base):
                           per agent, per subfolder and per file. Reads the commit from .git
                           directly: no checkout, no git binary, no network. A shallow clone
                           needs the base fetched (actions/checkout fetch-depth: 0)
  --head <ref>             with --base, compare with this commit instead of the working tree
  --if-contains <sha>      with --base, compare only when HEAD (or --head) is this commit or descends
                           from it; otherwise say so and exit 0. For CI, where a checkout may not be
                           the pull request
  --max-file-mb <n>        largest file analysed, 1 to 64 (default 16)
  --allow-broad-root       allow your home folder or the filesystem root as --root
`;

export const HELP_LOADS = `asitis loads [dir] [options]

Shows what each agent loads when a session starts in dir (default: the root): token totals, the
largest files and any warnings. With --all or --tool it lists every file in order: files at launch
with their @imports, files that load later (subfolder instruction files, rules on matching files,
nested skills), what gets cut, and what is never read and why. Steps marked (assumed) are backed by
neither the vendor's docs nor a test in the real tool. Exits 0 when it ran, 2 on a usage error.

  --root <dir>             the one folder asitis may read (default: the current folder); pass the
                           repository root so files above dir count
  --tool <list>            claude-code, codex, gemini-cli, cursor, grok-tui, copilot, kiro
                           (comma-separated; cursor is the Grok Build Agents Window, grok-tui its
                           Terminal UI; default: claude-code, codex, gemini-cli, cursor and copilot,
                           plus grok-tui with Cursor or .grok files and kiro with .kiro/steering)
  --all                    text: every file for every agent, not the summary
  --format <f>             text (default) or json
  --max-file-mb <n>        largest file analysed, 1 to 64 (default 16)
  --allow-broad-root       allow your home folder or the filesystem root as --root
`;

export const HELP_WHY = `asitis why <file> [options]

Says whether each agent loads a file (an instruction file, a rule, a skill, a command), when, and if it
doesn't, what is stopping it. One line per agent:

  Yes          when a session starts
  Later        during the session; the line says when
  Not now      it waits for a file matching its pattern, and none does
  Depends      on a setting, an approval or a choice; the line names it
  No           the line says why
  Can't tell   neither the vendor's docs nor a test answers it

For a file in a subfolder it also says what changes when a session starts there. It never edits a
file. Exits 0 when it answered, whatever the answer; 2 on a usage error or a file that isn't there.

  --from <dir>             the folder a session starts in (default: the root)
  --root <dir>             the one folder asitis may read (default: the current folder)
  --tool <list>            claude-code, codex, gemini-cli, cursor, grok-tui, copilot, kiro
                           (comma-separated; default: as in asitis loads)
  --format <f>             text (default) or json
  --max-file-mb <n>        largest file analysed, 1 to 64 (default 16)
  --allow-broad-root       allow your home folder or the filesystem root as --root
`;

export const HELP_SENDS = `asitis sends [dir] [options]

Lists every place the agent setup in dir (default: the current folder) can send data: skills,
commands, hooks and hook scripts, MCP servers, model gateways and OpenTelemetry exporters. Prints the
outside hosts grouped by what happens (data posted out, a script downloaded and run, a hook that fires
on every event), with file and line. It reads files only: it never runs what it finds and makes no
network calls. Values of credentials and env variables are never printed.

  --home                   scan your own agent config instead: ~/.claude, ~/.claude.json, ~/.codex,
                           ~/.gemini, ~/.cursor, installed skills and plugins, plus the vendor
                           telemetry switches and whether your settings and shell turn them off
  --json                   machine-readable output (same as --format json)
  --md                     a markdown table to paste into an issue or PR (same as --format md)
  --all                    also list plain downloads, run-time sends at info and every finding,
                           and look for wording that gets a command past a safety check (off by
                           default: it was wrong in every case I checked)
  --fail-on <level>        high, medium, info or never (default): lowest level that exits 1
  --allow-broad-root       allow your home folder or the filesystem root as dir
  --allow-partial          exit 0 or 1 as usual when the walk stops at a limit (default: exit 4)

Exit codes: 0 nothing at or above --fail-on, 1 findings, 2 usage or input error, 3 internal error,
4 the folder was too big to read in full within the limits.
`;

export interface CliIO {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
  nodeVersion: string;
  /** Whether stdout is a terminal, so a person is reading. Missing: no. */
  tty?: boolean;
  debug: boolean;
}

export function processIO(): CliIO {
  return {
    out: (t) => void process.stdout.write(t),
    err: (t) => void process.stderr.write(t),
    cwd: logicalCwd(),
    nodeVersion: process.versions.node,
    // docker run -t in a CI job has a terminal too, but nobody is reading along.
    tty: process.stdout.isTTY === true && !process.env["CI"],
    debug: process.env["ASITIS_DEBUG"] === "1",
  };
}

/** The one-line error for a Node older than 22.13, or null. */
export function nodeVersionError(version: string): string | null {
  const v = version.replace(/^v/, "").split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((v[i] ?? 0) > MIN_NODE[i]!) return null;
    if ((v[i] ?? 0) < MIN_NODE[i]!) return `Node 22.13 or later is needed (this is ${version.replace(/^v/, "")})`;
  }
  return null;
}

/** Absolute paths out of a message: they say where someone's files live and help nobody reading a CI log. */
export function scrubPaths(msg: string): string {
  return msg
    .replace(/(['"`])(?:[A-Za-z]:)?[\\/][^'"`\n]{0,1000}\1/g, "$1<path>$1")
    .replace(/(?:^|(?<=[\s(]))(?:[A-Za-z]:\\|\/)[^\s'"`)]{1,1000}/g, "<path>")
    .replace(/\s+/g, " ")
    .trim();
}

/** A UserError from shared code, reworded for a terminal: no absolute path, no MCP tool hints, no final period. */
function userLine(e: UserError): string {
  const m = e.message
    .replace(/ Paths are relative to (?:the allowed folder|that folder); find_steering_files lists the steering files\.?/, "")
    .replace(/ \(inside [^)]*\)/, "")
    .replace(/the allowed folder/g, "the root folder")
    .replace(/the server/g, "asitis")
    .replace(/this server/g, "asitis")
    .replace(/ Start the server with --root[^.]*\./, "");
  return scrubPaths(m).replace(/\.$/, "");
}

class Failure {
  constructor(readonly code: number, readonly line: string) {}
}

const usage = (line: string): Failure => new Failure(EXIT.usage, line);

/**
 * A path as the user gave it, or relative to the current folder when they gave an absolute one.
 * An absolute path outside the current folder is shown by its last part only ("hosts (absolute
 * path)"): "../../../../etc/hosts" reads oddly, and error lines never carry an absolute path.
 */
function relativeShown(given: string, io: CliIO): string {
  if (!path.isAbsolute(given)) return given;
  const rel = path.relative(io.cwd, given).split(path.sep).join("/") || ".";
  if (rel === ".." || rel.startsWith("../") || path.isAbsolute(rel)) return `${path.basename(given) || "/"} (absolute path)`;
  return rel;
}

function shown(p: string): string {
  return JSON.stringify(p).slice(1, -1) === p && !/\s/.test(p) ? p : JSON.stringify(p);
}

async function openSandbox(root: string | undefined, io: CliIO, opts: { allowBroadRoot: boolean; maxFileBytes: number | undefined }): Promise<{ sandbox: Sandbox; rootShown: string }> {
  const given = root ?? ".";
  const abs = path.resolve(io.cwd, given);
  const r = shown(relativeShown(given, io));
  try {
    const sandbox = await Sandbox.create([abs], { allowBroadRoot: opts.allowBroadRoot, ...(opts.maxFileBytes ? { maxFileBytes: opts.maxFileBytes } : {}) });
    return { sandbox, rootShown: given.replace(/\\/g, "/") };
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    const m = e.message;
    if (/not found/i.test(m)) throw usage(`--root ${r}: folder not found`);
    if (/not a folder/i.test(m)) throw usage(`--root ${r}: not a folder`);
    if (/home folder/.test(m)) throw usage("refusing to use your home folder as the root; pass your project with --root, or add --allow-broad-root");
    if (/filesystem root/.test(m)) throw usage("refusing to use the filesystem root as the root; pass your project with --root, or add --allow-broad-root");
    throw usage(`--root ${r}: ${userLine(e)}`);
  }
}

/**
 * Checks a path the user named: inside the root, exists, not a folder. Relative paths resolve
 * against the current folder, as in any CLI. Returns the path relative to the root.
 */
async function namedFile(sandbox: Sandbox, given: string, io: CliIO, flag = ""): Promise<string> {
  if (!given.trim()) throw usage(`${flag ? `${flag} got` : "got"} an empty path; pass a file inside the root${flag ? "" : ", or leave paths out to lint every steering file"}`);
  // A path through a symlinked project folder counts when its real path is inside the root.
  const typed = path.resolve(io.cwd, given);
  const abs = sandbox.throughLinks(typed) ?? typed;
  // An absolute path is shown relative to the current folder, so no error line carries one.
  const display = relativeShown(given, io);
  const label = flag ? `${flag} ${shown(display)}` : shown(display);
  const lex = sandbox.lexical(abs);
  if (!lex) throw usage(`${label}: outside the root folder; pass a path inside it, or change --root`);
  try {
    await sandbox.resolveReal(abs);
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    if (/^File not found/.test(e.message)) throw usage(`${label}: file not found`);
    if (/symlink that resolves outside/.test(e.message)) throw usage(`${label}: a symlink that points outside the root folder`);
    throw usage(`${label}: ${userLine(e)}`);
  }
  if (await sandbox.listDir(abs).then(() => true, () => false)) throw usage(`${label}: a folder; pass files, or lint the folder ${pasteable(display) ? `with --root ${display}` : "by passing it to --root"}`);
  // Root-relative, so messages from shared code name the file the way the report does.
  return lex.rel || ".";
}

/** Agent config files the opt-in config scan reads, by lower-case name. */
const CONFIG_NAMES = new Set([".mcp.json", "mcp.json", "settings.json", "settings.local.json"]);

/** For a refused non-markdown file the opt-in scans would read, which flag reads it. */
function optInHint(p: string, include: readonly string[]): string {
  const base = path.posix.basename(p.replace(/\\/g, "/")).toLowerCase();
  if (CONFIG_NAMES.has(base) && !include.includes("config")) return `; to audit agent config files, run asitis lint --include config`;
  if (/\.(?:sh|bash|zsh|py|js|mjs|cjs|ts|ps1|rb|pl)$/.test(base) && !include.includes("skills")) return `; to scan scripts in skill folders, run asitis lint --include skills`;
  return "";
}

/**
 * The folder options of this run, for a command the user can paste: " --root pkg --allow-broad-root".
 * Null when a folder can't go in one: a name a shell could run part of (pasteable), or an absolute
 * path, which stays out of logs. The caller then says it in words.
 */
function pasteArgs(a: { root: string | undefined; allowBroadRoot: boolean }, dir?: string): string | null {
  for (const p of [dir, a.root]) if (p !== undefined && (path.isAbsolute(p) || !pasteable(p))) return null;
  return `${dir === undefined ? "" : ` ${dir}`}${a.root === undefined ? "" : ` --root ${a.root}`}${a.allowBroadRoot ? " --allow-broad-root" : ""}`;
}

function failsOn(f: Finding, failOn: FailOn): boolean {
  if (failOn === "never" || f.suppressed) return false;
  return SEVERITY_RANK[f.severity] <= SEVERITY_RANK[failOn];
}

async function lint(a: LintArgs, io: CliIO): Promise<number> {
  const { sandbox, rootShown } = await openSandbox(a.root, io, a);
  const targets: string[] = [];
  for (const p of a.paths) targets.push(await namedFile(sandbox, p, io));
  const configPath = a.configPath === undefined ? undefined : await namedFile(sandbox, a.configPath, io, "--config");
  const baselinePath = a.baselinePath === undefined ? undefined : await namedFile(sandbox, a.baselinePath, io, "--baseline");

  const deadline = new Deadline(RUN_BUDGET_MS);
  let project;
  try {
    project = await lintProject(sandbox, {
      targets,
      include: a.include,
      // The CLI honours include and extends from .asitisrc.json; the MCP server does not (cli-contract.md).
      configInclude: true,
      // The user runs the CLI on purpose in their own repo, so its config applies to security rules
      // too. Every security finding it hides is still counted in one line and kept in JSON and SARIF.
      trustRepoConfig: true,
      deadline,
      maxFiles: a.maxFiles,
      ...(configPath === undefined ? {} : { configPath }),
      ...(baselinePath === undefined ? {} : { baselinePath }),
    });
  } catch (e) {
    // One named file that cannot be linted (a .mcp.json without --include config) fails the run.
    if (e instanceof UserError && targets.length === 1) throw usage(`${userLine(e)}${optInHint(targets[0]!, a.include)}`);
    throw e;
  }

  // A partial lint must never look like a clean one.
  if (project.timedOut) throw usage(`stopped at the ${RUN_BUDGET_MS / 60_000}-minute time limit; pass paths to lint fewer files`);
  if (project.unreadable.length) {
    const u = project.unreadable;
    throw usage(`could not read the folder ${shown(u[0]!)}${u.length > 1 ? ` and ${u.length - 1} more` : ""} (permission denied), so the steering files in it were not linted; fix the permissions, or add it to ignore in .asitisrc.json`);
  }
  const notes = [...project.notes];
  let partial = "";
  if (project.truncated) {
    // walkCutNote (project.ts) says which limit stopped the walk. The depth limit is fixed and the
    // same on every run (big monorepos such as next.js and vscode always reach it), so it is a
    // notice. The file, entry and time limits leave files unlinted: the files found are still linted
    // and reported, and the run exits 4 (--allow-partial: 0 or 1), so a partial lint never looks clean.
    const note = project.walkNote;
    const depthOnly = project.foundCount <= a.maxFiles && project.cut.depth && !project.cut.size && !project.cut.time;
    if (!depthOnly) {
      const n = (x: number): string => x.toLocaleString("en-US");
      const files = (x: number): string => `${n(x)} steering ${x === 1 ? "file" : "files"}`;
      const why =
        project.foundCount > a.maxFiles
          ? `Found more than ${files(a.maxFiles)}, so only the first ${n(a.maxFiles)} were linted`
          : project.cut.time
            ? `The search stopped at the time limit after ${files(project.foundCount)}, and only those were linted`
            : `The search stopped after ${n(CAPS.walkMaxEntries)} folder entries and ${files(project.foundCount)}, and only those were linted`;
      partial = `${why}. To lint the rest, run asitis lint --root on a subfolder or pass the files as paths. ${a.allowPartial ? "--allow-partial is set, so the exit code ignores this." : "Exit code 4 marks a partial run; add --allow-partial to exit 0 or 1 as usual."}`;
    } else notes.push(`${note.replace(/\.$/, "")}; pass their files as paths to lint them.`);
  }
  // A file the user named that could not be read is their mistake to fix. Files found by the walk
  // that could not be read are reported and skipped.
  if (!project.discovered && project.failures.length) {
    const f = project.failures[0]!;
    throw usage(`${shown(f.path)}: ${userLine(new UserError(f.error))}${optInHint(f.path, a.include)}`);
  }
  for (const f of project.failures) io.err(`asitis: ${shown(f.path)}: not linted (${userLine(new UserError(f.error))})\n`);

  const safety = a.fixPreview;
  if (safety && a.format !== "text" && a.format !== "github") attachFixes(project, safety);
  const findings = project.findings();
  const report = buildReport(rootShown, project.results.length, findings, project.hiddenSecurity);
  if (partial) report.summary.partial = true;
  const hiddenSec = hiddenTotal(project.hiddenSecurity);
  const lintCode = findings.some((f) => failsOn(f, a.failOn)) || (a.failOnHiddenSecurity && hiddenSec > 0) ? EXIT.findings : EXIT.ok;
  const code = partial && !a.allowPartial ? EXIT.partial : lintCode;
  // The hidden-security line and the partial-run line are shown in every format, --quiet included:
  // hiding a security finding or skipping files is never silent.
  const alerts = project.hiddenNote ? [project.hiddenNote + (a.failOnHiddenSecurity ? " --fail-on-hidden-security is set, so this run fails." : "")] : [];
  const shownAlerts = partial ? [...alerts, partial] : alerts;

  if (a.writeBaseline) {
    io.out(`${JSON.stringify(baselineOf(findings.filter((f) => !f.suppressed)), null, 2)}\n`);
    if (partial) io.err(`asitis: ${esc(partial, 800)}\n`);
    return partial && !a.allowPartial ? EXIT.partial : EXIT.ok;
  }

  const nothing = nothingLinted(project, rootShown);
  const rootArg = pasteArgs(a);
  if (nothing && !project.foundCount && !project.failures.length && !project.include.has("config")) {
    const hint = await configHint(sandbox, rootArg);
    if (hint) notes.unshift(hint);
  }
  switch (a.format) {
    case "text": {
      if (safety) {
        if (nothing && !a.quiet) io.err(`asitis: ${nothing}\n`);
        if (nothing && !a.quiet) for (const x of notes) io.err(`asitis: ${esc(x, 800)}\n`);
        const diff = fixPreview(project, safety);
        if (diff) io.out(diff.endsWith("\n") ? diff : `${diff}\n`);
        else if (!a.quiet) io.err("asitis: no fixes to suggest for these findings.\n");
        if (partial) io.err(`asitis: ${esc(partial, 800)}\n`);
        return code;
      }
      const { errors, warnings, notes: noted } = report.summary;
      const checked = checkedLine(project, errors + warnings + noted);
      const closing = io.tty && !a.quiet && !partial ? await loadsLine(sandbox, project, rootArg, deadline) : "";
      const foldNotes = io.tty === true && !a.notes && !a.quiet && a.failOn !== "note";
      io.out(formatText(report, { quiet: a.quiet, foldNotes, group: io.tty === true && !a.notes && !a.quiet, notes, alerts: shownAlerts, ...(nothing ? { nothing } : {}), ...(checked ? { checked } : {}), ...(closing ? { closing } : {}) }));
      if (a.badge) {
        // Clean means nothing a reader would call a problem: no error or warning left, nothing
        // hidden from security, and an exit code of 0. Notes are fine.
        const open = findings.filter((f) => !f.suppressed && (f.severity === "error" || f.severity === "warning")).length;
        if (!nothing && !open && !hiddenSec && code === EXIT.ok) io.out(`\nAdd this to your README:\n\n${BADGE_MARKDOWN}\n`);
        else io.err(`asitis: no badge yet: ${nothing ? "nothing was linted" : open ? `fix the ${open.toLocaleString("en-US")} ${open === 1 ? "error or warning" : "errors and warnings"} above` : hiddenSec ? "the config or baseline hides security findings" : "this run exits non-zero"}, then run --badge again\n`);
      }
      break;
    }
    case "json":
      io.out(formatJson(report));
      for (const n of [...shownAlerts, ...(nothing && !a.quiet ? [nothing] : []), ...notes]) io.err(`asitis: ${esc(n, 800)}\n`);
      break;
    case "sarif":
      io.out(formatSarif(report, { alerts: shownAlerts }));
      for (const n of [...shownAlerts, ...(nothing && !a.quiet ? [nothing] : []), ...notes]) io.err(`asitis: ${esc(n, 800)}\n`);
      break;
    case "github":
      io.out(formatGithub(report, { quiet: a.quiet, notes, alerts, annotateNotes: a.annotateNotes, ...(nothing ? { nothing } : {}), ...(partial ? { partial } : {}) }));
      break;
  }
  return code;
}

async function budget(a: BudgetArgs, io: CliIO): Promise<number> {
  const { sandbox, rootShown } = await openSandbox(a.root, io, a);
  const deadline = new Deadline(RUN_BUDGET_MS);
  if (a.base !== undefined) {
    if (a.ifContains !== undefined && !headContains(sandbox, a.ifContains, a.head, deadline)) {
      io.out(a.format === "json" ? `${JSON.stringify(notComparedJson(a.ifContains), null, 2)}\n` : `${notComparedLine(a.ifContains)}\n`);
      return EXIT.ok;
    }
    const d = await budgetDiff(sandbox, { base: a.base, ...(a.head !== undefined ? { head: a.head } : {}), deadline });
    if (deadline.expired) throw usage(`stopped at the ${RUN_BUDGET_MS / 60_000}-minute time limit; pass a smaller --root`);
    io.out(a.format === "json" ? `${JSON.stringify(diffJson(d), null, 2)}\n` : a.format === "md" ? diffMarkdown(d) : diffText(d));
    return EXIT.ok;
  }
  if (a.path !== undefined) {
    const target = await namedFile(sandbox, a.path, io);
    const r = await fileBudgetReport(sandbox, target, deadline);
    io.out(a.format === "json" ? `${JSON.stringify(r.json, null, 2)}\n` : r.text);
    return EXIT.ok;
  }
  const r = await projectBudgetReport(sandbox, rootShown, deadline);
  if (deadline.expired) throw usage(`stopped at the ${RUN_BUDGET_MS / 60_000}-minute time limit; pass one file to count it`);
  io.out(a.format === "json" ? `${JSON.stringify(r.json, null, 2)}\n` : r.text);
  if (r.cut) io.err(`asitis: ${r.cut.replace(/\.$/, "")}; the totals above may be low\n`);
  return EXIT.ok;
}

/** The folder a session starts in, relative to the root. `file` words the error when it is a file. */
async function startFolder(sandbox: Sandbox, given: string, io: CliIO, flag: string, file: () => string): Promise<string> {
  const display = `${flag}${shown(relativeShown(given, io))}`;
  if (!given.trim()) throw usage(`${flag ? `${flag}got` : "got"} an empty folder; pass the folder a session starts in, or leave it out for the root`);
  const dir = sandbox.throughLinks(path.resolve(io.cwd, given));
  if (!dir) throw usage(`${display}: outside the root folder; pass a folder inside it, or change --root`);
  try {
    return await resolveCwd(sandbox, dir);
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    if (/^Folder not found/.test(e.message)) throw usage(`${display}: folder not found`);
    if (/^Not a folder/.test(e.message)) throw usage(`${display}: ${file()}`);
    throw usage(`${display}: ${userLine(e)}`);
  }
}

async function whyCommand(a: WhyArgs, io: CliIO): Promise<number> {
  const { sandbox } = await openSandbox(a.root, io, a);
  const deadline = new Deadline(RUN_BUDGET_MS);
  if (!a.file.trim()) throw usage("got an empty path; pass a file inside the root");
  const from = a.from === undefined ? "" : await startFolder(sandbox, a.from, io, "--from ", () => "not a folder; pass the folder a session starts in");
  const label = shown(relativeShown(a.file, io));
  const typed = path.resolve(io.cwd, a.file);
  const abs = sandbox.throughLinks(typed) ?? typed;
  const lex = sandbox.lexical(abs);
  if (!lex || lex.root !== sandbox.primary) throw usage(`${label}: outside the root folder; pass a path inside it, or change --root`);
  const ctx = await loadContext(sandbox, deadline);
  let target;
  try {
    target = await whyTarget(ctx, lex.rel === "." ? "" : lex.rel);
  } catch (e) {
    if (e instanceof MissingTarget) {
      if (e.folder !== null) {
        const skill = e.folder.skill;
        const at = relativeShown(a.file, io).replace(/\/+$/, "");
        const args = pasteArgs(a, skill ? `${at}/SKILL.md` : at);
        throw usage(`${label}: a folder; ${skill ? "for the skill in it" : "for everything that loads there"}, run ${args === null ? `asitis ${skill ? "why on its SKILL.md" : "loads on it"}` : `npx -y asitis ${skill ? "why" : "loads"}${args}`}`);
      }
      throw usage(`${label}: ${e.message}`);
    }
    if (e instanceof UserError) throw usage(`${label}: ${userLine(e)}`);
    throw e;
  }
  if (deadline.expired) throw usage(`stopped at the ${RUN_BUDGET_MS / 60_000}-minute time limit; pass a smaller --root`);
  const tools = a.tools.length ? (a.tools as ToolId[]) : toolsFor(defaultPlanTools(ctx), target.rel);
  const report = await why(ctx, target, from, tools);
  // The depth limit alone changes nothing here: a pattern that may match deeper is never called dead.
  if (ctx.walk.cut.size || ctx.walk.cut.time) report.notes.push(walkCutNote(ctx.walk));
  if (ctx.walk.aliasCut) report.notes.push(ALIAS_CUT_NOTE);
  const v = viewWhy(report);
  io.out(a.format === "json" ? `${JSON.stringify({ schemaVersion: 1, tool: { name: "asitis", version: VERSION }, ...v.json, truncated: incomplete(ctx.walk) }, null, 2)}\n` : `${v.text}\n`);
  return EXIT.ok;
}

async function loads(a: LoadsArgs, io: CliIO): Promise<number> {
  const { sandbox } = await openSandbox(a.root, io, a);
  const deadline = new Deadline(RUN_BUDGET_MS);
  const start = a.dir === undefined ? "" : await startFolder(sandbox, a.dir, io, "", () => {
    const args = pasteArgs(a, relativeShown(a.dir!, io));
    return `not a folder; to see which agents load this file, run ${args === null ? "asitis why on it" : `npx -y asitis why${args}`}`;
  });
  const ctx = await loadContext(sandbox, deadline);
  if (deadline.expired) throw usage(`stopped at the ${RUN_BUDGET_MS / 60_000}-minute time limit; pass a smaller --root`);
  const plans = [];
  for (const t of (a.tools.length ? a.tools : defaultPlanTools(ctx)) as ToolId[]) plans.push(await plan(ctx, start, t));
  const walkNotes = [...(ctx.walk.truncated ? [walkCutNote(ctx.walk)] : []), ...(ctx.walk.aliasCut ? [ALIAS_CUT_NOTE] : [])];
  if (a.format === "text" && !a.all && !a.tools.length) {
    io.out(`${viewSummary(plans, { notes: walkNotes, args: pasteArgs(a, a.dir) })}\n`);
  } else {
    const v = viewPlans(plans, { forModel: false, walkNote: walkNotes.join(" ") });
    io.out(a.format === "json" ? `${JSON.stringify({ schemaVersion: 1, tool: { name: "asitis", version: VERSION }, ...v.json, truncated: incomplete(ctx.walk) }, null, 2)}\n` : `${v.text}\n`);
  }
  if (a.format === "text" && !(await sandbox.listDir(sandbox.primary.real).then((l) => l.entries.some((e) => e.name === ".git"), () => true))) {
    io.err("asitis: no .git folder in the root; if this is inside a repository, pass --root <repository root> so files above it count\n");
  }
  return EXIT.ok;
}

const SENDS_RANK = { high: 0, medium: 1, info: 2 } as const;

async function sends(a: SendsArgs, io: CliIO): Promise<number> {
  const deadline = new Deadline(RUN_BUDGET_MS);
  let result;
  if (a.home) {
    // HOME (USERPROFILE on Windows) from the environment: the scan never asks the OS who you are.
    const env = process.env;
    const home = homeFromEnv(env);
    if (!home) throw usage("--home needs HOME (or USERPROFILE on Windows) set to your home folder");
    let sandbox: Sandbox;
    try {
      sandbox = await Sandbox.create([home], { allowBroadRoot: true });
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      throw usage("--home: your home folder (from HOME) was not found or is not a folder");
    }
    result = await scanHome(sandbox, env, deadline, { all: a.all });
  } else {
    const given = a.dir ?? ".";
    let sandbox: Sandbox;
    try {
      ({ sandbox } = await openSandbox(given, io, { allowBroadRoot: a.allowBroadRoot, maxFileBytes: undefined }));
    } catch (e) {
      if (e instanceof Failure) throw new Failure(e.code, e.line.replace(/^--root /, "").replace("pass your project with --root, or add --allow-broad-root", "use asitis sends --home for your own agent config, or pass a project folder"));
      throw e;
    }
    result = await scanFolder(sandbox, given.replace(/\\/g, "/"), deadline, { all: a.all });
  }
  if (a.format === "json") io.out(`${JSON.stringify(toJson(result), null, 2)}\n`);
  else if (a.format === "md") io.out(`${renderMarkdown(result)}\n`);
  else io.out(`${renderText(result, { all: a.all })}\n`);
  if (result.truncated) {
    io.err(`asitis: stopped at the file or time limit, so some files were not read; scan a subfolder to cover the rest${a.allowPartial ? "" : " (exit code 4 marks a partial run; --allow-partial exits 0 or 1 as usual)"}\n`);
    if (!a.allowPartial) return EXIT.partial;
  }
  if (a.failOn === "never") return EXIT.ok;
  const limit = SENDS_RANK[a.failOn];
  return result.findings.some((f) => SENDS_RANK[f.level] <= limit) ? EXIT.findings : EXIT.ok;
}

/** Runs one command and returns the exit code. Never throws. */
export async function run(argv: string[], given?: CliIO): Promise<number> {
  let io: CliIO;
  try {
    io = given ?? processIO();
  } catch {
    // process.cwd() throws when the current folder was deleted or cannot be read.
    process.stderr.write("asitis: the current folder was deleted or cannot be read; cd into your project folder and run asitis again\n");
    return EXIT.usage;
  }
  const old = nodeVersionError(io.nodeVersion);
  if (old) {
    io.err(`asitis: ${old}\n`);
    return EXIT.usage;
  }
  try {
    const parsed = parse(argv);
    switch (parsed.command) {
      case "help":
        io.out(parsed.topic === "lint" ? HELP_LINT : parsed.topic === "budget" ? HELP_BUDGET : parsed.topic === "loads" ? HELP_LOADS : parsed.topic === "why" ? HELP_WHY : parsed.topic === "sends" ? HELP_SENDS : HELP);
        return EXIT.ok;
      case "version":
        io.out(`${VERSION}\n`);
        return EXIT.ok;
      case "budget":
        return await budget(parsed, io);
      case "lint":
        return await lint(parsed, io);
      case "loads":
        return await loads(parsed, io);
      case "why":
        return await whyCommand(parsed, io);
      case "sends":
        return await sends(parsed, io);
    }
  } catch (e) {
    if (e instanceof Failure) {
      io.err(`asitis: ${e.line}\n`);
      return e.code;
    }
    if (e instanceof UserError) {
      io.err(`asitis: ${userLine(e)}\n`);
      return EXIT.usage;
    }
    const msg = scrubPaths(e instanceof Error ? e.message : String(e)).replace(/\.$/, "") || "unknown error";
    io.err(`asitis: internal error in asitis ${VERSION}: ${msg}. Please report it at ${ISSUES_URL}\n`);
    if (io.debug && e instanceof Error && e.stack) io.err(`${e.stack}\n`);
    return EXIT.internal;
  }
}

/** Bundle entry: runs with the process arguments and sets the exit code once output is flushed. */
export async function main(): Promise<void> {
  // `asitis lint | head` closes stdout early; that is not an error worth a stack trace.
  process.stdout.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code === "EPIPE") process.exit(process.exitCode ?? 0);
  });
  process.exitCode = await run(process.argv.slice(2));
}
