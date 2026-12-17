# solos

**Solo + OS** — A self-hosted, single-user personal AI OS that turns your local Claude Code, Codex, and agy `tmux` sessions into a **mobile chat & live status dashboard**, unified with tasks, 2-way Google Calendar, push alerts, and an agent inbox in one local SQLite app.

[English](README.md) · [한국어](README.ko.md)

[![CI](https://github.com/woosys/solos/actions/workflows/ci.yml/badge.svg)](https://github.com/woosys/solos/actions/workflows/ci.yml)
![Node.js 24+](https://img.shields.io/badge/node-%3E%3D24.0-339933)
![SQLite](https://img.shields.io/badge/database-SQLite%20(built--in)-003B57)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

## Screenshots

<table>
  <tr>
    <td width="72%" valign="top">
      <img src="docs/screenshots/en/dashboard-desktop.png" alt="solos Agent Session Dashboard" />
      <br /><sub><b>Session Status Dashboard</b> — waiting / working / idle classification, 2-line previews, grouped team sub-sessions, and host Disk/RAM/GPU health</sub>
    </td>
    <td width="28%" valign="top">
      <img src="docs/screenshots/en/chat-mobile.png" alt="solos Mobile Agent Chat" />
      <br /><sub><b>Mobile Agent Chat</b> — Markdown tables, notes/tools toggle, typing indicator, and <b>⚡ Now</b> steer</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <details>
        <summary>More screenshots (Today Dashboard, Mobile Web tmux, Calendar, Agent Inbox, Category Settings)</summary>
        <br />
        <p><img src="docs/screenshots/en/today-desktop.png" alt="solos Today Dashboard" /><br /><sub><b>Today Dashboard</b> — overdue, today, this week, deadlines, watch items &amp; sidebar counts</sub></p>
        <p><img src="docs/screenshots/en/terminal-mobile.png" alt="solos Mobile tmux Terminal" width="320" /><br /><sub><b>Mobile Web tmux</b> — full xterm.js attach with touch key bar and long-press unwrapped copy</sub></p>
        <p><img src="docs/screenshots/en/calendar-desktop.png" alt="solos Calendar" /><br /><sub><b>Weekly Calendar</b> — multi-day bars &amp; 2-way Google Calendar colors</sub></p>
        <p><img src="docs/screenshots/en/inbox-desktop.png" alt="solos Agent Inbox" /><br /><sub><b>Agent Inbox</b> — messages and file attachments sent via <code>solos send</code></sub></p>
        <p><img src="docs/screenshots/en/settings-desktop.png" alt="solos Category Settings" /><br /><sub><b>Category Manager</b> — edit names, colors (11 Google Calendar swatches), and order in Settings</sub></p>
      </details>
    </td>
  </tr>
</table>

```text
  [Phone PWA / Desktop Browser]          [AI Agents: Claude Code · Codex · agy]
       │  Tailscale Serve (private)                │  solos CLI + local transcripts
       ▼                                           ▼
  ┌────────────────────────────────────────────────────────────────────────────┐
  │                       solos (127.0.0.1:8790 · SQLite)                      │
  │  Mobile Agent Chat · Session Dashboard · Web tmux · Tasks · Push · Inbox   │
  └──────────────────────────┬──────────────────────────────┬──────────────────┘
                             │ 2-way sync                   │ tmux + JSONL read
                             ▼                              ▼
                    [Google Calendar]           [Local tmux & agent logs]
```

## Why solos?

- **Chat with running CLI agents on your phone**: Instead of fighting tiny terminal scrollback on mobile, `solos` reads local JSONL transcripts from running Claude Code, Codex, and agy `tmux` sessions and renders them as a clean chat UI with Markdown tables, code blocks, and collapsible tool/note counts. Need raw terminal control? Switch to `xterm.js` in one tap.
- **Monitor all agent sessions at a glance**: The Session Dashboard classifies every `tmux` session as **Waiting**, **Working**, or **Idle**, pulls a 2-line plain-text preview (surfacing questions and numbered choices first), groups `<main>-claude` / `<main>-codex` / `<main>-gemini` worker sessions under their parent card, and shows local Disk, RAM, and GPU usage.
- **Steer busy agents without breaking their flow**: Send queued follow-ups normally, or tap **⚡ Now** (`Ctrl/Cmd+Enter` on desktop) to inject an immediate steer sequence per agent (Claude Code `Enter` + `Ctrl+X Ctrl+S`, Codex `Enter`, agy `Alt+M`), or send `Esc` to interrupt.
- **100% local, zero cloud lock-in**: Runs directly on your host with Node.js 24's built-in `node:sqlite` so it can talk to real `tmux` sessions and local transcripts without Docker volume/socket friction.
- **Private by default**: Binds only to `127.0.0.1`. Remote mobile access runs over private Tailscale Serve with `Tailscale-User-Login` owner verification and strict `Origin`/CSRF checks on HTTP and WebSockets.

## Features

1. **Mobile Agent Chat & Steer**
   - Supports **Claude Code** (`~/.claude/sessions`), **Codex** (`~/.codex/sessions`), and **agy** (`~/.gemini/antigravity-cli`) running inside `tmux`.
   - Reads transcripts incrementally from the end of the file without attaching to `tmux` (no full scrollback reflow on long sessions).
   - XSS-safe AST Markdown renderer (tables, fenced code blocks, lists, quotes, safe links only).
   - Sends replies via `tmux load-buffer` / `paste-buffer -p` (safe bracketed paste, never executed through a shell; refuses plain shell panes with HTTP 409).
   - Per-agent immediate steer (**⚡ Now**) while busy, `Esc` interrupt button, and `📎` file upload that inserts the saved path at the cursor.
2. **Session Status Dashboard & Host Health**
   - Automatic `waiting` / `busy` / `idle` sorting and filter chips, with mtime/size-cached 2-line previews.
   - Collapsible team grouping for `<main>-claude`, `<main>-codex`, and `<main>-gemini` sub-sessions with live busy/waiting status dots.
   - Local host status bar: `/` Disk, RAM, and optional NVIDIA GPU utilization/VRAM (`nvidia-smi`, 30s cache).
3. **Mobile Web `tmux` Terminal**
   - Attach to existing `tmux` sessions or create new ones directly from your phone or browser.
   - Mobile input bar (`📎`, paste, `A−`/`A+`, `Esc`, `Tab`, `⇧Tab`, `^C`, `^B`, arrows, `⏎`), custom mobile IME handling (including iOS Korean composition), and 0.5s long-press unwrapped text copy.
4. **Tasks, 2-Way Google Calendar, Push & Agent Inbox**
   - Unified `Today`, `Calendar`, `Categories`, `Watch`, and `Someday` views backed by local SQLite, with 30-day trash, online backup (`/api/backup`), in-app category CRUD/reorder, and built-in **English / Korean** UI.
   - Bidirectional Google Calendar sync (`syncToken`, 5-minute poll + 10s debounce on edits, bulk-delete safety pause).
   - `solos notify` (Web Push that deep-links straight to the originating `tmux` session), `solos send -f` (inbox + up to 200 MB file delivery), and `solos files` (list phone uploads).

## Platform Support

| Platform | Web / Tasks / GCal / Push | CLI (`solos`) | Web `tmux` & Mobile Agent Chat | Background Service |
|---|---|---|---|---|
| **Linux** (Ubuntu, Debian, etc.) | Full | Full | Full (`/proc` + `systemd-run`) | `systemd --user` |
| **macOS** (Apple Silicon / Intel) | Full | Full | Full (`ps`/`lsof` + `tmux`) | `launchd` LaunchAgent |
| **Windows (WSL2)** *(Recommended)* | Full | Full | Full (`/proc` + `tmux`) | `systemd --user` (or manual) |
| **Windows (Native)** | Partial (`node server/start.mjs`) | `node cli/solos.ts` | Not supported (no `tmux`) | Manual |

> **Windows users:** Install inside **WSL2** (Ubuntu) to get the complete experience including `tmux`, Mobile Agent Chat, `install.sh`, Claude Code / Codex CLI, and Tailscale.

## Quick Start

### Prerequisites
- **Node.js 24+** (`node -v`)
- **`tmux`** (required for Session Dashboard, Mobile Agent Chat, and Web Terminal)
- **`tailscale`** (optional, for private mobile PWA access)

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
solos add "Ship v0.2" -c project --due tomorrow --high
solos add "Sync" --event -c research --at "tomorrow 14:00" --until 15:00
solos done <id> · undo · edit · rm · restore · show
solos find "benchmark"
solos notify "Experiment finished" "Val acc: 94.3%"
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
| `SOLOS_CHAT_HOME` | `$HOME` | Override home directory used to locate `.claude`, `.codex`, and `.gemini` logs |
| `SOLOS_NVIDIA_SMI` | `nvidia-smi` | Override `nvidia-smi` binary path for the host GPU status bar |
| `SOLOS_GCAL_CALENDAR_ID` | `primary` | Target Google Calendar ID |
| `SOLOS_GCAL_LABEL` | *(none)* | Optional label shown next to Google Calendar in Settings |
| `SOLOS_GCAL_SINCE_DAYS` | `365` | How far back the initial Google Calendar pull looks |
| `SOLOS_APPLICATIONS_DIR` | *(disabled)* | Optional read-only Markdown career tracker directory |

## Security Model

- **Loopback only**: Server binds exclusively to `127.0.0.1`.
- **Owner gate**: Any non-local or forwarded request (`X-Forwarded-For` / `Tailscale-User-Login`) must match `SOLOS_OWNER_LOGIN` on HTTP, chat, system status, and terminal WebSocket endpoints.
- **CSRF & Origin enforcement**: Mutating HTTP requests, chat send/interrupt endpoints, and WebSocket upgrades validate `Origin` and reject `Sec-Fetch-Site: cross-site`.
- **Safe terminal & chat injection**: `tmux` is invoked directly via `execFile`/`spawn` without a shell, control characters are stripped before bracketed paste, plain shell sessions reject chat sends (`409`), `SOLOS_*` env vars are stripped from spawned shells, and unsafe file types (HTML/SVG) are served strictly as attachments.

## Development & Uninstall

```bash
npm test         # Run test suite (85 tests in isolated temp dirs & tmux socket)
npm run build    # Type-check and build frontend
npm run dev      # Vite dev server on :5174 proxying /api (+ WS) to :8790
```

Uninstall (preserves data and config by default; pass `--purge` to delete everything):

```bash
./scripts/uninstall.sh
```

## License

[MIT](LICENSE)
