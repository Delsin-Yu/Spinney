/*
 * mock-provider.mjs — a scripted DeepSeek-compatible endpoint for the simulation harness.
 *
 * DEV-ONLY (`.vscodeignore` drops `tools/**`), never runs in CI, no tokens, no real
 * network: it listens on 127.0.0.1 and answers from a fixed script.
 *   node tools/sim/mock-provider.mjs [--port <n>] [--log <file>] [--fixture <dir>] [--delay <ms>]
 *                                   [--script storm|steps|plain] [--workspace <dir>] [--print-settings]
 *
 * THE THREE SCRIPTS (`--script`)
 *   `storm` (default) — the customer's fan-out; what `tools/sim/run.mjs` drives.
 *   `steps` — the shape of a real turn, for clicking through the GUI: a fake thinking block, one
 *             read-only tool per round (`list_dir`, then `read_file`, both filtered against the
 *             tools the request actually advertises), a step line per round, and a closing
 *             summary whose `agreement` line compares the card named by the **frozen prompt**
 *             with the model the request was sent as. A fork under the wrong card shows up as a
 *             MISMATCH in the transcript, with no log reading.
 *   `plain` — one short text line per request and no tools at all.
 *   `--print-settings` prints the provider / two-card JSON that points a window at this endpoint
 *   (a `mock` provider id, so pasting it into a working profile leaves the built-in row alone).
 *
 * WHAT IT REPRODUCES
 *   The load that produced the customer's symptoms: a session whose main agent runs
 *   whole-tree searches over a big multi-component workspace, then fans out **15
 *   read-only sub-agents**, each of which runs its own whole-tree searches. The scripts
 *   are chosen to hit the two worst shapes: a hit-heavy scan that must complete
 *   (`capped=none`) and a **hitless** whole-tree scan, which is the case that cost up to
 *   17.6 s each in the customer's log.
 *
 * WHY IT IS SHAPED THIS WAY
 *   - The round index is derived from the request itself — the number of assistant
 *     messages carrying `tool_calls` — so the mock is stateless and can serve 15
 *     concurrent conversations without bookkeeping (each sub-agent counts its own
 *     rounds).
 *   - The main agent and a sub-agent are told apart by the advertised tool list: only the
 *     main agent gets `create_session` (`SessionRuntime` calls `setCanSessions(true)` for
 *     it and never for a sub-agent), so a fan-out round can never be replayed into a child
 *     and recursion stays one level deep.
 *   - A request that advertises **no tools** is always answered with a plain message:
 *     a session-title or summary completion can never be fed a tool call.
 *   - It must never be the bottleneck: answers are written as fast as the socket takes
 *     them (`--delay` is for deliberately overlapping requests in `--selftest`).
 *
 * THE REQUEST LOG (JSONL, one line per request, written when the response closes)
 *   { seq, method, path, kind, auth, bytes, start, end, ms, concurrency, stream, round,
 *     tool, agents }
 *   `auth` is a boolean — whether an `Authorization` header was present. The header's
 *   value is never recorded.
 *
 * ONE-TIME PRECONDITIONS
 *   None for this file. The window it serves is launched by tools/sim/run.mjs; a missing
 *   API key in that window shows up here as `auth: false` on every request.
 */
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEVER_MATCHES, SEARCH_TOKEN } from './fixture.mjs';

/** The harness's own marker so a log line is self-explaining. */
export const SIM_MODEL = 'sim-model';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (part && typeof part === 'object' && typeof part.text === 'string' ? part.text : '')).join(' ');
  }
  return '';
}

/** Every text fragment of a request, tool arguments included. */
function requestText(body) {
  const parts = [];
  for (const message of Array.isArray(body?.messages) ? body.messages : []) {
    parts.push(textOf(message?.content));
    for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) {
      parts.push(String(call?.function?.name ?? ''), String(call?.function?.arguments ?? ''));
    }
  }
  return parts.join('\n');
}

/**
 * Assistant messages that carried tool calls **since this conversation's simulation prompt**:
 * the round index.
 *
 * Counting from the start of the request would be wrong for the case this harness most needs
 * — a fan-out driven *inside an existing session*, whose history already holds hundreds of
 * tool-call rounds. The first measured big-state run answered `round: 403` and the storm never
 * happened: the mock thought the plan was long over. The marker in the prompt ("[sim:fanout]",
 * "[sim:sub NN]") is the start of the simulated conversation; a request without one counts
 * from the beginning, as before.
 */
function roundIndex(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  let start = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const text = textOf(messages[i]?.content);
    if (text.includes('[sim:fanout]') || /\[sim:sub \d+\]/.test(text)) {
      start = i + 1;
      break;
    }
  }
  let rounds = 0;
  for (let i = start; i < messages.length; i++) {
    const message = messages[i];
    if (message && message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length) rounds++;
  }
  return rounds;
}

function toolNames(body) {
  return (Array.isArray(body?.tools) ? body.tools : []).map((tool) => tool?.function?.name).filter(Boolean);
}

/**
 * The fixture path a sub-agent should search. **Not** parsed out of the request: the
 * sub-agent's instruction does carry it, but a conversation accumulates earlier tool
 * results, and the fixture's own generated lines contain backticks (`doc` files look like
 * ``- `t_123` — …``), so a text extraction greedily swallows result lines and produces an
 * invalid path — which is exactly how the first measured storm ended up exercising nothing
 * (`Error: no such file or directory: <path> — …`, 30 wasted calls). The mock knows where
 * the fixture is; it says so.
 */
function searchPathFrom(_body, fallback) {
  return fallback;
}

/** The 15 fan-out instructions, each naming itself and the fixture. */
export function subAgentSpecs(fixtureRoot) {
  const components = ['chart-engine', 'cjk-typography', 'vendor-tables'];
  return Array.from({ length: 15 }, (_, i) => ({
    // `write` is REQUIRED by `spawn_agents`, and `false` is what makes each child a
    // read-only sub-agent (the shape the customer's storm used).
    write: false,
    instruction:
      `[sim:sub ${String(i).padStart(2, '0')}] Read-only investigation of the ${components[i % components.length]} ` +
      `component. Run one whole-tree search_files for \`${SEARCH_TOKEN}\` under \`${fixtureRoot}\` (no glob, default ` +
      `maxResults), then one for \`${NEVER_MATCHES}\`, then read \`README.md\` there, then reply with the match count in one line.`,
  }));
}

/**
 * Pick this request's answer.
 *
 * @returns {{round:number, tool:{name:string,args:object}|null, text:string, note:string}}
 */
export function chooseReply(body, fixtureRoot) {
  const names = toolNames(body);
  const round = roundIndex(body);
  if (names.length === 0) {
    return { round, tool: null, text: 'sim: ok', note: 'no tools advertised — never a tool call' };
  }
  const isMain = names.includes('create_session');
  const text = requestText(body);
  const isSub = /\[sim:sub \d+\]/.test(text);
  const root = searchPathFrom(body, fixtureRoot);
  if (isMain) {
    const main = [
      { tool: { name: 'search_files', args: { pattern: SEARCH_TOKEN, path: root, maxResults: 300 } }, note: 'main 1: hit-heavy whole-tree scan' },
      { tool: { name: 'search_files', args: { pattern: NEVER_MATCHES, path: root } }, note: 'main 2: hitless whole-tree scan (the expensive case)' },
      { tool: { name: 'read_file', args: { path: 'README.md' } }, note: 'main 3: one small read' },
      // `spawn_agents` is the MAIN agent's tool; `spawn_readonly_agents` belongs to a
      // read-only parent spawning depth-2 children and is refused here
      // (`Error: this agent may not spawn sub-agents …`, measured).
      { tool: { name: 'spawn_agents', args: { agents: subAgentSpecs(root), mode: 'sync' } }, note: 'main 4: fan out 15 read-only sub-agents' },
    ];
    const step = main[round];
    if (step) return { round, tool: step.tool, text: '', note: step.note };
    return { round, tool: null, text: 'sim: fan-out complete.', note: 'main closing answer' };
  }
  const sub = isSub ? [
    { tool: { name: 'search_files', args: { pattern: SEARCH_TOKEN, path: root, maxResults: 300 } }, note: 'sub 1: whole-tree scan' },
    { tool: { name: 'search_files', args: { pattern: NEVER_MATCHES, path: root } }, note: 'sub 2: hitless whole-tree scan' },
    { tool: { name: 'read_file', args: { path: 'README.md' } }, note: 'sub 3: one small read' },
  ] : main.slice(0, 3);
  const step = sub[round];
  if (step) return { round, tool: step.tool, text: '', note: step.note };
  return { round, tool: null, text: 'sim: sub-agent report complete.', note: 'sub closing answer' };
}

/**
 * The round of the **current user turn**: assistant messages carrying tool calls since the
 * last `user` message.
 *
 * Stateless on purpose, like `roundIndex`: a fork copies the history above it and a resume
 * appends to it, and both must start their own plan at 0 rather than inheriting the source
 * turn's count. Counting from the last user message is what makes that true without the mock
 * remembering anything.
 */
function turnRound(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  let start = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') {
      start = i + 1;
      break;
    }
  }
  let rounds = 0;
  for (let i = start; i < messages.length; i++) {
    const message = messages[i];
    if (message && message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length) rounds++;
  }
  return rounds;
}

/**
 * The card name the **frozen prompt** carries, quoted out of `messages[0]`.
 *
 * This is the point of the `steps` script: the identity line is rendered from
 * `cardDisplayName(card)` when the epoch was frozen, so echoing it next to the request's own
 * `model` puts "what the envelope says" and "who is answering" in one visible sentence. A chain
 * that inherited the wrong frozen setup, or a fork whose copies kept the source tree's card, shows
 * up as a MISMATCH line in the transcript itself.
 */
function identityOf(body) {
  const system = (Array.isArray(body?.messages) ? body.messages : []).find((m) => m?.role === 'system');
  const match = /You are currently running on the "(.+?)" model\./.exec(textOf(system?.content));
  return match ? match[1] : '';
}

/** The reasoning level the frozen prompt declares, `''` when the level is `none`. */
function effortOf(body) {
  const system = (Array.isArray(body?.messages) ? body.messages : []).find((m) => m?.role === 'system');
  const match = /Your reasoning effort is currently set to "(.+?)"\./.exec(textOf(system?.content));
  return match ? match[1] : '';
}

/** The first candidate that exists under `workspace`, or `undefined`. */
function firstExisting(workspace, candidates) {
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(path.join(workspace, candidate))) return candidate;
    } catch {
      /* an unreadable candidate is just a miss */
    }
  }
  return undefined;
}

/**
 * The two read-only steps of the GUI script, filtered by **what this request advertises**.
 *
 * A request whose `tools` is empty (a session title, a summary completion) or which is given a
 * tool set without either read-only reader (a compression node, a read-only sub-agent) must not be
 * answered with a tool call at all, exactly like the storm script's no-tools rule: a tool call the
 * registry does not hold would come back as an error row instead of a step.
 */
function stepPlan(workspace, advertised) {
  const dir = firstExisting(workspace, ['src/chat', 'src', 'docs', '.']);
  const file = firstExisting(workspace, ['README.md', 'package.json', 'AGENTS.md', 'tools/sim/mock-provider.mjs']);
  const plan = [];
  if (dir !== undefined && advertised.has('list_dir')) {
    plan.push({
      tool: { name: 'list_dir', args: { path: dir } },
      summary: `listing \`${dir}\``,
      note: `list the entries of ${dir}`,
    });
  }
  if (file !== undefined && advertised.has('read_file')) {
    plan.push({
      tool: { name: 'read_file', args: { path: file, endLine: 12 } },
      summary: `reading the first 12 lines of \`${file}\``,
      note: `read the head of ${file}`,
    });
  }
  return plan;
}

/** The final message of a `steps` turn: what answered, and whether the two identities agree. */
function stepsSummary(wireModel, identity, effort, steps) {
  const agree = identity !== '' && identity.includes(wireModel);
  const verdict = identity === ''
    ? 'no identity line — the request carried no frozen prompt'
    : agree
      ? 'OK — the frozen prompt names the model this request was sent as'
      : `MISMATCH — the frozen prompt says "${identity}", this request was sent as "${wireModel}"`;
  return [
    '## Summary',
    '',
    `- wire model: \`${wireModel}\``,
    `- frozen prompt identity: ${identity === '' ? '(none)' : `\`${identity}\``}`,
    `- reasoning effort: ${effort === '' ? '`none`' : `\`${effort}\``}`,
    `- tool steps: ${steps}`,
    `- agreement: ${verdict}`,
    '',
    'Nothing here cost anything: the answer is the local mock provider\'s.',
  ].join('\n');
}

/**
 * The `steps` script: a thinking block, one read-only tool per round with a step line, then a
 * final summary — the shape a real model's turn has, so the card's thought, its step rows and its
 * closing markdown are all exercised.
 */
export function stepsReply(body, opts = {}) {
  const wireModel = String(body?.model || SIM_MODEL);
  const identity = identityOf(body);
  const effort = effortOf(body);
  const advertised = new Set(toolNames(body));
  const round = turnRound(body);
  const workspace = opts.workspace || process.cwd();
  const plan = stepPlan(workspace, advertised);
  if (plan.length === 0) {
    return {
      round,
      tool: null,
      thinking: '',
      text: stepsSummary(wireModel, identity, effort, 0),
      note: 'no readable tool advertised — one plain answer, so the turn ends',
    };
  }
  const step = plan[round];
  if (step) {
    return {
      round,
      tool: step.tool,
      thinking:
        `This request names the model "${wireModel}" and its frozen prompt says "${identity || '(nothing)'}". ` +
        `Step ${round + 1} of ${plan.length}: ${step.note}, which is the cheapest real thing to do here.`,
      text: `**Step ${round + 1}/${plan.length}** — ${step.summary}.\n\n`,
      note: step.note,
    };
  }
  return {
    round,
    tool: null,
    thinking: `Both steps came back. Nothing else needs reading, so I will report and stop.`,
    text: stepsSummary(wireModel, identity, effort, plan.length),
    note: 'closing summary',
  };
}

/** The `plain` script: no tools, no thinking, one short line per request. */
export function plainReply(body, seq) {
  const wireModel = String(body?.model || SIM_MODEL);
  const identity = identityOf(body);
  const agree = identity === '' ? 'no identity' : identity.includes(wireModel) ? 'identity ok' : `identity MISMATCH (${identity})`;
  return {
    round: turnRound(body),
    tool: null,
    thinking: '',
    text: `[${wireModel}] ok #${seq} — ${agree}`,
    note: 'plain answer',
  };
}

function sseChunks(reply, model, seq) {
  const base = { id: `sim-${seq}`, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model };
  const chunks = [{ ...base, choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] }];
  // The fake thinking block, in pieces: the webview renders `reasoning_content` deltas as the
  // thought above the answer, so this is what exercises that view without a reasoner model.
  if (reply.thinking) {
    const text = String(reply.thinking);
    const third = Math.max(1, Math.floor(text.length / 3));
    for (const piece of [text.slice(0, third), text.slice(third, third * 2), text.slice(third * 2)].filter(Boolean)) {
      chunks.push({ ...base, choices: [{ index: 0, delta: { reasoning_content: piece }, finish_reason: null }] });
    }
  }
  // The answer text first, then the call: a round that does both is what the `steps` script is
  // for (a step line **and** the tool it announces), while the storm's tool rounds carry no text.
  const answer = reply.text || (reply.tool ? '' : 'sim: ok');
  if (answer) {
    const half = Math.max(1, Math.floor(answer.length / 2));
    for (const piece of [answer.slice(0, half), answer.slice(half)].filter(Boolean)) {
      chunks.push({ ...base, choices: [{ index: 0, delta: { content: piece }, finish_reason: null }] });
    }
  }
  if (reply.tool) {
    const args = JSON.stringify(reply.tool.args);
    // The client accumulates by index: the name arrives once, the arguments in pieces.
    chunks.push({
      ...base,
      choices: [
        {
          index: 0,
          delta: { tool_calls: [{ index: 0, id: `sim_call_${seq}`, type: 'function', function: { name: reply.tool.name, arguments: '' } }] },
          finish_reason: null,
        },
      ],
    });
    const half = Math.max(1, Math.floor(args.length / 2));
    for (const piece of [args.slice(0, half), args.slice(half)].filter(Boolean)) {
      chunks.push({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: piece } }] }, finish_reason: null }] });
    }
  }
  chunks.push({ ...base, choices: [{ index: 0, delta: {}, finish_reason: reply.tool ? 'tool_calls' : 'stop' }] });
  chunks.push({ ...base, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  return chunks;
}

function jsonBody(reply, model, seq) {
  const message = { role: 'assistant', content: reply.text || (reply.tool ? null : 'sim: ok') };
  if (reply.thinking) {
    message.reasoning_content = String(reply.thinking);
  }
  if (reply.tool) {
    message.tool_calls = [{ id: `sim_call_${seq}`, type: 'function', function: { name: reply.tool.name, arguments: JSON.stringify(reply.tool.args) } }];
  }
  return {
    id: `sim-${seq}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message, finish_reason: reply.tool ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  };
}

/**
 * Start the mock. Everything is optional.
 *
 * @returns {Promise<{port:number,url:string,logFile:string,stats:object,entries:Function,close:Function}>}
 */
export async function startMock(options = {}) {
  const logFile = path.resolve(options.log || path.join(process.cwd(), '.spinney', 'sim', 'mock-requests.jsonl'));
  const fixtureRoot = options.fixtureRoot || path.join(process.cwd(), '.spinney', 'sim', 'workspace');
  const delayMs = Number(options.delayMs) || 0;
  // Which script answers a chat request: `storm` (the customer's fan-out, the default this
  // harness was built for), `steps` (thinking + read-only tool steps + a summary, for clicking
  // through the GUI) or `plain` (one text line, no tools at all).
  const script = options.script === 'steps' || options.script === 'plain' ? options.script : 'storm';
  /** Where the `steps` script looks for a directory and a file to name: the window's own root. */
  const workspace = path.resolve(options.workspace || process.cwd());
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  try {
    fs.writeFileSync(logFile, '');
  } catch {
    /* append-only is fine too */
  }

  const stats = { requests: 0, peakConcurrency: 0, authSeen: false, authMissing: 0, streamed: 0, sync: 0, aborted: 0, byTool: {}, toolCalls: {}, script };
  let inflight = 0;
  let seq = 0;

  const log = (entry) => {
    try {
      fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
    } catch {
      /* never let a log break a response */
    }
  };
  const json = (res, status, payload) => {
    const text = JSON.stringify(payload);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text) });
    res.end(text);
  };
  const readBody = (req) =>
    new Promise((resolve) => {
      const parts = [];
      req.on('data', (chunk) => parts.push(chunk));
      req.on('end', () => resolve(Buffer.concat(parts)));
      req.on('error', () => resolve(Buffer.concat(parts)));
    });

  const server = http.createServer(async (req, res) => {
    const entry = {
      seq: ++seq,
      method: req.method,
      path: req.url,
      auth: Boolean(req.headers.authorization),
      bytes: 0,
      start: Date.now(),
      startedAt: new Date().toISOString(),
      concurrency: ++inflight,
    };
    stats.requests++;
    stats.peakConcurrency = Math.max(stats.peakConcurrency, entry.concurrency);
    if (entry.auth) stats.authSeen = true;
    else stats.authMissing++;
    let logged = false;
    const finishLog = (aborted) => {
      if (logged) return;
      logged = true;
      entry.end = Date.now();
      entry.ms = entry.end - entry.start;
      entry.aborted = aborted === true;
      if (entry.aborted) stats.aborted++;
      inflight--;
      log(entry);
    };
    res.on('close', () => finishLog(!res.writableEnded));

    const url = String(req.url || '/').split('?')[0];
    let body = {};
    try {
      const raw = await readBody(req);
      entry.bytes = raw.length;
      if (raw.length) body = JSON.parse(raw.toString('utf8'));
    } catch {
      entry.parseError = true;
    }

    if (req.method === 'GET' && url.endsWith('/user/balance')) {
      entry.kind = 'balance';
      json(res, 200, { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '100.00', granted_balance: '100.00', topped_up_balance: '0.00' }] });
      finishLog(false);
      return;
    }
    if (req.method === 'GET' && url.endsWith('/__sim/stats')) {
      entry.kind = 'stats';
      json(res, 200, { ...stats, inflight, logFile, fixtureRoot });
      finishLog(false);
      return;
    }
    if (req.method === 'POST' && url.endsWith('/chat/completions')) {
      const reply =
        script === 'storm'
          ? chooseReply(body, fixtureRoot)
          : script === 'steps'
            ? stepsReply(body, { workspace })
            : plainReply(body, entry.seq);
      entry.script = script;
      entry.round = reply.round;
      entry.note = reply.note;
      entry.thinking = Boolean(reply.thinking);
      entry.stream = body.stream === true;
      entry.tool = reply.tool ? reply.tool.name : null;
      if (reply.tool) {
        stats.byTool[reply.tool.name] = (stats.byTool[reply.tool.name] ?? 0) + 1;
        if (Array.isArray(reply.tool.args?.agents)) stats.toolCalls.fanOut = Math.max(stats.toolCalls.fanOut ?? 0, reply.tool.args.agents.length);
      }
      if (delayMs > 0) await sleep(delayMs);
      if (!entry.stream) {
        entry.kind = 'chat-sync';
        stats.sync++;
        json(res, 200, jsonBody(reply, body.model || SIM_MODEL, entry.seq));
        finishLog(false);
        return;
      }
      entry.kind = 'chat-stream';
      stats.streamed++;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      for (const chunk of sseChunks(reply, body.model || SIM_MODEL, entry.seq)) {
        if (res.writableEnded) break;
        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      }
      if (!res.writableEnded) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
      finishLog(false);
      return;
    }
    entry.kind = 'unknown';
    json(res, 404, { error: { message: `sim mock: unknown route ${url}`, type: 'invalid_request_error' } });
    finishLog(false);
  });
  server.keepAliveTimeout = 300_000;
  server.requestTimeout = 0;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(Number(options.port) || 0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  let closed = false;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    logFile,
    stats,
    entries() {
      try {
        return fs
          .readFileSync(logFile, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line));
      } catch {
        return [];
      }
    },
    close() {
      if (closed) return Promise.resolve();
      closed = true;
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const flag = (name, fallback) => {
    const at = argv.indexOf(name);
    return at >= 0 && argv[at + 1] ? argv[at + 1] : fallback;
  };
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(
      'usage: node tools/sim/mock-provider.mjs [--port <n>] [--log <file>] [--fixture <dir>] [--delay <ms>]\n' +
        '                                   [--script storm|steps|plain] [--workspace <dir>] [--print-settings]',
    );
  } else {
    const mock = await startMock({
      port: flag('--port', 0),
      log: flag('--log', undefined),
      fixtureRoot: flag('--fixture', undefined),
      delayMs: flag('--delay', 0),
      script: flag('--script', 'storm'),
      workspace: flag('--workspace', process.cwd()),
    });
    if (argv.includes('--print-settings')) {
      // Exactly what a window needs to talk to this endpoint, with its real URL, as **valid
      // JSON** (a settings.json paste, not an inspection dump): a new provider id (`mock`), so
      // pasting it into a working profile never re-points the built-in row, and two cards whose
      // context windows differ so the ctx readout moves between them.
      const settings = {
        'spinney.providers': {
          mock: { name: 'Mock', baseUrl: mock.url, balance: 'none', sessionHeader: 'none', concurrency: 0 },
        },
        'spinney.modelCards': {
          'mock-a': { name: 'Mock A', providerId: 'mock', oaiModel: 'mock-a', contextWindow: 262144, defaultEffort: 'medium' },
          'mock-b': { name: 'Mock B', providerId: 'mock', oaiModel: 'mock-b', contextWindow: 1048576, defaultEffort: 'medium' },
        },
        'spinney.model': 'mock-a',
      };
      console.log(JSON.stringify(settings, null, 2));
      console.log('\n(set any API key for the "Mock" provider: Spinney: Set API Key — the value is never checked)');
    }
    console.log(`mock-provider: ${mock.url} (script ${flag('--script', 'storm')}, log ${mock.logFile})`);
    const stop = () => {
      void mock.close().then(() => process.exit(0));
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  }
}
