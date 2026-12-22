// REVIEW.md checks and the Kiro steering size check (23 December 2026). Runs on every project lint
// and reads only markdown: REVIEW.md files, the files the root REVIEW.md includes, and the size of
// an included SKILL.md (a stat, not a read).
//
// Code Review docs, read 23 December 2026 (https://code.claude.com/docs/en/code-review-customize):
// - "To include a file, add a line to the root REVIEW.md with only @ and the file name on it." Files
//   go beside REVIEW.md; "a path into a subdirectory such as @docs/review-rules.md isn't included";
//   "match the file name exactly, including case, and use a name without spaces"; "An @ line in an
//   included file or in a subdirectory REVIEW.md stays as plain text".
// - "include at most eight different files, and keep REVIEW.md and the files it includes under
//   150,000 bytes combined. A file that would reach the byte limit is skipped whole".
// - "keep Markdown links at 64 or fewer across REVIEW.md and the files it includes. Links to http,
//   https, or mailto addresses and to # anchors don't count, and neither do links in a skill file.
//   Past that limit, the review skips your whole root REVIEW.md". The troubleshooting page says a
//   subfolder REVIEW.md with too many links is skipped the same way.
// - Skill includes: ".claude/skills/<folder>/SKILL.md", a regular file (no symlink on the path),
//   "30,000 bytes or less, frontmatter included", "at most eight skill lines. If you repeat a line,
//   it counts again", out of code fences and unclosed HTML comment, pre, script, style or textarea
//   blocks. A skill path that matches no file "is skipped and counted".
// - "If a REVIEW.md is in or below a subdirectory named in this list, Code Review skips it" (the list
//   is REVIEW_SKIP_DIRS in kinds.ts). Subfolder files only apply on a protected branch.
// Claude Code changelog: /code-review follows the root REVIEW.md from 2.1.333, subfolder files from
// 2.1.334. GitHub's custom instructions support page lists REVIEW.md for Copilot code review.
//
// Kiro steering docs (updated 21 December 2026, https://kiro.dev/docs/steering/): Kiro IDE and Kiro
// for VS Code "warn you when one always-included file you wrote is over 40,000 characters, or when
// your always-included files together are over 100,000 characters", "Only steering files you write
// count", and "a V3 session warns about the same limits". No frontmatter means inclusion: always.

import path from "node:path";
import { analyse, type Doc } from "../doc.js";
import { dp, q } from "../escape.js";
import { reviewSkipDir } from "../kinds.js";
import type { Issue } from "../lint.js";
import type { CheckContext, ProjectCheck } from "../project.js";

/** Code Review limits (docs above). */
export const REVIEW_LIMITS = { links: 64, includes: 8, bytes: 150_000, skillBytes: 30_000 } as const;
/** Kiro size warnings (docs above), in characters. */
export const KIRO_LIMITS = { file: 40_000, total: 100_000 } as const;

const fmt = (x: number): string => x.toLocaleString("en-US");
// Canary, 23 December 2026, Claude Code 2.1.355, claude -p "/code-review" on a commit ahead of origin/main:
// a root REVIEW.md with a good @review-extra.md applied both files (3 of 3 runs) and one with no @ line
// applied (1 of 1), but with @docs/review-extra.md (0 of 3) or @missing.md (0 of 2) none of REVIEW.md applied.
const LOCAL_DROP = ". In our runs of local /code-review (Claude Code 2.1.355) a line like this made it skip the whole REVIEW.md";
const SKILL_LINE = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/;
/** A bare @ line. The name must look like a file (a dot in its last part), so "@alice" or "@org/team" lines are left alone. */
const AT_LINE = /^@(\S(?:.*\S)?)\s*$/;
const looksLikeFile = (name: string): boolean => /\.[A-Za-z0-9]+$/.test(name.slice(name.lastIndexOf("/") + 1));

export const REVIEW_MD_CHECK: ProjectCheck = {
  id: "review-md",
  ready: true,
  run: async (ctx) => {
    const own = ctx.docs.filter((d) => d.file.root === ctx.sandbox.primary);
    await checkRoot(ctx, own);
    const live = own.filter((d) => d.kind.kind === "review-md");
    for (const d of live) if (d.file.rel !== "REVIEW.md") checkSubfolder(ctx, d, live);
    await checkNotRoot(ctx, own);
    // Code Review's REVIEW.md has no frontmatter. A repo whose REVIEW.md files carry some (modular's
    // agent_approval) feeds them to a reviewer of its own, which may well read test folders.
    checkSkippedDirs(ctx, own, live.length > 0 && !live.some((d) => d.frontmatter.present));
    checkKiroSize(ctx, own);
  },
};

// ---------------------------------------------------------------------------------------------
// Lines Code Review reads as text: outside code fences, HTML comments and raw HTML blocks.

/** Per line: true when the line is inside a fence, an unclosed HTML comment or a pre, script, style or textarea block. */
export function hiddenLines(doc: Doc): boolean[] {
  const out: boolean[] = [];
  let comment = false;
  let raw: string | null = null;
  // One sticky pass per line: every match moves the position forward, so a line costs O(its length).
  const open = /<!--|<(pre|script|style|textarea)\b/gi;
  for (let i = 0; i < doc.lines.count; i++) {
    // Lower case, with code spans blanked out, so `<style>` written in a sentence opens nothing.
    const text = doc.lines.line(i).toLowerCase().replace(/`[^`]*`/g, (m) => " ".repeat(m.length));
    out.push(doc.fence[i] === 1 || comment || raw !== null || (doc.frontmatter.present && i <= doc.frontmatter.endLine));
    let p = 0;
    while (p < text.length) {
      if (comment || raw !== null) {
        const close = comment ? "-->" : `</${raw}`;
        const e = text.indexOf(close, p);
        if (e < 0) break;
        p = e + close.length;
        comment = false;
        raw = null;
        continue;
      }
      open.lastIndex = p;
      const m = open.exec(text);
      if (!m) break;
      if (m[1]) raw = m[1];
      else comment = true;
      p = m.index + m[0].length;
    }
    if (doc.fence[i] === 1) {
      comment = false;
      raw = null;
    }
  }
  return out;
}

/** Relative Markdown links on one line (not images, not http, https or mailto, not # anchors, not in code spans). */
export function relativeLinks(line: string): number {
  const text = line.replace(/`[^`]*`/g, "");
  let n = 0;
  // Each "](" is a link end. The "[" that opens it is the nearest one before it, looked for at most
  // 500 characters back, so the scan stays linear; a "!" before that "[" makes it an image.
  for (let at = text.indexOf("]("); at >= 0; at = text.indexOf("](", at + 2)) {
    const from = Math.max(0, at - 500);
    let opener = at - 1;
    while (opener >= from && text[opener] !== "[") opener--;
    if (opener < from) continue;
    if (opener > 0 && text[opener - 1] === "!") continue;
    let p = at + 2;
    while (p < text.length && (text[p] === " " || text[p] === "<")) p++;
    let e = p;
    while (e < text.length && e - p < 2048 && !/[\s)>]/.test(text[e]!)) e++;
    if (counts(text.slice(p, e))) n++;
  }
  const def = /^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)/.exec(text);
  if (def && counts(def[1]!)) n++;
  return n;
}
const counts = (target: string): boolean => target !== "" && !/^(?:https?:|mailto:|#)/i.test(target);

function linksIn(doc: Doc, hidden: boolean[]): Array<{ line: number; n: number }> {
  const out: Array<{ line: number; n: number }> = [];
  for (let i = 0; i < doc.lines.count; i++) {
    if (hidden[i]) continue;
    const n = relativeLinks(doc.lines.line(i));
    if (n) out.push({ line: i + 1, n });
  }
  return out;
}
const sum = (xs: Array<{ n: number }>): number => xs.reduce((a, x) => a + x.n, 0);

// ---------------------------------------------------------------------------------------------
// The root REVIEW.md

async function checkRoot(ctx: CheckContext, own: readonly Doc[]): Promise<void> {
  const root = own.find((d) => d.file.rel === "REVIEW.md");
  if (!root) return;
  const report = (line: number, severity: Issue["severity"], rule: string, message: string): void => ctx.report(root.path, { severity, rule, message, line });
  const hidden = hiddenLines(root);
  let names: Array<{ name: string; type: string }> = [];
  try {
    names = (await ctx.sandbox.listDir(".", ctx.sandbox.primary.real)).entries;
  } catch {
    // An unreadable root folder: include names cannot be checked, the rest still can.
  }
  const files = new Set<string>();
  // Names on bare @ lines: an @name in a sentence is fine when the file is included on a line of its own too.
  const bare = new Set<string>();
  for (let i = 0; i < root.lines.count; i++) {
    const m = hidden[i] ? null : AT_LINE.exec(root.lines.line(i));
    if (m) bare.add(m[1]!);
  }
  let count = 0;
  let bytes = root.file.buf.length;
  if (bytes >= REVIEW_LIMITS.bytes) report(1, "warning", "review-md-size", `REVIEW.md is ${fmt(bytes)} bytes. Code Review keeps REVIEW.md and its includes under ${fmt(REVIEW_LIMITS.bytes)} bytes combined, so shorten it`);
  const linkParts: Array<{ file: string; n: number; line: number }> = [{ file: "REVIEW.md", n: sum(linksIn(root, hidden)), line: 1 }];

  for (let i = 0; i < root.lines.count; i++) {
    if (hidden[i]) continue;
    const raw = root.lines.line(i);
    const m = AT_LINE.exec(raw);
    const line = i + 1;
    if (!m) {
      // An @file.md inside a sentence stays text: Code Review only includes a line that is just @ and the name.
      const inline = /(?:^|\s)@([\w.-]+\.md)\b/.exec(raw);
      if (inline && !bare.has(inline[1]!) && names.some((e) => e.name === inline[1])) {
        report(line, "warning", "review-md-include", `${q(`@${inline[1]}`, 80)} is inside a sentence, so Code Review leaves it as text and doesn't include ${dp(inline[1]!)}. Put @${inline[1]} on a line of its own`);
      }
      continue;
    }
    const name = m[1]!;
    if (!looksLikeFile(name) || name === "REVIEW.md") continue;
    if (/\s/.test(name)) {
      report(line, "warning", "review-md-include", `${q(`@${name}`, 80)} has a space in the name, so Code Review leaves the line as text. Rename the file without spaces`);
      continue;
    }
    const skill = SKILL_LINE.exec(name);
    if (skill) {
      count++;
      if (count > REVIEW_LIMITS.includes) {
        report(line, "warning", "review-md-include", `This is include number ${count}; Code Review takes at most ${REVIEW_LIMITS.includes} (a repeated skill line counts again), so it skips this one. Merge files or drop an include`);
        continue;
      }
      const probe = await ctx.sandbox.probe(name, ctx.sandbox.primary.real).catch(() => null);
      if (probe?.state !== "ok" || probe.rel !== name) {
        const why = probe?.state === "ok" ? "goes through a symlink" : "matches no file";
        report(line, "warning", "review-md-include", `${q(`@${name}`, 80)} ${why}, so Code Review skips it. ${probe?.state === "ok" ? "Replace the link with a copy of the skill" : "Fix the folder name, which must be directly under .claude/skills/"}`);
        continue;
      }
      if ((probe.size ?? 0) > REVIEW_LIMITS.skillBytes) {
        report(line, "warning", "review-md-include", `${dp(name)} is ${fmt(probe.size!)} bytes; Code Review includes a skill only up to ${fmt(REVIEW_LIMITS.skillBytes)} bytes, frontmatter included, so it skips it. Copy the parts reviews need into a file beside REVIEW.md and include that`);
        continue;
      }
      if (bytes + probe.size! >= REVIEW_LIMITS.bytes) {
        report(line, "warning", "review-md-size", `Including ${dp(name)} (${fmt(probe.size!)} bytes) takes REVIEW.md and its includes to ${fmt(bytes + probe.size!)} bytes, past Code Review's ${fmt(REVIEW_LIMITS.bytes)}, so it skips this file whole`);
        continue;
      }
      bytes += probe.size!;
      continue;
    }
    if (name.includes("/")) {
      report(line, "warning", "review-md-include", `${q(`@${name}`, 80)} points into a folder; Code Review only includes files beside REVIEW.md (or a .claude/skills/<folder>/SKILL.md), so this line stays as text${LOCAL_DROP}. Move the file to the repository root`);
      continue;
    }
    const exact = names.find((e) => e.name === name);
    if (!exact) {
      const other = names.find((e) => e.name.toLowerCase() === name.toLowerCase());
      report(line, "warning", "review-md-include", other
        ? `${q(`@${name}`, 80)} doesn't match the case of ${dp(other.name)}; Code Review needs the exact name, so the line stays as text. Write @${other.name}`
        : `${q(`@${name}`, 80)} names no file beside REVIEW.md, so Code Review leaves the line as text and the check run doesn't mention it${LOCAL_DROP}. Fix the name or add the file at the repository root`);
      continue;
    }
    if (files.has(name)) continue;
    files.add(name);
    count++;
    if (count > REVIEW_LIMITS.includes) {
      report(line, "warning", "review-md-include", `This is include number ${count}; Code Review takes at most ${REVIEW_LIMITS.includes} different files, so it skips ${dp(name)}. Merge files or drop an include`);
      continue;
    }
    let inc: Doc | null = null;
    try {
      const f = await ctx.sandbox.open(path.join(ctx.sandbox.primary.real, name));
      inc = analyse(f, name);
    } catch {
      // Not markdown (the server reads only markdown) or unreadable: size by stat only.
    }
    const size = inc ? inc.file.buf.length : ((await ctx.sandbox.probe(name, ctx.sandbox.primary.real).catch(() => null))?.size ?? 0);
    if (bytes + size >= REVIEW_LIMITS.bytes) {
      report(line, "warning", "review-md-size", `Including ${dp(name)} (${fmt(size)} bytes) takes REVIEW.md and its includes to ${fmt(bytes + size)} bytes, past Code Review's ${fmt(REVIEW_LIMITS.bytes)}, so it skips this file whole`);
      continue;
    }
    bytes += size;
    if (inc) {
      const incHidden = hiddenLines(inc);
      linkParts.push({ file: name, n: sum(linksIn(inc, incHidden)), line });
      for (let j = 0; j < inc.lines.count; j++) {
        const at = incHidden[j] ? null : AT_LINE.exec(inc.lines.line(j));
        if (at && looksLikeFile(at[1]!)) {
          report(line, "warning", "review-md-include", `${dp(name)} line ${j + 1} has ${q(`@${at[1]}`, 80)}, but Code Review includes only one level deep, so that line stays as text. List ${dp(at[1]!)} in REVIEW.md itself`);
          break;
        }
      }
    }
  }

  const total = linkParts.reduce((a, x) => a + x.n, 0);
  if (total > REVIEW_LIMITS.links) {
    const parts = linkParts.filter((x) => x.n).map((x) => `${x.n} in ${dp(x.file)}`).join(", ");
    report(1, "error", "review-md-links", `${total} relative Markdown links across REVIEW.md and its includes (${parts}). Past ${REVIEW_LIMITS.links}, Code Review skips the whole root REVIEW.md, so none of it applies. Turn links into plain paths in backticks, or move detail out`);
  }
}

// ---------------------------------------------------------------------------------------------
// Subfolder REVIEW.md files

function checkSubfolder(ctx: CheckContext, d: Doc, live: readonly Doc[]): void {
  const hidden = hiddenLines(d);
  const links = linksIn(d, hidden);
  const n = sum(links);
  if (n > REVIEW_LIMITS.links) {
    ctx.report(d.path, { severity: "error", rule: "review-md-links", message: `${n} relative Markdown links. Past ${REVIEW_LIMITS.links}, Code Review skips this REVIEW.md. Turn links into plain paths in backticks, or move detail out`, line: 1 });
  }
  for (let i = 0; i < d.lines.count; i++) {
    if (hidden[i]) continue;
    const m = AT_LINE.exec(d.lines.line(i));
    if (m && looksLikeFile(m[1]!) && !/\s/.test(m[1]!)) {
      ctx.report(d.path, { severity: "warning", rule: "review-md-include", message: `${q(`@${m[1]}`, 80)} stays as text: Code Review includes files only from the root REVIEW.md. Paste what you need here, or include it from the root REVIEW.md`, line: i + 1 });
      break;
    }
  }
  // Subfolder files on one path are added together for a change there, apart from the root file.
  const dir = path.posix.dirname(d.file.rel);
  const chain = live.filter((o) => o.file.rel !== "REVIEW.md" && (o === d || dir.startsWith(`${path.posix.dirname(o.file.rel)}/`)));
  const bytes = chain.reduce((a, o) => a + o.file.buf.length, 0);
  if (bytes >= REVIEW_LIMITS.bytes && chain.length) {
    ctx.report(d.path, { severity: "warning", rule: "review-md-size", message: `This REVIEW.md and the subfolder REVIEW.md files above it come to ${fmt(bytes)} bytes. Code Review keeps the subfolder files for a pull request within ${fmt(REVIEW_LIMITS.bytes)} bytes, so some are left out; shorten them`, line: 1 });
  }
}

// ---------------------------------------------------------------------------------------------
// .claude/REVIEW.md without a root REVIEW.md

async function checkNotRoot(ctx: CheckContext, own: readonly Doc[]): Promise<void> {
  const dot = own.find((d) => d.file.rel === ".claude/REVIEW.md");
  if (!dot) return;
  const root = own.some((d) => d.file.rel === "REVIEW.md") || (await ctx.sandbox.probe("REVIEW.md", ctx.sandbox.primary.real).catch(() => null))?.state === "ok";
  if (root) return;
  ctx.report(dot.path, {
    severity: "warning",
    rule: "review-md-not-root",
    message: "Code Review reads REVIEW.md from the repository root. This one is in .claude/, so it only adds checks for changes under .claude/, and only on a protected branch. Move it to the root if it is meant for the whole repo",
    line: 1,
  });
}

// ---------------------------------------------------------------------------------------------
// REVIEW.md files in folders Code Review skips

function checkSkippedDirs(ctx: CheckContext, own: readonly Doc[], usesReview: boolean): void {
  if (!usesReview) return;
  const seen = new Set<string>();
  const candidates = [...(ctx.walk?.names ?? []), ...own.map((d) => d.file.rel)];
  for (const rel of candidates) {
    if (seen.has(rel) || !(rel === "REVIEW.md" || rel.endsWith("/REVIEW.md"))) continue;
    seen.add(rel);
    const skip = reviewSkipDir(rel.split("/").slice(0, -1));
    if (!skip) continue;
    const shown = own.find((d) => d.file.rel === rel)?.path ?? ctx.sandbox.display(path.join(ctx.sandbox.primary.real, rel));
    ctx.report(shown, {
      severity: "warning",
      rule: "review-md-skipped-dir",
      message: `Code Review never reads a REVIEW.md in or under a folder named ${q(skip, 60)} (it skips test, example, generated and third-party folders). Put these checks in the root REVIEW.md or in a REVIEW.md in a parent folder Code Review reads`,
      line: 1,
    }, { kind: "markdown" });
  }
}

// ---------------------------------------------------------------------------------------------
// Kiro steering size

function checkKiroSize(ctx: CheckContext, own: readonly Doc[]): void {
  const always = own.filter((d) => d.kind.kind === "kiro-steering" && d.kind.load === "every-session" && d.file.rel.startsWith(".kiro/steering/"));
  if (!always.length) return;
  // Characters as people count them: a surrogate pair (an emoji) is one.
  const chars = (d: Doc): number => d.text.length - (d.text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0);
  let total = 0;
  const sizes = always.map((d) => {
    const n = chars(d);
    total += n;
    return { d, n };
  });
  const off = "Kiro warns about this too; kiroAgent.steering.sizeWarnings (Kiro IDE) or kiroExtension.steering.sizeWarnings (Kiro for VS Code) turns that off";
  for (const { d, n } of sizes) {
    if (n > KIRO_LIMITS.file) {
      ctx.report(d.path, { severity: "warning", rule: "kiro-steering-size", message: `${fmt(n)} characters in an always-included steering file; Kiro flags one over ${fmt(KIRO_LIMITS.file)}, since it goes into every request. Shorten it, or switch it to inclusion: auto with a description. ${off}`, line: 1 });
    }
  }
  if (total > KIRO_LIMITS.total && always.length > 1) {
    const top = [...sizes].sort((a, b) => b.n - a.n)[0]!;
    ctx.report(top.d.path, { severity: "warning", rule: "kiro-steering-size", message: `The ${always.length} always-included steering files in .kiro/steering come to ${fmt(total)} characters; Kiro flags more than ${fmt(KIRO_LIMITS.total)} together. This is the largest (${fmt(top.n)}). Switch some to inclusion: auto or fileMatch. ${off}`, line: 1 });
  }
}
