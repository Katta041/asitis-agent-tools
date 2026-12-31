// Vendor limits and server caps. Each vendor number cites where it comes from so
// it can be re-checked when a vendor changes its docs.

export const VENDOR = {
  /** Claude Code memory docs: "target under 200 lines per CLAUDE.md file". */
  claudeMdTargetLines: 200,
  /** Claude Code memory docs: imports recurse "with a maximum depth of four hops". */
  importMaxHops: 4,
  /** Gemini CLI memport docs (docs/reference/memport.md): default maximum import depth 5. */
  geminiImportMaxDepth: 5,
  /** Claude Code skills docs: "Keep SKILL.md under 500 lines". */
  skillMaxLines: 500,
  /** Claude Code skills docs: description plus when_to_use "truncated at 1,536 characters in the skill listing". */
  skillListingChars: 1536,
  /** Agent Skills spec (agentskills.io): name 1-64 characters. */
  skillNameMax: 64,
  /** Agent Skills spec (agentskills.io): SKILL.md body "< 5000 tokens recommended". */
  skillBodyTokens: 5000,
  /** Agent Skills spec (agentskills.io): description "Must be 1-1024 characters". */
  skillDescriptionMax: 1024,
  /** Claude Code skills docs: compatibility "a string of up to 500 characters". */
  skillCompatibilityMax: 500,
  /**
   * Claude Code memory docs (read 23 December 2026): "the first 200 lines or 25KB of MEMORY.md,
   * whichever comes first". Measured on 2.1.357, 25KB is 25,000 UTF-16 code units, not bytes; the
   * details are in memory-index.ts.
   */
  memoryIndexLines: 200,
  memoryIndexChars: 25_000,
  /**
   * Codex AGENTS.md guide and codex-rs/core/src/agents_md.rs: project_doc_max_bytes, 32 KiB by
   * default, is one budget shared by every AGENTS.md from the project root down to the working
   * folder, filled root first; the file that crosses it is cut and deeper files are dropped.
   */
  codexAgentsMdBytes: 32 * 1024,
  /**
   * A CLAUDE.md, a rule or an import that loads after launch, per file and without its HTML comments. Claude Code
   * memory docs (read 15 November 2026): cut at 40,000 characters on a 200K context window, 150,000 to 200,000 on 1M,
   * from v2.1.309. Run with 2.1.357 on 31 December 2026: 40,000 on Haiku 4.5, Sonnet 4.5 and 4.6, Opus 4.5 and 4.6;
   * 150,000 on Sonnet 5, Opus 4.1, 5, 5.5 and 5.6 and Fable 5; 200,000 whole on Sonnet 4.6 with [1m]. What loads at
   * launch isn't cut.
   */
  claudeOnDemandChars: 40_000,
  claudeOnDemandCharsLarge: 150_000,
  /**
   * A subfolder AGENTS.md and what it imports, per file. 99,850 characters arrived whole and of 99,900 the first 2 KB
   * did, on Haiku 4.5 and Opus 5.6 alike (2.1.357). In no doc. The same on all eight versions from 2.1.328.
   */
  claudeSubfolderAgentsChars: 99_800,
  /** Claude Code memory docs, "My CLAUDE.md is too large": "Claude Code skips a file over 4 MiB". */
  claudeMaxFileBytes: 4 * 1024 * 1024,
  /** Cursor rules docs: keep rules under 500 lines. */
  cursorRuleLines: 500,
  /**
   * Windsurf (Devin Desktop) memories docs: rule files limited to 12,000 characters. On 22 December 2026
   * neither https://docs.devin.ai/desktop/devin-local/customizations nor the Devin CLI rules page states a
   * limit, so lint.ts applies it to legacy .windsurf files only.
   */
  windsurfRuleChars: 12000,
} as const;

export const CAPS = {
  /** Largest file any tool will analyse. */
  maxFileBytes: 16 * 1024 * 1024,
  /**
   * Default and hard maximum bytes returned by one read_markdown call. The default page is
   * about 8k tokens, under Claude Code's 10k-token tool-result warning and its 25k-token limit.
   */
  readDefaultBytes: 32 * 1024,
  readMaxBytes: 1024 * 1024,
  /** Frontmatter larger than this is not parsed. */
  maxFrontmatterBytes: 64 * 1024,
  /** Directory walk limits for find_steering_files, lint_steering and context_budget. */
  walkMaxDepth: 12,
  walkMaxEntries: 200000,
  walkMaxFiles: 1000,
  /** Files linted in one call when no path is given. */
  lintMaxFiles: 300,
  /** Explicit paths accepted in one lint call. */
  lintMaxPaths: 50,
  /** Findings kept per rule per file, so a hostile file cannot flood the agent's context. */
  maxFindingsPerRule: 50,
  /** Links and imports checked per file. */
  maxLinkChecks: 2000,
  /** Longest link target or import token considered. */
  maxTargetChars: 2048,
  /** Longest path argument accepted. */
  maxPathChars: 4096,
  /** Wall-clock budget for one tool call. */
  callBudgetMs: 20000,
  /** Headings found by outline, and headings listed per outline call (a page). */
  maxHeadings: 5000,
  outlinePage: 400,
  /** Files listed per load group by find_steering_files, and per list by context_budget; totals still count every file. */
  listMaxFiles: 60,
  /** Tool calls that run at once; more wait in a queue of at most maxQueued, then are refused. */
  maxConcurrentCalls: 4,
  maxQueuedCalls: 32,
  /** Findings listed in the asitis://findings resource, and the most characters any resource returns. Clients attach resources to the context whole, so they stay small. */
  resourceMaxFindings: 40,
  resourceMaxChars: 12000,
} as const;
