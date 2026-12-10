#!/usr/bin/env bash
set -euo pipefail

# solos uninstaller (keeps user data & config by default; pass --purge to remove everything)

BIN_DIR="${SOLOS_BIN_DIR:-$HOME/.local/bin}"
APP_DIR="${SOLOS_APP_DIR:-$HOME/.local/share/solos/app}"
DATA_DIR="${SOLOS_DATA_DIR:-$HOME/.local/share/solos/data}"
CONFIG_DIR="${SOLOS_CONFIG_DIR:-$HOME/.config/solos}"
PURGE=0

for arg in "$@"; do
  case "$arg" in
    --purge) PURGE=1 ;;
    -h|--help)
      echo "Usage: uninstall.sh [--purge]"
      echo "  Default: stops service and removes CLI symlink & managed app dir; keeps data & config."
      echo "  --purge: also removes $DATA_DIR and $CONFIG_DIR."
      exit 0
      ;;
  esac
done

say() { printf '\033[1m[solos]\033[0m %s\n' "$*"; }

# Stop & remove systemd user service (Linux)
UNIT="$HOME/.config/systemd/user/solos.service"
if [ -f "$UNIT" ]; then
  if command -v systemctl >/dev/null 2>&1; then
    systemctl --user disable --now solos.service 2>/dev/null || true
    rm -f "$UNIT"
    systemctl --user daemon-reload 2>/dev/null || true
  else
    rm -f "$UNIT"
  fi
  say "Removed systemd service: $UNIT"
fi

# Stop & remove launchd plist (macOS)
PLIST="$HOME/Library/LaunchAgents/dev.solos.server.plist"
if [ -f "$PLIST" ]; then
  if command -v launchctl >/dev/null 2>&1; then
    launchctl unload "$PLIST" 2>/dev/null || true
  fi
  rm -f "$PLIST"
  say "Removed launchd agent: $PLIST"
fi

# Remove CLI symlink
if [ -L "$BIN_DIR/solos" ]; then
  rm -f "$BIN_DIR/solos"
  say "Removed CLI symlink: $BIN_DIR/solos"
fi

# Remove default managed app directory
if [ -d "$APP_DIR" ] && [ "$APP_DIR" = "$HOME/.local/share/solos/app" ]; then
  rm -rf "$APP_DIR"
  say "Removed app directory: $APP_DIR"
fi

if [ "$PURGE" = "1" ]; then
  rm -rf "$DATA_DIR" "$CONFIG_DIR"
  say "Purged data ($DATA_DIR) and config ($CONFIG_DIR)"
else
  say "Data and config were preserved:"
  echo "  Data:   $DATA_DIR"
  echo "  Config: $CONFIG_DIR"
  echo "  (Pass --purge to delete them)"
fi
