// stale-path and dead-command after the 28 December 2026 accuracy run (stale-path 11 of 20 right,
// dead-command 0 of 3). Next to every case that goes quiet or drops to a note is one that has to stay
// a warning. Fixtures are synthetic.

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

describe("stale-path: files a run writes", () => {
  test("a note when the file says it gets written, by full path or by a name of its own", async () => {
    expect(await stale("Read `data/bot/working.md` first.\n\nAt the end, append to `working.md`.")).toEqual(["1 note"]);
    expect(await stale("Read `data/bot/lessons.md` first.\n\nLog all new lessons to `data/bot/lessons.md`.")).toEqual(["1 note"]);
    expect(await stale("Read `data/bot/working.md` first.\n\n**Save last:** Update `working.md` with blockers.")).toEqual(["1 note"]);
    expect(await stale("Entry point: `src/panel/Panel.tsx`.\n\nCreate `src/panel/Panel.tsx` once.")).toEqual(["1 note"]);
  });

  test("a note for the folder it writes into, unless the line says files are already there", async () => {
    expect(await stale("Read the plan from `docs/plans/`.\n\nWrite to: `docs/plans/PLAN-{slug}.md`")).toEqual(["1 note"]);
    expect(await stale("Read `docs/plans/` for existing plans.\n\nWrite to: `docs/plans/PLAN-{slug}.md`")).toEqual(["1 warning"]);
  });

  test("a note for files named together when one of them is written; a file on another line stays", async () => {
    expect(await stale("- The contents of `docs/bot/a.md`, `docs/bot/b.md`\n- Settings: `docs/bot/rules.md`\n\nThen write `docs/bot/a.md` from scratch.")).toEqual(["1 note", "1 note", "2 warning"]);
  });

  test("still a warning when the verb is about something else", async () => {
    for (const l of [
      "Update `src/store/chat.ts` when an event changes.",
      "Update `docs/ops.md` when a step changes.",
      "Never write to `docs/ops.md`.",
      "Create a route by copying the shape of `docs/ops.md`.",
      "Create a page from `docs/ops.md`.",
      "Save time and read `src/store/chat.ts`.",
      "The logs are explained in `docs/ops.md`.",
      "Create a branch. The steps are in `docs/ops.md`.",
    ]) {
      const p = /`([^`]+)`/.exec(l)![1]!;
      expect(await stale(`See \`${p}\` for the details.\n\n${l}`), l).toEqual(["1 warning"]);
    }
  });

  test("a common name written somewhere says nothing about a longer path", async () => {
    expect(await stale("The guide is `docs/guide/README.md`.\n\nWrite `README.md` last.")).toEqual(["1 warning"]);
    expect(await stale("The entry is `src/app/index.ts`.\n\nCreate `index.ts` in each package.")).toEqual(["1 warning"]);
  });

  test("a renamed file is still a warning, whoever writes to it", async () => {
    expect(await stale("Log updates in `docs/notes.md`.", { "docs/0.notes.md": "x\n" })).toEqual(["1 warning"]);
    expect(await stale("Log updates in `docs/notes.md`.")).toEqual(["1 note"]);
  });

  test("a name that sounds like run state isn't enough without a line that writes it", async () => {
    expect(await stale("Check `data/bot/recovery-state.json` first.")).toEqual(["1 warning"]);
    expect(await stale("Check `data/bot/recovery-state.json` first.\n\nUpdate `data/bot/recovery-state.json` at the end of every cycle.")).toEqual(["1 note"]);
  });

  test("a list under a line about stored data is a note; other lists aren't", async () => {
    expect(await stale("All data stored inside the folder:\n- `src/db/library.json`: metadata")).toEqual(["2 note"]);
    expect(await stale("Where the data layer lives:\n- `src/db/client.ts`: queries")).toEqual(["2 warning"]);
  });

  test("a list whose lead says the files may be absent is quiet, and only that list", async () => {
    expect(await stale("1. Check `docs/`. Neither file below is created in advance, so it may\n   be absent, which means nothing is written down yet:\n   - `docs/decisions.md`: why things are as they are\n   - `docs/plan.md`: current design intent\n2. The store:\n   - `src/store/chat.ts`")).toEqual(["6 warning"]);
  });

  test("a component the next line says to create is a note", async () => {
    expect(await stale("- A reusable panel in `src/dev/Panel.tsx`.\n  Create it once and reuse it.")).toEqual(["1 note"]);
    expect(await stale("- A reusable panel in `src/dev/Panel.tsx`.\n- Create it once and reuse it.")).toEqual(["1 warning"]);
  });
});

describe("stale-path: paths that aren't claims about this repo", () => {
  test("quiet for the path a line says it isn't, in Japanese, Chinese and Korean", async () => {
    expect(await stale("- モデルは `docs/a1.txt` に配置（標準の `src/Models/` ではない）")).toEqual([]);
    expect(await stale("- 模型放在 `src/lib/`，而不是 `src/Models/`")).toEqual([]);
    expect(await stale("- 모델은 `src/Models/`가 아니라 `src/lib/`")).toEqual([]);
  });

  test("the other path on that line, and a line that only ends in a negative, still count", async () => {
    expect(await stale("- モデルは `src/Domain/` に配置（標準の `src/Models/` ではない）")).toEqual(["1 warning"]);
    expect(await stale("- `src/Models/` は必須ではない")).toEqual(["1 warning"]);
  });

  test("a note in a table column headed Example, a warning in the others and in a later sentence", async () => {
    const T = "| # | Pattern | Example |\n|---|---|---|\n";
    expect(await stale(`${T}| A | \`a|b\` next to it | \`src/auth/login.ts\` → \`src/auth/login.test.ts\` |`)).toEqual(["3 note", "3 note"]);
    expect(await stale(`${T}| A | \`src/auth/login.ts\` | none |`)).toEqual(["3 warning"]);
    expect(await stale(`${T}| A | x | \`src/auth/login.ts\` |\n\nSign-in is in \`src/auth/login.ts\`.`)).toEqual(["5 warning"]);
    expect(await stale("| Area | Example file |\n|---|---|\n| Auth | `src/auth/login.ts` |")).toEqual(["3 warning"]);
  });

  test("quiet in a row that explains a template token", async () => {
    expect(await stale("| Token | Meaning | Value |\n|---|---|---|\n| `{{DEPLOY_SCRIPT}}` | Your script | `./src/deploy.sh` |\n| Deploy | Ours | `src/ship.sh` |")).toEqual(["4 warning"]);
  });

  test("a note where a line says a copy goes; copying a file into a folder is still a warning", async () => {
    expect(await stale("Published to `config/search.php`:")).toEqual(["1 note"]);
    expect(await stale("Adopters copy that helper beside the workflow as `docs/ci/audit.py`.")).toEqual(["1 note"]);
    expect(await stale("Copy `docs/plan-base.md`.\n\nCopies `a.js` into `src/vendor-js/`.")).toEqual(["1 warning", "3 warning"]);
  });

  test("a Laravel package config named in a skill is a note, elsewhere a warning", async () => {
    const artisan = { artisan: "<?php\n" };
    expect(await staleSkill("Enable events in `config/permission.php`:", artisan)).toEqual(["1 note"]);
    expect(await staleSkill("Enable events in `config/permission.php`:")).toEqual(["1 warning"]);
    expect(await stale("Enable events in `config/permission.php`:", artisan)).toEqual(["1 warning"]);
  });

  test("a note for a bare path that names the sample below it, a warning when the line says more", async () => {
    expect(await stale("`src/data/todos.ts`:\n\n```ts\nexport {};\n```")).toEqual(["1 note"]);
    expect(await stale("Routes are registered in `src/App.jsx`:\n\n```jsx\n<Route />\n```")).toEqual(["1 warning"]);
    expect(await stale("`src/data/todos.ts`:\n\nHolds the todos.")).toEqual(["1 warning"]);
  });

  test("a note for one tool's folder in a line that lists several tools' folders", async () => {
    const gh = { ".github/workflows/ci.yml": "x\n", ".github/CODEOWNERS": "x\n", ".github/a.md": "x\n", ".github/b.md": "x\n" };
    expect(await stale("Add skills to any of `.claude/skills/`, `.github/skills/` or `.codex/skills/`.", gh)).toEqual(["1 note"]);
    expect(await stale("Our skills are in `.github/skills/`.", gh)).toEqual(["1 warning"]);
    expect(await stale("Our skill is `.github/skills/deploy/SKILL.md`, next to `.claude/skills/`.", gh)).toEqual(["1 warning"]);
  });

  test("a note for a kind of project, not for this one", async () => {
    expect(await stale("In a standard Acme project, `src/mvp.yml` is the main path.")).toEqual(["1 note"]);
    expect(await stale("In the Acme project, `src/mvp.yml` is the main path.")).toEqual(["1 warning"]);
  });
});

describe("a file that works in another repository", () => {
  test("paths and commands are notes after cd <registry repo>, not after cd <your-repo>", async () => {
    const at = async (cd: string): Promise<string[]> => {
      const fs = await lint({ ...REPO, "package.json": '{"scripts":{"dev":"x"}}', "CLAUDE.md": `\`src/smoke.sh\` checks the install.\n\nRun \`npm run typecheck\` too.\n\n\`\`\`bash\n${cd}\n\`\`\`\n` });
      return [...show(fs, "stale-path"), ...show(fs, "dead-command")];
    };
    expect(await at("cd <registry repo>")).toEqual(["1 note", "3 note"]);
    for (const cd of ["cd <your-repo>", "cd <repo>", "cd <this repo>", "cd <path>", "cd src"]) expect(await at(cd), cd).toEqual(["1 warning", "3 warning"]);
  });
});

describe("dead-command", () => {
  const dead = async (body: string, scripts = '{"dev":"x"}'): Promise<string[]> => show(await lint({ "package.json": `{"scripts":${scripts}}`, "CLAUDE.md": `${body}\n` }), "dead-command");
  const deadSkill = async (body: string, pkg: string): Promise<string[]> => show(await lint({ "package.json": pkg, ".claude/skills/tidy/SKILL.md": `${SKILL}${body}\n` }), "dead-command").map((s) => s.split(" ")[1]!);

  test("quiet for a command that must not appear", async () => {
    expect(await dead("- No `npm run exercise` commands in readmes")).toEqual([]);
    expect(await dead("- No commit without `npm run exercise`")).toEqual(["1 warning"]);
  });

  test("quiet for the text of a file to write, not for commands to run", async () => {
    expect(await dead("### 4. Create `.husky/pre-commit`\n\nWrite this file (no shebang needed):\n\n```\nnpx lint-staged\nnpm run typecheck\n```")).toEqual([]);
    expect(await dead("Add `.husky/pre-push`:\n\n```sh\nnpm run typecheck\n```")).toEqual([]);
    expect(await dead("### 4. Create `.husky/pre-commit`\n\nThen check it:\n\n```\nnpm run typecheck\n```")).toEqual(["6 warning"]);
    expect(await dead("### Create a release\n\n```\nnpm run release\n```")).toEqual(["4 warning"]);
    expect(await dead("Write this file:\n\n```\nnpm run typecheck\n```\n\nThen run:\n\n```\nnpm run typecheck\n```")).toEqual(["4 warning", "10 warning"]);
  });

  test("a note for a Good and Bad pair", async () => {
    expect(await dead("- Good: `npm test` passes\n- Bad: it works")).toEqual(["1 note"]);
    expect(await dead("- Good to know: `npm test` is slow")).toEqual(["1 warning"]);
  });

  test("in a skill, a package.json without any script makes it a note", async () => {
    expect(await deadSkill("Run `npm run build` before you push.", '{"dependencies":{}}')).toEqual(["note"]);
    expect(await deadSkill("Run `npm run build` before you push.", '{"scripts":{"dev":"x"}}')).toEqual(["warning"]);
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
});
