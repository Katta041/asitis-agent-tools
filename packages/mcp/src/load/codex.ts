// Codex CLI: the AGENTS.md chain from the project root down to the start folder.
//
// Codex AGENTS.md guide (DOC.codexAgentsMd, read 15 November 2026, rechecked 22 December 2026),
// codex-rs agents_md.rs, and runs of Codex CLI 0.179.0 (codex exec, macOS, 31 December 2026; interactive mode
// and Linux weren't run):
// - the project root is the Git root; Codex walks from there down to the working folder
//   and stops there (files below it do not load). Without a Git repository it reads the start folder only;
// - one file per folder: AGENTS.override.md, else AGENTS.md, else a configured fallback name;
// - empty files are skipped; files are joined root first;
// - one project_doc_max_bytes budget (32 KiB) for the whole chain: the file that crosses it is cut
//   and later files are dropped;
// - the project's own .codex/config.toml can change the names and the budget, once the project is trusted. asitis can't
//   see that, so the default is what it counts, and the difference is listed beside it. The same goes for a
//   name that matches only on a disk that ignores case;
// - in a project marked untrusted, no AGENTS.md is sent.
// codex-chain.ts does the walking. Codex has no @imports. ~/.codex/AGENTS.md and memories are user-level and not shown.

import { dp, q } from "../escape.js";
import { redact } from "../redact.js";
import { VENDOR } from "../limits.js";
import { approxTokens, tokensFromBytes } from "../tokens.js";
import { UNOPENED } from "./claude.js";
import { codexRoot, codexSettings, codexWalk, MAX_FALLBACKS, OWN_NAMES, type ChainFile, type CodexRoot } from "./codex-chain.js";
import type { LoadContext } from "./context.js";
import { chainTo, dirOf, docTokens, join, within } from "./files.js";
import { behaviour, DOC } from "./sources.js";
import type { Alternative, LoadPlan, LoadStep, SkippedFile } from "./types.js";

const TOOL = "codex";
const fmt = (x: number): string => x.toLocaleString("en-US");
const TRUST = "once you trust the project";

const docs = (id: string, source: string = DOC.codexAgentsMd): Pick<LoadStep, "basis" | "source"> => behaviour(TOOL, id, "documented", source);
/** For what only the runs showed. */
const ran = (id: string): Pick<LoadStep, "basis" | "source"> => behaviour(TOOL, id, "assumed", DOC.codexSource);

/** A fallback name that looks like a file of secrets or settings, which nobody means to send as instructions. */
const secretName = (rel: string): boolean => /^\.env|settings|^\.npmrc$|^\.netrc$|^id_(?:rsa|dsa|ecdsa|ed25519)|auth\.json$|credentials|secret|\.(?:pem|key|p12|pfx)$/i.test(rel.slice(rel.lastIndexOf("/") + 1));

const shownAs = (f: ChainFile): string => f.doc?.path ?? f.rel;
const isOverride = (rel: string): boolean => rel.endsWith("AGENTS.override.md");

/** Tokens of the part that loads. */
const tokensOf = (f: ChainFile): number => (f.doc ? approxTokens(f.doc.file.buf.subarray(0, f.take).toString("utf8")) : tokensFromBytes(f.take));

/** The first of the names Codex looks for that this file's name matches only by ignoring case. */
const wantOf = (rel: string): string => OWN_NAMES.find((n) => n.toLowerCase() === rel.slice(rel.lastIndexOf("/") + 1).toLowerCase())!;

/** Why Codex doesn't look in a folder at all, for a session started in cwd; null for a folder on its way. */
export function codexOffPath(dir: string, cwd: string, root: CodexRoot): Pick<SkippedFile, "reason" | "basis" | "source"> | null {
  if (within(dir, cwd) && dir !== cwd) return { reason: cwd ? `below the start folder (${cwd}); Codex stops at the folder it starts in` : "below the start folder; Codex stops at the folder it starts in", ...docs("below-cwd") };
  if (!within(cwd, dir)) return { reason: `in ${dir || "the project root"}, which is not on the path from the project root to the start folder`, ...docs("below-cwd") };
  if (within(dir, root.top)) return null;
  if (root.how === "none" || root.how === "unseen") return { reason: "above the start folder; without a Git repository Codex reads only the start folder's file", ...docs("no-git") };
  return { reason: `above ${root.top}, the Git root where Codex starts its walk`, ...docs("git-root") };
}

/** What a trusted project's config does to a file that loads anyway, or "" for nothing. */
function changed(was: ChainFile, now: ChainFile | undefined): string {
  if (now?.take === was.take) return "";
  if (!now?.take) return "isn't read";
  return now.take === now.bytes ? "loads whole" : `is cut after ${fmt(now.take)} bytes`;
}

export async function planCodex(ctx: LoadContext, cwd: string): Promise<LoadPlan> {
  const { files } = ctx;
  const steps: LoadStep[] = [];
  const skipped: SkippedFile[] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  const cap = VENDOR.codexAgentsMdBytes;
  const root = await codexRoot(files, cwd);
  const { top } = root;
  const dirs = chainTo(cwd).filter((d) => within(d, top));
  const cfg = await codexSettings(files, dirs);
  const base = await codexWalk(files, dirs, { names: OWN_NAMES, max: cap, anyCase: false });

  if (root.how === "none") notes.push("There's no Git repository here, so Codex reads only the start folder's file.");
  if (root.how === "unseen") notes.push("There's no .git here, and asitis can't look above this folder. If it's part of a Git repository, Codex also reads the files on the way down from that repository's root; if not, only the start folder's file.");
  if (root.how === "above") notes.push("This folder is part of a bigger Git repository. Codex starts at that repository's root, and asitis read only this folder. Pass --root <repository root> so the files above it count.");

  const inChain = new Set<string>();
  for (const f of base) {
    const { dir: d, left } = f;
    const used = cap - left;
    const shown = shownAs(f);
    inChain.add(f.rel);
    if (isOverride(f.rel) && (await files.hasFile(d, "AGENTS.md"))) {
      const beside = join(d, "AGENTS.md");
      inChain.add(beside);
      // Codex passes over a dead link, and asitis doesn't say whether a file outside the root is there.
      if (f.state === "link") steps.push({ path: beside, kind: "file", trigger: "setting", when: `only if the file that ${f.rel} links to isn't there`, tokens: 0, scope: d, counted: false, ...ran("link-unopened") });
      else skipped.push({ path: beside, reason: "Codex reads AGENTS.override.md in this folder instead", ...docs("override") });
    }
    if (f.state === "link") {
      const why = `a link to ${f.to}. Codex loads it, but ${UNOPENED}`;
      steps.push({ path: f.rel, kind: "missing", trigger: "launch", when: "at launch", tokens: 0, scope: d, counted: false, ...ran("link-unopened"), note: why });
      warnings.push(`${dp(f.rel)} is ${why}. Its size still comes out of the ${fmt(cap)}-byte (32 KiB) budget`);
      continue;
    }
    if (f.state === "unread") {
      skipped.push({ path: shown, reason: "asitis could not read this file. If Codex can't either, it leaves out the other AGENTS.md files too", basis: "documented", source: DOC.codexAgentsMd });
      continue;
    }
    if (f.state === "empty") {
      skipped.push({ path: shown, reason: f.doc?.text.trim() ? `its first ${fmt(left)} bytes are blank, and Codex skips it then` : "empty; Codex skips empty files", ...docs("empty") });
      continue;
    }
    if (f.state === "dropped") {
      skipped.push({ path: shown, reason: `dropped: the files above it already use ${fmt(used)} of the ${fmt(cap)}-byte (32 KiB) budget`, ...docs("chain-budget", DOC.codexSource) });
      continue;
    }
    const over = f.bytes > left;
    const label = isOverride(f.rel) ? `${d === "" ? "root " : ""}AGENTS.override.md, read instead of AGENTS.md` : d === "" ? "root AGENTS.md" : `AGENTS.md for ${d}`;
    steps.push({
      path: shown,
      kind: "file",
      trigger: "launch",
      when: "at launch",
      tokens: tokensOf(f),
      ...(over ? { cut: { at: left, unit: "bytes" as const, reason: used ? `the files above it use ${fmt(used)} of the ${fmt(cap)}-byte (32 KiB) budget Codex shares across the chain` : `Codex reads at most ${fmt(cap)} bytes (32 KiB, project_doc_max_bytes) of AGENTS.md in total`, tokensWhole: f.doc ? docTokens(f.doc) : tokensFromBytes(f.bytes) } } : {}),
      scope: d,
      counted: true,
      ...(d === top ? docs(root.how === "none" || root.how === "unseen" ? "no-git" : "git-root") : docs("chain")),
      note: over ? `${label}, first ${used ? fmt(left) + " bytes" : "32 KiB"}` : label,
    });
    if (over) {
      warnings.push(d === "" && f.rel === "AGENTS.md"
        ? `AGENTS.md is ${fmt(f.bytes)} bytes; Codex reads only the first ${fmt(cap)} bytes (32 KiB), a budget shared with any nested AGENTS.md it loads`
        : `${shown} is cut after ${fmt(left)} bytes: the AGENTS.md files above it use ${fmt(used)} of Codex's ${fmt(cap)}-byte (32 KiB) budget`);
    }
  }
  if (root.how === "unseen") {
    for (const f of await codexWalk(files, chainTo(cwd).filter((d) => !within(d, top)), { names: OWN_NAMES, max: cap, anyCase: false })) {
      if (f.state !== "loads") continue;
      inChain.add(f.rel);
      steps.push({ path: shownAs(f), kind: "file", trigger: "setting", when: "only if this folder is part of a Git repository; asitis can't look above it", tokens: tokensOf(f), scope: f.dir, counted: false, ...docs("git-root") });
    }
  }

  // On a disk that ignores case, agents.md is AGENTS.md. An ordinary docs/agents.md loads there too.
  const anyCase = await codexWalk(files, dirs, { names: OWN_NAMES, max: cap, anyCase: true });
  for (const f of anyCase) {
    if (f.variant) {
      const want = wantOf(f.rel);
      const over = f.bytes > f.left;
      if (f.state === "dropped" || f.state === "empty") {
        skipped.push({ path: shownAs(f), reason: f.state === "empty" ? "empty; Codex skips empty files" : `dropped: the files above it already use ${fmt(cap - f.left)} of the ${fmt(cap)}-byte (32 KiB) budget`, ...docs(f.state === "empty" ? "empty" : "chain-budget") });
        continue;
      }
      const instead = base.find((b) => b.dir === f.dir);
      steps.push({
        path: shownAs(f),
        kind: "file",
        trigger: "launch",
        when: "at launch, on a Mac or Windows disk",
        tokens: tokensOf(f),
        ...(over && f.state === "loads" ? { cut: { at: f.left, unit: "bytes" as const, reason: `${fmt(f.left)} bytes are left of the ${fmt(cap)}-byte (32 KiB) budget Codex shares across the chain`, tokensWhole: f.doc ? docTokens(f.doc) : tokensFromBytes(f.bytes) } } : {}),
        scope: f.dir,
        counted: false,
        ...ran("name-case"),
        note: `only on a Mac or Windows disk; on Linux the name has to be ${want}`,
      });
      warnings.push(`On a Mac or Windows disk Codex takes ${dp(f.rel)} for ${want} and sends it as instructions${instead ? `, instead of ${dp(instead.rel)}` : ""}; on Linux it doesn't. If it's meant as instructions, rename it to ${want}. If it's an ordinary page, another name keeps it out`);
    } else {
      const was = base.find((b) => b.rel === f.rel);
      if (was?.state === "loads" && was.take !== f.take) warnings.push(`On a Mac or Windows disk ${dp(f.rel)} ${changed(was, f)}, because ${anyCase.filter((x) => x.variant).map((x) => dp(x.rel)).join(", ")} there uses part of the ${fmt(cap)}-byte (32 KiB) budget`);
    }
  }

  // What the project's own config.toml changes once the project is trusted.
  const alternatives: Alternative[] = [];
  // A link asitis doesn't open loads too; its size isn't known, so its bytes are null.
  const inAlt = (f: ChainFile): boolean => f.take > 0 || f.state === "link";
  const key = (w: readonly ChainFile[]): string => JSON.stringify(w.filter(inAlt).map((f) => [f.rel, f.state === "link" ? null : f.take]));
  const alternative = (when: Alternative["if"], w: readonly ChainFile[], max: number, always = false): void => {
    if (always || key(w) !== key(base)) alternatives.push({ if: when, maxBytes: max, files: w.filter(inAlt).map((f) => ({ path: f.rel, bytes: f.state === "link" ? null : f.take })) });
  };
  alternative(["ignore-case"], anyCase, cap);
  const max = cfg.max ?? cap;
  if (cfg.wrong) {
    warnings.push(`${dp(cfg.wrong.rel)} gives ${cfg.wrong.key} a value of the wrong type. ${TRUST[0]!.toUpperCase()}${TRUST.slice(1)}, Codex stops with an error instead of starting`);
  } else if (cfg.names.length || cfg.max !== undefined) {
    const names = [...OWN_NAMES, ...cfg.names];
    const now = await codexWalk(files, dirs, { names, max, anyCase: false });
    const nowAny = await codexWalk(files, dirs, { names, max, anyCase: true });
    alternative(["trusted"], now, max);
    // Listed whenever the disk matters at all, so that a missing entry always means "as without it".
    if (key(nowAny) !== key(now) || key(anyCase) !== key(base)) alternative(["trusted", "ignore-case"], nowAny, max, true);
    const named = `${dp(cfg.namesFrom ?? "")} names it in project_doc_fallback_filenames`;
    // Everything that loads only then. A file in just one of the two walks loads on just that kind of disk.
    for (const f of [...nowAny, ...now.filter((x) => !nowAny.some((y) => y.rel === x.rel))]) {
      if (steps.some((s) => s.path === shownAs(f))) continue;
      const loads = f.state === "loads" || f.state === "link";
      if (!f.fallback && !loads) continue;
      inChain.add(f.rel);
      if (!loads) {
        skipped.push({ path: shownAs(f), reason: `${named}, but ${f.state === "empty" ? "it's empty, and Codex skips empty files" : f.state === "unread" ? "asitis could not read it" : `the files above it use up the ${fmt(max)} bytes Codex reads`}`, ...ran("project-config") });
        continue;
      }
      if (f.fallback && secretName(f.rel)) warnings.push(`${dp(cfg.namesFrom ?? "")} names ${dp(f.rel.slice(f.rel.lastIndexOf("/") + 1))} in project_doc_fallback_filenames, so Codex sends that file to the model as instructions ${TRUST}. It looks like a secrets or settings file, and asitis doesn't open it. Take the name out of the list`);
      const at = skipped.findIndex((s) => s.path === shownAs(f));
      if (at >= 0) skipped.splice(at, 1); // dropped by default, and in with the project's own limit
      const disk = f.variant ? ", and only on a Mac or Windows disk, which ignores case" : nowAny.some((x) => x.rel === f.rel) ? "" : `, and only on Linux; a Mac or Windows disk takes ${dp(nowAny.find((x) => x.dir === f.dir)?.rel ?? "")} first`;
      steps.push({
        path: shownAs(f),
        kind: "file",
        trigger: "setting",
        when: `only ${TRUST} in Codex, since ${f.fallback ? named : `${dp(cfg.maxFrom ?? cfg.namesFrom!)} sets project_doc_max_bytes to ${fmt(max)}`}${disk}`,
        tokens: tokensOf(f),
        ...(f.state === "loads" && f.bytes > f.left ? { cut: { at: f.left, unit: "bytes" as const, reason: `${fmt(f.left)} bytes are left of the ${fmt(max)} Codex reads in all`, tokensWhole: f.doc ? docTokens(f.doc) : tokensFromBytes(f.bytes) } } : {}),
        scope: f.dir,
        counted: false,
        ...ran("project-config"),
        ...(f.state === "link" ? { note: `a link to ${f.to}, which asitis doesn't open` } : f.doc ? {} : { note: secretName(f.rel) ? "WARNING: a secrets or settings file is sent as instructions; estimated from size, not read" : "estimated from file size, not read" }),
      });
    }
    // A named file beside one Codex takes first.
    for (const f of now) for (const n of cfg.names) {
      const rel = join(f.dir, n);
      if (rel === f.rel || inChain.has(rel) || !(await files.hasFile(f.dir, n))) continue;
      inChain.add(rel);
      skipped.push({ path: rel, reason: `${dp(cfg.namesFrom!)} names it in project_doc_fallback_filenames, but Codex takes one file per folder, and here that's ${dp(f.rel)}`, ...ran("project-config") });
    }
    const changes: string[] = [];
    for (const f of base) {
      const how = f.state === "loads" || f.state === "dropped" ? changed(f, now.find((x) => x.rel === f.rel)) : "";
      if (!how) continue;
      changes.push(`${dp(f.rel)} ${how}`);
      const step = steps.find((x) => x.counted && x.path === shownAs(f));
      if (step) step.trusted = `${TRUST}, ${dp(cfg.maxFrom ?? cfg.namesFrom!)} changes that: it ${how}`;
    }
    if (changes.length) warnings.push(`${cfg.max !== undefined ? `${dp(cfg.maxFrom!)} sets project_doc_max_bytes to ${fmt(max)}` : `${dp(cfg.namesFrom!)} adds files that share the budget`}, which counts only ${TRUST} in Codex. Then ${changes.slice(0, 3).join(", ")}${changes.length > 3 ? ` and ${changes.length - 3} more files change` : ""}`);
  }
  if (cfg.useless.length) warnings.push(`${dp(cfg.namesFrom!)} names ${cfg.useless.slice(0, 3).map((x) => q(redact(x), 120)).join(", ")}${cfg.useless.length > 3 ? ` and ${fmt(cfg.useless.length - 3)} more` : ""} in project_doc_fallback_filenames. Codex looks for plain file names only, so a name with a folder in it never loads`);
  if (cfg.more) notes.push(`${dp(cfg.namesFrom!)} lists more fallback names than asitis checks: the first ${MAX_FALLBACKS} count here, ${fmt(cfg.more)} don't.`);
  if (cfg.unread.length) notes.push(`asitis couldn't read ${cfg.unread.slice(0, 3).map(dp).join(", ")}${cfg.unread.length > 3 ? ` and ${cfg.unread.length - 3} more` : ""}. ${TRUST[0]!.toUpperCase()}${TRUST.slice(1)}, project_doc_fallback_filenames and project_doc_max_bytes in there change what Codex loads.`);
  for (const s of cfg.sends.slice(0, 4)) notes.push(`${dp(s.rel)} sets ${s.key}, which Codex also sends ${TRUST}. asitis doesn't show or count it.`);

  // Files Codex does not read from this folder.
  const seenSkip = new Set(skipped.map((s) => s.path));
  for (const rel of ctx.names ?? ctx.docs.map((d) => d.file.rel)) {
    const name = rel.slice(rel.lastIndexOf("/") + 1);
    if (name !== "AGENTS.md" && name !== "AGENTS.override.md" && name !== "AGENTS.local.md") continue;
    if (inChain.has(rel) || seenSkip.has(rel)) continue;
    const dir = dirOf(rel);
    if (name === "AGENTS.local.md") skipped.push({ path: rel, reason: "Codex does not read AGENTS.local.md", ...docs("local-name") });
    else if (dir === ".claude" || dir.endsWith("/.claude")) skipped.push({ path: rel, reason: "Codex reads AGENTS.md in each folder, not .claude/AGENTS.md", ...docs("local-name") });
    else {
      const off = codexOffPath(dir, cwd, root);
      if (off) skipped.push({ path: rel, ...off });
    }
  }
  notes.push("Your own ~/.codex isn't read. AGENTS.md there loads first, outside the 32 KiB, and config.toml there can change the limit and add file names.");
  notes.push("If you marked this project untrusted in Codex, it sends no AGENTS.md from here at all; skills still list.");
  notes.push("Codex 0.165 and later can import other agents' memories into its own; those are user-level files and not shown.");
  return { tool: TOOL, cwd, steps, skipped, warnings, notes, ...(alternatives.length ? { alternatives } : {}), ...(cfg.unread.length ? { configUnread: cfg.unread[0]! } : {}) };
}
