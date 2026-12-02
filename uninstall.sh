#!/bin/bash
UUID="calico-cat@desktop-pet"
gnome-extensions disable "$UUID" 2>/dev/null || true
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
echo "Removed. (Log out and back in to fully unload it.)"
