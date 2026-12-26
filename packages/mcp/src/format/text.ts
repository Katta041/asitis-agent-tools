// asitis lint --format text. Owner: WP1.
// One line per unsuppressed finding, "path:line:col severity rule-id message", in report order
// (path, line, column, severity, rule id), with a blank line between files so each file reads as a
// group. Then a blank line and the summary. Paths and messages go through esc(), so a control or
// bidi character in a file name or a quoted line can never start a second line or reorder one.

import { esc, q } from "../escape.js";
import type { LintReport, LintSummary } from "../findings.js";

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

export interface TextOptions {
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
  let last: string | null = null;
  for (const f of report.findings) {
    if (f.suppressed) continue;
    if (last !== null && f.path !== last) lines.push("");
    last = f.path;
    lines.push(`${textPath(f.path)}:${f.line}:${f.column} ${f.severity} ${f.ruleId} ${esc(f.message, 1000)}`);
  }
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
