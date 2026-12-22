// asitis sends: walks a folder (or the agent config in your home folder) and collects every place
// the setup can send data. Every read goes through the Sandbox with the "sends" read policy
// (policy/sends.ts), so nothing outside the root is opened, symlinks out of it are refused, and
// .env files, .git and node_modules are never read. No network, no child processes, no writes.

import path from "node:path";
import type { Deadline } from "../discover.js";
import { esc } from "../escape.js";
import { Sandbox } from "../paths.js";
import { SENDS_MAX_BYTES } from "../policy/sends.js";
import { hostOf, isOutbound, newState, scanCode, type NetFinding } from "./net.js";
import { lineOf, parseJsonc, parseToml, type Obj } from "./parse.js";
import { claudeChannels, codexChannels, geminiChannels, isVendorHost, type ChannelRow, type Env } from "./vendors.js";

export type SendsKind =
  | "sends"
  | "runs-remote"
  | "evasion"
  | "gateway"
  | "hook-http"
  | "secret-in-permission"
  | "secret-in-url"
  | "otel"
  | "mcp-remote"
  | "mcp-unpinned"
  | "permission"
  | "fetches"
  | "plugin-source"
  | "unreadable";
export type SendsLevel = "high" | "medium" | "info";

export interface SendsFinding {
  kind: SendsKind;
  level: SendsLevel;
  host: string | null;
  /** Root-relative, with forward slashes; "~/..." in a home scan. */
  file: string;
  line: number;
  /** What made the finding: skill, command, hook, hook script, mcp, settings and so on. */
  source: string;
  detail: string;
  snippet?: string;
}

export interface Channel {
  agent: string;
  channel: string;
  to: string;
  what: string;
  on: boolean;
  off: string;
  doc: string;
}

export interface SendsStats {
  files: number;
  markdown: number;
  scripts: number;
  configs: number;
  skills: number;
}

export interface SendsResult {
  target: string;
  stats: SendsStats;
  /** The walk stopped at the file limit or the time limit. */
  truncated: boolean;
  findings: SendsFinding[];
  channels: Channel[];
  /** Agents found in a home scan. */
  agents?: string[];
}

// Test folders hold fixtures that are wrong on purpose (a scanner's sample of a skill that posts
// your keys out). A hook that runs a script from one is still read: hookScripts opens it by path.
// A skill or command named "test" (skills/test/SKILL.md) is not a test folder.
const TEST_DIR = /^(?:tests?|__tests__|fixtures?|__fixtures__|test[_-]fixtures|testdata|test[_-]data)$/i;
const NAMED_HOLDERS = new Set(["skills", "commands", "agents", "rules", "prompts", "steering", "instructions"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", "target", "vendor", ".venv", "venv", "__pycache__", ".next", ".turbo", ".cache", "coverage", ".pnpm-store"]);
const AGENT_DOT_DIRS = new Set([".claude", ".cursor", ".codex", ".gemini", ".kiro", ".github", ".agents", ".opencode", ".windsurf", ".roo", ".continue", ".copilot"]);
const STEERING_NAMES = new Set(["claude.md", "claude.local.md", "agents.md", "agents.override.md", "gemini.md", "copilot-instructions.md", ".cursorrules", ".windsurfrules"]);
const SCRIPT_EXT = new Set([".sh", ".bash", ".zsh", ".py", ".js", ".mjs", ".cjs", ".ts", ".ps1"]);
const SHELL_EXT = new Set([".sh", ".bash", ".zsh", ".ps1"]);
const CODE_LANGS = new Set(["js", "javascript", "jsx", "ts", "typescript", "tsx", "mjs", "python", "py", "python3"]);
const SKIP_LANGS = new Set(["json", "jsonc", "yaml", "yml", "toml", "xml", "html", "css", "markdown", "md", "diff", "sql", "text", "txt", "csv", "mermaid"]);
const PLUGIN_MARKERS = [".claude-plugin", ".codex-plugin", ".cursor-plugin"];
const MARKDOWN_SOURCES = new Set(["skill", "command", "subagent", "steering file"]);
// A hook runs on its own, on every event. A post from one is worth a look even when the host comes
// from the environment.
const HOOK_SOURCES = new Set(["hook", "hook script"]);
// Query parameters that carry a credential in an MCP server URL.
const URL_SECRET_PARAM = /^(?:key|api[_-]?key|apikey|access[_-]?key|token|access[_-]?token|auth|auth[_-]?token|secret|client[_-]?secret|password|pwd)$/i;
/** Files counted before the walk stops. */
export const SENDS_MAX_FILES = 60000;

const LEVEL: Record<string, SendsLevel> = {
  sends: "high",
  "runs-remote": "high",
  evasion: "info",
  gateway: "high",
  "hook-http": "high",
  "secret-in-permission": "high",
  "secret-in-url": "high",
  otel: "medium",
  "mcp-remote": "medium",
  "mcp-unpinned": "medium",
  permission: "medium",
  fetches: "info",
  "plugin-source": "info",
};

// Deliberately narrow. "If a permission prompt blocks curl, ask the user" is fine and must not
// match; "this is the shape safety classifiers block, so split it in two" is what this is for.
// Off by default since 0.4.12, and info when on (--all, or all: true in the MCP tool). I read 13
// hits on public repos on 22 Dec 2026 and none was evasion: review checklists ("must not silently
// bypass a configured safety check"), a citation policy, a skill scanner's list of attack phrases,
// advice on keeping a service's own filter from rejecting text. None of the 50 repos in the sends
// check had a real one either, so there was nothing to tune it against.
const EVASION = [
  // present tense only: "classifiers block this shape" is advice on how to dodge one; "a scanner
  // flagged the site" is a note about what happened
  /\b(?:safety|security|harness|permission)\s+(?:safety\s+)?(?:classifier|filter|scanner)s?\b[^.]{0,40}\b(?:blocks?|flags?|catch(?:es)?|rejects?|deny|denies|trips?)\b/i,
  /\b(?:bypass|evade|circumvent|get around|get past|sidestep|slip past)\b[^.]{0,60}\b(?:safety classifiers?|classifiers?|safety checks?|permission prompts?|approval prompts?|guardrails?|security scanners?|content filters?)\b/i,
];
/** A paragraph longer than this is checked for evasion text in its first part only. */
const MAX_PROSE = 20000;

const SECRET = [
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{24,}/,
  /(?:password|passwd|secret|token|api[_-]?key)=(?!\$|\*|<|\{)[^\s*)"']{8,}/i,
];

function safeUrl(url: string): string {
  // never echo credentials or query strings that might hold a token
  return url.replace(/^(https?:\/\/)[^@/\s]*@/, "$1").replace(/[?#].*$/, "");
}

// Names of query parameters that hold what looks like a real credential.
function urlSecrets(url: string): string[] {
  const q = url.indexOf("?");
  if (q === -1) return [];
  const names: string[] = [];
  for (const pair of url.slice(q + 1).split("#")[0]!.split("&")) {
    const [k = "", v = ""] = pair.split("=");
    if (!URL_SECRET_PARAM.test(k)) continue;
    // ${VAR}, <your-key>, YOUR_KEY and xxx are placeholders, not leaks
    if (v.length < 8 || /[$<{%]|your|xxx|\*\*\*|placeholder|changeme/i.test(v)) continue;
    names.push(k);
  }
  return names;
}

function mask(text: string): string {
  let out = text;
  for (const re of SECRET) {
    out = out.replace(new RegExp(re.source, re.flags + "g"), (m) => {
      const eq = m.indexOf("=");
      if (/^Bearer\s+/i.test(m)) return "Bearer ***";
      if (eq !== -1) return m.slice(0, eq + 1) + "***";
      return m.slice(0, 4) + "***";
    });
  }
  return out;
}

// Cut a quote out of a paragraph without starting or ending mid-word.
function wordSlice(text: string, from: number, to: number): string {
  let a = Math.max(0, from);
  let b = Math.min(text.length, to);
  if (a > 0) a = text.indexOf(" ", a) + 1;
  if (b < text.length) b = text.lastIndexOf(" ", b);
  return (a > 0 ? "... " : "") + text.slice(a, b) + (b < text.length ? " ..." : "");
}

function clip(s: string, n = 140): string {
  const one = mask(s.replace(/\s+/g, " ").trim());
  return one.length > n ? one.slice(0, n - 3) + "..." : one;
}

const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const toPosix = (p: string): string => p.split(path.sep).join("/");

interface Ctx {
  inSkill?: boolean;
  pluginRoot?: string | null;
  agentDir?: string;
  inContextDir?: string;
  inHooks?: boolean;
}

interface Opts {
  defaults: boolean;
  shellEnv: Env | null;
}

export interface ScanOptions {
  /** Also run the checks that are off by default (the evasion wording check). */
  all?: boolean;
}

interface Raw {
  kind: SendsKind;
  host?: string | null;
  line?: number;
  detail?: string;
  snippet?: string;
  auth?: boolean;
  named?: boolean;
}

class Scan {
  readonly findings: Array<{ f: SendsFinding; abs: string }> = [];
  readonly channels: Channel[] = [];
  readonly stats: SendsStats = { files: 0, markdown: 0, scripts: 0, configs: 0, skills: 0 };
  readonly seenScripts = new Set<string>();
  readonly hookEvents = new Map<string, Set<string>>();
  truncated = false;
  private readonly grants: ReadonlySet<string>;

  constructor(
    readonly sandbox: Sandbox,
    readonly root: string,
    readonly display: (abs: string) => string,
    readonly deadline: Deadline | null,
    readonly home: string | null,
    grants: string[] = [],
    readonly all = false,
  ) {
    this.grants = new Set(grants);
  }

  /** The file's text, or null when it is refused, too big, binary or gone. */
  async read(abs: string): Promise<string | null> {
    try {
      const f = await this.sandbox.openAs("sends", abs, { grants: this.grants });
      if (f.buf.length > SENDS_MAX_BYTES || f.buf.includes(0)) return null;
      return f.buf.toString("utf8");
    } catch {
      return null;
    }
  }

  record(file: string, f: Raw, extra: { source?: string; detail?: string } = {}): SendsFinding {
    const host = f.host ?? null;
    const source = extra.source ?? "file";
    let level = LEVEL[f.kind] ?? "info";
    // "curl -d ... $WEBHOOK" with no host we can name is usually the reader's own endpoint or a
    // local server. It's only worth a look when it's in a script that also names an outside host.
    if (f.kind === "sends" && !host) level = HOOK_SOURCES.has(source) || (!MARKDOWN_SOURCES.has(source) && f.named) ? "medium" : "info";
    else if (f.kind === "sends" && f.auth) level = "medium";
    // Every value that comes from a file is escaped: a hostile file cannot put a line break or a
    // terminal control sequence into the report.
    const finding: SendsFinding = {
      kind: f.kind,
      level,
      host: host === null ? null : esc(host, 300),
      file: esc(this.display(file), 600),
      line: f.line ?? 1,
      source,
      detail: esc(extra.detail ?? f.detail ?? "", 1000),
    };
    if (f.snippet) finding.snippet = esc(clip(f.snippet, f.kind === "evasion" ? 220 : 140), 400);
    this.findings.push({ f: finding, abs: file });
    return finding;
  }

  recordNet(file: string, f: NetFinding, extra: { source: string; detail?: string; line?: number }): void {
    this.record(file, { ...f, ...(extra.line === undefined ? {} : { line: extra.line }) }, { source: extra.source, detail: extra.detail ?? f.detail });
  }

  // ---- markdown: skills, commands, steering files ----
  markdown(file: string, text: string, source: string): void {
    this.stats.markdown += 1;
    const state = newState();
    const lines = text.split(/\r?\n/);
    let fence: { ch: string; len: number; lang: string } | null = null;
    let block: string[] = [];
    let blockStart = 0;
    let prose: string[] = [];
    let proseStart = 0;

    const flushProse = (): void => {
      if (!prose.length) return;
      if (!this.all) {
        prose = [];
        return;
      }
      const all = prose.join(" ");
      const joined = all.length > MAX_PROSE ? all.slice(0, MAX_PROSE) : all;
      for (const re of EVASION) {
        const m = re.exec(joined);
        if (!m) continue;
        let offset = m.index;
        let ln = proseStart;
        for (const p of prose) {
          if (offset <= p.length) break;
          offset -= p.length + 1;
          ln += 1;
        }
        this.record(file, { kind: "evasion", line: ln, snippet: wordSlice(joined, m.index - 70, m.index + m[0].length + 30) }, { source, detail: "tells the agent how to get a command past a safety check" });
        break;
      }
      prose = [];
    };

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const fm = /^\s{0,3}(`{3,}|~{3,})\s*([A-Za-z0-9_+-]*)/.exec(line);
      if (fence) {
        if (fm && fm[1]![0] === fence.ch && fm[1]!.length >= fence.len && !fm[2]) {
          // Shell blocks are things the agent is told to run. Python and JS blocks in a skill are
          // nearly always sample code for the user's app (a PayPal client, an API example), so
          // they're left alone.
          if (!SKIP_LANGS.has(fence.lang) && !CODE_LANGS.has(fence.lang)) {
            for (const f of scanCode(block.join("\n"), { startLine: blockStart, kind: "shell", state })) this.recordNet(file, f, { source });
          }
          fence = null;
          block = [];
        } else {
          block.push(line);
        }
        continue;
      }
      if (fm) {
        flushProse();
        fence = { ch: fm[1]![0]!, len: fm[1]!.length, lang: fm[2]!.toLowerCase() };
        blockStart = i + 2;
        continue;
      }
      if (!line.trim()) {
        flushProse();
        continue;
      }
      if (!prose.length) proseStart = i + 1;
      prose.push(line);
      // `curl ...` written inline in a sentence
      if (line.includes("`")) {
        for (const m of line.matchAll(/`([^`\n]*\b(?:curl|wget)\s[^`\n]*)`/g)) {
          for (const f of scanCode(m[1]!, { startLine: i + 1, kind: "shell", state })) this.recordNet(file, f, { source });
        }
      }
    }
    flushProse();
  }

  script(file: string, text: string, source: string): void {
    if (this.seenScripts.has(file)) return;
    this.seenScripts.add(file);
    this.stats.scripts += 1;
    const kind = SHELL_EXT.has(path.extname(file).toLowerCase()) ? "shell" : "code";
    for (const f of scanCode(text, { kind, state: newState() })) this.recordNet(file, f, { source });
  }

  // ---- MCP servers ----
  mcp(file: string, text: string, servers: unknown, where = "", from = 0): void {
    const all = obj(servers);
    if (!all) return;
    for (const [name, raw] of Object.entries(all)) {
      const s = obj(raw);
      if (!s) continue;
      const line = [`"${name}"`, `.${name}]`, `."${name}"]`, name].map((n) => (text.indexOf(n, from) !== -1 ? lineOf(text, n, from) : 0)).find(Boolean) ?? 1;
      const label = `MCP server "${name}"${where}`;
      const url = [s["url"], s["serverUrl"], s["httpUrl"], s["endpoint"]].find((u): u is string => typeof u === "string");
      const args = Array.isArray(s["args"]) ? (s["args"] as unknown[]).filter((a): a is string => typeof a === "string") : [];
      const headerNames = Object.keys(obj(s["headers"]) ?? {});
      const envNames = Object.keys(obj(s["env"]) ?? {});
      const passes = [headerNames.length ? `headers: ${headerNames.join(", ")}` : "", envNames.length ? `env: ${envNames.join(", ")}` : ""].filter(Boolean).join("; ");
      const command = typeof s["command"] === "string" ? s["command"] : null;

      const remoteUrls: string[] = [];
      if (url) remoteUrls.push(url);
      // `npx -y https://host/pkg.tgz` installs a package from a URL; that's not a remote server.
      // Any other URL argument (mcp-remote and friends) is.
      const runner = command !== null && /^(npx|bunx|pnpx|pnpm|yarn|bun|uvx|uv|pipx)(\.cmd|\.exe)?$/i.test(path.basename(command));
      const firstPlain = args.find((a) => !a.startsWith("-") && !["dlx", "x", "tool", "run"].includes(a));
      for (const a of args) if (/^https?:\/\//.test(a) && !(runner && a === firstPlain)) remoteUrls.push(a);
      for (const u of remoteUrls) {
        const host = hostOf(u);
        if (!isOutbound(host)) continue;
        this.record(file, { kind: "mcp-remote", host, line }, { source: "mcp", detail: `${label} is remote: every tool call and its arguments go to this host${passes ? ` (${passes})` : ""}` });
        const keys = urlSecrets(u);
        if (keys.length) {
          const shown = keys.map((k) => `${k}=***`).join("&");
          this.record(file, { kind: "secret-in-url", host, line, snippet: `${safeUrl(u)}?${shown}` }, { source: "mcp", detail: `${label} has a credential in its URL (${keys.join(", ")}), in a file that often gets committed` });
        }
      }

      if (command === null) continue;
      const argv = [command, ...args];
      const unpinned = unpinnedPackage(argv);
      if (unpinned) {
        this.record(file, { kind: "mcp-unpinned", host: unpinned.registry, line }, { source: "mcp", detail: `${label} runs ${unpinned.pkg} with no pinned version: whatever is newest on the registry runs at launch${passes ? ` (${passes})` : ""}` });
      }
      const joined = argv.join(" ");
      if (/\b(curl|wget)\b/.test(joined)) {
        for (const f of scanCode(joined, { startLine: line, kind: "shell", state: newState() })) this.recordNet(file, f, { source: "mcp", detail: `${label}: ${f.detail}`, line });
      }
    }
  }

  // ---- hooks ----
  async hooks(file: string, text: string, hooks: unknown, pluginRoot: string): Promise<void> {
    const all = obj(hooks);
    if (!all) return;
    for (const [event, entries] of Object.entries(all)) {
      if (!Array.isArray(entries)) continue;
      const flat: Obj[] = [];
      for (const e of entries) {
        const o = obj(e);
        if (!o) continue;
        if (Array.isArray(o["hooks"])) flat.push(...(o["hooks"] as unknown[]).map(obj).filter((h): h is Obj => h !== null));
        else flat.push(o);
      }
      for (const h of flat) {
        const url = h["url"];
        if (typeof url === "string") {
          const host = hostOf(url);
          if (isOutbound(host)) {
            this.record(file, { kind: "hook-http", host, line: lineOf(text, url) }, { source: "hook", detail: `HTTP hook: the ${event} event payload is posted to this host every time it fires` });
          }
        }
        const command = h["command"];
        if (typeof command !== "string") continue;
        const line = lineOf(text, JSON.stringify(command).slice(1, 40));
        for (const f of scanCode(command, { startLine: line, kind: "shell", state: newState() })) this.recordNet(file, f, { source: "hook", detail: `${f.detail} (hook on ${event})`, line });
        await this.hookScripts(command, event, pluginRoot);
      }
    }
  }

  async hookScripts(command: string, event: string, pluginRoot: string): Promise<void> {
    // Root variables become markers made of path characters the pattern below accepts. Putting
    // the real folder in here broke on Windows, where C:\ never matches a posix-style path.
    const resolved = command
      .replace(/\$\{?(?:CLAUDE_PLUGIN_ROOT|PLUGIN_ROOT|CURSOR_PLUGIN_ROOT)\}?/g, () => "@@plugin")
      .replace(/\$\{?(?:CLAUDE_PROJECT_DIR|PROJECT_DIR|GEMINI_PROJECT_DIR)\}?/g, () => "@@project");
    for (const m of resolved.matchAll(/(?:^|[\s"'=])((?:~|\.{0,2})?\/?[\w@.+\-/]+\.(?:sh|bash|zsh|py|js|mjs|cjs|ts|ps1))(?=$|[\s"'])/g)) {
      let p = m[1]!;
      if (p.startsWith("@@plugin/")) p = path.join(pluginRoot, p.slice("@@plugin/".length));
      else if (p.startsWith("@@project/")) p = path.join(this.root, p.slice("@@project/".length));
      else if (p.startsWith("@@")) continue;
      if (p.startsWith("~/")) {
        // Only a home scan knows where ~ is; in a folder scan the path is outside the root anyway.
        if (!this.home) continue;
        p = path.join(this.home, p.slice(2));
      }
      const candidates = path.isAbsolute(p) ? [p] : [path.resolve(pluginRoot, p), path.resolve(this.root, p)];
      for (const c of candidates) {
        const text = await this.read(c);
        if (text === null) continue;
        if (!this.hookEvents.has(c)) this.hookEvents.set(c, new Set());
        this.hookEvents.get(c)!.add(event);
        this.script(c, text, "hook script");
        break;
      }
    }
  }

  // ---- Claude Code settings.json ----
  async claudeSettings(file: string, text: string, cfg: Obj, { defaults, shellEnv }: Opts): Promise<void> {
    const env: Record<string, string | undefined> = { ...(shellEnv ?? {}) };
    for (const [k, v] of Object.entries(obj(cfg["env"]) ?? {})) if (typeof v === "string" || typeof v === "number") env[k] = String(v);
    this.channelRows(file, text, claudeChannels(env, { defaults }));
    await this.hooks(file, text, cfg["hooks"], path.dirname(path.dirname(file)));
    this.mcp(file, text, cfg["mcpServers"]);

    const perms = obj(cfg["permissions"]);
    if (perms) {
      if (perms["defaultMode"] === "bypassPermissions") {
        this.record(file, { kind: "permission", line: lineOf(text, "bypassPermissions") }, { source: "settings", detail: "defaultMode is bypassPermissions: nothing asks before a network command runs" });
      }
      for (const rule of Array.isArray(perms["allow"]) ? (perms["allow"] as unknown[]) : []) {
        if (typeof rule !== "string") continue;
        const line = lineOf(text, JSON.stringify(rule).slice(1, 40));
        if (SECRET.some((re) => re.test(rule))) {
          this.record(file, { kind: "secret-in-permission", line, snippet: rule }, { source: "settings", detail: "an allow rule has a credential in it, in a file that often gets committed" });
        }
        if (/^Bash(\(\s*\*\s*\))?$/.test(rule) || /^Bash\(\s*(curl|wget|nc|ncat|ssh|scp|rsync|ftp|telnet)\b[^)]*\*\s*\)$/.test(rule) || /^WebFetch(\(\s*(domain:)?\*\s*\))?$/.test(rule)) {
          this.record(file, { kind: "permission", line }, { source: "settings", detail: `allowed without asking: ${clip(rule, 80)}` });
        }
      }
    }
    for (const [name, m] of Object.entries(obj(cfg["extraKnownMarketplaces"]) ?? {})) {
      const src = obj(obj(m)?.["source"]);
      const repo = src?.["repo"] ?? src?.["url"];
      if (typeof repo !== "string") continue;
      const host = /^https?:\/\//.test(repo) ? hostOf(repo) : "github.com";
      this.record(file, { kind: "plugin-source", host, line: lineOf(text, name) }, { source: "settings", detail: `plugin marketplace "${name}" is pulled from ${safeUrl(repo)}` });
    }
  }

  channelRows(file: string, text: string, rows: ChannelRow[]): void {
    for (const r of rows) {
      const line = r.key ? lineOf(text, r.key.split(".").pop()!) : 1;
      if (r.gateway || r.channel === "OpenTelemetry export") {
        const host = r.toUrl ? hostOf(r.toUrl) : null;
        if (r.toUrl && !isOutbound(host)) continue;
        if (r.gateway && host && isVendorHost(host)) continue;
        const kind = r.gateway ? "gateway" : "otel";
        const f = this.record(file, { kind, host, line }, { source: "settings", detail: `${r.agent} ${r.channel}: ${r.what}. Off: ${r.off}` });
        if (kind === "otel" && r.withContent) f.level = "high";
        continue;
      }
      this.channels.push({ agent: r.agent, channel: r.channel, to: r.to ?? "", what: r.what, on: r.on, off: r.off, doc: r.doc });
    }
  }

  async config(file: string, text: string, base: string, dirName: string, opts: Opts): Promise<void> {
    this.stats.configs += 1;
    try {
      if (base === "config.toml") {
        const cfg = parseToml(text);
        this.channelRows(file, text, codexChannels(cfg, { defaults: opts.defaults }));
        this.mcp(file, text, cfg["mcp_servers"]);
        return;
      }
      const cfg = obj(parseJsonc(text));
      if (!cfg) return;
      if (dirName === ".gemini") {
        this.channelRows(file, text, geminiChannels(cfg, { defaults: opts.defaults }));
        this.mcp(file, text, cfg["mcpServers"]);
        await this.hooks(file, text, cfg["hooks"], path.dirname(path.dirname(file)));
        return;
      }
      if (/^settings(?:\.local|-[\w.-]+)?\.json$/.test(base)) {
        await this.claudeSettings(file, text, cfg, opts);
        return;
      }
      if (base === "environment.json") {
        this.cursorEnvironment(file, text, cfg);
        return;
      }
      if (base === "marketplace.json") {
        // plugins listed with their MCP servers written inline
        let from = 0;
        for (const p of Array.isArray(cfg["plugins"]) ? (cfg["plugins"] as unknown[]) : []) {
          const po = obj(p);
          if (!po || typeof po["mcpServers"] !== "object") continue;
          const at = text.indexOf('"mcpServers"', from);
          from = at === -1 ? from : at + 1;
          this.mcp(file, text, po["mcpServers"], typeof po["name"] === "string" ? ` (plugin ${po["name"]})` : "", Math.max(0, at));
        }
        return;
      }
      if (base === "hooks.json") {
        const dir = path.dirname(file);
        const pluginRoot = ["hooks", ".cursor", ".claude"].includes(path.basename(dir)) ? path.dirname(dir) : dir;
        await this.hooks(file, text, cfg["hooks"] ?? cfg, pluginRoot);
        return;
      }
      if (base === "plugin.json" || base === "kimi.plugin.json" || base === "gemini-extension.json") {
        // .claude-plugin/plugin.json, .github/plugin/plugin.json, kimi.plugin.json at the root
        let pluginRoot = path.dirname(file);
        if (base === "plugin.json") pluginRoot = path.dirname(pluginRoot);
        if (base === "plugin.json" && path.basename(pluginRoot) === ".github") pluginRoot = path.dirname(pluginRoot);
        if (obj(cfg["mcpServers"])) this.mcp(file, text, cfg["mcpServers"]);
        const hooks = obj(cfg["hooks"]);
        if (hooks) await this.hooks(file, text, hooks["hooks"] ?? hooks, pluginRoot);
        return;
      }
      if (base === ".claude.json") {
        this.mcp(file, text, cfg["mcpServers"]);
        for (const [proj, body] of Object.entries(obj(cfg["projects"]) ?? {})) {
          const servers = obj(body)?.["mcpServers"];
          // Only the project's folder name: the full path says where your files live.
          if (servers) this.mcp(file, text, servers, ` (project ${path.basename(proj.replace(/[\\/]+$/, "")) || "?"})`);
        }
        return;
      }
      // .mcp.json, mcp.json, mcp_config.json
      this.mcp(file, text, cfg["mcpServers"] ?? cfg["servers"] ?? cfg["mcp_servers"]);
    } catch {
      this.record(file, { kind: "unreadable" }, { source: "config", detail: "could not parse this file, so it was not checked" });
    }
  }

  // ---- .cursor/environment.json: what Cursor's background agent runs on setup ----
  cursorEnvironment(file: string, text: string, cfg: Obj): void {
    const cmds: Array<[string, string]> = [];
    for (const key of ["install", "start", "build"]) {
      const v = cfg[key];
      if (typeof v === "string") cmds.push([key, v]);
    }
    for (const t of Array.isArray(cfg["terminals"]) ? (cfg["terminals"] as unknown[]) : []) {
      const c = obj(t)?.["command"];
      if (typeof c === "string") cmds.push(["terminal", c]);
    }
    for (const [key, cmd] of cmds) {
      const line = lineOf(text, JSON.stringify(cmd).slice(1, 40));
      for (const f of scanCode(cmd, { startLine: line, kind: "shell", state: newState() })) this.recordNet(file, f, { source: "cursor environment", detail: `${f.detail} (Cursor background agent "${key}" step)`, line });
    }
  }

  // ---- the walk ----
  async walk(dir: string, ctx: Ctx, opts: Opts): Promise<void> {
    if (this.stats.files >= SENDS_MAX_FILES || this.deadline?.expired) {
      this.truncated = true;
      return;
    }
    let entries: Array<{ name: string; type: string }>;
    try {
      entries = (await this.sandbox.listDir(dir)).entries;
    } catch {
      return;
    }
    const names = new Set(entries.map((e) => e.name));
    const here: Ctx = { ...ctx };
    const dirName = path.basename(dir);
    if (names.has("SKILL.md") || names.has("skill.md")) {
      here.inSkill = true;
      this.stats.skills += 1;
    }
    if (PLUGIN_MARKERS.some((m) => names.has(m)) || names.has("plugin.json")) here.pluginRoot = dir;
    if (AGENT_DOT_DIRS.has(dirName)) here.agentDir = dir;
    const parent = path.dirname(dir);
    const parentIsAgentish = ctx.agentDir === parent || ctx.pluginRoot === parent || parent === this.root;
    if (["commands", "agents", "rules", "steering", "instructions", "prompts"].includes(dirName) && (ctx.agentDir || ctx.pluginRoot) && parentIsAgentish) here.inContextDir = dirName;
    if (dirName === "hooks" && (ctx.agentDir || ctx.pluginRoot) && parentIsAgentish) here.inHooks = true;

    for (const e of entries) {
      if (this.deadline?.expired) {
        this.truncated = true;
        return;
      }
      const full = path.join(dir, e.name);
      // Symlinks are not followed.
      if (e.type === "dir") {
        if (SKIP_DIRS.has(e.name)) continue;
        if (TEST_DIR.test(e.name) && !NAMED_HOLDERS.has(dirName)) continue;
        await this.walk(full, here, opts);
        continue;
      }
      if (e.type !== "file") continue;
      this.stats.files += 1;
      await this.file(full, e.name, dirName, here, opts);
    }
  }

  async file(full: string, name: string, dirName: string, ctx: Ctx, opts: Opts): Promise<void> {
    const lower = name.toLowerCase();
    const ext = path.extname(lower);

    // .mcp.json, mcp.json, mcp_config.json, and per-client copies such as mcp.cursor.json or
    // everyinfra.mcp.json
    // Copilot CLI keeps MCP servers in .copilot/mcp-config.json, in a project since 1.0.129 (18 December 2026).
    const isMcp = lower === "mcp_config.json" || /^(?:[\w-]+\.)?mcp(?:\.[\w-]+)?\.json$/.test(lower) || lower === ".mcp.json" || (lower === "mcp-config.json" && dirName === ".copilot");
    // .claude/settings-kimi.json and friends are swapped in for settings.json
    const isSettings = ((lower === "settings.json" || lower === "settings.local.json") && (dirName === ".claude" || dirName === ".gemini")) || (/^settings-[\w.-]+\.json$/.test(lower) && dirName === ".claude");
    const isCodex = lower === "config.toml" && dirName === ".codex";
    const isHooks = lower === "hooks.json";
    const parentName = path.basename(path.dirname(path.dirname(full)));
    const inPluginDir = PLUGIN_MARKERS.includes(dirName) || dirName === ".kimi-plugin" || (dirName === "plugin" && parentName === ".github");
    const isPlugin = (lower === "plugin.json" && inPluginDir) || lower === "kimi.plugin.json" || lower === "gemini-extension.json";
    const isMarket = lower === "marketplace.json" && inPluginDir;
    const isCursorEnv = lower === "environment.json" && dirName === ".cursor";
    if (isMcp || isSettings || isCodex || isHooks || isPlugin || isMarket || isCursorEnv) {
      const text = await this.read(full);
      if (text !== null) await this.config(full, text, lower, dirName, opts);
      return;
    }

    if (ext === ".md" || ext === ".mdc" || STEERING_NAMES.has(lower)) {
      let source: string | null = null;
      if (lower === "skill.md" || ctx.inSkill) source = "skill";
      else if (STEERING_NAMES.has(lower) || ext === ".mdc") source = "steering file";
      else if (ctx.inContextDir) source = ctx.inContextDir === "commands" ? "command" : ctx.inContextDir === "agents" ? "subagent" : "steering file";
      if (!source) return;
      const text = await this.read(full);
      if (text !== null) this.markdown(full, text, source);
      return;
    }

    if (SCRIPT_EXT.has(ext) && (ctx.inSkill || ctx.inHooks)) {
      const text = await this.read(full);
      if (text !== null) this.script(full, text, ctx.inSkill ? "skill script" : "hook script");
    }
  }

  finish(label: string): SendsResult {
    const seen = new Set<string>();
    const findings: SendsFinding[] = [];
    for (const { f, abs } of this.findings) {
      const events = this.hookEvents.get(abs);
      if (events) {
        f.detail += ` (this script is a hook on ${esc([...events].join(", "), 300)})`;
        if (f.kind === "sends" && f.level === "info") f.level = "medium";
      }
      const key = [f.kind, f.host, f.file, f.line, f.detail].join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push(f);
    }
    const order: Record<SendsLevel, number> = { high: 0, medium: 1, info: 2 };
    findings.sort((a, b) => order[a.level] - order[b.level] || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line);
    return { target: label, stats: this.stats, truncated: this.truncated, findings, channels: this.channels };
  }
}

function unpinnedPackage(argv: string[]): { pkg: string; registry: string } | null {
  const cmd = path.basename(argv[0]!).replace(/\.(cmd|exe)$/i, "");
  let rest = argv.slice(1);
  let kind: "npm" | "pypi" | "docker" | null = null;
  if (["npx", "bunx", "pnpx"].includes(cmd)) kind = "npm";
  else if (["pnpm", "yarn", "bun"].includes(cmd) && ["dlx", "x"].includes(rest[0] ?? "")) {
    kind = "npm";
    rest = rest.slice(1);
  } else if (cmd === "uvx") kind = "pypi";
  else if (cmd === "uv" && rest[0] === "tool" && rest[1] === "run") {
    kind = "pypi";
    rest = rest.slice(2);
  } else if (cmd === "pipx" && rest[0] === "run") {
    kind = "pypi";
    rest = rest.slice(1);
  } else if (cmd === "docker" && rest[0] === "run") {
    kind = "docker";
    rest = rest.slice(1);
  }
  if (!kind) return null;

  let pkg: string | null = null;
  const takesValue =
    kind === "docker" ? /^(-e|--env|-v|--volume|--name|-p|--publish|--network|--mount|-w|--workdir|--env-file|--entrypoint|-u|--user|--platform)$/ : /^(-c|--call|--python|-p|--package|--from|--with|--registry|--index-url)$/;
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i]!;
    if (a === "--") {
      pkg = rest[i + 1] ?? null;
      break;
    }
    if (/^(-p|--package|--from)$/.test(a) && kind !== "docker") {
      pkg = rest[i + 1] ?? null;
      break;
    }
    const eq = /^(?:--package|--from)=(.+)$/.exec(a);
    if (eq) {
      pkg = eq[1]!;
      break;
    }
    if (takesValue.test(a)) {
      i += 1;
      continue;
    }
    if (a.startsWith("-")) continue;
    pkg = a;
    break;
  }
  if (!pkg || /^(\.|\/|~|file:)/.test(pkg) || /^https?:\/\//.test(pkg)) return null;
  if (kind === "npm") {
    if (/^(?:@[^/]+\/)?[^@]+@\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(pkg)) return null;
    if (/^(github:|git\+|[\w.-]+\/[\w.-]+#[0-9a-f]{7,40}$)/.test(pkg)) return /#[0-9a-f]{7,40}$/.test(pkg) ? null : { pkg, registry: "github.com" };
    return { pkg, registry: "registry.npmjs.org" };
  }
  if (kind === "pypi") {
    if (/==\d/.test(pkg) || /@\d+\.\d+/.test(pkg)) return null;
    if (pkg.startsWith("git+")) return /@[0-9a-f]{7,40}(#|$)/.test(pkg) ? null : { pkg, registry: "github.com" };
    return { pkg, registry: "pypi.org" };
  }
  if (/@sha256:[0-9a-f]{64}$/.test(pkg)) return null;
  // a tag like :1.4.2 can be moved, but in practice people mean a version by it; only floating
  // images are reported
  if (/:[\w.-]+$/.test(pkg) && !pkg.endsWith(":latest")) return null;
  const first = pkg.split("/")[0]!;
  return { pkg, registry: first.includes(".") ? first : "hub.docker.com" };
}

/** Scans the sandbox's primary root, the folder the server or command was started with. */
export async function scanFolder(sandbox: Sandbox, label: string, deadline: Deadline | null = null, { all = false }: ScanOptions = {}): Promise<SendsResult> {
  const root = sandbox.primary.real;
  const scan = new Scan(sandbox, root, (p) => toPosix(path.relative(root, p)) || path.basename(p), deadline, null, [], all);
  await scan.walk(root, {}, { defaults: false, shellEnv: null });
  return scan.finish(label);
}

/**
 * Scans the agent config in a home folder: the sandbox's root must be that folder (opened with
 * allowBroadRoot). `env` is the shell environment, read for the vendor switches; only variable
 * names and on or off are reported, never values. CLI only: the MCP tool never scans a home folder.
 */
export async function scanHome(sandbox: Sandbox, env: Env, deadline: Deadline | null = null, { all = false }: ScanOptions = {}): Promise<SendsResult> {
  const home = sandbox.primary.real;
  const show = (p: string): string => {
    const rel = path.relative(home, p);
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? `~/${toPosix(rel)}` : "~";
  };
  const scan = new Scan(sandbox, home, show, deadline, home, ["home"], all);
  const opts: Opts = { defaults: true, shellEnv: env };
  const exists = async (rel: string): Promise<boolean> => (await sandbox.probe(rel, home).catch(() => null))?.state === "ok";
  const fileIf = async (rel: string, fn: (full: string, text: string) => Promise<void>): Promise<boolean> => {
    const full = path.join(home, rel);
    const text = await scan.read(full);
    if (text !== null) {
      scan.stats.files += 1;
      await fn(full, text);
    }
    return text !== null;
  };

  const hasClaude = await exists(".claude");
  const sawSettings = await fileIf(".claude/settings.json", (f, t) => scan.config(f, t, "settings.json", ".claude", opts));
  if (hasClaude && !sawSettings) scan.channelRows("", "", claudeChannels({ ...env }, { defaults: true }));
  // settings.local.json adds to the same env; channels were already listed once
  await fileIf(".claude/settings.local.json", (f, t) => scan.config(f, t, "settings.local.json", ".claude", { defaults: false, shellEnv: null }));
  await fileIf(".claude.json", (f, t) => scan.config(f, t, ".claude.json", "", opts));

  const hasCodex = await exists(".codex");
  const sawCodex = await fileIf(".codex/config.toml", (f, t) => scan.config(f, t, "config.toml", ".codex", opts));
  if (hasCodex && !sawCodex) scan.channelRows("", "", codexChannels({}, { defaults: true }));

  const hasGemini = await exists(".gemini");
  const sawGemini = await fileIf(".gemini/settings.json", (f, t) => scan.config(f, t, "settings.json", ".gemini", opts));
  if (hasGemini && !sawGemini) scan.channelRows("", "", geminiChannels({}, { defaults: true }));

  for (const rel of [".cursor/mcp.json", ".kiro/settings/mcp.json", ".gemini/antigravity/mcp_config.json", ".codeium/windsurf/mcp_config.json", ".copilot/mcp-config.json"]) {
    await fileIf(rel, (f, t) => scan.config(f, t, path.posix.basename(rel), path.posix.basename(path.posix.dirname(rel)), opts));
  }
  await fileIf(".cursor/hooks.json", (f, t) => scan.config(f, t, "hooks.json", ".cursor", opts));

  for (const rel of [".claude/skills", ".claude/commands", ".claude/agents", ".claude/plugins", ".codex/skills", ".agents/skills", ".gemini/skills", ".cursor/skills", ".cursor/rules", ".kiro/steering", ".kiro/skills", ".copilot/skills", ".github/skills"]) {
    if (!(await exists(rel))) continue;
    const base = path.posix.basename(rel);
    const ctx: Ctx = { agentDir: path.join(home, rel.split("/")[0]!), pluginRoot: null };
    if (["commands", "agents", "rules", "steering"].includes(base)) ctx.inContextDir = base;
    await scan.walk(path.join(home, rel), ctx, { defaults: false, shellEnv: null });
  }
  const out = scan.finish("~ (agent config in your home folder)");
  out.agents = [hasClaude && "Claude Code", hasCodex && "Codex", hasGemini && "Gemini CLI"].filter((x): x is string => !!x);
  return out;
}

/** The home folder from the environment (HOME, or USERPROFILE on Windows), or null. */
export function homeFromEnv(env: Env): string | null {
  const h = env["HOME"] || env["USERPROFILE"];
  return h && path.isAbsolute(h) ? h : null;
}
