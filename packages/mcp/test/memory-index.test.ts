// The MEMORY.md cut, case by case. The files and the expected cuts are the ones measured on Claude Code
// 2.1.357 on 23 December 2026 by recording the request it sends (see src/memory-index.ts).
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { Deadline } from "../src/discover.js";
import type { Doc } from "../src/doc.js";
import type { Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { loadContext, plan } from "../src/load/index.js";
import { memoryIndexLoad } from "../src/memory-index.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { approxTokens } from "../src/tokens.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

/** "- M0001 xxx...", `units` UTF-16 units long without its line break. */
const line = (i: number, units: number, ch = "x"): string => {
  const head = `- M${String(i).padStart(4, "0")} `;
  const n = Math.floor((units - head.length) / ch.length);
  return head + ch.repeat(n) + "y".repeat(units - head.length - n * ch.length);
};
const lines = (n: number, units: number, ch?: string): string[] => Array.from({ length: n }, (_, k) => line(k + 1, units, ch));
const file = (a: string[], end = "\n", eol = "\n"): string => a.join(eol) + end;

const MEM = ".claude/projects/demo/memory/MEMORY.md";
function project(text: string, config?: string): Promise<Sandbox> {
  const t = tempDir("asitis-memory-");
  temps.push(t.cleanup);
  mkdirSync(path.join(t.dir, path.dirname(MEM)), { recursive: true });
  writeFileSync(path.join(t.dir, MEM), text);
  if (config) writeFileSync(path.join(t.dir, ".asitisrc.json"), config);
  return Sandbox.create([t.dir]);
}
async function docOf(text: string): Promise<Doc> {
  const ctx = await loadContext(await project(text), new Deadline(CAPS.callBudgetMs));
  return ctx.docs.find((d) => d.path === MEM)!;
}
async function lint(text: string, config?: string): Promise<Finding[]> {
  const p = await lintProject(await project(text, config), { deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles });
  return p.findings().filter((f) => f.ruleId === "length");
}
const lastEntry = (s: string): string | undefined => s.match(/^- M\d{4}/gm)?.at(-1)?.slice(2);

const COMMENT = `<!--\n${"note to self\n".repeat(170)}-->\n`;

describe("what loads, as measured", () => {
  const cases: Array<[name: string, text: string, last: string | undefined, cutBy: "lines" | "chars" | null]> = [
    // The unit: every file is 150 lines of 250 units with the newline.
    ["ASCII", file(lines(150, 249)), "M0100", "chars"],
    ["2-byte characters", file(lines(150, 249, "é")), "M0100", "chars"],
    ["3-byte characters", file(lines(150, 249, "中")), "M0100", "chars"],
    ["emoji", file(lines(150, 249, "\u{1F600}")), "M0100", "chars"],
    ["24,150 units of Chinese, about 70 KB", file(lines(150, 160, "中")), "M0150", null],
    ["24,150 units of emoji, about 47 KB", file(lines(150, 160, "\u{1F600}")), "M0150", null],
    // The number: 25,000, with the final newline not counted.
    ["25,000 units, no final newline", file([...lines(99, 249), line(100, 250)], ""), "M0100", null],
    ["25,000 units and a final newline", file([...lines(99, 249), line(100, 250)]), "M0100", null],
    ["25,001 units, no final newline", file([...lines(99, 249), line(100, 251)], ""), "M0099", "chars"],
    ["25,600 units", file([...lines(99, 249), line(100, 850)], ""), "M0099", "chars"],
    ["line 100 ends at 25,000 and more follow", file([...lines(99, 249), line(100, 250), ...lines(140, 249).slice(100)]), "M0100", "chars"],
    ["line 100 ends at 25,001 and more follow", file([...lines(99, 249), line(100, 251), ...lines(140, 249).slice(100)]), "M0099", "chars"],
    // Lines, then both.
    ["200 lines", file(lines(200, 20)), "M0200", null],
    ["200 lines and blank ones after", file(lines(200, 20), "\n\n\n"), "M0200", null],
    ["blank lines before 200 lines", `\n\n\n${file(lines(200, 20))}`, "M0200", null],
    ["201 lines", file(lines(201, 20)), "M0200", "lines"],
    ["300 lines whose first 200 fit", file(lines(300, 124)), "M0200", "lines"],
    ["300 lines whose first 200 do not fit", file(lines(300, 150)), "M0165", "chars"],
    // What does not count.
    ["frontmatter", `---\nname: index\ndescription: ${"d".repeat(2000)}\n---\n${file(lines(200, 120))}`, "M0200", null],
    ["frontmatter that is not a mapping", `---\nhello there\n---\n${file(lines(200, 20))}`, "M0200", null],
    ["a block comment on top", COMMENT + file(lines(200, 20)), "M0200", null],
    ["a block comment between entries", file(lines(100, 20)) + COMMENT + file(lines(200, 20).slice(100)), "M0200", null],
    ["a block comment with blank lines around it", `${file(lines(100, 20))}\n<!-- note -->\n\n\n\n${file(lines(200, 20).slice(100))}`, "M0199", "lines"],
    ["comments inside lines do count", file(lines(100, 240).map((l) => `${l} <!-- twenty chars xx -->`)), "M0093", "chars"],
    ["a comment indented into a list item counts", `${file(lines(100, 20))}\n  <!-- note -->\n${file(lines(200, 20).slice(100))}`, "M0198", "lines"],
    ["a comment indented one space after a list does not", `${file(lines(100, 20))} <!-- note -->\n${file(lines(200, 20).slice(100))}`, "M0200", null],
    ["a comment indented under plain text does not", `plain\n\n  <!-- note -->\n${file(lines(198, 20))}`, "M0198", null],
    ["a comment in a code fence counts", `- M0000 a\n\`\`\`\n${COMMENT}\`\`\`\n${file(lines(60, 20))}`, "M0025", "lines"],
    ["CRLF that fits", file(lines(100, 248), "\r\n", "\r\n"), "M0100", null],
    ["CRLF: the CR counts", file(lines(100, 249), "\r\n", "\r\n"), "M0099", "chars"],
    ["CRLF with a comment removed: it doesn't", `<!-- note -->\r\n${file(lines(100, 249), "\r\n", "\r\n")}`, "M0100", null],
    ["a long second line", file([line(1, 100), line(2, 30_000), line(3, 50)]), "M0001", "chars"],
  ];
  test.each(cases)("%s", async (_name, text, last, cutBy) => {
    const m = memoryIndexLoad(await docOf(text));
    expect({ last: lastEntry(m.text), cutBy: m.cutBy }).toEqual({ last, cutBy });
  });

  test("one line over the limit is cut at 25,000 units", async () => {
    const m = memoryIndexLoad(await docOf(file([line(1, 30_000)])));
    expect([m.text.length, m.keptLines, m.cutBy]).toEqual([25_000, 0, "chars"]);
  });

  test("an empty file, and one that is all comment", async () => {
    expect(memoryIndexLoad(await docOf("\n"))).toMatchObject({ text: "", lines: 0, cutBy: null });
    expect(memoryIndexLoad(await docOf("<!-- note -->"))).toMatchObject({ text: "", lines: 0, cutBy: null });
  });
});

test("a 5 MB file of indented comments stays fast", async () => {
  const doc = await docOf(`- a\n${"  text\n <!-- x -->\n".repeat(250_000)}`);
  const t0 = performance.now();
  memoryIndexLoad(doc);
  expect(performance.now() - t0).toBeLessThan(3000);
}, 30_000);

describe("the length finding", () => {
  test("says how long the file is and where loading stops", async () => {
    const fs = await lint(file(lines(150, 249, "中")));
    expect(fs.map((f) => [f.line, f.message])).toEqual([
      [101, "37,499 characters; Claude Code loads only the first 25,000 characters of MEMORY.md (the 25KB in its docs), in whole lines, so nothing from line 101 on loads. Shorten the entries or move detail into topic files. Claude Code 2.1.354 and later also warns about this at startup and in /status"],
    ]);
  });

  test("nothing on a 70 KB Chinese file that loads whole, which the byte limit flagged", async () => {
    expect(await lint(file(lines(150, 160, "中")))).toEqual([]);
  });

  test("a file between 25,000 and 25,600 characters, which 25 * 1024 missed", async () => {
    expect((await lint(file([...lines(99, 249), line(100, 300)]))).map((f) => f.line)).toEqual([100]);
  });

  test("line numbers are the file's, not those of the text left after comments", async () => {
    const text = `---\nname: index\n---\n<!-- one -->\n\n${file(lines(100, 20))}<!-- two\nthree -->\n${file(lines(210, 20).slice(100))}`;
    const [f] = await lint(text);
    expect(text.split("\n")[f!.line! - 1]).toMatch(/^- M0201 /);
    expect(f!.message).toMatch(/^210 lines; /);
    const [set] = await lint(text, '{"rules": {"length": ["warning", {"memoryIndexLines": 150}]}}');
    expect(text.split("\n")[set!.line! - 1]).toMatch(/^- M0151 /);
  });

  test("a first line over the limit", async () => {
    const fs = await lint(file([line(1, 30_000), line(2, 20)]));
    expect(fs.map((f) => f.line)).toEqual([1]);
    expect(fs[0]!.message).toContain("line 1 alone is longer than that, so it is cut partway and nothing after it loads");
  });

  test("over both limits: one finding each, and only the line one when the first 200 lines fit", async () => {
    expect((await lint(file(lines(300, 150)))).map((f) => f.line).sort()).toEqual([166, 201]);
    expect((await lint(file(lines(300, 124)))).map((f) => f.line)).toEqual([201]);
  });
});

test("the load plan counts the tokens of the text that loads, and says where it is cut", async () => {
  const text = file(lines(150, 249, "中"));
  const p = await plan(await loadContext(await project(text), new Deadline(CAPS.callBudgetMs)), "", "claude-code");
  const step = p.steps.find((s) => s.path === MEM)!;
  expect(step.tokens).toBe(approxTokens(text.slice(0, 25_000)));
  expect(step.cut).toEqual({ at: 25_000, unit: "chars", reason: "Claude Code loads the first 200 lines or 25,000 characters of MEMORY.md", tokensWhole: approxTokens(text) });
});
