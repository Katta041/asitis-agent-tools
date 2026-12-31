// stale-path and dead-command after the 28 December 2026 accuracy run (stale-path 11 of 20 right,
// dead-command 0 of 3). Next to every case that goes quiet or drops to a note is one that has to stay
// a warning. The review of the release candidate broke the first version of several of these; those cases
// are here too. Fixtures are synthetic.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { Deadline } from "../src/discover.js";
import type { Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

type Files = Record<string, string>;
async function lint(files: Files): Promise<Finding[]> {
  const t = tempDir("asitis-prec1230-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  const sandbox = await Sandbox.create([t.dir]);
  return (await lintProject(sandbox, { include: ["config"], trustRepoConfig: true, deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles })).findings();
}
/** A repo with busy folders, so a missing path in them is worth a warning. */
const REPO: Files = Object.fromEntries(["docs", "docs/plans-old", "src", "src/lib", "data", "config", "tests"].flatMap((d) => ["a", "b", "c", "d", "e"].map((n) => [`${d}/${n}1.txt`, "x\n"])));
const SKILL = "---\nname: tidy\ndescription: Tidies the notes in this repository. Use when asked to tidy up.\n---\n\n";
const show = (fs: Finding[], rule: string): string[] => fs.filter((f) => f.ruleId === rule).map((f) => `${f.line} ${f.severity}`);
/** Lines are counted from the first line of the body. */
const stale = async (body: string, extra: Files = {}): Promise<string[]> => show(await lint({ ...REPO, ...extra, "CLAUDE.md": `${body}\n` }), "stale-path");
const staleSkill = async (body: string, extra: Files = {}): Promise<string[]> =>
  show(await lint({ ...REPO, ...extra, ".claude/skills/tidy/SKILL.md": `${SKILL}${body}\n` }), "stale-path").map((s) => `${Number(s.split(" ")[0]) - 5} ${s.split(" ")[1]}`);

describe("stale-path: files the steering file says to write", () => {
  test("a note when the path is what gets written, whichever line comes first", async () => {
    expect(await stale("Read `data/bot/working.md` first.\n\nAt the end, append to `data/bot/working.md`.")).toEqual(["1 note"]);
    expect(await stale("At the end, append a summary to `data/bot/working.md`.\n\nRead `data/bot/working.md` first.")).toEqual(["1 note"]);
    expect(await stale("Entry point: `src/panel/Panel.tsx`.\n\nCreate `src/panel/Panel.tsx` once.")).toEqual(["1 note"]);
  });

  test("a note for the folder a file is written into", async () => {
    expect(await stale("Read the plan from `docs/plans/`.\n\nWrite to: `docs/plans/PLAN-{slug}.md`")).toEqual(["1 note"]);
    expect(await stale("Records live in `src/records/`.\n\nCreate new records in `src/records/`.")).toEqual(["1 warning"]);
    expect(await stale("Records live in `src/records/`.\n\nCreate `src/records/` first.")).toEqual(["1 note"]);
    expect(await stale("Record types live in `src/records/`.")).toEqual(["1 warning"]);
    expect(await stale("Read `docs/plans/`.\n\nNever write to `docs/plans/a.md`.")).toEqual(["1 warning"]);
  });

  test("a mention of existing files brings the warning back, whichever line comes first", async () => {
    for (const body of ["Append to `docs/log.md` after each choice.\n\nRead `docs/log.md` for existing decisions.", "Read `docs/log.md` for existing decisions.\n\nAppend to `docs/log.md` after each choice.", "Append to `docs/log.md` after each choice.\n\nRead `docs/log.md` for existing decisions.\n\nRead `docs/log.md` for earlier ones."])
      expect(await stale(body), body).toEqual(["1 warning"]);
    expect(await stale("Read `docs/plans/` for existing plans.\n\nWrite to: `docs/plans/PLAN-{slug}.md`")).toEqual(["1 warning"]);
    // For every reason, not only this one.
    expect(await stale("Published to `config/search.php`, next to the existing files.")).toEqual(["1 warning"]);
    expect(await stale("Browser tests should live in `tests/Browser/`.\n\nCopy the existing tests in `tests/Browser/`.")).toEqual(["1 warning"]);
  });

  test("still a warning when the verb is about something else", async () => {
    for (const l of [
      "It creates problems when you ignore `docs/ops.md`.",
      "For the record, `docs/ops.md` is the source of truth.",
      "The change log lives at `docs/ops.md`.",
      "The audit log is `docs/ops.md`.",
      "Update `docs/ops.md` in the same session when the design shifts.",
      "Save your notes to `docs/ops.md`.",
      "Log all new lessons to `docs/ops.md`.",
      "You must leave it alone and only append to the notes, `docs/ops.md` is read-only.",
      "Never write to `docs/ops.md`.",
      "You shouldn't append to `docs/ops.md`.",
      "Create a route by copying the shape of `docs/ops.md`.",
      "Create a page from `docs/ops.md`.",
      "The rules are written in `docs/ops.md`.",
      "Create a branch. The steps are in `docs/ops.md`.",
      "Write handlers in `src/store/chat.ts`.",
      "Append new handlers to `src/store/chat.ts`.",
    ]) {
      const p = /`([^`]+)`/.exec(l)![1]!;
      expect(await stale(`See \`${p}\` for the details.\n\n${l}`), l).toEqual(["1 warning"]);
    }
  });

  test("a bare name, or a file next to the one that's written, says nothing about this path", async () => {
    expect(await stale("The tests read `src/app/fixtures.json`.\n\nAppend to `fixtures.json` when an endpoint is added.")).toEqual(["1 warning"]);
    expect(await stale("- The contents of `docs/bot/a.md`, `docs/bot/b.md`\n\nThen write `docs/bot/a.md` from scratch.")).toEqual(["1 warning", "1 note"]);
  });

  test("a renamed file is still a warning, whoever writes to it", async () => {
    expect(await stale("Append to `docs/notes.md`.", { "docs/0.notes.md": "x\n" })).toEqual(["1 warning"]);
    expect(await stale("Append to `docs/notes.md`.")).toEqual(["1 note"]);
  });

  test("a line near the path isn't a reason: stored data, may not exist, create it", async () => {
    expect(await stale("Session data is stored by these modules:\n- `src/session/store.ts`")).toEqual(["2 warning"]);
    expect(await stale("Session data is stored in these:\n- `src/session/store.ts`\n\nThe store is implemented in `src/session/store.ts`, read it first.")).toEqual(["2 warning"]);
    expect(await stale("Key files:\n- `src/a1.txt` holds the handlers\n- The lock file may not exist on CI\n- `src/store/chat.ts` holds chat")).toEqual(["4 warning"]);
    expect(await stale("The cache folder may not exist on a fresh clone.\n\n- `src/store/chat.ts` holds chat")).toEqual(["3 warning"]);
    expect(await stale("`docs/schema.md` documents every table.\nRead it before a migration. Add it to context when you edit models.")).toEqual(["1 warning"]);
  });
});

describe("stale-path: one finding per path, on its first mention", () => {
  const ROW = "| Area | Example |\n|---|---|\n| Auth | `src/auth/login.ts` |";
  test("a later line that names the path brings the warning back on the first line, so 0.5.0 baselines match", async () => {
    expect(await stale(`${ROW}\n\nSign-in is in \`src/auth/login.ts\`.`)).toEqual(["3 warning"]);
    expect(await stale(`Sign-in is in \`src/auth/login.ts\`.\n\n${ROW}`)).toEqual(["1 warning"]);
    const fs = await lint({ ...REPO, "CLAUDE.md": `${ROW}\n\nSign-in is in \`src/auth/login.ts\`.\n` });
    expect(fs.find((f) => f.ruleId === "stale-path")?.message).toContain("Line 5 names it as a real path");
  });

  test("two mentions with a reason stay one note, with the first reason", async () => {
    const fs = (await lint({ ...REPO, "CLAUDE.md": `${ROW}\n| Auth again | \`src/auth/login.ts\` |\n\n| Token | Value |\n|---|---|\n| \`{{LOGIN}}\` | \`src/auth/login.ts\` |\n` })).filter((f) => f.ruleId === "stale-path");
    expect(fs.map((f) => `${f.line} ${f.severity}`)).toEqual(["3 note"]);
    expect(fs[0]!.message).toContain("column of examples");
  });

  test("findings come in file order, notes and warnings together", async () => {
    expect(await stale("| Example | Owner |\n|---|---|\n| `src/zz/a.ts` | `src/zz/b.ts` |\n\nAppend to `docs/zz/c.md`.\n\nSee `src/zz/d.ts` and `src/zz/a.ts`.")).toEqual(["3 warning", "3 warning", "5 note", "7 warning"]);
  });

  test("a later mention in a paragraph about another repository, or a list of output files, doesn't count", async () => {
    expect(await stale(`${ROW}\n\nThe run saves these files:\n- \`src/auth/login.ts\``)).toEqual(["3 note"]);
    expect(await stale(`${ROW}\n\nThe charts repo has it in \`src/auth/login.ts\`.`)).toEqual(["3 note"]);
  });
});

describe("stale-path: paths that aren't claims about this repo", () => {
  test("quiet for the path a line says it isn't, in Japanese, Chinese and Korean", async () => {
    expect(await stale("- モデルは `docs/a1.txt` に配置（標準の `src/Models/` ではない）")).toEqual([]);
    expect(await stale("- 模型放在 `src/lib/`，而不是 `src/Models/`")).toEqual([]);
    expect(await stale("- 모델은 `src/Models/`가 아니라 `src/lib/`")).toEqual([]);
  });

  test("only that mention: another path on the line, or the same path later, still counts", async () => {
    expect(await stale("- モデルは `src/Domain/` に配置（標準の `src/Models/` ではない）")).toEqual(["1 warning"]);
    expect(await stale("这不是 `src/api/routes.ts` 的职责。\n\n路由在 `src/api/routes.ts`。")).toEqual(["1 warning"]);
    expect(await stale("これは `src/api/routes.ts` ではなく設定の話です。\n\nルートは `src/api/routes.ts` にあります。")).toEqual(["1 warning"]);
  });

  test("\"if it isn't\", a question and \"either a or b\" aren't a negation", async () => {
    for (const l of [
      "핸들러는 `src/api/h.ts` 가 아니면 동작하지 않습니다.", // 가 아니면
      "入口が `src/api/h.ts` ではなければ失敗します。", // ではなければ
      "如果不是 `src/api/h.ts`，就会失败。", // 如果不是
      "不是 `src/api/h.ts` 就是 `src/a1.txt`。", // 不是 a 就是 b
      "`src/api/h.ts` は必須ではない",
    ]) expect(await stale(l), l).toEqual(["1 warning"]);
  });

  test("a note in a table column headed Example, a warning in the others", async () => {
    const T = "| # | Pattern | Example |\n|---|---|---|\n";
    expect(await stale(`${T}| A | \`a|b\` next to it | \`src/auth/login.ts\` → \`src/auth/login.test.ts\` |`)).toEqual(["3 note", "3 note"]);
    expect(await stale(`${T}| A | \`src/auth/login.ts\` | none |`)).toEqual(["3 warning"]);
    expect(await stale("| Area | Example file |\n|---|---|\n| Auth | `src/auth/login.ts` |")).toEqual(["3 warning"]);
  });

  test("a note, not silence, in a row that explains a template token", async () => {
    expect(await stale("| Token | Meaning | Value |\n|---|---|---|\n| `{{DEPLOY_SCRIPT}}` | Your script | `./src/deploy.sh` |\n| Deploy | Ours | `src/ship.sh` |")).toEqual(["3 note", "4 warning"]);
  });

  test("published config is a note; anything else published or copied is a warning", async () => {
    expect(await stale("Published to `config/search.php`:")).toEqual(["1 note"]);
    expect(await stale("The API schema is published to `docs/openapi.md`, read it before changing a route.")).toEqual(["1 warning"]);
    expect(await stale("Copy the error handling the same way as `src/api/errors.ts`.")).toEqual(["1 warning"]);
  });

  test("a config file a skill names in a Laravel app is a note that doesn't claim whose it is", async () => {
    const artisan = { artisan: "<?php\n" };
    expect(await staleSkill("Enable events in `config/permission.php`:", artisan)).toEqual(["1 note"]);
    expect(await staleSkill("Enable events in `config/permission.php`:")).toEqual(["1 warning"]);
    expect(await stale("Enable events in `config/permission.php`:", artisan)).toEqual(["1 warning"]);
    const fs = await lint({ ...REPO, ...artisan, ".claude/skills/tidy/SKILL.md": `${SKILL}Enable events in \`config/permission.php\`:\n` });
    expect(fs.find((f) => f.ruleId === "stale-path")?.message).toContain("If it's a Laravel package's config file");
  });

  test("a bare path above a sample is a note in a skill only", async () => {
    const body = "`src/data/todos.ts`:\n\n```ts\nexport {};\n```";
    expect(await staleSkill(body)).toEqual(["1 note"]);
    expect(await stale(body)).toEqual(["1 warning"]);
    expect(await staleSkill("Routes are registered in `src/App.jsx`:\n\n```jsx\n<Route />\n```")).toEqual(["1 warning"]);
    expect(await staleSkill("`src/data/todos.ts`:\n\nHolds the todos.")).toEqual(["1 warning"]);
  });

  test("other tools' folders on the line, or a kind of project, aren't a reason", async () => {
    const gh = { ".github/workflows/ci.yml": "x\n", ".github/CODEOWNERS": "x\n", ".github/a.md": "x\n", ".github/b.md": "x\n" };
    expect(await stale("Skills are loaded from `.github/skills/` and `.claude/skills/`.", gh)).toEqual(["1 warning"]);
    expect(await stale("In a standard Next.js app, `src/api/middleware.ts` is the entry point for auth.")).toEqual(["1 warning"]);
  });
});

describe("a skill that works in another repository", () => {
  const at = async (file: string, cd: string): Promise<string[]> => {
    const head = file.endsWith("SKILL.md") ? SKILL : "";
    const fs = await lint({ ...REPO, "package.json": '{"scripts":{"dev":"x"}}', [file]: `${head}\`src/smoke.sh\` checks the install.\n\nRun \`npm run typecheck\` too.\n\n\`\`\`bash\n${cd}\n\`\`\`\n` });
    return [...show(fs, "stale-path"), ...show(fs, "dead-command")].map((x) => x.split(" ")[1]!);
  };
  test("paths and commands are notes after cd <registry repo>, not after cd <your-repo>", async () => {
    expect(await at(".claude/skills/tidy/SKILL.md", "cd <registry repo>")).toEqual(["note", "note"]);
    for (const cd of ["cd <your-repo>", "cd <repo>", "cd <this repo>", "cd <path>", "cd src"]) expect(await at(".claude/skills/tidy/SKILL.md", cd), cd).toEqual(["warning", "warning"]);
  });
  test("one release step in CLAUDE.md doesn't soften the whole file", async () => {
    expect(await at("CLAUDE.md", "cd <infra-repo>")).toEqual(["warning", "warning"]);
  });
});

describe("dead-command", () => {
  const dead = async (body: string, scripts = '{"dev":"x"}'): Promise<string[]> => show(await lint({ "package.json": `{"scripts":${scripts}}`, "CLAUDE.md": `${body}\n` }), "dead-command");
  const deadSkill = async (body: string, pkg = '{"scripts":{"dev":"x"}}'): Promise<string[]> => show(await lint({ "package.json": pkg, ".claude/skills/tidy/SKILL.md": `${SKILL}${body}\n` }), "dead-command").map((s) => s.split(" ")[1]!);

  test("a note for a command that must not appear, a warning when \"no\" is about its result", async () => {
    expect(await dead("- No `npm run exercise` commands in readmes")).toEqual(["1 note"]);
    expect(await dead("- No `npm run exercise` in readmes")).toEqual(["1 note"]);
    expect(await dead("Merge only when there are no `npm run typecheck` errors.")).toEqual(["1 warning"]);
    expect(await dead("- No commit without `npm run exercise`")).toEqual(["1 warning"]);
  });

  test("the text of a file a skill writes is a note", async () => {
    expect(await deadSkill("### 4. Create `.husky/pre-commit`\n\nWrite this file (no shebang needed):\n\n```\nnpx lint-staged\nnpm run typecheck\n```")).toEqual(["note"]);
    expect(await deadSkill("### Create `.husky/pre-commit`\n\n```\nnpm run typecheck\n```")).toEqual(["note"]);
    expect(await deadSkill("Add `.husky/pre-push`:\n\n```sh\nnpm run typecheck\n```")).toEqual(["note"]);
  });

  test("commands to run stay warnings, in skills too", async () => {
    for (const body of [
      "Add your changes to `CHANGELOG.md`, then run:",
      "## Add a migration in `src/core/`",
      "After you save `src/a.ts`, check the types with this:",
      "Create `docs/a.md`, then run:",
      "Create `docs/a.md` and check it:",
      "Create `src/core/`:",
      "Create `docs/a.md`",
      "### 4. Create `.husky/pre-commit`\n\nThen check it:",
      "### 4. Create `.husky/pre-commit`\n\nWrite this file, then run:",
      "### Create a release",
      "Write this file:",
    ]) expect(await deadSkill(`${body}\n\n\`\`\`sh\nnpm run typecheck\n\`\`\``), body).toEqual(["warning"]);
    expect(await deadSkill("Create `.husky/pre-push`:\n\n```sh\nnpm run typecheck\n```\n\nThen:\n\n```sh\nnpm run typecheck\n```")).toEqual(["note", "warning"]);
  });

  test("in CLAUDE.md the hook's text is this repo's hook, so it's a warning", async () => {
    expect(await dead("Create `.husky/pre-commit`:\n\n```sh\nnpm run lint-stagedd\n```")).toEqual(["4 warning"]);
    expect(await dead("## 4. Create `.husky/pre-commit`\n\nWrite this file:\n\n```sh\nnpm run nope\n```")).toEqual(["6 warning"]);
  });

  test("\"Good:\" before a command isn't a reason", async () => {
    expect(await dead("Good: `npm run verify` before every push.")).toEqual(["1 warning"]);
  });

  test("in a skill, a package.json without any script makes it a note", async () => {
    expect(await deadSkill("Run `npm run build` before you push.", '{"dependencies":{}}')).toEqual(["note"]);
    expect(await deadSkill("Run `npm run build` before you push.")).toEqual(["warning"]);
    expect(await dead("Run `npm run build` before you push.", "{}")).toEqual(["1 warning"]);
  });
});

describe("cost", () => {
  test("a long file of near misses stays fast", async () => {
    const line = `| x | ${"`src/zz/q.ts` log ".repeat(60)}|`;
    const body = ["| a | Example |", `|${"-".repeat(3900)}x|`, ...Array.from({ length: 4000 }, () => line), ...Array.from({ length: 4000 }, (_, i) => `### Create \`${"/".repeat(3000 - (i % 2))}\n\n\`\`\`\nnpm run x\n\`\`\``).slice(0, 400), "cd <".repeat(900)].join("\n");
    const t0 = performance.now();
    await stale(body, { "package.json": '{"scripts":{"dev":"x"}}' });
    expect(performance.now() - t0).toBeLessThan(5000);
  }, 20_000);

  // 14 s for 9.5 MB with the first version of the regex, which tried every dot against every verb.
  test("thousands of files to write with long names stay fast", async () => {
    const lead = `${"add ".repeat(10)}\`${".".repeat(400)}:`;
    const block = `${lead}\n\n\`\`\`sh\nnpm run nope\n\`\`\`\n\n`;
    const t0 = performance.now();
    await lint({ "package.json": '{"scripts":{"dev":"x"}}', ".claude/skills/tidy/SKILL.md": `${SKILL}${block.repeat(8000)}` });
    expect(performance.now() - t0).toBeLessThan(3000);
  }, 60_000);
});
