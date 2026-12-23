// Text, JSON and Markdown for `asitis budget --base <ref>`. The Markdown is what the GitHub Action
// puts in the job summary and the pull request comment, so every file name in it is escaped: a
// file name comes from the pull request and must not be able to add links, mentions or HTML.

import type { BudgetDiff, FileChange } from "../budget-diff.js";
import { esc } from "../escape.js";
import { VERSION } from "../version.js";

/** Rows shown per table; the rest are counted in a line under it. */
export const DIFF_MAX_ROWS = 30;

const n = (x: number): string => x.toLocaleString("en-US");
const signed = (d: number): string => (d > 0 ? `+${n(d)}` : d < 0 ? `-${n(-d)}` : "0");
const pct = (b: number, h: number): string => (b > 0 && h !== b ? ` (${h > b ? "+" : "-"}${Math.abs(Math.round(((h - b) / b) * 100))}%)` : "");
const short = (sha: string | null): string => (sha ? sha.slice(0, 7) : "");

function sideLabel(d: BudgetDiff, which: "base" | "head"): string {
  const s = d[which];
  if (!s.commit) return s.ref;
  const sh = short(s.commit);
  return s.ref.toLowerCase().startsWith(sh.toLowerCase()) ? sh : `${esc(s.ref, 80)} (${sh})`;
}

const changed = (d: BudgetDiff): boolean => d.tools.some((t) => t.base !== t.head) || d.folders.length > 0 || d.files.length > 0;

function fileNote(f: FileChange): string {
  const bits: string[] = [];
  if (f.status === "added") bits.push("new");
  if (f.status === "deleted") bits.push("deleted");
  if (f.status === "renamed") bits.push("renamed");
  if (f.imported) bits.push("imported");
  return bits.length ? ` (${bits.join(", ")})` : "";
}

export function diffText(d: BudgetDiff): string {
  const lines: string[] = [];
  lines.push(`Always-loaded tokens, ${sideLabel(d, "base")} -> ${sideLabel(d, "head")} (local estimates):`);
  if (!d.tools.length) lines.push("  Nothing loads at the start of a session on either side.");
  const w = Math.max(0, ...d.tools.map((t) => t.name.length));
  const wb = Math.max(0, ...d.tools.map((t) => n(t.base).length));
  const wh = Math.max(0, ...d.tools.map((t) => n(t.head).length));
  for (const t of d.tools) lines.push(`  ${t.name.padEnd(w)}  ${n(t.base).padStart(wb)} -> ${n(t.head).padStart(wh)}  ${t.base === t.head ? "no change" : `${signed(t.head - t.base)}${pct(t.base, t.head)}`}`);
  if (d.folders.length) {
    lines.push("", "Sessions started in a subfolder, where the change differs from the folder above:");
    const byFolder = new Map<string, string[]>();
    for (const f of d.folders) byFolder.set(f.folder, [...(byFolder.get(f.folder) ?? []), `${f.name} ${n(f.base)} -> ${n(f.head)} (${signed(f.head - f.base)})`]);
    for (const [folder, parts] of [...byFolder].slice(0, DIFF_MAX_ROWS)) lines.push(`  ${esc(folder, 200)}: ${parts.join(", ")}`);
    if (byFolder.size > DIFF_MAX_ROWS) lines.push(`  and ${n(byFolder.size - DIFF_MAX_ROWS)} more folders`);
  }
  if (d.foldersNotCompared) lines.push(`  ${n(d.foldersNotCompared)} more subfolders with changed steering files were not compared`);
  if (d.files.length) {
    lines.push("", "Files that changed what loads at launch:");
    for (const f of d.files.slice(0, DIFF_MAX_ROWS)) {
      const name = f.from ? `${esc(f.from, 200)} -> ${esc(f.path, 200)}` : esc(f.path, 200);
      lines.push(`  ${name}${fileNote(f)}: ${n(f.base)} -> ${n(f.head)} (${signed(f.head - f.base)}), ${f.tools.join(", ")}`);
    }
    if (d.files.length > DIFF_MAX_ROWS) lines.push(`  and ${n(d.files.length - DIFF_MAX_ROWS)} more files`);
  }
  if (!changed(d) && d.tools.length) lines.push("", "No change in what loads at the start of a session.");
  for (const x of d.warnings.slice(0, 20)) lines.push(`warning: ${esc(x, 400)}`);
  lines.push("", "Project files only: ~/.claude/CLAUDE.md, personal skills and plugins are not counted.");
  return `${lines.join("\n")}\n`;
}

/** A value for a Markdown table cell: escaped, in a code span, with no way to close the span or the cell. */
export function mdCode(s: string, max = 120, table = true): string {
  // One pass: a backslash is doubled, so none can sit before the escaped | and turn it back into a
  // cell separator; a backtick would end the code span, so it becomes a quote.
  const t = table ? esc(s, max).replace(/[\\`|]/g, (c) => (c === "\\" ? "\\\\" : c === "`" ? "'" : "\\|")) : esc(s, max).replace(/`/g, "'");
  return `\`${t}\``;
}

export function diffMarkdown(d: BudgetDiff): string {
  const out: string[] = [];
  out.push("### Steering file tokens", "");
  if (!changed(d)) {
    const now = d.tools.filter((t) => t.head > 0).map((t) => `${t.name} ${n(t.head)}`);
    out.push(`No change in always-loaded tokens${now.length ? ` (${now.join(", ")})` : ""}.`);
  } else {
    out.push(`Tokens each agent loads at the start of every session, ${mdSide(d, "base")} to ${mdSide(d, "head")}. Local estimates, about 4 characters per token.`, "");
    out.push("| Agent | Before | After | Change |", "|---|---:|---:|---:|");
    for (const t of d.tools) out.push(`| ${t.name} | ${n(t.base)} | ${n(t.head)} | ${t.base === t.head ? "0" : `${signed(t.head - t.base)}${pct(t.base, t.head)}`} |`);
    if (d.folders.length) {
      const count = new Set(d.folders.map((f) => f.folder)).size;
      out.push("", `<details><summary>Sessions started in ${count === 1 ? "1 subfolder" : `${n(count)} subfolders`}, where the change differs from the folder above</summary>`, "");
      out.push("| Folder | Agent | Before | After | Change |", "|---|---|---:|---:|---:|");
      for (const f of d.folders.slice(0, DIFF_MAX_ROWS)) out.push(`| ${mdCode(f.folder)} | ${f.name} | ${n(f.base)} | ${n(f.head)} | ${signed(f.head - f.base)} |`);
      if (d.folders.length > DIFF_MAX_ROWS) out.push("", `And ${n(d.folders.length - DIFF_MAX_ROWS)} more.`);
      out.push("", "</details>");
    }
    if (d.files.length) {
      out.push("", "| File | Before | After | Change | Loaded by |", "|---|---:|---:|---:|---|");
      for (const f of d.files.slice(0, DIFF_MAX_ROWS)) {
        const name = f.from ? `${mdCode(f.from)} to ${mdCode(f.path)}` : mdCode(f.path);
        out.push(`| ${name}${fileNote(f)} | ${n(f.base)} | ${n(f.head)} | ${signed(f.head - f.base)} | ${f.tools.join(", ")} |`);
      }
      if (d.files.length > DIFF_MAX_ROWS) out.push("", `And ${n(d.files.length - DIFF_MAX_ROWS)} more files.`);
    }
  }
  if (d.foldersNotCompared) out.push("", `${n(d.foldersNotCompared)} more subfolders with changed steering files were not compared.`);
  if (d.warnings.length) {
    out.push("");
    // Whole line in one code span, like the file names in the tables: a warning names files from the
    // pull request, and nothing in a code span becomes a link, mention, emoji or HTML.
    for (const x of d.warnings.slice(0, 10)) out.push(`- ${mdCode(x, 400, false)}`);
  }
  out.push("", `<sub>asitis ${VERSION}. Project files only: ~/.claude/CLAUDE.md, personal skills and plugins are not counted.</sub>`);
  return `${out.join("\n")}\n`;
}

function mdSide(d: BudgetDiff, which: "base" | "head"): string {
  const s = d[which];
  if (!s.commit) return which === "head" ? "this change" : esc(s.ref, 80);
  return mdCode(short(s.commit));
}

/** What --if-contains prints when the commit is not in the compared side: no counts, and no `changed`. */
export const notComparedLine = (commit: string): string => `Not compared: the checked-out commit does not contain ${short(commit)}.`;
export const notComparedJson = (commit: string): Record<string, unknown> => ({ schemaVersion: 1, tool: { name: "asitis", version: VERSION }, compared: false, missingCommit: commit });

export function diffJson(d: BudgetDiff): Record<string, unknown> {
  return {
    schemaVersion: 1,
    tool: { name: "asitis", version: VERSION },
    base: d.base,
    head: d.head,
    changed: changed(d),
    tools: d.tools.map((t) => ({ ...t, change: t.head - t.base })),
    folders: d.folders.map((f) => ({ ...f, change: f.head - f.base })),
    foldersNotCompared: d.foldersNotCompared,
    files: d.files.map((f) => ({ ...f, change: f.head - f.base })),
    warnings: d.warnings,
    approximate: true,
  };
}
