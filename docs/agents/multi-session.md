# Multi-session & multi-branch concurrency (frozen spec)

> Status: **implemented (P1–P4)**, live-verified against this contract. It stays the frozen
> contract for the semantics: every worker (human or sub-agent) builds against this file.
> Change it only with the orchestrator's explicit intent, and change the protocol sections and
> all consumers together.

## 0. What we are unlocking

1. **Multiple session tabs** — one editor tab per session (`ChatPanel` per session, never rebinding).
2. **Free focus switching** — the *view focus* (which node/branch a tab shows, where the
   composer docks) is independent of the *running turn's basis* (which node's history the
   agent is appending to). Switching nodes/branches/tabs is allowed at any time, even while
   a turn streams or a background terminal runs.
3. **Concurrent work** — sessions stream in parallel (P1); within one session, several
   branches may stream in parallel (P3); a background terminal belongs to the **node** that
   spawned it (P2) and never locks another branch/session. A job started with
   `run_type: "detached"` keeps its owning node and its card there, but it locks no node's
   composer and never notifies; its id resolves **per session**, so any node there can check
   it, wait for it, or kill it.

## 1. Confirmed semantics (user decisions — do not re-litigate)

- **Concurrency**: true concurrency. The unit of concurrency is the **turn run**, not the session.
- **Branch-level concurrency**: yes — two branches of the same session may run at once (P3).
- **Tabs**: a session has **exactly one** tab. Re-opening a session focuses its existing tab.
  Different sessions may have tabs open side by side. Closing a tab does **not** delete the session.
- **Composer / Send**: the composer is the focused node's input dock. While the **focused
  node** has a running run, the button is **Stop, not Send** — you cannot send into a running
  node (no queueing). When another branch/session is running, the focused node's composer is
  usable and sending starts a *new concurrent run* there.
- **Stop**: stops only the run of the focused node (and its own sub-agents). Other runs continue.
- **Model / thinking effort**: **per node**, resolved through the node's ancestry (its own
  recorded card, else the nearest ancestor's, else the tab's seed). A dropdown pick is a
  pending choice for the node in view — a checkout forgets it — and a pick that names
  the card that node already resolves to is a **no-op** (no pending state, no notice,
  nothing persisted; only a `[config] … (card in view; no change)` line). **Inside an
  epoch the chain sends with the epoch's card and level, not with the pick**: a node
  whose chain already has a frozen envelope can only change setup by *drift*, i.e. the
  composer asks and the answer either discards the pick or forks the tree
  (`context-rollover.md`, `api-retries.md` §2b) — a plain send never rewrites a prefix.
- **One owner window per workspace.** The workspace lock (`locks/<key>.lock`, in the
  store root) decides which window may read *and write* a workspace's session data; a
  window that cannot take it is **read-only**, not a degraded writer: it loads and
  browses the store, refuses every turn start (`beginTurn` **and** `beginInjectedTurn`
  check `host.isReadOnly()`, which covers send, fork, rollover, ▶ Continue and every
  injected notice turn), refuses every other mutation with the same one sentence —
  the composer entry points as a notice, `renameSession` as `{ ok: false, error }`,
  `newSession` / `deleteSessionsInteractive` / `clear` as a warning box, and
  `/session/start` as `{ ok: false }` — and drops any queued write
  (`persist-skipped read-only=true`). There is no second write path (no Memento
  fallback). The webview paints it too: `state.readOnly` disables Send (Stop hidden)
  with the host's sentence as its title, and `send()` re-checks the flag.
- **Background terminals**: no standalone panel. A job renders as a `kind:'bg'`
  sidecar card beside the node that spawned it (the same right-hand grid as the sub-agent
  windows), and its completion notice is injected **into that node's own transcript** (a
  `.bgnotify` block) — no new node, no view focus move. The window also has one
  **window-global terminal dock** (`#term-dock`, in every chat tab): every job of every
  session, in the same card body, with kill / ✕ / `Clear finished` — the ✕ removes the job
  from that list only (a field on the record), never the card. Deleting a branch / clearing / deleting
  a session that owns *running* jobs asks for a modal confirmation and then kills them. Task
  ids are **session-local** (a task id is only resolvable inside its own session), which is
  why the dock's actions carry the session with the id.
- **Control plane**: no back-compat obligation — pick the cleanest shape (the plane's
  callers — `tools/reload-window.mjs`, `tools/harness-test.mjs` — are updated together).

## 2. Architecture

```
ChatViewProvider (coordinator, 1 per window)
├─ sessions / persistence (SessionStore: one folder per session under the store root;
│    the workspace lock decides owner vs read-only; the Memento row is the migration source)
├─ PanelManager: Map<sessionId, ChatPanel>   (one tab per session)
├─ titles / transcripts / commands / config / control plane / webview routing
└─ runtimes: Map<sessionId, SessionRuntime>

SessionRuntime (1 per session)
├─ session (forest: rootIds) + activeNodeId = VIEW focus
├─ runs: Map<nodeId, TurnRun>          (P1: at most one; P3: many)
├─ subAgentPool (per-session budget) / runningSubAgents
├─ hub: BackgroundHub (one per window; the per-(session,node) registries and the
│      id → owner index live there) + bgNodes: Map<taskId, cardNodeId> (P2)
├─ completion signals: Map<nodeId, SignalNotice[]> (hop returns: RuntimeHost.queueHopReturn)
└─ model / thinkingEffort (P4; the *frozen* card/level live on the chain's epoch node)

TurnRun (1 per send = 1 new node; an injected completion-signal turn reuses its node, fresh:false)
├─ nodeId + the node it appends to (turn basis, independent of the view)
├─ agent: Agent                        (P1: session-level agent reused; P3: dedicated per run)
├─ stream coalescing buffers + live tool deltas
├─ prefixLen / prefixTail (the slice boundary + the identity guard)
└─ interrupt bookkeeping for the node it wrote (SessionRuntime.interruptedNodes,
   not on the run; the image-upload abort is a SessionRuntime field too)
```

### 2.1 View focus vs turn basis (the load-bearing rule)

- `session.activeNodeId` is the **view focus**: which branch a tab expands, where the composer
  docks, what `path` describes.
- A running turn is bound to **its own node** (`run.nodeId`) and writes into **that node's**
  `displayItems` / `messages`. It never follows the view.
- Consequence: `checkoutNode` must **not** swap the history of a live run. Re-basing the
  agent's history happens at `beginTurn` (a new child of the view focus) and at
  `beginInjectedTurn` (the **same** node, when a queued completion signal finds it idle) — both
  only bind a worker whose node has no live run, which is the safe moment in each case.
- A completion signal is therefore delivered one of two ways, and neither follows the view:
  injected into the node's **running** turn at its next tool boundary (`Agent.setSignalHandler`,
  consulted after each whole tool batch — `src/agent/agent.ts` ~:687-696; the setter is ~:402),
  or as an injected turn on that same node when it is idle
  (`drainSignals` → `beginInjectedTurn`, `fresh:false`). It never creates a node under the owner
  and never moves `session.activeNodeId`.
- Therefore `mainStreamNodeId()` is replaced by explicit routing: **every** streaming message
  carries `nodeId`. The webview must never infer the stream target from the view.

### 2.3 P3: node workers (one agent per node)

A `TurnRun` no longer borrows a session-wide agent. The runtime keeps a **node
worker** per node that has ever run a turn:

```
nodeWorkers: Map<nodeId, { agent: Agent; tools: ToolRegistry }>
```

- The agent's history is `buildPath(session, nodeId)` — rebased when a run starts on that node.
- The tools are a fresh `ToolRegistry` whose `BackgroundAccess.currentOwner()` **is that node**, so
  `exec_command` from node X's turn always registers under X (no "which run is this?" ambiguity),
  and the sub-agent handlers (`spawn_agents` / `send_agent_message` / `list_nodes`) close over the
  same node instead of consulting "the active turn".
- A run is `runs.set(nodeId, run)`; `isRunning()` = `this.busy || this.runs.size > 0`
  (`busy` is also raised while an image upload is in flight); `runningNodes()` = the keys.
  A new turn is refused when **that node** already has a live run (`runs.has(basis)`), when it
  still owns unfinished work (`lockedWorkCount(basis) > 0`, the send-side half of the
  Stop-not-Send rule), and while the `/wait-for-finish` hold is armed — two *different* nodes of
  one session may stream at once.
- Interrupt bookkeeping is per node: `interruptedNodes: Map<nodeId, Agent>` records which node's
  agent holds a pending interruption notice; starting a run on node M with parent P either transfers
  P's pending notice into M's agent (`Agent.transferInterruptTo`) or clears it
  (`Agent.resetInterruptState`) — the same rule as P1, but keyed by node so concurrent branches do
  not clobber each other.
- Model / effort changes touch **only the node in view**. Every other branch keeps its own card,
  so two concurrent runs of one session may legitimately talk to two different providers.
- `stop {nodeId}` cancels that node's agent only; without `nodeId` it cancels every run of the
  session. The control plane exposes the same as `POST /stop {sessionId?, nodeId?}`.

### 2.2 Tree/stream messages

- `path` = the **view** path (`pathIds(session, session.activeNodeId)`).
- `tree.activeId` = the node currently streaming (may be `null`), `tree.viewId` = the view focus.
  The webview expands/docks on `viewId ?? activeId`, and routes stream deltas by their `nodeId`.
- A streaming node that is not on the view path still has a card in the DOM (every node gets a
  card); its deltas land in that card while it is collapsed.

## 3. Protocol (host ⇄ webview) — frozen

### 3.1 host → webview

| message | shape | notes |
| --- | --- | --- |
| `state` | `{ sessionId, busy, status, runningNodes: string[], lockedNodes: string[], readOnly }` | `busy` = `isRunning()` (a live run, or an image upload in flight); `runningNodes` = nodes with a live run. Composer shows Stop iff `runningNodes.includes(viewFocusId)` **or** `lockedNodes.includes(viewFocusId)`, and Send otherwise. `lockedNodes` = nodes that still own unfinished work — a running background job / async sub-agent batch, or a notice about to be injected into them. It applies **no run filter**, so a streaming node that also owns a running job is listed in *both* `runningNodes` and `lockedNodes`: Stop there is the union kill (`POST /stop {nodeId}` — turn + jobs + sub-agents, with the notices written back into the node instead of opening a turn). Only the owner is listed — its existing descendants stay usable. A detached job (`run_type: "detached"`) locks no node, so it is never listed here. `readOnly` = another window owns this workspace's session files: the composer disables Send (Stop hidden) and titles it with the host's sentence, `send()` re-checks the flag, and the host refuses every turn and every session mutation. |
| `tree` | `{ activeId, viewId, rootId, rootIds, nodes[] }` | `activeId` = stream target; `viewId` = view focus; `rootIds` = every forest root (the webview lays the trees out side by side), `rootId` kept as the first one. Each node carries `kind` (`'turn' \| 'agent' \| 'bg'`), `delivered` (sidecars only), the context state (`context` / `contextPct` / `contextFull`), `contextBaseId` (dashed edge + `CTX` badge), `epochId` (the envelope this node starts, when it starts one) and, for a `kind:'bg'` card, its terminal snapshot (`bgTaskId` / `bgCommand` / `bgExitCode` / `bgKilled` / `bgElapsedMs` / `bgOutputTail`), plus `bgDetached` for a **detached** job (a live-task read, so it is absent on a card restored after a reload — that card must not invent a lock/notice story it can no longer verify), so the card re-renders without asking the in-memory hub. A `kind:'agent'` node carries **`itemCount` and no `items`**: its transcript is fetched with `loadAgentItems` when the card is expanded (a session switch used to ship 2.3 MB of sidecar transcripts, and 10 k DOM elements for 8 cards). |
| `path` | `{ ids, nodes[] }` | the **view** path. Its `nodes[].items` are complete (a checked-out node — including a sidecar — must render immediately). |
| `agentItems` | `{ id, items }` | answer to `loadAgentItems`: that sub-agent card's transcript (`clipDisplayItem`-ed). |
| `nodeUpdate` | `{ id, status, title, usage, context, contextPct, contextFull }` | the one patch shape (`nodeStatePatch`); `context` (`ok` \| `near` \| `full`) decides the **composer's** state — a `full` window disables Send and offers `#new-context-btn`, `near` offers it too — and re-syncs the card's `▶ Continue` / `↻ Retry`; `contextPct` feeds the readouts. `contextFull` is kept beside them and is no longer read. |
| `panTo` | `{ id }` | unchanged (host pans the view, not the stream target). |
| `delta` / `thinkingDelta` | `{ nodeId, text }` | **`nodeId` now always present.** |
| `usage` | `{ nodeId, usage }` | idem. |
| `toolCallDelta` | `{ nodeId, index, id, name, args }` | idem. |
| `toolStart` / `toolEnd` | `{ nodeId, ... }` | idem. |
| `done` / `interrupted` / `error` | `{ nodeId, ... }` | idem: clears that node's live tool cards / tps meter. |
| `backgrounds` | `{ tasks: Array<Task & { nodeId, cardNodeId, pendingDelivery }> }` | replaces `background`: flat list, each task tagged with its owning node **and** with the `kind:'bg'` card that mirrors it (`cardNodeId`, null when the branch is gone). The webview never reads `cardNodeId`: it keeps the snapshot keyed by `task.id` and re-renders **every** `kind:'bg'` card from that card's own `bgTaskId`; `#bg-panel` and the in-card dock are gone. |
| `backgroundNotice` | `{ nodeId, item }` | appended inside that node's card as a `.msg.bgnotify` block (`item.kind: 'background' \| 'subagent'` picks the `BG` / `SUB` badge). Injected at a tool boundary of a running turn, so the webview finalizes the streaming answer before it adds the block. |
| `steer` | `{ nodeId, item }` | a steering message that really entered the node's history (`item = { kind: 'steer', text, attachments? }`): the webview finalizes the streaming answer, closes the open step group and draws the blue bubble in the flow — never folded, never the pinned ask. Sent only when the message is delivered, so a steer the turn ended first leaves no bubble |
| `composerRestore` | `{ text, attachments }` | a steering message the turn ended before delivering goes back to the box: the text **before** the current value (`text\ncurrent`), the images before the pending attachments |
| `backgroundsGlobal` | `{ jobs: Array<{ sessionId, sessionTitle, id, cardNodeId, command, status, exitCode, killed, detached, startedAt, finishedAt, outputTail, delivered, dismissed }> }` | the **window-global** terminal dock: every background job of **every** session (running or finished, delivered included), broadcast to **every** open panel, de-duplicated by `(sessionId, id)` and coalesced ~200 ms exactly like `backgrounds`. `id` is the session-local task id; `cardNodeId` is the `kind:'bg'` record the dock's ✕ dismisses (`null` when that branch is gone); `detached` is the live task's flag (absent ⇒ `false` on a restored record); `dismissed` is a job the user removed (the host sends only the listed jobs, and a row arriving with `dismissed: true` is still not rendered). The webview diffs rows by signature and never relays the tree for it. A tab's `ready` is followed by one immediately, so a reload never opens an empty dock. |
| `balance` | `{ providerId, providerName, balance }` | the wallet readout, and the **provider identity travels with the number**. Posted on every refresh — including an *empty* readout (a `none` dialect, or a failed fetch) — so a tab that checks out a node on another provider can never keep showing the previous provider's number. See `invariants/model-cards.md`. |
| `status`, `notice`, `config`, `context`, `sessionStats`, `user`, `imagePicked`, `harnessNote`, `agentStart`, `agentDone`, `reset`, `composerClear` | unchanged shape, one addition | `config` now also carries `setup: { node, live, drift, reasons }` — the two setups the composer's identity line and its drift marking are rendered from (the host computes it, the webview renders it; `api-retries.md` §2b). `reset` is per-tab (each tab is its own webview); the three sidecar messages carry their node id (`harnessNote` `{ nodeId, text }`, `agentStart` / `agentDone` `{ id, ... }`) so they land in that card. `composerClear` is the host telling the composer its text was really taken (a send that opened a modal and was answered with "No" must not eat it). |

### 3.2 webview → host

| message | shape | notes |
| --- | --- | --- |
| `userMessage` | `{ text, attachments }` | targets the **view focus** node of *this tab's* session. |
| `steer` | `{ text, attachments }` | the composer's **Steer** button (Stop's own button while the box holds content): a steering message into the focus node — the live run's next boundary, or an injected wake of the node. The host clears the composer when the runtime accepted it (`composerClear`) and returns an undelivered message with `composerRestore`. `docs/agents/invariants/steering.md` |
| `openImage` | `{ nodeId, scope, steerIndex?, attIndex }` | a click on an image in a user bubble — `scope: 'ask'` is the node's first `user` item, `scope: 'steer'` its `steerIndex`-th `steer` item. The host opens its own copy of the bytes in a VS Code tab (a temp file under `os.tmpdir()/spinney-images/`); the data never travels back from the webview |
| `checkout` | `{ id }` | view focus change; allowed while anything runs. |
| `stop` | `{ nodeId? }` | stop that node's run (omit ⇒ every run of this session). |
| `killBackground` | `{ sessionId?, id }` | the session-local task id, resolved in the session named (the **dock** posts one from any tab, so the session travels with the id), else in the tab's own session (a job card's ✕). |
| `dismissBackground` | `{ sessionId, cardNodeId }` | the dock's ✕: set `bgDockDismissed` on that `kind:'bg'` record (persisted, so the removal survives a reload) and stop listing it. The card is untouched; a **running** job is refused. |
| `clearFinishedBackgrounds` | `{}` | `Clear finished`: dismiss every finished job of the window (every session) at once. Running jobs are left alone, and no card is removed. |
| `loadAgentItems` | `{ id }` | that sub-agent card was expanded and wants its transcript (`tree` sent only `itemCount`); the host answers with `agentItems`. |
| `continueTurn`, `newContextTurn`, `deleteBranch`, `setNodeSize`, `killAgent`, `copyNodeId`, `pickImage`, `setModel`, `setThinkingEffort`, `openModelTree`, `openExternal`, `layoutDiagnostic`, `ready` | `rolloverTurn` / `forkTurn` retired | the ▶ button posts `continueTurn` (in-place retry) for `{ id }`; the composer's **one** new-epoch entry posts `newContextTurn` `{ text, attachments }` — the host picks the backend from `SessionRuntime.newEpochTrigger()` (a new context window when the chain is near/full, a fork under the live setup when only the setup drifted), asks one modal question and re-validates the trigger (`ChatViewProvider.newContextEntry`). `clear` is **not** posted by `media/main.js` any more; the host still handles it. |

All webview→host messages are handled **in the context of the panel's session**
(`handlePanelMessage(panel, message)`), never "the active session".

## 4. Module ownership (parallel work must respect this)

| file | owner | phase |
| --- | --- | --- |
| `src/chat/ChatViewProvider.ts` | orchestrator | P1–P4 |
| `src/chat/runtime.ts` (new) | orchestrator | P1 |
| `src/chat/panels.ts` (new) | orchestrator | P1 |
| `src/chat/backgroundHub.ts` (new) | tools worker | P2 |
| `src/tools/background.ts`, `index.ts`, `backgroundTools.ts`, `execCommand.ts` | tools worker | P2 |
| `media/main.js`, `media/style.css` | webview worker | P1 + P2/P3 |
| `tools/harness-test.mjs` (new, not shipped) | test worker | P1+ |
| `docs/agents/**` | orchestrator (+ reviewer) | P4 |

### 4.1 Frozen tools-side API (P2)

```ts
/** src/chat/backgroundHub.ts — one hub per window; registries are per (session, node). */
export interface BackgroundOwner { sessionId: string; nodeId: string }
export interface BackgroundHit { owner: BackgroundOwner; task: BackgroundTask }
export class BackgroundHub {
  registryFor(owner: BackgroundOwner): BackgroundRegistry;      // lazily creates
  register(owner: BackgroundOwner, handle: CommandHandle, command: string, cwd: string,
           notifyAgent?: boolean): number;                      // mints a SESSION-LOCAL id
  lookup(sessionId: string, id: number): BackgroundHit | undefined;
  listForNode(sessionId: string, nodeId: string): BackgroundTask[];
  listForSession(sessionId: string): BackgroundHit[];
  runningForNode(sessionId: string, nodeId: string): number;
  removeNode(sessionId: string, nodeId: string, opts?: { kill?: boolean }): void;
  removeSession(sessionId: string, opts?: { kill?: boolean }): void;
  killAll(): void;
}

/** What the tools get: the owner they register into + the hub they resolve ids in. */
export interface BackgroundAccess {
  currentOwner(): BackgroundOwner | null;   // the running turn's node, else the view node
  hub: BackgroundHub;
}
```

`makeExecCommandTool(getAccess, ...)` / `makeCheckBackgroundTool(getAccess)` /
`makeKillBackgroundTool(getAccess)` / `makeJoinBackgroundTool(getAccess)`. `ToolRegistry` keeps a
`BackgroundAccess` (set once per node worker through `setBackgroundAccess`) instead of a single
`BackgroundRegistry`.

## 5. Phases & acceptance

Each phase ends with: `npm run compile` clean → `npm run check:webview` clean →
`powershell -File build-deploy.ps1` → reload → run the acceptance checks below.

- **P1 — multi-tab + per-session runtime** (foundation).
  `PanelManager` (one tab per session, restore N tabs, focus = active), `SessionRuntime`
  holding all per-session state, view-focus vs turn-basis split, free checkout/tab-switch
  while a turn streams, concurrent sessions.
  *Accept*: two sessions streaming simultaneously into their own tabs; switching tabs while
  one runs does not disturb it; checkout while a run streams keeps the run's messages
  (no `[slice]` line in the output channel, node history correct).
- **P2 — node-local background + flying job card**.
  `BackgroundHub`, session-local ids, a `kind:'bg'` card beside the owning node (created by the
  hub's `onRegistered` hook), the completion notice injected into the owning node's own turn,
  modal-confirm-then-kill on delete/clear, `#bg-panel` and the in-card dock removed.
  *Accept*: two nodes each own jobs, shown beside them in their own cards; a notice for node X
  arrives in X's own transcript (no new node, no focus move) even when the view sits on node Y.
- **P3 — branch-level concurrency**.
  `runs: Map<nodeId, TurnRun>` with a dedicated agent per run, per-node Stop, per-node
  composer (Send vs Stop), per-node interrupt bookkeeping.
  *Accept*: two branches of one session stream in parallel; Stop on one leaves the other
  running; 3–4 concurrent runs across sessions keep every message in the right node.
- **P4 — config / control plane / docs / guards**.
  Per-session model+effort, `/state` + `/wait-for-finish` session/node scoping,
  `/session/start` starts immediately (return trip still queued for a busy origin),
  docs + `check:webview` samples.

### 5.1 Acceptance evidence

The acceptance driver is `tools/harness-test.mjs` (dev tooling, excluded from the `.vsix`):
`node tools/harness-test.mjs <suite...|all>`. It drives the **live** control plane (discovery
file + bearer token) and polls `GET /state` — deliberately **not** `/wait-for-finish`, because
the caller is itself a turn, so blocking on "idle" would deadlock. Each suite proves one
invariant:

| suite | proves |
| --- | --- |
| `concurrency` | two sessions report a live run in the **same** `/state` sample (P1). |
| `sessions` | two `POST /session/start` sessions are distinct, listed with their titles, and each prompt's marker lands in its own transcript (P1). |
| `background` | a `run_type: "background"` job's ownership (`sessions[].backgroundNodes`) survives a `/navigate` that moves the **view** to another node (P2). |
| `signals` | a finished job's notice lands **inside** the owning node: no new node, unchanged node count, `backgroundNodes` still the turn node (P2). |
| `branch` | two nodes of **one** session stream at once; a second send on a live node is refused; `POST /stop {nodeId}` stops only that node (P3). |
| `navigation` | `/navigate` + `/continue` on one session leave another session's run undisturbed (P1). |
| `health` | `/health` + `/state` shape and the session list. |
| `selftest` | the driver's own pure helpers, no window needed. |

`SKIP <suite>: missing <field>` means the host does not expose a `/state` field the suite
asserts (phased tolerance — the field→phase map is `FIELD_PHASE`); a suite `FAIL`s only when the
host **contradicts** an asserted fact (a session that should be running reports idle, a turn's
message landing in another session's transcript, duplicate session ids, …). The suite list is
`SUITES`.

Rules that keep a reboot verifiable (the self-driving loop):

- `POST /wait-for-finish {holdMs}` arms a hold (`ChatViewProvider.isHeld()`), and **every** turn
  start is refused while it is armed — `beginTurn` and `beginInjectedTurn` both gate on it, and
  the completion-signal hook `takeSignalsFor()` returns nothing while it is held
  (`src/chat/runtime.ts` ~:4031, hold check ~:4039) — injected
  background/sub-agent notice turns included. `/reload-window` itself refuses while a
  turn runs, so the hold is what closes the race: once idle, nothing new can start.
- Restore the **focus before** the reboot: `wait-for-finish`'s `{sessionId, nodeId}` is what the
  caller carries into `/continue`, so the window must already show the intended session/node.
- Use **sync** sub-agents only: an async batch may settle across the reload and inject a notice
  turn that races it.

## 6. Test plan (autonomous)

- `tools/harness-test.mjs` drives the local control plane (discovery file in globalStorage,
  bearer token) and asserts host behaviour end-to-end: concurrent `session/start`s,
  `state.runningNodes`, message ownership in `spinney.state`, background ownership,
  delete/clear rules. It is the P1–P4 acceptance harness.
- `npm run check:webview` must replay every message shape above (add samples per phase).
- Smoke-testable pure modules (`tree.ts`, `backgroundHub.ts` with a fake `CommandHandle`)
  are exercised with `node -e` where possible.

## 7. Invariants / docs to update (P4)

`AGENTS.md` (drop "one session at a time / background locks the session"),
`invariants/background-terminals.md`, `invariants/chat-tree.md` (stream routing invariant),
`invariants/session-persistence.md`, `invariants/sub-agents.md` (stream routing),
`invariants/streaming-perf.md`, `control-plane.md`, `file-map.md`, `where-to-change.md`,
plus this file's status line.

## 8. Progress ledger

Live status lives in `.spinney/progress.md` (scratch): phase, last green compile,
what is deployed, and the exact next action.
