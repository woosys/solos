# solos — Development Guide

## Core Principles

- **Single source of truth**: `workspace.sqlite` (under `SOLOS_DATA_DIR`) owns tasks, events, watch items, someday items, inbox messages, and sync state.
- **CLI / HTTP API boundary**: Agents and scripts interact through `solos` CLI (`bin/solos` → `cli/solos.ts`) or the local HTTP API (`127.0.0.1`), never by editing SQLite files directly while the server runs.
- **Zero-trust remote access**: Keep the server bound to `127.0.0.1`, enforce `ownerError` + `originError` on both HTTP and WebSocket upgrades, and never pass `SOLOS_*` env vars into spawned `tmux` shells.

## Development Workflow

- **Runtime**: Node.js 24+ (uses built-in `node:sqlite` and native TypeScript execution for CLI/tests).
- **Commands**:
  - `npm test` — runs all tests in isolated temporary `SOLOS_DATA_DIR` and `SOLOS_TMUX_SOCKET` environments. Never pollute real user databases.
  - `npm run build` — runs `tsc -b && vite build`.
  - `npm start` — loads `solos.env` (if present) via `server/start.mjs` and starts the server on `127.0.0.1:${PORT:-8790}`.
- **Schema changes**: Add a new step to `steps` in `server/db.mjs` (`PRAGMA user_version`) and cover it in `tests/migrate.test.mjs`.
- **Secrets**: Never commit `data/`, `*.env` (except `.env.example`), OAuth client/token JSONs, or personal hostnames.
