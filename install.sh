#!/usr/bin/env bash
# DeepSeek Harness with local models for AMD Strix Halo. No admin rights needed.
#   ./install.sh            check this computer, then install or update
#   ./install.sh --check    only check
#   ./install.sh --yes      don't ask
set -euo pipefail

NAME=strix-halo-dsh
REPO=d3vmeh/strix-halo-dsh
ROOT="$HOME/.local/share/$NAME"
BIN="$HOME/.local/bin"

NODE=24.22.3;         NODE_SHA=061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2
LEMONADE=2026.52.0;   LEMONADE_SHA=8072987e5696494bd812352b0feda26c42929a16bae5497803072e9b7564af8c
DSH=0.4.0-rc.2
PNPM=11.24.0
PLUGINS=(dsh-llm-gate@0.2.1 dsh-context-budget@0.5.3 dsh-turn-doctor@0.1.4 dsh-logbook@0.1.0 dsh-free-search@1.7.0 cc-safety-net@2.10.3 dsh-local-shelf@0.4.0)
OWN_PLUGINS=(dsh-graphite dsh-monitor dsh-updater)

NEED_GPU_GB=100       # what Flash-Next needs, with a little room
TTM_PAGES=28835840    # 110 GiB in 4 KiB pages

ok()   { printf '  \033[32mok\033[0m    %s\n' "$*"; }
warn() { printf '  \033[33mnote\033[0m  %s\n' "$*"; WARNINGS=$((WARNINGS + 1)); }
die()  { printf '\n\033[31mStopped:\033[0m %s\n' "$*" >&2; exit 1; }
step() { printf '\n\033[1m%s\033[0m\n' "$*"; }
WARNINGS=0

ask() {
  [ "$YES" = 1 ] && return 0
  { true < /dev/tty; } 2>/dev/null || die "No terminal to ask on. Run it again with --yes."
  local answer; read -r -p "$1 [y/N] " answer < /dev/tty; [[ "$answer" =~ ^[Yy] ]]
}

fetch() { # url sha256 file
  curl -fL --retry 3 --progress-bar -o "$3.part" "$1" || die "Could not download $1"
  echo "$2  $3.part" | sha256sum -c --quiet - >/dev/null 2>&1 || { rm -f "$3.part"; die "The checksum of $1 is wrong. Nothing was installed from it."; }
  mv "$3.part" "$3"
}

# The same test Lemonade makes: shared virtual memory, and the right size for saving GPU state.
kernel_ready() {
  local k v capability=0 cwsr_size=0 ctl_stack_size=0 simd_count=0
  while read -r k v; do case "$k" in capability|cwsr_size|ctl_stack_size|simd_count) printf -v "$k" '%s' "$v" ;; esac; done < "$1"
  (( (capability & 0x08000000) != 0 && cwsr_size == ctl_stack_size + simd_count / 2 * 479232 ))
}

check() {
  step "Checking this computer"
  [ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || die "This needs Linux on x86-64."
  local tool; for tool in curl tar gzip sha256sum flock setsid; do command -v "$tool" >/dev/null || die "Please install '$tool' first."; done

  local node='' f; for f in /sys/class/kfd/kfd/topology/nodes/*/properties; do grep -qs 'gfx_target_version 110501' "$f" && node="$f"; done
  if [ -z "$node" ]; then warn "No Strix Halo GPU found (gfx1151). Harness installs, but the local models won't run."
  elif kernel_ready "$node"; then ok "AMD Strix Halo GPU, kernel $(uname -r)"
  else warn "The engine needs Linux 6.18.4 or newer, built with CONFIG_HSA_AMD_SVM. This kernel ($(uname -r)) doesn't qualify, so the local models won't run yet."; fi

  local gtt; gtt=$(cat /sys/class/drm/card*/device/mem_info_gtt_total 2>/dev/null | sort -n | tail -1 || true); gtt=$(( ${gtt:-0} / 1000000000 ))
  if [ "$gtt" -ge "$NEED_GPU_GB" ]; then ok "The GPU may use $gtt GB of memory"
  elif [ "$gtt" -gt 0 ]; then
    warn "The GPU may use only $gtt GB of memory. Flash-Next needs about $NEED_GPU_GB. On a 128 GB computer, raise it with:"
    cat <<TXT
          printf 'options ttm pages_limit=$TTM_PAGES\noptions ttm page_pool_size=$TTM_PAGES\n' | sudo tee /etc/modprobe.d/ttm.conf
          sudo update-initramfs -u     # Fedora: sudo dracut --force
          sudo reboot
        Also set the memory reserved for graphics in the BIOS to the smallest value.
TXT
  fi

  if [ -e /dev/kfd ] && ! { [ -r /dev/kfd ] && [ -w /dev/kfd ]; }; then warn "You may not use the GPU yet: sudo usermod -aG render,video $(id -un), then log out and in."; fi

  if [[ "$(/sbin/ldconfig -p 2>/dev/null)" == *libdrm_amdgpu.so.1* ]]; then ok "AMD graphics library"
  else warn "Lemonade needs the AMD graphics library. Ubuntu: sudo apt install libdrm-amdgpu1   Fedora: sudo dnf install libdrm"; fi

  # Lemonade uses Podman when it is there, and takes neither rootless Docker nor Docker Desktop.
  local docker podman
  docker=$(docker info --format '{{.OperatingSystem}} {{.SecurityOptions}}' 2>/dev/null) || docker=
  if command -v podman >/dev/null; then
    podman=$(podman info --format '{{.Host.Security.Rootless}} {{.Host.OCIRuntime.Name}}' 2>/dev/null) || podman=
    case "$podman" in
      '') warn "Podman is installed, but 'podman info' fails. Lemonade can't use it like this." ;;
      'true crun'|false*) ok "Podman" ;;
      *) warn "Lemonade needs Podman to use crun, and this one uses ${podman#true }. Ubuntu: sudo apt install crun   Fedora: sudo dnf install crun" ;;
    esac
  elif [[ "$docker" == *"Docker Desktop"* || "$docker" == *rootless* ]]; then warn "Lemonade can't use Docker Desktop or rootless Docker. Install Podman or the normal Docker Engine."
  elif [ -n "$docker" ]; then ok "Docker"
  elif command -v docker >/dev/null; then warn "Docker is installed, but it isn't running or you may not use it: sudo usermod -aG docker $(id -un), then log out and in."
  else warn "The model engine runs in a container, and neither Docker nor Podman is installed. Ubuntu: sudo apt install podman   Fedora: sudo dnf install podman"; fi

  local free; free=$(( $(df -PB1 "$HOME" | awk 'NR==2 {print $4}') / 1000000000 ))
  [ "$free" -ge 3 ] || die "Only $free GB of disk space is free. Harness needs 3 GB, the models 40 to 160 GB more."
  if [ "$free" -ge 175 ]; then ok "$free GB of disk space free"; else warn "$free GB of disk space free. To install them, Qwen4 needs 46 GB free and Flash-Next 126 GB, plus 6 GB for the engine."; fi
}

sources() { # the folder with this repo's files: a checkout, or a download
  local here; here="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" 2>/dev/null && pwd || true)"
  if [ -f "$here/config/cordis.patch.yml" ] && [ -d "$here/plugins" ]; then SRC="$here"; return; fi
  SRC="$ROOT/download"; rm -rf "$SRC"; mkdir -p "$SRC"
  if [ -z "${STRIX_DSH_REF:-}" ] && curl -fsSL "https://github.com/$REPO/releases/latest/download/install.tar.gz" 2>/dev/null | tar xz --strip-components=1 -C "$SRC" 2>/dev/null; then return; fi
  curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/${STRIX_DSH_REF:-main}" | tar xz --strip-components=1 -C "$SRC" || die "Could not download the files of $REPO"
}

install_all() {
  export PATH="$ROOT/node/bin:$ROOT/dsh/node_modules/.bin:$PATH" DSH_HOME="$ROOT/home"

  # The working version is kept until the new one is complete. If that never happens, the start command goes back to it.
  if [ -f "$ROOT/VERSION" ] && [ ! -d "$ROOT/previous" ]; then
    local d; rm -rf "$ROOT/previous.new"; mkdir -p "$ROOT/previous.new/home/profiles"
    for d in node lemonade dsh plugins halogen home/profiles/web; do [ ! -d "$ROOT/$d" ] || cp -a "$ROOT/$d" "$ROOT/previous.new/$d"; done
    mv "$ROOT/previous.new" "$ROOT/previous"
  fi

  step "Node $NODE"
  if [ "$("$ROOT/node/bin/node" --version 2>/dev/null || true)" = "v$NODE" ]; then ok "already here"
  else
    fetch "https://nodejs.org/dist/v$NODE/node-v$NODE-linux-x64.tar.gz" "$NODE_SHA" "$ROOT/node.tar.gz"
    rm -rf "$ROOT/node" "$ROOT/node.new"; mkdir -p "$ROOT/node.new"; tar xzf "$ROOT/node.tar.gz" --strip-components=1 -C "$ROOT/node.new"
    mv "$ROOT/node.new" "$ROOT/node"; rm "$ROOT/node.tar.gz"; ok "installed"
  fi

  step "Lemonade $LEMONADE (downloads and runs the models)"
  if [ "$(cat "$ROOT/lemonade/VERSION" 2>/dev/null || true)" = "$LEMONADE" ]; then ok "already here"
  else
    fetch "https://github.com/lemonade-sdk/lemonade/releases/download/v$LEMONADE/lemonade-embeddable-$LEMONADE-ubuntu-x64.tar.gz" "$LEMONADE_SHA" "$ROOT/lemonade.tar.gz"
    rm -rf "$ROOT/lemonade"; mkdir -p "$ROOT/lemonade"; tar xzf "$ROOT/lemonade.tar.gz" --strip-components=1 -C "$ROOT/lemonade"; rm "$ROOT/lemonade.tar.gz"
    echo "$LEMONADE" > "$ROOT/lemonade/VERSION"; ok "installed"
  fi
  local conf="$ROOT/lemonade-data/config/config.json" # its own llama.cpp: an older one on this computer may answer with garbage
  [ -e "$conf" ] || { mkdir -p "${conf%/*}"; echo '{"llamacpp":{"prefer_system":false}}' > "$conf"; }
  local problem; problem=$("$ROOT/lemonade/lemond" --version 2>&1 >/dev/null) || warn "Lemonade can't start on this system: $(head -1 <<<"$problem")"

  step "DeepSeek Harness $DSH"
  if [ "$(cat "$ROOT/dsh/VERSION" 2>/dev/null || true)" = "$DSH $PNPM" ]; then ok "already here"
  else
    echo "  About 400 MB to download, this takes a minute or two."
    [ -x "$ROOT/dsh/node_modules/.bin/dsh" ] || rm -rf "$ROOT/dsh" # nothing usable there, maybe an install that was cut off
    mkdir -p "$ROOT/dsh"; rm -f "$ROOT/dsh/VERSION"
    npm install --prefix "$ROOT/dsh" --cache "$ROOT/npm-cache" --no-audit --no-fund --no-update-notifier --loglevel=error "@deepseek-ai/dsh@$DSH" "pnpm@$PNPM" || die "npm could not install Harness"
    rm -rf "$ROOT/npm-cache"; echo "$DSH $PNPM" > "$ROOT/dsh/VERSION"; ok "installed"
  fi

  step "Plugins and settings"
  local p; mkdir -p "$ROOT/plugins"
  rm -rf "$ROOT/halogen"; cp -r "$SRC/halogen" "$ROOT/halogen"
  for p in "${OWN_PLUGINS[@]}"; do rm -rf "${ROOT:?}/plugins/$p"; cp -r "$SRC/plugins/$p" "$ROOT/plugins/$p"; done
  dsh plugin --profile web add "${PLUGINS[@]}" "${OWN_PLUGINS[@]/#/$ROOT/plugins/}" > "$ROOT/plugins.log" 2>&1 || { tail -20 "$ROOT/plugins.log" >&2; die "Could not add the plugins. The full log is $ROOT/plugins.log"; }
  ok "${#PLUGINS[@]} plugins from npm, ${#OWN_PLUGINS[@]} from this repo"
  if [ -f "$ROOT/configured" ]; then ok "your settings were kept"
  else cp "$SRC/config/cordis.patch.yml" "$DSH_HOME/profiles/web/cordis.patch.yml"; cp "$SRC/config/AGENTS.md" "$DSH_HOME/AGENTS.md"; touch "$ROOT/configured"; ok "settings written"; fi

  mkdir -p "$BIN"; install -m 755 "$SRC/bin/$NAME" "$BIN/$NAME" # a new file: the old one may be running this
  rm -rf "$ROOT/previous" "$ROOT/update-failed"; cp "$SRC/VERSION" "$ROOT/VERSION"; rm -rf "$ROOT/download"
}

main() {
  YES=0; local only_check=0
  for a in "$@"; do case "$a" in --yes|-y) YES=1 ;; --check) only_check=1 ;; *) die "Unknown option $a" ;; esac; done
  check
  [ "$only_check" = 1 ] && exit 0
  echo; echo "This installs Harness, Lemonade and Node into $ROOT (about 1 GB) and the command $BIN/$NAME."
  echo "An existing ~/.dsh is not touched. Models are downloaded later, when you pick one."
  ask "Go on?" || { echo "Nothing was installed."; exit 0; }
  mkdir -p "$ROOT"; exec 9>>"$ROOT/lock"
  flock -n 9 || die "$NAME is running or being installed. Stop it with Ctrl+C in its terminal, then run this again. $(cat "$ROOT/running" 2>/dev/null || true)"
  rm -f "$ROOT/running"; sources; install_all
  step "Done"
  echo "  Start it:       $NAME"
  case ":$PATH:" in *":$BIN:"*) ;; *) echo "                  ($BIN is not on your PATH yet: log out and in, or run $BIN/$NAME)" ;; esac
  echo "  Get a model:    Local models in the left sidebar > Install"
  echo "  More models:    $NAME add-model"
  echo "  Remove it:      $NAME uninstall"
  [ "$WARNINGS" = 0 ] || echo "  Please also look at the notes above ($WARNINGS)."
}
main "$@"
