/**
 * Shared type definitions for the agent harness.
 * The message shapes are compatible with the OpenAI-style chat completion
 * protocol that DeepSeek exposes.
 */

export type Role = 'system' | 'user' | 'assistant' | 'tool';

/**
 * How much effort the model should spend reasoning before answering.
 *
 * Free-form on purpose: each **model card** declares its own menu of levels (the
 * Model Card Tree page owns that list), so the level a request carries is
 * whatever the card — and the session's pick on it — says. The one reserved
 * value is `none` ({@link NO_EFFORT} in `models.ts`), which omits the
 * `reasoning_effort` parameter entirely (API default) and keeps the effort
 * sentence out of the system prompt. An unknown string is the provider's to
 * reject, exactly like an unknown model name.
 */
export type ThinkingEffort = string;

/** A single content part for multimodal (image) user messages. */
export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: string } }
  /** An image uploaded to the DeepSeek Files API, referenced by its file_id. */
  | { type: 'file'; file_id: string };

/** A file uploaded to the DeepSeek Files API (POST /files). */
export interface UploadedFile {
  id: string;
  filename: string;
  bytes: number;
}

/**
 * Detect the image MIME type from magic bytes. DeepSeek detects image format
 * from actual content (not the filename or declared MIME), so this is used only
 * for a friendly local check / to set the upload's content type. Returns null
 * for anything that is not a supported format (JPEG, PNG, GIF, WebP).
 */
export function detectImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

/** CRC32 table for PNG chunk validation (computed once). */
const CRC_TABLE: readonly number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/**
 * Exported for `pngCodec.ts`: a PNG chunk is only trustworthy if its CRC checks out, and
 * the codec both verifies the CRCs it reads and stamps the ones it writes — one
 * implementation of the polynomial, in the file that already had it.
 */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Big-endian u32 at `off` — the PNG chunk/IHDR field width. Exported with {@link crc32}. */
export function readU32BE(bytes: Uint8Array, off: number): number {
  return ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0;
}

/** Walk a PNG's chunks and verify every CRC and the IEND terminator. */
function pngIntegrityError(bytes: Uint8Array): string | null {
  let off = 8;
  while (off + 8 <= bytes.length) {
    const len = readU32BE(bytes, off);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    if (off + 12 + len > bytes.length) {
      return `truncated PNG (${type} chunk overruns the file)`;
    }
    const dataEnd = off + 8 + len;
    if (readU32BE(bytes, dataEnd) !== crc32(bytes.subarray(off + 4, dataEnd))) {
      return `corrupt PNG (bad CRC in the ${type} chunk)`;
    }
    off = dataEnd + 4;
    if (type === 'IEND') {
      return null;
    }
  }
  return 'corrupt PNG (missing IEND chunk)';
}

/**
 * A structural integrity check on top of the magic-byte detection. Returns a
 * human-readable reason when the bytes are a truncated/corrupt image that
 * `detectImageMime` alone would accept (e.g. a PNG with a bad chunk CRC), or
 * null when the image is well-formed. DeepSeek rejects such files with a 400.
 */
export function imageIntegrityError(bytes: Uint8Array): string | null {
  if (detectImageMime(bytes) === 'image/png') {
    return pngIntegrityError(bytes);
  }
  return null;
}

export interface ChatMessage {
  role: Role;
  content: string | ContentPart[] | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
  /** Internal reasoning emitted by reasoner models (sent back for multi-turn). */
  reasoning_content?: string | null;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required?: string[];
    };
  };
}

/** Token usage reported by the API (including DeepSeek cache metrics). */
export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
}

/** A single SSE "data:" payload from the streaming chat completion. */
export interface StreamChunk {
  id?: string;
  choices?: Array<{
    index: number;
    delta?: {
      role?: string;
      content?: string;
      reasoning_content?: string;
      tool_calls?: Array<{
        index: number;
        id?: string;
        type?: string;
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: Usage;
}

/** Events emitted by the agent and forwarded to the webview. */
export type AgentEvent =
  | { type: 'status'; text: string }
  | { type: 'streamDelta'; content: string }
  | { type: 'reasoningDelta'; content: string }
  | { type: 'assistantDone' }
  /**
   * This round produced **no answer text at all**: everything it wrote arrived on the
   * reasoning channel. `requestAssistantMessage` mirrors that reasoning into the
   * message's `content` so the history stays API-valid, and this event is how the
   * display layer learns that the text it would otherwise have to show as an answer is
   * the model's own thinking: the card says so instead of filing it as a step.
   */
  | { type: 'noAnswerText' }
  | { type: 'usage'; usage: Usage }
  | {
      /** A tool call's arguments are being drafted (streamed incrementally). */
      type: 'toolCallDelta';
      /** Stable discriminator for this tool call within the message (its stream index). */
      index: number;
      /** The tool-call id, if the stream has provided it yet. */
      id?: string;
      /** Incremental fragment of the tool *name* (append to the running value). */
      name?: string;
      /** Incremental fragment of the tool's JSON *arguments* (append to the running value). */
      args?: string;
    }
  | {
      type: 'toolStart';
      id: string;
      name: string;
      args: string;
      /** The stream index this tool call was drafted under (used to reconcile a live card). */
      index?: number;
      /** Host clock (ms) when the call started running (drives the UI's elapsed chip). */
      startedAt: number;
    }
  | {
      type: 'toolEnd';
      id: string;
      name: string;
      content: string;
      /** Wall-clock duration of the call, in ms. */
      ms: number;
    }
  /**
   * A steering message really entered the history: the loop pushed it as a `user`
   * message at the boundary, and this is the provider's cue to put the bubble in the
   * card. `id` is the identity the provider gave the steer when it queued it. A steer
   * the turn ended before delivering emits nothing — the provider gets it back from
   * `Agent.takePendingSteers()` and returns it to the composer.
   */
  | { type: 'steerDelivered'; id: number }
  | { type: 'done' }
  | { type: 'interrupted' }
  | {
      /**
       * A whole-request re-issue after a transient model-call failure. The
       * history is re-sent exactly as it stands (plus, when output had already
       * started streaming, the half-written output as the model's own assistant
       * message), so the model is told nothing — this event exists only so the
       * UI can show that the same request is being made again.
       */
      type: 'retry';
      /** The re-issue this turn is about to make, 1-based. */
      attempt: number;
      /** How many re-issues one turn may make in total. */
      max: number;
    }
  | { type: 'error'; message: string };

/**
 * The `title` argument `exec_command` requires — the only tool schema that carries
 * it. It is a **display** argument only: the tool body ignores it, and
 * `SessionRuntime` copies it onto the turn's `DisplayItem` (`title`) so the card's
 * one-line step row shows that sentence instead of the one derived from the command
 * — which matters because the arguments are clipped for the UI (~8 KiB) and the
 * label must survive a repaint. Every other tool derives its row from the arguments
 * and declares no `title`.
 *
 * It is a **template**: `{titleLanguage}` is filled by {@link withToolTitleLanguage}
 * with the sentence naming the reply language, so the visible step row follows
 * `spinney.replyLanguage` like the answer does — in the language's own name and tag,
 * substituted into the schema bytes the request actually sends. Nothing else may
 * substitute it: a description that reached the model with the placeholder still in
 * it would be an instruction to write a literal `{…}`.
 */
export const TOOL_TITLE_DESCRIPTION =
  'Required: the sentence the folded step row shows instead of the command — one short human line, at most about 60 characters (for example "Running the test suite"). {titleLanguage}';

/** The placeholder {@link withToolTitleLanguage} fills. */
const TITLE_LANGUAGE_SLOT = '{titleLanguage}';

/**
 * The one place the `exec_command` title description is rendered for a language, and
 * the one place it is applied to a tool list.
 *
 * `language` is the resolved reply-language **name** (`replyLanguageName`) and `tag`
 * its BCP-47 tag when one is known (`replyLanguageTag`) — the pair the prompt's
 * `## Language` line is built from, so the schema and the prompt name the same
 * language: `Write it in Simplified Chinese (zh-Hans), the language your reply to
 * the user is in.` A language with no tag renders the name alone.
 *
 * Every path that sends tool schemas must go through here — `Agent.getTools()` and
 * `SessionRuntime.liveToolSchemas()` — so the frozen envelope and the drift check
 * hash are computed from the same bytes. The returned array shares every tool it does
 * not touch, and the one it does is **copied**, so a second agent on another language
 * can never inherit this one's sentence.
 */
export function withToolTitleLanguage(
  tools: ToolDefinition[],
  language: string,
  tag?: string,
): ToolDefinition[] {
  const name = (language || '').trim() || 'English';
  const known = (tag || '').trim();
  const label = known ? `${name} (${known})` : name;
  const sentence = `Write it in ${label}, the language your reply to the user is in.`;
  return tools.map((tool) => {
    if (tool.function.name !== 'exec_command') {
      return tool;
    }
    const properties = tool.function.parameters.properties as Record<string, unknown>;
    const title = properties.title as { type?: string; description?: string } | undefined;
    if (!title || typeof title.description !== 'string') {
      return tool;
    }
    return {
      ...tool,
      function: {
        ...tool.function,
        parameters: {
          ...tool.function.parameters,
          properties: {
            ...tool.function.parameters.properties,
            title: { ...title, description: title.description.split(TITLE_LANGUAGE_SLOT).join(sentence) },
          },
        },
      },
    };
  });
}

/**
 * One file a tool **wrote**, with both sides of the change.
 *
 * It is reported by the tool itself, at the moment it has the two strings in hand and the
 * bytes are already on disk — never re-read by the host: a re-read races the next writer, and
 * a reader that arrives after the next call has already lost the side this was the point of.
 */
export interface FileWriteEvent {
  /** The absolute path the tool resolved and wrote. */
  path: string;
  /** What the file held before the write; `''` for a file that did not exist. */
  before: string;
  /** What the tool left on disk. */
  after: string;
}

/**
 * The context a tool body is given: today, the one way to say "I wrote this file".
 *
 * It is optional in every direction — a registry with no sink passes nothing, and a tool
 * that never writes ignores it — so a tool stays a plain function of its arguments for
 * everything else.
 */
export interface ToolRunContext {
  /**
   * Report a completed write. Called **after** the bytes are on disk, by the three writers
   * only, so a call that failed (or refused its arguments) records nothing.
   */
  onFileWritten?(change: FileWriteEvent): void;
}

/** A tool that the agent can invoke. */
export interface AgentTool {
  definition: ToolDefinition;
  execute(args: Record<string, unknown>, signal?: AbortSignal, ctx?: ToolRunContext): Promise<string>;
}
