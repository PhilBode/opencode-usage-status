# opencode-usage-status

TUI plugin for OpenCode V2 that shows your OpenCode Go allowance and session usage in the footer and right sidebar.

```text
Usage: 5h 26% · Week 17% · Month 8% · Session $3.10
```

## Features

- **Allowance**: shows the 5-hour, weekly and monthly usage windows in that order. Each window reads `Name xx%`; with token totals enabled, the month's tokens appear in parentheses after the percentage (`Month 8% (18.1M)`). Percentages use the warning color from 70% and the error color from 90%; capped windows read `100%`.
- **Session**: shows the open session's cost and, optionally, its token total. Sessions with zero cost, such as free and Go sessions, show nothing unless token totals are enabled.
- **Sidebar**: adds a `Usage` block under `Context` with one figure per line in the same order and format as the footer. Each allowance line includes its reset date and time from the same `resetsAt` data as `/usage`, for example `resets Dec 25, 3:30 PM`. The `Usage:` prefix is omitted because the heading already names the block.
- **Live updates**: refreshes on session events, every minute, and immediately after a window resets.

## Settings

Run `/usage-settings` or open the command palette (`Ctrl+P`) and choose **Usage status: settings**.

Use `←` / `→` to toggle the highlighted option in place (for **Show types** they cycle backward and forward through the choices); `Enter` toggles and reopens the list; `Esc` closes the dialog. Each row shows `on` or `off` on the right.

- **Show types**: choose where usage is shown: `off`, `sidebar`, `footer` or `both` (default)
- **5-hour allowance**: show the 5h percentage
- **Weekly allowance**: show the Week percentage
- **Monthly allowance**: show the Month percentage
- **Reset times**: show the reset date and time in the sidebar
- **Token totals**: show the month's tokens after `Month` and the session's tokens after `Session`

## Install

Via CLI:
```opencode plugin add https://github.com/PhilBode/opencode-usage-status.git```

Alternatively clone the repository and register its directory in `~/.config/opencode/cli.json`:
```json
{
  "plugins": ["/absolute/path/to/opencode-usage-status"]
}
```

TUI plugins belong in `cli.json` rather than `opencode.json(c)`, so they continue to work when the CLI connects to a remote server. Run `/plugins` to confirm the plugin is loaded; load failures are written to `~/.local/share/opencode/log/opencode.log`. `cli.json` is reloaded while the TUI is running.

## Data

The plugin uses two experimental server calls through `context.client`:

- `client.experimental.usage.limits` returns the Go usage windows for the signed-in Console workspace, or `null` when the workspace has no Go plan.
- `client.experimental.session.stats` returns the current month's token totals across all projects.

Data is loaded at startup, every 60 seconds, immediately after the next Go window reset, when the signed-in credential changes, and 3 seconds after `session.usage.updated` or `session.idle`. Failed requests keep the last successful values; session cost updates immediately on `session.usage.updated`.

Both endpoints are experimental and may change in future OpenCode releases. Figures that cannot be loaded are hidden.

## Development

Requires Node.js 22+.

```sh
npm install
npm run typecheck
```

- `src/usage.ts`: settings, data fetching and formatting
- `src/tui.tsx`: TUI entry point, slots, components, events and settings command
