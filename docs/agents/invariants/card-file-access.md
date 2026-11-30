## A card's file dock: the files that card wrote

- **The dock is one folded line at the bottom of the card, between `.node-work-wrap` and
  `.node-usage`**: `Edited 4 files  +56 -228`. It is hidden when the card wrote no file and on
  a collapsed card, the same rule `.node-usage` follows: a collapsed card is its head and its
  preview and nothing else (`invariants/chat-tree.md`). The list is the card's own — a file
  another card wrote is not in this dock.
- **A read is not a row.** The dock answers "what did this card change", and a read changes
  nothing: there is no change to open and nothing to act on. Writes only, so the table is the
  whole of it:

  | tool | in the dock |
  | --- | --- |
  | `write_file`, `replace_in_file`, `append_file` | a row |
  | `read_file`, `read_image`, `list_dir`, `search_files` | — |

- **`DisplayItem.file` (`{ path }`) is the one source.** It is read from the **unclipped**
  arguments when the item is created (`fileAccessOf` in `src/chat/cardFiles.ts`), never off the
  stored `args`: those are clipped to 8 KiB, and a path must survive that clip and every
  repaint. It is the same reason `title` and `diff` live on the item instead of being
  re-derived from the arguments at paint time — an argument that is no longer there cannot be
  recovered, and a dock row that appeared once and vanished on the next repaint would be worse
  than no dock.
- **The rows are computed by the host, never by the webview.** `cardFilesFromItems` folds one
  node's items into the dock's rows; they ride in the `tree` / `path` node row as `files`, and
  a `cardFiles` patch carries them mid-turn so a running card's line keeps up with its calls.
  The webview cannot derive them: a finished node's row is a **two-item summary**, not its call
  list, so there is nothing in the payload to derive from. Any derivation in `media/main.js`
  would show rows for a live turn and none after a reload.
- **The line is the summary, and it is folded at rest.** The count is files, not calls (a file
  written three times is one row), the `+N -M` are the turn's own totals in the chip a tool row
  wears (`syncDiff`), and the rows are built by the click that unfolds it (`card._filesOpen`).
  A row is its own `+N -M` chip and its fitted path. A path stays unresolved until a click
  (`openFile`), like every other jump; the webview never resolves one
  (`invariants/tool-views.md`).
- **A click on a row's chip asks, and the host answers with the calls themselves.** The chip
  posts `loadFileChanges` for that path; the host replies with a `fileChanges` message holding
  the node's own display items for that path, clipped by the one clipper, and the dock paints
  them with the same `paintToolDetail` / `buildToolViewer` a tool row uses — so the two views of
  one call cannot disagree. **A click on the path opens the file** through the same `openFile`
  every other jump uses.
- **The change a row opens is a whole-file diff, and one file is one change.** `DisplayItem.write`
  (`{ before, after, truncated }`) is the bytes the call replaced and the bytes it left, reported
  by the tool at the moment it had both (`ToolRunContext.onFileWritten`), capped at 32 KiB a side
  and flagged when a side was cut. A path written several times opens into **one** diff: the
  first call's `before` and the last call's `after` (`mergedWrite` in `media/main.js`) — the
  states in between were never a state the card left behind. A path whose calls carry no pair
  (an item stored before the host recorded one) falls back to one block per call.
  `write_file` has no old side in its own arguments, so without the pair it can only show its
  new text as a code surface: this is what makes a full overwrite red and green like any other
  change. The pair is stored rather than re-read, because the second write to a file destroys
  the first one's `before`.

## Where the pieces live

- `src/chat/cardFiles.ts`: the writer table, `fileAccessOf` (the one reader of a call's
  arguments for a path), `cardFilesFromItems` (the dock's rows). Pure — no `vscode`.
- `src/chat/tree.ts`: `FileAccess` (`{ path }`) and `DisplayItem.file` — the stored shape,
  beside `title` and `diff`.
- `src/chat/runtime.ts`: the item creation that calls `fileAccessOf` (both the main and the
  sub-agent handler), the `files` field on the `tree` / `path` row, the `cardFiles` patch after
  each call that ended on a file, and `onFileChanges` — the `fileChanges` answer, its `calls`
  clipped by the one clipper.
- `src/chat/ChatViewProvider.ts`: the `loadFileChanges` case, routed to the owning session's
  runtime.
- `media/main.js`: the dock's line and rows between `.node-work-wrap` and `.node-usage`, its
  fold state, the `loadFileChanges` click, and `paintToolDetail` / `buildToolViewer` for the
  detail it paints.
- `media/style.css`: the dock's own block, and the tightened strip under the log when a card
  carries a dock (`.node.has-files`).
