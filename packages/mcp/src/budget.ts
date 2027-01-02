// context_budget: approximate tokens per file and per tool for what loads every session. Since
// 0.4.0 this is a view of the load model: for each tool, the counted launch steps of
// plan(ctx, "") (load/index.ts). Only the wording lives here.

import type { Doc } from "./doc.js";
import { ALIAS_CUT_NOTE, incomplete, type Deadline } from "./discover.js";
import { KIND_LABEL, LOAD_SHORT } from "./kinds.js";
import { CAPS, VENDOR } from "./limits.js";
import { analyse } from "./doc.js";
import type { Sandbox } from "./paths.js";
import { BUDGET_TOOLS, loadContext, plan, usesGrok, usesKiro, type LoadContext, type LoadPlan, type ToolId } from "./load/index.js";
import { geminiFileImports } from "./load/gemini-imports.js";
import { bodyTokens, expandImports as expand, FileIndex, missingImportWarnings as missing, type ImportHit, docTokens } from "./load/files.js";

export { stripBlockComments } from "./load/files.js";
export { claudeCodeLoads } from "./load/claude.js";

export interface BudgetEntry {
  path: string;
  tokens: number;
  note?: string;
  depth?: number;
  /** True on the entry that stands for imports beyond the listing cap: they are neither listed nor counted. */
  overflow?: boolean;
  /** For an @import whose file does not exist: the file that imports it and the line. */
  missingFrom?: { path: string; line: number };
}

export interface ToolBudget {
  tool: string;
  tokens: number;
  entries: BudgetEntry[];
  warnings: string[];
}

const entryOf = (e: ImportHit | BudgetEntry): BudgetEntry => ({
  path: e.path,
  tokens: e.tokens,
  ...(e.note !== undefined ? { note: e.note } : {}),
  ...(e.depth !== undefined ? { depth: e.depth } : {}),
  ...(e.overflow ? { overflow: true } : {}),
  ...(e.missingFrom ? { missingFrom: e.missingFrom } : {}),
});

/** Expands @imports up to four hops (or maxHops), counting each file once. */
export async function expandImports(sandbox: Sandbox, doc: Doc, seen: Set<string>, depth = 1, deadline?: Deadline, maxHops: number = VENDOR.importMaxHops): Promise<BudgetEntry[]> {
  return (await expand(sandbox, doc, seen, depth, deadline, maxHops)).map(entryOf);
}

/** One warning per @import whose file does not exist, so a broken import is not just a quiet "not counted". */
export function missingImportWarnings(entries: BudgetEntry[]): string[] {
  return missing(entries);
}

function walkNote(cut: { depth: boolean; size: boolean; time: boolean }): string {
  const parts: string[] = [];
  if (cut.size) parts.push("the folder walk stopped at the file or entry limit, so some files may be missing");
  if (cut.time) parts.push("the folder walk stopped at the time limit, so some files may be missing");
  if (cut.depth) parts.push(`folders more than ${CAPS.walkMaxDepth} levels deep were not searched`);
  const t = parts.join("; ");
  return t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}.` : "";
}

export interface ProjectBudget {
  tools: ToolBudget[];
  files: BudgetEntry[];
  skippedFiles: string[];
  truncated: boolean;
  /** Why the folder walk stopped early, as a sentence, or "". */
  walkNote: string;
}

/**
 * The every-session budget of one tool: its counted launch steps. Copilot's total is Copilot CLI's, as run
 * (load/copilot.ts); a counted step of it that is still assumed says so here too, as `loads` does for every tool.
 */
export function budgetOf(p: LoadPlan): ToolBudget | null {
  const entries = p.steps.filter((s) => s.trigger === "launch" && s.counted).map((s) => entryOf(p.tool === "copilot" && s.basis === "assumed" ? { ...s, note: `${s.note ? `${s.note} ` : ""}(assumed)` } : s));
  if (!entries.length && !p.warnings.length) return null;
  return { tool: p.tool, tokens: entries.reduce((a, e) => a + e.tokens, 0), entries, warnings: [...p.warnings] };
}

export async function budgetFromContext(ctx: LoadContext): Promise<ProjectBudget> {
  const tools: ToolBudget[] = [];
  // The Grok Build Terminal UI and Kiro are counted only for a project with their files, so other
  // projects keep the budget they had.
  const extra: ToolId[] = [...(usesGrok(ctx) ? (["grok-tui"] as const) : []), ...(usesKiro(ctx) ? (["kiro"] as const) : [])];
  const atLaunch = new Set<string>();
  for (const t of [...BUDGET_TOOLS, ...extra]) {
    const p = await plan(ctx, "", t);
    // Copilot CLI sends some .instructions.md files whole at launch; the list below mustn't say "on match" for those.
    if (t === "copilot") for (const x of p.steps) if (x.trigger === "launch" && x.counted && x.kind === "file") atLaunch.add(x.path);
    const b = budgetOf(p);
    if (b) tools.push(b);
  }
  // A second link to a folder shows its files again; list those once.
  const first = new Set<string>(ctx.walk.files.map((f) => f.real));
  const again = new Set<string>();
  for (const f of ctx.walk.aliases) {
    if (first.has(f.real)) again.add(`${f.root.real}\0${f.rel}`);
    first.add(f.real);
  }
  const files = ctx.docs.filter((d) => !again.has(`${d.file.root.real}\0${d.file.rel}`)).map((d) => ({ path: d.path, tokens: docTokens(d), note: `${KIND_LABEL[d.kind.kind]}, ${d.kind.kind === "copilot-scoped" && atLaunch.has(d.path) ? "loads at launch in Copilot CLI" : LOAD_SHORT[d.kind.load]}` })).sort((a, b) => b.tokens - a.tokens);
  return { tools, files, skippedFiles: ctx.skippedFiles, truncated: incomplete(ctx.walk), walkNote: [ctx.walk.truncated ? walkNote(ctx.walk.cut) : "", ctx.walk.aliasCut ? ALIAS_CUT_NOTE : ""].filter(Boolean).join(" ") };
}

export async function projectBudget(sandbox: Sandbox, deadline?: Deadline): Promise<ProjectBudget> {
  return budgetFromContext(await loadContext(sandbox, deadline));
}

export async function fileBudget(sandbox: Sandbox, p: string, deadline?: Deadline): Promise<{ doc: Doc; tokens: number; imports: BudgetEntry[] }> {
  const f = await sandbox.open(p);
  const doc = analyse(f, sandbox.displayFile(f));
  const strip = doc.kind.kind === "claude-md" || doc.kind.kind === "agents-md";
  if (doc.kind.kind === "gemini-md") return { doc, tokens: docTokens(doc), imports: (await geminiFileImports(new FileIndex(sandbox, [doc]), doc, deadline)).map(entryOf) };
  const imports = ["claude-md", "agents-md", "claude-rule"].includes(doc.kind.kind) ? await expandImports(sandbox, doc, new Set([doc.file.real]), 1, deadline) : [];
  return { doc, tokens: bodyTokens(doc, strip), imports };
}
