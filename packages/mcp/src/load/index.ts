// The load model: plan(ctx, cwd, tool) says what one tool loads when a session starts in a folder.
// context_budget is the launch part of plan(ctx, "") for each tool; the drift checks use the same
// file helpers (files.ts).

import type { LoadContext } from "./context.js";
import { planClaude } from "./claude.js";
import { planCodex } from "./codex.js";
import { planCopilot } from "./copilot.js";
import { planCursor } from "./cursor.js";
import { planGemini } from "./gemini.js";
import { planKiro } from "./kiro.js";
import { approxTokens } from "../tokens.js";
import { DOC } from "./sources.js";
import { PLAN_TOOLS, type LoadPlan, type LoadStep, type ToolId } from "./types.js";

export { loadContext, type LoadContext } from "./context.js";
export { PLAN_TOOLS, totals, type LoadPlan, type LoadStep, type SkippedFile, type ToolId } from "./types.js";

/** Windsurf and Cline: only what loads every session at the root, as context_budget has counted it since 0.2. */
function planSimple(ctx: LoadContext, tool: "windsurf" | "cline", cwd: string): LoadPlan {
  const pick = tool === "windsurf" ? (k: string, l: string): boolean => k === "windsurf-rule" && l === "every-session" : (k: string, l: string): boolean => k === "cline-rule" && l === "every-session";
  const steps: LoadStep[] = ctx.docs
    .filter((d) => pick(d.kind.kind, d.kind.load))
    .map((d) => ({ path: d.path, kind: "file", trigger: "launch", when: "at launch", tokens: approxTokens(d.text), scope: "", counted: true, basis: "documented", source: tool === "windsurf" ? DOC.windsurf : DOC.cline, note: tool === "windsurf" ? "always-on rule" : "rule" }) as LoadStep);
  return { tool, cwd, steps, skipped: [], warnings: [], notes: [] };
}

const GROUP: Record<string, number> = { launch: 0, "on-read": 2, "on-match": 2, "on-invoke": 3, "on-approval": 4, setting: 5 };

/** Launch steps first (counted, then listed only), then later ones; load order is kept inside each group. */
function ordered(p: LoadPlan): LoadPlan {
  const rank = (s: LoadStep): number => (s.trigger === "launch" ? (s.counted ? 0 : 1) : GROUP[s.trigger]!);
  const steps = p.steps.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map((x) => x.s);
  return { ...p, steps };
}

export async function plan(ctx: LoadContext, cwd: string, tool: ToolId): Promise<LoadPlan> {
  return ordered(await planOne(ctx, cwd, tool));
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
 * The tools shown when none is named: the five in PLAN_TOOLS, and Kiro when the project has
 * .kiro/steering files. Kiro also reads AGENTS.md, but a project that never set Kiro up does not
 * need a sixth section about it.
 */
export function defaultPlanTools(ctx: LoadContext): ToolId[] {
  return usesKiro(ctx) ? [...PLAN_TOOLS, "kiro"] : [...PLAN_TOOLS];
}

export const BUDGET_TOOLS: readonly ToolId[] = ["claude-code", "codex", "gemini-cli", "cursor", "copilot", "windsurf", "cline"];
