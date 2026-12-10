#!/usr/bin/env bash
set -euo pipefail

# solos 1-line installer (Linux / macOS / Windows WSL2)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/woosys/solos/main/scripts/install.sh | bash
#   ./scripts/install.sh

REPO_URL="${SOLOS_REPO_URL:-https://github.com/woosys/solos.git}"
BRANCH="${SOLOS_BRANCH:-main}"
BIN_DIR="${SOLOS_BIN_DIR:-$HOME/.local/bin}"
RUN_SETUP=0
SKIP_BUILD=0

for arg in "$@"; do
  case "$arg" in
    --setup) RUN_SETUP=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    -h|--help)
      cat <<'EOF'
Usage: install.sh [--setup] [--skip-build]

Environment variables:
  SOLOS_APP_DIR    Install directory (default: current repo or ~/.local/share/solos/app)
  SOLOS_BIN_DIR    CLI symlink directory (default: ~/.local/bin)
  SOLOS_REPO_URL   Git repository URL for remote installs
  SOLOS_BRANCH     Git branch to clone/pull (default: main)
EOF
      exit 0
      ;;
  esac
done

say() { printf '\033[1m[solos]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[solos]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31m[solos]\033[0m %s\n' "$*" >&2; exit 1; }

OS="$(uname -s)"
IS_WSL=0
if [ "$OS" = "Linux" ] && grep -qi microsoft /proc/version 2>/dev/null; then
  IS_WSL=1
fi
case "$OS" in
  Linux|Darwin) ;;
  *) die "Unsupported OS: $OS (Use Linux, macOS, or Windows WSL2)" ;;
esac

# Find Node.js 24+ (prefer nvm / Homebrew over older system node)
find_node() {
  local cand
  for cand in $(ls -d "$HOME"/.nvm/versions/node/v2[4-9]*/bin/node 2>/dev/null | sort -V | tail -1) \
              /opt/homebrew/bin/node /usr/local/bin/node "$(command -v node 2>/dev/null || true)"; do
    [ -n "$cand" ] && [ -x "$cand" ] || continue
    local major
    major="$("$cand" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
    if [ "$major" -ge 24 ] 2>/dev/null; then
      printf '%s\n' "$cand"
      return 0
    fi
  done
  return 1
}

NODE_BIN="$(find_node || true)"
if [ -z "$NODE_BIN" ]; then
  if [ "$OS" = "Darwin" ]; then
    die "Node.js 24+ is required. Install with: brew install node@24 (or nvm install 24)"
  else
    die "Node.js 24+ is required. Install with: nvm install 24 (https://github.com/nvm-sh/nvm)"
  fi
fi
NPM_BIN="$(dirname "$NODE_BIN")/npm"
[ -x "$NPM_BIN" ] || NPM_BIN="$(command -v npm 2>/dev/null || true)"
[ -n "$NPM_BIN" ] || die "npm not found next to $NODE_BIN"
export PATH="$(dirname "$NODE_BIN"):$PATH"

say "Detected ${OS}$([ "$IS_WSL" = "1" ] && echo " (WSL2)" || true) · Node $($NODE_BIN -v)"

if ! command -v tmux >/dev/null 2>&1; then
  if [ "$OS" = "Darwin" ]; then
    warn "tmux not found (optional, needed for web terminal). Install: brew install tmux"
  else
    warn "tmux not found (optional, needed for web terminal). Install: sudo apt install tmux"
  fi
fi

# Determine app directory: use local checkout if running from inside a solos repo
APP_DIR="${SOLOS_APP_DIR:-}"
if [ -z "$APP_DIR" ]; then
  SCRIPT_PATH="${BASH_SOURCE[0]:-}"
  if [ -n "$SCRIPT_PATH" ] && [ -f "$SCRIPT_PATH" ]; then
    CAND_DIR="$(cd "$(dirname "$SCRIPT_PATH")/.." && pwd)"
    if [ -f "$CAND_DIR/package.json" ] && grep -q '"name"[[:space:]]*:[[:space:]]*"solos"' "$CAND_DIR/package.json"; then
      APP_DIR="$CAND_DIR"
    fi
  fi
fi

if [ -z "$APP_DIR" ]; then
  APP_DIR="$HOME/.local/share/solos/app"
  command -v git >/dev/null 2>&1 || die "git is required for remote installation."
  if [ -d "$APP_DIR/.git" ]; then
    say "Updating existing installation in $APP_DIR"
    git -C "$APP_DIR" pull --ff-only origin "$BRANCH"
  else
    say "Cloning solos into $APP_DIR"
    mkdir -p "$(dirname "$APP_DIR")"
    git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
  fi
else
  say "Installing from $APP_DIR"
fi

if [ "$SKIP_BUILD" != "1" ]; then
  say "Installing dependencies & building..."
  (cd "$APP_DIR" && "$NPM_BIN" ci && "$NPM_BIN" run build)
fi

chmod +x "$APP_DIR/bin/solos"
mkdir -p "$BIN_DIR"
ln -sf "$APP_DIR/bin/solos" "$BIN_DIR/solos"
say "Linked CLI: $BIN_DIR/solos -> $APP_DIR/bin/solos"

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    warn "$BIN_DIR is not in your PATH. Add this to your ~/.zshrc or ~/.bashrc:"
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
    ;;
esac

if [ "$RUN_SETUP" = "1" ]; then
  "$BIN_DIR/solos" setup
else
  say "Installation complete! Next steps:"
  echo "  1. Run setup wizard:  solos setup"
  echo "  2. Verify setup:      solos doctor"
  echo "  3. Agent snippet:     solos init-agent"
fi
