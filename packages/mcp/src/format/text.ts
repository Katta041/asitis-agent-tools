// asitis lint --format text. Owner: WP1.
// One line per unsuppressed finding, "path:line:col severity rule-id message": errors first, then
// warnings, then notes, each in report order (path, line, column, rule id), with a blank line between
// files so each file reads as a group. Then a blank line and the summary. In a terminal, repeats of two
// rules are grouped (group.ts) and a long list of notes is counted; a pipe always gets every line. Paths
// and messages go through esc(), so a control or bidi character in a file name or a quoted line can
// never start a second line or reorder one.

import { esc, q } from "../escape.js";
import { SEVERITY_RANK, type Finding, type LintReport, type LintSummary } from "../findings.js";
import { getRule } from "../rules/registry.js";
import { alsoHint, groupRepeats, moreLines } from "./group.js";

const n = (x: number): string => x.toLocaleString("en-US");
const plural = (count: number, word: string): string => `${n(count)} ${count === 1 ? word : `${word}s`}`;

/**
 * "Linted 12 files: 1 error, 3 warnings, 2 notes, 4 suppressed." Same wording as lint_steering.
 * docs/cli-contract.md: ", N suppressed" is added only when N is above 0, also after "no issues found".
 * `nothing` replaces it when a walk linted no file: "Linted 0 files: no issues found" read as a pass.
 */
export function summaryLine(s: LintSummary, nothing?: string): string {
  if (nothing) return nothing;
  const head = `Linted ${plural(s.files, "file")}`;
  const sup = s.suppressed > 0 ? `, ${n(s.suppressed)} suppressed` : "";
  if (s.errors + s.warnings + s.notes === 0) return `${head}: no issues found${sup}.`;
  return `${head}: ${plural(s.errors, "error")}, ${plural(s.warnings, "warning")}, ${plural(s.notes, "note")}${sup}.`;
}

/**
 * What to say when a walk of the root linted nothing, or undefined when it linted something. `root` is
 * the folder as the user gave it; an absolute one is shown by its last part only.
 */
export function nothingLinted(p: { discovered: boolean; results: readonly unknown[]; failures: readonly unknown[]; foundCount: number }, root: string): string | undefined {
  if (!p.discovered || p.results.length) return undefined;
  if (p.failures.length) return `No files linted: ${plural(p.failures.length, "steering file")} could not be read.`;
  if (p.foundCount) return `No files linted: the config ignores ${p.foundCount === 1 ? "the only steering file" : `the ${n(p.foundCount)} steering files`} found.`;
  const parts = root.split(/[\\/]/).filter(Boolean);
  const absolute = /^(?:[\\/]|[A-Za-z]:)/.test(root);
  const where = root === "." || root === "./" || !parts.length ? "the current folder" : q(absolute ? parts[parts.length - 1]! : root, 200);
  return `No steering files found in ${where}, so nothing was linted. Run asitis at the root of your repository, or pass the folder with --root.`;
}

/**
 * The path at the start of a finding line. In a GitHub Actions log a line that starts with "::"
 * (after any spaces) is a workflow command, and one that starts with "##[" is styled as an error or
 * warning. So a path that starts with a space, ":" or "#" is printed in double quotes, which no
 * command starts with.
 */
export function textPath(p: string): string {
  return /^[\s:#"]/.test(p) ? q(p, 400) : esc(p, 400);
}

/** More notes than this are folded into one line under errors and warnings, when foldNotes is set. */
export const NOTES_LISTED = 10;
/** Security notes are never folded, nor are links that leave the project. An unknown id counts as one. */
const alwaysListed = (id: string): boolean => id === "link-outside-root" || (getRule(id)?.category ?? "security") === "security";
/** Rules named in that line. */
const NOTE_RULES = 4;

/** "89 notes not listed: 15 length, 13 body-tokens, 13 xml-tag, 11 broken-link and 37 from 12 other rules. Add --notes to list them." */
function foldedNotes(notes: readonly Finding[]): string {
  const by = new Map<string, number>();
  for (const f of notes) by.set(f.ruleId, (by.get(f.ruleId) ?? 0) + 1);
  const ranked = [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  // One rule left over is named too: "1 other rule" would be no shorter.
  const shown = ranked.length <= NOTE_RULES + 1 ? ranked : ranked.slice(0, NOTE_RULES);
  const rest = ranked.slice(shown.length);
  const parts = shown.map(([rule, k]) => `${n(k)} ${rule}`);
  if (rest.length) parts.push(`${n(rest.reduce((sum, [, k]) => sum + k, 0))} from ${rest.length} other rules`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]!;
  return `${n(notes.length)} notes not listed: ${list}. Add --notes to list them.`;
}

export interface TextOptions {
  /** Count the notes instead of listing them when there are more than NOTES_LISTED below errors or warnings. */
  foldNotes?: boolean;
  /** Group repeats of duplicate-across-files and sec-skill-allowed-tools (group.ts). */
  group?: boolean;
  /** Printed in place of the summary line when nothing was linted (nothingLinted). */
  nothing?: string;
  /** No summary line and no notes. */
  quiet?: boolean;
  /** The files a clean run checked, one line right after the summary. */
  checked?: string;
  /** What the repo's agents load at the start of a session, the last line. */
  closing?: string;
  /** One-line notices printed after the summary. */
  notes?: readonly string[];
  /** Lines shown even with quiet: security findings the config or baseline hid. */
  alerts?: readonly string[];
}

export function formatText(report: LintReport, opts: TextOptions = {}): string {
  const lines: string[] = [];
  // Array.prototype.sort is stable, so report order holds within a severity.
  const open = report.findings.filter((f) => !f.suppressed).sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  const notes = open.filter((f) => f.severity === "note" && !alwaysListed(f.ruleId));
  const fold = opts.foldNotes && notes.length > NOTES_LISTED && open.some((f) => f.severity !== "note");
  const listed = fold ? open.filter((f) => f.severity !== "note" || alwaysListed(f.ruleId)) : open;
  const g = opts.group
    ? groupRepeats(listed, (f) => ({ rule: f.ruleId, severity: f.severity, path: f.path, line: f.line, message: f.message }))
    : { shown: listed, lines: new Map<Finding, number[]>(), grants: [] };
  let last: Finding | null = null;
  for (const f of g.shown) {
    if (last && (f.path !== last.path || f.severity !== last.severity)) lines.push("");
    last = f;
    const more = g.lines.get(f);
    lines.push(`${textPath(f.path)}:${f.line}:${f.column} ${f.severity} ${f.ruleId} ${esc(f.message, 1000)}${more ? moreLines(more) : ""}${alsoHint(f.also)}`);
  }
  // Every file is named, one per line, so a grant can't sit unseen in a list that was cut short.
  for (const { first, rest } of g.grants) {
    lines.push("", `${first.ruleId}: ${plural(rest.length, `more ${first.severity}`)} with the same message as ${textPath(first.path)}:${first.line}, in`);
    for (const f of rest) lines.push(`  ${textPath(f.path)}:${f.line}`);
  }
  if (fold) lines.push("", foldedNotes(notes));
  if (!opts.quiet) {
    if (lines.length) lines.push("");
    lines.push(summaryLine(report.summary, opts.nothing));
    if (opts.checked) lines.push(opts.checked);
  }
  for (const a of opts.alerts ?? []) lines.push(esc(a, 800));
  if (!opts.quiet) for (const note of opts.notes ?? []) lines.push(esc(note, 400));
  if (!opts.quiet && opts.closing) lines.push("", opts.closing);
  return lines.length ? `${lines.join("\n")}\n` : "";
}
