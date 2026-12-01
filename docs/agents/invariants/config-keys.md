## Config keys (`spinney.*`)
The settings are contributed in **groups**: `contributes.configuration` is an array of
`{ title, properties }` sections — Model & API (`model`, `providers`, `modelCards`) · Chat & Display
(`replyLanguage`, `promptSections`) · Tools & Execution
(`execForegroundSeconds`, `subAgentSyncSeconds`, `sessionMaxRounds`, `maxInlineToolOutput`, `searchTimeoutSeconds`) · Sub-agents
(`maxConcurrentSubagents`, `maxLevel2Subagents`) · Sessions & Transcripts (`autoSessionTitles`,
`saveSessionTranscripts`, `saveSubAgentTranscripts`, `subAgentTranscriptDir`) ·
Control Plane (`httpApi.*`). The
Settings UI renders one section per entry and keeps
the order the properties are declared in, so the array *is* the grouping and the
order; the keys themselves never move, which is why `getConfiguration('spinney')`,
`affectsConfiguration` and every stored value are unaffected. A reader that wants a
property out of the manifest has to flatten the sections first
(`tools/check-models.js`).

The keys are:
`model` (the **default model card id**; the dropdown is built at runtime from
`spinney.modelCards`, so the setting carries no enum), `providers` (object of
provider id → `{ name, baseUrl, balance, concurrency }`; `balance` is the wallet
dialect — `none` / `deepseek` / `openrouter` / `moonshot` — and a row that leaves it
out is declared by host, see `invariants/model-cards.md`), `modelCards` (object of
card id → `{ name, providerId, oaiModel, contextWindow, concurrency, vision: {
enabled, transport }, searchProvider, efforts, defaultEffort }`; `searchProvider` is
`builtin` (the keyless search chain, the default) or `deepseek` (that card provider's own
search API leads — see `docs/agents/web-search.md` §"The paid row")),
`execForegroundSeconds` (seconds, default **30**, minimum **10**, maximum **999999999999** — the
foreground slice of one `exec_command` call, and **not a timeout**: a command still running
when it runs out is **moved to the background** — never killed, never refused — and the result
hands back its id. It is read **per call** by `execForegroundSeconds` in
`src/tools/execCommand.ts` (`DEFAULT_EXEC_FOREGROUND_SEC = 30`), so a settings change applies to
the next command and never to one already running; an absent/non-positive value falls back to
30 and a hand-edited value is used as written, because a smaller slice only promotes sooner.
The setting it replaced — the `commandDefaultTimeout` + `commandMaxForegroundDuration` pair,
which played default and ceiling — is gone, together with the per-call `timeout` /
`timeout_behavior` arguments and every job deadline; see
`invariants/background-terminals.md`),
`subAgentSyncSeconds` (seconds, default **300**, minimum **30**, maximum **1800** — how long a
`spawn_agents` / `send_agent_message` call in `sync` mode may hold the turn. It is read **per
call** by `subAgentSyncSeconds()` in `src/chat/runtime.ts` (`DEFAULT_SUB_AGENT_SYNC_SEC = 300`),
and a batch still running when that window runs out **escapes**: the tool returns the ids and
every summary arrives later as one batch notice. It replaces every use the deleted
`commandMaxForegroundDuration` had on the chat side, and it is deliberately a *different*
number from `execForegroundSeconds`: one bounds a batch of conversations, the other one
process, and tuning one must never silently move the other),
`sessionMaxRounds` (rounds, default **16**, minimum **1**, maximum **64** — the ceiling of
one inter-session exchange. `send_session_prompt` requires `max_rounds`, clamps it to
this number, and hands the receiver one fewer; `node.roundsAllowance` merges every
delivery as a **minimum**, so a receiver can spend less but never buy more. A node with no
rounds left is refused. Only unattended agent-to-agent work is counted: a human message
creates a node with no allowance, which starts a fresh stretch. Read live by
`sessionMaxRounds()`, the brake behind the caller's declaration — see
`plans/session-prompt-addressing.md`),
`replyLanguage` (`auto` — the default, i.e. follow the VS Code display language —
or one of the language tags VS Code ships display translations for; resolved into
the **name** the prompt carries by `replyLanguageName` and, beside it, the BCP-47
**tag** `replyLanguageTag` in
`src/agent/languages.ts` — the tags live only in the setting's `enum`, ordered
`auto`, `en`, `zh-Hans`, `zh-Hant` and then the rest by use, and the setting's
`enumDescriptions` are exactly the names the prompt receives, so the dropdown reads
like the prompt does; a tag CLDR cannot name, or any other name typed into
`settings.json`, is used verbatim),
`promptSections` (object of display name → text, default `{}`: the composer's own
prompt snippets. The two the extension ships — `Plan` and `Implement Parallel` —
live in `src/chat/promptSnippets.ts`, **not** in this default, so a shipped text can
be refined with the extension; a row whose name matches a shipped one replaces that
snippet's text, any other name adds a row, and a row with an empty name or empty text
is ignored. The texts are user-turn text: the button fills the input box and the user
sends them, so nothing here reaches the system prompt),
`maxConcurrentSubagents` (default 15),
`maxLevel2Subagents` (default 2), `saveSubAgentTranscripts` (default `true`),
`saveSessionTranscripts` (default `true` — dump each main-agent turn; the
one-time historical backfill is keyed by the Memento marker
`spinney.transcriptBackfill`),
`autoSessionTitles` (default `true` — name a session from its conversation **once**:
the model names it after the first turn and nothing re-titles it as the conversation
grows; a manual rename locks the title, and a heuristic fallback — no key, an API
error — leaves the gate open so a later turn tries once more; the one-time historical
backfill is keyed by the Memento marker `spinney.sessionTitleBackfill`),
`subAgentTranscriptDir` (default `""` = global storage; else relative to the
**agent root** — the workspace folder, or the no-repo scratch folder
`<globalStorage>/no-workspace`; now the root for **both** transcript kinds),
`maxInlineToolOutput` (bytes, default `32768`; `0` = always inline — above it a
tool result spills to `<agentRoot>/.spinney/tool-output/` and the pointer's preview
is cut to **2048 characters**, not to a number of lines, because one minified line
can be megabytes; `read_file` has a separate fixed 256 KiB ceiling, and `Agent`
caps any single tool result at 512 KiB as a backstop),
`searchTimeoutSeconds` (seconds, default `10`, minimum `1`, maximum `600` — the **one
hard budget of a whole search call**, shared by `search_files` and `search_transcripts`.
`searchTimeoutSeconds` in `src/tools/index.ts` is the reader: it is called at the start
of every call, so a change applies to the next search and never to one already running,
and an absent/non-numeric value falls back to 10 while the value is clamped to [1, 600]
there as well as in the manifest, because a hand-edited `settings.json` is not validated
by VS Code. The budget covers the slot queued behind the rg work budget, the ripgrep
child **and** the in-process fallback walk — they share it, which is the point: the two
used to have a hard-wired 20 s ceiling each, so one call could spend 40 s. A call that
runs out answers `Error: <tool> timed out after N s (spinney.searchTimeoutSeconds) while
searching <root>. …` with **no hits and no count**, so a partial page can never read as
"this is all there is" — which is also what gives the tool description's "prefer many
small cheap searches" something to enforce),
`notifyOnDone` (`off` / `window` / `os` / `both`, default **`both`** — what a user who is
not looking at a finished turn is told. `window` is the status bar item and the `● ` dot on
that session's tab: every VS Code version has them, and they cover the case the OS cannot
(a focused window on another tab). `os` is the **borrowed task**: VS Code raises
`task.notifyWindowOnTaskCompletion` (setting: milliseconds, default **60000**, `0` = always,
`-1` = never) at the end of a **task** — taskbar flash, icon badge, native toast — not at
the end of an extension's send, so `src/chat/notify.ts` keeps one watch task per session
alive from the first live run to the last and closes its pseudo-terminal there.
`presentationOptions` is `reveal: Never` + `close: true`, both measured: the panel never
opens, and no terminal survives the turn. The task must **own a terminal**, because
`abstractTaskService._handleLongRunningTaskCompletion` looks the terminal up before it
notifies, and it returns early when the window still has the focus. It is absent below
VS Code **1.105** (no handler at all), and `tasks.executeTask` is what the extension uses —
no `TaskProvider` is registered, because the workbench classifies an API-started task as
`TaskRunSource.User`. Read live (`mode()`), per **window**, and never on a timer: a notice
clears when its tab comes on screen, on its own click, or when that session's next turn
starts — a `Stop` is never announced). The definition carries a per-turn `watch` serial and
the contribution **declares** `session` + `watch`, because a task's `_id` is
`${extensionId}.${definition._key}` and `_key` hashes only the **declared** properties
(`TaskDefinition.createTaskIdentifier`): with `"properties": {}` every watch task in the
window shared one id, so a turn started while the previous one was still ending made
`_handleInstancePolicy` (default policy `prompt`) reveal the terminal and raise
`Select an instance to terminate` over the composer.
`SubAgentPool` clamps `maxConcurrentSubagents`
to **≥ 1** (a non-positive limit would otherwise deadlock every sub-agent).
`httpApi.enabled` (default `false` — the local control plane) and `httpApi.port`
(default `0` = ephemeral).
- **Models are cards.** Exactly one card is built in — `deepseek-flash` (the
  fallback, used before anything is configured). Everything else is the user's
  `spinney.providers` + `spinney.modelCards`, structured data: the Model Card Tree
  page (`Spinney: Open Model Cards`) is the editor, and the settings row is a read-only
  preview plus a link into `settings.json`. There is no model list in the Settings UI
  (an object setting renders read-only there) and no chat-side **Models** panel — the
  page is the only editor. The page writes the whole desired state through
  `configuration.update`, so a save takes effect exactly like a hand edit. A field
  left out keeps a default (non-vision / the built-in window); a row that cannot be
  parsed is skipped and logged to the output channel (`applyModelCards`). See
  `invariants/model-cards.md` for the two shapes and why nothing is probed.
- **Cards are selectable, not vendored.** `spinney.model` holds the card id a
  session with no pick of its own starts on; the vendored `deepseek-flash` is the
  only id the extension knows at compile time, and the chat's dropdown is built from
  the configured cards (`postConfig`).
- **No other model key exists.** The pre-model-card settings were never released, so
  there is no migration path: `spinney.providers` + `spinney.modelCards` +
  `spinney.model` are the whole model configuration. A profile without them still runs
  on the vendored `deepseek-flash` card: `parseCatalog()` answers the built-in provider
  and card in every result, so the settings never have to declare them
  (`docs/agents/invariants/model-cards.md`).
- A value that is neither a card id, a card name, nor a wire model name is **not**
  used: `resolveModel` falls back to the first usable card and says so in the output
  channel (a stale id must not silently mis-size the indicator or hide images).
- A card's `efforts` is sent as `reasoning_effort` only when the level is not the
  literal `none` (`none` omits the parameter and keeps the effort sentence out of
  the prompt). A session's level that its card does not offer is clamped to the
  card's `defaultEffort` (`normalizeEffort`).
### When a change takes effect (no reload required)
`extension.ts` listens to `onDidChangeConfiguration` and routes an
`spinney.*` change to `ChatViewProvider.onConfigurationChanged(event)`. The
split is **push vs. pull**: a key that is read once and cached somewhere live has
to be *pushed* to that owner; a key read at its point of use is *pulled* and needs
no handling.

| Key | Applied | Mechanism |
| --- | --- | --- |
| `providers`, `modelCards` | immediately | pushed: `applyModelCards()` (re-parse + install the catalog) → `ClientRegistry.applyCatalog()` (re-point every provider client at its `baseUrl`, install the two concurrency limits) → every runtime's `postConfig()` (both dropdowns + image affordances) and `applyDefaultModel` for sessions with no pick; a `providers` change also fires `refreshBalance()` for every session, so editing a row's `balance` dialect takes effect with it |
| `model` | immediately when *that key* changed, and only for sessions **without a pick of their own** (a per-tab dropdown pick wins) | pushed through `SessionRuntime.applyDefaultModel` (driven by `onConfigurationChanged`); a running session is skipped, like the dropdowns |
| `maxConcurrentSubagents` | immediately (raising wakes queued tasks; lowering drains) | pushed: `SubAgentPool.setMaxConcurrent` |
| `replyLanguage` | immediately when *that key* changed (a running session is skipped) | pushed: `ChatViewProvider.getConfig()` resolves the setting to a language **name** (`auto` → `vscode.env.language`, a tag → its CLDR name, via `replyLanguageName`), and `SessionRuntime.applyReplyLanguage` carries that name **and its tag** (`replyLanguageTag`) to every node worker's `Agent.setReplyLanguage` — the name fills the next frozen `## Language` line, the tag names the language inside `exec_command`'s title description; nothing already sent is rewritten (a frozen epoch keeps its bytes). **No per-session pick**: the language is a property of the reader, so the setting is the only source (`SessionRuntime.replyLanguage` / `replyLanguageTag` are seeded from it at construction). Re-picking `auto` when the display language is already in force resolves to the same name and is a no-op |
| `promptSections` | immediately, incl. a chat tab already open | pushed: `postConfig()` → the webview rebuilds the snippet menu from `snippets` (it keeps no copy of the list, and the shipped rows are merged in again on every push, so a renamed or emptied row shows up at once) |
| `httpApi.enabled`, `httpApi.port` | immediately | pushed: `ControlServer.restart()` (rebind the listener; disabling just leaves `start()` a no-op) |
| `execForegroundSeconds`, `subAgentSyncSeconds`, `sessionMaxRounds`, `maxInlineToolOutput`, `searchTimeoutSeconds`, `maxLevel2Subagents`, `saveSessionTranscripts`, `saveSubAgentTranscripts`, `subAgentTranscriptDir`, `autoSessionTitles` | immediately | pulled at the point of use (they already were — no listener needed; the numbers are read **per call** — an `exec_command` invocation, a join, a spawn, an inter-session prompt — and never cached, so a change applies to the next call and never to a call already waiting) |

- **`model` / `thinkingEffort` arbitration (P4):** the selection belongs to the **node**.
  A turn records the card and level it ran with on the node it creates; a follow-up
  resolves through the node's ancestry (own → nearest ancestor → the session seed). The
  dropdown's value is that resolution for the node in view, and an explicit pick is a
  **pending** choice for the next send on it — consumed by that turn, forgotten on a
  checkout, and silent (no notice, no persist) when it names the card the node already
  uses. `session.model` + `modelFromSettings` still hold the **seed** (see
  `invariants/session-persistence.md`), written by an explicit pick and honoured only
  while the setting it was made under is unchanged: `sessionModelPick` ignores a pick
  whose anchor no longer matches, so editing `spinney.model` (or a card's
  `defaultEffort`, which is the effort's anchor) wins over an older pick and a pick made
  after the edit keeps winning. The *global*
  `spinney.runtimeConfig` Memento is now only the **default for sessions with no pick**
  (`effectiveModel` → `loadRuntimeConfig` → the setting) and the seed for sessions
  created later (`persistRuntimeConfig`). A stored record without the anchor fields
  predates the rule and is trusted.
- **A wrong window or a missing image capability is a card field:** edit it in the
  Model Card Tree page. (There is no global override and no other model key — the
  pre-model-card settings never shipped.)
- **Not a setting:** the two `AGENTS.md` snapshots (systemwide and workspace) are
  taken once per activation (`loadAgentsMd`), so an edit to either one still needs a
  window reload — see `invariants/agents-md-snapshot.md`. The systemwide file's
  *location* is fixed (`~/.spinney/AGENTS.md`), not a `spinney.*` key, for the same
  reason a path that only matters once per window does not belong in the settings
  list.

### Secrets are the one exception
`spinney.apiKey` was removed as a setting. Each provider's API key now lives in VS
Code SecretStorage — one entry per provider: `spinney.apiKey` for the built-in
provider, `spinney.apiKey.<providerId>` for every other
(`apiKeySecretName` in `src/chat/modelTree.ts`), with the `DEEPSEEK_API_KEY`
environment variable as the fallback for the built-in provider only. It is read
asynchronously when a request needs it (`ClientRegistry` caches it per provider), set
from the page's per-provider key fields, and set or cleared with the
`Spinney: Set API Key` / `Spinney: Clear API Key` commands, both of which take an
optional provider id (the palette defaults to the built-in provider). `refreshKeys`
invalidates the cache and re-reads, so a new key is live without a reload. It is
therefore **not** part of the "every `spinney.*` change applies immediately" rule.
Every other `spinney.*` setting still applies at the moment you change it.

A second secret namespace exists for a search token, `spinney.searchKey.<dialect>`
(today `deepseek`; `searchKeySecretName` in `src/chat/modelTree.ts`), and it is an
**override**, not a requirement: when it is empty the card provider's own API key
authenticates the card's search request, which is why the vendored card needs no setup.
It is set and cleared on the Model Cards page (one field, shared by every card), read on
every call — so a new token is live with the next `web_search`, no reload and no
`refreshKeys` — and never echoed back to the page, which is told only whether one exists.
