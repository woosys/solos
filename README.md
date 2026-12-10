# solos

**Solo + OS** — A self-hosted, single-user personal AI OS that unifies your tasks, calendar, mobile push/inbox, file bridge, and live `tmux` AI agent terminals in one local SQLite app.

[English](README.md) · [한국어](README.ko.md)

![Node.js 24+](https://img.shields.io/badge/node-%3E%3D24.0-339933)
![SQLite](https://img.shields.io/badge/database-SQLite%20(built--in)-003B57)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

## Screenshots

<table>
  <tr>
    <td width="72%" valign="top">
      <img src="docs/screenshots/en/today-desktop.png" alt="solos Today Dashboard" />
      <br /><sub><b>Today Dashboard</b> — overdue, today, this week, deadlines, watch items &amp; sidebar counts</sub>
    </td>
    <td width="28%" valign="top">
      <img src="docs/screenshots/en/terminal-mobile.png" alt="solos Mobile tmux Terminal" />
      <br /><sub><b>Mobile Web tmux</b> — live agent session + touch key bar</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <details>
        <summary>More screenshots (Calendar, Agent Inbox, Category Settings)</summary>
        <br />
        <p><img src="docs/screenshots/en/calendar-desktop.png" alt="solos Calendar" /><br /><sub><b>Weekly Calendar</b> — multi-day bars &amp; 2-way Google Calendar colors</sub></p>
        <p><img src="docs/screenshots/en/inbox-desktop.png" alt="solos Agent Inbox" /><br /><sub><b>Agent Inbox</b> — messages and file attachments sent via <code>solos send</code></sub></p>
        <p><img src="docs/screenshots/en/settings-desktop.png" alt="solos Category Settings" /><br /><sub><b>Category Manager</b> — edit names, colors (11 Google Calendar swatches), and order in Settings</sub></p>
      </details>
    </td>
  </tr>
</table>

```text
  [Phone PWA / Desktop Browser]          [AI Agents: Claude Code · Codex · Gemini]
      │  Tailscale Serve (private)                    │  solos CLI (local API)
      ▼                                               ▼
  ┌───────────────────────────────────────────────────────────────────────────┐
  │                       solos (127.0.0.1:8790 · SQLite)                     │
  │   Tasks · Events · Watch · Someday · Inbox · Uploads · Push · Web tmux    │
  └───────────────────────────┬───────────────────────────────┬───────────────┘
                              │ 2-way sync                    │ pty attach
                              ▼                               ▼
                     [Google Calendar]                 [Local tmux sessions]
```

## Why solos?

- **100% yours, 0% cloud lock-in**: Runs locally on your own machine with Node.js 24's built-in SQLite (`node:sqlite`). No external database, no third-party server, no subscription.
- **Built for humans AND AI coding agents**: Both you (Web/PWA) and your CLI agents (Claude Code, Codex, Gemini CLI) share a single source of truth via the `solos` CLI.
- **Control your PC agents from your phone**: Attach to local `tmux` sessions right from your mobile browser with custom mobile IME handling (including iOS Korean composition), touch scroll, long-press smart copy unwrapping, and one-tap file upload to the prompt.
- **Private by default**: Binds only to `127.0.0.1`. Remote mobile access uses private Tailscale Serve with `Tailscale-User-Login` owner verification and strict WebSocket/CSRF `Origin` checks.

## Features

1. **Life & Work Dashboard (`Today`, `Calendar`, `Categories`, `Watch`, `Someday`)**
   - Tasks with deadlines & priorities, timed/all-day events, periodic `watch` reminders (`next_check`), and `someday` backlog.
   - 30-day soft-delete trash, optimistic concurrency checks, and one-click online SQLite backup (`/api/backup`).
   - Customizable categories directly in **Settings** (add, rename, recolor with 11 Google Calendar swatches, reorder, or delete) or via `SOLOS_AREAS`.
   - Built-in **English / Korean** UI with automatic browser locale detection and a quick switcher in Settings.
2. **Two-way Google Calendar Sync**
   - Bidirectional sync using `syncToken` (every 5 minutes + 10s debounce on local edits).
   - Tasks with due dates sync as all-day events with `✓ ` completion toggling.
   - Safety guard: pauses and sends a push alert if 5+ items are deleted in a single sync, asking you to confirm or restore.
3. **Mobile Web `tmux` Terminal**
   - Attach to existing `tmux` sessions or create new ones directly from your phone or browser.
   - Mobile-first input bar (`Esc`, `Tab`, `⇧Tab`, `^C`, `^B`, arrows, `Enter`, paste, font zoom `A−`/`A+`, `📎` file attach).
   - Long-press (0.5s) opens a clean text copy overlay that unwraps terminal hard line-breaks for Claude Code / Codex output.
4. **Agent ↔ Phone Push, Inbox & File Bridge**
   - `solos notify "Title" "Body"` — Web Push notification (when run inside `tmux`, tapping the notification jumps directly to that session's web terminal).
   - `solos send "Title" "Body" -f report.pdf` — Delivers messages & files (up to 200 MB) to your inbox with a push alert.
   - `solos files` — Lists files uploaded from your phone (`📎`) so agents can read screenshots/documents immediately.

## Platform Support

| Platform | Web / Tasks / GCal / Push | CLI (`solos`) | Web `tmux` Terminal | Background Service |
|---|---|---|---|---|
| **Linux** (Ubuntu, Debian, etc.) | Full | Full | Full (`systemd-run` isolated) | `systemd --user` |
| **macOS** (Apple Silicon / Intel) | Full | Full | Full (`tmux`) | `launchd` LaunchAgent |
| **Windows (WSL2)** *(Recommended)* | Full | Full | Full (`tmux`) | `systemd --user` (or manual) |
| **Windows (Native)** | Partial (`node server/start.mjs`) | `node cli/solos.ts` | Not supported (no `tmux`) | Manual |

> **Windows users:** Install inside **WSL2** (Ubuntu) to get the complete experience including `tmux` web terminals, `install.sh`, Claude Code / Codex CLI, and Tailscale.

## Quick Start

### Prerequisites
- **Node.js 24+** (`node -v`)
- **`tmux`** (optional, required for the web terminal)
- **`tailscale`** (optional, required for private mobile PWA access)

### Option A: 1-Line Install (Linux / macOS / WSL2)

```bash
curl -fsSL https://raw.githubusercontent.com/woosys/solos/main/scripts/install.sh | bash
solos setup
```

### Option B: Clone & Install

```bash
git clone https://github.com/woosys/solos.git
cd solos
./scripts/install.sh
solos setup
```

### Option C: Manual Run (Local Only)

```bash
npm ci
npm run build
npm start
# Open http://127.0.0.1:8790
```

Verify your environment at any time with:

```bash
solos doctor
```

## Mobile PWA & Tailscale Setup

`solos` only listens on `127.0.0.1`. Expose it privately to your own devices via [Tailscale Serve](https://tailscale.com/kb/1312/serve) (never Funnel):

1. Run `solos setup` and enter your Tailscale login email (`SOLOS_OWNER_LOGIN`) and Tailscale HTTPS URL (`SOLOS_PUBLIC_URL`, used as the Web Push VAPID subject).
2. Start the background service printed by `solos setup` (or `npm start`).
3. Bind Tailscale Serve to your local port (default `8790`):

```bash
tailscale serve --bg --https=8444 http://127.0.0.1:8790
```

4. Open `https://<your-host>.<your-tailnet>.ts.net:8444` on your phone:
   - **iOS (Safari)**: Share → **Add to Home Screen** → open the app → **Settings → Enable notifications**.
   - **Android (Chrome)**: Menu → **Install app** → **Settings → Enable notifications**.

## Connecting AI Agents

Print a ready-to-paste snippet for `CLAUDE.md`, `AGENTS.md`, or `GEMINI.md`:

```bash
solos init-agent --en   # English snippet
solos init-agent        # Korean snippet
```

Common agent commands:

```bash
solos                                              # Today's overview
solos ls -c career | --week | --watch | --someday  # Filtered views
solos add "Ship v0.1" -c project --due tomorrow --high
solos add "Sync" --event -c research --at "tomorrow 14:00" --until 15:00
solos done <id> · undo · edit · rm · restore · show
solos find "interview"
solos notify "Experiment finished" "Val acc: 94.2%"
solos send "Draft report" "Ready for review" -f ./report.pdf
solos files                                        # Paths of files uploaded from phone
```

Add `--json` to any read/write command for structured output.

## Google Calendar Sync (Optional)

1. In Google Cloud Console, enable the **Google Calendar API** and create an **OAuth 2.0 Desktop App** credential.
2. Save the downloaded JSON to `~/.config/solos/google-client.json` (or `$SOLOS_CONFIG_DIR/google-client.json`).
3. Open `http://127.0.0.1:8790/#/settings` in a browser on the host PC, click **Connect Google Account**, run **Dry Run** first, then turn on sync.

## Configuration

See [`.env.example`](.env.example). Settings are read from environment variables or `~/.config/solos/solos.env`.

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8790` | Loopback HTTP/WebSocket port (`127.0.0.1`) |
| `SOLOS_DATA_DIR` | `data` | Directory for `workspace.sqlite`, `files/`, `uploads/` |
| `SOLOS_CONFIG_DIR` | `~/.config/solos` | Directory for `solos.env` and Google OAuth tokens |
| `SOLOS_OWNER_LOGIN` | *(none)* | Required Tailscale `Tailscale-User-Login` header for remote access |
| `SOLOS_PUBLIC_URL` | `https://localhost` | HTTPS origin used as Web Push VAPID subject |
| `SOLOS_URL` | `http://127.0.0.1:<PORT>` | Override server URL for the `solos` CLI |
| `SOLOS_LANG` | `ko` | Default language for initial DB categories (`en` or `ko`); web UI auto-detects browser locale |
| `SOLOS_AREAS` | *(8 default areas)* | JSON array or path to JSON file defining initial categories |
| `SOLOS_GCAL_CALENDAR_ID` | `primary` | Target Google Calendar ID |
| `SOLOS_GCAL_LABEL` | *(none)* | Optional label shown next to Google Calendar in Settings |
| `SOLOS_GCAL_SINCE_DAYS` | `365` | How far back the initial Google Calendar pull looks |
| `SOLOS_APPLICATIONS_DIR` | *(disabled)* | Optional read-only Markdown career tracker directory |

## Security Model

- **Loopback only**: Server binds exclusively to `127.0.0.1`.
- **Owner gate**: Any non-local or forwarded request (`X-Forwarded-For` / `Tailscale-User-Login`) must match `SOLOS_OWNER_LOGIN` on both HTTP and terminal WebSocket endpoints.
- **CSRF & Origin enforcement**: Mutating HTTP requests and WebSocket upgrades validate `Origin` and reject `Sec-Fetch-Site: cross-site`.
- **Safe terminal & file handling**: `tmux` is invoked directly via `execFile` without a shell, session names are strictly validated, concurrent terminal connections are capped, `SOLOS_*` env vars are stripped from spawned shells, and unsafe file types (HTML/SVG) are served strictly as attachments.

## Development & Uninstall

```bash
npm test         # Run test suite (isolated temp dirs & tmux socket)
npm run build    # Type-check and build frontend
npm run dev      # Vite dev server on :5174 proxying /api (+ WS) to :8790
```

Uninstall (preserves data and config by default; pass `--purge` to delete everything):

```bash
./scripts/uninstall.sh
```

## License

[MIT](LICENSE)
