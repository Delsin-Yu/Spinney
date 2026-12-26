# Spinney user manual

Spinney is a VS Code extension. It puts an agent in an editor tab, and it keeps the conversation as a tree you can branch.

Version: 0.0.2.

## 1. Install and first run

1. Install **Spinney** from the Visual Studio Marketplace.
2. Open the **Spinney** container in the Activity Bar. It holds the **Sessions** view.
3. Click **New Session** in the view title bar. A tab opens with the title `Agent Chat Tree — New session`.
4. Set an API key (section 2). Then write your first message in the box at the bottom and press **Enter**.

`Shift+Enter` starts a new line. `Enter` sends.

Spinney works with a folder open and with no folder open. See section 16.

A fresh profile runs the built-in model card `deepseek-flash`. You can change it (section 6).

## 2. Set an API key

Spinney keeps the key in VS Code secret storage, never in `settings.json`.

1. Open the Command Palette with `Ctrl+Shift+P`.
2. Run **`Spinney: Set API Key`**.
3. Paste the key at the prompt and confirm.

VS Code confirms with `Spinney: API key saved.` The key is live at once. You do not reload the window.

Run **`Spinney: Clear API Key`** to erase the key.

Two special rules:

- The built-in provider also accepts the `DEEPSEEK_API_KEY` environment variable. Spinney uses that variable only when no stored key exists.
- With more than one provider, set each key on the model-cards page (section 6), in the row of that provider.

Without a key, each request fails with `No API key configured for this provider.` Spinney shows a `Set API Key` button once per window.

## 3. The chat window

The tree holds one card per turn. A new turn goes below the turn it answers. The composer is the input dock. It sits inside the card you checked out.

### 3.1 The composer

| Control | What it does |
|---|---|
| Input box | Holds your message. `Enter` sends, `Shift+Enter` adds a line. |
| **Send** | Sends the message and starts a turn. The button is disabled in four cases: the input box is empty, the context window is full (section 10.3), this window is read-only, or the checked-out node is a sub-agent branch. `Enter` sends only through this button, so it does nothing while the button is disabled. |
| **Compress** | Moves the conversation into a new context window at any fill level (section 10.4). The label is `Compress and send` when the input box has text or an attachment. It does not show on the first card of a tree, because there is nothing above it to hand over. It does not show on a compression card either. A click asks one question: **Simple** (a pointer handoff, no extra request) or **Agentic** (a compression turn). Spinney then puts a **compression card** below your window. A click does not open a new window: you continue in that card (section 10.4). The button is disabled in a read-only window and on a sub-agent branch, and it hides while **Stop** shows. The tooltip is `Compress this conversation and send this message into the new context window (the harness asks first)` when the box has content, and `Move this conversation into a new context window: a pointer (Simple) or a compression turn (Agentic). The harness asks which, and which setup the new window uses.` when the box is empty. |
| **Continue with new context** | Shown only when the setup the composer shows differs from the frozen one (section 3.4). A click continues this conversation under the live setup and forks the tree, so the old tree keeps its own bytes. The tooltip is `Continue this conversation under the setup the composer shows now. The tree forks, so the old one keeps its own bytes.` |
| **Stop** | Ends the turn at the checked-out node. It kills the background terminals and the sub-agents of that node too. Nothing continues. It shows while the input box is empty. The tooltip is `Stop this turn` or `Stop this node: kill its background tasks and sub-agents (nothing is sent to the model)`. |
| **Steer** | Shows on the **Stop** button while the input box has text or an attachment (section 4.4). A click sends the message into the work of the checked-out node. The tooltip is `Steer the running turn with this message: running commands move to the background and the current step is interrupted`, or `Steer this node: wake it with this message; running commands move to the background`. |
| Prompt snippets | Opens a menu of pre-written instructions. A click inserts the text into the input box. Nothing is sent. Spinney ships `Plan` and `Implement Parallel`. Add your own rows with `spinney.promptSections` (section 11). |
| **Attach** | Opens one file dialog for any file. An image file becomes an attachment (section 9). Any other file goes into the input box as a path reference (section 3.6). The tooltip is `Attach or reference a file`. You can also paste an image into the input box. |
| Model dropdown | Picks the model card for a new node. A send that continues this conversation keeps the frozen setup (section 3.4). The list groups the cards by provider. |
| Gear button | Opens the model-cards page. The tooltip is `Manage model cards…`. |
| Thinking-effort dropdown | Picks the thinking level. The list is the list of the active card. |

**Send** and **Stop** are one button with two meanings. The button shows **Stop** while the checked-out node runs a turn, or while that node still owns unfinished work, and the input box is empty. With text or an attachment in the box, the same button shows **Steer** (section 4.4). **Stop** and **Steer** replace every other button, so **Send**, **Compress** and **Continue with new context** go away while one of them shows. `Enter` goes through the same button, so it steers when the button shows **Steer**.

A node owns unfinished work while a background terminal or a sub-agent batch runs, or while a completion notice waits for it. You cannot send into such a node. There is no queue. Press **Stop** first, or send from another node.

Another branch or another session can run at the same time. It does not block this composer.

After you send, the cursor goes back into the input box. The cursor also goes back when you return to the Spinney window.

A sub-agent card has no composer. Its branch is read-only, and the banner says `Sub-agent branch (read-only) — driven by the main agent through spawn_agents / send_agent_message`.

### 3.2 The tree toolbar and the gestures

The toolbar holds two buttons:

- **Follow the active node** (`⦿`). The view keeps the streaming node on screen.
- **Fit the tree to view** (`⤢`).

| Gesture | Result |
|---|---|
| Wheel | Scrolls the view. |
| `Ctrl`+wheel | Zooms. |
| `Alt`+wheel | Pans up and down. It also works over a card or the input area. |
| `Shift`+wheel | Pans sideways. |
| Middle-button drag | Pans. |
| Right-button hold | Pans toward the pointer. |
| Drag the bottom-right corner of a card | Resizes that card. |
| Right-click a card header | Opens the card menu. It holds `Copy node ID`. |

A manual pan or zoom switches that button off.

Each card header carries the turn title, a status chip, and a **🗑** button. The button deletes the branch at that turn (section 4).

The body of a card has two parts, from top to bottom.

The first part holds your message. Spinney always shows this part, and it never folds it. Spinney renders this part as Markdown.

The second part is the work log. It is the only part that scrolls. The work log holds every line of the turn in the order that the turn made them. The final answer is the last block of the work log, and it is Markdown. The text that the model writes on the way is Markdown too.

A code block shows with syntax colours. Spinney colours a code block when it knows the language. A code block in a language that Spinney does not know shows as plain text.

The steps fold. A turn can show one group of steps or more. A tool line starts a group. A text block of the model ends it. The header of a group is `Ran N steps`, or `Ran 1 step` for one call. A thought counts as one step. The tool lines of the group are below the header, and Spinney indents them. The thinking lines are also indented. A group holds the thinking lines, the tool lines, the notices, the background-job notices and the `HARNESS` blocks. The thinking lines of a round are in its group, including the one that comes before its first tool call. The text that the model writes on the way stays in the work log, between the groups. A group is open while its round runs. A group folds when the text below it is complete. The group of the last round folds when the turn ends. Click the header to open that group, or to close it. A header click only opens or closes the group. A group also stays open while you read a thinking line inside it. It folds when you close that line. It also folds when you scroll the work log back to the end. The work log carries a green dot. The dot shows the follow mode. When the dot is green, Spinney follows the newest content. You can scroll while the dot is green. When you scroll up, the dot goes dim and Spinney stops following. When you scroll back to the end, the dot becomes green again. To follow again at once, click the dim dot. Click the green dot to stop the follow mode. A live turn starts with the dot green. A finished turn starts with the dot dim. The dot is centred on the scrollbar of the work log.

Two kinds of line carry the work of the turn.

A thinking line holds the thinking of the model. The line starts with the tag `Thinking`. The tag is bold, italic and dim. While the turn runs, the line is open: the tag has its own line, and the paragraph is below it. The paragraph is not italic. The paragraph is dim. Spinney indents a thinking line like a tool line. The paragraph has a maximum height. Scroll inside the paragraph to read the rest. The open paragraph has its own green dot at the bottom right. The dot shows the follow mode of the paragraph. When you scroll the paragraph up, its dot goes dim. The next text does not move the paragraph back. Click the dim dot to follow the newest text again. A click on that dot does not open or close the line. When the turn ends, the line becomes one line. The tag is the first part of that line. The start of the thinking is the second part, in italic and dim. Click the line to open it. The open line shows the whole text and the token line. Spinney shows the text as the model wrote it. Click it again to close it. A line that you clicked stays as you left it.

A tool line holds one tool call: a verb, a label, and a time. A bold verb starts the line, for example `Read`, `Edited`, `Ran` or `Searched files`. The label is the short name that the agent gave to the step. When the agent gave no name, the label is the path, the command, the pattern or the session. The verb and the label use the dim text colour. The verb and the label are also italic. The label of a command or a pattern uses a monospace font and a smaller size. That label is not italic. The time is the duration of the call. It moves while the call runs, and it stops when the call ends. While the agent writes the call, the line shows the fixed label `Writing tool call...`. When the call starts, the verb, the label and the time replace that label. A line of a file tool also shows the lines that the call changed. The number of added lines is green, and it has a `+` before it. The number of removed lines is red, and it has a `-` before it. Spinney does not show a number that is zero. A call that changes no line shows neither number. Click the line to open the call. Spinney shows the call in the shape of its tool. A file shows with line numbers. A change shows as the red and the green lines of a diff. A command shows its output in a terminal shape. A directory shows its entries. An image shows as a picture, and a click opens the file in the editor. The path at the top of a file result opens that file. A long path gets shorter from its start, and the file name stays complete. The label of a file tool gets shorter the same way. Hover over a shortened path to show the whole path. In a directory listing, a click on a file opens that file. A folder entry has no click. A search shows each hit as its file, its line and the text, and a click opens that file at that line. A list of the session tree shows the number of nodes. A session call shows the session, the text that it sent, and the number of rounds that are left. The collapsed line also shows the rounds. A rename or a hand-off shows one sentence. A completion notice that starts a new round is one plain line, and the steps of that round follow it. A click on that line shows the summary of the batch. A completion notice in the middle of a round is a line like a tool line: its tag names the producer, and its output is one click away. The arguments of the call show as one line of words, never as JSON. The text uses a smaller, dimmer font. The error text follows when the call returned an error. The token line comes last. Click the line again to close it.

The card does not grow with each step. It scrolls inside the work log. While the turn runs, the card keeps a fixed height, so its buttons stay where they are. When the turn ends, the card shrinks to its content. Drag the bottom-right corner of the card to set a different size.

While the turn runs, an open card is 840 pixels high by default. A dragged card can be up to 1200 pixels high.

Only the last cards of the branch stay open. Spinney keeps the last six turns of the branch open. A turn above them is one line, and that line shows the start of the turn. Click the line to read the turn. The turn then opens, and it becomes the turn that you work on.

A sub-agent card or a background job card is a compact monitor. It is 200 pixels high. It shows the live progress of that sub-agent: the status, the counters and the tail of the work log. It does not show the whole transcript. Spinney opens the sub-agent card that you are reading at its full height, and that card shows everything. The other cards stay compact. Spinney puts three of the cards beside one node into one column, and starts a new column to the right when the column is full. The cards of the sub-agents that those sub-agents spawned stand in their own columns to the right. The conversation below a node is therefore not pushed far down by the sub-agents it spawned. A sub-agent card shows the colour of the family it belongs to. The cards that this sub-agent spawned use the same colour, with more saturation and less lightness. A sub-agent card uses a warm colour. A background job card uses a cold colour.

Press `Ctrl+Alt+D` to write a layout diagnostic to the output channel.

### 3.3 The status row

The row under the input box shows the state of the session.

| Item | Meaning |
|---|---|
| Status dot | Dim when the session is idle. Amber and pulsing while anything streams. |
| Status line | `Ready`, `Thinking…`, `Uploading images…`, `Stopping…`, `Interrupted`, `Error`, or a retry message (section 10). |
| `ctx N%` | The context window usage. It divides the prompt tokens of the **previous** request by the `contextWindow` of the card. It is a readout, not a limit. It can be wrong. |
| `bal …` | The wallet of the answering provider. `bal –` means that no number exists, for example on a provider with the `none` balance dialect. Spinney reads the wallet once and never retries. |
| `tok/s` | The output speed. It is a local estimate, not the count of the provider. |

The outline of the checked-out card shows the prompt-cache hit rate of that card. It combines all requests of the card. Blue means that every prompt token came out of the provider's cache. Red means that none of them did. Purple is the middle, at half. A card whose provider reports no cache numbers keeps the usual outline colour.

The token line of a step is a bar docked at the bottom of the card, just above the input box. It does not scroll with the log, so it stays in view. It shows the totals of the card: `Prompt: 1200 / Completion: 340, Cache Hit: 1000 / Miss: 200`. The totals come from all requests of the card. When the card has a cache rate, the bar also shows it, in the colour of the rate: `Cache Hit Rate: 83.3%`. The rate is all requests of the card. The bar changes while the turn runs. When the turn starts, the bar shows `~` in place of every number until the provider reports the first one. A card whose provider reports no cache numbers shows no rate. A collapsed card does not show the bar.

A `HARNESS` block holds the exact text that the harness sent to the model. The `HARNESS` blocks sit in the work log with the other steps.

A reply can hold a link to a file. The link opens that file in an editor tab. The tab selects the lines of the link and shows them in the centre of the editor. A link can name one line, or a range of lines. The path of the link is relative to the workspace root. A link with no line opens the file at the top. Example: `src/extension.ts:12-20` opens that file and selects lines 12 to 20.

The readouts `ctx`, `bal` and `tok/s` stay in English on purpose. A badge on a card is a translated word: `Sub-agent`, `Research sub-agent`, `New context`, `Context compression`, `Global job` or `Delivered`. The tooltip of a badge is also translated.

### 3.4 The frozen setup and the trees

A conversation is frozen on the setup it started with. The setup holds the model card, the thinking level, the reply language, and the shipped system prompt. A plain send always uses the frozen setup.

A pick of another model card, thinking level, or reply language makes the live setup differ from the frozen one. The composer then shows both setups, one line each:

- `Sending with: {0}`. The setup that a send uses.
- `New setup: {0}`. The setup that a new node freezes.

The value holds the card, the thinking level, and the reply language. Example: `Sending with: deepseek-flash · medium · English`.

Spinney does not ask this question on a plain send. A plain send always uses the frozen setup. The two identity lines say so, and the frozen setup keeps the prompt cache of the provider.

Two entries sit beside Send, and each answers one question. **Compress** moves this conversation into a new context window at any fill level: it asks which handoff (section 10.4), and it puts a compression card below your window. **Continue with new context** shows only when the setup the composer shows differs from the frozen one: it continues the conversation under the live setup, and forks the tree so the old one keeps its own bytes.

A click on **Continue with new context** asks `Continue with the new workspace or model configuration?` The text names the size of the history in tokens. The answer is **Continue**. Spinney copies this tree into a new tree, and the copy starts under the latest configuration. The old tree keeps its own configuration and its own bytes.

A click on **Compress** asks `Start a new context window?` with **Simple** and **Agentic** (section 10.4). Spinney then puts a compression card below your window, and no new window opens. The setup question belongs to the window, so Spinney asks it when your send opens the window: `Which setup does the new window continue on?` with **Keep this window’s setup** and **Use the latest setup**. Spinney asks it only when the two setups differ. With the same setup on both sides, it sends without a question.
Press `Escape`, or click the close button, to dismiss the question. A dismissed question sends nothing, kills nothing, and Spinney keeps your text in the input box. Spinney checks the state again before it acts, so a change during the question sends nothing and shows a message.


A session can hold several trees. Spinney places the new tree beside the current one. The view shows the trees side by side, moves to the new tree, and each tree stays interactive. Check out a node of the tree that you want to continue, then send.

### 3.5 Reload the chat webview

A chat tab can show an old picture of the conversation. For example, a card stops changing, or only one part of the tree shows. The conversation is correct, and a running turn continues.

Run **`Spinney: Reload Chat Webview`** to build the tab again from the state of the session. Use the command when the tab shows a frozen picture, or when a card does not change.

The command does not change the conversation. It does not stop a running turn. With no chat tab open, Spinney answers `Spinney: no chat tab is open for this window.`

### 3.6 File references with @

Type `@` at the start of a word in the input box. A file list opens at the cursor. The list holds the files of the workspace, and the files of any folder that you name.

`@` is a trigger. A row with a folder walks into that folder: the `@` stays, and the text after it becomes the folder. The list then shows what is inside the folder. A row with a file finishes the reference: Spinney removes the `@` and the text after it, and the path takes their place. No `@` reaches the model.

A pick from the workspace inserts a path relative to the workspace root. Example: `src/chat/runtime.ts`. A pick from another folder inserts an absolute path. Example: `C:\repos\app\notes.md`, or `/home/me/notes.md`.

Type one of these prefixes to start an absolute path:

- `/` starts at the root of the file system.
- `~` starts at your home folder.
- `C:` starts at a drive. Any drive letter works.
- `./` starts at the workspace root, and `../` starts at the folder above it.

An absolute path matches names inside one folder only: the folder that you name. When nothing matches, the list is empty.

The last row is **Browse…**. It opens the file dialog. A file inside the workspace goes in as a relative path. Any other file goes in as an absolute path.

The list matches three shapes. Only the file name takes part in a match, never the folder that holds it.

- A file name, or a part of a file name. The case does not matter.
- A pattern with `*`, `?` or `[...]`. The list reads the text as a glob or as a regular expression on the file name.
- A Chinese file name, by pinyin. The whole spelling and the initials both match.

If you type a path, the list shows what is inside that folder. Text after the last `/` filters that list.

Each row shows the file name first. The folder path follows it on the right, in grey. Spinney shortens the folder path from its left when the row is too narrow, so the part near the file stays.

Capital letters matter. If you type a capital letter, Spinney shows only names that have a capital letter at that position. Example: `ISS` finds `ItemSpreaderService.cs`. The name in lower case, `iss`, finds that file and lowercased names too.

The list shows 50 rows at most. Keep typing to make the list shorter.

The keyboard works as follows:

- `↑` and `↓` move one row. `Page Up` and `Page Down` move one page.
- `Enter` takes the row: a folder's own path, or a file's path. `Tab` goes into a folder.
- `Escape` closes the list. Your text stays in the input box.
- A click on a row accepts that row.

With an empty `@`, the files that you picked earlier in this session come first. The other files follow in path order.

A reference is a path only. Spinney does not send the file content. The agent reads the file itself with the `read_file` tool. The agent can read one line range of the file.

With no folder open, the list shows the scratch folder instead (section 16).

### 3.7 Search a conversation

`Ctrl+F` searches the conversation of the tab that you are in. `Ctrl+Shift+F` searches all conversations of this workspace. Both keys open a find bar at the top of the chat tab.

Spinney searches the question and the final answer of each card. It does not search the steps between them. It searches every branch of the conversation, not only the branch in view. It also searches sub-agent cards and compression cards. It does not search background terminal cards.

The find bar matches text the way the VS Code search box does. Three buttons control a match:

- **Match case** (`Alt+C`) matches the capital letters. The default is off.
- **Match whole word** (`Alt+W`) matches a whole word only. The default is off.
- **Use regular expression** (`Alt+R`) reads the query as a regular expression. The default is off.

Spinney ignores **Match whole word** while **Use regular expression** is on. An invalid regular expression puts a red border on the input box. The reason follows the border.

The keyboard works as follows:

- `Enter` or `F3` goes to the next match.
- `Shift+Enter` or `Shift+F3` goes to the previous match.
- `Esc` closes the find bar.

The find bar shows the current match and the number of matches. When nothing matches, it says how many cards it searched.

A single click on a result selects it. A double-click on a result opens its card. `Enter` on the current result does the same. Spinney opens the tab of that conversation. It puts the card in the centre of the view, and it marks the matched text inside the card.

`Ctrl+Shift+F` also opens the result panel at the left of the tab. The panel groups the matches by conversation and by card. Each row shows the title of the card, a `Question` or `Answer` label, and the text around the match. The header shows the number of matches. The list stops at 200 rows. When the list stops early, a line at the top of the list says so. Two causes exist: too many matches, or no time left. Narrow the query, then search again.

Two limits are deliberate:

- Spinney searches the conversations of this workspace only. It never reads the data of another folder or another window.
- Spinney does not search tool output. It searches no tool call, no tool result and no thinking block.

`Ctrl+Shift+F` works only while the focus is in the chat tab. Outside the chat tab, VS Code opens its own file search. To search from any place, use one of the two commands.

Two commands start a search:

- **`Spinney: Find in Conversation`** opens the find bar for the conversation of the current tab.
- **`Spinney: Find in All Sessions`** opens the find bar for all conversations of this workspace. It also opens a picker. The picker lists the matches while you type, so you can jump to a match without the panel.

### 3.8 The file dock of a card

A card shows a file dock when it wrote a file. The dock is above the token line of the card. A card that wrote no file shows no dock. A card that only read files shows no dock.

The dock is one line. The line shows the number of files that the card wrote, and the number of lines that the card added and removed. The added count is green, and it has a `+` before it. The removed count is red, and it has a `-` before it. Spinney does not show a count that is zero. The dock is folded.

Click the line to show the files. The dock shows one row for each file. A row shows the number of lines that the card added and removed in that file, then the path of the file.

Click the count of a file to show the change of that file inside the dock. The dock shows the change in the same viewer as a tool step, as the red and the green lines of a diff. Click the count again to hide the change.

Click the path of a file to open that file in an editor tab.

## 4. Branches

### 4.1 Branch from a turn

1. Click the header of the turn you want to branch from. The card expands, and the composer moves into it.
2. Write the new message. When the turn already has a child, the banner shows `⤷ branching from {0} — your reply starts a new branch`.
3. Press **Enter** or click **Send**.

The new turn becomes a sibling branch. Spinney deletes nothing. The old line stays in the tree as dimmed one-line cards. One click brings it back.

A checkout is free. You can check out another turn while a turn streams. The checkout moves the view, not the running turn.

You can also branch from a prompt that you sent before. Move the pointer over the question in the card. A pencil appears at the top right corner of the question. Click the pencil. The question becomes an input box. Change the text, then press **Enter**. Spinney sends the changed text as a new branch from the turn above the card. The original turn stays in the tree as a sibling branch. Press **Shift+Enter** to add a line. Press `Escape` to cancel, or click the **✕** at the top right corner of the box, or click away. The images of the original prompt stay with the changed prompt. You can do this while the turn runs. The new branch starts from the turn above the card, and the running turn does not change.

### 4.2 Delete a branch

1. Hover the header of the turn that starts the branch.
2. Click **🗑**. The tooltip is `Delete this branch — this turn and everything below it`.
3. Read the confirmation. It names the turn count, the transcript dumps that go away, and the background terminals that Spinney kills. Click **Delete Branch**.

The palette command `Spinney: Delete Branch at Checked-out Turn` does the same for the checked-out turn.

Spinney refuses the delete in two cases:

- A turn runs inside the branch: `Cannot delete a branch while a turn inside it is running. Wait for it to finish (or stop it) first.`
- A sub-agent runs inside the branch: `Cannot delete a branch that contains a running sub-agent. Kill it first.`

A turn in another branch does not prevent the delete. Each branch of a session runs independently.

After the delete, the checkout moves to the parent of the branch. Deletion is permanent. Transcript dumps leave the disk too, so `search_transcripts` no longer finds them.

### 4.3 Stop

**Stop** is one action with one meaning: a stop of everything the node owns.

| What runs | What Stop does |
|---|---|
| The turn of the node | Aborts it. The partial output stays in the card. |
| Its sub-agents | Kills the batch and its depth-2 children. |
| Its background terminals | Kills the process trees. |
| A queued completion notice | Writes the notice into the history of the node instead. The model sees it with your next prompt or with **▶ Continue**. |

Stop touches one node. Other branches and other sessions keep running.

Press `Ctrl+Shift+C` to stop the checked-out node from the keyboard. The shortcut stops the node also when the input box has text. **Steer** is not on the shortcut.

### 4.4 Steer

**Steer** is the **Stop** button while the input box has text or an attachment. A steering message goes into the work that is in progress. It does not open a new card.

| What runs | What Steer does |
|---|---|
| A model request | Stops the request. The text that already arrived stays in the card. |
| A tool call | Stops that call. The other calls of the same step do not start. The model sees a result for each call. |
| A foreground command | Moves the command to the background of the node. The command keeps running, and its completion notice comes as usual. |
| A background terminal, or a sub-agent | Nothing. It keeps running. |
| A synced sub-agent batch | Moves the batch to the background. The batch reports as a notice when it ends. |

The message shows as a blue bubble in the middle of the card, between the steps. It is never in a folded step group. The turn continues after it.

If the turn ends before the message reaches the model, the text goes back into the input box. It comes before the text that you typed in the meantime. Images go back to the attachments.

A node with no running turn starts a new round on the same card with the message. This node can be one that owns unfinished work.

## 5. Sessions and tabs

The **Sessions** view lists every session, newest change first. Each row shows the title, a state icon, and a line `{0} node(s) · <time>`. A session that runs a turn or a background job shows a spinner.

One session owns exactly one tab. Opening a session focuses its tab. It never opens a second one.

| Action | How |
|---|---|
| New session | Click **New Session** in the view title bar. |
| Open a session | Click its row in the list. |
| Rename | Right-click the row, then `Spinney: Rename Session…`. A manual rename locks the title. |
| Auto-rename | Right-click the row, then `Spinney: Auto-rename Session`. This drops the lock and generates the title again now. |
| Copy the session id | Right-click the row, then `Spinney: Copy Session ID`. |
| Delete one session | Hover the row, then click **🗑**. |
| Delete many sessions | `Ctrl`-click or `Shift`-click the rows, then click **🗑** on any selected row. Spinney deletes the whole selection behind one confirmation. |
| Clear a conversation | Run `Spinney: Clear Conversation`. |

With `spinney.autoSessionTitles` on, Spinney names a session once, from its conversation, after the first turn. It does not change the name again when the conversation grows. A rename stops the automatic naming. If the model call fails, the title falls back to the first prompt, and Spinney tries again on a later turn.

A session keeps its history in the session data folder of the extension, as plain files: one folder per session, one file per node.

| Action | What happens |
|---|---|
| Export the data | `Spinney: Export Session Data` copies the folder where you say. The deleted sessions and the internal locks stay behind. |
| Import data | `Spinney: Import Session Data` adopts the sessions of another folder into this window. A session already here is not replaced. |
| Keep the data on a synced drive | Set `spinney.dataDir` to that folder. It applies on the next window reload. |

| Event | What happens |
|---|---|
| Window reload, or a restart of VS Code | The sessions and the open tabs come back. |
| Close a tab | The session stays. Only the tab goes away. A running turn continues. |
| A second window opens the same folder | One window owns the sessions of a folder. The other window shows the same sessions, and you can browse and read them there. It refuses every change: send, continue, new session, delete, rename, and clear. The message is `Another window owns this workspace’s sessions, so this window is read-only. Close that window (or use it) to continue here.` |
| Delete a session | Spinney removes the history, deletes the transcript dumps, and kills the background terminals. It refuses while a turn runs. |
| Delete the last session | Spinney creates a fresh empty one. |
| Move to another computer | `Spinney: Export Session Data`, then `Spinney: Import Session Data` on the other one. |

## 6. Models and providers

A **model card** is one selectable model. A **provider** is one endpoint. A card always names one provider.

Open the model-cards page with **`Spinney: Open Model Cards`**, or with the gear button beside the model dropdown of the chat. The page draws the providers as roots and their cards as branches. Select a node to open its form.

The page holds your edits as a draft. It shows `* ` in the tab title and `You have unsaved changes.` in the status strip. **Save** writes everything at once. **Revert** drops the draft.

Spinney checks the draft in the page and again in the host. A refused save writes nothing.

The page saves at the **Global** scope of `settings.json`, so the cards belong to your VS Code profile. Every other `spinney.*` key is window-scoped.

### 6.1 Provider fields

| Field | Meaning |
|---|---|
| id | The key in `spinney.providers`. It never changes. A row with the id `default` replaces the built-in provider. |
| `name` | The display name. Spinney shows it in the model dropdown groups, in the wallet line, and in the API key prompt. |
| `baseUrl` | The API root, for example `https://api.deepseek.com`. A request goes to `POST <baseUrl>/chat/completions`. |
| `balance` | How Spinney reads the remaining credit. See the table below. |
| `sessionHeader` | How Spinney tells the endpoint which conversation a request belongs to. `none` sends no such header. `opencode` sends `x-opencode-session`. |
| `concurrency` | How many requests can be in flight against this endpoint. `0` means no limit. |

| `balance` value | Request | Result |
|---|---|---|
| `none` | No request. | No wallet figure. This is the default for a new row. |
| `deepseek` | `GET /user/balance` | The total, the granted part, and the topped-up part. |
| `openrouter` | `GET /credits` | The remaining credit, in USD. |
| `moonshot` | `GET /users/me/balance` | The available balance, in CNY. |

A row that leaves `balance` out is read by its host: `api.deepseek.com` gives `deepseek`, anything else gives `none`.

`sessionHeader` has two values. `none` sends no header. `opencode` sends `x-opencode-session: ses_…`, which the OpenCode Console gateway requires. A row that leaves `sessionHeader` out is read by its host too: `opencode.ai` gives `opencode`, anything else gives `none`. Spinney sends one value for each context window. A new window or a fork starts a new value. A sub-agent sends its own value.

### 6.2 Model card fields

| Field | Meaning |
|---|---|
| id | A generated id. It never changes, so a rename is safe. Sessions and transcripts store the id. |
| `name` | The label in the model dropdown. Two cards cannot share a name. |
| `providerId` | The provider this card talks to. |
| `oaiModel` | The wire model name that goes into the request. A new card is not valid before you set it. |
| `contextWindow` | The token budget of the card. The `ctx` readout divides by it. It is not the output cap of the API. |
| `concurrency` | How many requests this card can have in flight. `0` means no limit. A card never exceeds the limit of its provider. |
| `vision.enabled` | Whether the card accepts images. |
| `vision.transport` | `deepseek` uploads an image to `POST /files` and references the returned id. `openai` puts a `data:` URL in the request body. |
| `searchProvider` | Which engine leads web search. `builtin` uses the built-in backends. `deepseek` uses the search API of the provider of this card. The built-in card `deepseek-flash` uses `deepseek` when the field is absent, also after you change its other fields. A card you create uses `builtin`. See section 19.1. |
| `efforts` | The thinking levels of this card, in dropdown order. The names are free. |
| `defaultEffort` | The level a new session starts on. It must be one of the `efforts` of this card. |

Spinney probes nothing. The context window, the image support, the transport, and the search engine are your declarations. A wrong `contextWindow` mis-sizes the `ctx` readout.

Built-in rows cannot be deleted. You can edit them. The page always shows the built-in provider and the built-in `deepseek-flash` card. A fresh profile has no rows in `settings.json`. The page shows both rows, and the first save writes them into `settings.json`.

### 6.3 Choose a model

The model and the effort belong to the node, not to the tab:

1. A turn stores the card and the level it ran with.
2. A follow-up uses the card and the level of the nearest ancestor.
3. A new session starts on `spinney.model`, or on the built-in `deepseek-flash` card.

A pick in a dropdown sets the live setup. A new node freezes the live setup. A send that continues a frozen conversation keeps the frozen setup (section 3.4). A checkout drops the pick, and the dropdowns follow the checked-out node.

A model, effort, or reply-language change never rewrites the setup of a frozen conversation. The new value applies to the next new node.

The two dropdowns are disabled while any turn runs in the session.

## 7. Thinking effort

The thinking-effort dropdown holds the levels of the active card. Each card owns its list. A switch of the card switches the list with it.

The level `none` is special. It sends no `reasoning_effort` at all, and the system prompt loses the effort sentence.

Spinney never sends a level that the card does not declare. A level that the card does not offer falls back to the `defaultEffort` of that card, without a message.

## 8. Sub-agents, sessions and background terminals

### 8.1 Sub-agents

The agent starts a sub-agent with the `spawn_agents` tool. Each sub-agent runs its own conversation in parallel. Its card sits beside the parent card, with a `Sub-agent` badge. A read-only sub-agent has a `Research sub-agent` badge.

| Fact | Detail |
|---|---|
| Depth | Two levels. A sub-agent cannot start a deeper one. |
| Count | `spinney.maxConcurrentSubagents` level-1 sub-agents at a time (default 15). Extra tasks wait in a queue. |
| Second level | Each sub-agent starts at most `spinney.maxLevel2Subagents` children (default 2). |
| Mode | A writable sub-agent can change files and run commands. A read-only sub-agent can only read. |
| Card | The badge line shows the depth, the model, and `write` or `ro`. The **✕** button kills it. The card also shows how long the run takes. The number ticks while the sub-agent runs, and it stays on the card after the run ends. |
| Result | When the sub-agent finishes, Spinney delivers a notice to the parent. The notice carries the duration of the run. The card shows the `Delivered` badge. |
| Report | Spinney delivers the notice at the next tool boundary of the parent turn. While the parent is idle, Spinney injects the notice into the parent node. It never makes a new node. |

A sub-agent batch waits at most `spinney.subAgentSyncSeconds` (300 seconds by default) as well. When the batch still runs at that time, `spawn_agents` in `sync` mode (the default) and `send_agent_message` return the agent ids. Every summary then arrives later as one batch notice.

You cannot type into a sub-agent card. To continue a finished sub-agent, ask the parent agent to do it.

On **Stop**, Spinney kills the whole sub-agent subtree of that node. It writes the pending notices into the history of the node. A stopped sub-agent never resumes on its own.

After a restart, a sub-agent that was running shows as `killed`.

### 8.2 Background terminals

A background terminal holds a long command while the turn continues. The agent starts one through `exec_command` with `run_type`.

A command that still runs after `spinney.execForegroundSeconds` (30 seconds by default) moves to the background by itself. Nothing is lost and nothing is killed. The result of the tool gives the id of the job, and the agent can continue its work or end the turn.

`run_type` gives the call its identity. It has three values. Decide by the lifecycle of the job, not by how long the command may take. When you are not sure, use the default.

| Value | What Spinney starts | What it costs |
|---|---|---|
| `foreground` | Nothing at first. The command runs in the turn. After `spinney.execForegroundSeconds`, Spinney moves it to the background. This value is the default. | Nothing, while the command ends in time. After the move, the same as the row below. |
| `background` | A job on that node, at once. | The node cannot send a message until the job ends. Spinney sends a completion notice at the end. |
| `global` | A global job, at once. The job locks no node. | The node stays free. The job never sends a notice, so the agent learns its result only when it asks. Any node in the session can read the job or kill it. |

No job has a deadline. A job runs until the command ends, or until Spinney or you kill it. There is no `timeout` argument and no `timeout_behavior` argument. A call that still gives one of them gets an error, and nothing starts.

The agent reads a job with `check_command`. The answer gives the status and the output so far. A status check does not wait, so the agent must not check a running job many times. The agent waits with `wait_for_command`: the tool waits at most the number of seconds it gives, and it returns as soon as the job ends. When the wait ends first, the agent can wait again. The agent ends a job with `kill_command`. A sub-agent that can run a command also has these three tools.

When the agent starts a job or moves it to the background, Spinney tells the agent that it can continue its work or end the turn: the completion notice arrives when the job ends.

The agent does not start a process in the background itself, for example with `&` or `Start-Process`. Spinney cannot track such a process, and you cannot stop it from a card.

The card shows `#<id>`, the status, the elapsed time, the command, and the last output lines. The elapsed time ticks while the command runs, and it stays on the card after the command ends. The result of the command also tells the agent how long the command took. A global job shows the `global` badge: the badge means that the job is bound to this VS Code window, it is fire-and-forget, and the card never waits for the agent.

| Status | Meaning |
|---|---|
| `running` | The command runs. The **kill** button is live. |
| `pending delivery` | The command finished. The notice waits for the agent. |
| `exit {0}` | The exit code of the command. |
| `killed` | Spinney or you killed the process tree. |
| `finished` | The end of the record. |

A detached job never shows `pending delivery`, because it sends no notice.

A background job belongs to the node that started it. It does not lock another branch or another session. The `#id` is a session counter, not an operating-system pid.

When the job ends, Spinney delivers a notice the same way it delivers a sub-agent notice. After that the card stays as a record with a `Delivered` badge.

Spinney kills a running job in these cases:

- You press **Stop** on the owning node.
- You delete the branch or the session, or you clear the conversation. A modal asks first.
- You close the window.

After a restart, a job that was running shows as `interrupted`. A card never claims to be live when it is not.

A sub-agent can start and manage a background terminal of its own. A read-only sub-agent cannot run a command at all.

### 8.3 Sessions and nodes

The agent can work with other sessions. It has six tools for this.

| Tool | What it does |
|---|---|
| `create_session` | Create a new session, name it, and send the first message there. The call returns at once, so the turn of the agent continues. The new session runs its own turn in parallel. Spinney does not open or focus its tab. The new session shows in the Sessions view. The first message of the new session gets the rounds that the caller has left. |
| `send_session_prompt` | Send a prompt to a session. The prompt is a user message, and it starts one new turn. It goes to the active node of that session, which is the node that a message from you would go to. You do not supply a node id. The call returns when the turn starts. It does not wait for the answer. It returns a receipt. After you send, end your turn. The answer comes back as a new turn on your node. A session cannot send a reply while it runs a turn. The prompt is refused while the other session runs a turn or still owns work. The refusal names `wait_for_session_idle` and `interrupt_session`. The call requires a round budget (`max_rounds`). |
| `wait_for_session_idle` | Wait until a session can take a prompt. The default time is 30 seconds, and the maximum is 300 seconds. The call returns as soon as the session is free. If the time ends first, the result is normal, not an error. It names the node that holds the session and the reason. |
| `interrupt_session` | End the work in a session that a prompt from the agent started. It stops the turn, the background terminals, and the sub-agents of that work. It cannot stop a turn that you started. It reports what it stopped. |
| `list_sessions` | List the sessions with their id, title, node count, and the number of nodes that run. A query filters the list. |
| `list_nodes` | List the tree of one session. Each row shows the real state: `running` for a live turn, `busy` for a node that still owns work, and `checked out` for the node in view. A node that received a prompt shows `from=` and its remaining rounds. A query filters the rows. |

A new session cannot see the conversation that made it. The first message must hold everything the new session needs, including the node that must receive the answer. A tool call delivers nothing by itself: the message to the caller is a separate call, and it can come later.

The tools belong to the main agent only. A sub-agent cannot start a session, and it cannot send to one.

The round budget stops two sessions that answer each other without a person. The caller sends `max_rounds` with each message. The receiver gets one round less. It cannot increase the number. `spinney.sessionMaxRounds` is the maximum. A node with no rounds left cannot send. A message that you type starts a new budget.

### 8.4 The terminal dock

The terminal dock shows every detached terminal of the window. It is at the top right of each chat tab. You can see and control a job from any tab, whatever session owns it. A background job of a node is not in the dock. It is on the card beside its node.

The header shows the count of running jobs, for example `Terminals · 1 running`. Click the header to fold or unfold the list. With no job, the dock is not shown. Each row shows the session title, the job number, the status, the elapsed time, the command, and the last output lines. A row shows the same facts as the card of that job.

| Row or button | Action |
|---|---|
| A running job | The **kill** button ends the process tree of the job. |
| A finished job | The **✕** button removes the row from the dock. |
| **Clear finished** | Removes all finished jobs from the dock. |

The **✕** button and **Clear finished** do not delete the job card. The card stays beside its node, with its status and its `Delivered` badge. To delete the card, use the delete button of the card, or delete the branch.

Spinney saves the removal in the session. A removed row stays away after a reload.

You cannot remove a running job from the dock. Terminate it first, and then remove it.

## 9. Images

Attach an image with the **Attach** button, or paste one into the input box. Pending attachments show as small pictures with an **×** button.

Click an image in one of your messages to open it. Spinney opens a copy of the image in an editor tab. This works on the first message of a card and on a steering message (section 4.4).

Only a card with `vision.enabled` accepts an image. Spinney ships `deepseek-flash` with image support on.

| Situation | What happens |
|---|---|
| The card has no image support | The attachment is refused: `Switch to an image-capable model ({0}) to attach an image.` |
| No card has image support | `No image-capable model is configured — add vision to a model card to attach an image.` |
| You switch to a card without image support | Spinney hides the images in the history. It keeps the data and restores it when an image-capable card comes back. |
| The transport is `deepseek` | Spinney uploads the image first. The status line then reads `Uploading images…`. **Stop** aborts that send. |
| The upload fails | `Could not upload: {0}. Those images were omitted.` |
| A side of an image is more than 8192 px | Spinney refuses the image: `{0} is {1}x{2} px. The provider accepts images of at most {3} px on each side, and Spinney could not make this one smaller, so it was not attached. Resize the image and attach it again.` |

An image can be up to 64 MiB. The formats are JPEG, PNG, GIF, and WebP. Spinney reads the format from the content, not from the file name.

The provider accepts an image of 8192 px on each side at most. Spinney makes a large image smaller before the upload. If Spinney cannot make the image smaller, Spinney does not attach the image.

An image of 4000 px costs the same as a small one. The agent reads an image with the `read_image` tool. Spinney crops the image and makes it smaller before the upload, so the model sees a longest side of 1024 px. The argument `rect` keeps one region at full detail. If the request already carries too many image bytes, the tool refuses the image. The tool then tells the agent to let a sub-agent look at the image.

An uploaded image cannot move to another provider. The `file_id` is private to the provider that made it. The card shows `[image hidden: it was uploaded to a provider that this model cannot read from]`. An `openai` transport has no such problem.

## 10. Errors, retries, and Continue

### 10.1 Automatic retries

Spinney retries a request up to 10 times. The waits are 1 s, 2 s, 4 s, and so on, capped at 30 s.

The status line shows `Model call failed ({0}/{1}); retrying in {2}…`. The first number is the attempt that failed.

Spinney retries these failures:

- A network error.
- HTTP `408`, `429`, or any `5xx`.
- A `200` answer with an empty body.

Spinney does not retry these failures:

- HTTP `400`, `401`, `403`, `404`, or `422`. These cannot fix themselves.
- A break in the middle of a stream. This retry would repeat output. Spinney sends the whole request again instead (see below).
- An image upload.
- A wallet read.

**Stop** during a wait ends the retry at once.

A stalled request is bounded. Spinney waits 20 s for the first byte, 20 s for the first chunk, and 60 s between chunks. A stalled request shows `Thinking…` with `tok/s` at 0.

Those ten attempts belong to one request. A failure that survives them does not end the turn. Spinney sends the same whole request again by itself, up to 3 more times, inside about 6 minutes for the whole turn.

The agent learns nothing about those attempts. Spinney sends the conversation exactly as it stands. When the answer had already started, Spinney keeps the half-written answer as a message of the model, and sends the request again after it. No text arrives twice.

A network error, a stalled stream, an HTTP `408`, an HTTP `429`, and a `5xx` get the new request. A refusal ends the turn at once.

The card shows one marker line while Spinney sends the request again, for example `⟳ Silent retry 1/3`. Spinney rewrites that line as the attempts advance, so the work log holds one line, not one line for each attempt. The agent never reads that line.

The status line reports the failed attempts and the waits, as it did before.

When every attempt fails, the turn still ends in an error, and the card keeps its button (section 10.2).

### 10.2 The card buttons

A card can carry one of two buttons. The button depends on the state of the node.

| Node state | Button | What it does |
|---|---|---|
| `interrupted` | **▶ Continue** | Resumes the turn in the same card. The partial output stays. The agent is told nothing. When **Stop** stopped a tool call in the middle, the agent gets one short note that names that call, and the card shows the note. |
| `error` | **↻ Retry** | Resumes the turn in the same card, from where it stopped. The finished rounds of the turn stay, so the agent does not repeat that work. The agent is told nothing. |

A card never holds a button for a new context window. The composer holds that entry, for every change of epoch (section 3.4 and section 10.3).

A button carries the work. You do not type the instruction yourself. A **Stop** followed by a new message behaves as before: your message starts a normal turn (section 4.3).

### 10.3 A full context window

A context window is full when the provider answers with a context-length error. A request also carries its images as uploaded bytes, and the provider caps these bytes at 200 MB for one request. A refusal for that reason is also a full window. For example, the message reads `Total image size exceeds the limit: max 200 MB per request, got 203 MB`. Spinney does not guess a limit from the `ctx` readout. The card shows a **⚠️** message. The composer shows **Compress**, and **Send** is disabled.

Spinney offers this button before a failure too. The button shows from about 90% of the `contextWindow` of the card. Nothing failed there, so the click is your own decision. A plain send at that point is still a normal send.

1. Click **Compress**, or **Compress and send** when the input box has text. If the node still owns running work, a modal asks first. It names the work that will stop.
2. Answer the question `Start a new context window?` with `Simple` or `Agentic`. Section 10.4 describes both answers. A dismissed question sends nothing, and the input box keeps your text.
3. Spinney puts a **compression card** below that node, and no new window opens. With `Simple`, the card is ready at once. With `Agentic`, Spinney runs the compression turn first, and the card is ready when that turn ends.
4. Type in the input box of the ready card and press Send. That send opens the new window. When the input box had text at your first click, Spinney sends it for you as soon as the card is ready.

The new window starts below the compression card. Its edge is dotted, its title is `Context window {0}`, and the badge is `New context`. The window keeps the frozen setup of the window it continues, not the setup of the compression turn.

The new window starts with the system prompt, the handoff of the card, and your message. The handoff of a `Simple` card names the transcript file of the previous window, the work that stopped, and the size of the previous window. It also holds the first request of the previous window, your last request, the files that the window changed, and the last answer, in a shortened form. The handoff of an `Agentic` card starts with the brief written by the compression turn, and the same facts follow it. Attachments cannot cross, so the handoff names them instead.

The old branch stays usable. You can send into it again, or press **▶ Continue** there, until it overflows again.

The `New context` tooltip is `This node starts a new context window; the branch above it is not sent to the model any more`.

Two details that are not faults:

- The pinned user message of the new card is your message.
- The harness text is English, whatever the display language. It also tells the new agent that what it received is a handoff, not a memory: the agent must say when a fact came from the handoff, and it must not report a command or a file as one that it ran or read unless it did so in the new window.

### 10.4 The two handoffs

The question has two answers. Both answers put a **compression card** below your window. The card has the badge `Context compression`, and it is **ready** when it carries its handoff. A ready card has a green border and its own input box. Type there to continue, and that send opens the new window.

- **Simple** costs no extra request. The card is ready at once. Its handoff points at the record of the old window, and the agent reads that record when it needs a detail. The list of the handoff holds the first request of the old window, your last request, the files that the window changed, and the work that was stopped.
- **Agentic** runs one more turn first. A **compression turn** on the card reads the window that ends. It reads the transcript on disk, the workspace, and the files that the window changed. It writes one short brief: the objective, your standing instructions, the facts, the changes, the checks, the dead ends, and the remaining plan. The card is ready when that turn ends.

A compression turn cannot change anything. It can read files, list folders, search files and search transcripts. Its card has no input box while the turn runs, and the card carries its own Stop. A `Simple` card has no turn, so it has no Stop.

A ready card has no Compress button. Send below it as often as you want. Each send opens a new window below the card, and the windows sit side by side: `Context window 2`, `Context window 3`, and so on.

The new window keeps the frozen setup of the window it continues, not the setup of the compression turn. Its badge is `New context`, and its edge is dotted. When the two setups differ, Spinney asks which setup the window uses now, when your send opens the window. `Keep this window’s setup` inherits the frozen setup of the conversation, which the provider has already cached. `Use the latest setup` freezes the current model and thinking level instead, so its first request misses the cache. With the same setup on both sides, Spinney does not ask.

You can stop a compression. If you stop it, or it writes nothing, the card has no handoff. It has no green border and no input box, and it keeps its Continue button. Press **▶ Continue** to run the card again. Spinney does not send your text after a stopped compression: your text stays in the input box, and another card shows it.

Once the card carries its handoff, the Continue button goes away. To compress the window again, start again from the window above.

The window that a compression produced has its own delete button. Delete that window when you do not want it. Spinney removes the window and everything below it. The compression card stays above it, with its handoff. The next send below that card opens a new window. To remove the compression turn, delete the compression card. That removes the card, every window that the card opened, and everything below those windows. Spinney does not use the number of a window again while a window that has that number remains.

The compression card is a normal card in the tree. Click it to read what it did. It shows its own tool lines. The answer of a compression is long. On that card the answer scrolls inside its own box, so the card keeps showing the steps above it.

A `HARNESS` block is one line: a blue label and the start of the text. Click the line to read the whole message in a small box that scrolls. Click the line again to close it. The box shows the Markdown of the message: the headings, the lists and the code read as such. Spinney renders the text when you open the box. The `[Harness: …]` title line is not in the box: the blue label is that line. The label names the block: `Compression instruction`, `Handoff summary`, `Context handoff` or `Harness note`.

## 11. Settings reference

All keys start with `spinney.`. Open the Settings UI, or edit `settings.json`.

| Key | Default | Meaning |
|---|---|---|
| `spinney.model` | `deepseek-flash` | The card id a new session starts on. It is an id, not a model name. |
| `spinney.providers` | `{}` | The endpoint rows. Edit them on the model-cards page. |
| `spinney.modelCards` | `{}` | The model rows. Edit them on the model-cards page. |
| `spinney.replyLanguage` | `auto` | The language of the answers of the agent. `auto` follows the VS Code display language. The new value applies to the next new node; a frozen conversation keeps its own language. |
| `spinney.promptSections` | `{}` | Extra prompt snippets, keyed by the name in the menu. A name that matches a shipped snippet replaces its text. |
| `spinney.execForegroundSeconds` | `30` | The time a command runs in the turn, in seconds, before Spinney moves it to the background. 30 seconds is the default. The minimum is 10. The command is not killed: it continues as a background job, and the agent receives its id. |
| `spinney.subAgentSyncSeconds` | `300` | The time a `spawn_agents` or `send_agent_message` call in `sync` mode can hold the turn, in seconds. 300 is 5 minutes. The minimum is 30 and the maximum is 1800. A batch that still runs at the end of this time returns the agent ids, and every summary arrives later as one batch notice. |
| `spinney.sessionMaxRounds` | `16` | The maximum number of rounds of one exchange between sessions. The minimum is 1 and the maximum is 64. The caller states `max_rounds` with each prompt. The value cannot be larger than this setting. |
| `spinney.maxInlineToolOutput` | `32768` | The size limit of a tool result, in bytes. A larger result goes to a file. The answer shows a preview of not more than 2048 characters. `0` turns the limit off. |
| `spinney.searchTimeoutSeconds` | `10` | The time limit of one search, in seconds. It applies to `search_files` and `search_transcripts`. The minimum is 1 second and the maximum is 600 seconds. The limit covers the whole call. A search that reaches the limit returns an error and no results. Then make the search smaller: use a narrower path, a tighter pattern, a glob, or less context. |
| `spinney.streamAnimation` | `true` | Animate the text and the rows of a live turn. New words fade in one after the other. New rows fade in. A wave and a moving highlight move along the verb of a step and along the tag of a thinking row while they are in progress. Turn it off to draw all the text and every row at once. This setting is the only switch. The reduced-motion setting of the operating system does not turn the animation off. |
| `spinney.notifyOnDone` | `both` | Tell you when a turn finishes while you are not on its tab. `window` shows a status bar item and a dot on the tab. `os` adds the notification of the operating system. `both` shows all of them. `off` gives no notice. See section 20. |
| `spinney.maxConcurrentSubagents` | `15` | How many level-1 sub-agents can run at once. Extra tasks wait. |
| `spinney.maxLevel2Subagents` | `2` | How many children one sub-agent can start. |
| `spinney.autoSessionTitles` | `true` | Name a session once from its conversation, after the first turn. |
| `spinney.saveSessionTranscripts` | `true` | Write each finished turn to disk as JSONL. |
| `spinney.saveSubAgentTranscripts` | `true` | Write each finished sub-agent conversation to disk as JSONL. |
| `spinney.subAgentTranscriptDir` | `""` | The folder for the transcript files, relative to the agent root. Empty means the extension storage. |
| `spinney.dataDir` | `""` | The folder that keeps the sessions. Empty means a fixed folder in the extension storage, which is not named after the extension id — renaming or reinstalling never moves your history. Set it to a folder you back up to keep the history outside this machine profile. Applied on the next window reload. |
| `spinney.diagnostics.log` | `true` | Write a diagnostics log for this window. It holds timings, counters and paths — never your conversation. Every line ends with a timestamp. A command also writes one line when it starts, a heartbeat line every 30 seconds, and one line when it ends. One file per window, oldest removed, rotating at 2 MiB. |
| `spinney.httpApi.enabled` | `false` | Turn on the local HTTP control plane. See section 14. |
| `spinney.httpApi.port` | `0` | The port of that control plane. `0` lets the system pick one. |

A change applies at once, with one exception: the `AGENTS.md` files need a window reload (section 13).

## 12. Commands reference

Every command lives in the Command Palette under `Spinney: `.

| Command | What it does |
|---|---|
| `Spinney: New Session` | Opens a new session. |
| `Spinney: Open Session` | Focuses the tab of a session. |
| `Spinney: Rename Session…` | Renames a session and locks its title. |
| `Spinney: Auto-rename Session` | Drops the title lock and names the session again. |
| `Spinney: Copy Session ID` | Copies a session id to the clipboard. |
| `Spinney: Delete Session` | Deletes the current session. |
| `Spinney: Export Session Data` | Copies your session data folder to a folder you choose. |
| `Spinney: Import Session Data` | Adopts the sessions of a folder you choose into this window. |
| `Spinney: Open Diagnostics Log` | Shows the diagnostics log of this window, and offers to reveal it. |
| `Spinney: Delete Branch at Checked-out Turn` | Deletes the branch at the checked-out turn. |
| `Spinney: Clear Conversation` | Empties the conversation of the current session. |
| `Spinney: Find in Conversation` | Opens the find bar for the conversation of this tab. |
| `Spinney: Find in All Sessions` | Opens the find bar and the result panel for all conversations of this workspace. |
| `Spinney: Open Model Cards` | Opens the model-cards page. |
| `Spinney: Set API Key` | Stores an API key for a provider. |
| `Spinney: Clear API Key` | Erases a stored API key. |
| `Spinney: Show System Prompt` | Opens the exact prompt that the model receives. |
| `Spinney: Show Request Payload` | Shows the complete JSON request body that the next request sends. |
| `Spinney: Open Global AGENTS.md` | Opens the instruction file for all workspaces, and creates it when it does not exist. |
| `Spinney: Show User Manual` | Opens this manual in an editor tab. |
| `Spinney: Reload Chat Webview` | Builds the chat tab again from the state of the session. |
| `Spinney: Test Web Search Backends` | Sends one test query to every search backend, and opens a table of the results. |

Spinney adds no default keyboard shortcut. The find keys of section 3.7 act inside the chat tab only.

## 13. Instructions for the agent

Spinney adds two instruction files to the system prompt.

| File | Applies to |
|---|---|
| `~/.spinney/AGENTS.md` | Every workspace on this machine. |
| `AGENTS.md` in the workspace root | The open workspace. |

The global file holds the rules that you want everywhere. The workspace file holds the rules of the project, such as the test command or the code style. Spinney puts the global instructions first and the workspace instructions second. When the two conflict, the workspace file wins.

Four facts to know:

- Spinney reads each file once, when the extension host starts. An edit does not reach a running window. Reload the window after you change a file.
- Run **`Spinney: Open Global AGENTS.md`** to edit the global file. The command creates the file when it does not exist.
- The global file applies to every workspace, and to a window with no folder open.
- With no folder open, Spinney reads no workspace file, because there is no workspace root.

Run **`Spinney: Show System Prompt`** to read the exact prompt that the model receives. The content follows the current model card, the thinking effort, the reply language, and the two instruction snapshots of the session. Run **`Spinney: Show Request Payload`** to read the complete JSON body of the next request.

## 14. Privacy and data

Spinney sends no telemetry. It connects only to the provider endpoints that you configure.

A request carries your messages, the tool results, and the images. It also carries the name and the version of Spinney, as its user agent, so that the provider can identify the client. A provider whose row sets `sessionHeader` also receives the identifier of the context window. The wallet read adds one request to the provider. An image goes to the provider as an upload or inside the request body, based on the transport of the card. A card that selects `deepseek` for web search also sends the search query to the provider of that card, and it sends the address of a page there only when that page has no readable text (section 19.1).

The extension keeps no copy of the uploaded image bytes.

| What | Where |
|---|---|
| Conversations | Files, in the session data folder of the extension: one folder for each session and one file for each node. `spinney.dataDir` moves that folder. An older build's state database is a migration source only. |
| Transcripts | JSONL files, one per finished turn and one per sub-agent. Folder: the extension storage, or `spinney.subAgentTranscriptDir`. |
| A large tool result | `<agent root>/.spinney/tool-output/`. |
| API keys | VS Code secret storage, encrypted by the operating system. Never in `settings.json`. |
| Settings | `settings.json`. The model-cards page writes at the Global scope. |

Spinney writes nothing into your `.gitignore`. Add the `.spinney/` folder yourself if you do not want the spilled tool output in a commit.

The conversations stay on disk after an uninstall. They are in the data folder of the extension. Section 15 removes them.

### 14.1 The HTTP control plane

The control plane is off by default. It listens on `127.0.0.1` and it needs a bearer token.

It exists for an external controller. `POST /continue` makes the agent run an instruction that comes from the caller. `POST /steer { nodeId, message }` sends a steering message into one node (section 4.4). Treat the port as a trust boundary of your machine. Turn it on only if you need it.

With the plane on, Spinney writes the port and the token to `<extension storage>/http/<instanceId>.json`.

## 15. Uninstall and clear data

1. Run **`Spinney: Clear API Key`** for each provider, or accept that the secrets stay.
2. Uninstall Spinney from the Extensions view.
3. Delete the folder `<extension storage>/de-yu.spinney` by hand. It holds the conversations, the transcripts, the backups, the diagnostics logs, and the control-plane file.
4. Delete the rows of an older build, if you ever ran one. That build kept the conversations in the state database. The key is `DE-YU.spinney`: one row in `globalStorage/state.vscdb`, and one in each `<workspaceStorage>/<hash>/state.vscdb`. The current build keeps the conversations in files, so step 3 removes them.

Note the two spellings: the folder name is lower case, and the row key keeps the case of the extension id.

Files that you directed to your own folders are outside these steps. Check `spinney.dataDir`, `spinney.subAgentTranscriptDir`, and any `.spinney/` folder.

## 16. No-folder mode

Spinney works in a window with no folder open.

- Relative paths in a tool call resolve against a scratch folder in the extension storage, `<extension storage>/no-workspace`. The agent reaches your real files by absolute path.
- The sessions live in the profile instead of the workspace. Every no-folder window of the profile shows the same sessions. Use one window at a time.
- Spinney reads the global `AGENTS.md` and no workspace `AGENTS.md`, because there is no workspace root.
- A spilled tool result goes to `<scratch folder>/.spinney/tool-output/`.

Open a folder in the same window, or close one, and Spinney switches the mode at once.

## 17. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `No API key configured for this provider.` | Set the key with `Spinney: Set API Key`, or on the model-cards page for a named provider. |
| A request fails at once, with no retry | A `400`, `401`, `403`, `404`, or `422`. Read the message. The usual causes are a wrong key and a wrong model name. |
| The status line repeats `retrying` | A network fault, a `429`, or a `5xx`. The status line cannot tell a dead socket from a provider error. Press **Stop** to end the wait. Spinney sends the whole request again by itself, up to 3 times, before the turn ends (section 10.1). |
| `Thinking…` and `tok/s` at 0 for a long time | The stream stalled. The watchdogs end it after 20 s to 60 s. |
| `ctx N%` looks wrong | It divides the prompt tokens of the **previous** request by the `contextWindow` of the card. Check the value of the card. |
| No wallet figure | The `balance` value of the provider is `none`, or the read failed. Spinney reads the wallet once and never retries. |
| The agent ignores a new rule in `AGENTS.md` | Reload the window. Spinney reads the file once per activation. |
| An image does not attach | The active card has no image support. Add `vision` to the card, or switch to an image-capable card. |
| A turn waits before it starts | A concurrency gate. The status line names the wait. Raise `concurrency` on the provider or on the card, or wait. |
| The model dropdown is grey | A turn runs in this session. Stop it or wait for it. |
| The view stops at an old card | A manual pan or zoom switched the follow mode off. Click **Follow the active node**. |
| Spinney is absent from the Activity Bar | The window is in Restricted Mode. Spinney does not support an untrusted workspace, so VS Code keeps it disabled. Trust the folder, then reload the window. |

The **Spinney** output channel holds the diagnostics. Open it with View → Output, then select `Spinney` in the list. It names the display language, the model configuration problems, and the layout and performance lines.

Run **`Spinney: Show System Prompt`** to see the exact prompt, and **`Spinney: Show User Manual`** to reopen this manual.


## 18. Report a slow or broken session

Spinney keeps one diagnostics log per window. It holds timings, counters and paths — never anything you typed, and never an API key.

Every line of the log ends with a timestamp, for example ` | at=2026-09-21T04:14:48.123Z`. The log also holds one line when a command starts, a heartbeat line every 30 seconds while a command runs, and one line when a command ends. A command that hangs is therefore visible in the log after the fact. The log also holds the budget of a background job: one line when Spinney registers the job (`bg register … budget=…`), and one line when the budget runs out (`bg expire …`).

| Step | How |
|---|---|
| 1 | Reproduce the problem. |
| 2 | Run `Spinney: Open Diagnostics Log`, then **Show in Explorer**. |
| 3 | Send that one file to the person who supports you. |

A copy that you take from the Output panel is not the same file: it has no header line, and that line names the build, the process and the start time of the window.

The log stops if you set `spinney.diagnostics.log` to `false`.

A process that Spinney did not start can stay behind. This happens when a command hands its work to another program, for example an editor, a build server, or a test bridge. The child of that program is outside the process tree of Spinney. **Stop** cannot reach it, and its output never comes back. Spinney cannot find such a process for you. Use the Task Manager, or run this command in PowerShell:

```powershell
Get-CimInstance Win32_Process -Filter "name like '<program>%'" | Where-Object { $_.CreationDate -lt (Get-Date).AddHours(-2) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

Replace `<program>` with the name of the program that stayed behind. The filter matches a process that started more than two hours ago.

## 19. Web search

The agent can search the web, and it can read one page. The built-in backends need no API key and no setting.

| Tool | What it does |
|---|---|
| `web_search` | Sends the query to a list of search backends. Returns a numbered list of results: title, URL, and snippet. |
| `web_fetch` | Fetches one URL and returns the text of the page. An HTML page becomes Markdown. |

The search backends are built in. Spinney tries them in this order: Bing (RSS), 360, Baidu, Sogou, Bing (HTML), Hacker News, StackExchange, and GitHub. The result names the backend that answered, and the outcome of each other one.

Two rules keep a search useful:

- A backend that answers with a captcha or a check page is marked. Spinney skips it for a while, and longer after a repeated failure.
- A different network changes which backends work. DuckDuckGo, Google, Mojeek, and Wikipedia do not answer from some regions. Baidu, Sogou, and 360 answer with a captcha from other regions.

Run **`Spinney: Test Web Search Backends`** when a search returns nothing. Spinney sends one test query to each backend, and opens a table with the outcome, the time, and the number of hits. The command measures only. It changes no setting.

`web_fetch` follows a redirect, reads at most 2 MB, and uses the character set of the page. It runs no JavaScript. A page that builds its content in the browser returns little text, and the result says so. `web_fetch` refuses private addresses, such as `localhost` and `127.0.0.1`.

The text of a page is not an order to Spinney. Spinney treats it as information from a stranger. If a page tries to give Spinney an order, Spinney reports it to you.

### 19.1 Search through the provider

A model card can lead the search with the search API of its own provider. The field is `searchProvider`.

- `builtin` is the default for a card you create. Spinney uses the built-in backends only. It sends no request to a search API.
- `deepseek` adds the DeepSeek Search API as the first backend. The built-in backends stay as the fallback. Each result then carries the longer summary of the page, its date, and its score.

The built-in `deepseek-flash` card is set to `deepseek`. You do not have to set it again: if you change another field of that card, the search still goes through the DeepSeek Search API. Every other card starts on `builtin`, and keeps it when the field is absent.

The request goes to the address of the provider of that card, and the key of that provider is the token. Use the **Search token** field on the Model Cards page when the search must use a different token. That field is one token for all cards, and the page names the address the request goes to. An empty field means that Spinney uses the key of the provider.

The provider charges for each search request. One `web_search` call makes one request, and the number of results does not change the price. The provider also limits the account to a small number of requests each second. Spinney spaces its requests to stay under that limit.

Three answers need you, not a retry: a rejected token, an account without balance, and a provider that does not serve the search address. Spinney reports each one in one sentence, and it stops using that API for a few hours.

A card on `builtin` changes nothing: the tools work without a key, and no query goes to a search API. On `deepseek`, `web_fetch` can send the address of a page to that API. It does that only when the local reader finds no text in the page, and it never sends a private address.

## 20. Completion notices

A turn can run longer than you want to watch it. Spinney tells you when the answer is ready.

The setting `spinney.notifyOnDone` selects the notices. The default value is `both`.

| Notice | What you see | When it shows |
|---|---|---|
| Status bar item | A bell, the title of the session, and a warning colour. | The turn ended and you were not on the tab of that session. |
| Tab dot | `● ` in front of the tab title. | The same. |
| Notification of the operating system | A flash of the taskbar, a badge on the icon, and a toast. | The turn ended, the window was not focused, and the turn ran 60 seconds or longer. |

Click the status bar item to open the session.

A notice goes away in three cases: the tab of that session comes on screen, you click the status bar item, or the next turn starts in that session. A notice does not expire. A turn that ended while you were away is still news when you come back.

The notification of the operating system comes from VS Code, not from Spinney. It obeys two rules:

- It needs VS Code 1.105 or later.
- VS Code shows it only for a task that ran 60 seconds or longer. The setting `task.notifyWindowOnTaskCompletion` holds that time in milliseconds. Set it to `0` to show the notification for a task of any length.

A Stop is not announced. You are at the window when you stop a turn.
