// Argument parsing for the asitis CLI. Owner: WP1. Every mistake here is a UserError, which the
// entry point prints as one "asitis: ..." line with exit code 2 (docs/cli-contract.md).

import { parseArgs } from "node:util";
import { CAPS } from "../limits.js";
import type { FindingSeverity } from "../findings.js";
import { UserError } from "../paths.js";
import { INCLUDE_VALUES, type Include } from "../project.js";

export type Format = "text" | "json" | "sarif" | "github";
export type FailOn = FindingSeverity | "never";

export const FORMATS: readonly Format[] = ["text", "json", "sarif", "github"];
export const FAIL_ON: readonly FailOn[] = ["error", "warning", "note", "never"];

export interface LintArgs {
  command: "lint";
  paths: string[];
  root: string | undefined;
  format: Format;
  failOn: FailOn;
  configPath: string | undefined;
  baselinePath: string | undefined;
  writeBaseline: boolean;
  include: Include[];
  fixPreview: "safe" | "all" | undefined;
  maxFileBytes: number | undefined;
  maxFiles: number;
  quiet: boolean;
  annotateNotes: boolean;
  allowBroadRoot: boolean;
  /** Exit 1 when the repo's config or baseline hides or lowers a security finding. */
  failOnHiddenSecurity: boolean;
  /** Print the "checked with AsItIs" README badge after a clean run (text format only). */
  badge: boolean;
  /** List every note, also in a terminal where many of them would be counted instead (text format only). */
  notes: boolean;
  /** A walk cut by the file, entry or time limit exits 0 or 1 as usual instead of 4. */
  allowPartial: boolean;
}

export interface BudgetArgs {
  command: "budget";
  path: string | undefined;
  root: string | undefined;
  /** --base <ref>: compare with that commit instead of printing one budget. */
  base?: string;
  /** --head <ref>: with --base, compare with this commit instead of the working tree. */
  head?: string;
  /** --if-contains <sha>: with --base, compare only when that commit is in the compared side's history. */
  ifContains?: string;
  /** md only with --base. */
  format: "text" | "json" | "md";
  maxFileBytes: number | undefined;
  allowBroadRoot: boolean;
}

export interface LoadsArgs {
  command: "loads";
  /** The folder a session starts in, as given (relative to the current folder). */
  dir: string | undefined;
  root: string | undefined;
  tools: string[];
  /** Every file of every agent, where text output with no --tool is a summary. */
  all: boolean;
  format: "text" | "json";
  maxFileBytes: number | undefined;
  allowBroadRoot: boolean;
}

export interface WhyArgs {
  command: "why";
  /** The file asked about, as given (relative to the current folder). */
  file: string;
  /** --from: the folder a session starts in (default: the root). */
  from: string | undefined;
  root: string | undefined;
  tools: string[];
  format: "text" | "json";
  maxFileBytes: number | undefined;
  allowBroadRoot: boolean;
}

export interface SendsArgs {
  command: "sends";
  /** The folder to scan, as given (default: the current folder). */
  dir: string | undefined;
  home: boolean;
  format: "text" | "json" | "md";
  failOn: SendsFailOn;
  all: boolean;
  allowBroadRoot: boolean;
  allowPartial: boolean;
}

export type SendsFailOn = "high" | "medium" | "info" | "never";
export const SENDS_FAIL_ON: readonly SendsFailOn[] = ["high", "medium", "info", "never"];

export const LOADS_TOOLS = ["claude-code", "codex", "gemini-cli", "cursor", "grok-tui", "copilot", "kiro"] as const;

export type Parsed = LintArgs | BudgetArgs | LoadsArgs | WhyArgs | SendsArgs | { command: "help"; topic?: "lint" | "budget" | "loads" | "why" | "sends" } | { command: "version" };

/** "error, warning, note or never". */
const orList = (xs: readonly string[]): string => `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`;

/** Quotes a value from the command line for an error line, escaped so it stays one line. */
const shown = (v: string): string => JSON.stringify(v.length > 60 ? `${v.slice(0, 60)}...` : v);

function pick<T extends string>(flag: string, value: string | undefined, allowed: readonly T[], fallback: T): T {
  if (value === undefined) return fallback;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new UserError(`${flag} must be ${orList(allowed)}, not ${shown(value)}`);
}

function maxFileMb(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const mb = Number(value);
  if (!/^\d+(\.\d+)?$/.test(value.trim()) || !Number.isFinite(mb) || mb < 1 || mb > 64) throw new UserError(`--max-file-mb must be a number from 1 to 64, not ${shown(value)}`);
  return Math.floor(mb * 1024 * 1024);
}

function maxFiles(value: string | undefined): number {
  if (value === undefined) return CAPS.walkMaxFiles;
  const k = Number(value);
  if (!/^\d+$/.test(value.trim()) || k < 1 || k > CAPS.walkMaxFiles) throw new UserError(`--max-files must be a whole number from 1 to ${CAPS.walkMaxFiles.toLocaleString("en-US")}, not ${shown(value)}`);
  return k;
}

function includeList(values: string[] | undefined): Include[] {
  const out: Include[] = [];
  for (const v of (values ?? []).flatMap((x) => x.split(","))) {
    const t = v.trim();
    if (!t) continue;
    if (!(INCLUDE_VALUES as readonly string[]).includes(t)) throw new UserError(`--include takes ${orList(INCLUDE_VALUES)}, not ${shown(t)}`);
    if (!out.includes(t as Include)) out.push(t as Include);
  }
  return out;
}

/** --fix-preview takes an optional value, which parseArgs cannot express: rewrite the bare flag. */
function normalise(argv: string[]): string[] {
  return argv.map((a) => (a === "--fix-preview" ? "--fix-preview=all" : a));
}

function single(flag: string, values: string[] | undefined): string | undefined {
  if (!values?.length) return undefined;
  if (values.length > 1) throw new UserError(`${flag} can be given only once`);
  return values[0];
}

/** Node's parseArgs messages, cut to one plain line. */
function parseError(e: unknown): UserError {
  const msg = ((e as Error).message ?? "").split("\n")[0]!.split(". To specify")[0]!.replace(/\.$/, "");
  const unknown = /^Unknown option '([^']+)'/.exec(msg);
  if (unknown) return new UserError(`unknown option ${unknown[1]}; run asitis --help for the options`);
  const missing = /^Option '(?:-\w, )?(--[a-z-]+)[^']*' argument missing/.exec(msg);
  if (missing) return new UserError(`${missing[1]} needs a value`);
  const ambiguous = /^Option '(?:-\w, )?(--[a-z-]+)[^']*' argument is ambiguous/.exec(msg);
  if (ambiguous) return new UserError(`${ambiguous[1]} needs a value; to pass a value that starts with "-", write ${ambiguous[1]}=<value>`);
  const unexpected = /^Unexpected argument '([^']*)'/.exec(msg);
  if (unexpected) return new UserError(`unexpected argument ${shown(unexpected[1]!)}`);
  const noValue = /^Option '(?:-\w, )?(--[a-z-]+)' does not take an argument/.exec(msg);
  if (noValue) return new UserError(`${noValue[1]} does not take a value`);
  return new UserError(`${msg}; run asitis --help for usage`);
}

export function parse(argv: string[]): Parsed {
  let parsed;
  try {
    parsed = parseArgs({
      args: normalise(argv),
      allowPositionals: true,
      strict: true,
      options: {
        root: { type: "string", multiple: true },
        format: { type: "string", multiple: true },
        "fail-on": { type: "string", multiple: true },
        config: { type: "string", multiple: true },
        baseline: { type: "string", multiple: true },
        "write-baseline": { type: "boolean" },
        include: { type: "string", multiple: true },
        "fix-preview": { type: "string", multiple: true },
        "max-file-mb": { type: "string", multiple: true },
        "max-files": { type: "string", multiple: true },
        quiet: { type: "boolean", short: "q" },
        "annotate-notes": { type: "boolean" },
        "allow-broad-root": { type: "boolean" },
        "fail-on-hidden-security": { type: "boolean" },
        tool: { type: "string", multiple: true },
        from: { type: "string", multiple: true },
        badge: { type: "boolean" },
        notes: { type: "boolean" },
        "allow-partial": { type: "boolean" },
        json: { type: "boolean" },
        md: { type: "boolean" },
        all: { type: "boolean" },
        home: { type: "boolean" },
        base: { type: "string", multiple: true },
        "if-contains": { type: "string", multiple: true },
        head: { type: "string", multiple: true },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (e) {
    throw parseError(e);
  }
  const { values: v, positionals } = parsed;
  if (v.help) {
    const topic = positionals[0];
    return topic === "lint" || topic === "budget" || topic === "loads" || topic === "why" || topic === "sends" ? { command: "help", topic } : { command: "help" };
  }
  if (v.version) return { command: "version" };
  const [command, ...rest] = positionals;
  if (command === undefined) throw new UserError("no command given; run asitis lint, asitis budget, asitis loads, asitis why, asitis sends or asitis --help");

  const root = single("--root", v.root);
  const maxFileBytes = maxFileMb(single("--max-file-mb", v["max-file-mb"]));
  const allowBroadRoot = !!v["allow-broad-root"];

  if (command !== "loads" && command !== "why" && v.tool?.length) throw new UserError("--tool only applies to asitis loads and asitis why");
  if (command !== "why" && v.from?.length) throw new UserError(`--from only applies to asitis why${command === "loads" ? "; asitis loads takes the folder as its argument" : ""}`);
  if (command !== "budget" && v["if-contains"]?.length) throw new UserError("--if-contains only applies to asitis budget");
  if (command !== "budget" && (v.base?.length || v.head?.length)) throw new UserError(`--${v.base?.length ? "base" : "head"} only applies to asitis budget`);
  if (command !== "sends") {
    for (const flag of ["json", "md", "home"] as const) if (v[flag]) throw new UserError(`--${flag} only applies to asitis sends`);
    if (v.all && command !== "loads") throw new UserError("--all only applies to asitis loads and asitis sends");
  }
  if (command === "sends") return sendsArgs(v as Values, rest);
  if (command === "budget" || command === "loads" || command === "why") {
    for (const [flag, given] of [
      ["--fail-on", v["fail-on"]],
      ["--config", v.config],
      ["--baseline", v.baseline],
      ["--include", v.include],
      ["--fix-preview", v["fix-preview"]],
      ["--max-files", v["max-files"]],
    ] as const) {
      if (given?.length) throw new UserError(`${flag} only applies to asitis lint`);
    }
    if (v["write-baseline"]) throw new UserError("--write-baseline only applies to asitis lint");
    if (v.quiet) throw new UserError("--quiet only applies to asitis lint");
    if (v["annotate-notes"]) throw new UserError("--annotate-notes only applies to asitis lint");
    if (v["fail-on-hidden-security"]) throw new UserError("--fail-on-hidden-security only applies to asitis lint");
    if (v["allow-partial"]) throw new UserError("--allow-partial only applies to asitis lint");
    if (v.badge) throw new UserError("--badge only applies to asitis lint");
    if (v.notes) throw new UserError("--notes only applies to asitis lint");
    if (command === "loads" || command === "why") {
      if (command === "loads" && rest.length > 1) throw new UserError("asitis loads takes at most one folder, the one a session starts in");
      if (command === "why" && rest.length !== 1) throw new UserError(rest.length ? "asitis why takes one file at a time" : "asitis why needs a file, for example asitis why AGENTS.md");
      const tools: string[] = [];
      for (const t of (v.tool ?? []).flatMap((x) => x.split(","))) {
        const k = t.trim();
        if (!k) continue;
        if (!(LOADS_TOOLS as readonly string[]).includes(k)) throw new UserError(`--tool takes ${orList(LOADS_TOOLS)}, not ${shown(k)}`);
        if (!tools.includes(k)) tools.push(k);
      }
      const format = pick("--format", single("--format", v.format), ["text", "json"] as const, "text");
      if (command === "why") return { command: "why", file: rest[0]!, from: single("--from", v.from), root, tools, format, maxFileBytes, allowBroadRoot };
      if (v.all && format !== "text") throw new UserError("--all only applies to --format text");
      return { command: "loads", dir: rest[0], root, tools, all: !!v.all, format, maxFileBytes, allowBroadRoot };
    }
    if (rest.length > 1) throw new UserError("asitis budget takes at most one file; leave it out for the whole folder");
    const base = single("--base", v.base);
    const head = single("--head", v.head);
    if (head !== undefined && base === undefined) throw new UserError("--head needs --base: pass the commit to compare it with");
    const ifContains = single("--if-contains", v["if-contains"]);
    if (ifContains !== undefined && base === undefined) throw new UserError("--if-contains needs --base: it decides whether that comparison runs");
    if (ifContains !== undefined && !/^[0-9a-f]{40}$/.test(ifContains)) throw new UserError("--if-contains takes a full commit SHA (40 characters)");
    if (base !== undefined && rest.length) throw new UserError("--base compares the whole folder; leave out the file name");
    const format = pick("--format", single("--format", v.format), ["text", "json", "md"] as const, "text");
    if (format === "md" && base === undefined) throw new UserError("--format md only applies with --base; use text or json for one budget");
    return {
      command: "budget",
      path: rest[0],
      root,
      ...(base !== undefined ? { base } : {}),
      ...(head !== undefined ? { head } : {}),
      ...(ifContains !== undefined ? { ifContains } : {}),
      format,
      maxFileBytes,
      allowBroadRoot,
    };
  }
  if (command !== "lint") throw new UserError(`unknown command ${shown(command)}; the commands are lint, budget, loads, why and sends`);

  const format = pick("--format", single("--format", v.format), FORMATS, "text");
  const writeBaseline = !!v["write-baseline"];
  if (writeBaseline && format !== "json") throw new UserError("--write-baseline needs --format json");
  if (v["annotate-notes"] && format !== "github") throw new UserError("--annotate-notes only applies to --format github");
  const fp = single("--fix-preview", v["fix-preview"]);
  if (fp !== undefined && fp !== "all" && fp !== "safe") throw new UserError(`--fix-preview takes no value or =safe, not ${shown(fp)}`);
  if (v.badge && format !== "text") throw new UserError("--badge only applies to --format text");
  if (v.badge && fp !== undefined) throw new UserError("--badge cannot be combined with --fix-preview");
  if (v.notes && format !== "text") throw new UserError("--notes only applies to --format text; the other formats have every note already, and github takes --annotate-notes");
  if (v.notes && fp !== undefined) throw new UserError("--notes cannot be combined with --fix-preview");
  if (v.badge && writeBaseline) throw new UserError("--badge cannot be combined with --write-baseline");
  return {
    command: "lint",
    paths: rest,
    root,
    format,
    failOn: pick("--fail-on", single("--fail-on", v["fail-on"]), FAIL_ON, "error"),
    configPath: single("--config", v.config),
    baselinePath: single("--baseline", v.baseline),
    writeBaseline,
    include: includeList(v.include),
    fixPreview: fp as "safe" | "all" | undefined,
    maxFileBytes,
    maxFiles: maxFiles(single("--max-files", v["max-files"])),
    quiet: !!v.quiet,
    annotateNotes: !!v["annotate-notes"],
    allowBroadRoot,
    failOnHiddenSecurity: !!v["fail-on-hidden-security"],
    badge: !!v.badge,
    notes: !!v.notes,
    allowPartial: !!v["allow-partial"],
  };
}

type Values = Readonly<Record<string, string[] | string | boolean | undefined>>;

function sendsArgs(v: Values, rest: string[]): SendsArgs {
  for (const flag of ["config", "baseline", "include", "fix-preview", "max-files", "max-file-mb"]) {
    if ((v[flag] as string[] | undefined)?.length) throw new UserError(`--${flag} does not apply to asitis sends`);
  }
  for (const flag of ["write-baseline", "quiet", "annotate-notes", "fail-on-hidden-security", "badge", "notes"]) {
    if (v[flag]) throw new UserError(`--${flag} does not apply to asitis sends`);
  }
  if (rest.length > 1) throw new UserError("asitis sends takes one folder at a time");
  const root = single("--root", v["root"] as string[] | undefined);
  if (root !== undefined && rest.length) throw new UserError("give the folder either as an argument or with --root, not both");
  const dir = rest[0] ?? root;
  const home = !!v["home"];
  if (home && dir !== undefined) throw new UserError("use either --home or a folder, not both");
  const formatFlag = single("--format", v["format"] as string[] | undefined);
  const picked = [v["json"] ? "json" : "", v["md"] ? "md" : "", formatFlag ?? ""].filter(Boolean);
  if (new Set(picked).size > 1) throw new UserError("pick one output: --json, --md or --format");
  const format = pick("--format", picked[0], ["text", "json", "md"] as const, "text");
  return {
    command: "sends",
    dir,
    home,
    format,
    failOn: pick("--fail-on", single("--fail-on", v["fail-on"] as string[] | undefined), SENDS_FAIL_ON, "never"),
    all: !!v["all"],
    allowBroadRoot: !!v["allow-broad-root"],
    allowPartial: !!v["allow-partial"],
  };
}
