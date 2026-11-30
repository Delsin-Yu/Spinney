/**
 * The file dock of one card: which files a run **wrote**, and how much they changed.
 *
 * A card's steps already say what each call did, one row at a time, but the question a
 * reader actually has after a long run is "which files did this turn touch?" — and that
 * cannot be answered from the steps without scrolling all of them. This module answers it
 * once, for the whole card, in first-seen order: a file written three times is one row with
 * every call id that touched it.
 *
 * **Only writes.** A read is not a change: it leaves the workspace exactly as it found it,
 * and a row for it would be a row no diff can open and no one acts on. The dock is the
 * answer to "what did this card change", so the three writers are the whole of the table.
 *
 * **It is a pure function of the display items**, like `mentions.ts` is of the query and the
 * path list: no `vscode`, no `fs`, no clock. The host owns the items and the webview owns
 * the painting, so every repaint of the dock (and every guard) gets the same rows for the
 * same log.
 *
 * Why the answer is read off the item rather than off `args`: the display copy of `args` is
 * clipped (~8 KiB), so a call whose arguments were long — the exact calls that tend to carry
 * a big `content` or `oldText` — would lose its `path` and vanish from the dock, and a
 * repaint would show a different list than the live view did. `FileAccess` is therefore
 * filled in when the item is created (`fileAccessOf` below), and `cardFilesFromItems` only
 * groups what is already stored.
 *
 * Why a row keeps the path **unresolved**: it is the argument the model gave, usually
 * workspace-relative, and turning it into a `Uri` needs the workspace root — which this
 * module has no business knowing. The click goes out as the string in the row and the host
 * resolves it at click time, exactly like the existing `openFile` route (`resolvePath` in
 * `ChatViewProvider.ts`), so the dock opens the file the model was given, and a session
 * restored on another machine still points where its own root says.
 */

// The item types only: `tree.ts` holds every persisted shape, and this module must stay
// importable where no extension host runs (a guard), so it takes types and no values.
import type { DisplayItem, FileAccess } from './tree';

/**
 * The three writers. They are also the calls `diff` is recorded for (`takeLineDiff` in
 * `runtime.ts`), which is why a row's added/removed counts come from a write item alone.
 */
export const FILE_WRITE_TOOLS: readonly string[] = ['write_file', 'replace_in_file', 'append_file'];

/**
 * The one file a call wrote, or `undefined` when the call is not a file writer.
 *
 * `name` is the tool name exactly as the call carried it — an unknown name, a non-string
 * name and every tool that is not one of the three above all answer `undefined`, because the
 * dock lists writes only.
 *
 * `argsJson` is the call's raw argument text, and it may be **clipped** or empty: that is
 * the display copy, so an unparseable argument is an absent path rather than an error. The
 * path is taken as the argument wrote it and left **unresolved** (no `path.resolve`): the
 * host resolves it against the agent root when the row is clicked, the same rule `openFile`
 * follows. Leading and trailing whitespace is dropped, because a stray newline in the
 * argument would otherwise resolve to a different file than the call itself wrote.
 */
export function fileAccessOf(name: string, argsJson: string): FileAccess | undefined {
  if (typeof name !== 'string' || !FILE_WRITE_TOOLS.includes(name)) {
    return undefined;
  }
  // The display copy can arrive clipped, so a throw here is a normal outcome, not a bug:
  // it only means this call's path is unknown and the call contributes no row.
  let args: unknown;
  try {
    args = JSON.parse(argsJson);
  } catch {
    return undefined;
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return undefined;
  }
  const path = (args as Record<string, unknown>).path;
  if (typeof path !== 'string') {
    return undefined;
  }
  const trimmed = path.trim();
  if (!trimmed) {
    return undefined;
  }
  return { path: trimmed };
}

/**
 * One row of the dock: a file and the calls that wrote it.
 *
 * `calls` is first-seen ordered and de-duplicated, so a row's shape is a fact about the log
 * rather than about how many times the log was folded. `add` / `del` are the summed `diff` of
 * its write calls and stay 0 when no write carried a diff — a writer that changed nothing and
 * a build that recorded no diff look the same here, as they do on the card's own chip.
 */
export interface CardFileRow {
  /** The path as the first call that wrote this file wrote it; never resolved. */
  path: string;
  /** The `DisplayItem.id` of every call that wrote this file, first-seen order. */
  calls: string[];
  add: number;
  del: number;
}

/** A line count from a stored diff, or 0: a missing, non-finite or non-number value never becomes NaN. */
function lineCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Group a card's items into dock rows, in first-seen order of the path.
 *
 * Only `kind:'tool'` items that carry `file` count: a notice, a prompt or a stored item from
 * a build that did not record the field is simply not a write. The walk is one pass in log
 * order, which is what makes "first seen" mean the reader's reading order.
 */
export function cardFilesFromItems(items: ReadonlyArray<DisplayItem>): CardFileRow[] {
  const rows: CardFileRow[] = [];
  const byPath = new Map<string, CardFileRow>();
  for (const item of items) {
    if (!item || item.kind !== 'tool' || !item.file) {
      continue;
    }
    const path = item.file.path;
    let row = byPath.get(path);
    if (!row) {
      row = { path, calls: [], add: 0, del: 0 };
      byPath.set(path, row);
      rows.push(row);
    }
    // An id is the key a click uses to reach the step's own change, so only a real one is
    // recorded; an item stored without an id still moves the file's totals.
    if (typeof item.id === 'string' && item.id && !row.calls.includes(item.id)) {
      row.calls.push(item.id);
    }
    // A diff belongs to the write that produced it, so the path above is the file the
    // counts describe.
    if (item.diff) {
      row.add += lineCount(item.diff.add);
      row.del += lineCount(item.diff.del);
    }
  }
  return rows;
}
