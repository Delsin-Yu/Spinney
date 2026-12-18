/*
 * substream-acceptance — a **sub-agent's streamed text is coalesced**, as a dev-only
 * acceptance run (not a build guard, and not shipped in the `.vsix`).
 *
 * Why it exists: `handleSubAgentEvent` used to post one `delta` per provider delta. A main
 * turn's stream is coalesced (`flushStreamDeltas`, one message per `STREAM_FLUSH_MS`), so
 * the webview sees ~12 stream messages a second from it; a sub-agent's was not, so three
 * parallel sub-agents pushed 200–490 a second into one document (`webview-stream-stats
 * msg=4259 handle=11242 ms=11941 backlog=2585/3212/3277`), each message writing into a card
 * of 9–10 k elements at 40 ms apiece. The renderer saturated, the port queue passed 7 s and
 * the window stopped answering. The fix is a per-node buffer with the same 50 ms window the
 * main path uses, and this run pins it:
 *
 *   - 100 deltas in one window produce **one** `delta` carrying all 100 characters,
 *     and one assistant item whose text is those 100 characters,
 *   - text and reasoning in the same window produce exactly two messages, text first,
 *   - a `toolStart` settles the buffer first, so the call comes after the text that led
 *     to it,
 *   - `usage` does the same, so it lands on the item the text closed,
 *   - `done` / `interrupted` / `error` flush the tail without waiting for the timer, and
 *     drop the buffer afterwards,
 *   - two sub-agents never share a buffer.
 *
 * Needs `out/` (`npm run compile` first), no window, no network:
 *   node tools/substream-acceptance.js
 */
const path = require('path');
const Module = require('module');

const ROOT = process.argv[2] || path.join(__dirname, '..');
const problems = [];
const ok = (label, cond, detail) => {
  console.log(`  [${cond ? 'ok  ' : 'FAIL'}] ${label}${detail ? '  (' + detail + ')' : ''}`);
  if (!cond) problems.push(label);
};

const vscodeStub = {
  l10n: { t: (s, ...args) => String(s).replace(/\{(\d+)\}/g, (_, i) => String(args[i] ?? '')) },
  env: { language: 'en' },
  window: {
    showWarningMessage: async () => undefined,
    showInformationMessage: async () => undefined,
    createOutputChannel: () => ({ appendLine() {}, append() {}, show() {}, dispose() {}, clear() {} }),
  },
  workspace: {
    getConfiguration: () => ({ get: () => undefined, update: async () => undefined, has: () => false }),
    workspaceFolders: [],
  },
  Uri: { file: (p) => ({ fsPath: p, scheme: 'file', toString: () => String(p) }) },
  EventEmitter: class {
    constructor() {
      this.event = () => ({ dispose() {} });
    }
    fire() {}
    dispose() {}
  },
  Disposable: class {
    constructor(fn) {
      this.fn = fn;
    }
    dispose() {
      this.fn && this.fn();
    }
  },
  StatusBarAlignment: { Left: 1, Right: 2 },
  ViewColumn: { One: 1, Active: -1, Beside: 2 },
  extensions: { getExtension: () => undefined },
  commands: { registerCommand: () => ({ dispose() {} }), executeCommand: async () => undefined },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return vscodeStub;
  return origLoad.call(this, request, parent, isMain);
};

const R = require(path.join(ROOT, 'out', 'chat', 'runtime.js'));
const T = require(path.join(ROOT, 'out', 'chat', 'tree.js'));
const M = require(path.join(ROOT, 'out', 'agent', 'models.js'));
const { ClientRegistry } = require(path.join(ROOT, 'out', 'agent', 'clients.js'));
const { BackgroundHub } = require(path.join(ROOT, 'out', 'chat', 'backgroundHub.js'));

const DS = 'deepseek-flash';
M.setCatalog(
  [{ id: 'default', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', concurrency: 0 }],
  [
    {
      id: DS,
      name: 'deepseek-flash',
      providerId: 'default',
      oaiModel: 'deepseek-flash',
      contextWindow: 1048576,
      concurrency: 2500,
      vision: { enabled: false, transport: 'deepseek' },
      efforts: ['none', 'low', 'medium', 'high'],
      defaultEffort: 'medium',
    },
  ],
);

const host = new Proxy(
  {
    transcriptRoot: () => '',
    transcriptDir: () => '',
    dumpSessionTranscript: () => undefined,
    writeSubAgentTranscript: () => undefined,
    getConfig: () => ({
      saveSessionTranscripts: false,
      saveSubAgentTranscripts: false,
      subAgentTranscriptDir: '',
      maxConcurrentSubagents: 4,
      maxLevel2Subagents: 4,
      autoSessionTitles: false,
      defaultCardId: DS,
      replyLanguage: 'English',
    }),
    isHeld: () => false,
    disposed: false,
    output: { appendLine() {} },
    stateChanged: () => undefined,
    postTo: () => undefined,
    systemPrompt: () => 'SYSTEM-PROMPT-TEXT',
    resolveModel: (m) => (M.cardById(m) ? m : DS),
    getContextWindow: (id) => M.contextWindowFor(id),
    agentsMdSources: () => ({ global: null, workspace: null }),
    persistRuntimeConfig: () => undefined,
    persist: () => undefined,
  },
  {
    get(target, prop) {
      if (typeof prop === 'symbol') return undefined;
      if (prop in target) return target[prop];
      return () => undefined;
    },
  },
);

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function makeRuntime() {
  const session = {
    id: 'sess-substream',
    title: 'substream',
    createdAt: 1,
    updatedAt: 1,
    nodes: {},
    rootIds: [],
    activeNodeId: null,
    orphanItems: [],
  };
  const root = Object.assign(T.createNode('root', null, 'root', 'done'), { messages: [], displayItems: [] });
  T.attachNode(session, root);
  const node = Object.assign(T.createNode('sub', 'root', 'sub', 'running'), {
    messages: [],
    displayItems: [],
    kind: 'agent',
    agentStatus: 'running',
    agentDepth: 1,
    agentWrite: false,
  });
  T.attachNode(session, node);
  const messages = [];
  const rt = new R.SessionRuntime(host, session, new ClientRegistry({ apiKeyFor: async () => 'x' }), DS, 'medium', new BackgroundHub());
  rt.post = (msg) => messages.push(msg);
  rt.host = host;
  return { rt, node, messages };
}

/** One sub-agent event, through the real handler (private in TS, reachable in JS). */
function emit(rt, node, event, finish) {
  rt.handleSubAgentEvent(node, event, finish || (() => undefined));
}

const deltas = (messages) => messages.filter((m) => m && m.type === 'delta');
const thinkings = (messages) => messages.filter((m) => m && m.type === 'thinkingDelta');

(async () => {
  console.log('-- 100 deltas, one window, one message --');
  {
    const { rt, node, messages } = makeRuntime();
    const text = 'x'.repeat(100);
    for (let i = 0; i < 100; i++) {
      emit(rt, node, { type: 'streamDelta', content: text[i] ?? 'x' });
    }
    ok('nothing is posted while the window is open', messages.length === 0, String(messages.length));
    ok('nothing is committed while the window is open', node.displayItems.length === 0, JSON.stringify(node.displayItems));
    await tick(120);
    ok('exactly one delta for the whole window', deltas(messages).length === 1, String(deltas(messages).length));
    ok('  … and it carries every character', deltas(messages)[0] && deltas(messages)[0].text.length === 100, deltas(messages)[0] && String(deltas(messages)[0].text.length));
    ok('  … routed to the node that streamed it', deltas(messages)[0] && deltas(messages)[0].nodeId === node.id);
    ok(
      '  … committed as one assistant item',
      node.displayItems.length === 1 && node.displayItems[0].kind === 'assistant' && (node.displayItems[0].text || '').length === 100,
      JSON.stringify(node.displayItems.map((i) => ({ kind: i.kind, chars: (i.text || '').length }))),
    );
    await tick(80);
    ok('  … and the buffer is empty afterwards', messages.length === 1, String(messages.length));
  }

  console.log('-- text and reasoning in one window: two messages, text first --');
  {
    const { rt, node, messages } = makeRuntime();
    emit(rt, node, { type: 'reasoningDelta', content: 'think' });
    emit(rt, node, { type: 'streamDelta', content: 'answer' });
    emit(rt, node, { type: 'reasoningDelta', content: 'more' });
    await tick(120);
    ok('two messages for the window', messages.length === 2, JSON.stringify(messages.map((m) => m.type)));
    ok('  … the delta is first', messages[0] && messages[0].type === 'delta');
    ok('  … the text is whole', messages[0] && messages[0].text === 'answer', messages[0] && messages[0].text);
    ok('  … the reasoning is joined, not concatenated to the text', messages[1] && messages[1].text === 'thinkmore', messages[1] && messages[1].text);
    ok(
      '  … and both halves live on one item',
      node.displayItems.length === 1 && node.displayItems[0].text === 'answer' && node.displayItems[0].thinking === 'thinkmore',
      JSON.stringify(node.displayItems),
    );
  }

  console.log('-- a tool call settles the buffer first --');
  {
    const { rt, node, messages } = makeRuntime();
    emit(rt, node, { type: 'streamDelta', content: 'before the call' });
    emit(rt, node, { type: 'toolStart', id: 't1', name: 'read_file', args: '{"path":"a"}', startedAt: 1, index: 0 });
    const order = messages.map((m) => m.type);
    ok('the delta goes out before the call', order.join(',') === 'delta,toolStart', order.join(','));
    ok(
      '  … and the item order matches (text above the tool row)',
      node.displayItems.map((i) => i.kind).join(',') === 'assistant,tool',
      node.displayItems.map((i) => i.kind).join(','),
    );
    await tick(80);
    ok('  … with nothing left to flush', messages.length === 2, String(messages.length));
  }

  console.log('-- usage lands on the item the text closed --');
  {
    const { rt, node, messages } = makeRuntime();
    emit(rt, node, { type: 'streamDelta', content: 'the answer' });
    emit(rt, node, { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 2 } });
    const usage = messages.find((m) => m.type === 'usage');
    ok('the delta is settled before the usage line', messages[0] && messages[0].type === 'delta', messages.map((m) => m.type).join(','));
    ok(
      '  … so the usage is on the assistant item, not on the one before it',
      node.displayItems.length === 1 && !!node.displayItems[0].usage,
      JSON.stringify(node.displayItems),
    );
    ok('  … and the posted usage line is the node\u2019s', !!usage && usage.nodeId === node.id);
  }

  for (const terminal of ['done', 'interrupted', 'error']) {
    console.log(`-- ${terminal} flushes the tail and drops the buffer --`);
    const { rt, node, messages } = makeRuntime();
    const finishes = [];
    emit(rt, node, { type: 'streamDelta', content: 'last words' }, (status, summary) => finishes.push({ status, summary }));
    emit(rt, node, { type: terminal, message: 'boom' }, (status, summary) => finishes.push({ status, summary }));
    ok('the tail is posted without waiting for the timer', deltas(messages).length === 1, String(deltas(messages).length));
    ok('  … carrying the pending text', deltas(messages)[0] && deltas(messages)[0].text === 'last words');
    ok('  … and the run finished', finishes.length === 1, JSON.stringify(finishes));
    await tick(80);
    ok('  … the buffer is gone, so nothing else is posted', messages.length === 1, String(messages.length));
  }

  console.log('-- two sub-agents never share a buffer --');
  {
    const { rt, node, messages } = makeRuntime();
    const second = Object.assign(T.createNode('sub2', 'root', 'sub2', 'running'), {
      messages: [],
      displayItems: [],
      kind: 'agent',
      agentStatus: 'running',
      agentDepth: 1,
      agentWrite: false,
    });
    T.attachNode(rt.session, second);
    emit(rt, node, { type: 'streamDelta', content: 'AAA' });
    emit(rt, second, { type: 'streamDelta', content: 'BBB' });
    await tick(120);
    ok('one delta each', deltas(messages).length === 2, String(deltas(messages).length));
    const byNode = {};
    for (const m of deltas(messages)) byNode[m.nodeId] = m.text;
    ok('  … each carrying its own node\u2019s text', byNode.sub === 'AAA' && byNode.sub2 === 'BBB', JSON.stringify(byNode));
  }

  console.log('');
  if (problems.length) {
    console.log(`FAIL substream-acceptance: ${problems.length} check(s) failed`);
    process.exit(1);
  }
  console.log('PASS substream-acceptance: a sub-agent streams one message per 50 ms window, text before its tool call and before its usage line, and the tail survives every way a run can end');
})();
