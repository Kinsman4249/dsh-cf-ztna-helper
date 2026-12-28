#!/bin/sh
# bootstrap.sh - macOS/Linux one-command setup for @Kinsman4249/dsh-llm-pi-ai-headers.
#
# What it does:
#   1. Detects the OS and architecture.
#   2. Downloads the pinned portable cloudflared release over HTTPS and checks
#      its SHA-256 against the hash pinned below (Cloudflare publishes no release
#      checksums file, so the plugin author pins the hash for each version).
#   3. Installs the binary to ~/.local/bin/cloudflared (no sudo, no system-wide
#      changes).
#   4. Finds the current DeepSeek Harness profile and adds this plugin to it.
#
# The script is idempotent: rerunning refreshes cloudflared and re-adds the plugin.
# It is the source of truth for the bootstrap; README only exposes the one command.
#
# Dry run (prints planned steps, changes nothing):
#   DSH_DRY_RUN=1 sh bootstrap.sh
#
# Environment overrides:
#   DSH_CLI      path to the dsh executable (default: dsh on PATH, then the
#                stock macOS app wrapper or standard Linux command paths)
#   DSH_PROFILE  target profile name (default: desktop if present, else web)
#   DSH_HOME     DSH data directory (default: $HOME/.dsh)

set -eu

CLOUDFLARED_VERSION='2026.12.2'
PLUGIN_SPEC='github:Kinsman4249/dsh-llm-pi-ai-headers'

say() { printf '%s\n' "$*"; }
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

# Print the SHA-256 of a file using whichever tool this system provides.
hash_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    fail 'Neither sha256sum nor shasum is available to verify SHA-256.'
  fi
}

raw_os=$(uname -s 2>/dev/null || true)
case "$raw_os" in
  Darwin) os='darwin' ;;
  Linux) os='linux' ;;
  *) fail "Unsupported operating system: ${raw_os:-unknown}. On Windows use bootstrap.ps1." ;;
esac

raw_arch=$(uname -m 2>/dev/null || true)
case "$raw_arch" in
  arm64|aarch64) arch='arm64' ;;
  x86_64|amd64) arch='amd64' ;;
  armv7l|armv7|armv6l|armv6|arm) arch='arm' ;;
  i386|i486|i586|i686|x86) arch='386' ;;
  *) fail "Unsupported architecture: ${raw_arch:-unknown}." ;;
esac

# Pinned cloudflared 2026.12.2 assets and SHA-256 digests. These are the raw
# portable binaries (the darwin .tgz contains the binary; no .deb/.rpm/.msi).
case "$os/$arch" in
  darwin/arm64)
    asset='cloudflared-darwin-arm64.tgz'
    sha256='9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3'
    ;;
  darwin/amd64)
    asset='cloudflared-darwin-amd64.tgz'
    sha256='f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97'
    ;;
  linux/amd64)
    asset='cloudflared-linux-amd64'
    sha256='758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2'
    ;;
  linux/arm64)
    asset='cloudflared-linux-arm64'
    sha256='4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947'
    ;;
  linux/arm)
    asset='cloudflared-linux-arm'
    sha256='e175a36a85d351d0eb2078bd1f7b7b1ce65330644ab85ce30849244f4eb60010'
    ;;
  linux/386)
    asset='cloudflared-linux-386'
    sha256='ebd67ce26bd6853563b4c1d54ab08f9a48dae125a5de07fd3274c9e1dccc85a2'
    ;;
  *) fail "No pinned cloudflared asset for $os/$arch." ;;
esac

[ -n "${HOME:-}" ] || fail 'HOME is not set.'
install_dir="$HOME/.local/bin"
target="$install_dir/cloudflared"
url="https://github.com/cloudflare/cloudflared/releases/download/$CLOUDFLARED_VERSION/$asset"

# DSH_HOME defaults to $HOME/.dsh. An explicit DSH_PROFILE always wins.
dsh_home=${DSH_HOME:-}
case "$dsh_home" in
  '') dsh_home="$HOME/.dsh" ;;
  '~') dsh_home="$HOME" ;;
  '~/'*) dsh_home="$HOME/${dsh_home#\~/}" ;;
esac

if [ -n "${DSH_PROFILE:-}" ]; then
  profile=$DSH_PROFILE
elif [ -d "$dsh_home/profiles/desktop" ]; then
  profile='desktop'
elif [ -d "$dsh_home/profiles/web" ]; then
  profile='web'
else
  fail "No DSH profile found under $dsh_home/profiles (looked for desktop and web). Set DSH_PROFILE or DSH_HOME, or install DeepSeek Harness first."
fi

# DSH_CLI may be an executable path or a command name. Otherwise use dsh on
# PATH, then the stock macOS app CLI wrapper (stock app installs do not put dsh
# on PATH) or the standard Linux command paths.
if [ -n "${DSH_CLI:-}" ]; then
  if [ -x "$DSH_CLI" ]; then
    dsh_bin=$DSH_CLI
  else
    dsh_bin=$(command -v "$DSH_CLI" 2>/dev/null || true)
  fi
  if [ -z "$dsh_bin" ]; then
    fail "DSH_CLI '$DSH_CLI' was not found or is not executable. Set DSH_CLI to the dsh executable path."
  fi
else
  dsh_bin=$(command -v dsh 2>/dev/null || true)
  if [ -z "$dsh_bin" ]; then
    if [ "$os" = 'darwin' ]; then
      for candidate in \
        '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh' \
        "$HOME/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" \
        "$HOME/.local/bin/dsh" \
        '/usr/local/bin/dsh'
      do
        if [ -x "$candidate" ]; then
          dsh_bin=$candidate
          break
        fi
      done
    else
      for candidate in \
        "$HOME/.local/bin/dsh" \
        '/usr/local/bin/dsh'
      do
        if [ -x "$candidate" ]; then
          dsh_bin=$candidate
          break
        fi
      done
    fi
  fi
fi
if [ -z "$dsh_bin" ]; then
  fail "DeepSeek Harness CLI 'dsh' was not found on PATH or in the stock install locations. Install DSH, set DSH_CLI to the dsh executable path, or install the DSH command from the app."
fi
if [ ! -x "$dsh_bin" ]; then
  fail "DSH CLI '$dsh_bin' is not executable. Set DSH_CLI to the dsh executable path."
fi

dry_run=0
if [ "${DSH_DRY_RUN:-}" = '1' ]; then
  dry_run=1
fi

say "Cloudflared $CLOUDFLARED_VERSION ($os/$arch): $asset"
say "Download URL: $url"
say "Expected SHA-256: $sha256"
say "Install target: $target"
say "DSH CLI: $dsh_bin"
say "DSH profile: $profile"

if [ "$dry_run" = '1' ]; then
  say '[dry-run] Download the asset to a temporary directory.'
  say "[dry-run] Verify SHA-256 with shasum -a 256 or sha256sum against $sha256."
  if [ "$os" = 'darwin' ]; then
    say '[dry-run] Extract the cloudflared binary from the .tgz archive.'
  fi
  say "[dry-run] Install the binary at $target with mode 755."
  say "[dry-run] Run: $dsh_bin plugin --profile $profile add $PLUGIN_SPEC"
  say '[dry-run] No files or profiles were changed.'
  exit 0
fi

tmp_root=${TMPDIR:-/tmp}
tmp_root=${tmp_root%/}
tmpdir=''
staging=''

# Remove only the temporary directory and staging file this script created.
cleanup() {
  if [ -n "${tmpdir:-}" ] && [ -d "$tmpdir" ]; then
    case "$tmpdir" in
      "$tmp_root"/dsh-cloudflared.*) rm -rf -- "$tmpdir" ;;
    esac
  fi
  if [ -n "${staging:-}" ] && [ -e "$staging" ]; then
    case "$staging" in
      "$install_dir"/.cloudflared.tmp.*) rm -f -- "$staging" ;;
    esac
  fi
}

tmpdir=$(mktemp -d "$tmp_root/dsh-cloudflared.XXXXXX") || fail 'Could not create a temporary directory.'
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

archive="$tmpdir/$asset"
say "Downloading $asset..."
if command -v curl >/dev/null 2>&1; then
  curl -fsSL --retry 2 -o "$archive" "$url" || fail "Download failed: $url"
elif command -v wget >/dev/null 2>&1; then
  wget -q -O "$archive" "$url" || fail "Download failed: $url"
else
  fail 'Neither curl nor wget is available to download cloudflared.'
fi
[ -s "$archive" ] || fail "Downloaded file is missing or empty: $archive"

say 'Verifying SHA-256...'
actual=$(hash_file "$archive")
expected_lower=$(printf '%s' "$sha256" | tr 'A-F' 'a-f')
actual_lower=$(printf '%s' "$actual" | tr 'A-F' 'a-f')
if [ "$actual_lower" != "$expected_lower" ]; then
  fail "SHA-256 mismatch for $asset: expected $expected_lower, got $actual_lower. Aborting; nothing was installed."
fi

if [ "$os" = 'darwin' ]; then
  say 'Extracting...'
  extract_dir="$tmpdir/extract"
  mkdir -p "$extract_dir" || fail "Could not create $extract_dir."
  tar -xzf "$archive" -C "$extract_dir" || fail "Could not extract $asset."
  binary="$extract_dir/cloudflared"
else
  binary="$archive"
fi
[ -f "$binary" ] || fail "Expected cloudflared binary not found: $binary"
[ -s "$binary" ] || fail "Expected cloudflared binary is empty: $binary"

say "Installing portable cloudflared to $target..."
mkdir -p "$install_dir" || fail "Could not create $install_dir."
staging="$install_dir/.cloudflared.tmp.$$"
cp "$binary" "$staging" || fail "Could not copy cloudflared into $install_dir."
chmod 755 "$staging" || fail 'Could not mark cloudflared executable.'
mv -f "$staging" "$target" || fail "Could not install cloudflared at $target."
staging=''

say "Installing plugin into DSH profile '$profile'..."
"$dsh_bin" plugin --profile "$profile" add "$PLUGIN_SPEC" || fail "DSH plugin install failed for profile '$profile'."

say ''
say 'Done.'
say 'Next steps:'
say '  1. Restart DeepSeek Harness.'
say '  2. Hard-refresh the browser (Cmd+Shift+R on macOS, Ctrl+Shift+R on Linux).'
say '  3. The Cloudflare Access sign-in opens automatically on the first challenged request.'
say "     To sign in manually: $target access login https://<hostname>"
say "No admin rights were needed; cloudflared is installed at $target."
