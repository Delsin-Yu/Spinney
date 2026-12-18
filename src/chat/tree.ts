/**
 * Chat Tree — the session data model.
 *
 * A session is a tree of turn nodes. One node = one turn: a user prompt plus
 * everything the agent produced for it (answer text, reasoning, tool calls and
 * their results). The flat message history the API needs is the concatenation of
 * the turn nodes from the checked-out node's **context base** down to it — normally
 * the path from the root, but a node that starts a new context window
 * (`contextBaseId`) cuts every ancestor above it out of the request — see
 * `pathMessages` and `docs/agents/plans/session-epoch.md`.
 *
 * The system prompt **is** stored now, once per epoch: the node that starts an epoch
 * carries the rendered bytes (`TreeNode.epoch.prompt`), and every descendant reuses
 * them verbatim, so the provider's prefix cache survives a reload and a restart. The
 * old rule - re-synthesize it per request - is what made every activation and every
 * settings change silently rewrite a prefix that had already been sent.
 *
 * Invariants (also documented in AGENTS.md):
 *  - a non-empty `node.messages` starts with a `user` message;
 *  - a node's `messages` are written once, when its turn ends;
 *  - the assembled path must go through `Agent.sanitizeMessages` before use, and
 *    the sanitized copy must never be written back into the nodes;
 *  - an epoch, once frozen, is never re-rendered.
 */
import { ChatMessage, ThinkingEffort, ToolDefinition, Usage } from '../agent/types';
import type { ImageTransformRecord, Rect } from '../agent/imageTransform';
import { sliceText } from '../text';

export type TurnStatus = 'pending' | 'running' | 'done' | 'interrupted' | 'error';

/** A locally held image attachment (data URL + optional filename). */
export interface UserAttachment {
  dataUrl: string;
  name?: string;
}

/**
 * The frozen request envelope of one conversation chain: what a send actually uses.
 *
 * It exists so that the bytes sent to the API never change behind the model's back —
 * the provider's prefix cache only hits while the prefix is byte-identical, and every
 * in-place rewrite (a re-rendered system prompt, a re-derived tool list, a rewritten
 * image block) destroys the cached prefix irreversibly.
 *
 * Stored on the node that starts the epoch and inherited downward by
 * {@link epochForNode}; a node that starts a new context (`contextBaseId`) is always
 * also the node that starts an epoch. The value is validated at read time (a
 * non-string prompt makes the envelope unusable, and the caller falls back to a live
 * render), so a stale or foreign value needs no repair pass.
 */
export interface Epoch {
  id: string;
  /** The rendered system prompt, byte for byte. Never rendered again. */
  prompt: string;
  /**
   * The tool schemas this epoch advertises, in order: a wire model must keep the
   * tools its instructions were written against. Absent on a legacy epoch (one
   * adopted at load), whose tools come from the live capability set instead.
   */
  tools?: ToolDefinition[];
  /** The model **card id** the chain runs on (never a wire model name). */
  cardId: string;
  effort: ThinkingEffort;
  /** The reply-language **name** the prompt was rendered with. */
  replyLanguage: string;
  /**
   * Which prompt this envelope was rendered from: the main agent's template
   * ({@link kind} absent or `'main'`), or the **compression node's** own template
   * (`'compress'`). Absent on every envelope stored before compression existed, so an
   * old state loads unchanged.
   *
   * It is load-bearing for the drift check (`SessionRuntime.setupState`): a chain whose
   * envelope is a compression one has to be compared against the compression template,
   * the compression tool set and no AGENTS.md section — reporting drift there would
   * claim the harness changed under a chain that is exactly what it froze.
   */
  kind?: 'main' | 'compress';
  /**
   * Endpoint facts at freeze time. They are what the drift check compares against and
   * what a diagnostic line reports; the request itself still resolves its provider,
   * key and base URL through {@link cardId}, so editing a card's endpoint shows up as
   * drift instead of silently redirecting a frozen chain.
   */
  providerId: string;
  baseUrl: string;
  wireModel: string;
  vision: boolean;
  visionTransport: 'deepseek' | 'openai';
  /** Content hashes — never version numbers: a build that changes no content is not a change. */
  agentsMdHash: string;
  templateHash: string;
  toolsetHash: string;
  frozenAt: number;
  /**
   * True when this envelope was adopted retroactively when the epoch model landed: an
   * existing chain had no stored prompt (the old code re-rendered it per request), so
   * its exact old bytes are gone. Recorded so the freeze is explainable, not so that it
   * is retried.
   */
  legacy?: boolean;
}

/**
 * Where an image content block's bytes came from — the record that makes
 * re-materialisation possible.
 *
 * A content part travels to the API, so no provenance field may hide inside it.
 * Provenance therefore lives beside the messages (`TreeNode.imageSources`), addressed
 * by position, and it is what lets a new epoch translate a `file_id` into an inline
 * `data:` URL (or the other way round) instead of dropping the image.
 */
export type ImageSource =
  | {
      kind: 'upload';
      /** The provider account that issued {@link fileId}. */
      providerId: string;
      fileId: string;
      /** Where the bytes were read from, when a local file was the origin. */
      srcPath?: string;
      /**
       * The bytes this image puts into the request — the payload actually sent, not the size
       * of the file behind it. Recorded so the chain's per-request image budget is arithmetic
       * over `imageSources` alone (what is *already* committed is what decides whether the
       * next image fits) instead of a re-read of every source file. Optional: an entry
       * stored before the budget existed simply contributes no known bytes.
       */
      bytes?: number;
      /**
       * What produced those bytes. `materialiseMessages` replays it to rebuild the **same
       * view** for a copied chain (a fork), where the transformed bytes no longer exist:
       * without it a 10 MiB source sheet would exceed the inline ceiling and the fork would
       * be handed a placeholder instead of the image the model actually saw.
       */
      transform?: ImageTransformRecord;
    }
  | {
      kind: 'inline';
      dataUrl: string;
      /** The same two fields as the upload variant above, for the same two reasons. */
      bytes?: number;
      transform?: ImageTransformRecord;
    };

/**
 * One image block's provenance inside a node's `messages`: which message, which
 * content part, and where the bytes can be found again.
 */
export interface ImageSourceEntry {
  /** Index into the owning node's `messages`. */
  messageIndex: number;
  /** Index into that message's `content` parts. */
  partIndex: number;
  source: ImageSource;
}

/**
 * The one file a call **wrote** (`write_file` / `replace_in_file` / `append_file`).
 *
 * It is read out of the call's **own arguments** when the item is created
 * (`fileAccessOf` in `cardFiles.ts`) and stored on the item rather than re-derived
 * later: the display copy of `args` is clipped (~8 KiB) and a repaint, a restart or a
 * card that arrives after the clip would otherwise lose the path — the same reason the
 * item itself stores `title` and `diff` instead of keeping only the raw call. So this is a
 * **snapshot of what the model asked for**, not a fact about the disk: the file may since
 * have moved or gone. A read is deliberately not recorded: it changes nothing, so the
 * card's file dock has no row for it.
 */
export interface FileAccess {
  /** The path exactly as the call wrote it: workspace-relative or absolute, never resolved. */
  path: string;
}

/** One entry of the UI transcript, persisted so a session restores its view. */
export interface DisplayItem {
  kind: 'user' | 'assistant' | 'tool' | 'notice' | 'background' | 'harness' | 'steer';
  id?: string;
  text?: string;
  thinking?: string;
  /**
   * `kind:'assistant'` only: this round wrote **no answer text** — everything came through
   * the reasoning channel, and the harness mirrored that reasoning into the message's
   * `content` to keep the history API-valid (`requestAssistantMessage` in `agent.ts`).
   * The card draws such an item as a banner plus the thinking itself: the text really is
   * the model's thinking, and a card that showed it as prose would claim an answer the
   * turn never got. `SessionRuntime` sets it from the `noAnswerText` event.
   */
  noAnswer?: boolean;
  noticeKind?: 'warning' | 'info';
  /**
   * `kind:'notice'` only: the block's identity while it is **updated in place** rather
   * than appended (the silent-retry marker). It travels with the item so a repaint
   * re-tags the element, and a later run's marker — which carries a different id —
   * cannot rewrite this one's block (`upsertNotice` in `media/main.js`).
   */
  noticeId?: string;
  name?: string;
  /**
   * `kind:'tool'` only: the model's own one-line label for this step (`exec_command`'s
   * required `title`). The card's step row shows it instead of the label derived
   * from the arguments — and it is stored on the item, not re-derived, because the
   * display copy of `args` is clipped (~8 KiB) and the label must survive that clip
   * and every repaint. `SessionRuntime` fills it from the call's arguments when the
   * item is created or updated; a call that carried none leaves it absent and the
   * webview falls back to its own `toolBrief()`.
   */
  title?: string;
  args?: string;
  content?: string;
  /**
   * `kind:'tool'` only: the lines this call added and removed, read by the host out of
   * its own result (`takeLineDiff` in `runtime.ts`, computed by `lineDiff` in
   * `src/tools/index.ts`), so the card's chip survives a repaint instead of being
   * recomputed from a file that has moved on. Absent for a call that changed no line and
   * for every tool that is not a file writer, and both sides then draw nothing.
   */
  diff?: { add: number; del: number };
  /**
   * `kind:'tool'` only: both sides of the file this call wrote, as the tool itself reported
   * them (`FileWriteEvent` in `src/agent/types.ts`) — the text it replaced and the text it
   * left. It is stored rather than re-read because the second write to a file destroys the
   * first one's `before`, and a repaint must show the same change the live turn did. Absent
   * on a call that wrote no file, and on an item stored before this field existed (the card
   * then falls back to the call's own arguments). Both sides are cut to the host's cap, and
   * `truncated` says so.
   */
  write?: { before: string; after: string; truncated?: boolean };
  /** `kind:'tool'` only: the file this call **wrote**, or absent. See `FileAccess`. */
  file?: FileAccess;
  /**
   * `kind:'background'` only: this notice **opens the next round** of its node (a job
   * finished while the node was idle, and the harness started a turn from the notice). It
   * is a boundary in the log rather than a step: the run above it ends here, and the round
   * below it gets its own steps. Absent on a notice delivered mid-turn, which is one step of
   * the run that was already going.
   */
  round?: boolean;
  status?: 'running' | 'done';
  /**
   * `kind:'tool'` only: the host clock (ms) when the call started running, and the
   * call's own wall-clock duration once it ended. The pair is what lets a card
   * show a ticking chip while the call runs and the frozen number afterwards —
   * including after a repaint or a restart, where no live timer exists.
   */
  startedAt?: number;
  ms?: number;
  error?: boolean;
  attachments?: UserAttachment[];
  usage?: Usage;
  /**
   * `kind:'background'` only: which producer the notice came from — a background terminal
   * or a sub-agent batch. It is stored because `kind` on a display item can only say
   * `background` (that is the *item* type), and a repaint that lost this distinction drew
   * a sub-agent batch as a terminal: wrong title, wrong viewer. Absent on an item stored by
   * a build that did not record it, where the webview falls back to the old guess.
   */
  producer?: 'background' | 'subagent' | 'session';
  /** For a background notice card: the status phrase, e.g. "finished with exit code 0". */
  doneText?: string;
  // `kind:'steer'` — a steering message the user sent into work that was still going
  // on (`docs/agents/invariants/steering.md`): `text` is the user's own words,
  // `attachments` the images that travelled with it. It is engraved in the flow where
  // it entered the history (never the pinned ask, never folded into a step group), and
  // it is **not** a `kind:'user'` item on purpose: everything after the first `user`
  // item is dropped by the renderer, so a steer stored as one would vanish on repaint.
}

/** One turn (block) in the session tree. */
export interface TreeNode {
  id: string;
  parentId: string | null;
  /** Creation order; `children[0]` is the continuation of the original chain. */
  children: string[];
  /**
   * This branch's context basis: from this node on, the message prefix sent to the
   * API contains no ancestor message at all. Only ever equal to the node's own id,
   * which is validated at read time (`contextBase()`), so it cannot go stale: a
   * foreign or unreachable value simply has no effect and needs no migration.
   */
  contextBaseId?: string;
  /**
   * This node **starts an epoch**: it carries the frozen request envelope every
   * descendant sends with (`epochForNode` walks up to the nearest one). Only set on
   * the node that starts a chain (a session's first turn, a rollover, a fork), and
   * always together with `contextBaseId === id`.
   */
  epoch?: Epoch;
  /**
   * The handoff this node's window was opened with (`startPointerHandoff` /
   * `compressHandoff` and the send below their card), when it was not the plain pointer the
   * harness writes itself.
   *
   * `'summary'` — the window was opened from a **compression card's** handoff
   * (`docs/agents/invariants/compress-node.md`): its first message starts with the handoff
   * a real turn wrote, not with the pointer. Only ever set on a `role:'resume'`
   * node, whose `handoffSummary` holds the same text. A value this build does not know is
   * simply ignored (no migration, no repair pass).
   */
  handoff?: 'summary';
  /**
   * The **handoff** this window was opened with, verbatim, when a compression turn wrote it
   * (`compressHandoff`). It is the same text the window's harness block carries —
   * stored here so a reload, and any later feature, can read the handoff as data instead
   * of parsing that block. Absent on a `Simple` (pointer) handoff, which carries the
   * harness' own pointer text instead — and absent on the card itself, which keeps its copy
   * in `handoffNote` until a send below it opens the window.
   */
  handoffSummary?: string;
  /**
   * `role:'compress'` only: the harness text the window below must receive **before** the
   * user's own message. Stored on the compression card because that window is no longer
   * opened by the compression itself: the card is created up front (Simple, no turn) or
   * filled by the compression turn (Agentic), and a later send below it opens the window
   * (`docs/agents/invariants/compress-node.md`). Non-empty means the card is **ready**: it
   * turns green and hosts the composer. Validate by value at load, like `handoffSummary`.
   */
  handoffNote?: string;
  /**
   * What this node is in a **compression chain** (`docs/agents/invariants/compress-node.md`).
   *
   * `'compress'` — a compression card C, one per Compress press, and a **boundary** between
   * two windows rather than a window of its own. In the `Agentic` answer it is a real turn
   * node: it reads the window above it (its transcript and the workspace) and answers with
   * the handoff the window below will start from, on its own frozen envelope (the
   * compression template, the read-only tool set). In the `Simple` answer **no turn runs at
   * all**: the harness writes its pointer handoff into `handoffNote` up front. Either way
   * the card is sealed until it carries that handoff (`hasHandoff`) and hosts the composer
   * from then on — the window below it is opened by a send, not by the compression.
   *
   * `'resume'` — a resume node R: a window that continues from a card C. It inherits
   * **P's** envelope (the window being compressed), not C's, and its first message is C's
   * handoff. Several windows may hang below one card (one per send, each a sibling resume
   * node), and each one is deletable on its own: the card keeps its handoff and opens
   * another window on the next send.
   *
   * Validated by value at load: an unknown role is dropped, and an old state — which has
   * no roles at all — reads as an ordinary turn node. No version bump.
   */
  role?: 'compress' | 'resume';
  /**
   * `role === 'compress'` only: the id of the window P this node compressed. Kept so a
   * reload can say what C was about without re-reading the tree, and so a diagnostic
   * names the pair. A value that names a deleted node is simply a stale label.
   */
  compressedFrom?: string;
  /**
   * `role === 'resume'` only: the window number this node was titled with
   * (`Context window {n}`, §7 of `docs/agents/invariants/compress-node.md`).
   *
   * Stored because a window is now deletable on its own, and counting the resume siblings
   * present would then hand a fresh window a number an older sibling still wears: delete
   * window 2, send again, and the count is 1. `producedWindowNumber` reads the highest
   * number any surviving sibling carries and adds one, so numbers only ever go up. A window
   * stored before this field existed has none and the count is the fallback.
   */
  windowNumber?: number;
  /**
   * Image provenance for this node's own `messages`, addressed by position. Persisted
   * beside the messages, never inside a content part (see {@link ImageSource}).
   */
  imageSources?: ImageSourceEntry[];
  /** API messages this turn contributed. Non-empty ⇒ starts with a user message. */
  messages: ChatMessage[];
  /** UI transcript for this turn. */
  displayItems: DisplayItem[];
  status: TurnStatus;
  /** Card title, derived from this turn's user prompt. */
  title: string;
  createdAt: number;
  /**
   * The **model card id** and the thinking **level name** the turn that created
   * this node ran with, recorded when the turn starts (`beginTurn`, and the
   * in-place injected turns — `SessionRuntime`) — the values, never the wire model
   * name, exactly like every other persisted model surface.
   *
   * A conversation node belongs to one branch, and that branch's history was
   * produced under one card: the card a follow-up from this node must run on. That
   * is why the model/effort selection is resolved **by ancestry** at use time
   * (a node's own values, else the nearest ancestor's, else the session's seed) and
   * not from the tab's current dropdown — switching the dropdown elsewhere must
   * never retroactively change what an older node runs on.
   *
   * Both are optional and were never stored before, so old state loads unchanged
   * (no version bump); a node without them simply inherits. `effort` is any
   * non-empty level string (each card declares its own menu, see `ThinkingEffort`);
   * a level the current card no longer offers is clamped at use time
   * (`normalizeEffort`), never repaired here.
   *
   * Deliberately **not** the same field as {@link agentModel}: that one is a
   * `kind:'agent'` sidecar's *own* card (the model a sub-agent runs on), while this
   * one belongs to a turn node and to the ancestry every descendant resolves
   * through.
   */
  model?: string;
  effort?: string;
  /**
   * The last session prompt that created this node: the sender's session and node
   * (`send_session_prompt`). `list_nodes` renders it as `from=`, and
   * `interrupt_session` reads it to decide what an agent may stop. Absent on a human
   * turn, which is also what makes that line unreachable to the kill and the boundary
   * of an unattended exchange.
   */
  lastFrom?: { sessionId: string; nodeId: string };
  /**
   * How many more inter-session rounds this line may use. Inherited from the last
   * delivery and merged as a **minimum**, so a receiver can use less than it was given
   * and can never buy more. Absent on a human-created node, which starts a fresh
   * allowance (`spinney.sessionMaxRounds` is the ceiling).
   */
  roundsAllowance?: number;
  /** Optional user-resized card bounds (px). Absent ⇒ size from CSS defaults. */
  customSize?: { w: number; h: number };
  /**
   * 'agent' = a sub-agent branch, 'bg' = a background terminal's card. Both are
   * **display-only sidecars**: they hang off to the right of their parent and are
   * never part of the API path / checkout chain.
   */
  kind?: 'turn' | 'agent' | 'bg';
  /**
   * A sidecar's completion signal has reached its reader (the parent turn saw the
   * tool result / the injected notice). Rendered as a `Delivered` badge; a turn
   * node never uses it. Set for both kinds: a background job is delivered when its
   * notice is injected, a sub-agent when its result is handed over (sync tool
   * result, async notice, or a resumed follow-up).
   */
  delivered?: boolean;
  /** 0 = main agent turn, 1 = sub-agent, 2 = sub-sub-agent (max depth). */
  agentDepth?: number;
  agentStatus?: 'running' | 'done' | 'killed' | 'error';
  /** Sub-agent's final answer / error / killed note (for the collapsed card). */
  agentSummary?: string;
  agentModel?: string;
  agentWrite?: boolean;
  /**
   * `kind:'agent'` only: the host clock (ms) when the **current** run started, and
   * the wall-clock duration of the run that ended last. A run is timed on its own
   * (a resume replaces the pair, it never accumulates), because that is exactly what
   * the caller is told in the tool result. `agentStartedAt` exists only while the run
   * is live — it is cleared when the run ends, and a restart drops it too (the run
   * did not survive), so a card can never tick for a process that is gone.
   */
  agentStartedAt?: number;
  agentElapsedMs?: number;
  /** Absolute path of this sub-agent's JSONL transcript dump (when enabled). */
  agentTranscript?: string;
  /** kind === 'bg': the session-local background task this card mirrors. */
  bgTaskId?: number;
  /** kind === 'bg': the command line (kept so the card survives a restart). */
  bgCommand?: string;
  /** kind === 'bg': terminal-state snapshot, written when the process ends. */
  bgExitCode?: number | null;
  bgKilled?: boolean;
  /**
   * `kind:'bg'` only: this job was started **detached** (`run_type: "detached"`). A
   * durable fact about how it started, written with the terminal snapshot, and the one
   * thing the window-global dock needs to leave it out (a detached job is session-wide and
   * belongs to no node). It says nothing about a lock or a notice — `backgroundTaskDetached`
   * still reads the live task for the `shared` badge.
   */
  bgDetached?: boolean;
  bgElapsedMs?: number;
  /** kind === 'bg': last ~800 chars of output, captured at the terminal state. */
  bgOutputTail?: string;
  /**
   * `kind:'bg'` only: the user removed this record from the **window-global terminal
   * dock** (`#term-dock`). It is a field on the record, not a separate list, so it
   * survives a reload with the session — and it is **not** the tree's delete: the
   * card stays where it is (its terminal state, its `Delivered` badge, its place in
   * the owning node's grid), only the dock stops listing it. Two removal gestures,
   * two meanings, deliberately not one flag used twice. A **running** job can never
   * be dismissed, so a live job is always listed.
   */
  bgDockDismissed?: true;
}

/**
 * Where a session's title came from: 'provisional' = derived from the first
 * message, 'auto' = written by the automatic namer, 'manual' = an explicit
 * rename (sidebar command or the `rename_session` tool). Absent on sessions
 * stored before automatic naming existed — treated as provisional.
 */
export type TitleSource = 'provisional' | 'auto' | 'manual';

/** A persisted conversation: a tree of turns plus the checked-out node. */
export interface AgentSession {
  id: string;
  title: string;
  /** Origin of `title` (see `TitleSource`); absent ⇒ 'provisional'. */
  titleSource?: TitleSource;
  /** A manual rename locked the title: the automatic namer must never touch it. */
  titleLocked?: boolean;
  /**
   * When the model named this session (the once-only gate: `shouldAutoTitle` is false
   * from here on). Absent ⇒ never named by the model — a session from before automatic
   * naming, or one whose only title so far was the heuristic fallback. The old
   * `titleAutoNodes` growth counter is gone; a stored one is simply ignored.
   */
  titleAutoAt?: number;
  createdAt: number;
  updatedAt: number;
  nodes: Record<string, TreeNode>;
  /**
   * The session is a **forest**: every tree root, in creation order. A fork appends a
   * second root instead of rewriting the first, so the tree a user leaves behind keeps
   * the bytes (and therefore the provider cache entry) it was built with. Empty for an
   * empty session.
   */
  rootIds: string[];
  /** Currently checked-out node = the parent of the next prompt. */
  activeNodeId: string | null;
  /** Transcript entries that belong to no turn (e.g. a notice on an empty session). */
  orphanItems: DisplayItem[];
  /**
   * Set when this session's chains were adopted **retroactively** by `SessionRuntime`
   * (`legacy` epochs): the setup they were built with is gone, so the freeze is a
   * one-time approximation, not a reproduction (`docs/agents/plans/session-epoch.md` §7).
   */
  legacyEpoch?: boolean;
  /**
   * The session's own model / thinking-effort **seed**: the values a session whose
   * nodes have no card of their own starts from. The live model of a conversation
   * is a property of the **node** (`TreeNode.model` / `TreeNode.effort`, resolved
   * by ancestry in `SessionRuntime.cardIdForNode`), because a branch's history was
   * produced under one card; this pair is only the last link of that chain — the
   * first turn of a fresh session — and what an explicit dropdown pick still writes
   * back here (so a reload and a new session start where the user left off).
   * Absent ⇒ the session follows the global defaults: the persisted
   * `spinney.runtimeConfig` record, then the `spinney.model` / `spinney.thinkingEffort`
   * settings. A pick is additionally anchored to the value it was made under
   * (`*FromSettings`), so editing that value retires the pick: the new value wins
   * once it changes, exactly like the global record's rule (see
   * `ChatViewProvider.loadRuntimeConfig`). Both fields are optional and were
   * never stored before P4, so old state loads unchanged (no version bump).
   *
   * Both values are indirections, never wire spellings: {@link model} is a **model
   * card id** (a GUID resolved through `src/agent/models.ts`, so renaming a card
   * or repointing it at another wire name never invalidates a stored pick) and
   * {@link effort} is a free-form **level string** the card offered at the time.
   * A level the current card no longer offers is not repaired here, only at use
   * time (`normalizeEffort`).
   */
  model?: string;
  effort?: ThinkingEffort;
  /**
   * The `spinney.model` value in force when `model` was picked (retirement
   * anchor). It is a card id too — the one the setting named back then.
   */
  modelFromSettings?: string;
  /**
   * The retirement anchor for `effort`: the card's `defaultEffort` in force when
   * the level was picked. Re-seeding the card's default level therefore retires
   * an older pick, the same way editing `spinney.model` retires a model pick.
   */
  effortFromSettings?: string;
}

export interface StoredState {
  version: number;
  activeSessionId: string;
  sessions: AgentSession[];
}

export const STORED_STATE_VERSION = 2;

/** Shape of the pre-tree (v1) persisted state, kept for migration only. */
interface LegacySession {
  id?: string;
  title?: string;
  createdAt?: number;
  updatedAt?: number;
  messages?: ChatMessage[];
  displayItems?: DisplayItem[];
}

interface LegacyState {
  activeSessionId?: string;
  sessions?: LegacySession[];
}

/** Opaque id generator (session ids and node ids share the shape). */
export function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** First line of a prompt, clipped, used as the node card title. */
export function titleFromPrompt(text: string): string {
  const first = (text || '').trim().split('\n')[0].trim();
  return sliceText(first || 'Turn', 80);
}

/** Plain text of a message's content (text parts joined; images ignored). */
export function messageText(content: ChatMessage['content']): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .filter(Boolean)
    .join(' ');
}

/**
 * A stored reasoning level, or undefined when it is absent/garbage.
 *
 * A level is free-form — each model card declares its own menu of them — so this
 * deliberately keeps **any** non-empty string and never vets the value against a
 * fixed list. A level the current card does not offer is not an error to drop
 * here: it is repaired at *use* time by `normalizeEffort` (`src/agent/models.ts`),
 * which clamps it onto the card's own menu (or that card's `defaultEffort`).
 * Rejecting unknown-looking levels at load time would instead silently lose a
 * pick made on a card the user has since switched away from and back.
 */
function asThinkingEffort(value: unknown): ThinkingEffort | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * The session's own model seed, or `undefined` when it must follow the defaults.
 * The seed is what a session whose nodes recorded no card of their own starts
 * from, so this is the *last* link of the per-node resolution chain — not the
 * live selection any more (see `SessionRuntime.cardIdForNode`). A pick only counts
 * while it still shadows the value it was made under: editing `spinney.model` is
 * an explicit choice too, so it retires a pick made before the edit — the same
 * rule `loadRuntimeConfig` applies to the global record, here applied per session.
 * Both the pick and `settingModel` are card ids, so the comparison is an identity
 * check, never a wire-name match.
 */
export function sessionModelPick(session: AgentSession, settingModel: string): string | undefined {
  if (!session.model) {
    return undefined;
  }
  return session.modelFromSettings === undefined || session.modelFromSettings === settingModel
    ? session.model
    : undefined;
}

/**
 * `sessionModelPick` for the reasoning level. `settingEffort` is the anchor to
 * compare the pick against — the card's `defaultEffort` in force when the level
 * was picked (`session.effortFromSettings`) — and the returned level is the
 * free-form string the session chose; the caller clamps it onto the current
 * card's own menu (`normalizeEffort` in `src/agent/models.ts`), because a level
 * a card once offered need not be on its menu any more.
 */
export function sessionEffortPick(session: AgentSession, settingEffort: string): ThinkingEffort | undefined {
  if (!session.effort) {
    return undefined;
  }
  return session.effortFromSettings === undefined || session.effortFromSettings === settingEffort
    ? session.effort
    : undefined;
}

export function createNode(
  id: string,
  parentId: string | null,
  title: string,
  status: TurnStatus,
): TreeNode {
  return {
    id,
    parentId,
    children: [],
    messages: [],
    displayItems: [],
    status,
    title,
    createdAt: Date.now(),
  };
}

/**
 * Link a node into the tree and check it out. Registers a new forest root when this
 * node has no parent and appends it to the parent's `children` otherwise.
 */
export function attachNode(session: AgentSession, node: TreeNode): void {
  session.nodes[node.id] = node;
  const parent = node.parentId ? session.nodes[node.parentId] : undefined;
  if (parent) {
    // A turn continuation is the main-chain spine: keep it before any sidecar
    // (`kind === 'agent'` sub-agent / `kind === 'bg'` background card) sibling, so
    // sidecars branch off to the side instead of being confused with a
    // conversational branch.
    if (isSidecar(node)) {
      parent.children.push(node.id);
    } else {
      const firstSidecar = parent.children.findIndex((c) => isSidecar(session.nodes[c]));
      if (firstSidecar === -1) {
        parent.children.push(node.id);
      } else {
        parent.children.splice(firstSidecar, 0, node.id);
      }
    }
  } else {
    // The parent is gone (corrupted or legacy state). Keep the node reachable by
    // attaching it under the first root instead of leaving it orphaned: an unreachable
    // node would still become the checkout point and silently blank the history.
    node.parentId = null;
    const rootId = session.rootIds[0];
    const root = rootId ? session.nodes[rootId] : undefined;
    if (!root) {
      if (!session.rootIds.includes(node.id)) {
        session.rootIds.unshift(node.id);
      }
    } else if (root.id !== node.id && !root.children.includes(node.id)) {
      root.children.push(node.id);
    }
  }
  session.activeNodeId = node.id;
  session.updatedAt = Date.now();
}

/**
 * Node ids from the root down to `nodeId` (empty when the node is unknown).
 *
 * This is the **display** path: which cards the view expands, what `path`
 * describes, what the transcript meta records. `contextBaseId` never cuts it (it
 * only decides where the *API prefix* starts, see `pathMessages` and
 * `docs/agents/invariants/context-rollover.md`).
 */
export function pathIds(session: AgentSession, nodeId: string | null): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let cur = nodeId;
  while (cur && !seen.has(cur)) {
    const node = session.nodes[cur];
    if (!node) {
      break;
    }
    seen.add(cur);
    out.push(cur);
    cur = node.parentId;
  }
  return out.reverse();
}

/**
 * The context basis of a branch: the nearest ancestor-or-self that starts a
 * window. `undefined` when no node on the path (root → `nodeId`) opens one, and
 * the whole path is sent.
 *
 * The self-equality test (`n.contextBaseId === n.id`) **is** the validation, and
 * that is why no migration or repair pass is ever needed: a stored value that
 * names a foreign node, a node further down another branch, or a node deleted
 * since simply never matches, so the cut is a no-op and the full chain goes out —
 * exactly as if the field were absent. Only a node naming *itself* can open a
 * window, and that reading is always taken fresh from the data here, so nothing
 * can go stale (see `docs/agents/invariants/context-rollover.md` §1/§2).
 */
export function contextBase(session: AgentSession, nodeId: string | null): string | undefined {
  const ids = pathIds(session, nodeId);
  for (let i = ids.length - 1; i >= 0; i--) {
    const n = session.nodes[ids[i]];
    if (n && n.contextBaseId === n.id) return n.id;
  }
  return undefined;
}

/**
 * The frozen envelope a node sends with: the nearest ancestor-or-self that starts an
 * epoch. `undefined` when no node on the path carries one — a chain that predates the
 * epoch model, or a node built outside it — and the caller then falls back to the live
 * rendering, exactly as the harness did before epochs existed.
 *
 * Validation is by shape, taken fresh from the data: an envelope whose `prompt` is not
 * a string is ignored, so a truncated or foreign value can never make a request fail.
 * The nearest one wins, which is what makes a fork's new root override everything
 * above it.
 */
export function epochForNode(session: AgentSession, nodeId: string | null): Epoch | undefined {
  const ids = pathIds(session, nodeId);
  for (let i = ids.length - 1; i >= 0; i--) {
    const n = session.nodes[ids[i]];
    if (n && n.epoch && typeof n.epoch.prompt === 'string') {
      return n.epoch;
    }
  }
  return undefined;
}

/**
 * The node that owns the envelope {@link epochForNode} returns — the node a fork
 * copies from, a diagnostic names, and the webview badges. `undefined` for a chain with
 * no epoch.
 */
export function epochNodeId(session: AgentSession, nodeId: string | null): string | undefined {
  const ids = pathIds(session, nodeId);
  for (let i = ids.length - 1; i >= 0; i--) {
    const n = session.nodes[ids[i]];
    if (n && n.epoch && typeof n.epoch.prompt === 'string') {
      return n.id;
    }
  }
  return undefined;
}

/** The flat API history of a branch: `[system, ...messages from the context base
 * down to the node]` — so every turn node's messages from the node's context base
 * (`contextBase()`, root without a rollover) down to `nodeId`; the ancestors above
 * a window-starting node are **not** sent (see
 * `docs/agents/invariants/context-rollover.md` §1).
 *
 * `pathIds()` (display: the cards, `path`, the transcript meta) is deliberately
 * NOT cut — `contextBaseId` decides which nodes' messages are *sent*, it never
 * moves or hides a card.
 *
 * Sidecar nodes (`kind === 'agent'` sub-agents, `kind === 'bg'` background cards)
 * are display-only — a sub-agent's conversation is a separate history and must
 * never be concatenated into the parent's, and a background card has none. */
export function pathMessages(session: AgentSession, nodeId: string | null): ChatMessage[] {
  const ids = pathIds(session, nodeId);
  const base = contextBase(session, nodeId);
  const out: ChatMessage[] = [];
  for (const id of ids.slice(base ? ids.indexOf(base) : 0)) {
    const node = session.nodes[id];
    if (node && !isSidecar(node)) {
      out.push(...node.messages);
    }
  }
  return out;
}

/** The usage of the turn's last message (attached by the provider to the last item). */
export function nodeUsage(node: TreeNode): Usage | undefined {
  for (let i = node.displayItems.length - 1; i >= 0; i--) {
    const usage = node.displayItems[i].usage;
    if (usage) {
      return usage;
    }
  }
  return undefined;
}

/**
 * The **prompt-cache hit rate** of one node's own requests, as a percentage: every `usage`
 * the turn attached, combined (`hit / (hit + miss)`) — never the last one alone, because a
 * turn with a tool loop made several requests and all of them are this card's.
 *
 * `undefined` when **no** request of the node reported the two DeepSeek cache fields: an
 * endpoint that sends none (OpenAI's `prompt_tokens_details.cached_tokens` is a different
 * key this build does not read, and a local server often sends only `prompt_tokens`), a turn
 * that never completed (a Stop or a failure before the first usage landed), a `kind:'bg'`
 * job card, or a compression card whose `Simple` answer ran no turn at all.
 *
 * That is **not** 0%: a request that reported `hit = 0` beside a full miss is known, and
 * reads as 0. The caller therefore has to tell the two apart — the card's outline keeps the
 * theme's accent when this is undefined, and goes red when it is a real 0
 * (`docs/agents/invariants/chat-tree.md`, the card's outline colour).
 */
export function nodeCacheRate(node: Pick<TreeNode, 'displayItems'>): number | undefined {
  const total = nodeUsageTotal(node);
  const hit = total?.prompt_cache_hit_tokens ?? 0;
  const miss = total?.prompt_cache_miss_tokens ?? 0;
  const denom = hit + miss;
  return denom > 0 ? (hit / denom) * 100 : undefined;
}

/**
 * The node's **own** token totals: every `usage` its turn attached, summed field by field.
 * This is what the card's docked bar reads (`meta.usage`), so the bar counts the whole card
 * rather than the last request — a tool loop made several, and the bar and its rate must speak
 * about the same set of requests.
 *
 * The two cache fields are summed only from the usages that reported them, and are **left out**
 * of the result when none did — `nodeCacheRate` reads that absence as "unknown", which is not
 * 0 %. `undefined` when the node has no usage at all (a turn that has not been counted yet, a
 * `kind:'bg'` card).
 *
 * This is deliberately **not** `nodeUsage`, which answers "the last request", and is what the
 * window-fill estimate (`chainPromptTokens`) and the transcript dumps want.
 */
export function nodeUsageTotal(node: Pick<TreeNode, 'displayItems'>): Usage | undefined {
  let prompt = 0;
  let completion = 0;
  let total = 0;
  let hit = 0;
  let miss = 0;
  let any = false;
  let cache = false;
  for (const item of node.displayItems) {
    const usage = item.usage;
    if (!usage) {
      continue;
    }
    any = true;
    prompt += usage.prompt_tokens ?? 0;
    completion += usage.completion_tokens ?? 0;
    total += usage.total_tokens ?? 0;
    if (typeof usage.prompt_cache_hit_tokens === 'number' || typeof usage.prompt_cache_miss_tokens === 'number') {
      cache = true;
      hit += usage.prompt_cache_hit_tokens ?? 0;
      miss += usage.prompt_cache_miss_tokens ?? 0;
    }
  }
  if (!any) {
    return undefined;
  }
  return cache
    ? {
        prompt_tokens: prompt,
        completion_tokens: completion,
        total_tokens: total,
        prompt_cache_hit_tokens: hit,
        prompt_cache_miss_tokens: miss,
      }
    : { prompt_tokens: prompt, completion_tokens: completion, total_tokens: total };
}

/** Follow the newest child chain from `fromId` down to a leaf. Sidecars
 * (`kind === 'agent'` / `'bg'`) are skipped: they are display-only and must never
 * become the checked-out node (their history is not in the API path). */
export function leafOf(session: AgentSession, fromId: string | null): string | null {
  const seen = new Set<string>();
  let cur = fromId;
  while (cur && session.nodes[cur] && !seen.has(cur)) {
    seen.add(cur);
    const kids = session.nodes[cur].children.filter((id) => !isSidecar(session.nodes[id]));
    if (kids.length === 0) {
      return cur;
    }
    cur = kids[kids.length - 1];
  }
  return cur && session.nodes[cur] ? cur : null;
}

/**
 * A display-only sidecar card (`'agent'` sub-agent / `'bg'` background terminal).
 * Sidecars hang to the right of their parent, are never checked out, never
 * contribute to the API path, and never count as a conversational branch.
 */
export function isSidecar(node: TreeNode | undefined): boolean {
  return node?.kind === 'agent' || node?.kind === 'bg';
}

/** True when this card is a **compression node** — the turn that writes a handoff. */
export function isCompressNode(node: TreeNode | undefined): boolean {
  return node?.role === 'compress';
}

/**
 * A compression card that already carries the handoff its window starts from. From this
 * moment the card is **ready**: it shows the composer and a send below it opens the window.
 */
export function hasHandoff(node: TreeNode | undefined): boolean {
  return node?.role === 'compress' && typeof node.handoffNote === 'string' && node.handoffNote.length > 0;
}

/**
 * The **first** window a compression card produced, when it has one. A card is not sealed by
 * it: several windows may hang below one card, one per send, each a sibling resume node
 * (`docs/agents/invariants/compress-node.md`). What every send needs is the card's
 * `handoffNote` (`hasHandoff`), and this helper only names the oldest window for the places
 * that report on the chain.
 */
export function resumeChildOf(session: AgentSession, nodeId: string): TreeNode | undefined {
  const node = session.nodes[nodeId];
  for (const id of node?.children ?? []) {
    const child = session.nodes[id];
    if (child && child.role === 'resume') {
      return child;
    }
  }
  return undefined;
}

/**
 * A branch: `nodeId` plus every descendant (sub-agent sidecars included),
 * depth-first. An unknown id yields `[]`; the walk is cycle-safe.
 */
export function branchIds(session: AgentSession, nodeId: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const stack = [nodeId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const node = session.nodes[id];
    if (!node || seen.has(id)) {
      continue;
    }
    seen.add(id);
    out.push(id);
    for (const child of node.children) {
      stack.push(child);
    }
  }
  return out;
}

/**
 * Detach a branch (the node and its whole subtree) from the session: the nodes
 * are dropped, the parent's `children` is unlinked, and the checked-out node
 * falls back to the parent when it was inside the removed subtree — or to
 * `null` when the root itself was removed (the tree is then empty, exactly like
 * a fresh session). Returns the removed node ids so the caller can drop the
 * matching transcript dumps on disk. Pure data: the caller still owns the agent
 * history and the repaint.
 */
export function detachBranch(session: AgentSession, nodeId: string): string[] {
  const ids = branchIds(session, nodeId);
  if (ids.length === 0) {
    return ids;
  }
  const removed = new Set(ids);
  const parentId = session.nodes[nodeId].parentId;
  for (const id of ids) {
    delete session.nodes[id];
  }
  const parent = parentId ? session.nodes[parentId] : undefined;
  if (parent) {
    parent.children = parent.children.filter((childId) => !removed.has(childId));
  }
  if (session.rootIds.some((id) => removed.has(id))) {
    // A deleted subtree swallowed one or more forest roots.
    session.rootIds = session.rootIds.filter((id) => !removed.has(id));
  }
  if (session.activeNodeId && removed.has(session.activeNodeId)) {
    // Standing on a node we just removed: the next prompt branches from the
    // parent again (or the session is empty).
    session.activeNodeId = parent ? parent.id : null;
  }
  session.updatedAt = Date.now();
  return ids;
}

/**
 * Heal a session loaded from storage: drop the system prompt out of node
 * messages, downgrade a turn that was still running when the extension host went
 * away, drop empty placeholder nodes, unlink dangling children, and re-pick the
 * root / checked-out node when they no longer exist.
 */
export function pruneSession(session: AgentSession): void {
  if (!Array.isArray(session.orphanItems)) {
    session.orphanItems = [];
  }
  for (const node of Object.values(session.nodes)) {
    if (!Array.isArray(node.messages)) {
      node.messages = [];
    }
    if (node.messages.some((m) => m.role === 'system')) {
      // The system prompt is synthesized per activation; a stored one would be
      // stale (wrong model identity) and duplicated on the next request.
      node.messages = node.messages.filter((m) => m.role !== 'system');
    }
    if (!Array.isArray(node.displayItems)) {
      node.displayItems = [];
    }
    if (!Array.isArray(node.children)) {
      node.children = [];
    }
    if (node.status === 'running' || node.status === 'pending') {
      // The turn never finished; its message slice may be missing. Keeping the
      // node as interrupted keeps the user prompt and the partial transcript.
      node.status = 'interrupted';
    }
    // A sub-agent that was still running when the host went away is gone; mark its
    // card killed so a resumed follow-up does not double-run a live branch. Its
    // timer dies with it: a live start clock with no process behind it would make
    // the card tick forever.
    if (node.kind === 'agent' && node.agentStatus === 'running') {
      node.agentStatus = 'killed';
    }
    if (node.kind === 'agent') {
      node.agentStartedAt = undefined;
    }
    // A background card survives a restart as a record (D1), but its process does
    // not: the hub is in-memory and tore every job down on dispose. Never leave a
    // card claiming to run, and never leave one waiting for a notice that can no
    // longer be delivered.
    if (node.kind === 'bg') {
      node.delivered = true;
    }
    // A sidecar with no content at all is a placeholder from a half-built state;
    // a `bg` card is kept as long as it mirrors a real job (`bgTaskId`).
    if (
      node.messages.length === 0 &&
      node.displayItems.length === 0 &&
      node.children.length === 0 &&
      node.bgTaskId === undefined
    ) {
      delete session.nodes[node.id];
    }
  }
  for (const node of Object.values(session.nodes)) {
    node.children = node.children.filter((childId) => !!session.nodes[childId]);
  }
  if (!session.rootIds || !Array.isArray(session.rootIds)) {
    session.rootIds = [];
  }
  session.rootIds = session.rootIds.filter((id) => !!session.nodes[id]);
  // Re-pick the forest when the stored list no longer describes it — the roots are
  // simply the nodes nobody claims as a child, oldest first.
  if (session.rootIds.length === 0) {
    session.rootIds = computeRootIds(session);
  }
  if (!session.activeNodeId || !session.nodes[session.activeNodeId]) {
    session.activeNodeId = leafOf(session, session.rootIds[0] ?? null);
  }
}

/**
 * The forest's roots, in creation order: every node nobody claims as a child — or
 * whose parent is gone. The stored list is a cache of this; recomputing is how it heals.
 */
export function computeRootIds(session: AgentSession): string[] {
  return Object.values(session.nodes)
    .filter((n) => !n.parentId || !session.nodes[n.parentId])
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((n) => n.id);
}

/**
 * Heal **one** stored session back to the tree model: an entry of a Memento row, and —
 * through `SessionStore`'s `normalize` hook — the shape a session file holds. A tree
 * session is normalized field by field (which is where a pre-forest `rootId` becomes
 * `rootIds`), a pre-tree flat one is split at its user messages. `null` for anything that
 * is not an object, so a caller can keep whatever fallback it has.
 */
export function normalizeSession(raw: unknown): AgentSession | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const entry = raw as AgentSession & LegacySession;
  return entry.nodes ? normalizeTreeSession(entry) : fromLegacySession(entry);
}

/**
 * Read persisted state and normalize it to the tree model. Pre-tree (v1)
 * sessions are converted by splitting their flat message list at each user
 * message; the transcript items are re-attached by walking both lists in
 * parallel (best effort — interrupt and background notices are user messages
 * without a matching user bubble, so the two lists do not line up exactly).
 */
export function migrateState(raw: unknown): {
  activeSessionId: string;
  sessions: AgentSession[];
  migrated: boolean;
} {
  const state = (raw ?? {}) as Partial<StoredState> & LegacyState;
  const rawSessions = Array.isArray(state.sessions) ? state.sessions : [];
  let migrated = false;
  const sessions: AgentSession[] = [];
  for (const entry of rawSessions as unknown[]) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    if (!(entry as AgentSession).nodes) {
      migrated = true;
    }
    const session = normalizeSession(entry);
    if (session) {
      sessions.push(session);
    }
  }
  const activeSessionId = typeof state.activeSessionId === 'string' ? state.activeSessionId : '';
  return { activeSessionId, sessions, migrated };
}

/**
 * Read a stored epoch back. An envelope whose `prompt` is not a string is dropped
 * entirely instead of being repaired: a half-read prompt is worse than none, because
 * the caller's fallback (a live render) is at least coherent.
 */
function normalizeEpoch(raw: unknown): Epoch | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const e = raw as Partial<Epoch>;
  if (typeof e.prompt !== 'string') {
    return undefined;
  }
  return {
    id: typeof e.id === 'string' && e.id ? e.id : newId(),
    prompt: e.prompt,
    tools: Array.isArray(e.tools) ? (e.tools as ToolDefinition[]) : undefined,
    cardId: typeof e.cardId === 'string' ? e.cardId : '',
    effort: asThinkingEffort(e.effort) ?? 'none',
    replyLanguage: typeof e.replyLanguage === 'string' ? e.replyLanguage : '',
    providerId: typeof e.providerId === 'string' ? e.providerId : '',
    baseUrl: typeof e.baseUrl === 'string' ? e.baseUrl : '',
    wireModel: typeof e.wireModel === 'string' ? e.wireModel : '',
    vision: e.vision === true,
    visionTransport: e.visionTransport === 'deepseek' ? 'deepseek' : 'openai',
    // Which template rendered it. Optional and by value: `'compress'` or nothing, so an
    // envelope stored by a build without compression reads as the main agent's own.
    kind: e.kind === 'compress' ? 'compress' : undefined,
    agentsMdHash: typeof e.agentsMdHash === 'string' ? e.agentsMdHash : '',
    templateHash: typeof e.templateHash === 'string' ? e.templateHash : '',
    toolsetHash: typeof e.toolsetHash === 'string' ? e.toolsetHash : '',
    frozenAt: typeof e.frozenAt === 'number' ? e.frozenAt : Date.now(),
    legacy: e.legacy === true ? true : undefined,
  };
}

/**
 * Read a persisted transform back, or `undefined` when anything about it is unreadable.
 *
 * Deliberately **all-or-nothing**: the numbers describe a decode that already happened, so a
 * record missing one cannot be completed by guessing — and a half-read one would let
 * `materialiseMessages` rebuild a view that was never sent to the provider. The image's own
 * provenance is unaffected: only the transform is dropped, never invented.
 */
function normalizeTransform(raw: unknown): ImageTransformRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const t = raw as Partial<ImageTransformRecord>;
  const sides = [t.targetMaxSide, t.sourceWidth, t.sourceHeight, t.width, t.height];
  if (sides.some((n) => typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n) || n <= 0)) {
    return undefined;
  }
  let rect: Rect | undefined;
  if (t.rect !== undefined) {
    const r = t.rect as Partial<Rect> | undefined;
    if (!r || typeof r !== 'object') {
      return undefined;
    }
    const corners = [r.x, r.y, r.w, r.h];
    if (corners.some((n) => typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n) || n < 0)) {
      return undefined;
    }
    if (r.w === 0 || r.h === 0) {
      return undefined;
    }
    rect = { x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number };
  }
  return {
    rect,
    targetMaxSide: t.targetMaxSide as number,
    sourceWidth: t.sourceWidth as number,
    sourceHeight: t.sourceHeight as number,
    width: t.width as number,
    height: t.height as number,
  };
}

/** A stored byte count, or undefined: a byte count is a whole non-negative number or nothing. */
function normalizeImageBytes(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : undefined;
}

/** Read a node's image provenance back, dropping anything malformed or unaddressed. */
function normalizeImageSources(raw: unknown): ImageSourceEntry[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: ImageSourceEntry[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const e = entry as Partial<ImageSourceEntry>;
    const messageIndex = typeof e.messageIndex === 'number' ? e.messageIndex : -1;
    const partIndex = typeof e.partIndex === 'number' ? e.partIndex : -1;
    const s = e.source as ImageSource | undefined;
    if (messageIndex < 0 || partIndex < 0 || !s || typeof s !== 'object') {
      continue;
    }
    // The bytes and the transform are optional and additive (no version bump, exactly like
    // `imageSources` itself was): an unreadable one is dropped and never guessed at, while the
    // entry keeps its provenance — a source whose byte count is lost still re-materialises.
    const bytes = normalizeImageBytes(s.bytes);
    const transform = normalizeTransform(s.transform);
    if (s.kind === 'upload' && typeof s.fileId === 'string' && s.fileId) {
      out.push({
        messageIndex,
        partIndex,
        source: {
          kind: 'upload',
          providerId: typeof s.providerId === 'string' ? s.providerId : '',
          fileId: s.fileId,
          srcPath: typeof s.srcPath === 'string' ? s.srcPath : undefined,
          bytes,
          transform,
        },
      });
    } else if (s.kind === 'inline' && typeof s.dataUrl === 'string' && s.dataUrl) {
      out.push({ messageIndex, partIndex, source: { kind: 'inline', dataUrl: s.dataUrl, bytes, transform } });
    }
  }
  return out.length > 0 ? out : undefined;
}

function normalizeTreeSession(raw: AgentSession & { rootId?: string | null }): AgentSession {
  const session: AgentSession = {
    id: raw.id || newId(),
    title: raw.title || 'New session',
    titleSource:
      raw.titleSource === 'auto' || raw.titleSource === 'manual' || raw.titleSource === 'provisional'
        ? raw.titleSource
        : undefined,
    titleLocked: raw.titleLocked === true ? true : undefined,
    titleAutoAt: typeof raw.titleAutoAt === 'number' ? raw.titleAutoAt : undefined,
    createdAt: raw.createdAt || Date.now(),
    updatedAt: raw.updatedAt || Date.now(),
    nodes: {},
    rootIds: Array.isArray(raw.rootIds)
      ? raw.rootIds.filter((id) => typeof id === 'string')
      : raw.rootId
        ? [raw.rootId]
        : [],
    activeNodeId: raw.activeNodeId ?? null,
    orphanItems: Array.isArray(raw.orphanItems) ? raw.orphanItems : [],
    legacyEpoch: raw.legacyEpoch === true ? true : undefined,
  };
  // The session's model/effort **seed** (the last link of the per-node card
  // resolution): absent in every state stored before the seed existed, so an old
  // session simply follows the global defaults (no version bump needed). Anything
  // unreadable is dropped instead of being trusted: `model` must be a non-empty
  // string (a card id — a card that is gone simply resolves to the default at use
  // time), and `effort` any non-empty level. The level is deliberately *not*
  // checked against the catalog here: a level the current card does not offer is
  // clamped at use time by `normalizeEffort`, so healing can never throw away a
  // pick that a card switch (away and back) would restore.
  session.model = typeof raw.model === 'string' && raw.model ? raw.model : undefined;
  session.effort = asThinkingEffort(raw.effort);
  session.modelFromSettings =
    typeof raw.modelFromSettings === 'string' ? raw.modelFromSettings : undefined;
  session.effortFromSettings =
    typeof raw.effortFromSettings === 'string' ? raw.effortFromSettings : undefined;
  // Both anchors are opaque strings compared for identity only: `modelFromSettings`
  // is a card id, `effortFromSettings` a card's default level. A value that no
  // longer matches simply retires the pick — nothing to repair here.
  for (const [id, node] of Object.entries(raw.nodes ?? {})) {
    const n: TreeNode = {
      id,
      parentId: node.parentId ?? null,
      children: Array.isArray(node.children) ? node.children.slice() : [],
      messages: Array.isArray(node.messages) ? node.messages : [],
      displayItems: Array.isArray(node.displayItems) ? node.displayItems : [],
      status: node.status ?? 'done',
      title: node.title || '',
      createdAt: node.createdAt || Date.now(),
      customSize: node.customSize && typeof node.customSize.w === 'number' && typeof node.customSize.h === 'number'
        ? { w: node.customSize.w, h: node.customSize.h }
        : undefined,
      // The context-window marker: optional, so a state stored before it existed
      // loads unchanged (no version bump). A value that is not this node's own id
      // is ignored at read time by `contextBase()`, so it needs no repair here.
      contextBaseId: typeof node.contextBaseId === 'string' ? node.contextBaseId : undefined,
      // The frozen request envelope: kept verbatim, and validated at read time by
      // `epochForNode` (an envelope whose prompt is not a string is ignored). Nothing
      // here re-renders it — that is the whole point of the field.
      epoch: normalizeEpoch(node.epoch),
      // The handoff a rollover was asked for (`'summary'` only so far). Optional and
      // validated by value: an unknown one is dropped, so an older build reading a newer
      // state simply sees the default pointer handoff.
      handoff: node.handoff === 'summary' ? 'summary' : undefined,
      // The summary text that handoff produced, when it could be written. Stored beside the
      // messages (the harness block carries the same text) so a reload shows exactly what the
      // new window was given, and so a later feature can read the summary without parsing
      // the harness block. String-only validation: anything else is dropped, never repaired.
      handoffSummary: typeof node.handoffSummary === 'string' && node.handoffSummary ? node.handoffSummary : undefined,
      // The handoff a compression card carries for the window below it. Same string-only
      // validation as `handoffSummary`: a value that is not a non-empty string is a card that
      // is not ready, never a repaired one — an empty note would open a window on nothing.
      handoffNote: typeof node.handoffNote === 'string' && node.handoffNote ? node.handoffNote : undefined,
      // What this node is in a compression chain — by value, like every other optional
      // field: an unknown role is dropped, and a state stored before compression existed
      // (no roles at all) reads as an ordinary turn node.
      role: node.role === 'compress' || node.role === 'resume' ? node.role : undefined,
      compressedFrom: typeof node.compressedFrom === 'string' && node.compressedFrom ? node.compressedFrom : undefined,
      // The window number a resume window was titled with — a positive integer or nothing,
      // never repaired. A window stored before it existed loads without one, and
      // `producedWindowNumber` falls back to counting its siblings.
      windowNumber:
        typeof node.windowNumber === 'number' && Number.isFinite(node.windowNumber) && node.windowNumber >= 1
          ? Math.floor(node.windowNumber)
          : undefined,
      imageSources: normalizeImageSources(node.imageSources),
      // The card/level this turn ran with: healed exactly like the other optional
      // strings on a node, so a state stored before them loads unchanged (no version
      // bump). A card id that no longer names a card resolves to the default at use
      // time, and a level the card no longer offers is clamped there too — neither
      // is dropped here, so a card switch away and back never loses a pick.
      model: typeof node.model === 'string' && node.model ? node.model : undefined,
      effort: asThinkingEffort(node.effort),
    };
    // Who prompted this node, and what is left of the exchange budget it carries. Both
    // are **authority**, not display: `interrupt_session` decides what an agent may stop
    // by `lastFrom`, so a reload that dropped it would hand every old line back as
    // "started by a human" and take away the agent's ability to end its own work.
    // Validated field by field — a malformed record is dropped rather than repaired.
    n.lastFrom =
      node.lastFrom &&
      typeof node.lastFrom.sessionId === 'string' &&
      typeof node.lastFrom.nodeId === 'string'
        ? { sessionId: node.lastFrom.sessionId, nodeId: node.lastFrom.nodeId }
        : undefined;
    n.roundsAllowance =
      typeof node.roundsAllowance === 'number' && Number.isFinite(node.roundsAllowance) && node.roundsAllowance >= 0
        ? node.roundsAllowance
        : undefined;
    n.kind = node.kind === 'agent' ? 'agent' : node.kind === 'bg' ? 'bg' : undefined;
    n.delivered = node.delivered === true ? true : undefined;
    n.agentDepth = typeof node.agentDepth === 'number' ? node.agentDepth : undefined;
    n.agentStatus = (node.agentStatus as TreeNode['agentStatus']) ?? undefined;
    n.agentSummary = typeof node.agentSummary === 'string' ? node.agentSummary : undefined;
    n.agentModel = typeof node.agentModel === 'string' ? node.agentModel : undefined;
    n.agentWrite = typeof node.agentWrite === 'boolean' ? node.agentWrite : undefined;
    n.agentStartedAt = typeof node.agentStartedAt === 'number' ? node.agentStartedAt : undefined;
    n.agentElapsedMs = typeof node.agentElapsedMs === 'number' ? node.agentElapsedMs : undefined;
    n.agentTranscript = typeof node.agentTranscript === 'string' ? node.agentTranscript : undefined;
    n.bgTaskId = typeof node.bgTaskId === 'number' ? node.bgTaskId : undefined;
    n.bgCommand = typeof node.bgCommand === 'string' ? node.bgCommand : undefined;
    n.bgExitCode = typeof node.bgExitCode === 'number' || node.bgExitCode === null ? node.bgExitCode : undefined;
    n.bgKilled = typeof node.bgKilled === 'boolean' ? node.bgKilled : undefined;
    n.bgElapsedMs = typeof node.bgElapsedMs === 'number' ? node.bgElapsedMs : undefined;
    n.bgOutputTail = typeof node.bgOutputTail === 'string' ? node.bgOutputTail : undefined;
    // The dock's removal list, persisted on the record it removes (see
    // `TreeNode.bgDockDismissed`): `true` or absent, never anything else.
    n.bgDockDismissed = node.bgDockDismissed === true ? true : undefined;
    session.nodes[id] = n;
  }
  pruneSession(session);
  return session;
}

function fromLegacySession(raw: LegacySession): AgentSession {
  // A pre-tree session has no seed either: `model` / `effort` stay absent, so the
  // migrated session starts from the global defaults exactly like a session that
  // never touched the dropdown.
  const session: AgentSession = {
    id: raw.id || newId(),
    title: raw.title || 'New session',
    createdAt: raw.createdAt || Date.now(),
    updatedAt: raw.updatedAt || Date.now(),
    nodes: {},
    rootIds: [],
    activeNodeId: null,
    orphanItems: [],
  };

  // Split the flat history at every user message. A slice always starts with a
  // user message; anything before the first one (there should be nothing but
  // the system prompt) has no turn to belong to and is dropped.
  const slices: ChatMessage[][] = [];
  for (const message of raw.messages ?? []) {
    if (message.role === 'system') {
      continue;
    }
    if (message.role === 'user') {
      slices.push([message]);
    } else if (slices.length > 0) {
      slices[slices.length - 1].push(message);
    }
  }

  const ordered: TreeNode[] = [];
  let prev: TreeNode | null = null;
  for (const slice of slices) {
    const node = createNode(newId(), prev ? prev.id : null, titleFromPrompt(messageText(slice[0].content)), 'done');
    node.messages = slice;
    session.nodes[node.id] = node;
    if (prev) {
      prev.children.push(node.id);
    } else {
      session.rootIds = [node.id];
    }
    prev = node;
    ordered.push(node);
  }
  session.activeNodeId = prev ? prev.id : null;

  // Re-attach the transcript: a user item advances to the next turn.
  let cursor = -1;
  for (const item of raw.displayItems ?? []) {
    if (item.kind === 'user') {
      cursor++;
    }
    if (cursor < 0 || cursor >= ordered.length) {
      session.orphanItems.push(item);
    } else {
      ordered[cursor].displayItems.push(item);
    }
  }
  return session;
}
