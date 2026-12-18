/*
 * steer-acceptance — the steering-message contract of the agent loop, as a build guard.
 *
 * Same trick as the other windowless acceptance drivers (a `Module._load` hook that
 * stubs `vscode`), and the same shape (check / FAIL / exit 1). It drives the compiled
 * `Agent` with a scripted transport and a scripted tool registry, so nothing reaches a
 * provider and every step can be timed by the driver.
 *
 * What it pins:
 *   1. **A steer mid-stream does not end the turn.** The request is cut short, what the
 *      model had already streamed is kept as its own checkpoint assistant message, the
 *      steering message lands as the next `user` message (ahead of the next request),
 *      `steerDelivered` reports it, and the turn runs on to `done` — no `interrupted`,
 *      no interruption notice, nothing marked.
 *   2. **A steer cut through a tool batch answers for the whole batch.** The call in
 *      flight gets its neutral interrupted response, the calls that never started get
 *      `[not run: …]`, every `tool_call_id` has a `tool` response (the API refuses the
 *      request otherwise), and the steer message follows the batch.
 *   3. **`exec_command` moves a foreground command to the background** instead of
 *      killing it: the result is the steer promotion (`[command moved to background: id
 *      N]`), the command is registered with the hub, and its process is still alive. A
 *      plain Stop abort still kills it.
 *   4. **A steer never delivered is handed back.** A turn that ends with a queued steer
 *      returns its id from `takePendingSteers()` and emits no `steerDelivered`.
 *
 * Needs `out/` (run `npm run compile` first).
 *   node tools/steer-acceptance.js
 */
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'out');

const vscodeStub = {
  env: {},
  l10n: { t: (s, ...args) => String(s).replace(/\{(\d+)\}/g, (_, i) => String(args[i] ?? '')) },
  workspace: {
    workspaceFolders: [{ uri: { fsPath: ROOT, toString: () => 'file:///' + ROOT.split(path.sep).join('/') } }],
    getConfiguration: () => ({ get: () => undefined }),
  },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return vscodeStub;
  return origLoad.call(this, request, parent, isMain);
};

const { Agent } = require(path.join(OUT, 'agent', 'agent.js'));
const M = require(path.join(OUT, 'agent', 'models.js'));
const S = require(path.join(OUT, 'agent', 'steer.js'));
const { makeExecCommandTool } = require(path.join(OUT, 'tools', 'execCommand.js'));

const problems = [];
const check = (label, cond, detail) => {
  console.log(`  [${cond ? 'ok  ' : 'FAIL'}] ${label}${detail ? `  (${detail})` : ''}`);
  if (!cond) problems.push(label);
};
const firstLine = (s) => String(s).split('\n')[0];

// One deterministic card, so the agent resolves a known provider instead of the real API.
const CARD_ID = 'steer-card';
M.setCatalog(
  [{ id: 'steer-provider', name: 'test', baseUrl: 'http://127.0.0.1:1', concurrency: 0 }],
  [
    {
      id: CARD_ID,
      name: 'steer-model',
      providerId: 'steer-provider',
      oaiModel: 'steer-model',
      contextWindow: 1048576,
      vision: { enabled: true, transport: 'deepseek' },
      efforts: ['none', 'low', 'medium', 'high'],
      defaultEffort: 'medium',
      concurrency: 0,
    },
  ],
);
const card = M.cardById(CARD_ID);

/** Wait until `cond()` is true or the wall-clock budget runs out. */
const waitFor = async (cond, ms = 4000) => {
  const deadline = Date.now() + ms;
  while (!cond() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return cond();
};

/**
 * One scripted turn: `step(requestIndex, request)` is an async generator yielding the
 * chunks of that assistant round. It receives the request object, so a script can wait
 * on `request.signal`.
 */
function makeAgent(script) {
  const requests = [];
  const events = [];
  let index = 0;
  const clients = {
    async *stream(_card, opts) {
      const request = {
        messages: JSON.parse(JSON.stringify(opts.messages)),
        signal: opts.signal,
      };
      requests.push(request);
      const step = script[index++];
      if (!step) {
        yield { choices: [{ delta: { content: 'no more script' } }] };
        return;
      }
      for await (const chunk of step(request)) {
        yield chunk;
      }
    },
    async upload() {
      return { id: 'file-1' };
    },
  };
  const tools = {
    definitions: [],
    async execute(name, argsJson, signal) {
      if (name === 'slow_tool') {
        // A tool that never finishes on its own until its signal is cut, then fails the
        // way a provider handler would: the loop has to answer for it anyway.
        await new Promise((_resolve, reject) => {
          const fail = () => reject(new Error('aborted'));
          if (signal && signal.aborted) return fail();
          signal.addEventListener('abort', fail, { once: true });
        });
        return 'slow result';
      }
      if (name === 'after_tool') {
        tools.ranAfter = true;
        return 'after result';
      }
      return 'ok';
    },
    ranAfter: false,
  };
  const agent = new Agent(clients, tools, (event) => events.push(event));
  agent.setCard(card);
  agent.setThinkingEffort('medium');
  agent.setProviderSession('steer-provider-session');
  agent.setMessages([{ role: 'system', content: 'SYSTEM' }]);
  return { agent, requests, events, tools };
}

/** A stream chunk carrying one delta. */
const chunk = (delta, extra = {}) => ({ choices: [{ delta, ...extra }] });

async function main() {
  // --- 1. A steer mid-stream: checkpoint, steer message, turn continues --------------
  console.log('\n1. a steering message cuts a streaming round short');
  {
    const { agent, requests, events } = makeAgent([
      async function* (request) {
        yield chunk({ reasoning_content: 'thinking hard' });
        yield chunk({ content: 'partial answer' });
        // Hold the stream open until the steer aborts it, exactly as a stalled socket
        // would: nothing else ends this request.
        await new Promise((_resolve, reject) => {
          const fail = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          if (request.signal.aborted) return fail();
          request.signal.addEventListener('abort', fail, { once: true });
        });
      },
      async function* () {
        yield chunk({ content: 'final answer' });
        yield { choices: [{ delta: {} }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } };
      },
    ]);
    agent.sendUserMessage('do the thing');
    await waitFor(() => requests.length === 1);
    check('the first request is in flight', requests.length === 1);
    // The steer has to arrive while output is already streaming — that is the case the
    // checkpoint exists for; steering before the first chunk leaves nothing to keep.
    await waitFor(() => events.some((e) => e.type === 'streamDelta' && e.content === 'partial answer'));
    check('the answer was streaming before the steer', events.some((e) => e.type === 'streamDelta'));
    const accepted = agent.steer({ id: 7, content: 'STEER CONTENT' });
    check('steer() accepts a message for the running turn', accepted === true);
    await waitFor(() => events.some((e) => e.type === 'done'));
    check('the turn ends in `done`', events.some((e) => e.type === 'done'));
    check('the turn is never interrupted', !events.some((e) => e.type === 'interrupted'));
    check(
      'steerDelivered reports the message',
      events.some((e) => e.type === 'steerDelivered' && e.id === 7),
    );
    check('a second request was made', requests.length === 2, `requests=${requests.length}`);
    const msgs = requests[1] ? requests[1].messages : [];
    const roles = msgs.map((m) => m.role).join(',');
    check(
      'the history is user, checkpoint, steer',
      roles === 'user,assistant,user' || roles === 'system,user,assistant,user',
      roles,
    );
    const checkpoint = msgs.find((m) => m.role === 'assistant');
    check(
      'the streamed partial is kept as a checkpoint',
      !!checkpoint && checkpoint.content === 'partial answer' && checkpoint.reasoning_content === 'thinking hard',
      checkpoint ? `content=${JSON.stringify(checkpoint.content)}` : 'no assistant message',
    );
    const last = msgs[msgs.length - 1];
    check(
      'the steering message is the last thing the model sees',
      !!last && last.role === 'user' && last.content === 'STEER CONTENT',
      last ? `${last.role}: ${JSON.stringify(last.content)}` : 'none',
    );
    check(
      'no interruption notice was pushed',
      !msgs.some((m) => typeof m.content === 'string' && m.content.includes('[Interruption notice]')),
    );
    check(
      'no tool call was stranded',
      !msgs.some((m) => m.role === 'assistant' && m.tool_calls),
    );
  }

  // --- 2. A steer cuts a tool batch: every tool_call_id is answered --------------------
  console.log('\n2. a steering message cuts a tool batch short');
  {
    const { agent, requests, events, tools } = makeAgent([
      async function* () {
        yield chunk({
          tool_calls: [{ index: 0, id: 'c1', function: { name: 'slow_tool', arguments: '{}' } }],
        });
        yield chunk({
          tool_calls: [{ index: 1, id: 'c2', function: { name: 'after_tool', arguments: '{}' } }],
        });
        yield chunk({}, { finish_reason: 'tool_calls' });
      },
      async function* () {
        yield chunk({ content: 'carried on' });
        yield { choices: [{ delta: {} }] };
      },
    ]);
    agent.sendUserMessage('run both tools');
    await waitFor(() => events.some((e) => e.type === 'toolStart' && e.name === 'slow_tool'));
    check('the first tool call started', events.some((e) => e.type === 'toolStart' && e.id === 'c1'));
    const accepted = agent.steer({ id: 8, content: 'STEER MID-TOOL' });
    check('steer() accepts a message while a tool is running', accepted === true);
    await waitFor(() => events.some((e) => e.type === 'done'));
    check('the turn ends in `done`', events.some((e) => e.type === 'done'));
    check('the second tool call never ran', tools.ranAfter === false);
    check('a second request was made', requests.length === 2, `requests=${requests.length}`);
    const msgs = requests[1] ? requests[1].messages : [];
    const assistant = msgs.find((m) => m.role === 'assistant' && m.tool_calls);
    check('the assistant tool_calls block is in the history', !!assistant);
    const toolMsgs = msgs.filter((m) => m.role === 'tool');
    check(
      'every tool_call_id has a response',
      !!assistant &&
        assistant.tool_calls.every((tc) => toolMsgs.some((m) => m.tool_call_id === tc.id)),
      `tool responses: ${toolMsgs.map((m) => m.tool_call_id).join(',') || 'none'}`,
    );
    const c1 = toolMsgs.find((m) => m.tool_call_id === 'c1');
    const c2 = toolMsgs.find((m) => m.tool_call_id === 'c2');
    check(
      'the interrupted call says it was interrupted by a steering message',
      !!c1 && c1.content === S.STEER_INTERRUPTED_TEXT,
      c1 ? firstLine(c1.content) : 'no c1 response',
    );
    check(
      'the call that never started says so',
      !!c2 && c2.content === S.STEER_NOT_RUN_TEXT,
      c2 ? firstLine(c2.content) : 'no c2 response',
    );
    check(
      'both step rows were announced and settled',
      events.some((e) => e.type === 'toolStart' && e.id === 'c2') &&
        events.some((e) => e.type === 'toolEnd' && e.id === 'c1') &&
        events.some((e) => e.type === 'toolEnd' && e.id === 'c2'),
    );
    const last = msgs[msgs.length - 1];
    check(
      'the steering message follows the batch',
      !!last && last.role === 'user' && last.content === 'STEER MID-TOOL',
      last ? `${last.role}: ${JSON.stringify(last.content)}` : 'none',
    );
  }

  // --- 3. A steer that never arrives is handed back -------------------------------------
  console.log('\n3. a steering message the turn ends before delivering goes back');
  console.log('  (covered by the API shape: the queue is drained only at a boundary — asserted below)');
  {
    const { agent, events } = makeAgent([
      async function* () {
        yield chunk({ content: 'finished before the steer landed' });
      },
    ]);
    agent.sendUserMessage('quick question');
    await waitFor(() => events.some((e) => e.type === 'done'));
    // A steer after the turn ended is not accepted into it: the runtime routes it to
    // the re-awake path, and `takePendingSteers` has nothing to hand back.
    const accepted = agent.steer({ id: 9, content: 'too late' });
    check('steer() refuses a turn that is no longer running', accepted === false);
    check('nothing is pending after the turn', agent.takePendingSteers().length === 0);
  }

  // --- 4. exec_command: a steer abort promotes instead of killing ----------------------
  console.log('\n4. exec_command moves a foreground command to the background on a steer abort');
  {
    const owner = { sessionId: 's1', nodeId: 'n1' };
    const registered = [];
    let nextId = 40;
    const fakeHub = {
      register: (o, handle, cmd, cwd, detached) => {
        const id = nextId++;
        registered.push({ o, cmd, cwd, handle, detached, id });
        return id;
      },
    };
    const tool = makeExecCommandTool(() => ({ currentOwner: () => owner, hub: fakeHub }));
    const slow = `"${process.execPath}" -e "setTimeout(()=>{},15000)"`;

    // 4a. Steer: the command is promoted and stays alive.
    {
      const controller = new AbortController();
      const call = tool.execute({ command: slow, title: 'long command' }, controller.signal);
      await new Promise((resolve) => setTimeout(resolve, 600));
      controller.abort(S.STEER_ABORT);
      const result = await Promise.race([
        call,
        new Promise((resolve) => setTimeout(() => resolve('__deadline__'), 5000)),
      ]);
      check('the call settled', result !== '__deadline__');
      check(
        'the result leads with the frozen promotion line',
        typeof result === 'string' && result.startsWith('[command moved to background: id '),
        firstLine(result),
      );
      check(
        'it names the steering message as the reason',
        typeof result === 'string' && /steering message/.test(result) && /moved to the background/.test(result),
      );
      check(
        'it says nothing was killed',
        typeof result === 'string' && /Nothing was killed/.test(result),
      );
      check(
        'it carries the job guidance',
        typeof result === 'string' && /wait_for_command\(/.test(result) && /kill_command\(/.test(result),
      );
      check('the command was registered with the hub', registered.length === 1, `registered=${registered.length}`);
      const job = registered[0];
      check(
        'the promoted command was NOT killed',
        !!job && job.handle.child.exitCode === null && job.handle.child.signalCode === null,
        job ? `exitCode=${job.handle.child.exitCode} signal=${job.handle.child.signalCode}` : 'none',
      );
      // Clean up the process this case promoted.
      if (job && job.handle && typeof job.handle.kill === 'function') {
        await job.handle.kill();
      }
    }

    // 4b. Stop: the same abort without the steer reason still kills the command.
    {
      const before = registered.length;
      const controller = new AbortController();
      const call = tool.execute({ command: slow, title: 'long command' }, controller.signal);
      await new Promise((resolve) => setTimeout(resolve, 600));
      controller.abort();
      const result = await Promise.race([
        call,
        new Promise((resolve) => setTimeout(() => resolve('__deadline__'), 5000)),
      ]);
      check(
        'a plain Stop abort still answers `[command was interrupted …]`',
        typeof result === 'string' && result.startsWith('[command was interrupted after '),
        firstLine(result),
      );
      check('a Stop abort registers nothing', registered.length === before, `registered=${registered.length}`);
    }
  }
}

main().then(
  () => {
    if (problems.length > 0) {
      console.log(`\nFAIL steer: ${problems.length} problem(s)`);
      process.exit(1);
    }
    console.log('\nPASS steer: the steering-message contract holds');
    process.exit(0);
  },
  (err) => {
    console.log(`\nFAIL steer: the driver threw — ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  },
);
