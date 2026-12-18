/**
 * steer.ts — the steering-message primitives, shared by the agent loop, the tools
 * and the session runtime.
 *
 * A steering message is the user's interjection into work that is still going on:
 * it is pushed into the same conversation at the next boundary, and it cuts the
 * **current step** short (the request being streamed, or the tool call in flight).
 * That cut is deliberately not a Stop: the turn keeps running, nothing is cancelled
 * in the union-kill sense, and the work the turn started stays reachable.
 *
 * The one thing that has to travel through a signal is the **reason**: an abort
 * raised by a steering message is told apart from Stop's abort by
 * {@link STEER_ABORT}, so `exec_command` can move a running foreground command to
 * the background instead of killing it, `spawn_agents` can let its batch escape to
 * the async delivery path instead of killing its children, and the agent loop can
 * keep going where a Stop would end the turn.
 */
import { ContentPart } from './types';

/**
 * The abort reason a steering message carries. Compared by identity, so no other
 * abort can be mistaken for it; `AbortController.abort(STEER_ABORT)` and
 * `signal.reason === STEER_ABORT` are the whole protocol.
 */
export const STEER_ABORT: unique symbol = Symbol('spinney.steer');

/** True when this signal was aborted by a steering message, never by Stop. */
export function isSteerAbort(signal: AbortSignal | undefined | null): boolean {
  return !!signal && signal.aborted && (signal as AbortSignal & { reason?: unknown }).reason === STEER_ABORT;
}

/**
 * The one model-facing opening every steering message carries. Deliberately English
 * and not localized: it is the contract the model reads, not a sentence the user
 * sees.
 *
 * It has to say three things the raw user text cannot: that this is an interjection
 * rather than a new conversation, that the work is still in progress (so nothing the
 * model already did is void), and that everything it started is still reachable
 * (tools, running background jobs, sub-agents — including resuming a finished one
 * with `send_agent_message`). The `[Harness]` lead is load-bearing too: the rollover
 * carry-over skips `[Harness`-prefixed user messages, so a steer can never be
 * mistaken for the user's last request.
 */
export const STEER_PREAMBLE =
  '[Harness] The user sent this steering message for the work on this node; it is an interjection, ' +
  'not a new conversation. The work continues: your tools, the background jobs you started and your ' +
  'sub-agents are still available (a finished sub-agent can be resumed with send_agent_message), and ' +
  'the user may send more steering messages. Apply this message and carry on from where you were.';

/**
 * The model-facing lead a steering message is composed with: the preamble, then the
 * user's own words (absent when the steer carried images only). Model-facing, so not
 * localized, like the preamble itself.
 */
export function steerLead(userText: string): string {
  const text = userText.trim();
  return text ? `${STEER_PREAMBLE}\n\n${text}` : STEER_PREAMBLE;
}

/**
 * The tool response for a call a steering message cut before it started. Every
 * `tool_call_id` of the batch must still have a `tool` message, or the API refuses
 * the next request, and a call that never ran has to say so in as many words.
 */
export const STEER_NOT_RUN_TEXT = '[not run: the user sent a steering message before this call started]';

/**
 * The tool response for a call a steering message aborted while it was running: the
 * tool could not report its own outcome (its signal was cut), so the loop states it.
 */
export const STEER_INTERRUPTED_TEXT =
  '[interrupted: the user sent a steering message while this call was running]';

/** One steering message queued into a running turn. */
export interface SteerEntry {
  /**
   * The identity the provider gave it (and the display item it will become). An entry
   * that never reached the history is handed back by this id, so the user's text can
   * return to the composer.
   */
  id: number;
  /** What the model receives: a plain text (preamble included), or text + image parts. */
  content: string | ContentPart[];
}
