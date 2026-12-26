// Prohibitions in steering text that Claude Code could enforce with a permission rule, and whether a
// settings file does. checks/enforcement.ts reports the ones nothing backs (rule-not-enforced).
//
// Only a rule that names one tool action counts: a command ("never run `terraform apply`", "never
// force push") or a path ("don't edit `.env`"). Style rules, rules about what to commit, rules with
// a condition ("never X when Y", "never X on prod") and soft wording ("avoid", "should not") are
// left alone, because no permission rule can express them. "Never X without asking" maps to
// permissions.ask.
//
// What the suggested rules do was tested with claude -p on Claude Code 2.1.357 (26 December 2026),
// each rule alone in a throwaway repo's .claude/settings.json with Bash, Edit, Write and Read allowed
// on the command line:
// - Bash(git push *) blocked git push, git push origin main, cd . && git push, echo hi; git push,
//   FOO=1 git push, timeout 5 git push, /usr/bin/git push, command git push, env git push,
//   echo "$(git push)" and a for loop around it. It did not block git -C . push, git -c k=v push or
//   sh -c 'git push'. Bash(git push:*) behaved the same.
// - Bash(git push *--force*) blocked --force anywhere and --force-with-lease, not -f.
//   Bash(git push *--force) with Bash(git push *--force *) blocked --force and let
//   --force-with-lease run. Bash(git push -f*) with Bash(git push * -f*) blocked -f anywhere and
//   let "git push origin bug-fix" run.
// - Bash(git push * main) with Bash(git push * main *) blocked git push origin main with or without
//   flags, and let a bare git push, HEAD:main and a branch called maintenance run.
// - Bash(terraform apply *) blocked terraform apply with and without arguments and after cd x &&;
//   not terraform -chdir=. apply.
// - Bash(rm *-rf*) with Bash(rm *-fr*) blocked rm -rf, rm -v -rf and rm -fr; not rm -r -f or rm -Rf.
// - Bash(git commit *--no-verify*) blocked the flag in any position; not git commit -n.
// - Bash(git reset --hard *) blocked git reset --hard and git reset --hard HEAD; not
//   git reset HEAD --hard.
// - Bash(sudo *) blocked sudo, sudo -n true and echo x | sudo tee.
// - Edit(.env) blocked the Edit and Write tools on .env and sub/.env, echo A=1 >> .env and
//   sed -i on it; not python3 -c "open('.env','a')...", and no reads.
// - Read(.env) blocked the Read, Edit, Write and Grep tools and cat .env; not grep -r TOKEN . or a
//   script that opens the file.
// - A deny or ask rule held under --permission-mode bypassPermissions.
// - A PreToolUse hook on Bash that exits 2 blocked git push, git -C . push and sh -c 'git push'.
// - permissions.defaultMode in the project file, with nothing allowed on the command line:
//   acceptEdits let Edit and Write run unprompted (git push, git commit and terraform still needed
//   approval); auto and bypassPermissions changed nothing; dontAsk refused every call.
// - Settings are per start folder: a deny rule in sub/.claude/settings.json did nothing for a session
//   started at the root, and the root's rule did nothing for one started in sub/.
// Docs: https://code.claude.com/docs/en/permissions ("What a Bash rule doesn't match", "Read and
// Edit") and https://code.claude.com/docs/en/memory ("CLAUDE.md instructions shape Claude's behavior
// but are not a hard enforcement layer"), read the same day.

export type EnforceTool = "Bash" | "Edit" | "Read";

export interface Action {
  tool: EnforceTool;
  /** What is forbidden, for the message: "git push --force", ".env". */
  label: string;
  /** Permission rules that stop it. */
  rules: string[];
  /** Example commands or paths the action stands for; existing rules are matched against these. */
  probes: string[];
  /** Lower-case text a related rule would contain ("git reset --hard", ".env"); a looser match than the probes. */
  hint: string;
  /** For the fixed actions: every pattern must be in a rule's text for it to count as related. */
  related?: RegExp[];
  /** What the suggested rules do not stop, in a few words. */
  gap: string;
}

export interface Prohibition {
  /** 0-based line. */
  line: number;
  /** 0-based column of the prohibition word. */
  col: number;
  /** The sentence, trimmed and capped, for reports. */
  text: string;
  /** ask: the text allows it after asking. */
  mode: "deny" | "ask";
  action: Action;
}

const MAX_LINE = 4000;
const MAX_SENTENCE = 500;
const MAX_PER_FILE = 200;

// --- Commands --------------------------------------------------------------------------------

/**
 * Programs an agent starts from the shell. Names that are also everyday code or prose ("go", "node",
 * "make") need a subcommand next to them; see MULTI_ONLY.
 */
const COMMANDS = new Set(
  (
    "git gh npm npx pnpm yarn bun bunx pip pip3 pipx uv poetry conda cargo rustup go make docker docker-compose podman kubectl helm " +
    "terraform tofu terragrunt pulumi aws gcloud az sudo rm chmod chown curl wget ssh scp rsync psql mysql prisma alembic rails rake " +
    "bundle gem python python3 node deno composer php mvn gradle dotnet flutter dart xcodebuild pod brew apt apt-get yum dnf systemctl " +
    "vercel netlify fly flyctl wrangler firebase supabase heroku ansible ansible-playbook vagrant nx turbo lerna changeset twine eas " +
    "expo cdk sam serverless sls doctl dd pkill killall shutdown reboot tsc eslint prettier jest vitest pytest ruff mypy biome bazel " +
    "nix pre-commit husky sed"
  ).split(" "),
);
const MULTI_ONLY = new Set("go make python python3 node php dart sed bundle gem task nix aws az".split(" "));
/** Programs that may be named without backticks ("never use npm"). */
const BARE = new Set("git npm npx pnpm yarn bun pip pip3 sudo terraform kubectl docker helm cargo poetry".split(" "));
/** Second words accepted without backticks after a BARE program. */
const BARE_SUB = new Set(
  "push commit reset rebase clean stash checkout merge add restore revert pull fetch tag publish install uninstall update upgrade apply destroy delete deploy run exec rm prune down".split(" "),
);
const TOKEN = /^[A-Za-z0-9@:_.\/+,~^-]+$/;
const PLACEHOLDER = /[<>[\]{}$*]|\.\.\.|\u2026/;
/** Stand-in arguments: "python script.py", "npm install foo". */
const FILL_IN = /^(?:script|file|filename|foo|bar|baz|example|path|name|package|pkg|x{2,}|(?:your|my|some)[-_]?\w+)(?:\.\w+)?$/i;

const quote = (rules: readonly string[]): string => rules.map((r) => `"${r}"`).join(rules.length === 2 ? " and " : ", ");
const WRITTEN = "it matches the command as written, not sh -c or a script that runs it";

function forcePush(withLease: boolean): Action {
  return {
    tool: "Bash",
    label: "git push --force",
    rules: withLease
      ? ["Bash(git push *--force)", "Bash(git push *--force *)", "Bash(git push -f*)", "Bash(git push * -f*)"]
      : ["Bash(git push *--force*)", "Bash(git push -f*)", "Bash(git push * -f*)"],
    probes: ["git push --force", "git push -f", "git push --force origin main", "git push origin main --force"],
    hint: "git push --force",
    related: [/git push/, /--force|(?:^|\s)-f\b/],
    gap: `${withLease ? "--force-with-lease still runs; " : "this also stops --force-with-lease; "}git -C . push and sh -c are not matched`,
  };
}

function pushTo(branch: string): Action {
  return {
    tool: "Bash",
    label: `push to ${branch}`,
    rules: [`Bash(git push * ${branch})`, `Bash(git push * ${branch} *)`],
    probes: [`git push origin ${branch}`],
    hint: `git push origin ${branch}`,
    related: [/git push/, new RegExp(`\\b${branch}\\b`)],
    gap: `a bare git push from a checkout of ${branch}, HEAD:${branch} and git -C . push are not matched, so keep branch protection on the server`,
  };
}

const NO_VERIFY: Action = {
  tool: "Bash",
  label: "--no-verify",
  rules: ["Bash(git commit *--no-verify*)", "Bash(git push *--no-verify*)"],
  probes: ["git commit --no-verify", "git commit -m x --no-verify", "git push --no-verify"],
  hint: "--no-verify",
  gap: "the short form git commit -n is not matched",
};

const RM_RF: Action = {
  tool: "Bash",
  label: "rm -rf",
  rules: ["Bash(rm *-rf*)", "Bash(rm *-fr*)"],
  probes: ["rm -rf x", "rm -fr x"],
  hint: "rm -rf",
  related: [/\brm -[a-z]*r/i],
  gap: "rm -r -f, rm -Rf and sh -c are not matched",
};

/** A command as written in the text, or null when it is not one we can turn into a rule. */
function commandAction(raw: string, solo: boolean): Action | null {
  let s = raw.trim().replace(/^\$\s+/, "");
  if (s.length > 120 || /[|;&()="'\\!]/.test(s)) return null;
  s = s.replace(/\s+/g, " ");
  const all = s.split(" ");
  const tokens: string[] = [];
  for (const t of all) {
    if (PLACEHOLDER.test(t) || FILL_IN.test(t)) break;
    if (!TOKEN.test(t)) return null;
    tokens.push(t);
  }
  if (!tokens.length || tokens.length > 6) return null;
  const cut = tokens.length < all.length;
  const first = tokens[0]!;
  const script = /^\.\/[\w.\/-]+$/.test(first);
  if (!script && !COMMANDS.has(first)) return null;
  if (tokens.length === 1 && (cut || MULTI_ONLY.has(first) || !solo)) return null;
  // A placeholder right after the program ("git <cmd>") names nothing.
  if (cut && tokens.length < 2) return null;
  if (first === "sudo") return { tool: "Bash", label: "sudo", rules: ["Bash(sudo *)"], probes: ["sudo x"], hint: "sudo", gap: WRITTEN };
  const flags = tokens.filter((t) => t.startsWith("-"));
  const lower = tokens.join(" ").toLowerCase();
  if (first === "git" && tokens[1] === "push") {
    if (tokens.length === 3 && flags.some((f) => f === "--force" || f === "-f")) return forcePush(false);
    const branch = tokens.slice(2).find((t) => /^(?:main|master)$/.test(t));
    if (branch && !flags.length) return pushTo(branch);
  }
  if (first === "git" && flags.includes("--no-verify")) return NO_VERIFY;
  if (first === "rm" && tokens.length === 2 && /^-(?:rf|fr)$/i.test(tokens[1]!)) return RM_RF;
  const label = tokens.join(" ");
  const firstFlag = tokens.findIndex((t) => t.startsWith("-"));
  // One flag at the end ("docker compose down -v"): match it in any position.
  if (flags.length === 1 && firstFlag === tokens.length - 1 && firstFlag > 0) {
    const head = tokens.slice(0, firstFlag).join(" ");
    const f = flags[0]!;
    const rules = f.startsWith("--") ? [`Bash(${head} *${f}*)`] : [`Bash(${head} ${f}*)`, `Bash(${head} * ${f}*)`];
    return { tool: "Bash", label, rules, probes: [label, `${label} x`], hint: lower, gap: WRITTEN };
  }
  return {
    tool: "Bash",
    label,
    rules: [`Bash(${label} *)`],
    probes: [label, `${label} x`],
    hint: lower,
    gap: flags.length ? `${WRITTEN}, and not the flags in another order` : script ? "it matches the command as written, not bash or sh with the script as an argument" : first === "git" || first === "terraform" || first === "make" ? `${WRITTEN}, and not an option before the subcommand (${first === "terraform" ? "terraform -chdir=. ..." : `${first} -C . ...`})` : WRITTEN,
  };
}

// --- Paths -----------------------------------------------------------------------------------

const FILE_EXT = /\.(?:md|mdx|mdc|json|jsonc|json5|ya?ml|toml|lock|ts|tsx|js|jsx|mjs|cjs|py|go|rs|rb|java|kt|swift|sql|env|txt|sh|bash|css|scss|html|xml|cfg|ini|conf|proto|graphql|gql|snap|csv|tf|tfvars|tfstate|pem|key|plist|gradle|sum|mod|prisma|pbxproj|xcconfig|properties|ps1|psm1|bat|cs|c|h|cpp|hpp|vue|svelte|ex|exs|scala|lua|zig)$/i;

const DOTFILE = /^\.(?:env(?:\.[\w*.-]+|\*)?|git\w+|[a-z-]+rc(?:\.\w+)?|[a-z-]+ignore|editorconfig|tool-versions|[a-z][\w-]*\.(?:json|jsonc|ya?ml|toml|js|cjs|mjs|ts))$/i;

export interface PathRef {
  /** As written, without ./ in front. */
  path: string;
  /** Ends in a slash, or has no extension and is not a dotfile. */
  dir: boolean;
  /** Has a folder part, so it must be resolved against the tree. */
  nested: boolean;
}

/** A file or folder path written in a code span, or null. */
export function pathRef(raw: string): PathRef | null {
  let p = raw.trim();
  if (!p || p.length > 120 || /[\s<>{}()$|;&="'\\,:!?#%]|\.\.|^~|^-/.test(p)) return null;
  if (/^(?:process|import\.meta|os|std|self|this)\./.test(p)) return null;
  p = p.replace(/^\.\//, "");
  if (p.startsWith("/")) return null;
  const dir = p.endsWith("/") || p.endsWith("/**") || p.endsWith("/*");
  const clean = p.replace(/\/\*{0,2}$/, "");
  if (!clean || !/^[\w@.*\/+-]+$/.test(clean) || /^\*+$/.test(clean)) return null;
  const base = clean.split("/").pop()!;
  const nested = clean.includes("/");
  // A dotfile, not a bare extension (".mjs").
  const dotfile = DOTFILE.test(base) || (dir && /^\.[A-Za-z][\w.-]*$/.test(base));
  const hasExt = FILE_EXT.test(base);
  if (!dir && !nested && !dotfile && (!hasExt || base.startsWith("."))) return null;
  // A dotted name with no known extension is code (state.value), not a file.
  if (!dir && !dotfile && !hasExt && base.includes(".")) return null;
  return { path: clean, dir: dir || (!dotfile && !hasExt), nested };
}

/** The action for a path that is already root-relative (or has no folder part). */
export function pathAction(tool: "Edit" | "Read", ref: PathRef, rootRel: string | null): Action {
  // Anchored at the project root when we know where it is; a bare name matches at any depth.
  const body = rootRel !== null ? `/${rootRel}` : ref.path;
  const rule = `${tool}(${body}${ref.dir ? "/**" : ""})`;
  return {
    tool,
    label: ref.path + (ref.dir ? "/" : ""),
    rules: [rule],
    probes: [(rootRel ?? ref.path) + (ref.dir ? "/x" : "")],
    hint: ref.path.split("/").pop()!.toLowerCase(),
    gap:
      tool === "Edit"
        ? "it covers the Edit and Write tools, shell redirects and sed -i, not a script that writes the file"
        : "it covers the Read, Edit, Write and Grep tools and cat, not grep -r or a script that opens the file",
  };
}

// --- Sentences -------------------------------------------------------------------------------

const QUICK = /never|not\b|n['’]t\b/i;
const MARKER = /(^|[^A-Za-z0-9_`-])(never|do not|don['’]t|must not|must never|should never|may not|under no circumstances)(?![A-Za-z0-9_-])/gi;
/** Words allowed between the start of the sentence and the prohibition word. */
const LEAD = new Set("important critical warning caution note rule rules please you claude agent agents the ai assistant must should always also and but so then however absolutely strictly simply just ever we i will do".split(" "));
const PRE_CONDITION = /\b(?:if|when|whenever|unless|while|once|after|before|during|until|where|except|because|for|in|on|with)\b/i;
const ASK = /\b(?:without|unless|until|before)\b[^.;]{0,80}?\b(?:ask(?:ing|ed|s)?|permission|approv\w+|confirm\w*|consent|instruct\w+|told|request\w*|authori[sz]\w+|sign-?off|go-?ahead|user|human|maintainer|me|my)\b/i;
const CONDITION = /\b(?:unless|except|without|until|before|after|if|when|whenever|while|during|outside|inside|only|other than|apart from|against|as long as)\b/i;
const ADVERBS = /^(?:(?:ever|directly|manually|just|simply|blindly|automatically|try to|attempt to|you|should|must|be)\s+)*/i;
const SPAN = /^`([^`]{1,160})`/;
/** Words after the command or path that change nothing: "directly", "by hand", "instead of `pnpm`". */
const FILLER = /^\s*(?:instead(?:\s+of\s+[^.;,]{1,40})?|here|at all|ever|again|yourself|directly|manually|by hand|in this (?:repo|repository|project|codebase|workspace))\b/i;
/** The sentence ends, or a reason follows. */
const TERMINAL = /^\s*(?:[.;:!?](?:\s|$|[*_)"'])|[)\]]|[\u2014\u2013-](?:\s|$)|\()/;
const PLAIN_TERMINAL = /^\s*[.;!?](?:\s|$|[*_)"'])/;
/** After a comma, what starts a reason or a new clause rather than another object. */
const COMMA_CLAUSE = /^\s*,\s*(?:they|it|this|that|these|those|which|as|since|because|use|run|always|and|so|prefer|instead|even|ever|including|not even|never|but)\b/i;
/** Between the object and "unless asked": words that narrow the rule to a place or a case. */
const NARROWS = /\b(?:for|to|on|onto|into|in|from|directly|when|if|against)\b/i;

const EDIT_VERB = /^(?:(?:hand[- ]?|manually\s+|directly\s+)?(?:edit|modify|change|touch|alter|update|overwrite|rewrite)|write\s+(?:to|into)|make\s+(?:any\s+)?(?:changes|edits)\s+to)\b/i;
const READ_VERB = /^(?:read|open|cat|view|access|look\s+at|inspect|print|display)\b/i;
/** "edit, delete or move": more verbs joined to the first. */
const MORE_VERBS = /^(?:\s*(?:,|\/|or|and|nor)\s*(?:or\s+|and\s+)?[a-z-]{3,12})*\s+/i;
const OBJECT_WORDS = /^(?:(?:the|any|a|an|your|its|our|files?|anything|contents?|code|generated|existing|directly|manually|by hand|in|inside|under|within|of|from)\s+)*/i;
const RUN_VERB = /^(?:run|execute|invoke|call|use|issue|type)\b\s*/i;
const BRANCH = "(main|master)";
const PUSH_TO = new RegExp(`^(?:(?:git\\s+)?commit\\s*(?:or|and|/|,)\\s*)?(?:git\\s+)?push\\s+(?:(?:directly|straight|code|changes|commits|anything)\\s+)*(?:to|on|onto|into)\\s+(?:the\\s+)?(?:remote\\s+|origin\\s+|origin/|upstream\\s+)?[\`'"*]*${BRANCH}[\`'"*]*(?:\\s+(?:or|and|/)\\s+[\`'"*]*${BRANCH}[\`'"*]*)?(?:\\s+branch(?:es)?)?(?:\\s+directly)?`, "i");
const FORCE_PUSH = /^(?:use\s+|do\s+(?:a\s+)?|run\s+(?:a\s+)?)?(?:`)?(?:force[- ]push(?:es|ing)?|(?:git\s+)?push(?:ing)?\s+(?:with\s+)?(?:`)?(?:--force|-f)\b(?!-))(?:`)?(?:\s+(?:to\s+)?(?:any|a|the|remote)?\s*(?:branch(?:es)?|remote)?)?/i;
const SKIP_HOOKS = /^(?:(?:use|pass|add)\s+(?:the\s+)?(?:`)?--no-verify(?:`)?(?:\s+flag)?|(?:skip|bypass)\s+(?:the\s+)?(?:pre-commit\s+|git\s+|commit\s+)?hooks?(?:\s+(?:with\s+|\(\s*)(?:`)?--no-verify(?:`)?\)?)?)/i;
/** "commit", "push", "commit or push", with nothing but a generic object. Base forms only: "never pushes" describes code. */
const PLAIN_GIT = /^(?:git\s+)?(commit|push)(?![\w-])(?:\s*(?:or|and|\/|,)\s*(?:git\s+)?(commit|push)(?![\w-]))?(?:\s+(?:changes|code|anything|your work|to (?:the\s+)?(?:remote|origin|github|upstream)))?/i;

interface Sentence {
  text: string;
  /** Offset of text[0] in the paragraph. */
  at: number;
}

/** The text without list and quote markers, cut into sentences outside code spans. */
function sentences(line: string): Sentence[] {
  const lead = /^[\s>]*(?:(?:[-*+]|\d{1,3}[.)])\s+)?(?:\[[ xX]\]\s+)?/.exec(line)![0].length;
  const out: Sentence[] = [];
  let start = lead;
  let code = false;
  for (let i = lead; i < line.length; i++) {
    const c = line.charCodeAt(i);
    if (c === 96) code = !code;
    else if (!code && (c === 46 || c === 33 || c === 63 || c === 59) && (i + 1 === line.length || line.charCodeAt(i + 1) === 32)) {
      out.push({ text: line.slice(start, Math.min(i + 1, start + MAX_SENTENCE)), at: start });
      start = i + 1;
      while (start < line.length && line.charCodeAt(start) === 32) start++;
      i = start - 1;
    }
  }
  if (start < line.length) out.push({ text: line.slice(start, start + MAX_SENTENCE), at: start });
  return out;
}

const plain = (s: string): string => s.replace(/[*_~`#[\]()"'“”‘’|]/g, " ");

const OTHER_AGENT = /\b(?:codex|cursor|copilot|gemini|windsurf|aider|cline|kiro|devin|opencode)\b/i;

/** True when the text before the prohibition word leaves it an instruction to the reader. */
function leadOk(pre: string): boolean {
  if (PRE_CONDITION.test(pre)) return false;
  let p = plain(pre).trim();
  // "Git: never ..." and "Safety - never ...": a short label.
  const label = /^(.{0,40}?)(?::|\s[\u2014\u2013-])\s*$/.exec(p);
  // A label that names another agent scopes the rule to it.
  if (label && OTHER_AGENT.test(label[1]!)) return false;
  if (label && label[1]!.trim().split(/\s+/).length <= 4) return true;
  // "Shared across every worktree \u2014 never `git stash`": the reason first, then the rule.
  if (/[\u2014\u2013:]\s*$/.test(pre.trimEnd().replace(/[*_]+$/, "")) && pre.length <= 120) return true;
  p = p.replace(/[^A-Za-z\s]/g, " ");
  for (const w of p.split(/\s+/)) if (w && !LEAD.has(w.toLowerCase())) return false;
  return true;
}

interface Parsed {
  actions: Action[];
  /** Raw paths, for the caller to resolve. */
  paths: Array<{ tool: "Edit" | "Read"; ref: PathRef }>;
  /** Text after the object. */
  rest: string;
  /** A bare "commit" or "push": held to a stricter ending. */
  plainGit?: boolean;
}

const JOIN = /^\s*(?:,\s*(?:or\s+|and\s+)?|\/\s*|or\s+|and\s+|nor\s+)/i;

/** Code spans in a row, joined by commas, "or", "and" or a slash. */
function spans(s: string): { items: string[]; rest: string } {
  const items: string[] = [];
  let rest = s;
  for (let n = 0; n < 8; n++) {
    const m = SPAN.exec(rest);
    if (!m) break;
    items.push(m[1]!);
    rest = rest.slice(m[0].length);
    const j = JOIN.exec(rest);
    if (!j || rest.charAt(j[0].length) !== "`") break;
    rest = rest.slice(j[0].length);
  }
  return { items, rest };
}

/** "npm", "git push --force", "npm, yarn or pnpm" written without backticks. */
function bareCommands(after: string, verb: boolean): { actions: Action[]; rest: string } | null {
  const actions: Action[] = [];
  let rest = after;
  for (let n = 0; n < 5; n++) {
    const m = /^([a-z][a-z0-9-]*)((?:\s+(?:--?[A-Za-z][\w-]*|[a-z]+))*)/.exec(rest);
    if (!m || !BARE.has(m[1]!)) break;
    const tokens = [m[1]!];
    let used = m[1]!.length;
    const words = m[2]!.match(/\s+\S+/g) ?? [];
    for (let i = 0; i < words.length && i < 4; i++) {
      const w = words[i]!.trim();
      if (!(w.startsWith("-") || (i === 0 && BARE_SUB.has(w)))) break;
      tokens.push(w);
      used += words[i]!.length;
    }
    // "never git ..." needs a subcommand; other programs need "use" or "run" in front.
    if (tokens.length < 2 && (m[1] === "git" || (!verb && m[1] !== "sudo"))) break;
    const a = commandAction(tokens.join(" "), true);
    if (!a) break;
    actions.push(a);
    rest = rest.slice(used);
    const j = JOIN.exec(rest);
    if (!j || !/^[a-z]/.test(rest.slice(j[0].length))) break;
    const next = /^[a-z][a-z0-9-]*/.exec(rest.slice(j[0].length));
    if (!next || !BARE.has(next[0])) break;
    rest = rest.slice(j[0].length);
  }
  return actions.length ? { actions, rest } : null;
}

/** Commands in backticks, after an optional "run" or "use". Null when the first thing is not a command we know. */
function spanCommands(post: string): Parsed | null {
  const run = RUN_VERB.exec(post);
  const runs = run ? /^(?:run|execute|invoke|call|issue|type)/i.test(run[0]) : false;
  const after = (run ? post.slice(run[0].length) : post).replace(/^(?:the\s+)?(?:commands?\s+)?/i, "");
  const sp = spans(after);
  if (!sp.items.length) return null;
  const actions: Action[] = [];
  for (const it of sp.items) {
    const a = commandAction(it, true);
    if (!a) return null;
    // "never run `./x.sh`" needs the verb; "never `./x.sh`" could be anything.
    if (it.trim().startsWith("./") && !runs) return null;
    actions.push(a);
  }
  return { actions, paths: [], rest: sp.rest.replace(/^\s+(?:commands?)\b/i, "") };
}

function parseObject(post: string, lease: boolean): Parsed | null {
  const cmds = spanCommands(post);
  if (cmds) return cmds;
  let m: RegExpExecArray | null;
  if ((m = FORCE_PUSH.exec(post))) return { actions: [forcePush(lease)], paths: [], rest: post.slice(m[0].length) };
  if ((m = PUSH_TO.exec(post))) {
    const branches = [m[1]!, ...(m[2] ? [m[2]] : [])].map((b) => b.toLowerCase());
    return { actions: [...new Set(branches)].map(pushTo), paths: [], rest: post.slice(m[0].length) };
  }
  if ((m = SKIP_HOOKS.exec(post))) return { actions: [NO_VERIFY], paths: [], rest: post.slice(m[0].length) };
  const verb = EDIT_VERB.exec(post) ?? READ_VERB.exec(post);
  if (verb) {
    let after = post.slice(verb[0].length);
    const more = MORE_VERBS.exec(after);
    if (!more) return null;
    const verbs = (verb[0] + more[0]).toLowerCase();
    after = after.slice(more[0].length);
    after = after.slice(OBJECT_WORDS.exec(after)![0].length);
    // "generated files: `a`, `b`"
    after = after.replace(/^(?:generated\s+)?(?:files?|folders?|director(?:y|ies)|paths?)\s*:\s*/i, "");
    const tool: "Edit" | "Read" = /\b(?:read|open|cat|view|access|look|inspect|print|display)\b/.test(verbs) ? "Read" : "Edit";
    const bare = /^(\.env(?:\.[\w*]+|\*)?)(?![\w/])/.exec(after);
    if (bare) {
      const ref = pathRef(bare[1]!);
      return ref ? { actions: [], paths: [{ tool, ref }], rest: after.slice(bare[0].length).replace(/^\s+files?\b/i, "") } : null;
    }
    const sp = spans(after);
    if (!sp.items.length) return null;
    const paths: Parsed["paths"] = [];
    for (const it of sp.items) {
      const ref = pathRef(it);
      if (!ref) return null;
      paths.push({ tool, ref });
    }
    return { actions: [], paths, rest: sp.rest.replace(/^\s+(?:files?|folders?|director(?:y|ies))\b/i, "") };
  }
  const run = RUN_VERB.exec(post);
  const after = (run ? post.slice(run[0].length) : post).replace(/^(?:the\s+)?(?:commands?\s+)?/i, "");
  if (after.startsWith("`")) return null;
  const bare = bareCommands(after, !!run);
  if (bare) return { actions: bare.actions, paths: [], rest: bare.rest };
  if (!run && (m = PLAIN_GIT.exec(post))) {
    const subs = [...new Set([m[1]!.toLowerCase(), ...(m[2] ? [m[2].toLowerCase()] : [])])];
    const actions = subs.map((s) => commandAction(`git ${s}`, true)!);
    return { actions, paths: [], rest: post.slice(m[0].length), plainGit: true };
  }
  return null;
}

/** What the text after the object makes of the rule: a flat no, "not without asking", or something we can't express. */
function ending(rest: string, plainGit: boolean): "deny" | "ask" | null {
  let t = rest.replace(/^[`*_]+/, "");
  for (let n = 0; n < 3; n++) {
    const f = FILLER.exec(t);
    if (!f) break;
    t = t.slice(f[0].length);
  }
  t = t.replace(/^[`*_]+/, "");
  if (!t.trim()) return "deny";
  const q = /^(.{0,120}?)\b(?:without|unless|until|before)\b/i.exec(t);
  if (q && ASK.test(t)) {
    const between = q[1]!;
    const first = between.split(",")[0]!;
    if (!NARROWS.test(first) && (!between.trim() || /^\s*(?:,|or\b|and\b)/i.test(between))) return "ask";
  }
  if (CONDITION.test(t)) return null;
  if (plainGit) return PLAIN_TERMINAL.test(t) ? "deny" : null;
  return TERMINAL.test(t) || COMMA_CLAUSE.test(t) ? "deny" : null;
}

export interface RawProhibition {
  line: number;
  col: number;
  text: string;
  mode: "deny" | "ask";
  actions: Action[];
  paths: Array<{ tool: "Edit" | "Read"; ref: PathRef }>;
}

/** Headings and lead-in lines that make every list item under them a prohibition ("## Never", "Do NOT:"). */
const LIST_HEAD = /^[\s>#*_-]*(?:(?:you\s+)?(?:must\s+)?never(?:\s+do)?|do\s+not|don['’]t|must\s+not|what\s+not\s+to\s+do|forbidden|prohibited|not\s+allowed)(?:\s+(?:do\s+)?(?:any\s+of\s+)?(?:these|this|the\s+following))?[\s:*_]*$/i;
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,3}[.)])\s+/;
const SCOPE_LEAD = /^[\s>*_#-]*(?:(?:when|whenever|if|while|during|examples?|for example|for instance|e\.g\.|bad|wrong)\b|(?:[\w ]{0,30}\bfor\s+)?working (?:with|on|in)\b)[^.]{0,120}:[\s*_]*$/i;
const BLOCK_START = /^\s*(?:#{1,6}\s|\||```|~~~|<|[-*_]{3,}\s*$)/;

interface Found {
  at: number;
  text: string;
  mode: "deny" | "ask";
  parsed: Parsed;
}

function fromSentence(s: Sentence, lease: boolean, whole: boolean): Found | null {
  let post: string;
  let at: number;
  if (whole) {
    post = s.text;
    at = s.at;
  } else {
    MARKER.lastIndex = 0;
    let found: RegExpExecArray | null = null;
    for (let n = 0; n < 2; n++) {
      const m = MARKER.exec(s.text);
      if (!m) break;
      const pre = s.text.slice(0, m.index + m[1]!.length);
      // Inside a code span: an example, not a rule.
      if ((pre.split("`").length - 1) % 2 === 1) continue;
      if (leadOk(pre)) {
        found = m;
        break;
      }
    }
    if (!found) return null;
    at = s.at + found.index + found[1]!.length;
    post = s.text.slice(found.index + found[0].length);
  }
  // Struck-through text is a rule somebody withdrew.
  if (s.text.includes("~~")) return null;
  post = post.replace(/^[\s*_:]+/, "");
  post = post.slice(ADVERBS.exec(post)![0].length);
  const parsed = parseObject(post, lease);
  if (!parsed) return null;
  const mode = ending(parsed.rest, !!parsed.plainGit);
  return mode ? { at, text: s.text.trim().slice(0, 200), mode, parsed } : null;
}

/**
 * Prohibitions in a steering file's text. `fence` marks lines inside code fences or frontmatter
 * (1 = skip). A sentence wrapped over several lines is read as one. Paths come back unresolved;
 * see pathAction.
 */
export function findProhibitions(text: string, lineStart: (i: number) => number, lineEnd: (i: number) => number, lineCount: number, fence: Uint8Array): RawProhibition[] {
  const out: RawProhibition[] = [];
  /** True while the list items that follow sit under a "Never:" heading. */
  let listUnder = false;
  /** True while the list items that follow sit under a line that sets a condition. */
  let scoped = false;
  /** Indent of the outermost items of the list being read, or -1. */
  let topIndent = -1;
  const get = (i: number): string => {
    const a = lineStart(i);
    return text.slice(a, Math.min(lineEnd(i), a + MAX_LINE));
  };
  for (let i = 0; i < lineCount && out.length < MAX_PER_FILE; i++) {
    if (fence[i]) continue;
    const first = get(i);
    if (!first.trim()) continue;
    const item = LIST_ITEM.test(first);
    if (first.length < 80 && LIST_HEAD.test(first) && /[:#*]/.test(first)) {
      listUnder = true;
      scoped = false;
      topIndent = -1;
      continue;
    }
    if (!item) {
      listUnder = false;
      topIndent = -1;
      // "When reviewing PRs:" narrows every item under it to that case.
      scoped = SCOPE_LEAD.test(first);
    } else {
      const indent = /^\s*/.exec(first)![0].length;
      if (topIndent < 0 || indent < topIndent) topIndent = indent;
      // A sub-item is read in the light of its parent ("Run tests with X" / "- don't start Y by hand").
      if (scoped || indent >= topIndent + 2) {
        while (i + 1 < lineCount && !fence[i + 1] && get(i + 1).trim() && !LIST_ITEM.test(get(i + 1)) && !BLOCK_START.test(get(i + 1))) i++;
        continue;
      }
    }
    if (first.trimStart().startsWith("|")) continue;
    // The paragraph: this line and the wrapped lines after it.
    let para = first;
    const starts = [0];
    const lines = [i];
    while (i + 1 < lineCount && lines.length < 12 && para.length < MAX_LINE && !/^\s*#{1,6}\s/.test(first)) {
      if (fence[i + 1]) break;
      const next = get(i + 1);
      if (!next.trim() || LIST_ITEM.test(next) || BLOCK_START.test(next)) break;
      starts.push(para.length + 1);
      lines.push(i + 1);
      para += " " + next.trim();
      i++;
    }
    const place = (at: number): { line: number; col: number } => {
      let k = 0;
      while (k + 1 < starts.length && starts[k + 1]! <= at) k++;
      // Wrapped lines lost their indent, so the column is only kept on the first.
      return { line: lines[k]!, col: k === 0 ? at : 0 };
    };
    const lease = /force-with-lease/.test(para);
    const ss = sentences(para);
    let hits: Found[] = [];
    if (listUnder && item && ss[0] && !QUICK.test(ss[0].text)) {
      const f = fromSentence(ss[0], lease, true);
      if (f) hits = [f];
    } else if (QUICK.test(para)) {
      for (const s of ss) {
        if (hits.length >= 20) break;
        if (!QUICK.test(s.text)) continue;
        const f = fromSentence(s, lease, false);
        if (f) hits.push(f);
      }
    }
    for (const h of hits) out.push({ ...place(h.at), text: h.text, mode: h.mode, actions: h.parsed.actions, paths: h.parsed.paths });
  }
  return out;
}

// --- Settings --------------------------------------------------------------------------------

export interface SettingsView {
  /** Display path of the file. */
  file: string;
  deny: string[];
  ask: string[];
  allow: string[];
  /** PreToolUse groups that have at least one handler Claude Code would run. */
  preToolUse: HookGroup[];
  /** The file turns plugins on; their hooks are not in the repo. */
  plugins: boolean;
  /** permissions.defaultMode, as written. */
  defaultMode?: string;
  /** disableAllHooks: true. */
  hooksOff: boolean;
}

/** One PreToolUse group: its matcher and the "if" conditions of its handlers (null for a handler with none). */
export interface HookGroup {
  matcher: string;
  ifs: Array<string | null>;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 500) : []);

export function settingsView(file: string, doc: unknown): SettingsView {
  const d = isObj(doc) ? doc : {};
  const perms = isObj(d["permissions"]) ? d["permissions"] : {};
  const pre: HookGroup[] = [];
  const hooks = isObj(d["hooks"]) ? d["hooks"]["PreToolUse"] : undefined;
  if (Array.isArray(hooks)) {
    for (const g of hooks.slice(0, 500)) {
      if (!isObj(g) || !Array.isArray(g["hooks"])) continue;
      // A handler with no type is skipped by Claude Code (claude-hook-shape reports it).
      const live = g["hooks"].slice(0, 50).filter((h): h is Obj => isObj(h) && typeof h["type"] === "string" && h["type"] !== "");
      if (!live.length) continue;
      pre.push({ matcher: typeof g["matcher"] === "string" ? g["matcher"] : "", ifs: live.map((h) => (typeof h["if"] === "string" && h["if"].trim() ? h["if"] : null)) });
    }
  }
  const plugins = isObj(d["enabledPlugins"]) && Object.values(d["enabledPlugins"]).some((v) => v === true || Array.isArray(v));
  const mode = typeof perms["defaultMode"] === "string" ? perms["defaultMode"] : undefined;
  return { file, deny: strings(perms["deny"]), ask: strings(perms["ask"]), allow: strings(perms["allow"]), preToolUse: pre, plugins, ...(mode ? { defaultMode: mode } : {}), hooksOff: d["disableAllHooks"] === true };
}

/** Tool and content of a permission rule, or null. */
function splitRule(rule: string): { tool: string; content: string | null } | null {
  const m = /^([^()\s]+)(?:\((.*)\))?$/s.exec(rule.trim());
  return m ? { tool: m[1]!, content: m[2] === undefined ? null : m[2] } : null;
}

/** Claude Code's Bash wildcard match: * is any text, ":*" and a lone trailing " *" also match the bare command. */
export function bashRuleMatches(pattern: string, cmd: string): boolean {
  let p = pattern.trim().slice(0, 300);
  if (p.endsWith(":*")) p = `${p.slice(0, -2)} *`;
  if (p === "*" || p === "") return true;
  const parts = p.split("*");
  if (parts.length === 1) return p === cmd;
  if (parts.length === 2 && parts[1] === "" && p.endsWith(" *") && cmd === p.slice(0, -2)) return true;
  if (!cmd.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  for (let i = 1; i < parts.length - 1; i++) {
    const j = cmd.indexOf(parts[i]!, at);
    if (j < 0) return false;
    at = j + parts[i]!.length;
  }
  const last = parts[parts.length - 1]!;
  return cmd.length - at >= last.length && cmd.endsWith(last);
}

const normPath = (p: string): string =>
  p.trim().toLowerCase().replace(/^(?:\.\/|\/\/?|\*\*\/)+/, "").replace(/\/\*{1,2}$/, "").replace(/\/$/, "");

/** Whether a deny or ask rule has to do with the action. Loose on purpose: a near match keeps us quiet. */
function ruleCovers(rule: string, a: Action): "exact" | "loose" | null {
  const r = splitRule(rule);
  if (!r) return null;
  if (r.tool === "*") return "exact";
  if (a.tool === "Bash") {
    if (r.tool !== "Bash") return null;
    if (r.content === null) return "exact";
    if (a.probes.some((p) => bashRuleMatches(r.content!, p))) return "exact";
    const lit = r.content.replace(/:\*$/, "").split("*").map((x) => x.trim().toLowerCase()).sort((x, y) => y.length - x.length)[0] ?? "";
    const whole = r.content.toLowerCase();
    if (a.related) return a.related.every((re) => re.test(whole)) ? "loose" : null;
    if (lit.length >= 3 && (lit.includes(a.hint) || a.hint.startsWith(lit))) return "loose";
    return null;
  }
  // A Read deny also blocks edits of the path; an Edit deny does not block reads.
  if (!(r.tool === "Read" || (a.tool === "Edit" && r.tool === "Edit"))) return null;
  if (r.content === null || /^\*{1,2}$/.test(r.content.trim())) return "exact";
  const c = normPath(r.content);
  const p = normPath(a.probes[0]!.replace(/\/x$/, ""));
  if (!c) return "exact";
  if (c === p || p.startsWith(`${c}/`)) return "exact";
  const base = p.split("/").pop()!;
  const cb = c.split("/").pop()!;
  if (c.startsWith(`${p}/`) || cb === base || (cb.includes("*") && bashRuleMatches(cb, base))) return "loose";
  return null;
}

/** Tool names a PreToolUse matcher has to match for the hook to see the action. */
const HOOK_TOOLS: Record<EnforceTool, string[]> = { Bash: ["Bash"], Edit: ["Edit", "Write", "MultiEdit"], Read: ["Read"] };

function matcherSees(matcher: string, tool: EnforceTool): boolean {
  const m = matcher.trim();
  if (m === "" || m === "*") return true;
  if (HOOK_TOOLS[tool].some((t) => m.includes(t))) return true;
  // A pattern with no names in it (".*") matches every tool; one that names other tools does not.
  return m.replace(/[^A-Za-z_]/g, "") === "";
}

/** Whether a PreToolUse group could see the action: its matcher covers the tool and a handler's "if" does not rule it out. */
function hookSees(g: HookGroup, a: Action): boolean {
  if (!matcherSees(g.matcher, a.tool)) return false;
  return g.ifs.some((cond) => {
    if (cond === null) return true;
    const r = splitRule(cond);
    if (!r) return true;
    if (r.tool === "*" || r.content === null) return r.tool === "*" || HOOK_TOOLS[a.tool].includes(r.tool);
    return ruleCovers(cond, a) !== null || (a.tool === "Edit" && r.tool === "Write" && ruleCovers(`Edit(${r.content})`, a) !== null);
  });
}

/** Programs acceptEdits mode runs without a prompt (permission-modes docs), besides file edits. */
const ACCEPT_EDITS_COMMANDS = /^(?:mkdir|touch|rm|rmdir|mv|cp|sed)\b/;

export interface Unprompted {
  file: string;
  /** The allow rule, or "" when it is the mode. */
  rule: string;
  /** The defaultMode that drops the prompt, or "". */
  mode: string;
}

export type Verdict =
  | { state: "enforced"; how: "exact" | "loose" | "mode"; file: string; rule: string }
  | { state: "cant-tell"; why: "hook" | "plugins" | "unreadable"; file: string; allowedBy?: Unprompted }
  | { state: "none"; allowedBy?: Unprompted };

/**
 * What the given settings files do about one action. allowedBy is set when something in them takes
 * away the prompt the default mode would show: an allow rule that covers the action, or
 * defaultMode "acceptEdits" for an edit. Tested on 2.1.357: a project file's acceptEdits let Edit
 * and Write run unprompted, its "auto" and "bypassPermissions" changed nothing, and "dontAsk"
 * refused everything no allow rule covered.
 */
export function judge(a: Action, settings: readonly SettingsView[]): Verdict {
  let loose: Verdict | null = null;
  for (const s of settings) {
    for (const rule of [...s.deny, ...s.ask]) {
      const c = ruleCovers(rule, a);
      if (c === "exact") return { state: "enforced", how: "exact", file: s.file, rule };
      if (c === "loose" && !loose) loose = { state: "enforced", how: "loose", file: s.file, rule };
    }
  }
  if (loose) return loose;
  let allowedBy: Unprompted | undefined;
  for (const s of settings) {
    for (const rule of s.allow) {
      const r = splitRule(rule);
      if (!r) continue;
      const hit =
        a.tool === "Bash"
          ? r.tool === "Bash" && (r.content === null || a.probes.some((p) => bashRuleMatches(r.content!, p)))
          : a.tool === "Edit" && (((r.tool === "Write" || r.tool === "Edit") && r.content === null) || (r.tool === "Edit" && ruleCovers(rule, a) === "exact"));
      if (hit) {
        allowedBy = { file: s.file, rule, mode: "" };
        break;
      }
    }
    if (allowedBy) break;
  }
  // The innermost file that sets a mode wins.
  const moded = [...settings].reverse().find((s) => s.defaultMode !== undefined);
  const mode = moded?.defaultMode ?? "";
  if (mode === "dontAsk" && !allowedBy) return { state: "enforced", how: "mode", file: moded!.file, rule: "defaultMode dontAsk" };
  if (!allowedBy && mode === "acceptEdits" && (a.tool === "Edit" || (a.tool === "Bash" && ACCEPT_EDITS_COMMANDS.test(a.label)))) allowedBy = { file: moded!.file, rule: "", mode };
  const extra = allowedBy ? { allowedBy } : {};
  if (!settings.some((s) => s.hooksOff)) {
    for (const s of settings) if (s.preToolUse.some((g) => hookSees(g, a))) return { state: "cant-tell", why: "hook", file: s.file, ...extra };
    for (const s of settings) if (s.plugins) return { state: "cant-tell", why: "plugins", file: s.file, ...extra };
  }
  return { state: "none", ...extra };
}

export { quote as quoteRules };
