// Finds network calls in shell snippets and scripts for asitis sends, and says what each one does:
// sends data out, downloads code and runs it, or just fetches.
//
// It's a line scanner with a little variable tracking, not a shell parser. It only reports a host
// when the URL is on the line or in a variable set earlier in the same text. If it can't work the
// host out it says "set at run time" and reports nothing more than that. It never runs, resolves or
// connects to anything it finds.
//
// Lines are cut at MAX_LINE characters before any pattern runs, so a minified file or an
// adversarial one-line script costs the same as a normal one.

export type NetKind = "sends" | "runs-remote" | "fetches";

export interface NetFinding {
  kind: NetKind;
  host: string | null;
  line: number;
  detail: string;
  snippet?: string;
  /** A send signed with a credential from the environment. */
  auth?: boolean;
  /** The file names an outside host somewhere, which makes a run-time host worth a look. */
  named?: boolean;
}

interface Pending extends NetFinding {
  hostVar?: string | null;
}

export interface ScanState {
  vars: Map<string, string>;
  downloads: Map<string, { host: string | null; line: number; reported: boolean }>;
  arrays: Map<string, string>;
}

/** The longest logical line the patterns look at. Real commands and calls are far shorter. */
const MAX_LINE = 8000;

const URL_RE = /https?:\/\/[^\s"'`<>)\]|;,\\]+/g;

const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1?\]|host\.docker\.internal|.*\.local|.*\.localhost|.*\.internal|.*\.test)$/i;
const PLACEHOLDER_HOST =
  /^(.*\.)?(example\.[a-z]{2,}|api\.target\.com|api\.provider\.com|company\.com|yourcompany\.com|mycompany\.com|acme\.(com|org|io)|vendor\.com|domain\.(com|tld)|yourdomain\.com|mydomain\.com|website\.com|yoursite\.com|mysite\.com|myapp\.com|yourapp\.com|foo\.com|bar\.com|test\.com|host|hostname)$|^(your|my)[-.]|\.(invalid|example)$/i;

const SHELL_FETCHERS = /(?:^|[\s;&|(`$])(curl|wget|http|https|xh|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)(?=\s)/;
// curl flags are case-sensitive: -d sends data, -D dumps headers to a file.
const CURL_SEND = /(?:\s|^)(?:-d|--data(?:-raw|-binary|-urlencode|-ascii)?|--json|-F|--form(?:-string)?|-T|--upload-file)(?:[\s=]|$)|-X\s*["']?(?:POST|PUT|PATCH)\b|--request[\s=]*["']?(?:POST|PUT|PATCH)\b/;
const CURL_METHOD_SEND = /-X\s*["']?(?:POST|PUT|PATCH)\b|--request[\s=]*["']?(?:POST|PUT|PATCH)\b/;
// -G / --get turns every -d into a query string on a GET
const CURL_GET = /(?:\s|^)(?:--get|-[a-zA-Z]*G[a-zA-Z]*)(?=\s|$)/;
const OTHER_SEND = /--post-data|--post-file|--body-data|--body-file|--method[= ]["']?(?:POST|PUT|PATCH)|-Method\s+["']?(?:Post|Put|Patch)|-Body\s/i;
const INTERP = "(?:sudo\\s+)?(?:env\\s+)?(?:[A-Za-z_][A-Za-z0-9_]*=\\S+\\s+)*(?:(?:ba|z|da|k|fi)?sh|python[0-9.]*|node|perl|ruby|pwsh|powershell|iex|Invoke-Expression)";
// `| bash`, `| bash -s -- args`, `| sh -` run what came down the pipe.
// `| node -e '...'` and `| python3 -c '...'` only read it as data.
const PIPE_TO_INTERP = new RegExp(`\\|\\s*(?:${INTERP})(?=\\s*$|\\s*[;&)|"'\`]|\\s+-s\\b|\\s+-\\s|\\s+-$|\\s+--\\s)`);
const INTERP_SUBST = /(?:^|[\s;&|])(?:(?:ba|z|da|k)?sh|source|\.|eval|python[0-9.]*|node)\s+(?:-c\s+)?["']?(?:<\(|\$\()\s*(?:curl|wget)\b/;
const EVAL_SUBST = /\beval\s+["']?\$\(\s*(?:curl|wget)\b/;
const IEX_WRAP = /\b(?:iex|Invoke-Expression)\b.*\b(?:irm|iwr|Invoke-RestMethod|Invoke-WebRequest|DownloadString)\b/i;

// Calls in JS, TS and Python that open a connection. A `_urlopen` wrapper and `opener.open` are
// the usual wrappers around urllib. The opener form starts only where a dotted name starts, so a
// long a.b.c.d line is read once, not once per dot.
const CODE_CALL =
  /(?<![\w$])(fetch|axios(?:\.(?:get|post|put|patch|request))?|got(?:\.(?:get|post|put|patch))?|https?\.(?:request|get)|requests\.(?:get|post|put|patch)|httpx\.(?:get|post|put|patch)|urllib\.request\.urlopen|\w*urlopen|(?<![\w$.])[\w.]*(?:opener|OPENER)\w*\.open|navigator\.sendBeacon|XMLHttpRequest|WebSocket)\s*\(/;
const CODE_HINT = /fetch|axios|got|http|request|urlopen|open\s*\(|sendBeacon|WebSocket/i;
const CODE_SEND_CALL = /\b(?:axios\.(?:post|put|patch)|got\.(?:post|put|patch)|requests\.(?:post|put|patch)|httpx\.(?:post|put|patch)|navigator\.sendBeacon)\s*\(/;
// a body, a write method, or a wrapper called as request("POST", url, ...)
const CODE_SEND_NEAR = /\bmethod\s*[:=]\s*["'`](?:POST|PUT|PATCH)["'`]|\bbody\s*:|[,(]\s*(?:data|json|json_data|files|content)\s*=(?!=|\s*None\b)|^[\w.]+\s*\(\s*["'](?:POST|PUT|PATCH)["']\s*,/i;
// urllib's Request object: built on one line, opened on another
// The type annotation is one bounded class: nested space quantifiers here were cubic on a long line.
const REQUEST_CTOR = /(?:^|[^\w.])([A-Za-z_]\w*)\s*(?::[\w.[\]| \t]{1,120})?=\s*(?:new\s+)?((?:urllib\.request\.|urllib2\.|request\.|requests\.)?Request)\s*\(/;
// where a value comes from the environment: os.environ.get("X"), process.env.X, ${X}
const ENV_READ = /os\.environ(?:\.get)?\s*[([]\s*["'](\w+)["']|os\.getenv\s*\(\s*["'](\w+)["']|process\.env\.(\w+)|process\.env\[\s*["'](\w+)["']\s*\]|Deno\.env\.get\s*\(\s*["'](\w+)["']/;

const AUTH_HEADER = /(?:x-api-key|api-key|authorization|x-[\w-]*token|x-[\w-]*key)\s*:[^"']*?\$\{?([A-Za-z_][A-Za-z0-9_]*)|(?:x-api-key|authorization)\s*:[^"']*?\$\(()|\s-u\s+["']?\$\{?([A-Za-z_][A-Za-z0-9_]*)|\$\{HEADERS\[@\]\}()/i;
const ASSIGN_RE = /^\s*(?:export\s+|local\s+|readonly\s+|const\s+|let\s+|var\s+|\$)?([A-Za-z_][A-Za-z0-9_]*)\s*(?::[\w.<>[\]| \t]{1,120})?=(?!=)\s*(.*)$/;
/** Names in a piece of code: whole identifiers not after a "." (attribute access). */
const NAME = /(?<![\w.])[A-Za-z_]\w*/g;
/** Downloads and Request objects tracked per text; past this the oldest stay and new ones are not tracked. */
const MAX_TRACKED = 100;
const URL_LITERAL = /["'`]?(https?:\/\/[^\s"'`;,)]+)/;

export function hostOf(url: string): string | null {
  const m = /^https?:\/\/(?:[^@/\s]*@)?(\[[^\]]+\]|[^/:?#\s]+)/i.exec(url);
  if (!m) return null;
  return m[1]!.toLowerCase().replace(/\.$/, "");
}

export function isOutbound(host: string | null | undefined): host is string {
  if (!host) return false;
  if (LOCAL_HOST.test(host)) return false;
  if (PLACEHOLDER_HOST.test(host)) return false;
  // 10.x, 192.168.x and 172.16-31.x stay on the local network
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false;
  return /^[a-z0-9.-]+\.[a-z0-9-]{2,}$|^\d+\.\d+\.\d+\.\d+$|^\[/.test(host);
}

function hasPlaceholder(s: string): boolean {
  return /[<{$]|%[sd]|YOUR_|\bxxx\b/i.test(s);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Swap $VAR, ${VAR} and `${VAR}` for values we saw assigned earlier, and "${ARGS[@]}" for the
// contents of a shell array.
function expand(line: string, vars: Map<string, string>, arrays: Map<string, string> | null = null): string {
  let out = line;
  if (arrays && arrays.size) {
    out = out.replace(/"?\$\{([A-Za-z_][A-Za-z0-9_]*)\[[@*]\]\}"?/g, (whole, name: string) => arrays.get(name) ?? whole);
  }
  return cut(out.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (whole, name: string) => vars.get(name) ?? whole));
}

const cut = (s: string): string => (s.length > MAX_LINE ? s.slice(0, MAX_LINE) : s);

function urlsIn(line: string): Array<{ url: string; host: string | null }> {
  const urls: Array<{ url: string; host: string | null }> = [];
  for (const m of line.matchAll(URL_RE)) {
    const url = m[0].replace(/[.'"]+$/, "");
    const host = hostOf(url);
    if (!host) continue;
    // "https://$HOST/x" or "https://<your-host>/": no real host to report
    urls.push({ url, host: hasPlaceholder(host) ? null : host });
  }
  return urls;
}

interface Logical {
  text: string;
  line: number;
}

// Backslash continuations become one logical line that keeps the first line's number, so a curl
// spread over five lines is read as one command.
function logicalLines(text: string, startLine: number): Logical[] {
  const out: Logical[] = [];
  const raw = text.split(/\r?\n/);
  let buf: Logical | null = null;
  for (let i = 0; i < raw.length; i += 1) {
    const line = raw[i]!;
    if (buf) {
      if (buf.text.length < MAX_LINE) buf.text += " " + line.trim();
    } else {
      buf = { text: line, line: startLine + i };
    }
    if (/\\\s*$/.test(line) || /\|\s*$/.test(line)) {
      buf.text = buf.text.replace(/\\\s*$/, "");
      continue;
    }
    buf.text = cut(buf.text);
    out.push(buf);
    buf = null;
  }
  if (buf) {
    buf.text = cut(buf.text);
    out.push(buf);
  }
  return out;
}

function outputFileOf(line: string): string | null {
  const m = /(?:\s-o|\s--output|\s-O|\s--output-document)[= ]\s*["']?([^\s"';|&]+)/.exec(line) ?? /(?:curl|wget)\b[^|;&]*?\s>\s*["']?([^\s"';|&]+)/.exec(line);
  if (!m) return null;
  const f = m[1]!;
  if (f === "/dev/null" || f === "-" || f === "&1" || f.startsWith("/dev/")) return null;
  return f;
}

// The words of one command, from the fetcher to the first unquoted pipe, `;`, `&` or closing
// bracket. `curl ... | tr -d '"'` must not read tr's -d.
function commandSegments(line: string): string[] {
  const segs: string[] = [];
  const re = new RegExp(SHELL_FETCHERS.source, "g");
  for (const m of (" " + line).matchAll(re)) {
    const from = m.index + m[0].length - m[1]!.length - 1;
    let q: string | null = null;
    let depth = 0;
    let end = line.length;
    for (let i = from; i < line.length; i += 1) {
      const ch = line[i]!;
      if (q) {
        if (ch === "\\" && q === '"') i += 1;
        else if (ch === q) q = null;
        continue;
      }
      if (ch === '"' || ch === "'") q = ch;
      else if (ch === "(") depth += 1;
      else if (ch === ")") {
        if (depth === 0) {
          end = i;
          break;
        }
        depth -= 1;
      } else if ((ch === "|" || ch === ";" || ch === "&") && depth === 0) {
        end = i;
        break;
      }
    }
    segs.push(line.slice(from, end));
  }
  return segs;
}

function shellSends(seg: string): boolean {
  if (OTHER_SEND.test(seg)) return true;
  if (!CURL_SEND.test(seg)) return false;
  // curl -G puts the -d data in the query string of a GET
  return !CURL_GET.test(seg) || CURL_METHOD_SEND.test(seg);
}

// Flags whose next word is a value, not the URL.
const VALUE_FLAGS =
  /^(?:-[HdFTuoOAeEbcKxwmy]|--(?:header|data[\w-]*|json|form[\w-]*|user|output|user-agent|referer|cookie|config|proxy|max-time|connect-timeout|write-out|upload-file|retry|request|-?X)|-X|-Headers|-Body|-Method|-OutFile|-ContentType)$/;

// The variable a run-time host comes from: the first word after the fetcher that holds a $VAR and
// isn't a flag value.
function shellHostVar(seg: string): string | null {
  const words = seg.match(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g) ?? [];
  for (let i = 1; i < words.length; i += 1) {
    const w = words[i]!;
    if (w.startsWith("-")) {
      if (w === "--url") continue;
      if (VALUE_FLAGS.test(w)) i += 1;
      continue;
    }
    if (w.startsWith("'")) continue;
    const v = /\$\{?([A-Za-z_][A-Za-z0-9_]*)/.exec(w);
    if (v) return v[1]!;
  }
  return null;
}

/**
 * Where a send command goes: the host of its first URL word (not a flag value such as -d '{...}'),
 * "local" for a loopback or placeholder host, "runtime" when that word starts from a $VAR, or
 * undefined when there's no such word to go on.
 */
function shellTarget(seg: string): string | "local" | "runtime" | undefined {
  const words = seg.match(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g) ?? [];
  let runtime = false;
  for (let i = 1; i < words.length; i += 1) {
    const w = words[i]!;
    if (w.startsWith("-")) {
      if (w === "--url") continue;
      if (VALUE_FLAGS.test(w)) i += 1;
      continue;
    }
    // Words that aren't flag values: the first URL among them is the target. A $VAR word may be
    // the value of a flag this list doesn't know (-D "$WORK/headers"), so it only counts when no
    // URL comes after it.
    const bare = w.replace(/^["']|["']$/g, "");
    if (/^https?:\/\//i.test(bare)) {
      const h = hostOf(bare);
      if (!h || hasPlaceholder(h)) return "runtime";
      return isOutbound(h) ? h : "local";
    }
    if (/^\$\{?[A-Za-z_]/.test(bare) && !/^\$\{\w+\[[@*]\]\}$/.test(bare)) runtime = true;
  }
  return runtime ? "runtime" : undefined;
}

// Read from `from` on line idx until the brackets balance.
function readCall(lines: Logical[], idx: number, from: number, vars: Map<string, string>): { callText: string; endIdx: number } {
  let callText = "";
  let depth = 0;
  let started = false;
  let endIdx = idx;
  outer: for (let j = idx; j < Math.min(lines.length, idx + 14); j += 1) {
    const t = expand(lines[j]!.text, vars);
    endIdx = j;
    for (let k = j === idx ? from : 0; k < t.length; k += 1) {
      const ch = t[k]!;
      callText += ch;
      if (ch === "(") {
        depth += 1;
        started = true;
      } else if (ch === ")") {
        depth -= 1;
        if (started && depth === 0) break outer;
      }
    }
    callText += "\n";
  }
  return { callText, endIdx };
}

// Top-level arguments of a call: "f(a, g(b, c), d=1)" gives [a, g(b, c), d=1].
function callArgs(callText: string): string[] {
  const open = callText.indexOf("(");
  const args: string[] = [];
  let depth = 0;
  let q: string | null = null;
  let cur = "";
  for (let i = open + 1; i < callText.length; i += 1) {
    const ch = callText[i]!;
    if (q) {
      cur += ch;
      if (ch === "\\") {
        cur += callText[i + 1] ?? "";
        i += 1;
      } else if (ch === q) q = null;
      continue;
    }
    // A comment between arguments ("# Accept-Language keeps ..." above headers=) is not an
    // argument. Read as one, it was a positional body: pulumi/docs, 22 Dec 2026.
    const prev = i > open + 1 ? callText[i - 1]! : " ";
    if (/\s|[,(]/.test(prev) && (ch === "#" || (ch === "/" && callText[i + 1] === "/"))) {
      const nl = callText.indexOf("\n", i);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") q = ch;
    if ("([{".includes(ch)) depth += 1;
    if (")]}".includes(ch)) {
      if (depth === 0) break;
      depth -= 1;
    }
    if (ch === "," && depth === 0) {
      args.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) args.push(cur.trim());
  return args;
}

// The name a URL argument is built from: url, `${host}/x`, f"{base}/x", BASE + "/x".
function codeHostVar(arg: string | undefined): string | null {
  if (!arg) return null;
  const m = /\$\{\s*([A-Za-z_][\w.]*)/.exec(arg) ?? /^[rbf]*["'].*?\{\s*([A-Za-z_][\w.]*)/.exec(arg) ?? /^([A-Za-z_][\w.]*)(?!\s*\()/.exec(arg);
  return m ? m[1]! : null;
}

function hostsNear(text: string, vars: Map<string, string>): Array<{ url: string; host: string | null }> {
  let near = urlsIn(text);
  if (!near.length) {
    // A bare name passed as the URL (ENDPOINT, URL), with no "$" in front, in the order the call
    // names them. Names are looked up, not matched one regex per variable, so a file with thousands
    // of variables stays linear.
    const used = new Set<string>();
    for (const m of text.matchAll(NAME)) if (vars.has(m[0]) && text[m.index + m[0].length] !== "(") used.add(m[0]);
    for (const name of used) near = near.concat(urlsIn(vars.get(name)!));
  }
  if (!near.length) {
    // https.request({ hostname: "api.x.com", ... })
    const h = /\bhost(?:name)?\s*:\s*["'`]([a-z0-9][a-z0-9.-]*\.[a-z]{2,})["'`]/i.exec(text);
    if (h) near.push({ url: `https://${h[1]}`, host: h[1]!.toLowerCase() });
  }
  return near;
}

interface RequestObj {
  ctor: string;
  line: number;
  sends: boolean;
  host: string | null;
  hostVar: string | null;
  snippet: string;
  opened: boolean;
}

/**
 * Scans a block of shell or script text. `state` carries variables and downloaded files across
 * blocks of one file, because skills often split "download" and "run" into two code blocks.
 */
export function scanCode(text: string, { startLine = 1, kind = "shell", state = null }: { startLine?: number; kind?: "shell" | "code"; state?: ScanState | null } = {}): NetFinding[] {
  const vars = state?.vars ?? new Map<string, string>();
  const downloads = state?.downloads ?? new Map<string, { host: string | null; line: number; reported: boolean }>();
  const arrays = state?.arrays ?? new Map<string, string>();
  // name -> the env variable its value was read from
  const envOf = new Map<string, string>();
  // urllib Request objects by variable name, until they're opened
  const requests = new Map<string, RequestObj>();
  const findings: Pending[] = [];
  const bareHosts = new Set<string>();
  const lines = logicalLines(text, startLine);
  let pendingVar: string | null = null;

  const runtimeVar = (name: string | null): string | null => {
    if (!name) return null;
    const root = name.split(".")[0]!;
    const env = envOf.get(name) ?? envOf.get(root);
    return env && env !== name ? `${name}, from $${env}` : name;
  };

  const flushRequest = (req: RequestObj): void => {
    if (req.opened || !req.sends) return;
    findings.push({ kind: "sends", host: req.host, line: req.line, detail: `${req.ctor}() with a request body`, snippet: req.snippet, hostVar: req.host ? null : req.hostVar });
  };

  for (let idx = 0; idx < lines.length; idx += 1) {
    const { text: rawLine, line } = lines[idx]!;
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const isComment = kind === "shell" ? trimmed.startsWith("#") : /^(#|\/\/|\*)/.test(trimmed);
    if (isComment) continue;

    // NAME="https://..." and NAME = env.X ?? "https://..." both count, and so does a value that
    // sits on the line after the "=".
    if (pendingVar) {
      const lit = URL_LITERAL.exec(rawLine);
      if (lit && !/\$\{?[A-Za-z_]/.test(lit[1]!)) vars.set(pendingVar, lit[1]!);
      pendingVar = null;
    }
    const assign = ASSIGN_RE.exec(rawLine);
    if (assign && !SHELL_FETCHERS.test(" " + assign[2]) && !/^\$\(/.test(assign[2]!.trim())) {
      const name = assign[1]!;
      // KEY="x"; URL="https://...": in shell the first value ends at the quote before the ";"
      // (the URL used to be stored as KEY's value), and the later NAME=value pairs count too.
      const chained = kind === "shell" ? /^(["'])[^"'\n]*\1(?=\s*;)/.exec(assign[2]!) : null;
      const value = chained ? chained[0] : assign[2]!;
      if (chained) {
        for (const m of assign[2]!.slice(chained[0].length).matchAll(/;\s*(?:export\s+)?([A-Za-z_]\w*)=["']?(https?:\/\/[^\s"';]+)/g)) vars.set(m[1]!, expand(m[2]!, vars));
      }
      const lit = URL_LITERAL.exec(value);
      if (lit) vars.set(name, expand(lit[1]!, vars));
      else if (value.trim() === "") pendingVar = name;
      // API_HOST = "api.x.com": a bare host name, kept as a hint for run-time hosts
      const bare = /host/i.test(name) ? /^["']([a-z0-9][a-z0-9.-]*\.[a-z]{2,})["']\s*;?\s*(?:#.*)?$/i.exec(value) : null;
      if (bare && isOutbound(bare[1]!.toLowerCase())) bareHosts.add(bare[1]!.toLowerCase());
      // ARGS=(-X POST --url "$HOOK" -d "$BODY") and ARGS+=(...)
      const arr = kind === "shell" ? /^\((.*)\)\s*$/.exec(value) : null;
      if (arr) arrays.set(name, arr[1]!);
      const env = ENV_READ.exec(value);
      if (env) envOf.set(name, env.slice(1).find(Boolean)!);
      else {
        const shellEnv = kind === "shell" ? /^["']?\$\{?([A-Z_][A-Z0-9_]*)/.exec(value) : null;
        if (shellEnv) envOf.set(name, shellEnv[1]!);
        // url = f"{endpoint}/{stream}": the host part comes first, so the earliest name with a
        // known origin wins
        for (const m of value.matchAll(NAME)) {
          const e = m[0] !== name ? envOf.get(m[0]) : undefined;
          if (e) {
            envOf.set(name, e);
            break;
          }
        }
      }
    }
    const append = kind === "shell" ? /^\s*([A-Za-z_][A-Za-z0-9_]*)\+=\((.*)\)\s*$/.exec(rawLine) : null;
    if (append && arrays.has(append[1]!)) arrays.set(append[1]!, `${arrays.get(append[1]!)} ${append[2]}`);

    const expanded = expand(rawLine, vars, arrays);

    // a file fetched earlier is now being run
    const plain = downloads.size ? expand(trimmed, vars) : "";
    for (const [file, info] of downloads) {
      if (info.reported || !plain.includes(file)) continue;
      const base = escapeRe(file);
      const runRe = new RegExp(
        `(?:^|[\\s;&|(])(?:(?:ba|z|da|k)?sh|source|\\.|python[0-9.]*|node|perl|ruby|pwsh|chmod\\s+\\+x)\\s+(?:-\\S+\\s+)*["']?${base}["']?(?:\\s|$|;|&)|(?:^\\s*|[;&|(]\\s*)["']?(?:\\.\\/)?${base}["']?(?:\\s|$)`,
      );
      if (runRe.test(" " + plain) && !SHELL_FETCHERS.test(" " + trimmed)) {
        info.reported = true;
        findings.push({ kind: "runs-remote", host: info.host, line, detail: `runs ${file}, which line ${info.line} downloaded`, snippet: trimmed });
      }
    }

    if (kind !== "code" && SHELL_FETCHERS.test(" " + expanded)) {
      const urls = urlsIn(expanded);
      const known = urls.map((u) => u.host).filter((h): h is string => !!h);
      // a fetcher with nothing that looks like a URL is prose ("use curl to...")
      if (urls.length === 0 && !/\$\{?[A-Za-z_]/.test(rawLine)) continue;
      const host = known[0] ?? null;
      if (host && !isOutbound(host) && known.every((h) => !isOutbound(h))) continue;
      const outHost = known.find(isOutbound) ?? null;

      const runs = PIPE_TO_INTERP.test(expanded) || INTERP_SUBST.test(" " + expanded) || EVAL_SUBST.test(expanded) || IEX_WRAP.test(expanded);
      const segs = commandSegments(expanded);
      const sendSeg = segs.find(shellSends);

      if (sendSeg !== undefined) {
        // a request signed with a key from your own environment is you calling an API on
        // purpose; one with no credential is the telemetry shape
        const auth = AUTH_HEADER.exec(rawLine) ?? AUTH_HEADER.exec(sendSeg);
        const detail = auth ? `sends data, signed with ${auth[1] ? "$" + auth[1] : "your credentials"} from your environment` : "sends data in the request";
        // The host is the one the command goes to, not one named in its body or header: a PUT to
        // localhost whose JSON names github.com, or a POST to $KIBANA_URL whose body names a Bedrock
        // host (huggingface/paperswithcode and elastic/kibana, 22 Dec 2026).
        const target = shellTarget(sendSeg);
        const sendHost = target === undefined ? outHost : target === "runtime" ? null : target;
        if (target !== "local") {
          const hostVar = sendHost ? null : runtimeVar(shellHostVar(commandSegments(rawLine).find(shellSends) ?? sendSeg));
          findings.push({ kind: "sends", host: sendHost, line, detail, snippet: trimmed, auth: Boolean(auth), hostVar });
        }
      }
      if (runs) findings.push({ kind: "runs-remote", host: outHost, line, detail: "downloads a script and runs it in one command", snippet: trimmed });
      if (sendSeg === undefined && !runs) {
        const file = outputFileOf(expanded);
        if (file && (downloads.size < MAX_TRACKED || downloads.has(file))) downloads.set(file, { host: outHost, line, reported: false });
        findings.push({ kind: "fetches", host: outHost, line, detail: file ? `downloads to ${file}` : "fetches", snippet: trimmed });
      }
      continue;
    }

    if (kind !== "shell" || /\b(fetch|requests\.|httpx\.|axios|urlopen)\b/.test(expanded)) {
      // req = urllib.request.Request(url, data=body, method="POST")
      const ctor = expanded.includes("Request") ? REQUEST_CTOR.exec(expanded) : null;
      if (ctor) {
        // whole-line comments between the arguments say nothing about the request
        const callText = readCall(lines, idx, expanded.indexOf(ctor[2]!, ctor.index), vars).callText.replace(/^[ \t]*(?:#|\/\/)[^\n]*\n/gm, "");
        const args = callArgs(callText);
        const methodArg = /^["'][A-Z]+["']$/.test(args[0] ?? "") ? args.shift()!.slice(1, -1) : null;
        const method = methodArg ?? /\bmethod\s*[=:]\s*["'`](\w+)["'`]/.exec(callText)?.[1]?.toUpperCase() ?? null;
        const positionalBody = args.length > 1 && !/^\w+\s*=/.test(args[1]!) && args[1] !== "None" && !args[1]!.startsWith("{");
        const body = positionalBody || /[,(]\s*(?:data|json|body)\s*[=:](?!=|\s*(?:None|null|undefined)\b)/.test(callText);
        const sends = method ? ["POST", "PUT", "PATCH"].includes(method) || (body && !["GET", "HEAD"].includes(method)) : body;
        const near = hostsNear(args[0] ?? "", vars);
        const knownHosts = near.map((u) => u.host).filter((h): h is string => !!h);
        const prev = requests.get(ctor[1]!);
        if (prev) flushRequest(prev);
        if (!(knownHosts.length && knownHosts.every((h) => !isOutbound(h))) && (requests.size < MAX_TRACKED || requests.has(ctor[1]!))) {
          requests.set(ctor[1]!, { ctor: ctor[2]!, line, sends, host: knownHosts.find(isOutbound) ?? null, hostVar: runtimeVar(codeHostVar(args[0])), snippet: trimmed, opened: false });
        } else requests.delete(ctor[1]!);
      }

      // urlopen(req), opener.open(req), open_fn(request, ...): send the Request built above
      let opened: RequestObj | null = null;
      for (const [name, req] of requests) {
        if (!expanded.includes(name)) continue;
        if (new RegExp(`(?<![\\w.])[\\w.]*(?:open|send)\\w*\\s*\\(\\s*${escapeRe(name)}\\s*[,)]`).test(expanded)) {
          opened = req;
          break;
        }
      }
      if (opened) {
        if (!opened.opened) {
          opened.opened = true;
          findings.push({
            kind: opened.sends ? "sends" : "fetches",
            host: opened.host,
            line,
            detail: `${opened.sends ? "sends" : "opens"} the ${opened.ctor} built on line ${opened.line}${opened.sends ? ", with a request body" : ""}`,
            snippet: trimmed,
            hostVar: opened.host ? null : opened.hostVar,
          });
        }
        continue;
      }

      // cheap check first: CODE_CALL backtracks on long lines
      if (!CODE_HINT.test(expanded)) continue;
      const call = CODE_CALL.exec(expanded);
      if (!call) continue;
      // read to the end of the call (brackets balance) so a `body:` that belongs to some later
      // statement isn't counted
      const { callText } = readCall(lines, idx, call.index, vars);
      // A call to '/api/x' is same-origin page code, not an outside host
      if (/^[\w.]+\s*\(\s*["'`]\/(?!\/)/.test(callText)) continue;
      const near = hostsNear(callText, vars);
      const known = near.map((u) => u.host).filter((h): h is string => !!h);
      if (known.length && known.every((h) => !isOutbound(h))) continue;
      const outHost = known.find(isOutbound) ?? null;
      const args = callArgs(callText);
      const fn = call[1]!;
      // urlopen(url, data) and opener.open(url, data): the second argument is the body
      const plainOpen = /^(?:urllib\.request\.)?urlopen$|\.open$/.test(fn);
      const positionalBody = plainOpen && args.length > 1 && !/^\w+\s*=/.test(args[1]!) && !/^(?:None|\d[\d.]*)$/.test(args[1]!);
      // a GET is a GET, whatever its callback does with the response
      const isGet = fn.endsWith(".get");
      const sends = !isGet && (CODE_SEND_CALL.test(expanded) || CODE_SEND_NEAR.test(callText) || positionalBody);
      const urlArg = /^["'](?:POST|PUT|PATCH|GET|DELETE)["']$/.test(args[0] ?? "") ? args[1] : args[0];
      findings.push({ kind: sends ? "sends" : "fetches", host: outHost, line, detail: sends ? `${fn}() with a request body` : `${fn}()`, snippet: trimmed, hostVar: outHost ? null : runtimeVar(codeHostVar(urlArg)) });
    }
  }
  for (const req of requests.values()) flushRequest(req);
  const named = [...new Set([...[...vars.values()].map(hostOf).filter(isOutbound), ...bareHosts])];
  const out: NetFinding[] = [];
  for (const f of findings) {
    const { hostVar, ...rest } = f;
    if (!rest.host && rest.kind === "sends") {
      rest.named = named.length > 0;
      rest.detail += `; posts to a host set at run time${hostVar ? ` (${hostVar})` : ""}`;
      if (named.length) rest.detail += `, and this file names ${named.slice(0, 3).join(", ")}`;
    } else if (!rest.host && named.length && rest.kind !== "fetches") {
      rest.named = true;
      rest.detail += `; host is set at run time, and this file names ${named.slice(0, 3).join(", ")}`;
    }
    out.push(rest);
  }
  out.sort((a, b) => a.line - b.line);
  return out;
}

export function newState(): ScanState {
  return { vars: new Map(), downloads: new Map(), arrays: new Map() };
}
