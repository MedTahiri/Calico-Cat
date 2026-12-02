#!/bin/bash
# Install (or update) the Calico Cat desktop pet GNOME Shell extension.
set -euo pipefail
UUID="calico-cat@desktop-pet"
SRC="$(cd "$(dirname "$0")" && pwd)/extension"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"

if [ ! -f "$SRC/skins/calico/idle_0.png" ]; then
    echo "Extracting sprite frames..."
    python3 "$(dirname "$0")/tools/extract_frames.py"
fi

rm -rf "$DEST"
mkdir -p "$DEST"
cp -r "$SRC"/. "$DEST"/
glib-compile-schemas "$DEST/schemas"
gnome-extensions enable "$UUID" 2>/dev/null || \
    gsettings set org.gnome.shell enabled-extensions \
      "$(gsettings get org.gnome.shell enabled-extensions | python3 -c "import sys,ast; l=ast.literal_eval(sys.stdin.read().replace('@as ','')); l.append('$UUID') if '$UUID' not in l else None; print(l)")"

echo "Installed to $DEST"
if [ "${XDG_SESSION_TYPE:-}" = "wayland" ] && ! gnome-extensions info "$UUID" >/dev/null 2>&1; then
    echo "GNOME on Wayland only picks up new extensions at login: log out and back in once."
else
    echo "If the cat doesn't appear yet, log out and back in once."
fi
