## Agent scratch space

Throwaway agent output goes in the workspace-local, gitignored `.spinney/`
(excluded from the `.vsix` too). It is disposable by design — nothing tracked may
**depend** on it: a tracked doc may *name* a scratch path in passing (this one does,
and so does `no-repo-mode.md`), but no tracked file needs the folder or its contents
to exist:

| Path | Contents |
| --- | --- |
| `.spinney/screenshots/` | screenshots written by a screenshot tool (it passes `--path`) |
| `.spinney/tool-output/` | oversized `search_files`/`list_dir`/`exec_command`/background results (`limitInline`) |

Both folders are **created on demand** (and were wiped once already), so an empty
`.spinney/` is normal. `.spinney` is in the tools' `SKIP_DIRS`, so
`list_dir`/`search_files` walks skip it — grep a spilled file by its **exact path**
instead. Never write scratch files to `C:\Temp` or the repo root.

**No folder open (no-repo mode).** There is no workspace-local folder, so scratch
output goes under the harness scratch root instead:
`<globalStorage>/no-workspace/.spinney/` (screenshots and `tool-output/` as
above, created on demand). The same rule applies — this location replaces the
`.spinney/` that a folder would provide, and scratch files still never go to
`C:\Temp` or the system temp dir. See `docs/agents/no-repo-mode.md`.

**One deliberate exception to "never the system temp dir".** A click on a sent image
(`openImage`, `docs/agents/invariants/steering.md`) opens a **copy** of those bytes in a
VS Code tab, and the copy goes to the system temp dir:
`os.tmpdir()/spinney-images/<name>-<sha1 first 8>.<ext>`. It is a deliverable for an
editor tab rather than agent scratch, the name is content-addressed so a second click is
the same file (and the same tab), and the OS may clear it — a click writes it again.
Nothing else may write there; everything above still belongs in `.spinney/`.

**`artifacts/` is the second gitignored directory, and it is not scratch.** It holds
the **deliverables** of a build — `spinney-<version>.vsix` — laid out by
`tools/collect-artifacts.mjs`, which replaces the previous file of a kind instead of
accumulating them. A screenshot or a tool
result that spilled to disk goes to `.spinney/`; a **release candidate** goes to
`artifacts/`. Nothing in it is hand-edited: it is gitignored, kept out of the `.vsix`
and rebuilt on demand, exactly like this folder — so nothing tracked may depend on
either one.

**Want the output to outlive the session?** It must not live here: this folder is
gitignored, so a `git clean`/fresh clone loses it while a tracked doc keeps
referring to it. Long-lived research or verification material belongs in a tracked
location — `docs/agents/` for prose, `tools/` for a runnable guard
(`tools/**` is excluded from the `.vsix` by `.vscodeignore`).
