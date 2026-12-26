// rule-not-enforced after the 0.4.18 review. People paste the suggested rule, so it has to block what
// the sentence says and nothing wider, or there is no suggestion. Every case here was wrong before
// the fix. Patterns were retried with claude -p on Claude Code 2.1.357 (27 December 2026); the
// results are noted in enforce.ts. Fixtures are synthetic.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { survey } from "../src/checks/enforcement.js";
import { Deadline } from "../src/discover.js";
import { bashRuleMatches, findProhibitions, judge, settingsView } from "../src/enforce.js";
import type { Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { loadContext } from "../src/load/context.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { LineIndex } from "../src/text.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

function project(files: Record<string, string>): string {
  const t = tempDir("asitis-enforce-review-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  return t.dir;
}

async function run(files: Record<string, string>): Promise<{ findings: Finding[]; notes: string[] }> {
  const sandbox = await Sandbox.create([project(files)]);
  const p = await lintProject(sandbox, { include: ["config"], deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles });
  return { findings: p.findings().filter((f) => f.ruleId === "rule-not-enforced"), notes: p.notes.filter((n) => n.startsWith("rule-not-enforced")) };
}
const lint = async (files: Record<string, string>): Promise<Finding[]> => (await run(files)).findings;
const text = (line: string, extra: Record<string, string> = {}): Promise<Finding[]> => lint({ "CLAUDE.md": `# Project\n\n${line}\n`, ...extra });
const settings = (o: unknown): Record<string, string> => ({ ".claude/settings.json": JSON.stringify(o, null, 2) });
const deny = (...rules: string[]): Record<string, string> => settings({ permissions: { deny: rules } });
/** Every "Tool(...)" the messages put in double quotes, with JSON escapes undone, as a paste would give. */
const suggested = (fs: readonly Finding[]): string[] => fs.flatMap((f) => [...f.message.matchAll(/"((?:Bash|Edit|Read)\((?:[^"\\]|\\.)*\))"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string));
const posix = process.platform !== "win32";

describe("B1 and S4: the folder a file sits in goes into the rule", () => {
  test("square brackets are escaped, the way Claude Code needs them", async () => {
    const fs = await lint({ "app/[id]/CLAUDE.md": "- Never edit `gen/`.\n", "app/[id]/gen/a.ts": "export {};\n" });
    expect(fs).toHaveLength(1);
    // Printed as a JSON string: two backslashes on the page, one in the rule.
    expect(fs[0]!.message).toContain('"Edit(/app/\\\\[id\\\\]/gen/**)"');
    expect(suggested(fs)).toEqual(["Edit(/app/\\[id\\]/gen/**)"]);
  });

  test("spaces and round brackets stay as they are", async () => {
    expect(suggested(await lint({ "my folder/CLAUDE.md": "- Never edit `gen/`.\n", "my folder/gen/a.ts": "x\n" }))).toEqual(["Edit(/my folder/gen/**)"]);
    expect(suggested(await lint({ "app/(shop)/CLAUDE.md": "- Never edit `gen/`.\n", "app/(shop)/gen/a.ts": "x\n" }))).toEqual(["Edit(/app/(shop)/gen/**)"]);
  });

  test.runIf(posix).each(["c*", "what?", "!neg", 'a"],"allow":["Bash","x', "back\\slash", "{a,b}", "tab\there", "dollar$x", "semi;colon", "q'uote", "hash#tag", "per%cent", "pipe|x", "amp&x", "new\nline"])("a folder called %j gets a finding with no rule", async (dir) => {
    const fs = await lint({ [`${dir}/CLAUDE.md`]: "- Never edit `gen/`.\n", [`${dir}/gen/a.ts`]: "x\n" });
    expect(fs).toHaveLength(1);
    expect(suggested(fs)).toEqual([]);
    expect(fs[0]!.message).toContain("No rule is suggested");
    expect(fs[0]!.message).not.toContain('"allow"');
    expect(fs[0]!.message).not.toMatch(/Edit\(/);
  });

  test("the quoted rule is a valid JSON string that gives back the rule", async () => {
    for (const fs of [await text("Never force push."), await text("Never edit `dist/`."), await lint({ "a[1]/CLAUDE.md": "Never edit `gen/`.\n", "a[1]/gen/x": "x\n" })]) {
      for (const m of fs[0]!.message.matchAll(/"((?:Bash|Edit|Read)\((?:[^"\\]|\\.)*\))"/g)) expect(() => JSON.parse(`["${m[1]}"]`)).not.toThrow();
    }
  });
});

describe("second pass: what I found attacking the fix", () => {
  test("a build folder named from a nested file is anchored there, not matched at any depth", async () => {
    expect(suggested(await lint({ "packages/api/CLAUDE.md": "Do not edit `dist/`.\n" }))).toEqual(["Edit(/packages/api/dist/**)"]);
    expect(suggested(await text("Do not edit `dist/`."))).toEqual(["Edit(/dist/**)"]);
  });

  test("letters from other scripts in a folder name are fine; an emoji, a comma or a colon gets no rule", async () => {
    expect(suggested(await lint({ "caf\u00e9/CLAUDE.md": "Never edit `gen/`.\n", "caf\u00e9/gen/a.ts": "x\n" }))).toEqual(["Edit(/caf\u00e9/gen/**)"]);
    for (const dir of ["a,b", "a=b", "em\u{1F600}oji"]) expect(suggested(await lint({ [`${dir}/CLAUDE.md`]: "Never edit `gen/`.\n", [`${dir}/gen/a.ts`]: "x\n" })), dir).toEqual([]);
  });

  test.each([
    "Never run `git push` on Fridays.",
    "Never run `npm publish` - but `npm pack` is fine.",
    "Do not run `rails db:reset`; it wipes dev data, which is fine locally.",
    "Never edit `schema.prisma` by hand - ok, except for comments.",
    "Agents other than Claude: never push.",
    "Subagents: never force push.",
    "Never run `git push`; only maintainers push.",
    "Never run `npm run build && npm publish`.",
    "Never edit `src/[id]/page.tsx`.",
    "Never read `~/.ssh/config`.",
    "Never edit `.env\"],\"allow\":[\"Bash`.",
    "Never use `sudo` (ask the user to run it).",
  ])("quiet: %s", async (line) => {
    expect(await text(line)).toEqual([]);
  });

  test.each([
    ["Never run `git push origin main --force`.", "Bash(git push origin main --force *)"],
    ["Never run `git push --force-with-lease`.", "Bash(git push --force-with-lease *)"],
    ["Never run `rm -rf node_modules`.", "Bash(rm -rf node_modules *)"],
    ["Never run `git commit -am wip`.", "Bash(git commit -am wip *)"],
    ["Never run `kubectl delete ns prod`.", "Bash(kubectl delete ns prod *)"],
  ])("a longer command is taken as written: %s", async (line, rule) => {
    expect(suggested(await text(line))).toEqual([rule]);
  });

  test("500 wildcard rules that all start like the command: the work is capped and the cut is said", async () => {
    const files: Record<string, string> = {};
    const rules = Array.from({ length: 500 }, (_, i) => `Bash(make ${"*a".repeat(60)}${i} *)`);
    let dir = "";
    for (let d = 0; d < 12; d++) {
      dir = dir ? `${dir}/n${d}` : `n${d}`;
      files[`${dir}/CLAUDE.md`] = Array.from({ length: 200 }, (_, i) => `- Never run \`make ${"a".repeat(60)}${d}x${i}\`.`).join("\n") + "\n";
      files[`${dir}/.claude/settings.json`] = JSON.stringify({ permissions: { deny: rules, ask: rules, allow: rules } });
    }
    const t0 = performance.now();
    const r = await run(files);
    expect(performance.now() - t0).toBeLessThan(15_000);
    expect(r.notes.some((n) => n.includes("limit for this check was reached") && n.includes("not checked"))).toBe(true);
  }, 60_000);
});

describe("B2: a placeholder in the command means no rule", () => {
  test.each([
    "Never run `git push origin <branch> --force`.",
    "Never run `git push {remote} main`.",
    "Never run `npm run <script>`; use `make`.",
    "Never run `git checkout -- <file>`.",
    "Never run `git commit -m ...`.",
    "Never run `kubectl apply -f your-file.yaml`.",
    "Never run `npm install <pkg>`.",
    "Never run `git push origin $BRANCH`.",
    "Never run `docker run [image]`.",
    "Never run `yarn test --scope <name>`.",
  ])("%s", async (line) => {
    expect(await text(line)).toEqual([]);
  });
});

describe("S1: a label or a follow-up that scopes, dates or redirects the rule", () => {
  test.each([
    "Previously: never run `npm test`. Now it's fine.",
    "Old rule (removed) - never use `yarn`.",
    "**Production**: never run `prisma migrate reset`.",
    "CI: never run `npm install`, use `npm ci`.",
    "Windows: never use `chmod`.",
    "Humans: never push to main.",
    "Myth: never force push.",
    "Example: Never run `npm publish`.",
    "Never run `kubectl delete` – on staging it's fine.",
    "Never run `npm publish`. Exception: release branches.",
    "Never run `npm publish`; except on release branches.",
    "Never force push. Unless the branch is yours.",
    "Never run `terraform apply` - only the release bot is allowed to.",
    "Shared across every worktree of this repo \u2014 never `git stash`.",
    "Reviewers \u2014 never force push.",
    "Staging: don't edit `.env`.",
  ])("%s", async (line) => {
    expect(await text(line)).toEqual([]);
  });

  test.each(["Important: never force push.", "**Git**: never force push.", "Safety - never force push.", "Hard rule: never force push.", "CRITICAL: NEVER force push.", "Git safety: never force push."])("a plain label still works: %s", async (line) => {
    expect(await text(line)).toHaveLength(1);
  });

  test("\"yourself; ask me first\" is an ask rule, not a deny", async () => {
    for (const line of ["Never run `terraform apply` yourself; ask me first.", "Never run `terraform apply`. Ask me first.", "Never run `terraform apply` \u2014 ask the user first."]) {
      // The default mode asks, so nothing by default.
      expect(await text(line), line).toEqual([]);
      const fs = await text(line, settings({ permissions: { allow: ["Bash(terraform:*)"] } }));
      expect(fs, line).toHaveLength(1);
      expect(fs[0]!.message).toContain('add "Bash(terraform apply *)" to permissions.ask');
      expect(fs[0]!.message).not.toContain("permissions.deny");
    }
  });

  test("a reason after the rule is still fine", async () => {
    expect(await text("Never run `bun publish` directly \u2014 use the GitHub Actions workflow.")).toHaveLength(1);
    expect(await text("Never use `npx`. It can fetch and run arbitrary packages.")).toHaveLength(1);
  });
});

describe("S2: a rules file with paths applies to part of the repo", () => {
  test("no repo-wide rule from a path-scoped rules file", async () => {
    expect(await lint({ ".claude/rules/legacy.md": '---\npaths: ["legacy/**"]\n---\n\nNever run `npm test`.\n' })).toEqual([]);
    expect(await lint({ ".claude/rules/legacy.md": "---\npaths:\n  - legacy/**\n---\n\nNever force push.\n" })).toEqual([]);
    expect(await lint({ ".claude/rules/all.md": "Never force push.\n" })).toHaveLength(1);
  });
});

describe("S3: every rule can be had", () => {
  const lines = (n: number): string => Array.from({ length: n }, (_, i) => `- Never run \`make target${i}\`.`).join("\n") + "\n";

  test("eight rules: all eight are printed", async () => {
    const fs = await lint({ "CLAUDE.md": lines(8) });
    expect(suggested(fs).sort()).toEqual(Array.from({ length: 8 }, (_, i) => `Bash(make target${i} *)`).sort());
    expect(fs.map((f) => f.message).join(" ")).not.toMatch(/and \d+ more/);
    expect(fs.length).toBeLessThanOrEqual(2);
  });

  test("200 rules: all there, in few findings, each small", async () => {
    const fs = await lint({ "CLAUDE.md": lines(200) });
    expect(new Set(suggested(fs)).size).toBe(200);
    expect(fs.length).toBeLessThanOrEqual(34);
    for (const f of fs) expect(f.message.length).toBeLessThan(1300);
  });
});

describe("S5: patterns that hit unrelated commands", () => {
  test("rm -rf: the flags right after rm, so a file called notes-rfc.txt is not caught", async () => {
    const fs = await text("Never use `rm -rf`.");
    expect(suggested(fs)).toEqual(["Bash(rm -rf *)", "Bash(rm -fr *)"]);
    for (const r of suggested(fs)) expect(bashRuleMatches(r.slice(5, -1), "rm notes-rfc.txt")).toBe(false);
    expect(fs[0]!.message).toContain("the flags after another argument");
  });

  test("a short flag is matched as written, not as a prefix anywhere", async () => {
    const fs = await text("Never use `git commit -a`.");
    expect(suggested(fs)).toEqual(["Bash(git commit -a *)"]);
    expect(bashRuleMatches("git commit -a *", 'git commit --allow-empty -m "fix -alpha ordering"')).toBe(false);
    expect(bashRuleMatches("git commit -a *", "git commit -a")).toBe(true);
    expect(fs[0]!.message).toContain("not the flags in another position");
    expect(suggested(await text("Do not run `docker compose down -v`."))).toEqual(["Bash(docker compose down -v *)"]);
    expect(suggested(await text("Never use `yarn test --scope`."))).toEqual(["Bash(yarn test --scope *)"]);
  });

  test("force push: --force and -f as whole words, --force-with-lease left alone", async () => {
    const fs = await text("Never force push.");
    const rules = suggested(fs);
    expect(rules).toEqual(["Bash(git push *--force)", "Bash(git push *--force *)", "Bash(git push -f *)", "Bash(git push * -f)", "Bash(git push * -f *)"]);
    const hit = (cmd: string): boolean => rules.some((r) => bashRuleMatches(r.slice(5, -1), cmd));
    for (const c of ["git push --force", "git push -f", "git push origin main --force", "git push --force origin main", "git push origin main -f", "git push -f origin main", "git push -u -f origin main"]) expect(hit(c), c).toBe(true);
    for (const c of ["git push --force-with-lease", "git push origin bug-fix", "git push origin main", "git push origin -feature"]) expect(hit(c), c).toBe(false);
    expect(fs[0]!.message).toContain("--force-with-lease still runs");
  });

  test("--no-verify says what else it refuses", async () => {
    expect((await text("Never skip hooks with `--no-verify`."))[0]!.message).toContain("a commit whose message contains --no-verify");
  });
});

describe("S8: the sandbox auto-allow takes the prompt away", () => {
  const SB = settings({ sandbox: { enabled: true, autoAllowBashIfSandboxed: true } });

  test("never push without asking is reported, with the ask rule", async () => {
    const fs = await text("Never run `git push` without asking.", SB);
    expect(fs).toHaveLength(1);
    expect(fs[0]!.severity).toBe("warning");
    expect(fs[0]!.message).toContain("sandbox.autoAllowBashIfSandboxed in .claude/settings.json");
    expect(fs[0]!.message).toContain('add "Bash(git push *)" to permissions.ask');
  });

  test("a flat never about a command is a warning too; an edit rule is untouched", async () => {
    expect((await text("Never force push.", SB))[0]!.severity).toBe("warning");
    expect((await text("Never edit `dist/`.", SB))[0]!.severity).toBe("note");
  });

  test("off unless both keys are true", async () => {
    for (const sb of [{ enabled: true }, { enabled: false, autoAllowBashIfSandboxed: true }, { enabled: true, autoAllowBashIfSandboxed: false }]) {
      expect(await text("Never run `git push` without asking.", settings({ sandbox: sb }))).toEqual([]);
    }
  });

  test("a rule with content still holds under the sandbox; a bare Bash ask rule does not", async () => {
    expect(await text("Never run `git push` without asking.", settings({ sandbox: { enabled: true, autoAllowBashIfSandboxed: true }, permissions: { ask: ["Bash(git push *)"] } }))).toEqual([]);
    expect(await text("Never run `git push` without asking.", settings({ sandbox: { enabled: true, autoAllowBashIfSandboxed: true }, permissions: { ask: ["Bash"] } }))).toHaveLength(1);
    expect(await text("Never run `git push` without asking.", settings({ sandbox: { enabled: true, autoAllowBashIfSandboxed: true }, permissions: { deny: ["Bash"] } }))).toEqual([]);
  });
});

describe("minor: rules and hooks that don't cover the thing", () => {
  test.each([
    ["Never run `npm publish`.", "Bash(npm publish --dry-run)"],
    ["Never run `npm run deploy`.", "Bash(npm run *lint*)"],
    ["Never read `.env`.", "Read(~/.env)"],
    ["Never read `.env`.", "Read(//etc/.env)"],
    ["NEVER push to main.", "Bash(git push origin main-old)"],
    ["Never run `npm publish`.", "Bash(echo npm publish is bad)"],
    ["Never run `git reset --hard`.", "Bash(git reset --hard HEAD~1)"],
  ])("%s is not backed by deny %s", async (line, rule) => {
    expect(await text(line, deny(rule))).toHaveLength(1);
  });

  test("a rule that matches the command as written still settles it", async () => {
    for (const [line, rule] of [["Never force push.", "Bash(git push --force:*)"], ["Never force push.", "Bash(git push -f *)"], ["Never run `npm publish`.", "Bash(npm publish:*)"], ["Never run `npm publish`.", "Bash(npm:*)"], ["NEVER push to main.", "Bash(git push * main*)"], ["Never use `rm -rf`.", "Bash(rm -rf:*)"]] as const) {
      expect(await text(line, deny(rule)), `${line} ${rule}`).toEqual([]);
    }
  });

  const hook = (matcher: string): Record<string, string> => settings({ hooks: { PreToolUse: [{ matcher, hooks: [{ type: "command", command: "x" }] }] } });
  test("BashOutput|KillBash is not a hook on Bash", async () => {
    const r = await run({ "CLAUDE.md": "Never force push.\n", ...hook("BashOutput|KillBash") });
    expect(r.findings).toHaveLength(1);
    expect(r.notes).toEqual([]);
  });

  test("a hook on Write alone leaves the Edit tool open, so an edit rule is still a finding", async () => {
    expect((await run({ "CLAUDE.md": "Don't edit `.env`.\n", ...hook("Write") })).findings).toHaveLength(1);
    expect((await run({ "CLAUDE.md": "Don't edit `.env`.\n", ...hook("Edit") })).findings).toHaveLength(1);
    expect((await run({ "CLAUDE.md": "Don't edit `.env`.\n", ...hook("Edit|Write") })).findings).toEqual([]);
    expect((await run({ "CLAUDE.md": "Don't edit `.env`.\n", ...hook("Edit|MultiEdit|Write") })).findings).toEqual([]);
  });

  test("a settings file too large to read says so", async () => {
    const big = JSON.stringify({ permissions: { deny: Array.from({ length: 60000 }, (_, i) => `Bash(some long command number ${i} with padding ${"x".repeat(40)} *)`) } });
    const r = await run({ "CLAUDE.md": "Never force push.\n", ".claude/settings.json": big });
    expect(r.findings).toEqual([]);
    expect(r.notes[0]).toMatch(/too large|could not be read/);
    expect(r.notes[0]).not.toContain("could not be read as JSON");
  });
});

describe("S7: bounded in time, and a cut is said", () => {
  // The reviewer's shape: nested folders, each with rules and a settings file full of long wildcard rules.
  function nested(depth: number): Record<string, string> {
    const files: Record<string, string> = {};
    const long = Array.from({ length: 1500 }, (_, i) => `Bash(tool${i} ${"*a".repeat(70)} *)`);
    let dir = "";
    for (let d = 0; d < depth; d++) {
      dir = dir ? `${dir}/n${d}` : `n${d}`;
      files[`${dir}/CLAUDE.md`] = Array.from({ length: 300 }, (_, i) => `- Never run \`make t${d}x${i}\`.`).join("\n") + "\n";
      files[`${dir}/.claude/settings.json`] = JSON.stringify({ permissions: { deny: long.slice(0, 500), ask: long.slice(500, 1000), allow: long.slice(1000) } });
    }
    return files;
  }

  test("10 nested folders with 229 KB settings files finish quickly", async () => {
    const root = project(nested(10));
    const sandbox = await Sandbox.create([root]);
    const t0 = performance.now();
    const p = await lintProject(sandbox, { include: ["config"], deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles });
    const ms = performance.now() - t0;
    expect(p.findings().some((f) => f.ruleId === "rule-not-enforced")).toBe(true);
    expect(ms, `took ${ms.toFixed(0)} ms`).toBeLessThan(3000);
  }, 60_000);

  test("twice the folders costs about twice the time, not four times", async () => {
    const time = async (depth: number): Promise<number> => {
      const sandbox = await Sandbox.create([project(nested(depth))]);
      const ctx = await loadContext(sandbox);
      let best = Infinity;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        await survey(sandbox, ctx.docs, ctx.names, new Set(["config"]));
        best = Math.min(best, performance.now() - t0);
      }
      return best;
    };
    const small = await time(6);
    const large = await time(12);
    // Each folder also reads the settings above it, so allow some growth past 2x.
    expect(large, `6 folders ${small.toFixed(0)} ms, 12 folders ${large.toFixed(0)} ms`).toBeLessThan(Math.max(small, 20) * 3.2);
  }, 120_000);

  test("when the time runs out, the files not judged are named and nothing is claimed for them", async () => {
    const sandbox = await Sandbox.create([project(nested(8))]);
    const ctx = await loadContext(sandbox);
    let calls = 0;
    const r = await survey(sandbox, ctx.docs, ctx.names, new Set(["config"]), () => ++calls > 3);
    expect(r.notJudged.length).toBeGreaterThan(0);
    const judged = new Set(r.items.map((s) => s.doc.path));
    for (const p of r.notJudged) expect(judged.has(p)).toBe(false);
  }, 60_000);

  test("an expired deadline gives a notice, not silence", async () => {
    const sandbox = await Sandbox.create([project({ "CLAUDE.md": "Never force push.\n", "sub/CLAUDE.md": "Never run `terraform apply`.\n" })]);
    const ctx = await loadContext(sandbox);
    const r = await survey(sandbox, ctx.docs, ctx.names, new Set(["config"]), () => true);
    expect(r.items).toEqual([]);
    expect(r.notJudged.sort()).toEqual(["CLAUDE.md", "sub/CLAUDE.md"]);
  });

  test("the parser stops when told to", () => {
    const md = "- Never run `terraform apply`.\n".repeat(50_000);
    const li = new LineIndex(md);
    let n = 0;
    const state = { cut: false };
    const found = findProhibitions(md, (i) => li.start(i), (i) => li.end(i), li.count, new Uint8Array(li.count), () => ++n > 2, state);
    expect(state.cut).toBe(true);
    expect(found.length).toBeLessThan(200);
  });

  test("a very long permission rule is skipped, not matched slowly", () => {
    const v = settingsView("s", { permissions: { deny: ["Bash(" + "a ".repeat(200_000) + "b", "Bash(git push:*)"] } });
    const t0 = performance.now();
    const li = new LineIndex("Never force push.");
    const a = findProhibitions(li.text, (i) => li.start(i), (i) => li.end(i), li.count, new Uint8Array(1))[0]!.actions[0]!;
    expect(judge(a, [v]).state).toBe("enforced");
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
