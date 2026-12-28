// Text and JSON for asitis why and for load_plan with a file.

import { dp, esc } from "../escape.js";
import { TOOL_NAME } from "../kinds.js";
import type { Answer, WhyReport, WhyRow } from "./why-types.js";

const WORD: Record<Answer, string> = { yes: "Yes", later: "Later", "not-now": "Not now", depends: "Depends", no: "No", unknown: "Can't tell" };

const nameOf = (r: WhyRow): string => TOOL_NAME[r.tool] ?? r.tool;

function matchWords(r: WhyRow): string {
  if (!r.matches) return "";
  return ` (${r.matches.toLocaleString("en-US")} ${r.matches === 1 ? "file matches" : "files match"} now)`;
}

function lines(rows: readonly WhyRow[], width: number): string[] {
  return rows.map((r) => `${nameOf(r).padEnd(width)}   ${WORD[r.answer].padEnd(10)}   ${r.detail}${matchWords(r)}${r.basis === "assumed" ? " (assumed)" : ""}`);
}

const json = (r: WhyRow): Record<string, unknown> => ({
  tool: r.tool,
  answer: r.answer,
  detail: r.detail,
  basis: r.basis ?? null,
  source: r.source ?? null,
  ...(r.patterns ? { patterns: r.patterns.slice(0, 50).map((p) => (p.length > 300 ? `${p.slice(0, 300)}...` : p)), matches: r.matches ?? null } : {}),
});

const folder = (dir: string): string => (dir ? dp(dir) : "the project root");

export function viewWhy(r: WhyReport): { text: string; json: Record<string, unknown> } {
  const width = Math.max(...[...r.rows, ...(r.own?.rows ?? [])].map((x) => nameOf(x).length), 0);
  const out: string[] = [];
  if (r.headline) out.push(r.headline);
  if (r.rows.length) out.push(...(r.headline ? [""] : []), `${dp(r.file)}, for a session started in ${folder(r.from)}:`, "", ...lines(r.rows, width));
  if (r.own) out.push("", `Started in ${folder(r.own.from)} instead:`, ...lines(r.own.rows, width));
  if (r.problems.length) out.push("", ...r.problems.map((p) => `Problem on ${p}`));
  if (r.fix) out.push("", `Fix: ${r.fix}`);
  if (r.rows.length || r.own) out.push("", "asitis can't see your home folder, your settings or installed plugins, and those can change this.");
  for (const n of r.notes) out.push("", esc(n, 400));
  return {
    text: out.join("\n"),
    json: {
      file: r.file,
      from: r.from,
      agents: r.rows.map(json),
      ownFolder: r.own ? { from: r.own.from, agents: r.own.rows.map(json) } : null,
      headline: r.headline ?? null,
      problems: r.problems,
      fix: r.fix ?? null,
      notes: r.notes,
    },
  };
}
