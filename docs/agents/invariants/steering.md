## Steering messages

A **steering message** is the user's interjection into work that is still going on. It
is pushed into the same node's history at the next boundary and it cuts the **current
step** short. It is deliberately **not** a Stop: the turn keeps running, nothing is
cancelled in the union-kill sense, and the work the turn started stays reachable.

- **One composer button, two meanings.** The bottom-right button is **Stop** while the
  view focus node is running or locked (`state.runningNodes` / `state.lockedNodes`) and
  the input box is **empty**; with text or an attachment in the box the same button is
  **Steer** (`focusCanSteer` in `media/main.js`, `#stop-btn.steer` in `style.css`, and
  `updateComposerButtons` owns the label, class and tooltip). `Enter` goes through the
  same button, so it steers when the button shows Steer. A click posts
  `steer { text, attachments }`; the composer is cleared only when the runtime accepted
  it (`composerClear`, the same rule a send follows), and the message goes back to the
  box if the turn ends before delivering it (`composerRestore`).
- **Two paths, one message** (`SessionRuntime.steerNode`, `src/chat/runtime.ts`):
  - the node has a live run → `Agent.steer` queues the entry, the agent cuts the
    current step short and pushes the message at the next boundary;
  - the node has no live run → the node is **woken** with `beginInjectedTurn(node)`
    (`fresh: false`): the same node, no new card and no view move, with the steering
    message as the `user` message of that round. That covers a locked node (one that
    still owns unfinished work) and an idle one alike, `POST /steer` included. A node
    whose window is `full` is refused with the same sentence a send gets, and a
    compression card is refused (a send below it is what continues it).
  - Nothing here touches `stoppedLines`, `writebacks`, `hub.kill`, or the sub-agent
    tree: no background job and no sub-agent is killed, and the turn runs on to its
    normal `done`.
- **The cut is a step signal, not the turn's.** `Agent.runTurn` runs each request round
  and each tool call on a `beginStep(signal)` controller: it aborts when the turn does
  (Stop, carrying the turn's reason) and can be aborted **alone** by `steer()` with
  `STEER_ABORT` (`src/agent/steer.ts`). `signal.reason === STEER_ABORT` is how
  everything below tells a steer abort from a Stop abort. `isStopped(stepSignal)` is
  therefore true for both, which is exactly what makes the request round throw its
  `InterruptedError` on a steer too — the loop then keeps going instead of ending.
- **A steer mid-stream keeps the partial output as a checkpoint.** The aborted round
  throws an `InterruptedError` with the streamed content/reasoning; `runTurn` pushes it
  through `pushCheckpoint` (the same rule a Stop and a re-issued request follow) and
  loops. The next iteration drains the steer message (`drainSteer`) and issues a new
  request whose history is `… assistant(checkpoint), user(steer)`. Nothing is marked
  interrupted: no `interrupted` event, no interruption notice, no `status='interrupted'`.
- **A steer mid-tool-batch answers for the whole batch.** The call in flight is aborted
  through its step signal; the calls that had not started are **not** run. Every
  `tool_call_id` still gets its `tool` response, because the API refuses a
  `tool_calls` block with an unanswered id (`conversation-validity.md`): the aborted
  call gets `STEER_INTERRUPTED_TEXT`, the ones that never started
  `STEER_NOT_RUN_TEXT`, and each one is announced and settled on its row so the draft
  line the stream already drew becomes an ordinary step. The steer message is drained
  at the top of the next round, after the batch.
- **`drainSteer` is the one injection point** (the top of a round): a `user` message
  after a complete tool batch is valid, while one inside the `assistant(tool_calls) ->
  tool(...)` window would delete the block on `sanitizeMessages`. The boundary is the
  same one the completion-signal hook uses; steering does not ride the signal queue,
  because a signal is a batch of notices the provider composed and a steer is the
  user's own message.
- **What each tool does under a steer abort:**
  - `exec_command` (foreground): with a hub to hand it to, the command is **moved to
    the background** — the existing `promote()` path, so it gets a node job, a card,
    an id and its normal completion notice — and the result is the steer promotion,
    whose first line is still the frozen `[command moved to background: id N]` and
    whose second line names the steering message instead of the foreground slice.
    Nothing is killed. Without a hub (never the case for a node's own turn) it is
    killed as before.
  - `wait_for_command`: the wait is interrupted exactly as a Stop interrupts it —
    `[command wait was interrupted]`, the notice restored, the command untouched.
  - `spawn_agents` / `send_agent_message` (sync): the **wait** ends and the batch
    escapes to the background delivery (`deliverBatchWhenSettled` /
    `deliverResumeAsync`) with the `async: true, escaped: true, steered: true` JSON and
    `batchSteerNote()` as its `note`. The sub-agents are **not** killed: `runSubAgent`
    ignores a steer abort (`isSteerAbort(signal)`), so the batch keeps running and its
    notice arrives when it ends. `steerEscapeSignal(signal)` is the race arm in both
    sync paths (it resolves only on a steer abort, never on Stop).
  - A tool that throws on its step signal is answered by `ToolRegistry.execute` with
    `STEER_INTERRUPTED_TEXT` instead of `Error: …`; a provider handler that throws in
    `executeToolCall` is answered by the loop's `commitSteerToolResponse`. The model
    reads one neutral sentence, not "the tool failed".
- **The model reads a preamble, not a bare interjection.** `steerLead(text)` composes
  `STEER_PREAMBLE` and the user's own text; the preamble is English and deliberately
  not localized (model-facing), and its `[Harness]` lead is load-bearing: the rollover
  carry-over (`carriedOver`) skips `[Harness`-prefixed user messages, so a steer is
  never mistaken for the user's last request. The preamble states that this is an
  interjection rather than a new conversation, that the work continues, and that the
  tools, running background jobs and sub-agents (including resuming a finished one
  with `send_agent_message`) remain available. With images the message is a
  `ContentPart[]`: the preamble text part first, then the image parts.
- **Images ride the same preparation as a send** (`buildSteerContent`): the vision gate
  (drop the images with the existing notice), `prepareAttachment` (transform first),
  then upload (`deepseek` transport) or inline (`openai` transport). A failed upload is
  omitted with the existing `Could not upload: …` notice and the text still steers; no
  text and every image refused means nothing steers (`empty`, the composer keeps its
  content). Provenance is written **at delivery** (`recordSteerSources`): the message's
  position in the node's own stored messages is only knowable then (the message just
  pushed is the agent's last one, and the slice `finishTurn` stores starts at
  `run.prefixLen`).
- **The bubble is a `kind: 'steer'` display item, never a `kind: 'user'` one.**
  `renderNodeItems` sends the first `user` item to the pinned ask and drops every
  later one, so a steer stored as `user` would vanish on repaint. The steer item is
  pushed into the flow where the message entered the history (`steerDelivered` for the
  live path, `steerNode` for the wake), rendered as the same blue rounded bubble as the
  ask (`.msg.user.steer` reuses the ask's Markdown palette), **never folded into a
  step group** (the live handler and the repaint both close the open group before it),
  and it keeps its images under `#tree-canvas.hide-images` (unlike a composer-mirroring
  bubble in `.node-work`: its images really were sent). The webview message is
  `{ type: 'steer', nodeId, item }`.
- **Undelivered means back to the box.** A steer the turn ends before delivering never
  becomes part of the conversation: `finishTurn` takes it from
  `Agent.takePendingSteers()` and posts `composerRestore { text, attachments }`, which
  prepends the text to whatever the user has typed since (`steer text\ncurrent`) and
  puts the images back at the front of the pending attachments. Nothing was rendered
  for it, so nothing is removed. A steer posted to a node that cannot take it (held,
  read-only, a sidecar, an empty message, a refused wake) is refused before the
  composer is cleared — the text was never taken and stays where it is.
- **The control plane** (`POST /steer { sessionId?, nodeId?, message }`,
  `controlSteer`): the node is `nodeId`, else the session's active node; `409` for an
  unknown session or node, a missing message, or a message the runtime refused; the
  reply carries `delivered: 'turn' | 'wake'`. Read-only windows and the reload hold
  refuse it like every write.
- **The guards:** `tools/steer-acceptance.js` (`npm run check:steer`, part of
  `vscode:prepublish`) drives the compiled `Agent` with a scripted transport and a
  scripted tool registry — a steer mid-stream (checkpoint + steer message + `done`, no
  `interrupted`), a steer mid-tool-batch (both `tool` responses, the second call never
  runs, the steer follows the batch), a steer refused by a finished turn, and the
  `exec_command` promotion under a steer abort (registered, alive, frozen first line)
  against a plain Stop abort (still kills, registers nothing). `tools/check-webview.js`
  pins the Steer button (label, class, click posts `steer` with the box text, Enter
  follows the button), the `composerRestore` prepend, and the flow bubble.
  `tools/harness-test.mjs steer` drives `POST /steer` against the live control plane.
- **Not in scope** (deliberately): steering a compression card, steering a sub-agent
  card (no composer), clicking a pending (unsent) attachment, editing or deleting a
  steer bubble, and a per-call timeout — there is none.
