// The inputs every load model shares for one call: the folder walk (steering files plus every file
// name, names only), the parsed steering files, and per-call file access.

import { analyse, type Doc } from "../doc.js";
import { walk, type Deadline, type WalkResult } from "../discover.js";
import { UserError, type Sandbox } from "../paths.js";
import { FileIndex } from "./files.js";

export interface LoadContext {
  sandbox: Sandbox;
  deadline?: Deadline;
  walk: WalkResult;
  /** Steering files the walk found and could read, in walk order (folders breadth first, names sorted). */
  docs: Doc[];
  /** "path: reason" for files the walk found but could not read. */
  skippedFiles: string[];
  files: FileIndex;
  /**
   * Every file name under the primary root, root-relative, or null when the walk stopped early (file,
   * entry or time limit) and the list is incomplete. Folders past the depth limit are listed in
   * walk.skippedDirs, like node_modules.
   */
  names: string[] | null;
  /** Only what loads when a session starts at the root is wanted: the planners skip the slow parts of the rest. */
  launchOnly?: boolean;
}

/**
 * `walked`: a walk done elsewhere (git/tree-sandbox.ts walkTree, for a commit's tree, or a lint's).
 * `parsed`: files of that walk already opened and parsed (by a lint), so they are not read twice. The
 * context is then for the launch total only: of the other files it opens those at the root or in a
 * dot folder there, since nothing deeper loads when a session starts.
 */
export async function loadContext(sandbox: Sandbox, deadline?: Deadline, walked?: WalkResult, parsed?: readonly Doc[]): Promise<LoadContext> {
  const found = walked ?? (await walk(sandbox, { collectNames: true, ...(deadline ? { deadline } : {}) }));
  const have = new Map((parsed ?? []).map((d) => [`${d.file.root.real}\0${d.file.rel}`, d]));
  const docs: Doc[] = [];
  const skipped: string[] = [];
  // Every path counts here: which tool loads a file depends on the folder it is reached through.
  for (const f of found.aliases.length ? [...found.files, ...found.aliases] : found.files) {
    if (deadline?.expired) break;
    const known = have.get(`${f.root.real}\0${f.rel}`);
    if (known) {
      docs.push(known);
      continue;
    }
    if (parsed && f.rel.includes("/") && !f.rel.startsWith(".")) continue;
    try {
      const opened = await sandbox.open(f.abs);
      docs.push(analyse(opened, sandbox.displayFile(opened)));
    } catch (e) {
      // The sandbox names the file as it was opened (absolute); show the project-relative path instead.
      skipped.push(`${f.path}: ${e instanceof UserError ? e.message.split(f.abs).join(f.path) : "could not be read"}`);
    }
  }
  const complete = !found.cut.size && !found.cut.time;
  return { sandbox, ...(deadline ? { deadline } : {}), walk: found, docs, skippedFiles: skipped, files: new FileIndex(sandbox, docs), names: complete ? (found.names ?? []) : null, ...(parsed ? { launchOnly: true } : {}) };
}

/** Walked docs under the primary root (not extra memory roots). */
export function primaryDocs(ctx: LoadContext): Doc[] {
  return ctx.docs.filter((d) => d.file.root === ctx.sandbox.primary);
}
