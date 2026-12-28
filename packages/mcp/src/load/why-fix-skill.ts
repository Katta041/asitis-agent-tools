// The fix asitis why gives for a skill one agent doesn't look for: link its folder into that agent's own.
//
// Only a link, never a copy: a copy breaks the skill's paths that lead out of its folder (../shared.md),
// and then there are two to keep the same. And only when the other agent treats the skill as safely as the
// first. Codex takes the name and the description from SKILL.md and nothing else (skill-fields.ts), so a
// skill that must be started by hand, runs in a fork or is guarded by a hook would lose that. Claude Code
// doesn't read agents/openai.yaml, and does act on allowed-tools and hooks that Codex ignored.

import type { Doc } from "../doc.js";
import { dp } from "../escape.js";
import { gitignored } from "../refs.js";
import type { LoadContext } from "./context.js";
import { claudeOf, dirOf, join } from "./files.js";
import { codexManual, codexRefuses, on } from "./why-items.js";

export interface SkillFix {
  fix?: string;
  /** Why there is no fix, or nothing when there's no need to say. */
  note?: string;
}

type Data = Record<string, unknown>;
const set = (v: unknown): boolean => v !== undefined && v !== null && v !== "" && v !== false;

/** What Codex ignores in this skill that keeps it in check, as the end of "Codex ignores ...", or null. */
function codexDrops(d: Data): string | null {
  if (on(d["disable-model-invocation"])) return "disable-model-invocation, so it could start this skill by itself";
  if (typeof d["context"] === "string" && d["context"].trim() === "fork") return "context: fork, so the skill would run in the main conversation";
  if (set(d["hooks"])) return "hooks, so whatever they check wouldn't be checked";
  if (set(d["disallowed-tools"])) return "disallowed-tools, so the skill could use them";
  return null;
}

/** `to` is the folder the skill would be linked at, in the folder of the agent that doesn't have it. */
export async function linkSkill(ctx: LoadContext, rel: string, doc: Doc, holder: string, to: string): Promise<SkillFix> {
  const from = dirOf(rel);
  const claude = /(?:^|\/)\.claude\/skills\/[^/]+$/.test(to);
  const who = claude ? "Claude Code" : "Codex";
  const none = (why: string): SkillFix => ({ note: `No fix to suggest for ${who}: ${why}.` });
  const data = claudeOf(doc).data;
  let also = "";
  if (claude) {
    if ((await codexManual(ctx, doc)) && !on(data["disable-model-invocation"])) return none("Claude Code doesn't read agents/openai.yaml, which keeps Codex from starting this skill by itself, so it could");
    for (const k of ["allowed-tools", "hooks"]) if (set(data[k])) return none(`Claude Code would act on its ${k}, which Codex ignores`);
  } else {
    const refused = await codexRefuses(ctx, rel, doc, holder, to.slice(to.lastIndexOf("/") + 1));
    if (refused) return none(`it wouldn't load there, since ${refused}`);
    const drops = codexDrops(data);
    if (drops && !(on(data["disable-model-invocation"]) && data["context"] !== "fork" && !set(data["hooks"]) && !set(data["disallowed-tools"]) && (await codexManual(ctx, doc)))) return none(`Codex ignores ${drops}`);
    if (set(data["paths"])) also = ". Codex ignores its paths, so there it's offered whatever files you work on";
  }
  for (const f of [to, from]) if (await gitignored(ctx.sandbox, new Set(), join(f, "SKILL.md")) || (await gitignored(ctx.sandbox, new Set(), f))) {
    also += `. Git ignores ${dp(f)}, so this only helps this checkout`;
    break;
  }
  return { fix: `for ${who}, make ${dp(to)} a symlink to ${dp(from)}${also}` };
}
