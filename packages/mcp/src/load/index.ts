// The load model: plan(ctx, cwd, tool) says what one tool loads when a session starts in a folder.
// context_budget is the launch part of plan(ctx, "") for each tool; the drift checks use the same
// file helpers (files.ts).

import type { LoadContext } from "./context.js";
import { planClaude } from "./claude.js";
import { planCodex } from "./codex.js";
import { planCopilot } from "./copilot.js";
import { planCursor } from "./cursor.js";
import { planGemini } from "./gemini.js";
import { planGrokTui } from "./grok.js";
import { planKiro } from "./kiro.js";
import { docTokens } from "./files.js";
import { DOC } from "./sources.js";
import { PLAN_TOOLS, type LoadPlan, type LoadStep, type ToolId } from "./types.js";

export { loadContext, type LoadContext } from "./context.js";
export { PLAN_TOOLS, totals, type LoadPlan, type LoadStep, type SkippedFile, type ToolId } from "./types.js";

/**
 * Windsurf (Devin Desktop) and Cline: only what loads every session at the root, as context_budget has
 * counted it since 0.2. Devin docs (read 22 December 2026): "when both global_rules.md files exist,
 * only .devin/global_rules.md loads".
 */
function planSimple(ctx: LoadContext, tool: "windsurf" | "cline", cwd: string): LoadPlan {
  const pick = tool === "windsurf" ? (k: string, l: string): boolean => k === "windsurf-rule" && l === "every-session" : (k: string, l: string): boolean => k === "cline-rule" && l === "every-session";
  const devinGlobal = ctx.docs.some((d) => d.file.rel === ".devin/global_rules.md");
  const steps: LoadStep[] = ctx.docs
    .filter((d) => pick(d.kind.kind, d.kind.load) && !(tool === "windsurf" && devinGlobal && d.file.rel === ".windsurf/global_rules.md"))
    .map((d) => ({ path: d.path, kind: "file", trigger: "launch", when: "at launch", tokens: docTokens(d), scope: "", counted: true, basis: "documented", source: tool === "windsurf" ? DOC.windsurf : DOC.cline, note: tool === "windsurf" ? "always-on rule" : "rule" }) as LoadStep);
  return { tool, cwd, steps, skipped: [], warnings: [], notes: [] };
}

const GROUP: Record<string, number> = { launch: 0, "on-read": 2, "on-match": 2, "on-invoke": 3, "on-approval": 4, setting: 5 };

/** Launch steps first (counted, then listed only), then later ones; load order is kept inside each group. */
function ordered(p: LoadPlan): LoadPlan {
  const rank = (s: LoadStep): number => (s.trigger === "launch" ? (s.counted ? 0 : 1) : GROUP[s.trigger]!);
  const steps = p.steps.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map((x) => x.s);
  return { ...p, steps };
}

/** Files a tool looks for by name in a folder, which a link to another folder cannot move. */
const BY_NAME = new Set(["claude-md", "agents-md", "agents-override", "gemini-md"]);

/**
 * One file reached through two paths (.cursor/rules/a and b linked to one folder). What the tools do:
 * - Claude Code lists a skill linked twice once (load/claude.ts). For its rules and CLAUDE.md files, and for
 *   the other tools, once is assumed: the first launch step counts and the later ones are only listed.
 * - Codex loads it once per path: with pkg/AGENTS.md linked to ../AGENTS.md, `codex debug prompt-input`
 *   (0.179.0, 26 December 2026) prints the text twice, and three times one folder further down.
 * - Copilot "removes duplicate copies of identical" instruction files (DOC.copilotCliInstructions), and the
 *   reporter of github/copilot-cli issue 5762 counted a symlinked file once on 1.0.125. The same issue says an
 *   AGENTS.md that CLAUDE.md imports is sent twice, so an import counts beside the file itself.
 * - Gemini CLI sends an import once for every line that asks for it (0.74.1).
 * A path a tool does not read is not listed as "not loaded" when the same file loads through another one.
 */
function repeatedFiles(ctx: LoadContext, p: LoadPlan): LoadPlan {
  if (p.tool === "codex") return p;
  const reals = new Map<string, string>();
  for (const d of ctx.docs) {
    reals.set(d.path, d.file.real);
    if (d.file.root === ctx.sandbox.primary) reals.set(d.file.rel, d.file.real);
  }
  const fileOf = (shown: string): string => reals.get(shown) ?? shown;
  const first = new Map<string, string>();
  const repeats = new Set<LoadStep>();
  const steps = p.steps.map((s) => {
    if ((s.kind !== "file" && s.kind !== "import") || ((p.tool === "copilot" || p.tool === "gemini-cli") && s.kind === "import")) return s;
    const key = fileOf(s.path);
    const before = first.get(key);
    if (before === undefined) {
      if (s.counted || s.trigger !== "launch") first.set(key, s.path);
      return s;
    }
    const out = s.trigger === "launch" && s.counted ? { ...s, basis: "assumed" as const, counted: false, note: `the same file as ${before}, counted once` } : s;
    repeats.add(out);
    return out;
  });
  const loaded = new Set(p.steps.filter((s) => s.kind === "file" || s.kind === "import").map((s) => fileOf(s.path)));
  const seen = new Set<string>();
  // With some links not followed, a rule or skill may load through one of those.
  const unsure = new Set(ctx.walk.aliasCut ? ctx.docs.filter((d) => !BY_NAME.has(d.kind.kind)).flatMap((d) => [d.path, d.file.rel]) : []);
  const skipped = p.skipped.filter((s) => {
    if (unsure.has(s.path)) return false;
    const key = fileOf(s.path);
    if (reals.has(s.path) && (loaded.has(key) || seen.has(key))) return false;
    seen.add(key);
    return true;
  });
  return { ...p, steps, skipped, repeats };
}

export async function plan(ctx: LoadContext, cwd: string, tool: ToolId): Promise<LoadPlan> {
  return repeatedFiles(ctx, ordered(await planOne(ctx, cwd, tool)));
}

async function planOne(ctx: LoadContext, cwd: string, tool: ToolId): Promise<LoadPlan> {
  switch (tool) {
    case "claude-code":
      return planClaude(ctx, cwd);
    case "codex":
      return planCodex(ctx, cwd);
    case "gemini-cli":
      return planGemini(ctx, cwd);
    case "cursor":
      return planCursor(ctx, cwd);
    case "grok-tui":
      return planGrokTui(ctx, cwd);
    case "copilot":
      return planCopilot(ctx, cwd);
    case "kiro":
      return planKiro(ctx, cwd);
    case "windsurf":
    case "cline":
      return planSimple(ctx, tool, cwd);
  }
}

/** True when the project has Kiro steering files of its own. */
export const usesKiro = (ctx: LoadContext): boolean => ctx.docs.some((d) => d.kind.kind === "kiro-steering" && d.file.root === ctx.sandbox.primary);

/**
 * True when the project has Grok Build or Cursor files of its own: .cursor/rules, .cursorrules, or a
 * .grok folder. The Grok Build Terminal UI also reads AGENTS.md and CLAUDE.md, but a project that never
 * set up Cursor or Grok Build does not need a section about it.
 */
export const usesGrok = (ctx: LoadContext): boolean =>
  ctx.docs.some((d) => d.file.root === ctx.sandbox.primary && (d.kind.kind === "grok-rule" || d.kind.kind === "cursor-rule" || d.kind.kind === "cursor-legacy")) || [...(ctx.names ?? []), ...(ctx.walk.aliasNames ?? [])].some((n) => n.startsWith(".grok/"));

/**
 * The tools shown when none is named: the five in PLAN_TOOLS, the Grok Build Terminal UI when the
 * project has Cursor or Grok Build files, and Kiro when the project has .kiro/steering files. Kiro also
 * reads AGENTS.md, but a project that never set Kiro up does not need a section about it.
 */
export function defaultPlanTools(ctx: LoadContext): ToolId[] {
  return [...PLAN_TOOLS, ...(usesGrok(ctx) ? (["grok-tui"] as const) : []), ...(usesKiro(ctx) ? (["kiro"] as const) : [])];
}

export const BUDGET_TOOLS: readonly ToolId[] = ["claude-code", "codex", "gemini-cli", "cursor", "copilot", "windsurf", "cline"];
