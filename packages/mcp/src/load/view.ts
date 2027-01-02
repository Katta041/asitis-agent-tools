// Text and JSON for load_plan and asitis loads: what loads at launch, what loads later and when,
// what is cut, what is skipped and why, with totals that always count everything.

import { dp, esc } from "../escape.js";
import { TOOL_NAME } from "../kinds.js";
import { UserError, type Sandbox } from "../paths.js";
import { fmtTokens } from "../tokens.js";
import { totals, type LoadPlan, type LoadStep } from "./types.js";

/** Steps listed per tool per call (MCP and JSON); totals still count all of them. */
export const MAX_STEPS = 60;
/** Launch files and warnings shown per tool in the summary. */
const SUMMARY_FILES = 3;
const SUMMARY_WARNINGS = 2;
/** Skipped files listed per tool (MCP and JSON; the CLI has no paging, so its text lists them all). */
const MAX_SKIPPED_TEXT = 15;
const MAX_SKIPPED_JSON = 60;

const n = (x: number): string => x.toLocaleString("en-US");
const plural = (count: number, word: string, many = `${word}s`): string => `${n(count)} ${count === 1 ? word : many}`;
const toolName = (t: string): string => TOOL_NAME[t] ?? t;

/**
 * The start folder as a root-relative POSIX path ("" for the root). Relative paths resolve against
 * the root. A folder outside the root, missing, or not a folder is a UserError.
 */
export async function resolveCwd(sandbox: Sandbox, given: string | undefined, baseDir?: string): Promise<string> {
  if ((given === undefined || given === "" || given === ".") && !baseDir) return "";
  const g = given === undefined || given === "" ? "." : given;
  const lex = sandbox.lexical(g, baseDir);
  if (!lex || lex.root !== sandbox.primary) throw new UserError(`Folder outside the allowed folder: ${g}. Pass a folder inside it, relative to it.`);
  try {
    await sandbox.listDir(lex.abs);
  } catch (e) {
    if (e instanceof UserError && /^Refused/.test(e.message)) throw e;
    if (await sandbox.resolveReal(lex.abs).then(() => true, () => false)) throw new UserError(`Not a folder: ${g}. Pass the folder a session starts in.`);
    throw new UserError(`Folder not found: ${g}.`);
  }
  return lex.rel === "." ? "" : lex.rel;
}

export interface ViewOptions {
  /** Steps to skip per tool (paging). */
  offset?: number;
  /** For the MCP server: names go through dp() and the untrusted-data note is added by the caller. For the CLI: esc(). */
  forModel: boolean;
  /** A sentence about a cut-short folder walk, or "". */
  walkNote?: string;
}

const MARK: Record<string, string> = { assumed: " (assumed)", canary: "", documented: "" };

function stepLine(s: LoadStep, i: number, name: (p: string) => string, depth = s.depth ?? 0): string {
  const indent = depth > 0 ? "   ".repeat(depth) : "";
  const label = s.kind === "overflow" || s.kind === "listing" ? esc(s.path, 300) : name(s.path);
  const mark = MARK[s.basis] ?? "";
  if (s.kind === "missing") return `    ${i}. ${indent}${label}: ${esc(s.note ?? "not loaded", 200)}`;
  if (s.kind === "overflow") return `    ${i}. ${indent}${label}`;
  const size = s.cut ? `${fmtTokens(s.tokens)} (cut from ${fmtTokens(s.cut.tokensWhole).replace(/^about /, "")})` : fmtTokens(s.tokens);
  const imp = s.via?.length ? `imported by ${name(s.via[s.via.length - 1]!)}` : "";
  const when = s.trigger === "launch" ? "" : s.when;
  const matches = s.trigger === "on-match" && s.matches !== undefined ? (s.matches === null ? "" : s.matches === 0 ? " (no file matches now)" : ` (${plural(s.matches, "file")} ${s.matches === 1 ? "matches" : "match"} now)`) : "";
  const tail = [imp, when ? `${esc(when, 300)}${matches}` : s.trigger === "launch" && s.note && !imp ? esc(s.note, 200) : ""].filter(Boolean).join(", ");
  // Copilot: the step is Copilot CLI's, and the docs of its other products say something else about this file.
  const e = s.otherSurfaces?.[0];
  const other = e ? `\n       ${indent}VS Code and the cloud agent (${e.basis === "documented" ? "their docs, not run" : "not run"}): ${e.answer === "unknown" ? "can't tell: " : ""}${esc(e.detail, 300)}${e.matches === undefined || e.matches === null ? "" : e.matches === 0 ? ", where no file matches now" : `, where ${plural(e.matches, "file")} ${e.matches === 1 ? "matches" : "match"} now`}` : "";
  return `    ${i}. ${indent}${label}, ${size}${tail ? `, ${tail}` : ""}${mark}${other}`;
}

/** "Claude Code: about 26k tokens at launch from 43 files; 6 more files can load later; ..." */
function headLine(p: LoadPlan): string {
  const t = totals(p);
  return `${toolName(p.tool)}: ${t.launchSteps ? `${fmtTokens(t.launchTokens)} at launch from ${plural(t.launchSteps, "file")}` : "nothing counted at launch"}${t.laterSteps ? `; ${plural(t.laterSteps, "more file")} can load later (${fmtTokens(t.laterTokens).replace(/^about /, "up to about ")})` : ""}${t.conditionalSteps ? `; ${plural(t.conditionalSteps, "file")} depending on ${p.steps.some((s) => s.trigger === "on-approval") ? "settings or your approval," : "settings"} or not counted` : ""}${t.cutSteps ? `; ${plural(t.cutSteps, "file")} cut` : ""}${t.skipped ? `; ${n(t.skipped)} not loaded` : ""}`;
}

/** A display path without where its symlink points, quoted when it holds anything unusual (dp). */
export const fileName = (shown: string): string => dp(shown.replace(/ \(symlink to [^\n]*\)$/, ""));

/** One tool in the CLI's summary: the head line, the largest launch files and the first warnings. */
function summaryView(p: LoadPlan): string[] {
  const lines = ["", headLine(p)];
  const files = p.steps.filter((s) => s.trigger === "launch" && s.counted && s.tokens > 0).sort((a, b) => b.tokens - a.tokens);
  if (files.length) {
    // The path alone: where a symlink points is in the full list.
    const top = files.slice(0, SUMMARY_FILES).map((s) => `${s.kind === "listing" ? esc(s.path, 200) : fileName(s.path)}${files.length > 1 ? ` ${fmtTokens(s.tokens).replace(/^about | tokens$/g, "")}` : ""}${s.cut ? " (cut)" : ""}`);
    lines.push(`  ${files.length > top.length ? "Largest: " : ""}${top.join(", ")}`);
  }
  for (const w of p.warnings.slice(0, SUMMARY_WARNINGS)) lines.push(`  Warning: ${esc(w, 400)}`);
  if (p.warnings.length > SUMMARY_WARNINGS) lines.push(`  and ${plural(p.warnings.length - SUMMARY_WARNINGS, "more warning")}`);
  const assumed = p.steps.filter((s) => s.basis === "assumed" && s.kind !== "missing" && s.kind !== "overflow").length;
  if (assumed) lines.push(`  What happens to ${plural(assumed, "file")} is assumed: the vendor's docs don't say`);
  return lines;
}

/**
 * asitis loads with no --tool: a few lines per agent, then how to see every file. `args` is the
 * folder and --root the user gave, or null when they can't go in a command (see pasteArgs in cli).
 */
export function viewSummary(plans: LoadPlan[], opts: { notes: readonly string[]; args: string | null }): string {
  const cwd = plans[0]?.cwd ?? "";
  const lines = [`What loads when a session starts in ${cwd ? dp(cwd) : "the project root"} (local estimates, about 4 characters per token):`];
  const idle = plans.filter((p) => !p.steps.length && !p.skipped.length && !p.warnings.length);
  for (const p of plans) if (!idle.includes(p)) lines.push(...summaryView(p));
  if (idle.length) lines.push("", `Nothing here for ${idle.map((p) => toolName(p.tool)).join(", ")}.`);
  for (const x of opts.notes) lines.push("", esc(x, 400));
  const first = plans.find((p) => !idle.includes(p))?.tool;
  if (first) lines.push("", "Files in your home folder and settings asitis can't see aren't counted; --all says which.", ...(opts.args === null
    ? ["Every file, when it loads and why: add --all to this command", `For one agent: add --tool ${first}`]
    : [`Every file, when it loads and why: npx -y asitis loads${opts.args} --all`, `For one agent: npx -y asitis loads${opts.args} --tool ${first}`]));
  return lines.join("\n");
}

/** One tool's section of the text view, and its JSON. */
function toolView(p: LoadPlan, opts: ViewOptions): { lines: string[]; json: Record<string, unknown>; next: number | null } {
  const name = (x: string): string => (opts.forModel ? dp(x) : esc(x, 400));
  const t = totals(p);
  const offset = Math.min(opts.offset ?? 0, p.steps.length);
  const page = p.steps.slice(offset, offset + MAX_STEPS);
  // The CLI has no way to ask for the next page, so its text lists every step.
  const listed = opts.forModel ? page : p.steps;
  const maxSkipped = opts.forModel ? MAX_SKIPPED_TEXT : Infinity;
  const next = offset + page.length < p.steps.length ? offset + page.length : null;
  const lines: string[] = ["", headLine(p)];
  const groups: Array<[string, (s: LoadStep) => boolean]> = [
    ["At launch", (s) => s.trigger === "launch" && s.counted],
    ["At launch, but not counted in the total", (s) => s.trigger === "launch" && !s.counted],
    ["Later, when the agent works in a folder or on matching files", (s) => s.trigger === "on-read" || s.trigger === "on-match"],
    ["Only when picked (by description or by you)", (s) => s.trigger === "on-invoke"],
    ["Only after you approve imports from outside the start folder (not counted)", (s) => s.trigger === "on-approval"],
    ["Only if a setting is on (not counted)", (s) => s.trigger === "setting"],
  ];
  for (const [title, pick] of groups) {
    const rows: string[] = [];
    // Depth is shown relative to the rows above it in the same group, so an import whose importing
    // file is listed in another group (an external import of a CLAUDE.md that loads at launch)
    // starts at the group's margin instead of hanging under nothing.
    let prev: { raw: number; shown: number } | null = null;
    listed.forEach((s, k) => {
      if (!pick(s)) return;
      const raw = s.depth ?? 0;
      const shown: number = prev ? Math.max(0, prev.shown + raw - prev.raw) : 0;
      rows.push(stepLine(s, offset + k + 1, name, shown));
      prev = { raw, shown };
    });
    if (!rows.length) continue;
    lines.push(`  ${title}`, ...rows);
  }
  if (opts.forModel && (offset > 0 || next !== null)) lines.push(`  Showing steps ${n(offset + 1)} to ${n(offset + page.length)} of ${n(p.steps.length)}.${next !== null ? ` Call again with offset=${next} for the rest.` : ""}`);
  const cut = p.steps.filter((s) => s.cut);
  if (cut.length) {
    lines.push("  Cut");
    for (const s of cut.slice(0, 10)) lines.push(`    - ${name(s.path)}: ${esc(s.cut!.reason, 300)}. About ${fmtTokens(s.tokens).replace(/^about /, "")} of ${fmtTokens(s.cut!.tokensWhole).replace(/^about /, "")} load.`);
    if (cut.length > 10) lines.push(`    - and ${plural(cut.length - 10, "more cut file")}`);
  }
  if (p.skipped.length) {
    lines.push("  Not loaded");
    for (const s of p.skipped.slice(0, maxSkipped)) lines.push(`    - ${name(s.path)}: ${esc(s.reason, 300)}${MARK[s.basis] ?? ""}`);
    if (p.skipped.length > maxSkipped) lines.push(`    - and ${plural(p.skipped.length - MAX_SKIPPED_TEXT, "more file")}`);
  }
  if (p.warnings.length) {
    lines.push("  Warnings");
    for (const w of p.warnings.slice(0, 10)) lines.push(`    - ${esc(w, 400)}`);
    if (p.warnings.length > 10) lines.push(`    - and ${plural(p.warnings.length - 10, "more warning")}`);
  }
  const basis = { documented: 0, canary: 0, assumed: 0 };
  for (const s of p.steps) if (s.kind === "file" || s.kind === "import" || s.kind === "listing") basis[s.basis]++;
  const parts = [basis.documented ? `${n(basis.documented)} from the vendor's docs` : "", basis.canary ? `${n(basis.canary)} tested in ${toolName(p.tool)} on a test project (not on yours)` : "", basis.assumed ? `${n(basis.assumed)} assumed` : ""].filter(Boolean);
  if (parts.length) lines.push(`  Loading rules behind these steps: ${parts.join(", ")}.`);
  const json = {
    tool: p.tool,
    cwd: p.cwd,
    totals: t,
    // `trusted` is a sentence for asitis why. `alternatives` below says the same in a form a script can read.
    steps: page.map(({ trusted: _, ...s }) => s),
    stepCount: p.steps.length,
    offset,
    nextOffset: next,
    skipped: p.skipped.slice(0, MAX_SKIPPED_JSON),
    skippedCount: p.skipped.length,
    warnings: p.warnings,
    notes: p.notes,
    ...(p.alternatives?.length ? { alternatives: p.alternatives } : {}),
  };
  return { lines, json, next };
}

export function viewPlans(plans: LoadPlan[], opts: ViewOptions): { text: string; json: Record<string, unknown> } {
  const cwd = plans[0]?.cwd ?? "";
  const where = cwd ? (opts.forModel ? dp(cwd) : esc(cwd, 400)) : "the project root";
  const lines: string[] = [`What loads when a session starts in ${where} (local estimates, about 4 characters per token):`];
  const tools: Array<Record<string, unknown>> = [];
  for (const p of plans) {
    const v = toolView(p, opts);
    lines.push(...v.lines);
    tools.push(v.json);
  }
  const notes = [...new Set(plans.flatMap((p) => p.notes))];
  if (notes.length) lines.push("", "Not visible to AsItIs:", ...notes.map((x) => `  - ${esc(x, 400)}`));
  if (opts.walkNote) lines.push("", esc(opts.walkNote, 400));
  return { text: lines.join("\n"), json: { cwd, tools, approximate: true } };
}
