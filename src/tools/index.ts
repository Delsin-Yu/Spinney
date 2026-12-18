import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { ModelCard } from '../agent/models';
import { STEER_INTERRUPTED_TEXT, isSteerAbort } from '../agent/steer';
import { AgentTool, FileWriteEvent, ToolDefinition, ToolRunContext } from '../agent/types';
import type { BackgroundAccess } from '../chat/backgroundHub';
import { clipText } from '../text';
import { appendFileTool } from './appendFile';
import { makeCheckCommandTool, makeKillCommandTool, makeWaitForCommandTool } from './backgroundTools';
import { makeExecCommandTool } from './execCommand';
import { listDirTool } from './listDir';
import { readFileTool } from './readFile';
import { replaceInFileTool } from './replaceInFile';
import { searchFilesTool } from './searchFiles';
import { makeSearchTranscriptsTool } from './searchTranscripts';
import { makeWebFetchTool } from './webFetch';
import { makeWebSearchTool } from './webSearch';
import { writeFileTool } from './writeFile';

/**
 * The tool registry and the helpers every tool shares. Each tool's schema and
 * its implementation live together in its own module (`readFile.ts`,
 * `writeFile.ts`, …); this file only wires them into a `ToolRegistry` and holds
 * the cross-cutting helpers (path resolution, line endings, argument parsing,
 * the inline-result cap).
 *
 * The tool modules import these helpers back from here. That import cycle is
 * safe because every use happens inside `execute()` (call time), long after
 * both modules have finished loading — never at module-init time.
 */

/**
 * The harness's own storage dir (VS Code global storage), injected once at
 * activation by {@link setHarnessStorageDir}. It is the parent of the
 * no-workspace root below, and the only way a tool can learn about it (tools
 * have no `ExtensionContext`).
 */
let harnessStorageDir: string | null = null;
/** The no-workspace root is created at most once per storage dir. */
let noWorkspaceRootReady = false;

/** Point the harness at its global storage dir (see `docs/agents/no-repo-mode.md`). */
export function setHarnessStorageDir(dir: string | null): void {
  harnessStorageDir = dir;
  noWorkspaceRootReady = false;
}

/** Is a workspace folder open? */
export function hasWorkspaceFolder(): boolean {
  return (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
}

/**
 * Resolve the first workspace folder root. **Throws** when no folder is open —
 * it answers "which folder is the workspace", let {@link getAgentRoot} answer
 * "where do relative paths go" instead.
 */
export function getWorkspaceRoot(): string {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    throw new Error('No workspace folder is open.');
  }
  return folders[0].uri.fsPath;
}

/** The scratch root that stands in for a workspace folder in no-repo mode. */
function noWorkspaceRoot(): string {
  const base = harnessStorageDir ?? path.join(os.tmpdir(), 'spinney-storage');
  return path.join(base, 'no-workspace');
}

export type AgentRootKind = 'workspace' | 'scratch';

/**
 * The one base every relative path and every default `cwd` resolves against:
 * the workspace folder when one is open, otherwise a dedicated scratch root
 * under global storage ("no-repo mode") so the whole tool surface stays usable
 * instead of failing on "No workspace folder is open.".
 *
 * The scratch root is created on demand — the first call may touch the disk.
 */
export function agentRootInfo(): { root: string; kind: AgentRootKind } {
  const folders = vscode.workspace.workspaceFolders;
  if (folders && folders.length > 0) {
    return { root: folders[0].uri.fsPath, kind: 'workspace' };
  }
  const root = noWorkspaceRoot();
  if (!noWorkspaceRootReady) {
    try {
      fs.mkdirSync(root, { recursive: true });
      noWorkspaceRootReady = true;
    } catch {
      // Leave the flag unset so a transient failure is retried on the next call.
    }
  }
  return { root, kind: 'scratch' };
}

/** Shorthand for {@link agentRootInfo}`().root`. */
export function getAgentRoot(): string {
  return agentRootInfo().root;
}

/**
 * Map an MSYS/Git-Bash style drive path (`/d/Repos/x`) onto its Windows form
 * (`D:\Repos\x`).
 *
 * Node's win32 `path.isAbsolute` calls `/d/…` absolute — it is "rooted", but at
 * the current drive — so such a path survives `resolvePath` verbatim and is then
 * resolved by the OS against the wrong drive (`D:\d\Repos\x`). The model, which
 * thinks in the shell it is talking to, writes that form often; the tools must
 * understand it instead of silently reading another file.
 *
 * Only a single-letter first segment whose drive actually exists is mapped, and
 * only on Windows: on POSIX `/d` is an ordinary directory, not a drive.
 */
function mapDrivePath(input: string): string {
  if (process.platform !== 'win32') {
    return input;
  }
  const match = /^\/([a-zA-Z])(?=\/|$)/.exec(input);
  if (!match) {
    return input;
  }
  const drive = `${match[1].toUpperCase()}:`;
  if (!fs.existsSync(drive + '\\')) {
    return input;
  }
  // Keep the leading separator: `D:` alone is drive-relative, `D:\` is the root.
  return drive + (input.slice(2).replace(/\//g, '\\') || '\\');
}

/** Resolve a possibly-relative path against the agent root (workspace folder, or scratch). */
export function resolvePath(input: string): string {
  const mapped = mapDrivePath(input);
  if (path.isAbsolute(mapped)) {
    return mapped;
  }
  return path.resolve(getAgentRoot(), mapped);
}

export function ensureNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('Operation aborted.');
  }
}

// ---- Line-ending helpers ----
export function detectEol(content: string): string {
  if (content.indexOf('\r\n') !== -1) return '\r\n';
  if (content.indexOf('\n') !== -1) return '\n';
  if (content.indexOf('\r') !== -1) return '\r';
  return '\n';
}

export function toLf(content: string): string {
  return content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function applyEol(content: string, eol: string): string {
  if (eol === '\n') return content;
  if (eol === '\r') return content.replace(/\n/g, '\r');
  return content.replace(/\n/g, '\r\n');
}

export function eolLabelOf(content: string): string {
  const eol = detectEol(content);
  return eol === '\r\n' ? 'CRLF' : eol === '\r' ? 'CR' : 'LF';
}

// ---- The line diff a file-modifying tool reports ----
/**
 * The lines a file-modifying call added and removed: `{ add, del }`.
 *
 * The tools are the only place that holds both versions, which is why this lives here
 * and not in the UI: `execute` returns one string, so a count that the card can draw has
 * to be computed before the file is written. The card's chip is built from it
 * (`DisplayItem.diff`), and the model reads the same number in the result line.
 *
 * The algorithm is the cheap one that is still exact for the edits we make: strip the
 * lines the two versions share at the top and at the bottom, then take the longest
 * common subsequence of what is left (`add = b - lcs`, `del = a - lcs`). A middle too
 * large to diff (a full rewrite of a big file) falls back to "all removed, all added",
 * which is true, only less fine-grained.
 */
export interface LineDiff {
  add: number;
  del: number;
}

/** Cells of the LCS table above which the middle is not diffed line by line. */
const LINE_DIFF_MAX_CELLS = 4_000_000;

/** The lines of a text, CRLF-normalised, without the phantom line a trailing newline makes. */
function diffLines(text: string): string[] {
  if (!text) return [];
  const lines = toLf(text).split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** The length of the longest common subsequence of two line arrays. */
function lcsLength(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  let prev = new Uint32Array(b.length + 1);
  let cur = new Uint32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    const swap = prev;
    prev = cur;
    cur = swap;
    cur.fill(0);
  }
  return prev[b.length];
}

export function lineDiff(before: string, after: string): LineDiff {
  const a = diffLines(before);
  const b = diffLines(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++;
  }
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  if (!midA.length && !midB.length) return { add: 0, del: 0 };
  if (!midA.length) return { add: midB.length, del: 0 };
  if (!midB.length) return { add: 0, del: midA.length };
  if ((midA.length + 1) * (midB.length + 1) > LINE_DIFF_MAX_CELLS) {
    return { add: midB.length, del: midA.length };
  }
  const common = lcsLength(midA, midB);
  return { add: midB.length - common, del: midA.length - common };
}

/**
 * The suffix a file-modifying tool appends to its result so the card can draw the chip:
 * ` (+12 -3)`. The host reads it back (`takeLineDiff`) and stores it on the display item;
 * the model reads it as the same fact in words it can use. Nothing is appended when the
 * call changed no line — a `(+0 -0)` would be a claim about nothing.
 */
export function lineDiffSuffix(diff: LineDiff): string {
  if (!diff.add && !diff.del) return '';
  return ` (+${diff.add} -${diff.del})`;
}

/** Compile a glob (supporting `*` and a recursive `**`) into a regex over slash-joined paths. */
export function globToRegex(glob: string): RegExp {
  const s = glob
    .replace(/\./g, '\\.')
    // **/ = zero or more directory segments, so **/*.ts also matches top-level files.
    .replace(/\*\*\//g, '\u0000')
    .replace(/\*\*/g, '\u0001')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '(?:.*/)?')
    .replace(/\u0001/g, '.*');
  return new RegExp('^' + s + '$');
}

/**
 * The glob patterns the *user's* settings tell a file search to skip:
 * `search.exclude` + `files.exclude` in their effective, defaults-included form —
 * the same two maps VS Code's own search honours, so a repo-wide grep and the
 * search UI agree on what is even *there*. An entry set to `false` is off; the
 * object form (`{ when: … }`) still names a pattern worth skipping, so it counts
 * as on. Duplicates are dropped: the two maps often repeat a pattern, and the
 * caller turns each one into an `rg --glob` (and, in the fallback walk, a regex).
 */
export function searchExcludeGlobs(): string[] {
  const patterns = new Set<string>();
  const settings = vscode.workspace.getConfiguration();
  for (const section of ['search', 'files']) {
    const excluded = settings.get<Record<string, unknown>>(`${section}.exclude`);
    if (!excluded || typeof excluded !== 'object') {
      continue;
    }
    for (const [pattern, value] of Object.entries(excluded)) {
      if (pattern && value !== false && value !== null && value !== undefined) {
        patterns.add(pattern);
      }
    }
  }
  return [...patterns];
}


/** Fallback for `spinney.searchTimeoutSeconds` — the whole budget of one search, in seconds. */
export const SEARCH_TIMEOUT_DEFAULT_SEC = 10;

/** The range `spinney.searchTimeoutSeconds` is clamped to (the manifest's minimum and maximum). */
export const SEARCH_TIMEOUT_MIN_SEC = 1;
export const SEARCH_TIMEOUT_MAX_SEC = 600;

/**
 * The hard wall-clock budget of **one** search call (`search_files` or
 * `search_transcripts`), in seconds — the whole call, not one attempt: the ripgrep
 * child, a slot queued behind the work budget, and the fallback walk all share it, so
 * a search cannot spend twenty seconds on ripgrep and twenty more on the walk.
 *
 * Read live, like every other tool budget, so a settings change applies to the next
 * call instead of needing a window reload. A non-numeric value falls back to 10, and
 * the value is clamped to [1, 600] here as well as in the manifest, because a
 * hand-edited `settings.json` is not validated by VS Code.
 */
export function searchTimeoutSeconds(): number {
  const configured = vscode.workspace.getConfiguration('spinney').get<number>('searchTimeoutSeconds');
  const value =
    typeof configured === 'number' && Number.isFinite(configured)
      ? Math.floor(configured)
      : SEARCH_TIMEOUT_DEFAULT_SEC;
  return Math.min(Math.max(value, SEARCH_TIMEOUT_MIN_SEC), SEARCH_TIMEOUT_MAX_SEC);
}

/**
 * What a search answers when its budget runs out: an `Error:` line and nothing else —
 * no hits, no count, no partial page that could read as "this is all there is". The
 * sentence names the setting, what is left to try, and the one thing only the user
 * can do.
 */
export function searchTimeoutError(tool: string, root: string, seconds: number): string {
  return (
    `Error: ${tool} timed out after ${seconds} s (spinney.searchTimeoutSeconds) while searching ${root}. ` +
    'No results are returned. Narrow the path, tighten the pattern, add a glob, or lower context; ' +
    'if even a simple query times out, ask the user to raise spinney.searchTimeoutSeconds.'
  );
}



function truncate(s: string, n = 200): string {
  return s.length > n ? clipText(s, n) : s;
}

/**
 * Where oversized tool results are spilled. Under the agent root, so a
 * workspace-local `.spinney/` keeps every agent-produced artifact in one
 * place and no-repo mode gets the same layout inside its scratch root (global
 * storage). `.spinney` is in `SKIP_DIRS`, so a repo-wide search never
 * returns the agent's own scratch — grep a spilled file by passing its exact
 * path instead (single-file search still works).
 */
function spillDir(): string {
  try {
    return path.join(getAgentRoot(), '.spinney', 'tool-output');
  } catch {
    return path.join(os.tmpdir(), 'spinney-tool-output');
  }
}

/** Fallback inline cap when `spinney.maxInlineToolOutput` is absent. */
const DEFAULT_INLINE_LIMIT = 32 * 1024;

/**
 * The character budget of the preview a spill pointer may inline. The line count
 * alone is **not** a bound: a minified JSON, a sourcemap or a bundled asset is one
 * line of megabytes, and this preview once inlined a 7.7 MB `grep` hit whole. The
 * next request then asked for 2.78 M tokens against a 1,048,576-token window, got
 * a 400, and the node was unusable from then on because the tool message lives in
 * `messages` forever. A budget stated in characters (not lines) is what makes the
 * spill pointer a pointer.
 */
const SPILL_PREVIEW_CHARS = 2048;

/**
 * The preview of a spilled result: the first up-to-8 lines, cut to
 * {@link SPILL_PREVIEW_CHARS}. `clipText` keeps the cut on a character boundary,
 * and the caller says in its note that the preview was clipped and why a line
 * range may not help.
 */
function spillPreview(text: string): {
  preview: string;
  clipped: boolean;
  lineCount: number;
  firstLineChars: number;
} {
  const lines = text.split('\n');
  const firstLineChars = lines[0].length;
  const joined = lines.slice(0, 8).join('\n');
  if (joined.length <= SPILL_PREVIEW_CHARS) {
    return { preview: joined, clipped: false, lineCount: lines.length, firstLineChars };
  }
  return {
    preview: clipText(joined, SPILL_PREVIEW_CHARS, ''),
    clipped: true,
    lineCount: lines.length,
    firstLineChars,
  };
}

/**
 * Keep a tool result inline when it is small; otherwise write it to a temp file
 * and return a short pointer (path + size + a preview) so a huge result cannot
 * flood the model's context. On any failure the original text is returned, so a
 * result is never lost.
 */
export function limitInline(text: string, tool: string): string {
  const configured = vscode.workspace
    .getConfiguration('spinney')
    .get<number>('maxInlineToolOutput');
  const limit = typeof configured === 'number' && configured >= 0 ? configured : DEFAULT_INLINE_LIMIT;
  if (!limit || Buffer.byteLength(text, 'utf8') <= limit) {
    return text;
  }
  try {
    const dir = spillDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(
      dir,
      `${tool}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.txt`,
    );
    fs.writeFileSync(file, text, 'utf8');
    const bytes = Buffer.byteLength(text, 'utf8');
    const { preview, clipped, lineCount, firstLineChars } = spillPreview(text);
    const note = clipped
      ? `Preview clipped at ${SPILL_PREVIEW_CHARS} characters: line 1 alone is ${firstLineChars} ` +
        `characters, so a smaller line range will not shrink it — search the spilled file for a ` +
        `short slice instead.\n`
      : '';
    return (
      `[${tool}: result is ${bytes} bytes / ${lineCount} lines — too large to inline.\n` +
      `Full result written to: ${file}\n` +
      `${note}` +
      `Read it with read_file (line ranges) or grep it with search_files. ${clipped ? 'Preview (clipped):' : 'First lines:'}]\n` +
      `${preview}\n…`
    );
  } catch {
    return text;
  }
}

/**
 * Parse tool-call arguments: **strict JSON only**, the classic
 * OpenAI-compatible contract. A non-object (an array, a bare string, `null`) is
 * as malformed as text that does not parse at all, so both take the one error
 * path below — the model rewrites the call as JSON instead of having a second
 * syntax to learn.
 *
 * The old "verbatim frame" form (a JSON header line followed by
 * `<<<RAW:key>>>…<<<END_RAW:key>>>` blocks carrying unescaped text) is gone: the
 * model wrote the markers *inside* a JSON string ~2% of the time, which is valid
 * JSON, so the markers landed in the file silently. See {@link verbatimFrameError}
 * for the one non-parsing check that is left.
 */
function parseArgs(argsJson: string): Record<string, unknown> {
  if (argsJson && argsJson.trim()) {
    try {
      const parsed = JSON.parse(argsJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Fall through to the one error path: arguments are JSON or they are not.
    }
  }
  throw new Error(`Could not parse tool arguments as JSON: ${truncate(argsJson)}`);
}

/**
 * The one trace of the removed frame syntax: a payload that is *entirely* wrapped
 * in `<<<RAW:key>>>…<<<END_RAW:key>>>`. The frame form was removed from the
 * harness, so this is a **non-parsing sentinel**, not a second syntax — it reads
 * the value the model sent and answers one sentence instead of writing.
 *
 * It exists because the failure it catches is silent and expensive: the shape is
 * *valid JSON*, so without this check the markers themselves are written into the
 * file and the tool result still reads `Wrote …` (two sweeps of this machine's
 * transcripts found 28 such calls out of 962 `frame: true` calls, ≥6 files
 * polluted across 3 workspaces, one `.mjs` then dying with
 * `SyntaxError: Unexpected token '<<'`).
 *
 * The check is deliberately anchored on **both** boundaries: markers in the
 * middle of a payload are legitimate file text (a fixture, or a document about
 * this very history), and only a value that *is* the frame can be nothing but the
 * removed form. Rejecting beats silently stripping the markers: a rewrite would
 * be unrecoverable (there is no way to tell a mistake from an intended payload at
 * that point) and would mask the mistake instead of teaching the plain shape.
 *
 * Returns the complete model-facing answer (already `Error:`-prefixed) so the
 * caller returns it as-is; `undefined` means "this value is file text, go ahead".
 */
export function verbatimFrameError(key: string, value: string): string | undefined {
  const wrapped = new RegExp(`^\\s*<<<RAW:${key}>>>[\\s\\S]*<<<END_RAW:${key}>>>\\s*$`).test(value);
  if (!wrapped) {
    return undefined;
  }
  return (
    'Error: the verbatim frame form was removed from this harness; send the value as a plain ' +
    'JSON string instead. Nothing was written.'
  );
}

// ---- Tolerant parameter names + required-argument validation ----

/**
 * Names the model reaches for instead of the schema's own. The schema stays the
 * contract (it is what the API advertises, and the prompt never restates it), so
 * an alias is folded in **only** when the canonical key is absent — a call that
 * already spells the parameter correctly is never touched, and a stray alias key
 * is not left behind for the tool to trip over.
 *
 * `cmd` is not hypothetical: in one machine's transcripts ~100 `exec_command`
 * calls sent it, and every one died on "Command must not be empty." — an error
 * that names neither the missing parameter nor the wrong one, so the agent
 * retried blind instead of renaming the argument.
 */
const ARG_ALIASES: Record<string, Record<string, string>> = {
  exec_command: { cmd: 'command' },
};

/** Fold a tool's aliases into its parsed arguments (see {@link ARG_ALIASES}). */
function applyArgAliases(tool: string, args: Record<string, unknown>): Record<string, unknown> {
  const aliases = ARG_ALIASES[tool];
  if (!aliases) {
    return args;
  }
  let out: Record<string, unknown> | undefined;
  for (const [alias, canonical] of Object.entries(aliases)) {
    if (!(alias in args)) {
      continue;
    }
    out = out ?? { ...args };
    const value = out[alias];
    delete out[alias];
    if (out[canonical] === undefined) {
      out[canonical] = value;
    }
  }
  return out ?? args;
}

/** Levenshtein distance — only used to spot a mistyped parameter name. */
function editDistance(a: string, b: string): number {
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    rows.push([i]);
  }
  for (let j = 0; j <= b.length; j++) {
    rows[0][j] = j;
  }
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return rows[a.length][b.length];
}

/** Does `sent` look like a mistyped `required` (`cmd`/`command`, `file`/`path`)? */
function isNearMiss(sent: string, required: string): boolean {
  const a = sent.toLowerCase();
  const b = required.toLowerCase();
  if (a === b) {
    return true; // case-only difference
  }
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 2 && long.startsWith(short)) {
    return true;
  }
  if (short.length >= 3 && long.includes(short)) {
    return true;
  }
  return Math.max(a.length, b.length) >= 5 && editDistance(a, b) <= 2;
}

/**
 * Explain a missing required argument so the model can repair the call instead
 * of retrying it: which argument is absent, the keys it actually sent, the
 * schema's own names, and a "did you mean" when one of them is a near-miss.
 */
function missingArgumentError(
  tool: string,
  missing: string[],
  known: string[],
  received: string[],
): string {
  const hints = missing
    .map((name) => {
      const near = received.find((key) => isNearMiss(key, name));
      return near ? `Did you mean "${name}" instead of "${near}"?` : '';
    })
    .filter(Boolean);
  const plural = missing.length > 1 ? 's' : '';
  return (
    `${tool} is missing required argument${plural} ${missing.map((m) => `"${m}"`).join(', ')}. ` +
    `It sent: ${received.length > 0 ? received.join(', ') : '(nothing)'}. ` +
    hints.join(' ') +
    (hints.length > 0 ? ' ' : '') +
    `Parameters: ${known.join(', ')}.`
  );
}

export const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'dist', 'build', '.spinney']);

export class ToolRegistry {
  private readonly tools = new Map<string, AgentTool>();
  /** Tools kept registered (so a call still hits their guard) but not advertised. */
  private hidden = new Set<string>();
  /**
   * The background-terminal access of the session this registry belongs to: the
   * tools mint jobs under `currentOwner()` (the live run's node, else the view
   * focus) and resolve session-local ids through the shared hub.
   */
  private backgroundAccess: BackgroundAccess | null = null;
  /**
   * Transcript roots for `search_transcripts`, resolved at call time (they
   * depend on `spinney.subAgentTranscriptDir` and the global-storage path,
   * so a settings change needs no rebuild).
   */
  private transcriptRoots: (() => string[]) | null = null;
  /**
   * The model card of the node this registry belongs to, resolved at call time (a card
   * edit needs no rebuild, and two nodes running at once each keep their own). The web
   * tools read `searchProvider` off it — never off the tab's dropdown, never off a
   * global setting — because the token and the endpoint belong to that card's provider.
   */
  private webCard: (() => ModelCard | undefined) | null = null;
  /**
   * The one thing a tool reports back to the host: a file it **wrote**, with both sides of
   * the change (`FileWriteEvent`). Installed by the session runtime once per node, so the
   * card's diff is this turn's own bytes — the host never re-reads the file, which would
   * race the next writer.
   */
  private fileWrites: ((change: FileWriteEvent) => void) | null = null;

  constructor() {
    this.buildTools();
  }

  /** (Re)build the tool set, wiring the background-aware tools to this session. */
  private buildTools(): void {
    this.tools.clear();
    const getAccess = () => this.backgroundAccess;
    for (const tool of [
      readFileTool,
      writeFileTool,
      appendFileTool,
      replaceInFileTool,
      listDirTool,
      searchFilesTool,
      makeSearchTranscriptsTool(() => this.transcriptRoots?.() ?? []),
      makeExecCommandTool(getAccess),
      makeCheckCommandTool(getAccess),
      makeWaitForCommandTool(getAccess),
      makeKillCommandTool(getAccess),
      // The two web tools take this node's card: its `searchProvider` decides whether the
      // provider's paid API leads (and which token the request carries), while the
      // keyless chain behind it needs no key, no setting and no configuration at all.
      // See `webAccess.ts` for the one resolver the host installs.
      makeWebSearchTool(() => this.webCard?.()),
      makeWebFetchTool(() => this.webCard?.()),
    ]) {
      this.tools.set(tool.definition.function.name, tool);
    }
  }

  /**
   * Point the background-aware tools at this session's access object (one per
   * session runtime). Registries are per (session, node) inside the hub, so a job
   * belongs to the branch that spawned it.
   */
  setBackgroundAccess(access: BackgroundAccess | null): void {
    this.backgroundAccess = access;
    this.buildTools();
  }

  /**
   * Point `search_transcripts` at the transcript roots (the provider owns the
   * config + global-storage path). Passing `null` disables the tool's search
   * (it returns an explicit error instead of silently finding nothing).
   */
  setTranscriptRoots(provider: (() => string[]) | null): void {
    this.transcriptRoots = provider;
    this.buildTools();
  }

  /**
   * Point the two web tools at **this node's** model card — the same resolver shape as
   * `setTranscriptRoots`, because the answer is per node and may change under a running
   * session (a card edited in the Model Cards page applies to the next call).
   */
  setWebCard(resolver: (() => ModelCard | undefined) | null): void {
    this.webCard = resolver;
    this.buildTools();
  }

  /**
   * Point the three writers at the sink that records what they changed (a file and both
   * sides of it). Passing `null` turns the report off, which is what a read-only registry
   * wants; a writable sub-agent's registry is a `subset`, so this is carried over there.
   */
  setFileWrites(sink: ((change: FileWriteEvent) => void) | null): void {
    this.fileWrites = sink;
    this.buildTools();
  }

  /** A registry with only the named tools (scopes a sub-agent's surface). */
  subset(names: string[]): ToolRegistry {
    const sub = new ToolRegistry();
    sub.tools.clear();
    for (const name of names) {
      const tool = this.tools.get(name);
      if (tool) {
        sub.tools.set(name, tool);
      }
    }
    // Background-aware sub-agents share the parent's session access: a job a
    // sub-agent spawns belongs to the node whose turn is running.
    sub.backgroundAccess = this.backgroundAccess;
    // A writable sub-agent's writes are its **own** node's change: the sink reaches the
    // node the subset was built for, so its card's diff names files that card wrote.
    sub.fileWrites = this.fileWrites;
    sub.hidden = new Set(this.hidden);
    return sub;
  }

  /**
   * Expose the named tools' *definitions* alongside whatever is already present
   * (so a read-only sub-agent's model sees them and may propose them) but make
   * their execution return a clear denial. Defense-in-depth: the tool is visible
   * on the API surface yet denied at the runtime layer.
   */
  withBlocked(names: string[]): ToolRegistry {
    for (const name of names) {
      const tool = this.tools.get(name);
      if (tool) {
        this.tools.set(name, {
          definition: tool.definition,
          execute: async () => `Error: "${name}" is not permitted for this read-only sub-agent.`,
        });
      }
    }
    return this;
  }

  /**
   * Hide the named tools from `definitions` (the model never sees them in the
   * tool list) while keeping them registered, so a hallucinated call still hits
   * the runtime guard instead of silently becoming "unknown tool".
   */
  withHidden(names: string[]): ToolRegistry {
    for (const name of names) {
      if (this.tools.has(name)) {
        this.hidden.add(name);
      }
    }
    return this;
  }

  /** Declare tools with their real *definitions* but a rejecting execution. */
  blocked(names: string[]): ToolRegistry {
    const sub = new ToolRegistry();
    sub.tools.clear();
    for (const name of names) {
      const tool = this.tools.get(name);
      if (tool) {
        sub.tools.set(name, {
          definition: tool.definition,
          execute: async () => `Error: "${name}" is not permitted for this read-only sub-agent.`,
        });
      }
    }
    sub.backgroundAccess = this.backgroundAccess;
    return sub;
  }

  get definitions(): ToolDefinition[] {
    return [...this.tools.entries()]
      .filter(([name]) => !this.hidden.has(name))
      .map(([, t]) => t.definition);
  }

  get names(): string[] {
    return [...this.tools.keys()].filter((name) => !this.hidden.has(name));
  }

  async execute(name: string, argsJson: string, signal?: AbortSignal): Promise<string> {
    const tool = this.tools.get(name);
    if (!tool) {
      return `Error: unknown tool "${name}". Available: ${this.names.join(', ')}`;
    }
    let args: Record<string, unknown>;
    try {
      args = applyArgAliases(name, parseArgs(argsJson || '{}'));
    } catch (err) {
      return `Error: could not parse tool arguments: ${err instanceof Error ? err.message : String(err)}`;
    }
    // Validate the schema's `required` list here, before the tool body runs, so
    // a missing/renamed argument reports *that* instead of whatever the tool
    // happens to make of an absent value (e.g. exec_command's misleading
    // "Command must not be empty.").
    const schema = tool.definition.function.parameters;
    const missing = (schema.required ?? []).filter(
      (key) => args[key] === undefined || args[key] === null,
    );
    if (missing.length > 0) {
      return `Error: ${missingArgumentError(name, missing, Object.keys(schema.properties), Object.keys(args))}`;
    }
    try {
      const ctx: ToolRunContext | undefined = this.fileWrites ? { onFileWritten: this.fileWrites } : undefined;
      return await tool.execute(args, signal, ctx);
    } catch (err) {
      // A steering message cut this call short: "Error: aborted" would read to the
      // model as a failure of the tool, so the one neutral sentence takes its place.
      // The tools that handle the interrupt themselves (`exec_command` moving a
      // foreground command to the background, `wait_for_command`) return normally and
      // never reach this line.
      if (isSteerAbort(signal)) {
        return STEER_INTERRUPTED_TEXT;
      }
      return `Error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}
