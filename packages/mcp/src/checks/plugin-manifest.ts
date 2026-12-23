// Plugin and marketplace manifests that install and then load nothing, or don't install (0.4.16).
//
// Runs with include "config". It reads .claude-plugin/, .codex-plugin/ and .cursor-plugin/ plugin.json
// and marketplace.json, .agents/plugins/marketplace.json, and for a Claude Code plugin its .mcp.json,
// its hook files and the MCP and hook files its manifest names. Scripts are never opened: the check
// only asks whether they exist.
//
// Claude Code behaviour was tested on 2.1.357 (23 December 2026) with small plugins, using
// claude plugin validate --strict, claude plugin install, claude plugin list and details, and one
// claude -p run for the working folder of hooks and MCP servers:
// - A source folder that is not there passes validate and fails to install ("Source path does not exist").
// - A source folder with no components installs, shows as enabled and has 0 of everything.
// - A component path without "./", an agents entry that is not a .md file, and a hooks, mcpServers,
//   lspServers or monitors path that is not a .json file, stop the whole plugin loading. A
//   missing path or one with ".." loads the rest and shows "partly loaded". For a marketplace entry's
//   own component paths, validate passes the missing ones.
// - skills/, commands/, agents/, hooks/ and .mcp.json inside .claude-plugin/ are not loaded, and neither
//   validate nor list says so.
// - skills/<group>/<name>/SKILL.md is not found: the scan looks one folder deep.
// - Hooks and stdio MCP servers start in the user's project folder, so "node ./server.js" looks there.
// Docs, read the same day: code.claude.com/docs/en/plugins/manifest-reference, /marketplace-reference,
// /create-marketplace and /loading; developers.openai.com/plugins/build/plugins (path rules);
// docs.grok.com/build/agents-window/reference/plugins (the .cursor-plugin format).
// Codex: a path it can't use is skipped with a log line only (resolve_manifest_path in
// codex-rs/plugin-materialization/src/manifest.rs, openai/codex at 11be221f5, 23 December 2026).

import path from "node:path";
import { q } from "../escape.js";
import { nodeAt, parseJsonMap, pointerKey, type JsonLocation, type JsonNode } from "../jsonmap.js";
import type { Issue } from "../lint.js";
import { UserError } from "../paths.js";
import { inTemplateFolder, inTestFolder } from "../places.js";
import { GITMODULES_FILE, submodulePaths } from "../policy/gitmodules.js";
import type { CheckContext, ProjectCheck } from "../project.js";
import { gitignored } from "../refs.js";

type Obj = Record<string, unknown>;
type Host = "claude" | "codex" | "cursor";
type Ptr = ReadonlyArray<string | number>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const join = (a: string, b: string): string => {
  const p = path.posix.normalize(path.posix.join(a || ".", b)).replace(/\/+$/, "");
  return p === "." ? "" : p;
};
const inside = (rel: string, root: string): boolean => !rel.startsWith("../") && rel !== ".." && (root === "" || rel === root || rel.startsWith(root + "/"));

/** At most this many manifests per run. */
const MAX_MANIFESTS = 2000;

const HOST_NAME: Record<Host, string> = { claude: "Claude Code", codex: "Codex", cursor: "Cursor" };
const PLUGIN_JSON = /^(?:(.*)\/)?\.(claude|codex|cursor)-plugin\/plugin\.json$/;
const MARKETPLACE_JSON = /^(?:(.*)\/)?(?:\.(claude|cursor)-plugin|\.agents\/plugins)\/marketplace\.json$/;

export const PLUGIN_MANIFEST_CHECK: ProjectCheck = {
  id: "plugin-manifest",
  include: "config",
  ready: true,
  run: async (ctx) => {
    const rels = await manifestPaths(ctx);
    if (!rels.length) return;
    const run = new Run(ctx);
    for (const rel of rels) {
      if (ctx.deadline.expired) return;
      await run.manifest(rel);
    }
    await run.claudePlugins();
    ctx.note(`Plugin scan: ${rels.length === 1 ? "1 manifest" : `${rels.length} manifests`} found (${rels.slice(0, 5).join(", ")}${rels.length > 5 ? ", ..." : ""}).`);
  },
};

async function manifestPaths(ctx: CheckContext): Promise<string[]> {
  const out = new Set<string>();
  const add = (rel: string): boolean => {
    if (out.size >= MAX_MANIFESTS || !(PLUGIN_JSON.test(rel) || MARKETPLACE_JSON.test(rel))) return false;
    if (!inTestFolder(rel) && !inTemplateFolder(rel.replace(/\/[^/]+\/[^/]+$/, "/x"))) out.add(rel);
    return true;
  };
  if (ctx.discovered) for (const n of ctx.walk?.names ?? []) add(n);
  else {
    for (const t of ctx.otherTargets) {
      const lex = ctx.sandbox.lexical(t);
      if (lex && lex.root === ctx.sandbox.primary && add(lex.rel)) ctx.claim(t);
    }
  }
  return [...out].sort();
}

/** A parsed JSON file and how to report on a value in it. */
interface JsonFile {
  rel: string;
  value: Obj;
  root: JsonNode;
  locate: (n: JsonNode) => JsonLocation;
  lines: string[];
}

/** Every listed name below the root, sorted, so "what is in this folder" is a range and not a scan. */
class Tree {
  private readonly sorted: string[];
  private lower: Map<string, string> | null = null;
  constructor(names: readonly string[], private readonly skipped: readonly string[]) {
    this.sorted = [...names].sort();
  }
  /** Paths below dir ("" for the root), relative to it. */
  under(dir: string): string[] {
    if (!dir) return this.sorted;
    const prefix = dir + "/";
    let lo = 0;
    let hi = this.sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.sorted[mid]! < prefix) lo = mid + 1;
      else hi = mid;
    }
    const out: string[] = [];
    for (let i = lo; i < this.sorted.length && this.sorted[i]!.startsWith(prefix); i++) out.push(this.sorted[i]!.slice(prefix.length));
    return out;
  }
  /** True when the walk did not look inside this folder (node_modules, dist). */
  unseen(dir: string): boolean {
    return this.skipped.some((s) => dir === s || dir.startsWith(s + "/"));
  }
  /** The spelling the repo uses, when it differs from rel only by case. */
  otherCase(rel: string): string | null {
    if (!this.lower) {
      this.lower = new Map();
      for (const n of this.sorted) {
        for (let p = n; p && p !== "."; p = path.posix.dirname(p)) {
          const k = p.toLowerCase();
          if (this.lower.has(k) && this.lower.get(k) === p) break;
          // Two spellings of one path: say nothing about either.
          this.lower.set(k, this.lower.has(k) ? "" : p);
        }
      }
    }
    const hit = this.lower.get(rel.toLowerCase());
    return hit && hit !== rel ? hit : null;
  }
}

/** One plugin entry of a marketplace that points at a folder in this repo. */
interface Entry {
  file: JsonFile;
  ptr: Ptr;
  value: Obj;
}

interface ClaudePlugin {
  root: string;
  manifest?: JsonFile;
  entries: Entry[];
}

/** Component keys that take paths, per host. The default location is what loads without the key. */
const FIELDS: Record<Host, ReadonlyMap<string, string>> = {
  claude: new Map([["skills", "skills"], ["commands", "commands"], ["agents", "agents"], ["hooks", "hooks/hooks.json"], ["mcpServers", ".mcp.json"], ["lspServers", ".lsp.json"], ["outputStyles", "output-styles"], ["workflows", "workflows"], ["themes", "themes"], ["monitors", "monitors/monitors.json"]]),
  codex: new Map([["skills", "skills"], ["mcpServers", ".mcp.json"], ["apps", ".app.json"], ["hooks", "hooks/hooks.json"]]),
  cursor: new Map([["skills", "skills"], ["rules", "rules"], ["commands", "commands"], ["agents", "agents"], ["hooks", "hooks/hooks.json"], ["mcpServers", "mcp.json"]]),
};

/** Keys of plugin.json whose paths must end in .json (mcpServers also takes .mcpb and .dxt bundles). */
const JSON_KEYS = new Set(["hooks", "mcpServers", "lspServers", "monitors"]);

/** Keys that make a plugin do something even with no component files. */
const DECLARES = ["skills", "commands", "agents", "hooks", "mcpServers", "lspServers", "outputStyles", "workflows", "themes", "monitors", "experimental", "dependencies", "channels", "types"];

/** The path strings of one component key, with where each one is. */
function pathsOf(field: string, v: unknown): Array<{ p: string; ptr: Ptr }> {
  if (typeof v === "string") return [{ p: v, ptr: [] }];
  if (Array.isArray(v)) return v.flatMap((x, i) => (typeof x === "string" ? [{ p: x, ptr: [i] }] : []));
  if (field === "commands" && isObj(v)) return Object.entries(v).flatMap(([k, c]) => (isObj(c) && typeof c["source"] === "string" ? [{ p: c["source"], ptr: [k, "source"] }] : []));
  return [];
}

/** Component keys of a manifest or an entry, with the ones under "experimental" lifted out. */
function components(value: Obj, host: Host): Array<{ field: string; v: unknown; ptr: Ptr }> {
  const out: Array<{ field: string; v: unknown; ptr: Ptr }> = [];
  for (const field of FIELDS[host].keys()) if (value[field] !== undefined) out.push({ field, v: value[field], ptr: [field] });
  const exp = value["experimental"];
  if (host === "claude" && isObj(exp)) for (const field of ["themes", "monitors"]) if (exp[field] !== undefined) out.push({ field, v: exp[field], ptr: ["experimental", field] });
  return out;
}

const SCRIPT_EXT = /\.(?:sh|bash|zsh|py|js|mjs|cjs|ts|mts|cts|rb|pl|ps1|php)$/i;
const PLUGIN_ROOT = /^\$\{?CLAUDE_PLUGIN_ROOT\}?\//;
/** Installed, built or downloaded after install, so not in the repo by design. */
const GENERATED = /(?:^|\/)(?:dist|build|out|target|bin|node_modules|\.venv|venv)(?:\/|$)/;
/** Flags that change the folder a command runs in, so a relative path is not the user's project's. */
const MOVES = /^(?:--directory|--cwd|--prefix|--dir|--chdir|--project|--root|-C|-c|-e|-m)(?:=|$)/;
const RUNNER = /^(?:sh|bash|zsh|dash|python\d?(?:\.\d{1,2})?|node|nodejs|deno|bun|tsx|ts-node|ruby|perl|php|pwsh|uv|npx|bunx)$/i;
/** A sample in the docs, often of another tool's plugin format. */
const EXAMPLES = /(?:^|\/)(?:examples?|samples?)(?:\/|$)/i;
/** Folder names people use for skills they don't want loaded. */
const PARKED = /^(?:[._].*|.*(?:archived?|deprecated|disabled|drafts?|wip|examples?|templates?|references?|tests?|fixtures?|experimental|legacy|shared|common|optional).*)$/i;

class Run {
  private readonly plugins = new Map<string, ClaudePlugin>();
  private readonly marketplaces = new Set<string>();
  private readonly elsewhere = new Set<string>();
  private readonly tree: Tree | null;
  private subs: Promise<string[]> | null = null;
  private readonly files = new Map<string, Promise<JsonFile | null>>();

  constructor(private readonly ctx: CheckContext) {
    // A walk that stopped early can't say what a folder lacks.
    this.tree = ctx.walk?.names && !ctx.walk.truncated ? new Tree(ctx.walk.names, ctx.walk.skippedDirs ?? []) : null;
  }

  // --- files ---------------------------------------------------------------------------------

  private read(rel: string, reportBroken = false): Promise<JsonFile | null> {
    let p = this.files.get(rel);
    if (!p) this.files.set(rel, (p = this.load(rel, reportBroken)));
    return p;
  }

  private async load(rel: string, reportBroken: boolean): Promise<JsonFile | null> {
    const { ctx } = this;
    if ((await ctx.sandbox.probe(rel, ctx.sandbox.primary.real)).state !== "ok") return null;
    let text: string;
    try {
      text = new TextDecoder("utf-8").decode((await ctx.sandbox.openAs("plugin-files", rel, { grants: ctx.include })).buf);
    } catch (e) {
      // Too large, or a file the manifest names that the read policy refuses.
      if (reportBroken && e instanceof UserError) ctx.note(`${rel}: not checked (${e.message.replace(/\.$/, "")}).`);
      return null;
    }
    const parsed = parseJsonMap(text, {});
    const lines = text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
    if (!parsed.ok) {
      if (reportBroken && text.trim()) {
        ctx.report(rel, { severity: "error", rule: "config-json-invalid", message: `Not valid JSON: ${parsed.message}. The plugin or marketplace does not load at all`, line: parsed.line, column: parsed.column }, { kind: "agent-config", lineText: (l) => lines[l - 1] ?? "" });
      }
      return null;
    }
    return isObj(parsed.value) ? { rel, value: parsed.value, root: parsed.root, locate: parsed.locate, lines } : null;
  }

  private emit(f: JsonFile, ptr: Ptr, issue: Omit<Issue, "line">): void {
    const at = f.locate(nodeAt(f.root, ptr.length ? "/" + ptr.map((p) => pointerKey(String(p))).join("/") : "") ?? f.root);
    const same = at.endLine === at.line;
    this.ctx.report(f.rel, { ...issue, line: at.line, column: at.column, endLine: at.line, endColumn: same ? at.endColumn : (f.lines[at.line - 1] ?? "").length + 1 }, { kind: "agent-config", lineText: (l) => f.lines[l - 1] ?? "" });
  }

  private async state(rel: string): Promise<"ok" | "missing" | "outside"> {
    return (await this.ctx.sandbox.probe(rel || ".", this.ctx.sandbox.primary.real)).state;
  }

  /** Missing here, and nothing says it is made later or lives in a submodule that isn't checked out. */
  private async gone(rel: string): Promise<boolean> {
    if ((await this.state(rel)) !== "missing") return false;
    // A folder pattern ("skills/") only matches folders, so ask about a file inside it too.
    if ((await gitignored(this.ctx.sandbox, this.ctx.include, rel)) || (await gitignored(this.ctx.sandbox, this.ctx.include, `${rel}/x`))) return false;
    return !(await this.submodules()).some((s) => rel === s || rel.startsWith(s + "/"));
  }

  private submodules(): Promise<string[]> {
    return (this.subs ??= (async () => {
      try {
        if ((await this.state(GITMODULES_FILE)) !== "ok") return [];
        return submodulePaths(new TextDecoder("utf-8").decode((await this.ctx.sandbox.openAs("gitmodules", GITMODULES_FILE)).buf));
      } catch {
        return [];
      }
    })());
  }

  private plugin(root: string): ClaudePlugin {
    let p = this.plugins.get(root);
    if (!p) this.plugins.set(root, (p = { root, entries: [] }));
    return p;
  }

  // --- manifests -----------------------------------------------------------------------------

  async manifest(rel: string): Promise<void> {
    const f = await this.read(rel, true);
    const pj = PLUGIN_JSON.exec(rel);
    if (pj) {
      const root = pj[1] ?? "";
      const host = pj[2] as Host;
      if (host === "claude") {
        // Kept even when it doesn't parse: the folder is still a plugin.
        const p = this.plugin(root);
        if (f) p.manifest = f;
      }
      // marketplace.json sorts before plugin.json, so it has been read by now.
      if (f && !this.elsewhere.has(root)) await this.componentPaths(f, [], f.value, root, host, false);
      return;
    }
    const m = MARKETPLACE_JSON.exec(rel)!;
    this.marketplaces.add(m[1] ?? "");
    if (f) await this.marketplace(f, m[1] ?? "", (m[2] as Host | undefined) ?? "codex");
  }

  private async marketplace(f: JsonFile, base: string, host: Host): Promise<void> {
    const list = f.value["plugins"];
    if (!Array.isArray(list)) return;
    const meta = f.value["metadata"];
    const pluginRoot = isObj(meta) ? str(meta["pluginRoot"]) : undefined;
    // Every plugin is in a folder of its own: a plugin.json next to this file is not one people install.
    if (list.length && list.every((e) => isObj(e) && typeof e["source"] === "string" && /[^./]/.test(e["source"]))) this.elsewhere.add(base);
    for (let i = 0; i < list.length; i++) {
      if (this.ctx.deadline.expired) return;
      const e = list[i];
      if (!isObj(e)) continue;
      const root = await this.source(f, i, e, base, host, pluginRoot);
      if (root === null) continue;
      if (host === "claude") this.plugin(root).entries.push({ file: f, ptr: ["plugins", i], value: e });
      if (host !== "codex") await this.componentPaths(f, ["plugins", i], e, root, host, true);
    }
  }

  /** The folder an entry points at, or null when it is elsewhere, unusable or not there. */
  private async source(f: JsonFile, i: number, e: Obj, base: string, host: Host, pluginRoot: string | undefined): Promise<string | null> {
    const s = e["source"];
    let p: string | undefined;
    let ptr: Ptr = ["plugins", i, "source"];
    if (typeof s === "string") p = s;
    else if (isObj(s) && host === "codex" && s["source"] === "local") {
      p = str(s["path"]);
      ptr = [...ptr, "path"];
    }
    if (!p) return null;
    const who = str(e["name"]) ? `plugin ${q(str(e["name"])!, 60)}` : `plugin ${i + 1}`;
    const bad = (message: string): null => {
      this.emit(f, ptr, { severity: "error", rule: "plugin-source-missing", message });
      return null;
    };
    const cannot = host === "codex" ? "so Codex skips the plugin" : host === "cursor" ? "so Cursor can't find the plugin" : `so claude plugin install fails for it`;
    let target: string;
    if (host === "cursor") {
      if (/^[a-z][a-z0-9+.-]*:|^git@/i.test(p)) return null;
      const rel = pluginRoot ? path.posix.join(pluginRoot, p) : p;
      target = join(base, rel);
      // A manifest kept in a subfolder may count from the repo's root (tldraw does), so either will do.
      if ((await this.state(target)) !== "ok" && (await this.state(join("", rel))) === "ok") return null;
    } else if (p.split(/[\\/]/).includes("..") && !p.includes(":")) return bad(`The source of ${who}, ${q(p, 80)}, contains "..", ${cannot}. Paths start at the folder that holds ${host === "codex" ? ".agents/" : ".claude-plugin/"}, not at marketplace.json, and can't leave it`);
    else if (p === "." || p.startsWith("./")) target = join(base, p);
    else if (host === "claude" && pluginRoot && !p.includes("/")) target = join(base, path.posix.join(pluginRoot, p));
    else {
      const remote = /^(?:https?:\/\/|git@|ssh:)/i.test(p);
      const there = !remote && !p.startsWith("/") && (await this.state(join(base, p))) === "ok";
      return bad(`The source of ${who}, ${q(p, 80)}, doesn't start with "./", ${cannot}. ${there ? `Write ${q(`./${p.replace(/^\/+/, "")}`, 80)}` : remote ? 'For a repository, write an object: { "source": "url", "url": ... }' : 'Write "./<folder>" for a folder in this repo, or { "source": "github", "repo": "owner/name" } for another one'}`);
    }
    if (!inside(target, base)) return null;
    if (await this.gone(target)) {
      const alt = pluginRoot && host === "claude" && p.startsWith("./") ? join(base, path.posix.join(pluginRoot, p)) : null;
      const hint = alt && (await this.state(alt)) === "ok"
        ? `metadata.pluginRoot applies only to bare names, so write ${q(p.replace(/^\.\//, ""), 60)} or ${q(`./${path.posix.relative(base || ".", alt)}`, 80)}`
        : this.caseHint(target, base) ?? "Fix the path, commit the folder, or remove the entry";
      return bad(`The source of ${who}, ${q(p, 80)}, is not in the repo, ${cannot}${host === "claude" ? ' with "Source path does not exist"' : ""}. ${hint}`);
    }
    if ((await this.state(target)) !== "ok") return null;
    this.caseIssue(f, ptr, "plugin-source-missing", `The source of ${who}, ${q(p, 80)}`, target, base);
    return target;
  }

  private caseHint(rel: string, root: string): string | null {
    const other = this.tree?.otherCase(rel);
    return other ? `The repo spells it ${q(`./${root ? other.slice(root.length + 1) : other}`, 80)}` : null;
  }

  /** Found, but only because this disk ignores case. */
  private caseIssue(f: JsonFile, ptr: Ptr, rule: string, what: string, rel: string, root: string): boolean {
    const hint = rel ? this.caseHint(rel, root) : null;
    if (!hint || !this.tree || this.tree.unseen(rel)) return false;
    this.emit(f, ptr, { severity: "warning", rule, message: `${what}, differs in case from the folder in the repo. It works on macOS and Windows and is missing on Linux. ${hint}` });
    return true;
  }

  // --- component paths -----------------------------------------------------------------------

  private async componentPaths(f: JsonFile, at: Ptr, value: Obj, root: string, host: Host, entry: boolean): Promise<void> {
    const app = HOST_NAME[host];
    for (const { field, v, ptr } of components(value, host)) {
      // The same mistake is usually made in the whole list: say it once per key, with the count.
      const refused: Array<{ where: Ptr; message: string }> = [];
      for (const one of pathsOf(field, v)) {
        const p = one.p;
        // A path in an entry's hooks is never read (Claude Code takes only an inline object there); validate says so.
        if (entry && host === "claude" && field === "hooks") continue;
        if (!p || /[$*{]/.test(p) || /^[a-z][a-z0-9+.-]*:/i.test(p)) continue;
        const where = [...at, ...ptr, ...one.ptr];
        const bad = (severity: "error" | "warning", message: string): void => this.emit(f, where, { severity, rule: "plugin-path-missing", message: `${field}: ${message}` });
        const target = join(root, p);
        const climbs = p.split(/[\\/]/).includes("..");
        if (host === "claude") {
          const refuse = entry ? "Claude Code refuses to install this plugin" : "Claude Code refuses the manifest and nothing in the plugin loads";
          if (field === "agents" && !/\.md$/i.test(p)) {
            refused.push({ where, message: `${q(p, 80)} is not a .md file, so ${refuse}. List the agent files one by one${join("", p) === "agents" ? ', or drop "agents", since the agents/ folder is read without it' : ""}` });
            continue;
          }
          if (!p.startsWith("./") && !(field === "skills" && p === ".")) {
            refused.push({ where, message: `${q(p, 80)} doesn't start with "./", so ${refuse}. ${climbs || p.startsWith("/") ? "Paths start at the plugin's folder and can't leave it" : await this.write(root, field, p, host)}` });
            continue;
          }
          if (!entry && JSON_KEYS.has(field) && !/\.(?:json|mcpb|dxt)$/i.test(p)) {
            refused.push({ where, message: `${q(p, 80)} is not a .json file, so ${refuse}. ${await this.write(root, field, p, host)}` });
            continue;
          }
        } else if (host === "codex") {
          if (!p.startsWith("./") || p === "./" || climbs) {
            // Codex then reads the default place, so this only hurts when there is nothing there.
            const std = FIELDS.codex.get(field)!;
            if ((await this.state(join(root, std))) === "missing") bad("warning", `Codex ignores ${q(p, 80)}, with only a line in its log: a path has to start with "./", name something below the plugin's folder and not contain "..". It then looks for ${std}${/\.json$/.test(std) ? "" : "/"}, which isn't there, so nothing loads. ${climbs || p === "./" ? `Move the files to ${std}${/\.json$/.test(std) ? "" : "/<name>/"}` : await this.write(root, field, p, host)}`);
            continue;
          }
        } else if (climbs || p.startsWith("/") || (await this.state(join(root, `.cursor-plugin/${p}`))) === "ok") continue; // no copy here to test how Cursor reads these
        if (climbs || !inside(target, root)) {
          bad("warning", `${q(p, 80)} leaves the plugin's folder, so ${app} doesn't load it. Only that folder is copied on install; move or copy the files into it`);
          continue;
        }
        if (await this.gone(target)) {
          const hint = this.caseHint(target, root) ?? (join("", p) === FIELDS[host].get(field) ? `Remove the key, or commit the ${/\.json$/.test(p) ? "file" : "folder"}` : await this.fix(root, field, p, host));
          bad("warning", `${q(p, 80)} is not in the plugin, so ${app} loads nothing from it. ${hint}`);
          continue;
        }
        if (this.caseIssue(f, where, "plugin-path-missing", `${field}: ${q(p, 80)}`, target, root)) continue;
        if (host === "claude" && field === "skills" && /\.md$/i.test(p)) {
          bad("warning", `${q(p, 80)} is a file, and Claude Code only takes folders here, so this skill doesn't load. Write ${q(path.posix.dirname(p), 80)}`);
        }
      }
      if (refused.length) this.emit(f, refused[0]!.where, { severity: "error", rule: "plugin-path-missing", message: `${field}: ${refused[0]!.message}${refused.length > 1 ? `. ${refused.length - 1} more in this list ${refused.length === 2 ? "has" : "have"} the same problem` : ""}` });
    }
  }

  /** p with "./" in front, in the form the key takes, and in the default folder if that is where it is. */
  private async better(root: string, field: string, p: string, host: Host): Promise<string> {
    let rel = join("", p);
    if (field === "skills" && /(?:^|\/)SKILL\.md$/i.test(rel)) rel = path.posix.dirname(rel);
    const base = path.posix.basename(FIELDS[host].get(field)!);
    // hooks, mcpServers and the like name a file, so "hooks/" means hooks/hooks.json.
    if (base.endsWith(".json") && !/\.\w+$/.test(rel)) rel = join(rel, base);
    const std = join(FIELDS[host].get(field)!, rel);
    if ((await this.state(join(root, rel))) !== "ok" && (await this.state(join(root, std))) === "ok") rel = std;
    return rel === "." ? "./" : `./${rel}`;
  }

  private async write(root: string, field: string, p: string, host: Host): Promise<string> {
    const b = await this.better(root, field, p, host);
    return `Write ${q(b, 80)}${(await this.gone(join(root, b))) ? ", and commit it: it isn't in the plugin either" : ""}`;
  }

  private async fix(root: string, field: string, p: string, host: Host): Promise<string> {
    const b = await this.better(root, field, p, host);
    return join("", b) !== join("", p) && (await this.state(join(root, b))) === "ok" ? `Write ${q(b, 80)}` : "Fix the path or commit the files";
  }

  // --- what a Claude Code plugin loads --------------------------------------------------------

  async claudePlugins(): Promise<void> {
    for (const p of [...this.plugins.values()].sort((a, b) => (a.root < b.root ? -1 : a.root > b.root ? 1 : 0))) {
      if (this.ctx.deadline.expired) return;
      this.names(p);
      if (this.tree && !this.tree.unseen(p.root) && (p.manifest || p.entries.length)) {
        const files = this.tree.under(p.root);
        const misplaced = this.misplaced(p, files);
        await this.loadsNothing(p, files, misplaced);
        this.deepSkills(p, files);
      }
      await this.scripts(p);
    }
  }

  private names(p: ClaudePlugin): void {
    const own = p.manifest && str(p.manifest.value["name"]);
    if (!own) return;
    const underOwn = new Set(p.entries.filter((e) => e.value["name"] === own).map((e) => e.file));
    for (const e of p.entries) {
      const listed = str(e.value["name"]);
      if (!listed || listed === own) continue;
      // Two entries for one folder, one of them under its own name: a bundle and a subset of it.
      if (underOwn.has(e.file)) continue;
      this.emit(e.file, [...e.ptr, "name"], {
        severity: "info",
        rule: "plugin-name-mismatch",
        message: `Listed as ${q(listed, 60)}, but its plugin.json says ${q(own, 60)}. People install it with the first name and get its skills and commands under the second (/${own}:...), and installing ${q(own, 60)} fails with "not found in marketplace". Use one name in both`,
      });
    }
  }

  /** The file to report on for a whole plugin: its plugin.json, or the entry that lists it. */
  private home(p: ClaudePlugin): { f: JsonFile; ptr: Ptr } | null {
    if (p.manifest) return { f: p.manifest, ptr: ["name"] };
    const e = p.entries[0];
    return e ? { f: e.file, ptr: [...e.ptr, "source"] } : null;
  }

  private declared(p: ClaudePlugin): Array<{ value: Obj; entry: boolean }> {
    return [...(p.manifest ? [{ value: p.manifest.value, entry: false }] : []), ...p.entries.map((e) => ({ value: e.value, entry: true }))];
  }

  private misplaced(p: ClaudePlugin, files: readonly string[]): boolean {
    const home = this.home(p);
    // An entry can point at .claude-plugin/ itself; then its skills/ is where it should be.
    if (!p.manifest || !home || this.plugins.has(join(p.root, ".claude-plugin"))) return false;
    const listed = this.declared(p).flatMap(({ value }) => components(value, "claude").flatMap((c) => pathsOf(c.field, c.v).map((x) => join("", x.p))));
    const own = new Set(files);
    const found = new Map<string, number>();
    for (const n of files) {
      if (!n.startsWith(".claude-plugin/")) continue;
      const kind = componentKind(n.slice(".claude-plugin/".length));
      // A path in the manifest may point in here, and then it loads.
      // The same file at the root is the copy that loads.
      if (kind && kind !== "bin/" && !own.has(n.slice(".claude-plugin/".length)) && !listed.some((l) => n === l || n.startsWith(l + "/"))) found.set(kind, (found.get(kind) ?? 0) + 1);
    }
    if (!found.size) return false;
    const what = [...found.keys()].map((k) => `.claude-plugin/${k}`).join(", ");
    this.emit(home.f, home.ptr, {
      severity: "warning",
      rule: "plugin-component-misplaced",
      message: `${what} ${found.size > 1 ? "are" : "is"} inside .claude-plugin/, where Claude Code reads only the manifest, so ${found.size > 1 ? "they don't" : "it doesn't"} load. Move ${found.size > 1 ? "them" : "it"} up one level, next to .claude-plugin/`,
    });
    return true;
  }

  private async loadsNothing(p: ClaudePlugin, files: readonly string[], misplaced: boolean): Promise<void> {
    const home = this.home(p);
    // An empty folder is not in git: a submodule that isn't checked out, or work in progress.
    if (!home || misplaced || !files.length) return;
    // A plugin.json next to a marketplace that doesn't list it: nobody installs that folder.
    if (!p.entries.length && this.marketplaces.has(p.root)) return;
    if (EXAMPLES.test(p.root)) return;
    if (this.declared(p).some(({ value }) => DECLARES.some((k) => value[k] !== undefined && !(Array.isArray(value[k]) && !(value[k] as unknown[]).length)))) return;
    if (files.some((n) => componentKind(n) !== null || n === "SKILL.md")) return;
    if (this.ctx.walk?.skippedSymlinks) return; // a component folder may be one of the links not followed
    for (const d of ["skills/x/SKILL.md", "commands/x.md", "agents/x.md", "hooks/hooks.json", ".mcp.json"]) if (await gitignored(this.ctx.sandbox, this.ctx.include, join(p.root, d))) return;
    const deeper = files.find((n) => n.endsWith("/.claude-plugin/plugin.json"));
    const claudeDir = files.some((n) => /^\.claude\/(?:skills\/[^/]+\/SKILL|commands\/.+|agents\/.+)\.md$/i.test(n));
    const hint = deeper
      ? `There is a plugin one level down in ${q(path.posix.dirname(path.posix.dirname(deeper)), 80)}; point the source there`
      : claudeDir
        ? 'Its skills and commands are in .claude/, which a plugin doesn\'t read; move them to the plugin\'s folder, or list them ("skills": ["./.claude/skills"])'
        : "Add a skills/, commands/, agents/ or hooks/ folder or an .mcp.json, or name them in plugin.json";
    this.emit(home.f, home.ptr, {
      severity: "warning",
      rule: "plugin-loads-nothing",
      message: `The plugin in ${q(p.root || ".", 80)} has no skills, commands, agents, hooks or servers where Claude Code looks, so it installs, shows as enabled and does nothing. ${hint}`,
    });
  }

  private deepSkills(p: ClaudePlugin, files: readonly string[]): void {
    const home = this.home(p);
    if (!home) return;
    const has = new Set(files.filter((n) => /(?:^|\/)SKILL\.md$/i.test(n)).map((n) => path.posix.dirname(n)));
    const roots = ["skills", ...this.declared(p).flatMap((d) => pathsOf("skills", d.value["skills"]).map((x) => join("", x.p)))];
    // Many repos keep drafts, translations or optional skills one level down on purpose. When not one
    // skill loads, it isn't on purpose.
    if ([...has].some((d) => d === "." || roots.some((r) => d === r || path.posix.dirname(d) === (r || ".")))) return;
    const lost = [...has].filter((d) => {
      const parts = d.split("/");
      return parts[0] === "skills" && parts.length > 2 && !parts.slice(1).some((x) => PARKED.test(x));
    });
    if (!lost.length) return;
    const groups = [...new Set(lost.map((d) => path.posix.dirname(d)))].sort();
    this.emit(home.f, home.ptr, {
      severity: "warning",
      rule: "plugin-skill-too-deep",
      message: `${lost.length === 1 ? "1 skill is" : `${lost.length} skills are`} more than one folder below skills/ (${q(`${lost.sort()[0]}/SKILL.md`, 90)}${lost.length > 1 ? ", ..." : ""}), and Claude Code only looks at skills/<name>/SKILL.md, so none of the plugin's skills load. Move ${lost.length === 1 ? "it" : "them"} up, or list the folder${groups.length > 1 ? "s" : ""} in plugin.json: "skills": [${groups.slice(0, 3).map((g) => `"./${g}"`).join(", ")}${groups.length > 3 ? ", ..." : ""}]`,
    });
  }

  // --- scripts -------------------------------------------------------------------------------

  private async scripts(p: ClaudePlugin): Promise<void> {
    if (!p.manifest && !p.entries.length) return;
    const m = p.manifest?.value;
    // MCP servers: .mcp.json first, then what the manifest declares; a later name replaces an earlier one.
    const servers = new Map<string, { f: JsonFile; ptr: Ptr; cfg: Obj }>();
    const addServers = (f: JsonFile | null, at: Ptr, v: unknown): void => {
      if (f && isObj(v)) for (const [k, cfg] of Object.entries(v)) if (isObj(cfg)) servers.set(k, { f, ptr: [...at, k], cfg });
    };
    const mcpFile = async (rel: string): Promise<void> => {
      const f = await this.read(rel);
      if (f) addServers(f, isObj(f.value["mcpServers"]) ? ["mcpServers"] : [], isObj(f.value["mcpServers"]) ? f.value["mcpServers"] : f.value);
    };
    await mcpFile(join(p.root, ".mcp.json"));
    const mcp = m?.["mcpServers"];
    for (const [i, v] of (Array.isArray(mcp) ? mcp : [mcp]).entries()) {
      const at: Ptr = Array.isArray(mcp) ? ["mcpServers", i] : ["mcpServers"];
      if (typeof v === "string" && inside(join(p.root, v), p.root)) await mcpFile(join(p.root, v));
      else if (p.manifest) addServers(p.manifest, at, v);
    }
    for (const [name, s] of servers) await this.server(p, name, s.f, s.ptr, s.cfg);

    const std = join(p.root, "hooks/hooks.json");
    const hookFiles = new Set([std]);
    const hooks = m?.["hooks"];
    for (const [i, v] of (Array.isArray(hooks) ? hooks : [hooks]).entries()) {
      if (typeof v === "string" && inside(join(p.root, v), p.root)) hookFiles.add(join(p.root, v));
      else if (isObj(v) && p.manifest) await this.hooks(p, p.manifest, Array.isArray(hooks) ? ["hooks", i] : ["hooks"], v, true);
    }
    for (const rel of hookFiles) {
      const f = await this.read(rel);
      // hook-script-missing (claude-config.ts) already looks for the scripts of the standard file.
      if (f && isObj(f.value["hooks"])) await this.hooks(p, f, ["hooks"], f.value["hooks"], rel !== std || !p.manifest);
    }
  }

  private async server(p: ClaudePlugin, name: string, f: JsonFile, ptr: Ptr, cfg: Obj): Promise<void> {
    const command = str(cfg["command"]);
    if (!command || cfg["cwd"] !== undefined) return;
    const args = Array.isArray(cfg["args"]) ? cfg["args"] : [];
    const words = [command, ...args.map((a) => (typeof a === "string" ? a : ""))];
    const at = (i: number): Ptr => (i === 0 ? [...ptr, "command"] : [...ptr, "args", i - 1]);
    const moved = args.some((a) => typeof a === "string" && MOVES.test(a));
    for (let i = 0; i < words.length; i++) {
      const w = words[i]!;
      if (PLUGIN_ROOT.test(w) && (i === 0 || SCRIPT_EXT.test(w))) await this.bundled(p, f, at(i), w, `MCP server ${q(name, 60)}`, "never starts");
      else if (!moved && (i === 0 ? /^\.{1,2}\/|\//.test(w) : SCRIPT_EXT.test(w))) await this.relative(p, f, at(i), w, `MCP server ${q(name, 60)}`, "doesn't start");
    }
  }

  private async hooks(p: ClaudePlugin, f: JsonFile, at: Ptr, hooks: Obj, missingToo: boolean): Promise<void> {
    for (const [event, groups] of Object.entries(hooks)) {
      if (!Array.isArray(groups)) continue;
      for (let g = 0; g < groups.length; g++) {
        const list = isObj(groups[g]) ? (groups[g] as Obj)["hooks"] : undefined;
        if (!Array.isArray(list)) continue;
        for (let h = 0; h < list.length; h++) {
          const cmd = isObj(list[h]) ? str((list[h] as Obj)["command"]) : undefined;
          if (!cmd || cmd.length > 4000) continue;
          const args = (list[h] as Obj)["args"];
          // A command that tests for its script first knows it may not be there. One that runs cd first
          // is safe too: only the first command of the line is read below.
          if (/(?:\[\[?|\btest)\s+!?\s*-[a-z]\b/.test(cmd)) continue;
          const words = Array.isArray(args) ? [cmd, ...args.filter((a): a is string => typeof a === "string")] : shellWords(cmd);
          const where = [...at, event, g, "hooks", h, "command"];
          const what = `This ${event} hook`;
          const lead = RUNNER.test(path.posix.basename(words[0] ?? "")) ? words.slice(1).find((w) => !w.startsWith("-")) : words[0];
          for (const w of words) {
            if (!PLUGIN_ROOT.test(w)) continue;
            if (missingToo || leaves(p.root, w)) await this.bundled(p, f, where, w, what, "fails every time");
          }
          if (lead && !PLUGIN_ROOT.test(lead) && (SCRIPT_EXT.test(lead) || lead.startsWith("./")) && !words.some((w) => MOVES.test(w))) await this.relative(p, f, where, lead, what, "fails every time");
        }
      }
    }
  }

  /** ${CLAUDE_PLUGIN_ROOT}/x: it has to be in the plugin's own folder. */
  private async bundled(p: ClaudePlugin, f: JsonFile, ptr: Ptr, word: string, what: string, effect: string): Promise<void> {
    const rest = word.replace(PLUGIN_ROOT, "");
    if (!rest || /[$`*?{}]/.test(rest)) return;
    if (leaves(p.root, word)) {
      // The marketplace root as a plugin can't be left inside the repo; a plugin in a subfolder can.
      this.emit(f, ptr, { severity: "warning", rule: "plugin-script-path", message: `${what} uses ${q(word, 90)}, which is outside the plugin's folder. Only that folder is copied when someone installs the plugin, so the file isn't there and it ${effect}. Move the file into the plugin` });
      return;
    }
    const rel = join(p.root, rest);
    if (GENERATED.test(rest) || !(await this.gone(rel))) return;
    this.emit(f, ptr, { severity: "warning", rule: "plugin-script-missing", message: `${what} uses ${q(word, 90)}, which is not in the plugin, so it ${effect}. ${this.caseHint(rel, p.root) ?? "Commit the file or fix the path"}` });
  }

  /** A relative path: it starts in the user's project, so a file the plugin ships is never found. */
  private async relative(p: ClaudePlugin, f: JsonFile, ptr: Ptr, word: string, what: string, effect: string): Promise<void> {
    if (/[$`~*?{}\\]|:\/\//.test(word) || word.startsWith("/") || word.startsWith("-") || word.startsWith("@")) return;
    const rel = join(p.root, word);
    if (!rel || !inside(rel, p.root)) return;
    // Only a file the plugin really ships: anything else may be meant for the user's project.
    const probe = await this.ctx.sandbox.probe(rel, this.ctx.sandbox.primary.real);
    if (probe.state !== "ok" || (this.tree && !this.tree.unseen(rel) && this.tree.under(rel).length)) return;
    this.emit(f, ptr, { severity: "warning", rule: "plugin-script-path", message: `${what} runs ${q(word, 80)}, a file in the plugin, but Claude Code starts it in the user's project folder, where that path doesn't exist, so it ${effect} once the plugin is installed. Write ${q(`\${CLAUDE_PLUGIN_ROOT}/${path.posix.normalize(word)}`, 100)}` });
  }
}

/** Which component a path relative to a plugin root (or to .claude-plugin/) is, as a folder or file name, or null. */
function componentKind(n: string): string | null {
  const m = /^(skills|commands|agents|output-styles)\/.+\.md$/i.exec(n) ?? /^(hooks)\/hooks\.json$/.exec(n) ?? /^(workflows)\/.+\.js$/.exec(n) ?? /^(themes)\/.+\.json$/.exec(n) ?? /^(monitors)\/monitors\.json$/.exec(n) ?? /^(bin)\/.+/.exec(n);
  if (m) return `${m[1]!}/`;
  return n === ".mcp.json" || n === ".lsp.json" ? n : null;
}

function leaves(root: string, word: string): boolean {
  return !inside(path.posix.normalize(word.replace(PLUGIN_ROOT, "")), "") || !inside(join(root, word.replace(PLUGIN_ROOT, "")), root);
}

/** The words of the first command in a shell line, quotes removed and leading VAR=value dropped. */
function shellWords(cmd: string): string[] {
  const seg = cmd.split(/&&|\|\||;|\||\n/)[0] ?? "";
  const out: string[] = [];
  let cur = "";
  let quote = "";
  let open = false;
  for (const c of seg) {
    if (quote) {
      if (c === quote) quote = "";
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      open = true;
    } else if (/\s/.test(c)) {
      if (cur || open) out.push(cur);
      cur = "";
      open = false;
    } else cur += c;
  }
  if (cur) out.push(cur);
  while (out.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(out[0]!)) out.shift();
  return out;
}
