# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- **An image that is more than 8192 px on one side is refused at the attach boundary instead of
  being uploaded, and an image already stored that way repairs itself.** A 11600×3866 baseline
  JPEG (3.85 MiB, 2 105 400 coefficient blocks against the decoder's 1 048 576-block ceiling)
  passed through `transformImage` untransformed, reached the API at its original width, and was
  refused with `The image is too large to process: its width and height must each be at most 8192
  pixels.` That 400 matches nothing the harness recognised, so it ended the turn without touching
  the history: every later send of the chain carried the same block and failed the same way, with
  no way out short of a new window. `MAX_IMAGE_SIDE` is now a named ceiling in `models.ts`;
  `SessionRuntime.prepareAttachment` and `Agent.tryReadImage` compare the transform outcome's own
  width and height against it and refuse before uploading, with one localized notice naming the
  size and the limit at the composer and an `Error:` line naming the size, the reason and the
  remedy in the tool; `Agent.markRejectedImages` also matches `/image is too large/i` and replaces
  the block with its own placeholder (`IMAGE_TOO_LARGE`, not the "unsupported image" sentence), so
  a history that already carries such an image un-sticks on its next send.

## [0.8.1] - 2026-12-19

### Fixed

- **The composer's focus recovery no longer loops in a real window.** The Alt+Tab fix that
  shipped in 0.8.0 armed a restore ladder from any bare `focusout`, and focusing the input
  made the platform take the frame focus again and blur it, ~60 ms apart (measured: 40
  blur/restore pairs in one session). Every turn of that loop took back the click or
  right-click that had caused the blur, and the ladder replayed the saved selection over
  the user's caret whenever a step finished. A bare `focusout` now arms nothing: the
  restore has three callers and no more (the host's `viewState` window return, a dock
  mount, and a dock reappearing), it calls `focus()` only while the input does not have
  the focus, replays the caret only when the call is what gave the focus, and is capped at
  six attempts; the inner window's own `focus` and `visibilitychange` signals are gone. A
  press, key or context menu outside the input clears the intent at the gesture itself and
  stops any ladder in flight, while a gesture inside the input keeps it. `npm run
  check:webview` pins it, and the 0.8.0 entry above was amended at the same commit to
  describe the corrected behaviour.

## [0.8.0] - 2026-12-19

### Added

- **A live node card is fixed at a height while its turn streams, and shrinks back when the
  turn ends.** The expanded card used to be content-sized: the thinking row grew it (up to
  240 px of reasoning), the row folded back to one line when the answer began, the answer
  grew it again — and the composer at the card's bottom, with the Stop button, travelled
  with every change. A card whose turn is streaming now wears `.live` and is fixed at
  `--node-expanded-h` (the card's own 840 px cap), with the log scrolling inside it; when
  the turn ends (done, stopped, an error) the fixed height goes and the card shrinks to its
  content under `--node-max-h`. The drag-resize still sets the card's own size
  (`customSize`, up to 1200 px), and a collapsed card stays content-sized.
- **`Ctrl+Shift+C` stops the checked-out node**, whatever the input box holds — with text in
  the box the button is Steer and Enter steers, so the hotkey is the one Stop that needs
  neither an empty box nor a click on a button. The webview handles it in capture phase
  (a key pressed in a webview never reaches the workbench). After a send (or a steer) the
  caret goes back into the input box even when the mouse pressed the button, so the new
  node's composer is ready for the next keystroke.
- **Steering messages: a message into work that is still going on.** While the checked-out
  node runs or owns unfinished work and the input box has text or an image, the composer's
  bottom-right button becomes **Steer** (`Enter` follows it); the same button with an empty
  box is still **Stop**. A steer enters the same node — no new card — and cuts the current
  step short instead of union-killing the node: a streaming request is aborted with its
  partial output kept as a checkpoint, a running tool call is stopped and every
  `tool_call_id` of its batch still gets a `tool` response, and a foreground
  `exec_command` is **moved to the background** with the usual promotion message rather
  than killed. Background terminals and sub-agents keep running (a sync sub-agent batch
  escapes to the background delivery). The model reads a `[Harness]` preamble that says
  the work continues and the tools stay available, the bubble renders as the same blue
  rounded box as the ask in the middle of the flow (never folded into a step group), and a
  steer the turn ends before delivering goes back to the input box, in front of what you
  typed since. A locked or idle node is woken by the message; `POST /steer` is the
  control-plane verb and `npm run check:steer` is the guard. Body:
  `docs/agents/invariants/steering.md`.
- **A sent image opens in VS Code.** Click an image in your own message (the opening ask,
  or a steering message): the host writes its copy to `os.tmpdir()/spinney-images/` (named
  by the attachment and a content hash, so the same image is one file) and opens it in an
  editor tab. Nothing travels back from the webview — the click names the image by
  coordinates.
- **The stream that outran the renderer is now measurable.** Three diagnostics answers, all
  silent unless something is wrong: `webview-stream-stats` (once per 10 s while two or more
  nodes stream: messages handled, their total/p50/p90/max handler cost, and the
  post-to-handle delay, which is the port queue itself and was invisible before),
  `webview-stall-tail` (the last 64 host messages, oldest first, with the cost and the delay
  each one came through, written when the frame sampler catches a real gap), and the message
  time stamp the delay is computed from (`sentAt`, stamped in `ChatPanel.send`). The
  `webview-handler` line now names where a slow message landed (`nodeId`, `cardKind`, the
  card's element count, its item count) and `stream-flush` carries the concurrency that
  divides it (`runs=`, `msg=`). Read them in `docs/agents/invariants/streaming-perf.md`.

### Fixed

- **The composer keeps its caret across an Alt+Tab, and the recovery no longer steals
  clicks.** Three things were wrong. The platform re-takes the focus for the webview frame
  on a return and the input's `focusout` arrives with `document.hasFocus() === true` and no
  `relatedTarget`; the webview read that as "the user clicked elsewhere in this document"
  and cleared the composer intent, so the window-return restore refused in silence. The
  restore ladder only called `focus()` when the DOM no longer named `#input`, so a sequence
  that looked healthy (`retries=0`) had re-asserted nothing. And the first fix for those two
  armed a ladder from any platform `focusout`, from the inner window's own `focus` and from
  a `visibilitychange` — focus the input, the platform takes the frame focus again and
  blurs it, arm again: a ~60 ms loop (40 pairs in one session) that stole the click or the
  right-click that caused the blur, and replayed a stale saved selection over the user's
  caret whenever a step finished. Now: a bare `focusout` is logged as `platform` and arms
  nothing; a press, key or context menu **outside the input** clears the intent at the
  gesture itself and stops any ladder in flight, while one inside the input keeps it; the
  restore runs only on the host's window return, a dock mount and a dock reappearing, calls
  `focus()` only while the input does not have the focus, replays the caret only when the
  call is what gave the focus (a focused input keeps the user's cursor), and is capped at
  six attempts. The inner-window `focus` and `visibilitychange` signals are gone.
- **A parallel sub-agent spawn no longer freezes the window.** The sub-agent event path was
  the one streaming path that posted a message per provider delta; a main turn's stream has
  always been coalesced into one message per 50 ms (`flushStreamDeltas`). Three parallel
  sub-agents therefore pushed **200–490** messages a second into one webview, each writing
  into a card of 9–10 k elements at ~40 ms apiece, so the renderer spent 96 % of one 14.5 s
  window handling stream messages, the port queue grew to 7.8 s, and the window stopped
  answering for 4–6 s. They now buffer per node for that same window
  (`Runtime.queueSubStream`): the same text reaches the same rows, 20–50 times less often,
  and `toolStart`, `usage` and every way a run can end settle the buffer first so nothing
  lands in the wrong order or gets lost.

- **A fork starts the new tree on the setup it was forked under.** `forkTree` re-froze the
  copied chain's envelopes with the live card and then left every other copied node's own
  `model` / `effort` at the value the **source** tree was built with. A node's own card wins
  over an ancestor's (`cardIdForNode`), so a fork taken from a node deeper than the chain's
  first turn showed the previous model in the dropdown and sized the ctx indicator for it,
  the composer reported a drift against an envelope it had just frozen (so it offered the
  new-context entry again, one click after the fork), and a ▶ Continue on the new head ran
  on the old card while that head's own chain sent the new one. Every copy now records the
  live card and level — the setup its messages were materialised for and its envelopes were
  frozen with — so the two readouts of one node can no longer disagree.
- **A finished turn no longer opens a picker over the composer.** Each borrowed task now
  carries a per-turn serial in its definition, and the contribution **declares** the
  definition's properties. A task's identity is not its name: VS Code builds it as
  `${extensionId}.${definition._key}`, and `_key` hashes only the properties
  `contributes.taskDefinitions` declares, so with `"properties": {}` every watch task in the
  window looked like the same task. Starting a turn before the previous one had finished
  ending therefore tripped the workbench's instance policy: it revealed the terminal and
  raised `Select an instance to terminate` — a QuickPick landing on a composer someone was
  typing into.

## [0.7.3] - 2026-11-30

### Added

- **A turn that ends while you are not looking at it says so.** Three signals, because they
  are one sentence on three transports: a warning-coloured **status bar item** naming the
  session (a click opens it), a **`● ` dot** on that session's tab, and the operating
  system's own **notification** — a flash of the taskbar, an app-icon badge and a native
  toast. The last one is raised by VS Code, not by Spinney: `task.notifyWindowOnTaskCompletion`
  (1.105+) fires at the end of a **task** that owns a terminal, so a running turn borrows one —
  a pseudo-terminal that prints nothing, closed when the session's last run ends, with
  `reveal: Never` and `close: true` so neither the panel nor a terminal survives the turn. It
  therefore keeps VS Code's own rules: 60 seconds of runtime or more (that setting's default,
  in milliseconds) and a window that is not focused. `spinney.notifyOnDone` selects the three
  (`off` / `window` / `os` / `both`, default `both`). A notice clears when the tab comes on
  screen, on its own click, or when that session's next turn starts, and a Stop is never
  announced. See manual section 20.
- **A card shows a dock of the files that it wrote.** A card that wrote a file carries a **file
  dock** above its token line: one folded line, `Edited 4 files` plus the number of lines the
  card added and removed (green `+`, red `-`, a count of zero left out). A click unfolds it
  into one row per file, each with its own line counts and its path. A click on a row's counts
  shows the change of that file inside the dock, in the same viewer a tool step uses, and a
  second click hides it again, while a click on the path opens the file in an editor tab. A
  read is not listed: it changes nothing, so a card that only read files shows no dock.
  A card that wrote no file shows no dock either.

### Changed

- **The window a compression produced can be deleted on its own.** It keeps its 🗑, like every
  other card: deleting it removes that window and everything below it, while the compression
  card above stays where it is, with the handoff it wrote, so the next send below that card
  opens a new window. Until now the button was not drawn and the host refused the deletion, on
  the reading that a window whose handoff source was gone would be a branch nobody could
  explain; the card keeping its handoff is the answer to that, and the confirmation says so.
- **A window number is never handed out twice while an older window still wears it.** A window
  records the number it was titled with (`TreeNode.windowNumber`), and the next send below a
  card is numbered one past the highest surviving window instead of one past their count:
  delete window 2 with window 3 still standing and the next window is 4, not a second
  `Context window 2`. With no window left, a card starts again at its own first number.
- **A card no longer virtualises its own content.** Two mechanisms went: the per-row engine
  skip (`content-visibility: auto` + `contain-intrinsic-size` on the flow's rows and on an
  opened group's rows) and the item window over a long tool-less turn (`paintItemsWindow`, 60
  items / 24 rendered, with estimated spacers). Both saved layout work by estimating a row's
  height, and the estimate, the remembered height and the real row never agreed: a card
  re-flowed its own text while it was being scrolled, the answer moved under the pointer, and
  two cards rendered the same content at different heights. A card now renders every row it
  holds. Virtualisation stays **between** cards: the off-screen card skip (`.node.cv-skip`)
  and the unload path (a far card gives its items back).

### Fixed

- **An opened file row shows the change and nothing else.** The dock repeated the row's own
  facts above each change block — the call's verb and its `+N -M` — under a row that already
  names the file and a viewer that repeats the path. The change is now the viewer alone; the
  one line a block can still say is that it is not there yet (`Loading…`, or that the host had
  nothing for that path). A file written several times opens into its **net** change (one diff,
  first `before` → last `after`) instead of one stacked diff per call.
- **A written file shows a real diff.** `write_file` over a whole file used to render as a
  code surface with no red in it: a full overwrite has no old side in its own arguments, so
  there was nothing to compare. The three writers now hand the host **both sides** of what
  they wrote (`DisplayItem.write`, capped at 32 KiB a side and flagged when a side was cut),
  and the row renders a whole-file diff with line numbers — in the log and in the card's file
  dock. A `replace_in_file` or `append_file` row gets the same upgrade: it shows the file-level
  change instead of the fragment its arguments carried.
- **Scrolling a card's log no longer folds its steps.** The log's follow light re-engaging at
  the bottom used to fold every group nobody was holding (`settleStepsRead`), and the bottom of
  the log is where the newest group is, so it fired while the reader was scrolling *into* a run
  and the shrink moved everything under them in the same frame. A group folds when the turn
  says a step is finished printing (a response ends its round, or the turn ends) or when the
  reader clicks its header. A reading position is never a fold event.
- **An opened run of steps no longer pushes the turn's answer off the card.** A group the
  reader opens reads in its own capped box (320 px, with its own scrollbar), so a run of
  twenty-five steps no longer grows the log by six hundred pixels and leaves the answer
  somewhere below the fold with no way to see both. The run that is still taking rows is
  never capped: its steps arrive into the body and the log's follow light is what keeps the
  newest one on screen (`.steps-capped` / `setStepsFold` in `media/main.js`).

## [0.7.2] - 2026-11-23

### Added

- **A conversation can be searched, and so can every conversation of the workspace.** `Ctrl+F`
  searches the conversation of the tab it is pressed in and `Ctrl+Shift+F` searches them all. The
  corpus is each card's **question and its final answer** — the steps between them are not
  searched — over **every branch**, sub-agent cards and compression cards included and
  background terminal cards out, and the matching is the VS Code search box's own: `Match case`,
  `Match whole word` (ignored while a regular expression is on) and `Use regular expression`, an
  invalid pattern drawn with a red border and the engine's reason instead of thrown. `Enter` /
  `F3` and `Shift+Enter` / `Shift+F3` walk the hits and `Esc` closes the bar. A hit is a card, so
  it checks that card out, opens the tab of its conversation, centres it and marks the matched
  text in place. The panel groups by conversation and by card, counts the hits, and says when the
  list stopped early — too many hits, or the scan ran out of its time. Two limits are deliberate:
  only this workspace's conversations are read, never another folder's or another window's, and
  tool output is not searched.
- **Two Command Palette entries reach that search from outside the chat tab:**
  `Spinney: Find in Conversation` and `Spinney: Find in All Sessions`. The `Ctrl+Shift+F`
  shadowing only works while the chat tab has the focus — outside it VS Code opens its own file
  search — so the palette is the way in from anywhere, and the second entry also opens a
  QuickPick navigator that lists the hits as they are typed.
- **The composer's `@` opens a file picker that walks a path.** Typing `@` at the start of a word
  lists the workspace's files at the caret, and the list is built to be walked: a row with a folder
  walks **into** it with `Tab` (the `@` stays and the text after it becomes that folder, so a long
  path is one segment per keystroke), while `Enter`, or a click, takes the row as it stands — a
  folder's own path, or a finished file. The `@` is a trigger and nothing else: the token is washed
  out when a row is taken, so nothing but the path ever reaches the model, and there is no change to
  the send path or to the system prompt. Each row shows the **file name whole** on the left and the
  containing directory, dimmed, on the right, shortened from its own left by the same fitter the
  file tool cards use, so the part near the file survives a narrow menu. A query is matched against
  **file names only**: never the directory, which is a place to look instead; a bare name is searched
  over the whole index, a query with a `/` (or a `~`, a drive letter, `./`, `../`) lists that folder
  and matches the fragment after its last separator; globs, regexes and Chinese names by pinyin
  (full spelling and initials) all work on that fragment, and a capital in the query may only land on
  a capital in the name, so `Iss` finds `ItemSpreaderService.cs` and `iss` finds it and lowercased
  names alike. The workspace list comes from the **vendored ripgrep** with the same flags and
  exclusion sources as `search_files`, so what the agent can find and what the picker offers are the
  same set; `Browse…` is the last row, for a path the index cannot see. The picker adds no setting:
  it is always on.
- **The composer's `Attach image` button is one `Attach` button.** It opens one dialog for any file
  and routes by extension: an image becomes an attachment as before, anything else is inserted as a
  path reference. A file inside the workspace goes in relative, anything else absolute.

- **The checked-out card's outline shows its prompt-cache hit rate.** The 2 px ring around
  the current card is now a red → purple → blue colour over the whole range: `#4daafc` when
  every prompt token of the card's requests came out of the provider's cache, `#fc4d5f` when
  none did, `#f14dfc` halfway, which is why the ramp goes through purple instead of the grey a
  direct red → blue lerp would pass through. The rate is the card's own requests combined (a
  tool loop makes several, and all of them are that card's), divided by hit + miss rather than
  by `prompt_tokens`, computed at payload time and never stored. The same number sits in the
  card's **docked usage bar**: the token line is pinned between the log and the composer
  (`.node-usage`) instead of scrolling away inside the log, written from the node's own last
  usage, closing the bracket with a coloured `Cache Hit Rate: 83.3%` segment in the ring's
  colour — one place per card instead of one per open fold, and it moves while the turn runs
  (the live `usage` message carries the rate after each request, and that rate also repaints
  the card's colour, so the ring and the segment are coloured mid-turn). The bar reads
  `Prompt: … / Completion: …, Cache Hit: … / Miss: …`, without brackets, and it shows the
  card's **totals** — every request its turn made — rather than the last one, matching what the
  rate is computed from; a running card that has not been counted yet still shows the bar with
  `~` in every place, so the dock is there from the first thinking row. A card whose provider
  reports no cache fields keeps the theme's accent outline and the plain counts, with no
  segment: an unknown rate is not drawn as a bad one, while a real 0 % is red.
- **A compression card is where the continuation starts.** `Compress` now puts a **compression
  card** below the window it compresses and stops there: `Simple` creates the card ready, with
  the harness-written pointer handoff and **no turn at all**, and `Agentic` runs the compression
  turn on that card, which stores the handoff it wrote. Nothing runs once the compression is
  over. The card is **ready** when it carries its handoff: a green border, an input box of its
  own, and no `Compress` entry (`hasHandoff`, shipped to the webview as `handoffReady`). A
  **send** below a ready card is what opens the new context window — its first message is the
  handoff, its second is the message someone typed, attachments included — and one card may
  open several windows, numbered in order. With text in the box the button reads `Compress and
  send` and the message follows as soon as the card is ready; a compression that was stopped
  writes no handoff, so it sends nothing and leaves the text in the box. The setup question
  (`Which setup does the new window continue on?`) moved from the click to the send that opens
  the window, because it describes the window; an inter-session prompt to a ready card
  continues on the latest setup with no question.

### Changed

- **A card whose log fits no longer keeps the strip under it.** The 20 px margin under the log
  plus the wrapper's bottom padding existed to hold the green follow light below the
  scrollbar. When the log has nothing to scroll that room is dead space, so `syncLockDot`
  marks the wrapper `fits` on every layout pass, the card drops the strip and the light with
  it, and a short card ends flush with its composer.
- **Sub-agent and terminal cards use the default card colour.** The fixed-seed family hue is
  gone entirely: no left stripe, no family-coloured border or outline on the focused card, and
  no tinted connector. The state colours stay (`agent-done` / `agent-error` on the card, and
  their connectors); the ready compression card's green is the same `--success` the done chip
  already used.
- **A card waiting for its history keeps the size it had.** A card's finished height is
  remembered by node (and kept in `localStorage` across a window reload), and while the card
  waits it is pinned to that height, so the transcript landing no longer re-places the tree
  and moves the view. The waiting card is also the wait and nothing else: its head and the
  `Loading…` label animated with the same per-character wave a running step's verb uses. The
  ask and the log box appear with the content.
- **A run of steps folds when its response ends, not when the turn does.** The steps group
  above an answer tucked itself behind its header only once the whole turn was over, so a
  turn of three rounds kept every finished round open until the last one answered. It now
  folds the moment the text under it is complete — the next tool call starting to compose,
  or the turn ending — while a group the reader opened or closed by hand, or one holding a
  reasoning row they unlocked, stays exactly where it is.
- **A group of steps stays open exactly as long as you are reading something inside it.** The
  hold used to be `_userTouched`, a flag written on the first click and never cleared: once you
  had opened a header or a reasoning row, the group stayed open for the rest of the session
  however you left it, and folding the row back folded nothing. Two holds replace it, and both
  end when you end them: a thinking row you opened yourself and have not closed, and one whose
  box you scrolled away from the bottom. A header click is a plain toggle and holds nothing.
  The fold is no longer tied to a fold event either, which is what made the old flag
  permanent: closing that row folds the group there and then, and scrolling the work log back
  to its end folds every group nobody is holding. A repaint still folds them all, because the
  rows it builds come back closed.

### Removed

- **The Send button's right-click no longer starts a compression.** It was the second entry to
  the new-context question, and it was the only one a **first** card offered: `#compress-btn`
  hides on a card with no parent, so the right-click was the escape hatch for anyone who meant
  it. That hatch is gone with the gesture, and so is `{ type: 'compressNow' }` — the composer's
  Compress button (`newContextTurn`, `mode: 'compression'`) is the one entry, and a root card
  offers no compression at all. Right-clicking Send now behaves like right-clicking any other
  button in the composer: there is no listener, so nothing is drawn and nothing is sent.

### Fixed

- **A mid-turn answer is rendered as Markdown, and its line breaks survive.** Only the turn's
  **last** text block was ever finalized: `finalizeStreamingAnswer` reached for the log's own
  last child, and a tool call opens its draft row — with the next steps group around it —
  while the answer above is still streaming, so by the time `toolStart` asked, the last child
  was a `.steps` group and the finalize did nothing. Every earlier text block stayed a bare
  text node: its Markdown markers sat on screen as source and its newlines collapsed into one
  paragraph. A text block now ends where it really ends (the first `toolCallDelta` of the next
  call, and the turn's end), the log remembers the block it is streaming instead of assuming
  it is the last child, and that block goes through `renderMarkdown` like the final answer.
- **A reload puts the tab back on the card you were standing on.** A checkout is view-only, so
  it never wrote anything: `session.activeNodeId` lives in the session header, which is written
  only together with the content, so the stored focus was always the node of the last content
  write — the turn that finished last, whatever card was checked out afterwards. The focus now
  has its own small key (`spinney.focusNodes`, one `{ sessionId: nodeId }` map in the
  `context.globalState` scope), written on every focus move — a checkout, a send, the handoff
  card, a fork, a clear — and applied over the header's value at load, so a card click costs one
  tiny write instead of a conversation write. An entry whose node its session no longer has is
  dropped (a deleted branch falls back to the header), a deleted session's entry goes with it,
  and a read-only window never writes the record.
- **Text no longer stays soft after a pan or a zoom.** The canvas held a composited layer for
  its whole life once the wheel was made smooth, and the compositor reused the tiles it had
  rastered at an older scale: a card's text stayed blurry until something invalidated that one
  card, which is why unfolding a step snapped it back into focus. The layer now exists only
  while the camera moves, and it is dropped 200 ms after the view settles, so the canvas is
  repainted at its real scale.
- **A released card keeps the box it had, so the view stays where the reader put it.** Card
  virtualization hands a far card's content back and keeps its height in
  `contain-intrinsic-size`, so the tidy-tree layout does not re-place the tree around a hole —
  but the release wrote that placeholder **before** wiping the card, and the wipe
  (`renderNodeItems`) wakes the card for measure (`cvWakeForMeasure`), which takes the class and
  the placeholder off again. The emptied card then reported its head-only height into the next
  layout pass: panning down released the cards above the reader, and every card below them was
  placed up by the height they used to have, up to four cards a tick. The placeholder is now
  written after the wipe, and the wake leaves an unloaded card alone — nothing could repair it
  afterwards, because the card sits far outside the skip margin and only a pan all the way back
  would have it skipped again.
- **The three remaining ways a card's box moved the reader's view are closed.** A skipped
  card's box was held in `contain-intrinsic-size` alone, which describes the *content* box, so a
  card with a border came back a pixel taller every time it was skipped and a pixel shorter every
  time it was woken — once per card, all the way through a pan. It is now held as an inline
  height (the number `relayout()` reads back exactly) with the intrinsic size as the skip's
  fallback. A wait whose answer never arrived dropped the box it had been pinned to, collapsing a
  764 px card to its 77 px head and moving every card below it by 687 px, once for every card the
  host was late for; the box now survives the expiry as long as the card is off screen, only a
  card the reader can see gives it back, and the next approach asks again. And an expired card
  that keeps its box no longer loses its request for good.

## [0.7.1] - 2026-11-17

### Added

- **Fenced code blocks are syntax-coloured.** The colouring runs in the extension host on
  the same tokenizer the editor uses (`vscode-textmate` over `vscode-oniguruma`), so no
  CSP token had to be granted: the webview's `highlight` hook renders a fence plain, asks
  the host once, and swaps the returned spans into the `<code>` element already on screen,
  keyed by a content hash both sides compute. 96 vendored grammars cover the TIOBE top 20
  minus its tail (no Fortran, MATLAB, Assembly, Delphi or VB.NET) plus the conversation set
  (TypeScript, bash, PowerShell, JSON, YAML, XML, HTML, CSS, Markdown, Dockerfile,
  Makefile) and twelve languages VS Code does not ship (diff, TOML, Kotlin, Scala, Haskell,
  Elixir, GraphQL, protobuf, Terraform/HCL, CMake, NGINX). Colours are our own Dark+ and
  Light+ derived palettes; the user's theme tokens are not readable from a webview. New
  guard `npm run check:highlight` loads the engine the way the host does and fails
  packaging on a missing grammar, a lost language, an eval-tainted bundle or a drifted key.

### Changed

- **A new row no longer slides up as it appears.** The row's appear animation is its 120 ms
  fade alone: the 2 px rise under `.row-in` is gone, so a new line of the work log fades in
  place instead of moving while it fades. `spinney.streamAnimation` is still the one switch,
  and the per-word fade, the wave along a running step's verb and its highlight are
  unchanged.

### Fixed

- **A new node repaints its own setup identity.** `beginTurn` posts `config` and `context`
  right after the tree, so the composer's setup entry — and the drift decision behind
  `#new-context-btn` — describes the node the view has just moved to. The checkout has
  already moved by then (`attachNode`), and without the repaint both stayed at the previous
  node's value until a click recomputed them: a window opened by a compression or a context
  rollover offered a fork under the setup it had just been frozen from.

## [0.7.0] - 2026-11-14

### Added

- **A step group per run, and the text stays in the flow.** A turn is cut into runs by the
  text the model writes: every contiguous run of tool rows becomes its own `.steps` group
  with its own `Ran N steps` / `Ran 1 step` header, opened by the first tool row of the run
  and closed by the next assistant text. The header counts that run's calls, each group
  folds on its own (open while the turn runs, folded when it ends, a click wins for that
  group), and the assistant's text — including the turn's final answer — is appended to
  the log itself, never inside a group, so a reply is no longer interleaved with the
  reasoning while it streams. A history repaint splits the items with the same rule, and a
  finished card still builds each group's body only when its header is clicked.
- **`exec_command` takes a required `title`, and no other tool takes one.** The folded step
  row shows it instead of the command, so a call reads `Ran Checking the git history`; a
  call without a `title` is refused by the argument validation before anything starts. The
  display titles were removed from every other tool schema — they were self-explanatory
  already — while `hop_session` and `rename_session` keep their own semantic `title`.
- **The reasoning box has its own follow light.** The open 240 px reasoning scroller
  carries a small green dot of its own: it follows the newest line, a scroll up releases
  it, and a scroll back to the end engages it again; clicking the dot toggles it, and the
  click does not open or close the row.
- **One entry for every new context.** A new-epoch transition used to have three
  inconsistent entries: the per-card `⧉ Continue in a new window`, a composer `⧉` shown
  only for a harness drift, and a modal raised by a plain send after a model/effort
  change. All three are replaced by one composer button, immediately left of Send:
  **`Continue with new context`**, or **`Compact and Continue`** when the box is empty.
  It appears when a new epoch exists (setup drift, a context window near 90%, or a full
  window), never while the focused node is running or locked (Stop owns the row), and it
  is disabled only in a read-only window or on a sub-agent branch. A click asks one
  question and then does one of two things: with a full or near window it opens a new
  context window (dotted edge, `CTX` badge) carrying your message as a real user turn;
  with a setup drift it forks the tree and sends there. The question offers **`Write a
  handoff summary`** (one extra request) or **`Just continue`** (point the new window at
  the previous branch); on a full window it also names the context length the provider
  just refused. Send now disables on an empty box and on a full window, and Enter goes
  through it, so a disabled Send means Enter does nothing; a plain send with a drift keeps
  the frozen setup silently. The frozen prompt and the tool set are still compared by
  content hash, but the AGENTS.md half is now read from disk at the moment of the check
  (`src/chat/agentsMd.ts`, mtime-cached), so a file edited while VS Code was closed shows
  up as a drift instead of needing a reload. A breaking tool-schema change (like this
  release's) therefore marks every older chain as drifted, and this button is the way to
  carry it into a new epoch.
- **A handoff summary for a rollover.** Choosing `Write a handoff summary` runs one
  bounded, tool-less, non-streaming request on the outgoing card before the new window
  exists. The input is never the whole chain: the first user message verbatim, every user
  message clipped to 500 chars, the last eight assistant texts, and each tool call as
  `name -> brief -> first line of the result`, capped at 60,000 chars with a head+tail
  selection. The answer is a fixed eleven-section handoff (primary request, concepts,
  files with "re-read before editing", errors and fixes, problem solving, all user
  messages, pending tasks, current work, the quoted next step, durable references, and a
  handoff contract naming the successor as the same agent). It is validated against nine
  required headings, retried once, and on any timeout (30 s), error, empty or invalid
  answer the rollover falls back to the pointer text and says the summary was
  unavailable. `npm run check:compaction` pins the bounds, the schema and every fallback
  offline.
- **A hopped-to session hands back when it decides to.** A session started by a
  `return_when_finished` hop now sees a `finish_hop(source_session_node_id?)` tool, and
  **nothing returns to the caller on its own**: a turn end, an interrupt and a Stop all
  leave the hop armed, so a hopped session can finally be steered. The call marks the
  hand-back and picks the landing node (validated against the origin session); the report
  is the child's final reply, delivered once the child is idle (a running node job, a
  sub-agent batch or a queued notice still holds it). The child's first prompt carries a
  short preamble naming the caller, the tool and the landing rule, and `fire_and_forget`
  children never get the tool. `tools/harness-test.mjs`'s hop suite and the simulator now
  exercise the hand-back.
- **`exec_command` has run types, and waiting is a tool.** The four `timeout_behavior`
  values and the two command timeouts are gone. The schema is
  `exec_command(command, cwd?, run_type?)` with `run_type` `foreground` (default),
  `background` or `detached`; no job has a deadline any more, so the budget machinery
  (`timeoutMs`, `deadlineAt`, `expireBudget`, `remainingBudgetMs`) is deleted with it. A
  foreground command still running after `spinney.execForegroundSeconds` (default 30,
  10…999999999999) is **always** moved to the background with a handle and instructions
  instead of being killed or refused. Waiting is now a tool: `wait_for_command(id,
  seconds?)` (default 30, at most 300) returns the moment the command ends and is a plain
  "still running" answer when it does not, pointing at `check_command` (a status read) or
  `kill_command` (then relaunch a quieter command); never `sleep` for a job again. The
  three management tools are also exposed to writable sub-agents, which could already
  start a job but not read it, and `npm run check:exec` (104 checks) pins the whole
  matrix.
- **A window-global terminal dock.** Every background command of the window, running or
  finished, whatever session, is one list on every chat tab: `#term-dock`, fixed at the
  top-right, with a collapsible `Terminals · N running` header and one row per job. A row
  is the same card body the owning node renders (a shared builder, so the two views cannot
  disagree) plus the session title, the live output tail, the elapsed chip, the kill
  button while it runs and a ✕ when it is finished. The host broadcasts
  `backgroundsGlobal` to every open panel on the same ~200 ms coalescing as the
  per-session snapshot; a tab that comes up is sent one at once. Removing a job is a
  field on its record (`bgDockDismissed`), persisted with the session, so a reload keeps
  the dock clean while the tree card — the other view — stays; the tree's delete still
  removes the record. `Clear finished` empties the dock for the whole window.
- **A hard search budget, and a search that is not tied to the workspace.** `search_files`
  and `search_transcripts` now share one hard wall clock, `spinney.searchTimeoutSeconds`
  (default 10, 1…600), for the whole call; on timeout the answer is an `Error:` line with
  no hits at all, telling the model to narrow the path, tighten the pattern, add a glob,
  lower the context, or ask the user to raise the setting. The ripgrep child and the
  fallback walk share that one budget instead of spending 20 s each. `search.exclude` /
  `files.exclude` are applied only when the search root is inside the open workspace, the
  build directories are passed to ripgrep as globs (they used to be pruned only by the
  walk), the per-file cap rose from 1 MB to 8 MB, and ripgrep itself is now vendored for
  five platforms (`media/vendor/ripgrep/<platform>-<arch>/`, with `PROVENANCE.md` and
  hashes) and tried before VS Code's copy, with PATH last; `win32-arm64` has no upstream
  ripgrep 14.1.1 build and falls through to VS Code's bundled binary. The tool
  descriptions now say to prefer many small searches and to keep the shell for what is not
  a search.
- **`append_file`, and the verbatim frame is gone.** The `<<<RAW:key>>>` frame form is
  removed from argument parsing, from the `write_file` / `replace_in_file` schemas and
  from every doc; arguments are strict JSON. The one malformed shape agents kept
  producing — the whole value wrapped in markers — is answered with one sentence telling
  the model to send a plain JSON string, and nothing is written. For large files there is
  now `append_file(path, content)`: write the first part with `write_file`, then append in
  bounded chunks, preserving the file's line endings. `npm run check:args` pins both.
- **One essay per turn.** The chat card is no longer a stack of blocks. Thinking renders
  as one inline row: expanded as a dimmed italic paragraph while the turn runs, collapsed
  to a single ellipsised line when it ends, and one click opens the full text with its
  `[Prompt: … + Completion: …, Cache Hit …, Cache Miss …]` line. A tool call is one line
  too: a bold, localized verb and a label, a status dot and the elapsed chip while it
  runs, and a click expands the command, the result and the usage in place. Every tool
  schema now takes an optional `title` — one short human label the model writes — which
  the host reads into the display item so a clipped argument string cannot lose it; the
  derived label is the fallback. The zone-2/zone-3 split, the answer promotion and the
  work-log fold are deleted: the card has one flow and one scroller, and the final answer
  is simply the last block.
- **Alt + wheel pans the tree.** The wheel keeps its gestures (ctrl/cmd zooms, shift pans
  sideways, a native scroll zone keeps its own wheel); Alt + wheel now pans the whole tree
  vertically from anywhere, including over a card, a step detail or the composer.
- **The prompt editor has a cancel.** While a card's question is being edited, the pencil that
  opened the editor becomes an **✕** in the same top-right corner of the box, and a click on it
  puts the question back exactly as `Esc` does — nothing is sent. It is one element, not two:
  `setAskEditMode` swaps its glyph, its tooltip and its role, so a cancelled edit never leaves
  an `✕` sitting on a rendered question. The hint line reads `Esc or ✕ cancels` now, and the
  cancel is never hover-revealed: an invisible way out is no way out.
- **A compress button of its own, beside Send.** Compression used to live behind the composer's
  one new-epoch entry, which only appeared when there was a setup drift or a nearly full window,
  so it was invisible exactly when a user wanted to try it. A **Compress…** button now sits
  immediately left of Send, on screen while the composer is, and opens the two questions (Simple
  or Agentic, then which setup). The collision with the old entry is resolved by splitting the
  jobs: `#new-context-btn` is now the **setup** entry again under its old label (`Continue with new context`), shown only
  when the live
  setup differs from the frozen one, and its click always means a fork — `newContextTurn`
  carries a `mode` (`compression` | `fork`) so the host no longer has to guess from the trigger.
  An empty box is fine for both: a window needs no text, and neither does a fork. On the first
  card of a tree the button is not offered at all — there is nothing above it to hand over —
  and the buttons take a right-aligned line of their own under the composer controls while
  **three or more** of them are on screen. `Compress` + `Send` are two short words and stay in
  the controls row; the drift case — Compress, Continue with new context and Send — is the one
  that takes a line. A lone Send (or a lone Stop) stays where it always was.
- **The new window is asked which setup it continues on.** The new-epoch entry used to plant the
  frozen envelope of the window being handed over and stop there, so a window whose composer
  showed a different model kept running on the old one — and the composer's new-epoch entry stayed
  visible, still offering the answer nobody had been asked. A **second** question now follows the
  handoff choice (`Which setup does the new window continue on?`): `Keep this window’s setup`
  inherits the frozen bytes the provider already cached, `Use the latest setup` freezes the live
  model and level on the new window at the price of one cache miss. It is asked only when the two
  differ, because otherwise both answers are the same bytes. Both handoffs take the answer
  (`rolloverContext(nodeId, setup, …)`, `compressAndContinue(nodeId, { setup })`).
- **A compression node between two context windows.** The composer's new-epoch entry (and the
  Send button's own right-click) now asks one question with two answers: `Simple` is the
  pointer rollover, unchanged and free; `Agentic` runs a real turn — a **compression node** —
  that reads the window about to end (the transcript on disk, the workspace, the files it
  changed) and writes the handoff the next window starts from. The new window inherits the
  ending window's frozen system prompt, never the compression turn's, and its first message is
  that handoff. The chain is drawn with dotted edges: P -> C -> R is not a conversation and
  not a rollover, and the tree says so.
- **The compression turn can only read.** Its registry holds `read_file`, `list_dir`,
  `search_files` and `search_transcripts`, and every write tool, the shell and the four job
  tools are blocked there. The restriction is the tool registry, not a sentence in the prompt.
- **The free handoff no longer loses the task.** A `Simple` rollover now also carries the
  window's **first** user request verbatim and the files the window changed (marked `re-read
  one before editing it`), both derived on the host at no request cost.
- **The request body can be read before it is sent.** `Spinney: Show Request Payload` opens
  the complete JSON body of the next request from the checked-out node in an untitled editor
  tab, and writes one `[payload]` line to the output channel (session, node, card, provider,
  endpoint, message count, image count, byte count, and the provider's conversation header
  when its row declares one). The body is not a copy: `ApiClient.stream()` and `complete()`
  now call one exported constructor (`buildChatRequestBody`, with `chatCompletionsUrl` for
  the endpoint), and the command calls the same one, so what the tab shows is what would be
  sent — normalised by `wellFormedDeep` exactly like the wire copy, carrying the chain's
  frozen prompt and tool set, its card and its level, and no API key anywhere on the path.
  `npm run check:payload` (in `vscode:prepublish`) fails packaging if a second constructor or
  a hard-coded body field grows back beside it.
- **A prompt can be edited while its turn is still running.** The pencil on a card's pinned
  question used to be refused there. The edit never rewrites the turn: it branches from the
  turn above the card, so the streaming turn is not touched, and two branches of one session
  can run at the same time. The one remaining rule is the tree's own: a card with no prompt,
  and a sub-agent or job card, still have nothing to edit.
- **A prompt is addressed to a session, not to a node.** `send_session_message` became
  `send_session_prompt`: it starts one turn on the target session's own active node, which is
  exactly where a human's own send lands, so no node id is ever carried across a conversation
  (a node id only lives until the next turn). Two new tools complete the loop:
  `wait_for_session_idle` waits for the session to be able to take a prompt — a slice, not a
  timeout, shaped like `wait_for_command` — and `interrupt_session` ends the live work in that
  session that an agent's prompt started and nothing else, by provenance (`lastFrom`) rather
  than by position, so a line a human started can never be in its scope. A busy session is now
  a refusal naming the node and the two ways out, never a queued message: the whole
  signal-queue delivery of a cross-session message is gone, together with its per-node queue
  cap, its `delivered` promise and the `spinney.sessionSendSeconds` setting. `list_nodes` keeps
  `from=` and `rounds=` (and no longer has a `queued=`). `interrupt_session` is the agent-facing
  twin of the composer's Stop and reuses it: the turn is cancelled, its background terminals and
  sub-agents die with it, and pending notices are kept for that node's next prompt.
- **A viewer for every tool call.** A tool row used to open onto its raw arguments and a wall
  of result text. Every tool now opens its own view, built from the two strings the host
  already stores (`DisplayItem.args` and `.content`): a code surface with a line-number
  gutter (`read_file`, `write_file`; virtualised, one line per row, no wrapping, the gutter
  pinned while the text scrolls sideways), a red/green diff (`replace_in_file`,
  `append_file`; the rows are computed in the webview from the call's own arguments, and an
  edit anchored on text shows no line numbers because its place in the file is not known), a
  terminal (`exec_command` and the three job tools), a directory listing, search hits, web
  results, a fetched page (the one view that wraps), an image clipped to the call's own
  `rect` with a click that opens the file (a whole image is centred in its box; a clipped one
  is never moved, because there the box *is* the crop), a sub-agent batch whose answer is
  rendered as
  Markdown, a node count, or one plain sentence. A tool with no view keeps the raw result as
  a compatibility path. The collapsed chip still reads the tool's own `(+N -M)` sentence.
- **A step fold now holds the whole process.** A thought is a step: it counts in the group
  header and lives inside the fold of the run it opens, so no reasoning row floats loose in
  the flow — a turn that only thought before it answered gets a fold of its own. The
  closed form is unchanged: one line, and one click opens it.
- **A completion notice that starts a round is a boundary.** An async job finishing on an
  idle node used to append its notice wherever the flow happened to be, letting one `Ran N
  steps` group swallow two rounds and add their counts together. The notice now ends the run
  above it, stands alone as one accent line (`Sub-agent finished · 2 agents · 44s`), and the
  round it opens gets its own group. Its batch summary is folded behind a click. A notice
  delivered mid-turn keeps the tool-row shape and rides the run, which is what it is.
- **A file a card names is a jump.** A click on a search hit opens that file at that line, the
  path at the head of a code or diff card opens the file it is showing, and a row of a directory
  listing opens that entry. A `list_dir` row is joined back onto the header's directory (its
  ` (recursive)` mark is not part of the path), and a **folder** row is deliberately not a jump:
  opening a folder would open a second window, which is not what a click on a line means. The
  webview never resolves a path — it posts `openFile { path, line? }` and the host resolves it
  against the agent root, so a workspace-relative hit lands on the right file while a transcript
  dump, which lives outside the workspace, opens as it is.

- **A session is a tool, not a handoff.** `create_session` opens a fresh session with its
  first message and returns at once, so the caller's turn continues while the new session
  runs its own; `send_session_message` delivers a message to an exact node of any session
  and refuses while that node runs a turn or still owns a background job or a sub-agent;
  `list_sessions` lists the conversations; `list_nodes` reports each node's real state
  (`running`, `busy`, `checked out`) and takes a query. The new session opens no tab and
  never moves the caller's view, and the child reports back through the same tool, with the
  caller's session and node ids named in its first message. `hop_session`, `finish_hop` and
  the hop bookkeeping are gone: nothing is delivered automatically any more, and nothing has
  to be.
- **A reply can link to a file.** `[src/a.ts:12-20](spinney:src/a.ts#L12-L20)` opens the file
  in an editor tab with those whole lines selected and centred; `#L12` alone opens at that
  line, and no fragment opens the file at the top. A relative path resolves against the
  harness root, so the link the model writes is the path it already reads. The system prompt
  teaches the convention, and the one rule that matters: never invent a line.
- **A prompt can be edited, and the edit branches.** The question at the top of a card has a
  pencil. Enter sends the changed text as a new branch from the turn above that card,
  Shift+Enter adds a line, Escape cancels. The original turn stays in the tree as a sibling
  branch, and the images of the original prompt stay with the edit.
- **The reload is one tool call.** `node tools/reload-window.mjs --message "…"` queues a
  reload and returns in milliseconds: the window reloads as soon as it is idle, and the next
  instance delivers the message back to the node that asked for it. The reload is bound to
  that node, so no argument can point it somewhere else, and the agent ends its turn right
  after the call.
- **`spinney.streamAnimation`** turns the streaming animation off or on (the default is on):
  each new word of a delta fades in over 200 ms a few milliseconds after the one before it,
  a small wave and a moving highlight run along the verb of a step and along a thinking row's
  tag while they are in progress, and new rows fade in and move up; all the text is drawn at
  once when it is off. It is the only switch: the reduced-motion setting of the operating
  system does not turn it off.
- **A session tool call has a card of its own.** The four session tools used to open onto their
  raw result, and a `send_session_prompt` row read `Prompted a session` with no target and
  opened the JSON receipt. The row now names the session it addressed (`#id`, or the title for
  `create_session`) and carries the remaining exchange budget as a chip, and the card shows the
  target, the rounds left and **the text that was sent** — while the receipt is read into those
  facts instead of being printed. `rename_session` keeps the plain-sentence card.

### Changed

- **The reply language asks for the answer, and nothing else.** `## Language` carries one
  bullet again. This release first packed the agent's reasoning (the thinking block) and
  the short `exec_command` step title into the answer bullet, behind a semicolon, then
  split them out into an imperative bullet of their own, and finally dropped both: neither
  wording moved the model, and a chain whose frozen prompt carried the clause reasoned in
  **English on every block** anyway. What ships is `languageLine()`'s answer sentence as
  the template's only language placeholder, with the "code, file paths, command output and
  identifiers verbatim" bullet after it. The step title keeps its requirement in that
  argument's schema (the tool channel), not in the prompt. A template change is **harness
  drift** for every existing chain (the epoch's `templateHash` no longer matches what the
  window ships), and it reaches the model only in a **new epoch**.
- **A step is italic, and a step is what is indented.** A tool line is now marked as a step
  in two ways and no more: its own wording is *italic* (`.tool-verb` plus a prose
  `.tool-label`), and the step line alone is inset 15 px under the `Ran N steps` header
  (`.steps-body > .msg.tool`, which lands a row's text on the header's own label). The inset
  is per row and never a block: the reasoning row that can ride the same group body keeps the
  prose's left edge, and the group's body itself carries no padding and no rule down its side.
  A monospace label (a derived command, path or pattern), the `.tool-elapsed` chip and
  everything in `.tool-detail` stay upright: Consolas has no true italic, and an 11 px
  synthesized oblique smears a command's glyphs, while the chip and the detail are metadata
  and code rather than a step's wording. The expanded detail's own left margin drops from
  12 px to 6 px, because the row it belongs to is already 15 px in and the two indents would
  otherwise read as a staircase. **The reasoning is deliberately untouched and unindented**:
  the italic and the inset both mark what the agent did, not what it thought. The two design
  comments in `media/style.css`, `docs/agents/invariants/streaming-perf.md` (the three type
  levels and the tool-row bullet), `docs/agents/file-map.md` (the log's styling and the steps
  group) and the three manual pages now describe this instead of the old "nothing is italic"
  rule.
- **The system prompt says each thing once.** The main template dropped from 6491 to 4429
  characters with no rule lost: the `exec_command` mechanism it used to restate (`run_type`
  semantics, `wait_for_command` / `check_command` / `kill_command`, the foreground setting)
  now lives only in that tool's schema, which the model reads on every request anyway. What
  the prompt keeps is the rule a schema cannot carry as a prohibition: never hand work to a
  process the harness does not own. The exec acceptance check holds the split in both
  directions — the rule present, the mechanism not repeated.
- **The green light means "follow", not "the scrollbar is locked".** While it is green you
  can scroll; the log follows the newest content at the same time. Scrolling up releases
  the follow (the dot dims), scrolling back to the end re-engages it, and clicking the dim
  dot locks *and* jumps to the bottom. The rule is directional now — a programmatic pin or
  a growing turn can never release it — which is what used to go wrong with a lot of
  streaming content: the old "is it at the bottom" test read a stale offset and unlocked
  itself. A live turn starts green; a finished card opens dim and stays at its newest
  content.
- **The card is 840 px high by default** (`--node-max-h`, was 1200); the drag-resize still
  raises it.
- **Three type levels** for visual clearance: the reasoning is the brightest text (13 px,
  normal), the tool row is one grey line (the verb and the 12 px label both `--text-dim`,
  11 px monospace only when the label is a derived command or pattern; its status dot is
  gone and the ticking elapsed chip is the running cue), and the expanded detail is one
  level further down (11 px `--text-dim`). The usage line stays the faintest.
- **The steps tuck under one fold, and the final answer is plain flow text.** A turn
  with tool calls now puts everything from its first tool call onward into one `.steps`
  group under a `Ran N steps` header (or `Ran 1 step`): the reasoning, the tool lines,
  the prose between them and the harness notes. The group is open while the turn runs
  and folds when the reply finishes; a click toggles it and always wins over the resting
  state. The final answer is lifted out of the group when the turn ends and is the
  flow's last block, with no frame of its own (`.msg.assistant` lost its background and
  border; the error variant keeps its tint). The reasoning line and the tool detail are
  normal text — no dim, no italic — and an open reasoning line is capped at 240 px with
  its own scrollbar, following its newest line unless the reader scrolled it. A cold card
  with steps builds only the run-up, the header and the answer; the body is built on the
  click that opens it, so the old scroll window now applies only to a tool-less long
  turn.
- Send is **disabled** on an empty box and on a full context window (a disabled Send also
  means Enter does nothing); Stop still replaces it while the node runs or owns unfinished
  work.
- `check_background_terminal` / `join_background` / `kill_background` are now
  `check_command` / `wait_for_command` / `kill_command`.
- `spinney.commandDefaultTimeout` and `spinney.commandMaxForegroundDuration` are replaced
  by `spinney.execForegroundSeconds` (30) and `spinney.subAgentSyncSeconds` (300, the sync
  wait of `spawn_agents` / `send_agent_message`).
- Every command still starts in the harness root and says so on its first line; a
  foreground command that outlives the setting now says which id it became instead of
  dying.
- **The prompt pencil takes no width from the question.** The pencil on a card's pinned question
  sat at the top right of the pin strip with a 26 px gutter reserved for it, so a prompt wrapped
  26 px early — a visible notch in every card, for a 16 px button. It is now a child of the
  message bubble itself, floating over that bubble's top-right corner, and it is revealed by the
  bubble's hover (or by keyboard focus) instead of the whole card's. The gutter is gone, so the
  message keeps the strip's full width, and the price is the overlap: the chip is an opaque
  panel-coloured square, so it covers the last characters of the first line while it is shown.
- **Every tag a card wears is a word, and it is translated.** The head badges were Latin
  initials (`SUB`, `CTX`, `CMP`, `global`), and the status pill wrote the raw protocol value, so
  a Chinese window still read `Running` and `Done` on every card. The badges now say
  `Sub-agent` / `Research sub-agent` (the read-only worker is a different worker, so it is a
  different word), `New context`, `Context compression` and `Global job`, each with a translated
  tooltip — and the two places that described a detached job now share one sentence instead of
  two slightly different ones. The pill goes through one `statusLabel()` table and keeps
  `data-status`, the value the CSS colours itself from, so nothing about the protocol moved.
  `Delivered` and `pending delivery` are one vocabulary now (`已交付` / `等待交付`), and the
  pending chip finally has a rule of its own: a darker green than the `Delivered` pill, because
  the work is done but the agent has not seen the result yet. A sub-agent card restored from a
  stored tree wears its badge too, which it did not before: the badge is derived from the node
  (`kind` + `agentWrite`), not from the event that started it.
- **A compression node's answer has a box of its own.** That answer is the handoff, and it can
  run to tens of thousands of characters; on that card (and only that card) the answer scrolls
  inside a 320 px box, so the log still shows the steps above it and the next turn below. A
  normal turn's answer is never capped. The harness row also takes the full width of the log
  now: every message is capped at 92 % of it, and that cap is what left a blank column down the
  right of the opened body.
- **A `HARNESS` block is one row.** The two blocks of a compression (the instruction the
  compression turn receives and the handoff the window below it starts from) are tens of
  thousands of characters of model-facing text, and both of them used to be printed into the
  card. Each is now one line: a blue label taken from the text's own title line
  (`Compression instruction`, `Handoff summary`, `Context handoff`, `Harness note`), the start
  of the text in italic, and a click that opens the whole message in a 240 px scroller of its
  own. The opened text is **Markdown** (headings, lists, code and quotes read as such), and it
  is rendered on the first open rather than at creation: a repaint must not pay to render tens
  of thousands of characters nobody has asked to read. The message's own `[Harness: …]` title
  line is dropped from the box (the label is that line, translated) but kept in the stored
  bytes, because `detectPriorHandoffSummary` reads it to know a window already starts from a
  handoff. The card's text is never cut, and a second click closes it.
- **The compression node is a card of its own.** It wears the `Context compression` badge
  instead of `New context`, has no composer, and carries its own ⏹ Stop while it runs (there is
  no input dock to host the composer's). Once it has produced its window it is sealed: no
  ▶ Continue, and the host refuses one with a sentence.
- **The window a compression produced has no delete button of its own.** It is removed
  together with its compression node, and the delete confirmation says so.
- **`run_type` is `foreground`, `background` or `global`** — the values name the lifecycle a
  job is bound to, which is the reason `detached` went away (it described how the call felt).
  The schema now says when to use each, including the one rule that matters most: when you
  are not sure how long a command takes, use the foreground, because a command that runs
  long is moved to the background by itself and nothing is lost.
- **The window-global dock lists `global` jobs only.** A `background` job is a node job and
  lives on the card beside its node; the dock is where a session-wide, never-notifying job
  can be seen and killed. The `shared` badge now says `Global job`, on the card and in the dock.
- **Tool row verbs read as one phrase per kind of action**, and a tool's arguments are shown
  as one line of plain words instead of JSON. The three file-writing tools share one verb
  (`Edited` / `编辑文件`): to the reader they are one thing — the file was edited.

- **A session is named once.** The automatic namer used to rewrite the title every two turns
  after a two-minute cooldown; it now runs once, right after the first answer, and the only
  ways to a different name are a manual rename, `Spinney: Auto-rename Session` and the
  `rename_session` tool. A model call that failed falls back to the first prompt and does
  not count as a naming, so a later turn tries once more.
- **`exec_command`'s step title is written in the reply language, and the schema says which
  one.** The description now carries the language and its tag (`Write it in Simplified
  Chinese (zh-Hans), the language your reply to the user is in.`), so the one-line step row
  follows `spinney.replyLanguage` the way the answer does. The schema freezes with the rest
  of the epoch, so a chain built before this build keeps the sentence it was written with.
- **The `+n -n` chip is quieter.** Green and red are mixed toward the dim text colour, so the
  counts read as a footnote on the step row instead of a stop light. The tints of the diff
  rows are unchanged.

### Removed

- `spinney.foldThinking`, `spinney.foldToolCalls` and `spinney.foldWork` (the blocks they
  folded no longer exist).
- `spinney.commandDefaultTimeout`, `spinney.commandMaxForegroundDuration`, and the
  `timeout` / `timeout_behavior` arguments of `exec_command` (a stale call is answered
  with one sentence naming `run_type` and nothing is started).
- The verbatim frame syntax and the `frame` argument.
- The three old new-epoch entries: the card's `⧉`, the composer's harness-drift `⧉`, and
  the setup modal (`askSetups` / `discardPendingSetup`).
- **The one-shot handoff summary.** `Write a handoff summary` is gone, together with its extra
  non-streaming request, its one validation retry and its 30 s deadline. The compression node
  replaces it: the handoff is now a card you can read, stop, continue and delete, and the free
  answer (`Simple`) is the same pointer it always was.
- **The `hvsc` supervisor.** `tools/hyper-vscode/` (`hvsc.mjs`, `serve.ps1`, its README
  and the daemon state) is gone, and the control plane is the whole story: the window now
  defers its own reload (`POST /reload-window {idle:true}`) instead of needing an external
  process that waits, reloads and posts the message back. `tools/reload-window.mjs` replaces
  it, and the identity `exec_command` puts into every child's environment is what points it
  at the window.
- **`hop_session`, `finish_hop`, `spinney.hopSession.enabled`, and `returnTo` on
  `POST /session/start`.** A caller that still sends the hop fields gets a 400 that names
  them; `POST /session/message` is the control plane's form of `send_session_message`.

### Fixed

- **The compaction entry only exists when there is something to compact.** With an
  empty input box the new-epoch button now shows only when the focused chain's context is
  `near` or `full`; a setup drift alone used to show it as `Compact and Continue` for a
  window that was nowhere near full, where there was neither a message to carry nor a
  window to compact.
- **A reload carries its own continue.** `hvsc reboot --continue` lost its message
  whenever the supervisor died with the reload — which a daemon started from inside the
  window always did, because the extension host's teardown kills that process tree: the
  window came back and nobody told it to continue, so the session had to be woken by
  hand. `POST /reload-window` now accepts `{ continue: { message, sessionId?, nodeId? } }`,
  the extension persists it (workspace-keyed, ten-minute freshness) before reloading and
  answers `continueQueued: true`, and the next instance delivers it through the same
  continue path once the window is idle and not held; hvsc sends it with the reload and
  skips its own post-reload `/continue` when the reply says it was queued.
- **A message that streams text and reasoning alternately is one row and one block.** The
  webview routed each delta by the log's last child, so a reasoning delta that arrived
  after the message's text had started began a second row after the text, and the next
  text delta began a second block — one answer split into alternating fragments. A
  reasoning delta now joins its own message's row (above the answer, in place, without
  re-opening it), whatever order the provider streams them in.
- **Applying a prompt snippet enables Send, like typing does.** `insertSnippet` wrote the
  input's value directly and never refreshed the composer, so both composer buttons kept
  the state of the old content until a key was pressed; `composerClear` had the same
  omission. One helper now runs `autoGrow()` + `updateComposerButtons()` after any
  programmatic write.
- **A hop return waits for the child session to be idle, not just for its turn to
  end.** The return trip fired on the child's *first* finished turn, even when that
  session still owned work: a running node background terminal, a running sub-agent
  batch, or a completion notice already queued for it. In the incident, hop 53 ended
  its turn with the `G0..G6` gate run in the background, the origin got the receipt,
  judged the child's `.nsw.lock` stale, cleared it, ran the gates itself and committed
  743c0e82 — while the child was still working, so two sessions wrote one working tree
  (the child then saw `G3–G6` blocked by the origin's own gate run). The hop now
  records the finished turn's answer on `Hop.pendingReturn`, stays armed while
  `runningNodes()` / `lockedNodes()` are non-empty (the same set that keeps the
  composer on Stop), re-checks once a second, refreshes the answer at every later turn
  end, and is retired only when the receipt is queued. A `start_detached` job is not
  part of that set by design: it never reports back. `tools/harness-test.mjs`'s hop
  suite now starts its child with a background job and asserts no receipt lands before
  the child goes idle.
- **The composer keeps its caret across a window reactivation.** With the caret in the
  input, clicking another window and then clicking back into the input used to show the
  caret for a few milliseconds and lose it. The cause is the platform, not a repaint: on
  reactivation VS Code focuses the retained webview's **frame** (after a ~50 ms throttle),
  not the element inside it, and VS Code closed the "restore focus inside the webview"
  request as out of scope for extensions. The composer now tracks its own focus with
  `focusin` / `focusout`, restores the caret (and the selection) after the platform's
  focus on the next frame and again a tick later until it sticks, never steals focus when
  the click was elsewhere, and logs one `composer-focus` trace per sequence.
- **A single-line tool result can no longer kill a node.** An oversized result is
  spilled to `.spinney/tool-output/` and the answer is a pointer with a preview, but
  that preview used to be "the first 8 **lines**". A minified file is one line: a
  `grep` for `splita` in an `ir.json` returned two lines and 7.75 MB, the whole thing
  was inlined as the preview, and the next request asked for 2,781,817 tokens against
  a 1,048,576-token window. The provider refused it with a 400, and every retry from
  that node was refused the same way, because the tool message stays in `messages`.
  The preview is now cut to **2048 characters** (byte-safe, `headByBytes` /
  `tailByBytes` in `src/text.ts`), and when it had to be clipped the pointer says so,
  names the first line's length and tells the model that a smaller line range will
  not help. `read_file` — which had no cap at all — now answers a range over
  **256 KiB** with an explicit `[TRUNCATED: …]` head/tail excerpt (never a silent
  cut, and it warns against using it as `replace_in_file` `oldText`; the hint names
  `search_files` when one line is wider than the excerpt). `Agent` also caps any one
  tool result at **512 KiB** before it enters `messages`, so a tool that forgets
  cannot brick a conversation. `npm run check:unicode` now pins both byte helpers.
- **Deleting one branch no longer waits for another branch's turn.** `branchDeletionBlocked` read
  `rt.isRunning()`, which is session-wide, so a single streaming node made every other branch of
  that session undeletable (`Cannot delete a branch while the agent is running`) — a rule left
  from the one-turn-at-a-time design, and the opposite of what the docs describe
  (`chat-tree.md` §"deleting a branch": *inside the branch*). The gate is now the branch: a live
  run among its own nodes, a worker agent of that branch still winding down (`windingDown`, the
  window between a turn's terminal event and its `finally`), or an image upload continuing from a
  node of it (`uploadingNode` — an upload runs before `beginTurn`, so it owns no run and the
  session-wide `isRunning()` was the only thing that had ever covered it). `agentRunning()` is
  gone with its only caller. Deleting a **session** and clearing a conversation keep the
  session-wide gate, because that deletion really does span the session.
- **The handoff says what it is: a handoff, not a memory.** A fresh window whose only history
  was its handoff and one question answered "what did you do here" with a `git status`, a
  `git worktree list` and a `git branch --merged` it had never run — the brief's facts, reported
  as observations, with numbers that happened to be right. Both handoff shapes now carry one
  paragraph in the model's own language: repeating a fact from the handoff says so, and a
  command or a file is never written as something this window ran or read unless it did. The
  pointer shape (zero extra requests) gets it for the same reason as the compressed one.
- **A job card is identified by its card, not by a task number.** Task ids are session-local and
  the hub's counter lives in memory, so the first job after a window reload was `#1` again and
  every restored `#1` card rendered *that* job: several finished cards across nodes all said
  `running`, with the new job's output tail. Two halves fix it. The host seeds each session's
  counter above the largest `bgTaskId` its records already carry (`BackgroundHub.seedCounter`,
  called from the load path), so an id is never reused for the life of a conversation; and the
  webview keys the job snapshot by the `cardNodeId` the host already ships instead of by the id,
  so a card can only ever render the job that mirrors it.
- **A card may start several windows, so the two handoffs can be compared.** The entry used to
  refuse a card that already continued below, which made `Simple` against `Agentic` a choice
  nobody could look at twice. Each attempt is now its own branch under the same card: keep both,
  compare them, delete the one you do not want. What stays forbidden is two handoffs of the same
  window running at once — a card whose own turn streams, or whose window is still being
  written, refuses the click with that sentence (and a sidecar refuses with its own).
- **A hand-over says nothing it cannot back up.** Two sentences in the harness text were
  written for the full-window case and then said on every trigger: the leftover-work line
  read `none — 0 background terminal(s) and 0 sub-agent(s) were stopped …, because their
  results could not be delivered into a full window` when nothing had been running and the
  window was at 30 %, and a `Simple` hand-over taken below 90 % still said the window "was
  nearly used up". The leftover line now has three shapes (nothing killed: one clause, no
  reason; killed by a refusal: the refusal; killed by a hand-over: the hand-over), and the
  reason is `manual` whenever the user moved the conversation by hand — the size line then
  states the fill level without claiming a threshold.
- **The scrollbars follow the theme.** A webview without `color-scheme` paints Chromium's
  light scrollbar whatever the theme's colours are, and `.node-work` keeps its scrollbar
  gutter reserved (`scrollbar-gutter: stable`), so a white strip sat down the card's right
  edge. The page now declares the scheme VS Code puts on `body`, and the bar itself is drawn
  with the theme's slider colour over a transparent track.
- **A tool call that the agent is still writing shows one line.** The drafting row used to
  arrive with an empty verb and an empty label, because the tool name was dropped on the way
  in. It now shows the fixed label `Writing tool call...` until the call starts, and then the
  verb, the label and the time replace it. The webview is no longer sent the half-written
  arguments either: the row never rendered them, and the transport stops paying for them.
- **The green follow dot is centred on the scrollbar of the work log.** It used to sit half a
  scrollbar width to the left of the bar it belongs to, because its offset was a fixed number
  and the gutter is the webview's own. The offset is now measured from the element (the left
  and right offsets of the log inside its wrapper, minus the log's own width), and the fixed
  value stays only as the fallback for a page with no layout.
- **A session an agent opened no longer starts with a fresh exchange budget.** `create_session`
  carried the caller as `from` but no rounds, so its first node had no `roundsAllowance` and the
  prompt path's `inherited ?? cap` read that as "take the ceiling": an agent with 4 rounds left
  could open a session with 16, which is the brake refilled by opening sessions instead of
  continuing a line. Both agent-written prompts now share one arithmetic
  (`spendExchangeRound` / `refundExchangeRound`): `create_session` spends a round of the
  caller's allowance (its ceiling-bound share, since the tool declares no budget) and the new
  session's first line inherits the rest, so its machine line says `rounds left n` like any
  other prompt. A line with nothing left can no longer create a session either, and a refused
  prompt never costs a round.
- **A dismissed dock row no longer silences a later job.** Dismissals are stored per
  `(sessionId, taskId)` and survive a reload, while the task id counter lives in memory and
  restarts at 1: a job that reused a dismissed id was dropped from the dock for good. A
  registration now clears the stale dismissal.
- **A global job that was running when the window closed keeps its dock row.** The record's
  `bgDetached` flag was written only when a job ended, and the window's own teardown disposes
  the runtime *before* it kills the jobs — so a job that died with the window never got the
  flag, and after the restart its record read `interrupted` while the window-global dock no
  longer listed it. The flag is a fact of the registration now, so every ending keeps it: a
  kill, a natural exit, and the window going away.
- **A `read_image` given a relative path shows its pixels.** The image card asks the host for the
  file the call named, and that name is what the model typed — usually workspace-relative. The
  answer read it as given, so the extension host's own working directory was searched instead of
  the workspace: the card said `the file could not be read` for a file the model had just seen.
  The host resolves the path now, the same rule every jump follows.
- **A repainted completion notice kept its producer.** The stored item's `kind` can only say
  `background`, so after a reload a sub-agent batch was drawn as a terminal: wrong title, and
  its Markdown report flattened into raw text. The item now carries `producer`, and the dock
  reads a `global` job's flag from the durable `bgDetached` record.
- **A background job's completion notice shows the model's `title`**, not the command line,
  the same rule the step row follows.
- **Shift+wheel pans horizontally from anywhere again.** The native-scroll-zone check sat in
  front of the shift branch, so the gesture did nothing over a card's work log, its ask, an
  expanded step or the composer, the four places a plain wheel is deliberately the zone's
  own. Shift now sits beside alt, and both pan the camera whatever is under the pointer.
- **A thinking block the reader unlocked stays open.** A thought that was open when its
  message started answering folded to one line even though the reader had released its
  follow light to read it. Releasing that light now counts as reading it: the row keeps its
  open form to the end of the turn, and the steps group that holds it does not fold either.

## [0.6.0] - 2026-11-06

### Added

- **One AGENTS.md for every workspace.** The systemwide file `~/.spinney/AGENTS.md`
  is read once per window beside the workspace's own `AGENTS.md` and injected into
  the system prompt in front of it, so the rules that hold everywhere — your
  language, your tools, the shape of an answer — no longer have to be copied into
  every repository. The new command **`Spinney: Open Global AGENTS.md`**
  (`spinney.openGlobalAgentsMd`) creates the file when it is missing and opens it for
  editing; it writes one comment line, because the file's content becomes prompt
  bytes verbatim. Both files keep the snapshot rule, so an edit lands in the next
  window, and no-repo mode now has instructions at all (it used to read nothing). The
  two sections render as `## Global AGENTS.md (all workspaces)` and the existing
  `## Workspace AGENTS.md (project instructions)`, with one precedence line when both
  exist — a workspace that conflicts with the global file wins. The rendered prompt
  of a workspace with only its own file is byte-for-byte what it was; `agentsMdHash`
  now hashes the rendered sections, so the one drift notice that follows this release
  is the template hash moving, not a per-file bookkeeping difference.


## [0.5.1] - 2026-11-04

### Fixed

- **The built-in model no longer disappears.** `parseCatalog()` now answers the catalog
  *in force*: the built-in `default` provider and the `deepseek-flash` card are in every
  result whether or not `spinney.providers` / `spinney.modelCards` declare them, placed
  first, and a row the settings do declare under one of those ids replaces the built-in
  one in place. Two things follow. The Model Cards page no longer opens on an empty
  canvas on a fresh install — the tree is built from that same parser, so it used to draw
  nothing at all — and adding a model card of your own no longer evicts `deepseek-flash`
  from the chat's model dropdown, which happened because the vendored card was only a
  fallback for *nothing* configured and the page's first save wrote its whole draft (the
  user's rows alone) into the settings. The first save after a fresh install writes both
  built-in rows explicitly, and `validateBuiltinsSurvive` protects them from then on. The
  user manual says so in all three languages, and the Model Cards acceptance run pins
  both cases: a fresh profile's tree is exactly the built-in provider plus the built-in
  card, and a save of one user card leaves the vendored card in the catalog.


## [0.5.0] - 2026-11-02

### Added

- **A provider row can be told which conversation a request belongs to.**
  `spinney.providers.<id>.sessionHeader` (`none` | `opencode`) sends
  `x-opencode-session: ses_…` — the header the OpenCode Console gateway requires on every
  request, its Go plan included, so that it can route a conversation consistently and reuse
  its prompt cache. It is declared by host like the wallet dialect: a row that leaves it out
  is `opencode` on `opencode.ai` and `none` everywhere else, so a gateway row works with
  nothing filled in and the built-in DeepSeek provider is unchanged. The value is the
  **frozen context window's** id, so one window is one provider-side conversation across a
  reload, and a new id starts where the cached prefix ends — a context rollover, or a fork's
  root. A sub-agent names its own node rather than inheriting its parent's, and the two
  title requests name the window of the session they are about. The Model Cards page has no
  control for the field; a save from it carries a hand-written value through. Every request
  also identifies itself as `spinney/<version>` in its `User-Agent`.


## [0.4.0] - 2026-10-25

### Added

- **A command's timeout is now a default plus a ceiling, not one cap.** `spinney.commandDefaultTimeout`
  (default **500** s) is what an `exec_command` call gets when it states no `timeout`; it is a
  default, never a cap. `spinney.commandMaxForegroundDuration` keeps its name and becomes the hard
  **ceiling** (default **1800** s, was 300): a stated `timeout` at or below it is honored as given,
  and only a longer one is refused before the spawn unless the call asks for a background mode.
  `background_when_timeout` still holds the foreground only for the default slice and hands the
  rest (`timeout − default`) to the job. A configured default above the ceiling is clamped to it.
  `join_background` and the two `sync` sub-agent waits are bounded by the ceiling.
- **A running background job's result now says what to do instead of waiting.** The
  `check_background_terminal` answer for a live job appends
  `You may continue with other work or end your turn: the completion notice for id 3 will reach you
  when it finishes. Do not poll it — this is a status read, not a wait.` (a detached job gets
  `This job never notifies: read it once when you actually need the result, not in a loop.`), the
  promotion and `start_in_background` results carry the same instruction, and the tool description
  and the system prompt say a running job is worth at most one check. The field transcript this
  comes from answered one promoted job with 46 back-to-back checks.
- **A model card can lead web search with its provider's own search API.** `searchProvider`
  is `builtin` (the keyless chain, the default) or `deepseek`: the DeepSeek search API
  answers first, the built-in backends stay behind it as the fallback, and each hit carries
  the API's long summary, its date and its rerank score. The card — not a setting — decides,
  because the endpoint and the token are the card provider's: the request goes to that
  provider's address with that provider's API key, and a separate token can be stored in the
  Model Cards page (`spinney.searchKey.deepseek`) when the two are different accounts. The
  built-in `deepseek-flash` card ships with it on — including a stored row of that card whose
  owner has already edited another field, where the field's absence means the card decides
  rather than `builtin`; every card of the user's own, and every card that leaves the field
  out, keeps the keyless chain and spends nothing. When the paid row is off, the note under
  the results now names the cause: a card set to `builtin` is told to switch the card, and
  only a card with no token is told to add one. Also on the card: when
  the local reader finds no text at all in a page (a client-rendered one), `web_fetch` now
  falls back to that provider's fetch API — after the private-address check, on the final
  URL — and says so in the result. New outcomes (`unauthorized`, `no-balance`,
  `not-offered`, `disabled`) keep a wrong token, an empty wallet or a provider that does not
  serve the path from being retried as if they were transient failures.
- **`hop_session` can hand the task over without a return trip.** The tool's `mode` argument
  is `return_when_finished` (the default: the new session's answer comes back) or
  `fire_and_forget` (the new session runs the task and nothing is delivered back — no receipt,
  and nothing written into the origin's tree). `returnNodeId` is refused with the silent mode.
- **`spinney.hopSession.enabled`** (default `true`) turns `hop_session` on and off, without
  touching `list_nodes` / `rename_session`. It is read at every turn start and enforced at the
  call, so a conversation that already froze its tool set keeps the schema and gets a refusal
  instead of a rewritten prefix.
- **Several hops at once, one per origin session.** A hop in another session no longer blocks
  this one; the child index is what the return trip matches on.
- `GET /state` reports the in-flight hops (`hops`) and how many answers are waiting for their
  return node (`pendingReceipts`).
- The user manual gains section 8.3 (session handoff) in all three languages.

### Changed

- **The hop answer comes back to the node that dispatched it**, not to whatever was checked
  out when it returned, and it no longer steals the tab: it does not open or focus the origin's
  tab, move its checkout, clear its composer, or ask the frozen-setup question. A receipt that
  cannot start a turn (busy or locked return node, reload hold) now waits and lands later
  instead of being dropped while the agent was told it succeeded.
- `POST /session/start {returnTo:true}` now **requires `originSessionId`**. The origin was the
  last focused tab, which is how an answer could land in the wrong conversation;
  `sessionId + returnTo` and `returnTo + mode:"fire_and_forget"` are refused with a sentence
  rather than silently ignored.
- `rename_session` without `sessionId` renames the **caller's** session, not the focused tab.

### Fixed

- **A hop receipt can no longer be attributed to the wrong session.** The child's id is bound
  the moment its session is created (before its first turn can start) and the return trip
  matches on it; the old rule — "the first session created after the hop was armed that
  finishes a turn" — could report back an unrelated conversation created while the hop was in
  flight, and dropped the real child's answer.
- Deleting a session retires every hop that touches it (origin **or** child). A hop whose child
  was deleted used to stay armed forever, refusing every later hop with "already in progress".


## [0.3.0] - 2026-10-09

### Added

- **A failed model call re-sends the request itself, and the agent is never told it happened.**
  The client's ten transparent attempts stay exactly as they were; when they run out, the turn
  now sends the **same whole request again** by itself — up to three more times, inside a
  six-minute budget for the turn, each attempt still bounded by the stall watchdogs. The
  conversation is re-sent as it stands: a request that had streamed nothing goes out
  byte-identical, and one whose answer had already started leaves that half-written answer in
  place as the model's own message and re-sends from there. No fabricated user turn, no "please
  retry" note — the model sees the history it had, and the turn carries on. A break that used
  to end a turn in an error and a nearly-restarted agent now usually passes unnoticed.
- A marker line on the card (`⟳ Silent retry 1/3`, rewritten in place as the attempts advance)
  is the only trace in the transcript: it lives in the card and never in what the model is
  told. The status line keeps reporting every failed attempt, and the output channel logs one
  line per re-issue.
- `npm run check:continue` (`tools/check-continue.js`, 86 checks) — the guard behind all of
  the above: the ladder's own decision, the byte-identical re-send, the checkpoint, the
  narrowed rollback, and that no resume path writes a word into the model's history.

### Changed

- **▶ Continue and ↻ Retry resume the task instead of asking for a do-over.** Both used to
  append a harness message to the conversation ("your previous request failed … nothing from
  it is in this conversation. Redo the last request now."), which reads as *start over* and
  made the agent repeat work it had already done. A resume now says nothing at all; the one
  exception is a tool call that **Stop** cut off mid-flight, which is stated once as a plain
  fact naming that call, because a missing tool response is the one thing a history cannot
  express. **Stop** followed by a typed message is unchanged: that is a real interruption, and
  the model is still told so — without the two claims that were not true (the partial output is
  not discarded, and it is still in the conversation).
- **A turn that fails or is stopped keeps the work it finished.** Both paths used to roll the
  whole turn back — every completed tool call and its result — while the card kept showing it,
  so the agent redid what its own transcript already displayed. Only the *incomplete* tail is
  dropped now (an assistant `tool_calls` block with no answers cannot be sent), so a resumed
  turn continues from the real state of the job.

### Fixed

- A resume after a stall that landed mid-**thinking** was refused by the provider with
  `400 … The reasoning_content in the thinking mode must be passed back to the API.`: the
  partial was mirrored into `content` and the reasoning itself was thrown away. The checkpoint
  and `sanitizeMessages`' heal both keep it now, so a content-only assistant message is no
  longer produced. **Sessions written by an earlier build** cannot be reconstructed (the text
  is there, the field is not): continue from an earlier node, or use **⧉** if the card offers
  it.


## [0.2.0] - 2026-10-02

### Added

- **`web_search` and `web_fetch`** — a web search that needs no API key and no setting. `web_search`
  runs a chain of built-in backends in a fixed order (Bing's RSS view, 360, Baidu, Sogou, Bing,
  Hacker News, StackExchange, GitHub), merges and de-duplicates what answers until it has the
  requested number of **query-matching** results, ranks by term overlap, and reports which backend
  answered plus the outcome of every other one. A backend that answers with a captcha, a consent
  page or a page this build cannot read is classified (`blocked`, `parse-empty`, `rate-limited`,
  `timeout`, …) and skipped for a while instead of being retried, so the tool learns what the
  network in front of it allows. `web_fetch` turns one URL into Markdown or text: every redirect hop
  is re-checked, the page's own charset is honoured (gbk/big5 included), the body is streamed and
  stops at 2 MB, no JavaScript runs, and private, loopback and link-local addresses are refused.
  Both tools mark what they return as untrusted data.
- **`Spinney: Test Web Search Backends`** probes every backend once and opens a table of the
  outcome, the time and the hit count per backend — the answer to "why did my search come back
  empty", which is a property of the network rather than of any setting.
- **Read-only sub-agents can research the web.** They get both tools and still no shell: the
  network surface is read-only by construction, and the write tool stays hidden from them.
- A new build guard, `npm run check:websearch` (`tools/websearch-acceptance.js`). Every search
  parser is asserted against a response saved from the real endpoint
  (`tools/fixtures/web-backends/`), so an engine that redesigns its result page fails the package
  instead of silently reporting "no results" — plus the private-address refusals, the gbk path, the
  relevance bar and the backend cooldown.
- **`read_image` now transforms an image before it uploads it, and `rect` is a zoom.** The tool
  crops to an optional `rect` and downscales to a longest side of `IMAGE_TARGET_MAX_SIDE` (1024), so
  the bytes that ever reach the request are the small ones. PNG and JPEG are transformed natively;
  GIF, WebP and an interlaced or 16-bit PNG pass through unchanged; every output is re-encoded as
  PNG; and `changed:false` says there was nothing to do. The endpoint keeps only ~800 px of what it
  is sent and charges a flat ~384 tokens per image, so the pixels above that were discarded
  server-side — the transform loses nothing the model would have seen. Because that token cost is
  flat, `rect` is a **zoom**, not only a saving: a 1/16 crop costs the same ~384 tokens and shows
  that region at full detail.
- **`read_image` refuses to attach an image that would cross the provider's per-request ceiling.**
  Before uploading, the tool adds up the image bytes the next request would already carry; an image
  that would cross the limit (200 MB per request, less the `IMAGE_BUDGET_RATIO` 0.9 margin; 48 MiB
  for the inline body) is **not attached**, and the tool answers with an ordinary error naming what
  is in use and what to do instead — delegate the looking to a sub-agent, whose history starts
  empty. Nothing is rewritten, so no cached prefix is invalidated. An image's provenance now records
  `bytes` and the transform that produced it: the bytes make the budget exact, and the transform is
  the record a faithful copy would need — today a copied chain whose source carried one keeps the
  placeholder instead, and the replay is an open item (`docs/agents/plans/image-budget.md` §2.4).
- **Sub-agent cards are colour-coded, and so are the cards their sub-agents spawned.** A
  sub-agent card and the cards below it share one colour; each level down is more saturated
  and darker, so a card is recognisable as "that family, one step deeper". Sub-agent cards
  use warm colours and background job cards use cold ones, so the two kinds are never
  confused. The colour of a sub-agent is fixed by its position in the session, and it stays
  the same after a reload.

### Changed

- **A failed turn at 90%+ no longer loses its retry.** The `⧉ Continue in a new window`
  entry replaces `↻ Retry` only where the provider actually **refused** the request — a full
  window by tokens or by image bytes — because retrying that same request is pointless. At **`near`**
  (>= 90% of the card's window) nothing was refused, so a failed turn now shows **both**: `↻ Retry`
  stays on the card and the `⧉` entry stands beside it, on its own element (`.node-window`). The case
  that asked for it is a mid-answer stall (`request-stall`): the partial answer is discarded and the
  turn rolls back, so the retry is the one repair that can work — and it used to be hidden behind the
  context suggestion, whose entry has no other way in. Non-error tips are unchanged: a `done` or
  `interrupted` card at 90%+ still shows the single `⧉` entry.
- **`exec_command`'s `timeout_behavior` is now the job's identity, and one identity is new.** `stop`
  and `move_to_background` are renamed `stop_when_timeout` (still the default) and
  `background_when_timeout`; `start_in_background` keeps its name. The new value is
  **`start_detached`**: a session-wide, fire-and-forget job that **never locks its node** and **never
  sends a completion notice** — it exists because a node holding unfinished work keeps its composer
  on Stop, so a long-lived thing (a dev server, an emulator, a watcher) used to freeze the
  conversation until it ended. The price is exact and deliberate: a detached job never wakes the
  model, so its outcome is read with `check_background_terminal` rather than pushed; its id resolves
  per session, so any node can check or kill it. Two refusals complete the contract: a **node**
  job asked for **without** a `timeout` — `start_in_background` **or** `background_when_timeout` —
  is refused before the spawn (an unbounded *node* job holds its node forever — that lifetime
  belongs to `start_detached`, which is why only it may omit a `timeout`), and
  `join_background` refuses a detached job outright (no deadline, no notice, nothing to wait for).
- **A failed request names the cause, wherever it failed.** Node reports every network failure as
  `TypeError: fetch failed` and keeps the real reason in `error.cause`, so a failure used to reach
  the log, the retry card and the chat bubble as `Network error calling the API: fetch failed` — and
  on 2026-09-30 that exact sentence, 39 times across two endpoints at 2–7 ms each, left nothing to
  diagnose. Chat completions, the image upload, the response-stream read, the balance read,
  `web_fetch` and every search backend now go through one `describeFetchError`
  (`src/agent/netError.ts`), which walks the cause tree — an undici failure nests an
  `AggregateError` whose `errors` array holds one entry per address tried — and reports the code,
  the message and the host it was talking to: `fetch failed (ENOTFOUND · getaddrinfo ENOTFOUND
  <host>)`. The
  line is clipped through `clipText`, so a long provider message cannot flood a bubble and no clip
  can leave a lone surrogate in it. An HTML page that yields no readable text is reported as such
  instead of coming back as an empty success.
- **A window can be full by bytes as well as by tokens, and `⧉` is the way out.** The provider's
  per-request image-size refusal is classified alongside the context-length refusal by
  `windowFullReason()` in `src/agent/models.ts`, and both make `nodeContextFull()` true — so
  **⧉ Continue in a new window** is offered on a card that used to be a dead end (its context read
  `ok` while its images filled the request). A new window does not carry attachments, so that is the
  right way out.
- **A sub-agent card or a job card is a compact monitor, and the cards beside a node
  stack into columns of three.** A sub-agent card or a job card is 200 pixels high. It
  shows the live progress of that sub-agent — its status, its counters and the tail of
  its work log — instead of its whole transcript. The sub-agent card that you are
  reading opens at its full height and shows everything; the other cards stay compact.
  Spinney puts three cards to a column, and the cards of the sub-agents that those
  sub-agents spawned stand in their own columns to the right. The conversation below a
  node is therefore never pushed far down by the sub-agents it spawned.
- **The agent reaches for its own tools before the shell.** Nothing stated the preference, while two
  texts invited the opposite: the prompt's "harmless read-only commands are expected" line and
  `exec_command`'s "Use for builds, tests, git, npm, etc.". A greeting turn read back after the fact
  held one `list_dir`, two `search_transcripts` and forty-odd shell calls. The prompt's
  `## Calling conventions` now carries a bullet that names the kinds of work a tool already covers,
  and four descriptions state their own half — `exec_command` says what the shell is for, while
  `read_file` / `list_dir` / `search_files` say what their result reports that piping through the
  shell cannot (a bounded range and a line count, a bounded entry cap with the heavy directories
  skipped, and *excluded* told apart from *absent*). No tool list and no workspace fact enters the
  prompt, and the duplication between the prompt and the schemas is deliberate
  (`docs/agents/tools.md`). The prompt and the schemas are frozen per epoch, so a branch that already
  exists keeps the bytes it was built with and the composer marks the drift — only a new epoch picks
  the rule up.

### Fixed

- **An unlocked work log is no longer thrown back to the top by every token.** Releasing a card's
  green light is what a reader does to look at an older tool call while a turn still streams, and
  every routed append (and every `tree` / `path` repaint) put them back at the top of the log. The
  split measurement content-sized the log's own wrapper, which stretched the card's one scroller to
  the height of its own content — no scrollable overflow at all — so the engine clamped its
  `scrollTop` to 0; a locked card hid it by re-pinning itself to the bottom right after. The
  measurement now content-sizes the answer zone only, and the log's natural height is read off its
  own `scrollHeight` when it overflows (off the wrapper, for one read, when it is already showing
  everything it holds and there is no offset to lose). On top of that both zones remember the offset
  their reader left and are handed it back after every rebuild, measurement and fold/unfold — never
  while the light is locked, and never before the card has opened at its newest content. Zone 3 now
  opens at its top once per card instead of on every repaint, `_needsBottomScroll` is consumed where
  the log really becomes visible (a `scrollTop` into a `display: none` scroller was thrown away), and
  the window repaint of a long log corrects its position in both directions. `npm run check:webview`
  pins the rule and fails against the previous renderer.
- **Releasing the light hands the card to the reader, its fold included.** The automatic fold hid the
  work log the moment a turn ended — including the card somebody had just released the light of in
  order to read it, and for that card switching `spinney.foldWork` off did not bring the log back
  either. The click that releases the light now sets the same mark a click on the log's own header
  sets, so the automatic rule may refresh the header's label but never folds or unfolds that card's
  log again; re-engaging follow is a scrolling gesture and claims nothing. The three manual pages and
  the `spinney.foldWork` setting description say so.
- **A card is re-placed when its own box changes, so it no longer paints over its neighbours.** The
  canvas places every card absolutely from the heights `relayout()` measured, and each re-layout was
  scheduled site by site — every site naming the card it expected to change. A card that grew after a
  pass therefore kept its old box, and the focused card, at `z-index` 3, ended up covering the card
  the reader was looking at; the layout diagnostic had been reporting it all along
  (`OVERLAP area=86240`). One `ResizeObserver` over the cards closes the gap at the source: a card is
  re-placed because its own box changed, whatever changed it, through the same rAF throttle the
  streaming path already used. It ignores the two entries that are not a real growth — the height the
  last pass itself forced on the card (an unguarded observer would re-layout forever) and a height of
  zero — and `followActive` no longer gates its debounced pass on the focused node having children.
  The engine and the geometry rules are untouched: what changed is when they are re-run, and the
  debounced pass now runs during a turn.
- **The status row no longer takes the top off an ideographic glyph.** `#status-text` ellipsizes with
  `overflow: hidden` inside a readout that set `line-height: 1` on a 10px font: a line box shorter
  than the font's own content area leaves negative half-leading, so the ink of "思考中…" rose above
  the box and the clip cut the head off every character. Latin never showed it — `#metrics` beside it
  is digits, and the model line above it already carried `1.35`. That same value is the readout's
  now, so the two read as one block, and every `setStatus` string in zh-Hans is fixed by the one
  number.


## [0.1.0] - 2026-09-22

### Added

- **`Spinney: Reload Chat Webview`** rebuilds the chat tab from the session state when the tab
  shows a stale frame. The conversation and the running turn are untouched.
- **A stalled webview is measured and reported automatically.** No user action is needed.
- Elapsed time on the cards that do work: a background job, a sub-agent run and a tool call each
  show how long they take while they run, and keep the number after they end. The chip ticks in the
  panel itself, so a quiet command still shows a moving number.
- The agent is told how long a call took: an `exec_command` result always leads with `[exit 0 in
  3.4s · cwd D:\repo]` — the same line names the directory the command ran in, so the agent stops
  prefixing every command with a defensive `cd <root> && …` — and a background-terminal notice
  reads `… finished with exit code 0 after 3.4s.`
- A ninth build guard, `npm run check:cwd` (`tools/exec-cwd-acceptance.js`): the working
  directory and path base above, driven through the compiled tools with a stubbed `vscode`,
  so a `cwd` regression fails the package instead of reaching the agent. It derives every
  drive path from the checkout and skips the Windows-only half elsewhere, which is what lets
  the linux CI run the same gate.
- Every line of the diagnostics log ends with a timestamp (` | at=2026-09-21T04:14:48.123Z`),
  and a tool call is bracketed by lines instead of being one closing line: `tool-start` before
  the body, and — for `exec_command` — `exec start`, a 30 s `exec still-running` heartbeat while
  the command holds the turn, `exec end` with the outcome, and `exec kill` with what the kill
  actually achieved. A hang is no longer an undatable hole in the file. The command line itself
  reaches the log masked and clipped (`src/redact.ts`): `--token=…` / `Authorization: …` become
  `***`, and only the first 120 characters are kept.
- `spinney.commandMaxForegroundDuration` (default 300 s = 5 minutes): the longest time anything may
  hold a turn — a foreground command, a `join_background` wait, a `sync` sub-agent batch. A command's
  `timeout` is now its total budget (foreground + background) with no ceiling, and a job that has one
  is logged when it is registered (`bg register … budget=…`) and again when the budget kills it
  (`bg expire …`).
- Four more build guards, all part of `vscode:prepublish`: `npm run check:shell`
  (`tools/shell-argv-acceptance.js` — the arguments a native child really receives under Git
  Bash), `npm run check:kill` (`tools/exec-kill-acceptance.js` — a kill reports its outcome and
  an unconfirmed one is flagged), `npm run check:timeout` (`tools/exec-timeout-acceptance.js` —
  the five-minute foreground, the refusal of a longer timeout without a background mode, and the
  budget that leaves the foreground) and `npm run check:budget`
  (`tools/bg-budget-acceptance.js` — a job killed at its own deadline, an unbudgeted job left
  alone, and the join that is refused rather than held).

### Changed

- A conversation is **frozen on the setup it started with**. The system prompt and the tool
  schemas are rendered once, when a chain starts, and stored with it, so a send never rewrites a
  prefix the provider has already cached: a reload, a settings edit or an extension update no
  longer re-bills the whole context. Changing the model card, the thinking level or the reply
  language does not change what a send uses — the composer marks Send and asks: **Continue with
  current setup** (the pick is discarded, the dropdowns go back) or **Continue with latest
  setup**, which copies the tree into a tree beside the current one, re-materialises its images
  for the new card and leaves the old tree's cache intact. Dismissing the question sends nothing.
- The composer shows both identities when they differ (`Sending with:` / `New setup:`) and offers
  a **new-setup entry** when the harness side moved (the shipped prompt, the workspace AGENTS.md,
  the tool set or the endpoint).
- A session is a **forest**: the trees of one session are drawn side by side, and each is
  interactive.
- `⧉ Continue in a new window` is offered from **90 %** of the model card's context window, on any
  conversational tip, instead of waiting for the provider to refuse the request. It asks which
  setup the new node should start with — a new context is empty, so the latest setup costs nothing
  there.
- Messages are persisted **verbatim** (the 64 KiB per-message clip is gone from the stored copy)
  and the change digest is exact inside them, so what a reload restores is what was sent.
- **One window owns a workspace's sessions.** A second window on the same folder can read them,
  and every change — send, continue, new/delete/rename session, clear — is refused with one
  sentence, with the composer's Send disabled and that sentence as its title.
- Tool results carry the duration in one locale-free format (`420ms`, `3.4s`, `42s`, `3m 12s`,
  `1h 3m`). Any call that took at least a second is marked with `[tool 3.4s]`; the JSON results of
  `spawn_agents`, `spawn_readonly_agents`, `send_agent_message` and `send_readonly_agent_message`
  carry a `durationMs` field instead.
- A command promoted to a background terminal reports how long it ran in the foreground first, and
  `check_background_terminal` / `kill_background` / `join_background` report the elapsed time of the
  job they answer about.
- A sub-agent notice names the duration of the run (`Sub-agent #abc123 finished in 3.4s`), and a
  resumed sub-agent times that run alone, never the total of all its runs.
- The agent is told to keep long work inside the background terminal it can see: the
  `exec_command` description and the system prompt both state that a command must not put itself in
  the background (`&`, `nohup`, `disown`, `Start-Process`), because a process the harness did not
  spawn has no card, no id and no notice, and can outlive a Stop. The prompt also states that every
  command already starts in the harness root, so a `cd … && …` prefix is not needed.
- A `timeout` longer than `spinney.commandMaxForegroundDuration` is **refused before anything
  starts** unless the call asks for a background mode: the agent has to say when it expects long
  work. The default `timeout_behavior` is `"stop"` again, so a command still running at the limit is
  killed; with a background mode it leaves the turn at the limit carrying the rest of its budget as
  the job's deadline, and a background mode that omits `timeout` gives the job no deadline at all.
  The diagnostics kill line gained `reason=`.
- `join_background` refuses to hold a turn longer than that limit — it points the agent at the
  completion notice instead — and `spawn_agents` in `sync` mode, and a resumed sub-agent via
  `send_agent_message`, waits at most the same limit and then returns the ids and delivers every
  summary as one batch notice.
- The reporting surfaces name a budget kill (`… was killed after 30m 0s — its 30m 0s budget ran
  out.`), and `spinney.commandTimeout` / `spinney.commandTimeoutMax` are gone.
- The system prompt and the `exec_command` description name the second half of the
  ownership rule: a command must not hand its work to a long-lived process the harness does not
  own either — an editor addon, a test bridge, a build server. Its children are outside the
  spawned tree, so Stop cannot reach them and their output is never reported (this is the shape a
  customer hit: a test bridge's headless runner outlived its editor for two days).

### Removed

- The in-place system-prompt rewrite and the three "the prompt cache may be missed" warnings:
  there is no silent prefix change left to warn about.
- Image blocks are no longer rewritten at send time (`messagesForCurrentModel`): an image is
  materialised once, when an epoch is created, and a provider-rejected image is repaired in the
  history instead of being hidden on every later request.
- The Memento is a migration source only; a window that cannot take the workspace lock no longer
  falls back to writing it.

### Fixed

- A `cwd` that cannot be used is no longer reported as a missing shell. `exec_command` checks the
  directory **before** it spawns and answers `the working directory "x" → <resolved> does not
  exist / is not a directory. Pass cwd relative to the harness root (…), or omit cwd to run in the
  root.` Previously the spawn failed and Node blamed the shell (`spawn …\bash.exe ENOENT`), which
  taught the agent that the `cwd` argument was broken.
- A Git-Bash style path is understood on Windows: `/d/Repos/x` now means `D:\Repos\x` in every
  tool, instead of being read as a path on the current drive (`D:\d\Repos\x`).
- A Windows command no longer loses its arguments to the shell. Git Bash rewrote anything that
  looked like a POSIX path before a native program saw it: `taskkill /PID 67188 /T /F` arrived as
  `C:/Program Files/Git/PID …` and was rejected with `invalid argument/option`, so killing a stuck
  process silently did not work (and the `//F` escape that used to work no longer did either).
  The shell is now started with `MSYS_NO_PATHCONV=1`, so a native tool receives the argument as
  written.
- A kill that could not be confirmed is no longer reported as a clean kill. `kill`/`killAll` and
  `exec_command`'s timeout and Stop paths wait for the process to really exit (Windows
  `taskkill /PID … /T /F`, then the child's `exit`; POSIX `SIGTERM` and then `SIGKILL`), and an
  outcome other than an exit is flagged: `Killed background terminal 3 after 3.4s, but the process
  tree did not report an exit (command: …).` The state transition stays instantaneous, so Stop and
  the card do not wait for the confirmation.


## [0.0.3] - 2026-09-18

Performance and data-durability release. It comes from a reported slowdown on a machine
running fifteen sub-agents at once, and from a data loss the project had already suffered
once: changing the extension id made every conversation invisible.

**Your session data moves to files on the first start.** The extension no longer keeps the
conversations in one VS Code storage value (17.2 M characters on the reported profile,
re-serialized in full on every write, and keyed by the extension id). It writes one folder
per session and one file per node under a folder that is not named after the extension.
The first start converts what is stored and keeps the previous copy as
`migrated-state-<date>.json`; `Spinney: Export Session Data` and `Spinney: Import Session
Data` move the folder, and `spinney.dataDir` puts it where you want it.

### Added

- `spinney.dataDir`: where the session data folder lives. Empty means a fixed folder in the
  extension storage, which is deliberately not named after the extension id.
- `Spinney: Export Session Data` and `Spinney: Import Session Data`: copy the data folder
  where you choose, and adopt another folder's sessions into this window.
- Sub-agent discovery recover the history of an earlier extension id (a rename, a
  reinstall, another publisher): a session data folder left by another id is adopted on
  start when this one has nothing.
- `search_files` honours `search.exclude`, `files.exclude` and `.gitignore`, skips binary
  files, and says so in its result, so "not found" is never confused with "excluded".
- Diagnostics: every build keeps one log per window in the session data folder
  (`perf-<pid>.log`), rotated at 2 MiB and trimmed to the newest five windows; it holds
  timings, counters and paths, never the conversation. `spinney.diagnostics.log` turns it
  off and `Spinney: Open Diagnostics Log` shows it. `lag blocked` carries what was in
  flight and the heap; `persist-written` reports a write's own cost.

### Changed

- Session content lives in files: one folder per session, one file per node, written
  atomically (a `.bak` generation is kept) and only for the nodes that changed.
- `search_files` runs in the bundled `ripgrep` child process instead of walking the tree on
  the extension host's only thread, with a six-child work budget.
- Transcript dumps are written through an async queue, and a deletion cancels a queued dump.
- The chat view asks for a few sub-agent transcripts at a time and renders a window of a
  long transcript instead of all of it.
- A second window on the same folder keeps its sessions in the storage value rather than
  writing the files another window owns.

### Fixed

- The extension host no longer stalls under fifteen concurrent sub-agents: the reported
  `lag blocked 10302ms` is gone (measured: none over 120 ms).
- `search_files` no longer costs seconds per call: 397 calls took 782.7 s in the report,
  with a worst case of 104 s; a whole-tree search is now about 0.4 s.
- A session write no longer rewrites the whole profile, and no longer serializes every
  conversation to store one change.
- A rename, a reinstall or another publisher no longer makes the history invisible.


## [0.0.2] - 2026-09-16

The first public release. No earlier build was ever shipped, so this entry covers
everything the extension contains — the baseline the project had reached at the
`v0.0.1` tag, and the work done on top of it.

### Added

- Branchable chat tree: click any turn to fork a new branch and keep the old chain.
- File and command tools: `read_file`, `write_file`, `replace_in_file`, `list_dir`,
  `exec_command`, `read_image`.
- Parallel sub-agents.
- Background terminals.
- Vision (image input).
- An optional local HTTP control plane.
- API key storage in VS Code SecretStorage.
- A state migration script for older builds; see the migration section of the README.
- `spinney.replyLanguage` (dropdown, default `auto` = follow the VS Code display
  language, plus the languages VS Code ships display translations for): the language
  the agent replies in, injected as the system prompt's `## Language` line. The
  options are ordered by use — `en`, `zh-Hans`, `zh-Hant` first, the rest after —
  and each is labelled with the exact name the prompt receives (`English`,
  `Simplified Chinese`, `Brazilian Portuguese`, …). Changing
  it mid-conversation warns that the next request may miss the prompt cache, like a
  model or thinking-effort change.
- UI localization: every user-visible string — the chat window (webview), dialogs,
  the sidebar, and the manifest (command titles, setting descriptions) — now
  follows the VS Code display language, and the extension ships Simplified Chinese
  (`zh-Hans`) and Traditional Chinese (`zh-Hant`). One catalog per language
  (`l10n/bundle.l10n.<locale>.json`, keyed by the English source string) serves the
  host and the webview; `package.nls.<locale>.json` serves `package.json`. The files
  are named by the region-invariant tag, while VS Code still looks a catalog up by
  the region tag it reports (`zh-cn` / `zh-tw` for the language packs), so those
  copies are generated at package time (`npm run sync:l10n`) and removed again once
  the `.vsix` is written. English needs no file — the source strings are the English
  catalog — and any other language falls back to it. A new packaging guard
  (`npm run check:l10n`) fails the build when a catalog and the code drift apart — a
  string with no translation, a stale entry, a mismatched `{0}` placeholder, or a
  generated copy that is missing or stale. The **Spinney** output channel prints an
  `[i18n]` line naming the display language it resolved, the catalog it read, and the
  copy VS Code reads for the host strings.
- A conversation that fills the model's context window now continues in a **new
  context window** instead of being compressed. When a turn fails because the provider
  refused the request as too big, that card offers **⧉ Continue in a new window**: the
  new node hangs under the same conversation (joined by a dashed edge, marked with a
  `CTX` badge, titled `Context window 2`), and its first request carries **no ancestor
  history at all** — a harness-written resume message points at the previous window's
  on-disk transcript (`read_file` / `search_transcripts`), quotes the user's last
  request and the last answer verbatim, and lists what was still running. Nothing is
  summarised, so nothing is lost and no extra model call is spent. The provider's
  refusal is the only trigger (the `ctx` readout is a lagging number, never a
  threshold), and a node that is not context-full keeps the ordinary in-place
  ▶ Continue / ↻ Retry. Because a full window can no longer receive results, a rollover
  first stops what that node still owned — its background terminals and its sub-agent
  subtree, behind one modal confirmation — writes the kill notices into that node's own
  history and re-dumps its transcript, which is what the new window is told to read.
- The Model Card Tree page (`Spinney: Open Model Cards`, `spinney.openModelCards`, and
  the gear beside the chat's model dropdown): a second editor tab that draws provider
  nodes as roots with their model cards branching off them — the chat tree's visual
  language, the same vendored layout engine and the same gesture set — with one
  deliberate difference: **the wheel scales**, anchored on the pointer, with or without
  ctrl/cmd (the chat tree pans on a plain wheel), plus drag pan, RMB autoscroll pan and
  fit to view. **The
  selected node's card is the editor**: it expands in place into its own form (no
  side panel), a draft/save/revert model posts the whole desired state at once,
  client-side validation is mirrored by host-side validation (a rejected save writes
  nothing), the per-provider API-key fields are write-only (with a badge saying
  whether a key exists), and the selected card carries a read-only preview of the
  request it would send. One page per window; the tab survives a window reload
  through the webview panel serializer.
- A provider's name is derived from its base URL when a row does not carry one — the
  host's name normally, but the one endpoint this harness ships knowledge about gets its
  product name (`api.deepseek.com` → `DeepSeek`). The name is editable either way.
- Providers (`spinney.providers`): one OpenAI-compatible endpoint each, with a name, a
  base URL and a concurrency cap (`0` = unlimited in flight). Every chat request is
  `POST <baseUrl>/chat/completions`, image uploads go to `POST /files`, and the wallet
  line reads `GET /user/balance`. The API key is not in settings: SecretStorage holds
  one entry per provider (`spinney.apiKey` for the built-in one,
  `spinney.apiKey.<providerId>` for the rest), set from the page or with
  `spinney.setApiKey`, which takes an optional provider id.
- Model cards (`spinney.modelCards`): a wire model name bound to exactly one provider,
  with its own context window, its own concurrency cap, a `vision` flag plus an image
  transport, a free-form list of thinking levels and the default one. A card's `id` is
  a GUID the page generates and never changes, so renaming a card or a provider never
  invalidates a stored session; `oaiModel` is the only field that travels as
  `body.model`.
- Per-card vision transport: `vision.transport` chooses the vendor dialect the image
  bytes travel in — `deepseek` (upload to `POST /files`, then a `{ type: 'file',
  file_id }` part) or `openai` (a `data:` URL in an `image_url` part).
- The **model and thinking level now belong to the node**, not to the session: a turn
  records the card it ran with on the node it creates, a follow-up resolves through the
  node's ancestry (own → nearest ancestor → the tab's seed), and the dropdown shows — and
  changes — that node's own card. Picking a card is a pending choice for the next send on
  the node in view (a checkout forgets it), so continuing an old branch no longer runs on
  whatever model the tab last used, and switching **back** to the card a node already uses
  is a no-op instead of a spurious "model changed, cache will miss" warning. A sub-agent
  inherits its parent node's card. The control plane's `sessions[].model`/`modelName`/
  `effort` report the checked-out node.
- A history's **uploads no longer break a provider switch**: a `{ type: 'file',
  file_id }` block belongs to the provider that issued it, so when the request runs
  on a card whose `vision.transport` is not `deepseek` it is hidden behind a
  placeholder (the same "hide, never remove" rule as a text-only model), and the
  runtime notice says why instead of letting the endpoint answer with a 400. A
  `data:` URL needs no such treatment.
- A **new model card arrives prefilled**: a 1M context window, the four built-in thinking
  levels with `medium` as the default, images off and no concurrency cap — everything
  except its wire model name, which stays the user's to type (so an unnamed card is still
  refused by validation rather than sent to a model nobody chose).
- A **reset button on every resettable property** of the Model Card Tree page (base URL,
  concurrency, context window, vision on/off, image transport, the level list and the
  default level). It restores **that row's factory state** — the built-in rows reset to
  the values they ship with, a row you created resets to a fresh row's — and the page is
  told those values by the host (`defaults` in the snapshot), so there is one copy of
  them. `id`, `name`, `oaiModel` and a card's provider are hand-authored and get no
  button; a button is greyed out while its field already holds the default.
- Built-in rows are **protected from deletion**: the delete button is disabled for the
  built-in provider and for the vendored `deepseek-flash` card, and the host refuses a
  save that drops either of them anyway (`validateBuiltinsSurvive`). Editing and
  renaming them stays allowed.
- Two concurrency gates (`RequestGate`): one per provider and one per card, both FIFO
  and abort-aware, both `0` = unlimited. Chat completions and image uploads take a
  slot; session-title requests and the wallet readout deliberately do not, so a batch
  of auto-titles cannot occupy every slot. A request that had to queue says so in the
  status line, and Stop works on a request that is only waiting for a slot.
- A packaging guard, `npm run check:modeltree` (`tools/check-modeltree.js`): it loads
  `media/modeltree.js` into a stub DOM and replays the page protocol — the `ready`
  handshake, a snapshot drawn as a tree, a failed save that keeps the draft, and an
  add-card → save round trip. It runs in `vscode:prepublish` alongside the others.
- Prompt snippets in the composer: a button beside the input box opens a menu of
  pre-written instruction texts, and choosing one inserts its text into the message —
  it becomes part of your own turn, editable before you send it, and the click itself
  sends nothing. The extension ships two (`Plan`, `Implement Parallel`); your own are
  `spinney.promptSections`, an object keyed by the name shown in the menu. A row whose
  name matches a shipped snippet replaces its text, any other name adds a row, and the
  shipped ones always stay available. Editing the setting repaints the menu in an open
  chat tab, with no reload.
- The **user manual**, shipped inside the package and opened by **`Spinney: Show User Manual`**:
  a reference for the person using the extension — the chat tree and its gestures, sessions and
  tabs, models and providers, sub-agents and background terminals, images, retries, the context
  rollover, a full settings reference, a full command reference, privacy, and troubleshooting. It
  follows the VS Code display language (one page per shipped catalog: English, `zh-Hans`,
  `zh-Hant`, with English as the source and the fallback) and opens as an untitled markdown tab,
  the way `Spinney: Show System Prompt` does. Every page is written in ASD-STE100 Simplified
  Technical English, and the language pages quote the UI through the shipped catalogs, so they
  read the way the window does.
- A packaging guard, `npm run check:docs` (`tools/check-docs.js`): a language that ships a catalog
  but no page, a heading structure that diverged across the translated pages, a command title or
  a `spinney.*` key missing from a reference table, and a `.vscodeignore` pattern that would keep
  the pages out of the `.vsix` all fail the package instead of the reader.
- The wallet readout is a **provider** property now instead of an assumption. A provider
  row carries `balance`, which is one of `none` (no wallet line at all — the default for
  a new row, and the right answer for a local vLLM/llama.cpp endpoint), `deepseek`
  (`GET /user/balance`), `openrouter` (`GET /credits`) or `moonshot`
  (`GET /users/me/balance`), and the Model Cards page's provider form has a select for
  it. A row that omits the field is read with the dialect this harness knows for that
  host — `api.deepseek.com` → `deepseek`, anything else → `none` — because it is
  declared, never probed: no request is spent finding out, and no endpoint is read as if
  it spoke DeepSeek's dialect. The built-in provider still reads DeepSeek's wallet.
- The Model Cards page says when it holds unsaved edits. The editor tab's title carries
  `* Model Cards` while the draft differs from the stored configuration, and a **docked**
  status strip at the very top of the view says the same thing in the display language
  (*No unsaved changes.* while it matches, *You have unsaved changes.* while it does not).
  The strip is never hidden and is one line tall in both states, so the tree below it does
  not move when the first edit lands. Both follow the one flag Save / Revert read, so a
  save, a revert or a fresh snapshot clears them. Closing the tab cannot be vetoed
  (`WebviewPanel` only reports `onDidDispose`), so the mark is on screen while the work is
  unsaved rather than raised on the way out.
- An **approval gate** in the system prompt (`## Approval before work`): the agent
  discusses a request — what changes, where, the trade-offs — and waits for a go-ahead
  before *state-changing* work, while reading and searching during the discussion stay
  free. A clear request is not an approval, and neither is silence or a correction; the
  approval covers the topic rather than every step (so it does not re-ask per file, but it
  does re-confirm before going past what was agreed), and an explicit "just do it" starts
  that topic directly. The gate is main-agent text — a sub-agent has no user to ask, so
  the sub-agent prompt is untouched.

### Changed

- The chat's model dropdown now lists **model cards** (grouped per provider) and the
  thinking-level dropdown is built from the active card's levels; switching a card
  switches its levels with it.
- `spinney.model` now holds a **card id** (the default card) and carries no enum.
- Thinking levels are per card and free-form: each card declares its own `efforts` and
  `defaultEffort`, and a session pick its card does not offer is clamped to that
  card's default. The literal `none` still means "send no `reasoning_effort`" and
  keeps the effort sentence out of the prompt.
- The API key is per provider in SecretStorage; `spinney.setApiKey` /
  `spinney.clearApiKey` take an optional provider id (the palette defaults to the
  built-in provider).
- Transcripts record the card's display name, and the control plane reports
  `sessions[].model` as a card id with a new sibling `modelName`.
- The pre-model-card settings were never released, so there is no migration path:
  this build reads `spinney.providers` + `spinney.modelCards` + `spinney.model` and
  nothing else, and a profile without cards runs on the vendored fallback card.
- `tools/check-models.js` no longer requires the old settings enum; it checks that
  `spinney.model.default` is the fallback card, that `spinney.providers` /
  `spinney.modelCards` exist as object schemas, and that no model id is hardcoded.
  `tools/check-webview.js` feeds the new `config` shape.
- The block that is live right now is always expanded, and it lets go on its own. A
  thinking block receiving deltas, and a tool call between its first delta and its
  result, are expanded whatever `spinney.foldThinking` / `spinney.foldToolCalls` say —
  those two settings describe a block **at rest** again — and they fold back the moment
  the answer's text takes over, the call reports its result, or the turn ends (an
  interrupted call used to stay open, marked `running`, forever). A click on a block's
  header is still the last word: a block you folded or opened by hand is never touched
  by the rule again, and a settings change no longer reaches the block that is live.
- A node that owns unfinished work now offers **Stop** instead of a greyed-out composer.
  While a background terminal or an async sub-agent batch started by that node is still
  running — or its completion notice is already queued for it — the composer's
  bottom-right button is Stop rather than Send (with a tooltip saying so; no banner, and
  the input stays usable exactly as while a turn streams). Pressing it is a **union
  kill**: that node's turn, every background terminal it spawned and every sub-agent it
  is still running are stopped, and **nothing continues the conversation** — each
  suppressed notice is written back into that node's own history (and shown in its card
  as the usual notification block), so it reaches the model with the user's next prompt
  or ▶ Continue. `POST /stop {nodeId}` and `GET /state → sessions[].lockedNodes` expose
  the same rule to the control plane; a card's ✕ still kills one job and *does* tell the
  model. The reason for the node-scoped lock is unchanged: the notice is injected into
  the node that owns the work while a user turn branches off the node it was sent from,
  so sending from there used to run two agents on one conversation line. Only the owner
  is covered — its existing descendant branches stay usable, so a long-lived job (a dev
  server) does not freeze the conversation below it.
- The composer (the checked-out node's input dock) no longer scales. Its controls and
  fonts used to follow the host card's width — `--cs` was `card width / 560`, clamped to
  0.8–1.6, so dragging a card's resize handle (or a wide/narrow window hosting the
  placeholder card) resized the input, buttons and metrics along with it. Every size in
  the pane is now a fixed px value, and the pane ignores the card and panel size
  entirely.
- The settings are grouped in the Settings UI: `contributes.configuration` is now one
  section per topic — **Model & API**, **Chat & Display**, **Tools & Execution**,
  **Sub-agents**, **Sessions & Transcripts**, **Control Plane** — in a logical order
  within each group. The existing keys and their defaults are unchanged; an entry that lived
  in the middle of the old flat list (say `spinney.autoSessionTitles`) simply moved next
  to its neighbours.
- A card's drag handle now sits **outside** the bottom-right corner instead of on top of
  it: a short wire (3px, round-capped, `r=13` bend, two equal 10px arms) 8px clear of
  the card, drawn as an SVG stroke masked over a plain background so the ends and the
  bend are round and the accent on hover is a colour change. It no longer covers the
  composer docked at the bottom of the active card, so the two paddings that existed
  only to keep the meter row clear of it are gone. Two consequences: `.node` no longer
  clips its children (`overflow: visible`), so the two children painting their own
  background round their own corners (`.node-head` at the top, `#composer` at the
  bottom); and the handle is painted below the card (`z-index: -1`), so the part of its
  box that reaches back over the card cannot swallow clicks meant for the Send button.
- The green auto-scroll light (`.scroll-lock-dot`) is a 16px target instead of an 8px
  one: an invisible `::before` pad sits 4px past the dot on every side, so the click
  that toggles follow — and the hover glow that advertises it — reaches twice as far
  while the light itself looks unchanged. The pad belongs to the dot, so the click
  handler, the title and the `locked` state are untouched, and it grows inward, inside
  the 20px strip the scroll container reserves below itself, clear of the scrollbar and
  of the content above it.
- Sub-agent windows and background job cards now fill their grid cell. The sidecar grid
  no longer shares row lines across columns: each column is its own stack, a shorter
  column's free space is spread evenly over its own cards, and every card is stretched
  to its cell — so a sub-agent that spawned sub-agents ends flush with its own sub-grid
  instead of stopping early beside it, and a deep branch costs only its own column
  instead of leaving a dead gap under the cards of a shallower one.
- `README.md` is a summary again. The tool tables, the model-card field lists, and the
  privacy / uninstall detail moved into the manual, which is the one home for user-facing
  reference text; the README keeps the pitch, the install, the first-run steps and the links.
  A detail that lived in two places is the detail that drifts.
- `tools/check-models.js` scans `manual/**` alongside `README.md` and `docs/**`, so the manual
  can only name model ids the catalog has.
- The wallet number belongs to the provider that reported it, and no longer outlives it:
  a `none` provider shows no figure at all, and a refresh that fails now clears the
  number instead of leaving the previous provider's on screen. The readout is still
  never retried, and its tooltip names the provider the number belongs to.
- The API client, its error and its options are no longer named after DeepSeek:
  `src/agent/deepseek.ts` → `src/agent/apiClient.ts`, `DeepSeekClient` → `ApiClient`,
  `DeepSeekError` → `ApiError`, `DeepSeekOptions` → `ClientOptions`. Nothing in it was
  ever DeepSeek-specific — there is one instance per provider and every endpoint it
  talks to is OpenAI-compatible — and its error text no longer claims otherwise.
  Everything that really is DeepSeek keeps the name: the vendored `deepseek-flash`
  card, the built-in provider's base URL, `DEEPSEEK_API_KEY`, and the `deepseek` image
  transport.
- The Model Cards page's banner is localized. An unusable `settings.json` row is reported
  as structured data (a code plus its arguments) and turned into a sentence by the page's
  host, so the banner reads in the display language like the rest of the page. The
  Spinney **output channel** keeps the English wording it has always printed —
  diagnostics are deliberately not translated.

### Removed

- `spinney.thinkingEffort`: each model card declares its own levels and its own
  default.
- The fixed four-level effort enum (`none|low|medium|high`) as a harness-wide
  concept.
- `spinney.model.enum`: the dropdown is built from `spinney.modelCards`.
- `spinney.maxTurns`: the tool loop runs until the model answers in plain text, with no
  cap on tool-call rounds per user message (the "Stopped after N tool rounds (loop
  limit)" rollback went with it).
- `spinney.openChat` and `spinney.focus`, and the sessions view's title-bar action that
  opened the chat tree: the sessions view is a session list rather than a unified tree,
  so a chat tab is opened by clicking a session in the list (`spinney.openSession`)
  only.

### Fixed

- A model request that produces no traffic can no longer hang a turn. The client
  only ever retried on an *error*, and a connection that goes quiet neither errors
  nor ends, so the only thing that used to end it was pressing Stop — the "first
  answer takes forever, Stop + Continue makes it instant" report, which shows up as
  `Thinking…` with the tok/s meter pinned at 0 (typically on the first request after
  the window sat idle, when the pooled keep-alive socket is already half-open). Each
  attempt now runs under three watchdogs: 20 s to the response headers (12 s for the
  first request after a ≥60 s idle gap), 20 s to the first chunk, 60 s of silence
  inside an answer. An abort by a watchdog retries transparently through the existing
  backoff (the abort is what tears the dead socket down, so the retry leaves on a
  fresh connection); after the first chunk a stall stays fatal, so no output is
  duplicated. Stop keeps its meaning: a user abort is never retried. The output
  channel also gained `request-headers pending/slow`, `request-first-chunk`,
  `request-timeout` and `request-stall` lines, so a request that has not produced
  its first byte is now visible *while* it waits.

[0.8.1]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.8.1
[0.8.0]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.8.0
[0.7.3]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.7.3
[0.7.2]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.7.2
[0.7.1]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.7.1
[0.7.0]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.7.0
[0.6.0]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.6.0
[0.5.1]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.5.1
[0.5.0]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.5.0
[0.4.0]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.4.0
[0.3.0]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.3.0
[0.2.0]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.2.0
[0.1.0]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.1.0
[0.0.3]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.0.3
[0.0.2]: https://github.com/Delsin-Yu/Spinney/releases/tag/v0.0.2
