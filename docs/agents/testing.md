# Testing convention

There is no unit-test suite: behaviour is verified against a **live** window. Two layers
exist — the manual F5 flow below, and `tools/harness-test.mjs`, a control-plane acceptance
harness (dev tooling, never shipped) that drives the running extension over HTTP and asserts
host behaviour: `node tools/harness-test.mjs <suite...|all>` (suites `health`, `sessions`,
`concurrency`, `navigation`, `background`, `signals`, `branch`, `hop`, `selftest`; see
`multi-session.md` §5.1). Manual F5 checks still cover what the harness cannot see — the F5
flow exercises read/write/exec against a scratch file (keep it in `.spinney/`, which is
gitignored, so a leftover is harmless). Before a release, confirm `npm run compile` is clean and
`build-deploy.ps1` succeeds. CI (`.github/workflows/ci.yml`) runs the release gate itself —
`npm run vscode:prepublish` — on a push to `main`, on a `v*` tag, on a pull request and on
demand, so a red workflow and a red gate are the same thing instead of two lists that drift.

Twenty-one build-time guards are the exception (`check:image` runs the `check:png` /
`check:resample` / `check:jpeg` scripts with it), all run by `vscode:prepublish` so a
regression fails *packaging* instead of the user's session:

- `npm run check:models` (`tools/check-models.js`) — the model configuration:
  `spinney.model.default` must be the fallback card, `spinney.providers` and
  `spinney.modelCards` must exist as object schemas, `spinney.model` must **not**
  carry an `enum` (the cards are the list), `src/**` and `media/**/*.js` may not name
  a model id, and README/docs may only name catalog ids. See
  `invariants/model-cards.md`.
- `npm run check:webview` (`tools/check-webview.js`) — the chat webview script:
  `media/main.js` is neither compiled nor linted, so it loads the script into an
  in-memory DOM (no browser, no VS Code), dispatches a sample per message shape in
  `TURN_MESSAGES` — a **superset** of the types `ChatViewProvider.post()` sends
  (it still replays the retired `background` shape alongside the live
  `backgrounds`) — and asserts that no handler throws *and* that the UI follows
  (effort dropdown, model list, image affordances, context readout). It exists
  because a stale identifier inside a message handler throws
  silently in the real webview — the UI just keeps its previous values, which is
  how the Thinking-effort dropdown once stuck on "none" after the chat-side model
  panel was deleted while the `config` handler still called into it. Its last step
  is **deferred** (a timer) and checks that the webview's perf probes still report:
  a traced repaint (`reset` carrying `traceId`) must come back as a `perfDiag`
  `paint` report, which is the only way to see a silently dead probe without a live
  host — see `invariants/streaming-perf.md`.
- `npm run check:modeltree` (`tools/check-modeltree.js`) — the Model Card Tree page:
  `media/modeltree.js` is neither compiled nor linted, so this loads it into an
  in-memory DOM (plus the vendored layout engine the HTML shell loads before it) and
  replays the frozen page protocol — the one `ready` at boot, the ids the script
  fetches checked against the ones the shell declares, a `modelTree` snapshot drawn as
  one card per provider/card with the engine's coordinates and one connector per model
  card, **the connector layer's viewport** (`#mt-canvas` and the `<svg>` carrying the
  same positive size, one `<path>` per card that has a provider, each one starting on
  its provider's bottom edge and ending on its card's top edge), **the selected card
  being the form** (every field, the read-only id and the request preview inside that
  card, none of them in an unselected one), a keystroke that flips Save on without
  moving or rebuilding anything while the posted payload carries the edit, an effort
  level that re-measures the card taller and back (the two-pass layout), a failed save
  that keeps the dirty draft and shows the host's reason, a full add-card → save round
  trip (a locally generated v4 UUID, trimmed fields, neither `hasKey` nor `isBuiltin`),
  an invalid draft blocked client-side, a card moved to another provider re-parenting
  (its connector follows it), **the gestures** (`zoomAt` keeping the point under the
  cursor fixed and stopping at the 0.4 / 1.5 bounds, a drag that pans without
  selecting, one automatic fit on the first snapshot and never again, the RMB
  autoscroll starting and stopping), and a fresh snapshot rebuilding the tree. It
  answers one question — "does the page still understand the host, and is anything it
  draws actually drawn?" — with no browser and no VS Code. `node tools/check-modeltree.js`
  runs it directly; an explicit path checks the checker itself. The protocol it pins
  lives in `src/chat/ModelPanel.ts`: if the host really changed, update
  `media/modeltree.js` and this checker together.
- `npm run check:signals` (`tools/check-signal-persist.js`) — the completion-signal
  persistence contract (the completion-signal plan, §0.1 / D1): a
  `kind:'bg'` background-terminal card must survive a restart with its `delivered`
  flag and terminal snapshot (`bgTaskId` / `bgExitCode` / `bgElapsedMs` /
  `bgOutputTail`), a card that was mid-flight when the host went away must stop
  claiming to run, and both sidecar kinds (`agent` / `bg`) must stay out of the API
  path (`pathMessages`) and the checkout chain (`leafOf`). It round-trips a fixture
  through `migrateState` — the exact load path `loadSessions` uses — so it needs
  `out/` and therefore runs after `compile` in `vscode:prepublish`.
- `npm run check:l10n` (`tools/check-l10n.js`) — the UI catalogs: it extracts every
  translatable key from the code (`vscode.l10n.t('<literal>'` in `src/**`,
  `tr('<literal>'` in `media/*.js`, `%key%` in `package.json`) and fails when a
  shipped catalog is missing one (the window would silently stay English), keeps a
  stale one (a reworded string), or disagrees on `{0}` placeholders; it also checks
  that `package.nls.<locale>.json` mirrors `package.nls.json` and that every
  `%key%` resolves. It depends on the extractor's shape, which is why a
  translatable message has to be a single literal — see
  `invariants/i18n.md`.
- `npm run check:rollover` (`tools/check-context-rollover.js`) — the context-rollover
  contract (`invariants/context-rollover.md`): a window break cuts the **API** prefix and
  nothing else, so the sent history must start at the branch's context base
  (`contextBaseId` equal to the node's own id) while `pathIds` — the cards, the
  transcript meta — keeps the full chain, a descendant inherits the base, a marker naming
  a foreign or missing node must be a *provable* no-op (the self-equality read-time
  validation, which is why there is no repair pass), each window's own turn sends only
  its harness message, and `parseContextLengthError` must read the provider's 400 (the
  real sentence's two numbers, casing and whitespace tolerated, plus reworded fallbacks)
  while an ordinary failure never becomes a trigger. Both rules are invisible until a
  real window fills up — a wrong cut silently sends the entire dead history, or nothing
  at all — so they are pinned here. Like `check:signals` it is pure node against `out/`,
  and therefore also runs after `compile` in `vscode:prepublish`.
- `npm run check:compaction` (`tools/check-compaction.js`) — the **handoff** of a context
  window (`invariants/context-rollover.md` §6a, `invariants/compress-node.md`), in both
  deliveries. It drives the compiled `out/agent/compaction.js` and pins the rules that are
  invisible until a real, enormous window runs them: the source is **one window** (the
  context base down to the node — harness notices are not user requests, so they are not
  counted), the first user message is kept **verbatim** while every user message is clipped
  to 500 chars with the count in the header, only the last 8 assistant texts are kept, a
  tool call reads `name -> brief -> first line of the result` with a 200-char result line
  (and its second line never leaks in), a window over **60,000 chars** keeps its head and
  its tail, drops the middle and announces the clip with a character count, a window that
  already starts from a handoff is marked as one (and the plain pointer title is not), the
  **eight** sections of the paper with **seven** required (tolerant of heading level and
  casing, prose rejected), the decision (`empty` / `invalid` / usable — and a non-string
  answer never throws), the compression instruction (the facts, then the fixed ask
  verbatim, a missing transcript degrading instead of pointing at nothing), the pointer text
  (the original task and the changed files included; the compressed shape claiming no
  refusal), `editedFilesFromItems` (only the writing tools, in order, no duplicates), the
  `outcome=summary` / `outcome=fallback:<reason>` spelling of the diagnostics line, and that
  the retired one-shot summariser's exports (`buildCompactionRequest`,
  `buildCompactionRetryMessages`, `COMPACTION_TIMEOUT_MS`) are **gone** from the module.
  Pure node against `out/`, so like `check:signals` it runs after `compile` in
  `vscode:prepublish` (`npm run check:compaction`). What it can **not** see: the compression
  **turn** — the settle wait, the outcome table and the handoff stored on the card live in
  `SessionRuntime.compressHandoff` / `finishHandoff`, which
  `tools/rollover-acceptance.js` drives against a real runtime.
- `npm run check:continue` (`tools/check-continue.js`, 86 checks) — the **transparent
  re-issue / resume contract** (`invariants/api-retries.md`): the half of a failed turn that
  used to be narrated to the model. It stubs `vscode` and drives the compiled `Agent` against
  a scripted client, and pins: the ladder's own decision (`shouldReissueTransparently`, every
  status class, both ceilings, and that it is pure), a request that streamed nothing being
  re-issued **byte-identically**, a request that had streamed leaving exactly **one**
  assistant checkpoint (never `tool_calls`, and `reasoning_content` kept whenever there was
  reasoning — thinking mode refuses a content-only message), no user message or failure text
  anywhere on those paths, the ladder stopping after `TRANSPARENT_ATTEMPTS` and surfacing the
  ordinary `error`, a **completed tool round surviving** both an error and a Stop while the
  incomplete tail goes, a Stop during the ladder taking the `interrupted` path instead, and
  `Agent.resumeTurn()` speaking only the stranded-tool fact line. Its last section is the
  source scan: `CONTINUE_MESSAGE` / `buildFailureContinue` must not exist anywhere in
  `src/` — the two messages whose wording made a resume read as a restart. Needs `out/`
  (`npm run compile` first) and is pure node, so like `check:signals` it runs after
  `compile` in `vscode:prepublish`.
- `npm run check:unicode` (`tools/check-unicode.js`) — text that stays **well-formed**, the
  one failure nothing local can see and the provider's reader rejects outright: `clipText` /
  `sliceText` must never return an unpaired UTF-16 surrogate for **any** cut position (a
  valid emoji pair straddling the boundary included) and never differ from a naive
  `s.slice(0, n) + '…'` except where that cut would have split a pair; `tailText`, the mirror
  cut at the **head** (a background terminal's output tail), has its own assertion group —
  a pair straddling that cut is dropped whole, so the kept text never begins on a low half;
  `wellFormed` turns a lone leading surrogate, a lone trailing one and a reversed pair into
  U+FFFD while a valid pair survives byte-for-byte; `wellFormedDeep` fixes a whole
  message-shaped tree (content parts and `tool_calls[].function.arguments`) without mutating
  its input; in that same group sits the regression that matters — `JSON.stringify` of a
  sanitised value carries **no** unpaired-surrogate escape, the exact shape serde_json
  rejects (`unexpected end of hex escape`) — an HTTP 400 that kills the whole request, the
  2026-09-24 incident, where one clipped `📎` in a `search_transcripts` hit turned every
  later request of that turn into a failure. Its **last** step is the source scan:
  `src/**/*.ts` for a reintroduced clip, in **four** shapes, each read with the ellipsis
  written either literally (`…`) or as the escape `\u2026` (both spellings are in the tree —
  `src/tools/webBackends.ts` writes the escape — and an escaped ellipsis splits a pair just
  as well): the two **head** shapes (`.slice(…) + '…'`, a `slice` interpolated into `…` —
  remedy `clipText` / `sliceText`) and the two **tail** shapes (`'…' + value.slice(-n)`,
  `` `…${value.slice(-n)}` ``, the same failure with the halves swapped, so the lone half is a
  **low** surrogate — remedy `tailText`). A hit fails the build with `file:line`, pointing at
  `src/text.ts`.
  Pure node against the compiled `out/text.js` — the helper, never the source — so like
  `check:signals` it needs `compile` first and runs after it in `vscode:prepublish`. What it
  can **not** see: a value that reaches the wire without one of these helpers; the clip is
  only half the contract, the `wellFormedDeep` call at the request boundary
  (`src/agent/apiClient.ts`) the other, and a missing call site leaves no `slice` behind for
  the source scan to find.
- `npm run check:neterror` (`tools/check-neterror.js`) — the **failed-request describer**
  (`src/agent/netError.ts`, the module the 2026-09-30 incident produced: 39 retries across two
  endpoints, every one reading `Network error calling the API: fetch failed` at 2–7 ms, with
  the one field that named the broken layer discarded on the way to the log and the chat
  bubble). It drives the compiled `out/agent/netError.js` and pins: the message stays first
  and unaltered, while a layer that says nothing new (`fetch failed` itself, a message that
  only repeats its own code, a cause that repeats the message) is never said twice; the **host
  phrase is added only when the message does not name the address, and never twice**, with the
  port — which a driver reports as a **number** — travelling with it
  (`UND_ERR_CONNECT_TIMEOUT · Connect Timeout Error · api.example.com:443`); the cause tree is
  **walked** rather than assumed (an undici failure nests an `AggregateError` whose `errors`
  array holds one entry per address tried, a TLS or DNS failure may be one level shallower),
  depth-bounded and cycle-safe, so a self-referential `cause` returns instead of hanging the
  host's only thread; and every line goes through `clipText`, so a 5000-character provider
  sentence cannot flood a bubble and no clip can leave an unpaired surrogate in it
  (`check:unicode`'s subject). Its last step is a **source-level** read: `src/agent/netError.ts`
  imports nothing but `../text`, which is what lets `tools/webFetch.ts` import it while
  `src/agent/*` imports `src/tools/*`, without the two directories having to import each other.
  Pure node against the compiled module, so like `check:signals` it needs `compile` first. What
  it can **not** see: a call site that keeps its own `err instanceof Error ? err.message :
  String(err)` instead of calling the describer — this guard pins the describer, not its use.
- `npm run check:grid` (`tools/check-tree-grid.js`) — the Chat Tree's sidecar lattice
  (`media/tree.js` plus the vendored tidy-tree engine into node with `vm`, no DOM and no
  VS Code): over ~18 topologies (flat 1..9, nesting two and three levels deep, a card
  taller than its own sub-grid, mixed `agent` / `bg`, plus the real session
  `mu2zn79jlv7b23` as a golden case) it asserts the per-column sums — each column its
  own stack of cells, ending where its last cell ends (the columns are no longer forced
  flush, and no free space is spread over a column's cards) — the packing knob (every
  column holds ≤ `agentMaxRows` = 3 cells, the packing greedy: a cell opens a
  column only because the previous one was full), the depth bands (a node's own
  sub-windows first, and a window's own windows directly right of its own column, so the
  block stays bounded and does not grow with what a window holds), the monitor cards
  (`agentMonitorH` = 200px, only the
  focused node — `id === treeActiveId` — rendered as a full expanded card),
  **no** forced height (no `stretch` map, every card rendered at the height it measured),
  no overlapping card rectangles inside the parent's reserved block (`col` / `row` follow
  the child order and the row cap, not a fixed row count), card-free `busX` / `chanX` /
  `corrY` corridors, and a one-pass fixpoint for every reachable shape.
  It also pins `media/main.js`'s half of the contract — `relayout()` measures `offsetHeight`,
  passes the knobs, and writes no inline height or max-height for layout. Drift in
  any of the `media/tree.js` invariants just named — the per-column stacks, the depth bands,
  the monitor cards, the corridors — fails packaging here instead of shipping.
- `npm run check:docs` (`tools/check-docs.js`) — the **shipped user manual**
  (`manual/**`, one page per catalog language, English first) against the manifest: a
  language that ships a catalog but no page (the set comes from
  `l10n/bundle.l10n.<tag>.json`, minus the reported-tag aliases `sync:l10n` writes, and
  the tag pair is read from `out/languageTags.js`, so this one runs after `compile`),
  a heading level sequence that diverged across the translated pages, a command title
  or a `spinney.*` setting key missing from a page (the titles are the localized
  `package.nls*.json` values, which is what the palette shows), and a `.vscodeignore`
  pattern that would keep a page out of the `.vsix` — the ignore file is evaluated the
  way `vsce` reads it (last match wins, `!` re-includes, a slash-free pattern matches
  the base name). `node tools/check-docs.js <dir>` points it at another manual folder,
  which is how to prove it still catches what it is for. See
  `docs/agents/user-manual.md`.
- `npm run check:cwd` (`tools/exec-cwd-acceptance.js`) — the **working directory and
  path base** (`docs/agents/tools.md`), and the first of the four acceptance drivers
  that make up the gate (with `check:shell` / `check:kill` / `check:exec` below, which
  drive the same compiled tools): the contract lives in the *compiled* tools, so
  it stubs `vscode` (a
  `Module._load` hook), drives `ToolRegistry.execute` against a real shell, and
  asserts that `resolvePath` maps the Git-Bash form `/d/Repos/x` onto `D:\Repos\x` on
  Windows while leaving it alone elsewhere (on POSIX `/d` is a directory, not a
  drive), that a command starts in the harness root and **names that directory in the
  first line** of its result, that a `cwd` it cannot use answers `does not exist` /
  `is not a directory` with the resolved path and the harness root instead of Node's
  `spawn <shell> ENOENT` — that message read as "the shell is missing" and is why the
  model took to prefixing every command with a defensive `cd <dir> && …` — and that
  `read_file` reaches the file the `/d/...` form means rather than `D:\d\…`. It also
  reads the `exec_command` schema, because the two rules stated there (use `cwd`,
  never background the command inside the shell) are the only copy a sub-agent ever
  sees, and it is read for those schemas only — the command's runtime contract is
  `check:exec`'s subject. Portable by construction: every drive path is derived from the checkout and
  the Windows-only half is skipped elsewhere, so the linux CI runs the same gate.
- `npm run check:shell` (`tools/shell-argv-acceptance.js`) — the argv a **native**
  child actually receives under the shell we spawn. It exists because of one incident:
  the model ran `taskkill /PID 67188 /T /F` through `exec_command` (Git Bash on
  Windows), MSYS had rewritten `/PID` into `C:/Program Files/Git/PID`, taskkill
  answered `invalid argument/option`, and three stuck Godot processes were never
  killed. None of that is visible in the tool's own source — only the argv a native
  program sees shows it — so the script drives the *compiled* shell selection
  (`out/tools/shell.js`) the way `spawnShellCommand` does (`shell.file` +
  `shell.buildArgs(cmd)` + `env: shell.env`) and makes the child print its own argv as
  JSON. It asserts that no probe argument carries a Git/MSYS installation prefix, that
  `/PID` arrives verbatim (the exact regression), and that `MSYS_NO_PATHCONV` is `'1'`
  on Windows and absent off it (the switch means nothing to a POSIX bash, so it must
  not leak there); it also *prints* what `//F` and `//IM` arrive as, which is a
  measurement rather than an assertion, because those two spellings are the MSYS
  double-slash escape and their fate depends on a rule we do not own. Needs `out/`
  (`npm run compile` first), and the Windows half is skipped on POSIX, so the linux CI
  runs the same gate. Part of `vscode:prepublish`.
- `npm run check:kill` (`tools/exec-kill-acceptance.js`) — the **kill-confirmation
  contract**. A kill used to be fire-and-forget: the old shape returned as soon as the
  signal had been *sent* (or `taskkill` had run, which only says taskkill ran), so Stop,
  the terminal card and the tool result all claimed a clean ending while the process
  tree could still be alive — the user's "commands do not end properly". It stubs
  `vscode` and drives the compiled `out/tools/background.js` for real, pinning four
  facts that were previously unobservable: `handle.kill()` resolves `'exited'` for a
  long-running command **and does so comfortably before the child would have ended on
  its own** (an 8 s command killed in well under 2 s — the outcome is a measurement,
  not a restatement of the intent), a second kill on the same handle is safe, an
  already-finished command resolves `'exited'` too (the "already gone" path that keeps
  a Stop from hanging on the OS), and every observed outcome is a member of
  `{'exited','no-exit','no-pid'}` (the type is the contract, so a kill that answers
  anything else, or never answers, fails here — every await is bounded, because a kill
  that never answers is a failure and not a hang). It also holds
  `BackgroundRegistry.kill` to its **synchronous** transition (the task reads as
  finished immediately, so Stop and the card stay instant) with the confirmation fired
  detached: an unconfirmed kill sets `killUnconfirmed` and writes one
  `bg kill id=… pid=… outcome=… ms=…` diagnostics line, a confirmed one stays quiet.
  Needs `out/` and is portable — the POSIX and Windows halves exercise the same public
  API. Part of `vscode:prepublish`.
- `npm run check:exec` (`tools/exec-runtime-acceptance.js`, **110 checks**) — the
  **command runtime** contract, which is what replaced the old timeout pair and the
  background-budget guard: there is **no per-call timeout and no deadline**, only
  `run_type`. It stubs `vscode` and the settings **keyed by name**
  (`execForegroundSeconds` → 1, `subAgentSyncSeconds` → 4), drives the compiled
  `execCommand.js` over a recording fake hub for the call side and the real
  `BackgroundRegistry` over a fake `BackgroundAccess` for the three management tools, and
  pins, in order: (1) `run_type` omitted is `foreground` — a fast command is an ordinary
  `[exit 0 in …]` result with nothing registered, and the shipped default slice is 30 s
  while the value is read from the setting (never hard-coded); (2) the **removed
  arguments**: `timeout` and `timeout_behavior` are answered, *as the model reads it
  through `ToolRegistry.execute`*, with exactly `Error: timeout_behavior was removed;
  pass run_type "foreground" | "background" | "detached". There is no per-call timeout any
  more. Nothing was started.` before anything is spawned — and a call without the required
  `title` answers the registry's `missing required argument "title"` sentence and starts
  nothing; (3) the **promotion**: a
  foreground command still running after the 1 s slice is `[command moved to background:
  id …]`, registered exactly once under the owner of the turn, **not killed** (the
  process is still alive afterwards), and the block names the slice, no budget, the status
  read, the wait tool, the kill tool and "do not poll"; (4) the three run types:
  `background` registers a node job and returns at once, `detached` registers a detached
  job (locks no node, no notice, no deadline) and says so, and an old behavior name in
  `run_type` is refused naming the three values; (5) **no job has a deadline** — the
  compiled module exports no `remainingBudgetMs`, a registered task carries no `timeoutMs`
  / `deadlineAt`, the registry keeps no budget timer, the `bg register` line names
  `detached=` and no budget, no `bg expire` line exists, and a job is still `running` two
  slices later; (6) `wait_for_command` returns the moment the command ends (the notice is
  suppressed) and, when the wait runs out, answers a **normal result** (never `Error:`)
  saying it is still running, that `check_command` is a status read, that the wait may be
  called again and that `kill_command` plus a quieter command is the other way out — with
  `notifyAgent` restored; (7) the **abort path** — a Stop during the wait answers
  `[command wait was interrupted]`, restores the notice and leaves the command running;
  (8) `check_command` is a status read (twice, the same answer, with the guidance line;
  a detached job says it never notifies), a wait on a detached job times out as a normal
  result whose text says no notice will arrive and keeps the job silent, and
  `kill_command` ends the tree (the job reads `finished`, `killReason: 'stop'`, the notice
  suppressed, a second kill answers "not running", and a later wait returns at once); (9)
  the schemas: `exec_command` takes exactly `command` / `cwd` / `run_type` / `title` (no
  `timeout`, no `timeout_behavior`), `command` and `title` are required, `title` is the one
  registry schema that carries a title (its description says it is required and names the
  folded step row), the description states the one-line-title rule and keeps the two
  rules a sub-agent reads (never background the command yourself, use `cwd` instead of a
  `cd <dir> && …` prefix) and the
  shell-is-not-a-search clause, states that there is no per-call timeout and that a model
  must never sleep/poll, names all three management tools and
  `spinney.execForegroundSeconds`, names no deleted setting and no old value name; and
  (10) the source halves: `subAgentTools` puts `exec_command` and the three management
  tools in the **writable** list (and the read-only branch blocks and hides that same
  list), the sync wait reads `spinney.subAgentSyncSeconds` and never the deleted ceiling,
  and the prompt says *never sleep to wait for a command*, names `wait_for_command` /
  `check_command` / `spinney.execForegroundSeconds`, keeps the ownership rule and contains
  no removed argument or setting. Needs `out/` (`npm run compile` first) and is portable by
  construction: every "slow" command is `process.execPath -e …`, so it needs no `sleep`, no
  shell builtin and no PATH lookup, and the whole guard runs in about ten seconds. Part of
  `vscode:prepublish`.

All four of those need `out/` (`npm run compile` first), for the same reason
`check:signals` does — they drive compiled tools — and they are wired into
`vscode:prepublish` immediately **after `check:cwd`**, whose subject they continue
(`check:cwd` is the working directory and path base, `check:shell` the argv the shell
hands on, `check:kill` the end of a command, `check:exec` what a command *is* while it
runs: the three run types, the promotion, and the tools that read the id).
- `npm run check:dock` (`tools/dock-acceptance.js`, **33 checks**) — the **window-global
  dock's membership** and the **`read_image` answer**, the two `ChatViewProvider` methods
  the webview depends on and no other guard reached. Both read only `this`
  (`globalBackgroundJobs` reads `sessions`, `backgroundHub` and `bgDismissed`), so the
  fixture is a plain object passed to the prototype method: no window, no panel, no
  provider. It pins, in order: a live task with `detached: true` is listed and one with
  `detached: false` is not (a node job lives on its card, never here); a `kind:'bg'`
  record carrying `bgDetached` with no live task **is** listed (the hub is in-memory, so
  the record is what a reload has) and one without the flag is not; a live job whose card
  is gone keeps its row with `cardNodeId: null`; the same numeric id in two sessions is
  two jobs (a task id is session-local); a dismissed `(sessionId, taskId)` is not listed;
  and after a registration clears that stale dismissal the same id is listed again — the
  bug this guard exists for, where a job that reused a dismissed id was dropped for good,
  because dismissals persist while the minting counter restarts at 1 after every reload.
  It then drives a real `SessionRuntime` + `BackgroundHub` with the provider's own hook,
  so the **kill path** is a measurement and not a reading: `rt.stop` (the union kill), a
  natural exit and the window's teardown (`rt.dispose()`, which disposes the runtime
  *before* it kills the jobs — the reason the flag is written at registration, not only
  on the terminal path) all leave `bgDetached` on the record, and the dock draws the same
  row when the hub is empty; a node job goes through the same endings without entering
  the dock. Its last section is the `imageUrl` answer (`answerImageUrl`): the data URL,
  the file's own mtime (the viewer compares it with the call's end), the 4 MiB cap, a
  directory, an empty path and a missing file each answering a reason instead of
  throwing. What it cannot see is the webview's half — the rows, the `rect` clip, the
  "the file changed after this call" note — which `check:webview` pins one layer up, with
  the real clip and the real pixels left to the eye. Needs `out/`.
- `npm run check:search` (`tools/search-files-acceptance.js`) — `search_files` end to end:
  the vendored-ripgrep probe order, `search.exclude`/`files.exclude` only inside the
  workspace, the always-pruned `SKIP_DIRS`, the 8 MB per-file cap, the cap note, the
  `Error:` strings, and the one hard time budget (a walk run with a 1-second
  `spinney.searchTimeoutSeconds` must answer the timeout sentence with no hits and no
  count). The long version of what it asserts is its own paragraph above
  ("`tools/search-files-acceptance.js` is the **fifth** windowless acceptance run"). Needs
  `out/`.
- `npm run check:websearch` (`tools/websearch-acceptance.js`) — the keyless
  web-search backends, replayed from the committed response bodies under
  `tools/fixtures/web-backends/`, so a backend that changes its markup or its
  captcha wall fails packaging instead of quietly returning nothing to the user.
  See `docs/agents/web-search.md`.
- `npm run check:png` (`tools/check-png.js`) — the PNG codec (`src/agent/pngCodec.ts`):
  a decode → encode **round trip**, colour types 0 / 2 / 3 / 4 / 6, filters 0–4, and
  adaptive re-filtering on encode (RGBA in, RGBA out). Needs `out/` (`npm run compile`
  first), like the three beside it.
- `npm run check:resample` (`tools/check-resample.js`) — `cropResample`
  (`src/agent/imageResample.ts`): an **area-average** downscale (nearest-neighbour
  thinning is the bug this pins — it invents aliasing the model then reports as image
  content), **no** upscale (a crop already inside the target comes back as it is), the
  crop `rect` itself, and the `scale` it reports. Needs `out/` (`npm run compile` first).
- `npm run check:image` (`tools/check-image.js`, and `check:png` + `check:resample` +
  `check:jpeg` run with it — `check:image` is the aggregate `npm run` entry, `check:jpeg`
  the JPEG half alone) — the transform itself (`src/agent/imageTransform.ts`):
  bytes-in / bytes-out, `changed: false` for an unsupported variant (GIF, WebP, an
  interlaced or 16-bit PNG, a damaged file), `rect` clamping through `normalizeRect`,
  `readImageSize` — and the **PIL-oracle rule**: its fixtures are produced by an
  **independent** tool (Python PIL) and the guard compares **pixels** against that tool's
  committed expectation, it does not merely round-trip, because a pure-JS encoder and
  decoder pair can share a bug and certify itself — exactly what
  `docs/agents/plans/image-budget.md` §6 says this must not do. It needs `out/`
  (`npm run compile` first), because it drives the compiled modules, and `check:image` is
  the one wired into `vscode:prepublish` by the integration slice.
- `npm run check:jpeg` (`tools/check-jpeg.js`) — the JPEG decoder (`src/agent/jpegDecode.ts`,
  with `jpegEntropy.ts` / `jpegReconstruct.ts` behind its seam) against the **same PIL
  oracle** (baseline sequential only): the expected pixels are committed beside each
  fixture, so PIL is not needed at guard time. Needs `out/` (`npm run compile` first).
- `tools/substream-acceptance.js` (dev-only) — **a sub-agent's stream is coalesced**. The
  sub-agent event path used to post one `delta` per provider delta while a main turn's stream
  was coalesced to ~12 messages a second, so three parallel sub-agents pushed 200–490 messages
  a second into one webview, saturated its renderer (`webview-stream-stats msg=4259
  handle=11242 ms=11941 backlog=2585/3212/3277`, cards of 9–10 k elements at 40 ms a delta)
  and froze the window. The script stubs `vscode`, drives the real
  `SessionRuntime.handleSubAgentEvent`, and pins: 100 deltas inside one 50 ms window produce
  **one** `delta` carrying all 100 characters and **one** assistant item; text and reasoning in
  one window produce two messages with the text first; a `toolStart` and a `usage` each settle
  the buffer first, so their message and their item land last; `done` / `interrupted` / `error`
  flush the tail without waiting for the timer and then drop the buffer; two sub-agents never
  share one. Needs `out/` (`npm run compile` first).

`tools/exec-cwd-acceptance.js` and the three scripts listed after it above
(`shell-argv-acceptance.js` / `exec-kill-acceptance.js` / `exec-runtime-acceptance.js`)
are the four windowless acceptance runs that *are* guards.
The rest — `tools/rollover-acceptance.js` first — need neither a window nor a provider and are
dev-only, **not** in `vscode:prepublish`. The guards that only
reach pure modules cannot see the risky half of a context rollover, which lives in
`SessionRuntime`: it stubs the `vscode` module (a `Module._load`
hook) plus an offline client and drives `startPointerHandoff()` and the send below it for
real. What it pins: the compression card carries the pointer handoff and starts **no turn**,
the card owns the view focus and wears `handoffReady`, a send below it opens the window whose
first request is `[system, handoff, user]` with no ancestor message in it, the old node's
background terminal is killed while another node's job is left alone, the kill notice lands in
that node's history *and* in its re-dumped transcript, the handoff carries the user's last
request and the last answer verbatim **and** names and counts the killed background terminal,
and the window is numbered per branch (a second send below one card gets the next number).
It drives the **compression card** (P -> C) too, with a scripted assistant
turn: C's first request is `[compression envelope, harness instruction]`, carries no ancestor
or sibling message and advertises exactly the four read-only tools, C freezes an envelope of
`kind: compress`, and the click opens nothing — C stores the handoff and `handoffSummary`, and
the window it later produces is a `resume` node whose system message is **P's** bytes (never
C's), whose first message is the card's handoff and whose second is the composer's text. A
Stop on C, or an empty answer, writes no handoff (so a send is refused and no window is
opened), a missing section stores the handoff anyway with a notice on the card,
`continueFrom(C)` is refused once the handoff exists, and `branchDeletionBlocked` allows both
the compression card and the window it produced while the card's window numbers only go up.
`node tools/rollover-acceptance.js` after
`npm run compile` (its checkout defaults to its own `out/`); it reads a few private fields, so
a refactor may break the script while the product stays fine.

`tools/modeltree-acceptance.js` is the second of the four, the same shape for the
Model Card Tree page's host half — dev-only, **not** in `vscode:prepublish`, no
window and no provider. It stubs the `vscode` module and drives
`ModelTreeController` for real: a `ready` produces exactly one snapshot, an
**invalid** save writes nothing at all and answers with the
reasons, a valid save writes the two settings at Global scope, stores or clears the
per-provider keys and calls back once, and the SecretStorage naming rule holds
(`spinney.apiKey` for the built-in provider, `spinney.apiKey.<id>` for the rest).
`node tools/modeltree-acceptance.js` after `npm run compile`; it reads a few private
fields, so a refactor may break the script while the product stays fine. It is the
complement of `check:modeltree` — that one is the page, this one is the host.

`tools/model-switch-acceptance.js` is the third windowless acceptance run, for the
**per-node model selection**. It stubs `vscode`, runs a real `SessionRuntime` against a
catalog of three cards (two dialects on two providers) and an offline client that records
every request, then asserts what would go on the wire: a follow-up from a node runs on
**that node's** card and the new node records it; a node with no card inherits the nearest
ancestor's; a dropdown pick is pending until its send, is consumed by it, and is forgotten
on a checkout; picking the card the node already uses emits **no** "Model changed" notice;
another branch is never retargeted by a pick made elsewhere; a level is clamped by the
node's own card; and a history's DeepSeek upload block is hidden behind a placeholder when
the request runs on a non-`deepseek` card while passing through untouched on a `deepseek`
one. `node tools/model-switch-acceptance.js` after `npm run compile`.

`tools/gate-acceptance.js` is the fourth windowless acceptance run, for the request
gate (`src/agent/requestGate.ts`) that `ClientRegistry` puts in front of every
provider and every card. Waiting code is the kind that looks right and deadlocks in
practice, so it drives the gate directly — FIFO order, `0 = unlimited`, an abort while
queued (Stop must end a request that is only *waiting* for a slot), an abort that
arrives before the slot is taken, a cap lowered below what is already in flight, and a
raised cap waking the queue — and then through `ClientRegistry.stream`: two streams
against a one-slot card never overlap, the card's **wire name** (not its id) is what
goes on the wire, a stream that is broken out of early still gives its slot back, and a
session-title completion answers while the only slot is busy. It also refuses to pass
quietly: a run that ends while an `await` is pending (i.e. a deadlock) exits non-zero.
`node tools/gate-acceptance.js` after `npm run compile`.

What `check:webview` can **not** tell you: anything visual (no CSS, no layout, no
theme) and anything about the provider's TypeScript side. Maintenance: adding a
provider message type means adding it to `TURN_MESSAGES` in the script (missing
one does not fail — it just is not covered), and a webview that starts using a DOM
API the stub lacks needs that API added to the stub. An explicit script path
(`node tools/check-webview.js <file>`) runs it against a mutated copy — that is
how to prove the guard still catches what it is for.

**Open issue — a panel that stops painting, on evidence that is still missing.** The guard
exists because a reference to a deleted identifier inside a webview callback is *that* kind
of failure: a **silent** one — the handler throws, nothing reports it, and the UI keeps
whatever it had (that is how the Thinking-effort dropdown once stuck on "none"). A
customer's screenshot shows the same silence at the level of a whole tab: a panel whose
conversation stopped updating while its turn ran on. The reading this section used to carry
— that the customer log *proves* a panel "painted once and then never repainted" — does
**not** hold, and for three reasons that live in our own code rather than in that file:

- `post-tree` / `post-path` are written by `opPayload` only while an op is open
  (`src/perf.ts`), and no op is open around a streaming turn; the log holds 14 of them in
  21642 lines, all inside op blocks, so their absence after a switch proves nothing about
  whether the host posted (it posts deltas there, not trees).
- A routed message for a node with no card is dropped **without a word** (`routeTo`,
  `if (!itemsEl) return;`, `media/main.js`), so "the deltas arrived while nothing was
  painted" cannot be told apart from "the deltas were thrown away" on either side.
- The hours-long `webview-frames worst=` / `stream-flush window=` values in that file are
  **suspend / hidden artifacts**, not freezes: the host's own lag watch beside them reports
  `lag blocked 342ms`, and the frame watch has to name the whole gap because it evaluates
  the hidden check when its callback finally runs, i.e. after the page is visible again.

The open question itself stands — a tab **can** stop painting, and that screenshot is what
keeps it real — but it now waits on evidence a log of that shape cannot carry, which is
exactly what the frame sampler, the probe and the one-nudge ladder in
`invariants/streaming-perf.md` were added for; a re-report is read against those lines, and
the ` | at=` stamp on each one is what puts the two sides on one clock. The first re-report
arrived 2026-10-03 and is read there, next to the numbers: 27 `stale` episodes, 26 of them
inside an **unfocused window**, every one closing `recovered via=self` within 202 ms, the
script alive throughout (`drops=0`, all nine probes answered, up to 92.6 s late) — and, for
the complaint it was about, **zero** `webview-resize` lines, because that report was driven
by the one box a stale layout viewport does not move. So the same change taught the sampler
about the window's own focus and gave the resize report a trigger the defect cannot
nullify.

The guard takes those probes up with it: `check:webview.js` now asserts that they
**answer** — the probe reply to a request, the frame that follows it, the nudge frame, a
drop for a message routed to a node that does not exist, the surface snapshot a return to a
focused window posts, and the resize report a window `resize` event drives (with the whole
surface on all of them, `doc=` / `vis=` / `canvasDev=` / `canvasRect=` included) — so a
silently dead probe fails packaging instead of shipping, exactly as a dead paint report
already does. The resize half is why that deferred step waits 700 ms: the report is
throttled to one per 500 ms, so the two clocks have to be reconciled in the only place the
webview runs without a host. See the same issue, and the ladder, in
`invariants/streaming-perf.md`.

## The `sessionPrompt` suite's shape (a live window only)

`node tools/harness-test.mjs --suite sessionPrompt` pins the one session-tool contract a pure
function cannot: a prompt either starts a turn or it is refused — there is no queued delivery.

1. `POST /session/start` with a prompt creates a session and starts its first turn;
2. while that turn runs, `POST /session/message` into the session is **409** with a sentence that
   names the running node and the two ways out (`wait_for_session_idle`, `interrupt_session`), so
   the caller can wait instead of stacking two agents on one conversation line;
3. the session going idle (no run, no unfinished work in `lockedNodes`) makes the same request
   answer **200** with `state: delivered`, `how: turn`, and the id of a **new** node — the prompt
   created it, it did not land in the old one;
4. the two mis-addressings are checked too: an unknown `sessionId` and an unknown `nodeId` are
   both 409, never "the active session" (a `nodeId` no longer addresses anything, but it is
   still validated);
5. `wait_for_session_idle` and `interrupt_session` are **agent tools**, not routes, so this
   driver cannot reach them; they are covered by the live walk in
   `plans/session-prompt-addressing.md` §7/§8.

## Windowed checks (the bounded wait, and what no guard can see)

The windowless runs above cannot see a **bounded wait** — and one of those waits has no
windowless coverage at all: `spawn_agents` / `send_agent_message` in `sync` mode
escape at `spinney.subAgentSyncSeconds` through a `Promise.race` in
`SessionRuntime`, and the batch is then delivered by the *async* notice path
(`deliverBatchWhenSettled` / `deliverResumeAsync`) — a live window is the only place
that path exists. How to verify it, with the diagnostics log on:

1. Set a small window (`spinney.subAgentSyncSeconds`, a few seconds, say 10 — a
   hand-edited value below the manifest's 30 is used as written, precisely so a test can
   shrink it) and drive `POST /session/start {title, prompt}` through the control plane
   with a prompt that spawns **one slow sub-agent** in `sync` mode (an `instruction`
   whose work outlives the window — a slow build, or a long `exec_command`).
2. Read that tool's result. It must be the **escape** shape, not the summaries:
   `escaped: true`, `waitedMs` equal to the limit, `ids` (the spawned node) and
   `done` / `running` split at the escape, and the `note` that says the batch is still
   running. A result that carries summaries means the wait was not bounded; a hang
   means the race never happened. (`send_agent_message`'s resume is the same contract
   with `id` instead of `ids`.)
3. Then wait for the batch. The summary must arrive **later, as one batch notice** —
   the notice, not the tool result, is the only delivery on that path (the
   "delivered exactly once" invariant), so a notice that never lands is a lost
   summary. Each finished sub-agent must still carry its `stats` and `transcript`, and
   its sidecar card must settle in the UI.

What only the window can add: no guard drives a node worker, a webview, or the
control plane, so this one is repeated by hand when the bounded-wait code changes.

## Live settings check (recipe, not a tracked script)

Settings must reach the **running** extension host without a window reload (see
`invariants/config-keys.md`), and the F5 flow cannot show that — a reload hides
exactly the bug class. The method that does, with no real API key and no tokens:

1. Run a throwaway fake DeepSeek endpoint: node `http`, `127.0.0.1`, ephemeral
   port, logging every request's path + `Authorization` header. Answer
   `/user/balance` with valid JSON, and `/chat/completions` with a minimal SSE
   stream (`data: {…}` … `data: [DONE]`) for `stream: true` / plain JSON for
   `stream: false`.
2. Edit `.vscode/settings.json` the way a user does in the Settings UI — point a
   provider's `baseUrl` (`spinney.providers`) at the mock and declare its wallet
   dialect (`"balance": "deepseek"`: a row that leaves the field out is declared by
   host, and a loopback host is `none`, so the wallet request below would never be
   sent), with a `spinney.modelCards` card on it and `spinney.model` set to that
   card's id — and set a marker key with **`Spinney: Set API
   Key`** (the key lives in SecretStorage now, not in `settings.json`) —
   then assert what the running host sent: `GET /user/balance` with the new base
   URL (A), again after a second base-URL edit (B), and a real
   `POST /chat/completions` carrying the newest key, `stream: true` and the tool
   schemas (C).
3. Checks A/B need nothing but the edit; C needs a real request — drive it through
   the control plane: `POST /session/start {title, prompt}` creates and starts a
   fresh session **immediately**, even while this session is mid-turn (P1), so C no
   longer needs an idle host or a detached run; `POST /session/start {sessionId}`
   (no prompt) hands the UI back afterwards.

`tools/search-files-acceptance.js` is the **fifth** windowless acceptance run, for the
`search_files` tool (`src/tools/searchFiles.ts`). That tool used to walk the whole tree
in-process, on the extension host's only JS thread — 397 calls / 782.7 s in one customer
log, a hitless search costing as much as a hit-heavy one, and the host blocked for up to
10.3 s — and now runs in a **ripgrep child process** (the vendored
`media/vendor/ripgrep/<platform>-<arch>/rg` first, then VS Code's bundled binary, then
`PATH`) with the original walk kept as the fallback for a machine where no `rg` can run.
Two execution paths that must keep **one** contract is exactly the kind of thing that
drifts silently, so the script stubs `vscode` (a `Module._load` hook) and drives the
compiled tool for real: `file:line: text` with workspace-relative slash paths, `-`
context separators, a single-file `path`, the exact `maxResults` cut plus its
`…[search stopped early: …]` note, `search.exclude` / `files.exclude` pruning inside the
workspace (a directory pattern, a directory glob and a file glob) **and their absence
outside it** (a second fixture under `os.tmpdir()`, where `skipme/` and `*.min.js` must
answer while `.git` and `node_modules` still do not), the `SKIP_DIRS` set pruned by both
paths, no hit inside a font-like binary, the 8 MB per-file cap (2 MB searched, 8 MB + 1
skipped), `(no matches)` for a hitless search, the fresh `search-files … via=rg|walk
scope=` perf line, and the three `Error:` strings unchanged.

It then re-runs itself in child processes, one per execution path, and that is the part
that makes the budget testable: `--no-app-root` (no `env.appRoot`, no `rg` on `PATH`)
must still answer through the **vendored** binary; `--no-vendor` runs from a **copy of
`out/`** — so no `media/vendor/` sits above it — with no appRoot and a stripped `PATH`,
which is the only honest way to force the in-process walk while the vendored binary is
checked in; `--timeout-probe` is that same walk with a **1-second** budget
(`searchTimeoutSeconds` stubbed to 1) over a fixture whose second file is a line V8
cannot finish scanning inside a second (`(a+)+b` against 30 "a"s), and it asserts the
whole timeout contract: the `Error: search_files timed out after 1 s
(spinney.searchTimeoutSeconds) while searching …` line, **no hits** — the hit collected
before the deadline is dropped — **no count**, the sentence naming the setting, and
`capped=wall` on the perf line. `npx tsc -p ./ && node tools/search-files-acceptance.js`
(an explicit out dir checks the checker itself); it needs `out/`, so it runs after
`compile`, and it **is** in `vscode:prepublish` as `npm run check:search`.

`tools/transcript-queue-acceptance.js` is the **sixth** windowless acceptance run, for the
transcript write queue (`src/chat/transcript.ts`). A dump used to be `mkdirSync` +
`writeFileSync` on the extension host's only JS thread — 700 KB–1 MB per turn, and a storm
of 15 sub-agents finishes dozens at once. The write is queued now, and a queue introduces
an ordering question synchronous code could not have: **a deletion has to win over a write
that is still pending**, or "the files are gone" is undone a moment later
(`invariants/session-persistence.md`). It drives the compiled module directly and pins:
the synchronous `{ file, lines, bytes }` answer while the bytes are still queued, the
untouched JSONL layout (meta on line 1, then one message per line, 0-based `index`),
`hasPendingTranscriptWrite()` counting a queued dump as present, `flushTranscripts()`
draining the queue, a later body for one path replacing the earlier pending one, a
deletion cancelling a queued dump (and reporting it as removed) and tombstoning an
in-flight one so the whole session folder is gone once the queue drains, a new write
clearing the tombstone, and a sub-agent dump taking the same path. Removing the
`cancelPendingWrites` call fails four of its checks — that is how to prove it still bites.
`npx tsc -p ./ && node tools/transcript-queue-acceptance.js` (an explicit out dir checks
the checker itself); it needs `out/`, so it runs after `compile`, but it is **not** in
`vscode:prepublish`.

`tools/session-store-acceptance.js` is the **seventh** windowless acceptance run, for the
file-backed session store (`src/chat/sessionStore.ts` + `src/chat/fileWriteQueue.ts`). The
store moves session content out of the single Memento row — the row is re-serialized in full
on every write, and it is keyed by the extension id, which is how a rename once made every
conversation undiscoverable. The module is deliberately **vscode-free** (the caller passes
the global-storage path and the workspace identity), so this script needs no stub and drives
it for real over a throwaway root under `.spinney/`. It pins the four properties that are
invisible until the day they matter: an id-independent root (`defaultDataRoot` never
contains the publisher identity; `workspaceKeyFor` is stable per uri and independent across
workspaces) · a write that cannot destroy the previous one (the synchronous answer, the
self-describing envelope, the `.bak` generation, a `.tmp`-only file ignored) · a loss that is
survivable (a missing `index.json` rebuilt from the files, one corrupt session skipped while
the rest load, a mismatched id refused) · a deletion that is recoverable and ordered (moved
to `.trash`, nothing unlinked, and it beats a write still in the queue) · one live lock per
workspace (refused while the holder is alive, taken over when the heartbeat is stale or the
pid is gone, a release by a former owner ignored) · and rename survival itself
(`adoptFrom` imports another root's sessions, discovery picks the newest root, the source is
untouched). Replacing the trash move with an unlink fails it.
`npx tsc -p ./ && node tools/session-store-acceptance.js` (an explicit out dir checks the
checker itself); it needs `out/`, so it runs after `compile`, but it is **not** in
`vscode:prepublish`.

`tools/sim/` is the **simulation harness** (dev-only, never shipped, never in CI): it
reproduces a customer's storm — a session whose main agent runs whole-tree searches and then
fans out 15 read-only sub-agents, each searching the same tree — with **no tokens**, and
prints a PASS/FAIL table against the agreed thresholds. It is the instrument every
performance fix in this repository is judged by, so its analyser is itself tested
(`--selftest` feeds it the customer's own lines and asserts each one FAILs with the right
value, a clean log passes, and an absent measurement is a WARN rather than a silent PASS).

- `node tools/sim/run.mjs --selftest` — fixture + mock + plan + analyser, offline.
- `node tools/sim/run.mjs` — the full run. It **launches its own throwaway window** with a
  private `--user-data-dir` and a private `--extensions-dir`, a fixed control-plane port and
  token, and the four `SPINNEY_HTTP*` bypass variables plus `SPINNEY_PERF_LOG` (the dev-only
  perf tee, because the output channel has no read-back API). The developer's window is never
  touched. Two traps it works around, both found the hard way: the extension declares only
  `onWebviewPanel:*`, so a companion `sim-activator` extension focuses the Spinney container to
  make it activate; and a fresh profile opening an untrusted folder runs in Restricted Mode,
  where an extension that does not declare `capabilities.untrustedWorkspaces` is not enabled
  at all.
- `node tools/sim/run.mjs --rename-test` — the rename-survival path alone (an empty store
  root adopting its sessions back from a sibling root another extension id left behind). It
  cannot be run in the developer's own window without taking that very conversation off screen
  if the adoption failed, so it runs in the throwaway one and is repeatable.
- `node tools/sim/run.mjs --analyse <log>` — re-analyse an existing perf log.
- `node tools/sim/run.mjs --gui` — the same throwaway window, pointed at the mock, **for a
  human to click**. Nothing is driven and nothing is asserted: a UI behaviour (a dropdown, a
  drift line, the ctx readout) is only honestly verifiable by clicking it, and clicking it
  against a real provider costs tokens. Two cards whose context windows differ (`Sim A` 262144,
  `Sim B` 1048576) so the indicator must move when the dropdown does; Ctrl+C kills the window
  and the mock, and the profile keeps the developer's own settings, `spinney.model` and sessions
  untouched (the store lock lives under the profile's own storage root).
- `powershell -File tools/sim/launch.ps1` — the same `--gui` run as one command (it finds the
  repo, checks `node`, and forwards `-Script` / `-Port` / `-Delay`). `-MockOnly` starts just the
  endpoint and prints the provider / two-card JSON to paste into a window you already have; that
  window needs any API key for the `Mock` provider, because `ApiClient` refuses every request
  without one and the value is never checked.

**The mock's three scripts** (`mock-provider.mjs`, `--script`): `storm` (the customer's fan-out,
what the full run drives), `steps` (the shape of a real turn for clicking: a fake
`reasoning_content` block, one read-only tool call per round — `list_dir`, then `read_file`,
filtered against the tools the request actually advertises, so a title or compression request is
never answered with a call the registry does not hold — a step line per round, and a closing
summary), and `plain` (one text line, no tools). The `steps` script's summary carries an
`agreement` line: it quotes the card name out of the **frozen prompt** (`messages[0]`'s identity
line) beside the model the request was sent as, so a chain whose envelope and dropdown disagree
reads as `MISMATCH` in the transcript itself, with no log reading. A round is counted from the
last `user` message, so a fork (which copies the history above it) and a resume (which appends to
it) each start their own plan at 0.

**Two readings for one metric.** `persist-queued` is what the host *pays* (a payload build —
3 ms since the store replaced the single Memento row); `persist-done` is the write *queue*'s
completion latency, so it is reported twice: the **median** against the agreed 300 ms (a rise
there means every write got slow — a regression) and the **storm tail** against 500 ms (one
long tail while fifteen sub-agents are writing is information: the queue was behind, not the
host blocked). The measured band is ~15–25 ms idle and 90–314 ms mid-storm.

`tools/diagnostics-log-acceptance.js` is the **eighth** windowless acceptance run, for the
diagnostics log (`src/chat/diagnosticsLog.ts`). Every build keeps one file per window in the
session data folder now, so "it cannot grow without end" and "it holds no conversation" are
promises the product makes — and both would fail silently (a folder filling over months; a line
of user text nobody noticed). It drives the compiled module and pins: the folder is created on
demand, the self-describing header names the build and how to turn the log off, rotation at the
limit keeps **one** `.prev` generation (and replaces an older one), a file below the limit is
left alone, **exactly** five windows survive (the number is restated in the guard on purpose —
reading it from the module under test once let a `KEEP = 50` mutation through), the newest file
is what the command finds (an empty or missing folder reports nothing), and two source-level
rules: a session title is written to the output channel rather than through the perf sink, and
the API-key line interpolates `set`/`missing` rather than the key. Nonsense bounds are the point
of a guard here: seeding `KEEP + 3` windows and asserting the survivors is how the retention
rule is visible. `npx tsc -p ./ && node tools/diagnostics-log-acceptance.js` (an explicit out dir
checks the checker itself); it needs `out/`, so it runs after `compile`, but it is **not** in
`vscode:prepublish`.

Rules learned the hard way: back up `.vscode/settings.json` byte-for-byte and
restore it in a `finally` (a failed run must never leave a mock base URL behind — the
file is `.gitignore`d, being per-developer state, so at least a botched run cannot be
committed);
space two edits more than a second apart (VS Code debounces external writes, and
a coalesced event looks like a missing feature); pass an explicit `timeout` on
the command that edits the file, or you end up measuring the tool's own default
instead of the setting under test. A build that reads the config once at
activation (and never re-reads or pushes it) fails A/B/C — that is what a regression
here looks like.

The implementation used while fixing this was deliberately thrown away
(`.spinney/live-config-test/`, gitignored scratch). If it is wanted as a tracked
tool it belongs in `tools/` — see `scratch-space.md`.
