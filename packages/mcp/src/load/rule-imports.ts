// What ordinary .claude/rules files bring in with their imports, for lint. asitis loads works it out per session.
//
// Claude Code 2.1.357 (30 December 2026): an AGENTS.md that a rule imports loads although a CLAUDE.md switches
// the fallback off. The imports of a rule in the root's .claude/rules load when the session starts, those of a
// rule further down once Claude works in that folder. A rule's paths hold back its own text and not its imports.

import type { Deadline } from "../discover.js";
import type { Doc } from "../doc.js";
import { VENDOR } from "../limits.js";
import type { Sandbox } from "../paths.js";
import { chainTo, expandImports, join, nothingToLoad, rulePatterns, scopeOf, type FileIndex } from "./files.js";

/** Files looked at per .claude/rules folder beyond the ones lint already has, and how deep. */
const MAX_RULES = 200;
const MAX_DEPTH = 6;

export class RuleImports {
  private readonly brought = new Map<string, Promise<Set<string>>>();
  private readonly listed = new Map<string, Promise<string[]>>();
  constructor(
    private readonly files: FileIndex,
    private readonly sandbox: Sandbox,
    private readonly docs: readonly Doc[],
    private readonly deadline: Deadline,
  ) {}

  /** The rules that count for a folder: in a .claude/rules there or above it. */
  async rulesFor(dir: string): Promise<string[]> {
    const chain = chainTo(dir);
    const out = new Set(this.docs.filter((d) => !d.file.root.extra && isRule(d.file.rel) && chain.includes(scopeOf(d.file.rel))).map((d) => d.file.rel));
    // On disk too: lint may have been given only some files, and leaves out a second path to a file it has.
    for (const d of chain) {
      let l = this.listed.get(d);
      if (!l) this.listed.set(d, (l = this.look(join(d, ".claude/rules"))));
      for (const r of await l) out.add(r);
    }
    return [...out];
  }

  /** Whether one of these rules brings the file in. */
  async bring(rules: readonly string[], file: Doc): Promise<boolean> {
    for (const r of rules) {
      if (this.deadline.expired) return false;
      let b = this.brought.get(r);
      if (!b) this.brought.set(r, (b = this.expand(r)));
      if ((await b).has(file.file.real)) return true;
    }
    return false;
  }

  private async expand(rel: string): Promise<Set<string>> {
    const d = await this.files.doc(rel);
    const out = new Set<string>();
    if (!d || nothingToLoad(d) || d.file.buf.length > VENDOR.claudeMaxFileBytes) return out;
    if (!rulePatterns(d).length) out.add(d.file.real);
    for (const h of await expandImports(this.sandbox, d, new Set([d.file.real]), 1, this.deadline)) if (h.doc) out.add(h.doc.file.real);
    return out;
  }

  private async look(top: string): Promise<string[]> {
    const out: string[] = [];
    let level = [top];
    for (let depth = 0; depth < MAX_DEPTH && level.length; depth++) {
      const next: string[] = [];
      for (const dir of level) for (const [name, type] of (await this.files.list(dir)) ?? []) {
        if (out.length + next.length >= MAX_RULES) return out;
        const rel = join(dir, name);
        if (type === "dir" || (type === "symlink" && !name.endsWith(".md") && (await this.files.isDir(rel)))) next.push(rel);
        else if (name.endsWith(".md")) out.push(rel);
      }
      level = next;
    }
    return out;
  }
}

const isRule = (rel: string): boolean => /(?:^|\/)\.claude\/rules\/[^\n]+\.md$/.test(rel);
