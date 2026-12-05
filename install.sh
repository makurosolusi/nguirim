#!/bin/sh
# nguirim installer: curl -fsSL <release>/install.sh | sh
#
# Always verifies the SHA-256 of the download. Also verifies the minisign signature of
# SHA256SUMS when `minisign` is installed (otherwise prints a warning).
#
# Environment:
#   NGUIRIM_RELEASE_BASE  where release files live (default: latest GitHub release)
#   NGUIRIM_INSTALL_DIR   target directory (default: ~/.local/bin, Termux: $PREFIX/bin)
#   NGUIRIM_PUBKEY        minisign public key override (testing)

# Release signing public key (keep in sync with keys/nguirim.pub; checked by scripts/test).
DEFAULT_PUBKEY="RWTgclZUs0qdek2ctmcWdzxh+/rYWBuOU7PQ/eBN5nZJ3hGDfaJabHMp"
DEFAULT_BASE="https://github.com/makurosolusi/nguirim/releases/latest/download"

say() { printf '%s\n' "$*"; }
die() {
  printf 'nguirim install: %s\n' "$*" >&2
  exit 1
}
have() { command -v "$1" >/dev/null 2>&1; }

# fetch <url> <dest>
fetch() {
  if have curl; then
    curl -fsSL "$1" -o "$2" || return 1
  elif have wget; then
    wget -qO "$2" "$1" || return 1
  else
    die "need curl or wget"
  fi
}

sha256_of() {
  if have sha256sum; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif have shasum; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  else
    die "need sha256sum or shasum to verify the download"
  fi
}

detect_platform() {
  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux)
      case "${PREFIX:-}" in
        *com.termux*) os=android ;;
        *) if [ -n "${TERMUX_VERSION:-}" ]; then os=android; else os=linux; fi ;;
      esac
      ;;
    *) die "unsupported OS $(uname -s); Windows: download nguirim-windows-<arch>.exe from the release page" ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) arch=x64 ;;
    aarch64 | arm64) arch=arm64 ;;
    *) die "unsupported CPU $(uname -m)" ;;
  esac
}

main() {
  set -eu
  base="${NGUIRIM_RELEASE_BASE:-$DEFAULT_BASE}"
  base="${base%/}"
  pubkey="${NGUIRIM_PUBKEY:-$DEFAULT_PUBKEY}"
  detect_platform
  name="nguirim-$os-$arch"

  if [ -n "${NGUIRIM_INSTALL_DIR:-}" ]; then
    dir="$NGUIRIM_INSTALL_DIR"
  elif [ "$os" = android ] && [ -n "${PREFIX:-}" ]; then
    dir="$PREFIX/bin"
  else
    dir="${HOME:?HOME is not set}/.local/bin"
  fi

  if have xz; then
    ext=xz
    unpack="xz -dc"
  elif have gzip; then
    ext=gz
    unpack="gzip -dc"
  else
    die "need xz or gzip"
  fi

  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  say "Downloading $name.$ext"
  fetch "$base/$name.$ext" "$tmp/$name.$ext" || die "download failed: $base/$name.$ext"
  fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS" || die "download failed: $base/SHA256SUMS"

  if have minisign; then
    fetch "$base/SHA256SUMS.minisig" "$tmp/SHA256SUMS.minisig" ||
      die "download failed: $base/SHA256SUMS.minisig (refusing to continue without a signature)"
    minisign -Vm "$tmp/SHA256SUMS" -x "$tmp/SHA256SUMS.minisig" -P "$pubkey" >/dev/null ||
      die "signature of SHA256SUMS is invalid"
    say "Signature OK ($(sed -n 's/^trusted comment: //p' "$tmp/SHA256SUMS.minisig"))"
  else
    say "warning: minisign not found, skipping signature check (SHA-256 is still verified)" >&2
  fi

  want="$(awk -v f="$name.$ext" '$2 == f { print $1 }' "$tmp/SHA256SUMS")"
  [ -n "$want" ] || die "$name.$ext is not listed in SHA256SUMS"
  got="$(sha256_of "$tmp/$name.$ext")"
  [ "$got" = "$want" ] || die "checksum mismatch for $name.$ext (expected $want, got $got)"

  $unpack "$tmp/$name.$ext" >"$tmp/$name" || die "could not decompress $name.$ext"
  chmod 755 "$tmp/$name"
  mkdir -p "$dir"
  # Same-filesystem rename over the target: safe even if the old binary is running.
  mv "$tmp/$name" "$dir/.nguirim.$$"
  mv -f "$dir/.nguirim.$$" "$dir/nguirim"
  say "Installed $dir/nguirim"

  case ":$PATH:" in
    *":$dir:"*) ;;
    *) say "Add it to your PATH:  export PATH=\"$dir:\$PATH\"" ;;
  esac
}

main "$@"
