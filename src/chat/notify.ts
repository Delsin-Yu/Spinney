import * as vscode from 'vscode';
import type { TurnStatus } from './tree';

/**
 * The three ways a finished turn reaches a user who was not looking at it, kept in one
 * place because they all say the same sentence and only their transport differs.
 *
 * - **The status bar**: a warning-coloured item naming the session. It works on every
 *   VS Code version, in every layout, and it survives a tab switch, which is the case
 *   the OS notification cannot cover (a focused window never gets one).
 * - **The tab dot**: `● ` in front of that session's tab title, the same marker shape
 *   the model-cards page uses for an unsaved draft. It answers *which* tab, where the
 *   status bar only answers *that something* finished.
 * - **The OS notification**: a taskbar flash, an app-icon badge and a native toast,
 *   produced by VS Code itself (`task.notifyWindowOnTaskCompletion`, 1.105+). It is
 *   not an extension API and never was: the workbench raises it at the end of a
 *   **task**, so a turn borrows a task for as long as it runs. That is why
 *   `WatchTerminal` exists — a pseudo-terminal that prints nothing, keeps the task
 *   alive, and is closed at the turn's end, which is the moment VS Code decides to
 *   notify. `presentationOptions.close` then removes it, so the tab list ends where
 *   it started.
 *
 * Everything here is **per window**: the status bar item, the panels and the task all
 * belong to this window, and a second window sends its own signals for its own turns.
 *
 * A notice clears when its session's tab comes on screen (the answer has been seen) or
 * when the item is clicked. Nothing clears on a timer: a turn that finished while the
 * user was in a meeting is still news when they come back.
 */
export type NotifyMode = 'off' | 'window' | 'os' | 'both';

/** The setting's key, and the only place it is read. */
const SETTING = 'spinney.notifyOnDone';

/** The contributed task type this module's watch tasks are built from. */
export const TURN_TASK_TYPE = 'spinney-turn';
const TASK_SOURCE = 'spinney';

/**
 * What the notifier needs from the window that owns it. Every one of these is a fact
 * only the provider holds: the session titles, the panels, and the per-tab
 * visible/active pair it already records for the stall report.
 */
export interface TurnNotifierHost {
  /** The session's title, for the toast label and the status bar text. */
  sessionTitle(sessionId: string): string;
  /** Bring a session's tab to the front: what a click on the status bar item does. */
  focusSession(sessionId: string): void;
  /** That session's tab title changed (the `● ` marker came or went). */
  retitleSession(sessionId: string): void;
  /** The window is in front **and** that session's tab is on screen. */
  isLookingAt(sessionId: string): boolean;
  /** One diagnostics line for the Spinney channel (`[notify] …`). */
  log(line: string): void;
}

/**
 * VS Code raises `task.notifyWindowOnTaskCompletion` in `_handleLongRunningTaskCompletion`
 * (added in 1.105): it flashes the taskbar, badges the app icon and raises a native
 * toast when a task that owns a terminal ends while its window is unfocused. Older
 * releases have no such handler, so the watch task is simply not created there — the
 * status bar and the tab dot still carry the news.
 */
function osNotificationsAvailable(): boolean {
  const match = /^(\d+)\.(\d+)/.exec(vscode.version);
  if (!match) {
    return false;
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 1 || (major === 1 && minor >= 105);
}

/**
 * The task's terminal: it prints nothing and exists only to give the task something to
 * own, which is the one thing VS Code's completion notification looks up before it
 * notifies (`_terminalService.instances.find(...)` — no terminal, no notification).
 *
 * The turn's end arrives from the host, and it can arrive before `open()` does (a turn
 * that ends inside a few milliseconds): `endRequested` is what carries that race, so a
 * late open still closes itself in the same tick.
 */
class WatchTerminal implements vscode.Pseudoterminal {
  private readonly writeEmitter = new vscode.EventEmitter<string>();
  private readonly closeEmitter = new vscode.EventEmitter<number>();
  readonly onDidWrite = this.writeEmitter.event;
  readonly onDidClose = this.closeEmitter.event;
  private opened = false;
  private endRequested = false;
  private ended = false;

  open(): void {
    this.opened = true;
    if (this.endRequested) {
      this.end();
    }
  }

  /** The host says the turn is over: end the task, which is what notifies. */
  requestEnd(): void {
    this.endRequested = true;
    if (this.opened) {
      this.end();
    }
  }

  /**
   * VS Code is disposing the terminal (`close: true` after the task, or the window is
   * going away). Nothing is fired back: the task is already ending by another path, and
   * a second `onDidClose` would be a second end for the same task.
   */
  close(): void {
    this.ended = true;
  }

  handleInput(): void {
    /* nothing to read: the terminal is a heartbeat, not a console */
  }

  private end(): void {
    if (this.ended) {
      return;
    }
    this.ended = true;
    this.closeEmitter.fire(0);
  }
}

export class TurnNotifier implements vscode.Disposable {
  private readonly statusItem: vscode.StatusBarItem;
  /**
   * The sessions whose finished turn nobody has looked at yet, in finish order, with the
   * title they had at that moment. A Map keeps insertion order, so the newest is last:
   * the status bar item shows that one and counts the rest.
   */
  private readonly waiting = new Map<string, string>();
  /** The live watch task's terminal, one per session (a session runs its turns… ). */
  private readonly watches = new Map<string, WatchTerminal>();
  /** Sessions whose watch task ended before its terminal was even created. */
  private readonly ending = new Set<string>();
  /**
   * A serial for the next watch task's **definition**, never for the user to see.
   *
   * It exists because a task's identity is not its name: `mainThreadTask.TaskDTO.to` builds
   * `_id` as `${extensionId}.${definition._key}`, and `definition._key` hashes **only the
   * properties `contributes.taskDefinitions` declares** for that type. Two watch tasks that
   * hashed alike were "the same task" to the workbench, so starting the second while the
   * first was still ending made the task service reveal its terminal and raise its
   * `Select an instance to terminate` picker (`_handleInstancePolicy`, whose default policy
   * is `prompt`) — a QuickPick over a composer the user was typing into.
   */
  private watchSerial = 0;
  private disposed = false;

  constructor(private readonly host: TurnNotifierHost) {
    this.statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    this.statusItem.name = vscode.l10n.t('Spinney: turn finished');
  }

  /** The session has an unacknowledged finished turn (read by the tab title). */
  isWaiting(sessionId: string): boolean {
    return this.waiting.has(sessionId);
  }

  /**
   * A turn started here. Any older notice for this session is stale from now on, and the
   * OS watch starts before the turn does — VS Code measures the task's own runtime, so a
   * task that started late would not reach the threshold a turn's length was supposed to
   * cross.
   */
  started(sessionId: string): void {
    if (this.disposed) {
      return;
    }
    this.clear(sessionId);
    // A mark left by a watch whose `executeTask` never materialised belongs to that turn,
    // not to this one.
    this.ending.delete(sessionId);
    if (!this.osEnabled() || this.watches.has(sessionId)) {
      return;
    }
    this.startWatch(sessionId);
  }

  /**
   * The last live run of this session is over. A Stop is never announced: the user who
   * pressed it is looking at the window by definition, and one bell for "you stopped it"
   * would be noise on the one action that needs none.
   */
  finished(sessionId: string, status: TurnStatus): void {
    if (this.disposed) {
      return;
    }
    this.stopWatch(sessionId);
    if (status === 'interrupted') {
      return;
    }
    const mode = this.mode();
    if (mode !== 'window' && mode !== 'both') {
      return;
    }
    if (this.host.isLookingAt(sessionId)) {
      return;
    }
    this.flag(sessionId);
  }

  /** The answer has been seen (its tab came on screen), or the item was clicked. */
  acknowledge(sessionId: string): void {
    this.clear(sessionId);
  }

  dispose(): void {
    this.disposed = true;
    for (const sessionId of [...this.watches.keys()]) {
      this.stopWatch(sessionId);
    }
    this.watches.clear();
    this.ending.clear();
    this.waiting.clear();
    this.statusItem.dispose();
  }

  // ---- the three signals ----

  private mode(): NotifyMode {
    const raw = vscode.workspace.getConfiguration().get<string>(SETTING, 'both');
    return raw === 'off' || raw === 'window' || raw === 'os' ? raw : 'both';
  }

  private osEnabled(): boolean {
    const mode = this.mode();
    return (mode === 'os' || mode === 'both') && osNotificationsAvailable();
  }

  private flag(sessionId: string): void {
    this.waiting.set(sessionId, this.host.sessionTitle(sessionId));
    this.paint();
    this.host.retitleSession(sessionId);
    this.host.log(`[notify] turn finished in ${sessionId} while its tab was not on screen`);
  }

  private clear(sessionId: string): void {
    if (!this.waiting.delete(sessionId)) {
      return;
    }
    this.paint();
    this.host.retitleSession(sessionId);
  }

  /**
   * One item for however many sessions are waiting: the newest title and a count. The
   * warning background is the only colour a status bar item may carry without lying about
   * an error, and it is what makes the bar itself the "something happened" glow.
   */
  private paint(): void {
    if (this.waiting.size === 0) {
      this.statusItem.hide();
      return;
    }
    const entries = [...this.waiting.entries()];
    const [sessionId, title] = entries[entries.length - 1];
    const rest = entries.length - 1;
    this.statusItem.text = rest > 0 ? `$(bell) ${title} (+${rest})` : `$(bell) ${title}`;
    this.statusItem.tooltip = vscode.l10n.t('The last turn in "{0}" finished.', title);
    this.statusItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    this.statusItem.command = {
      title: vscode.l10n.t('Open the finished session'),
      command: 'spinney.openSession',
      arguments: [sessionId],
    };
    this.statusItem.show();
  }

  // ---- the watch task ----

  private startWatch(sessionId: string): void {
    const label = vscode.l10n.t('Spinney · {0}', this.host.sessionTitle(sessionId));
    const execution = new vscode.CustomExecution(async () => {
      const terminal = new WatchTerminal();
      this.watches.set(sessionId, terminal);
      if (this.ending.delete(sessionId)) {
        terminal.requestEnd();
      }
      return terminal;
    });
    const task = new vscode.Task(
      // `watch` is what keeps two turns from looking like one task (see `watchSerial`); it
      // is identity only and never reaches the toast, which reads the task's `name`.
      { type: TURN_TASK_TYPE, session: sessionId, watch: ++this.watchSerial },
      // A task needs a scope, and the workspace one does not exist when no folder is open
      // (no-folder mode) — the global scope always does.
      vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0
        ? vscode.TaskScope.Workspace
        : vscode.TaskScope.Global,
      label,
      TASK_SOURCE,
      execution,
      [],
    );
    // `reveal: Never` keeps the panel shut and the focus where the user left it;
    // `close: true` removes the terminal as the task ends, so a window that ran a hundred
    // turns owns no terminal at all. Both were measured, not assumed: with `close: false`
    // the notification still fires but every turn leaves its terminal behind.
    task.presentationOptions = {
      reveal: vscode.TaskRevealKind.Never,
      echo: false,
      focus: false,
      panel: vscode.TaskPanelKind.Dedicated,
      showReuseMessage: false,
      clear: false,
      close: true,
    };
    try {
      // A `Thenable`, not a Promise: no `.catch`, so the failure rides the second argument.
      void vscode.tasks.executeTask(task).then(undefined, (err: unknown) => {
        this.host.log(`[notify] could not start the completion watch: ${describe(err)}`);
      });
    } catch (err) {
      this.host.log(`[notify] could not start the completion watch: ${describe(err)}`);
    }
  }

  private stopWatch(sessionId: string): void {
    const terminal = this.watches.get(sessionId);
    if (terminal) {
      this.watches.delete(sessionId);
      terminal.requestEnd();
      return;
    }
    // The task has not been created yet (the turn ended inside the same tick). The
    // terminal's own `open` is what ends it, so the mark is all that is needed here.
    this.ending.add(sessionId);
  }
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
