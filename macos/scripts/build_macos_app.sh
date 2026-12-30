#!/usr/bin/env bash
set -euo pipefail

# Build a native Universal (Apple Silicon + Intel) macOS .app and .dmg for
# Device Center using Swift + WKWebView and compiled Dart server binaries.
#
# Usage:
#   ./macos/scripts/build_macos_app.sh [options]
#
# Options:
#   --arch host|universal     Target architecture (default: host)
#   --min-macos <ver>         Minimum macOS version (default: 13.0)
#   --server-arm64 <path>     Prebuilt Dart server binary for arm64
#   --server-x64 <path>       Prebuilt Dart server binary for x86_64
#   --bundle-tools            Download & bundle official Android platform-tools
#                             (adb) and Genymobile/scrcpy (arm64 + x86_64)
#   --output <dir>            Output directory (default: dist/macos)
#   --skip-dmg                Build .app only without creating .dmg

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ARCH_MODE="host"
MIN_MACOS="13.0"
SERVER_ARM64=""
SERVER_X64=""
BUNDLE_TOOLS=0
OUTPUT_DIR="$ROOT/dist/macos"
SKIP_DMG=0
APP_NAME="Device Center"
EXECUTABLE_NAME="DeviceCenter"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --arch)
      ARCH_MODE="$2"
      shift 2
      ;;
    --min-macos)
      MIN_MACOS="$2"
      shift 2
      ;;
    --server-arm64)
      SERVER_ARM64="$2"
      shift 2
      ;;
    --server-x64)
      SERVER_X64="$2"
      shift 2
      ;;
    --bundle-tools)
      BUNDLE_TOOLS=1
      shift
      ;;
    --output)
      OUTPUT_DIR="$2"
      shift 2
      ;;
    --skip-dmg)
      SKIP_DMG=1
      shift
      ;;
    -h|--help)
      sed -n '3,20p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Error: macOS app packaging must be run on macOS (Darwin)." >&2
  exit 1
fi

HOST_ARCH="$(uname -m)"
if [[ "$ARCH_MODE" != "host" && "$ARCH_MODE" != "universal" ]]; then
  echo "Error: --arch must be 'host' or 'universal'." >&2
  exit 1
fi

find_dart() {
  if [[ -n "${DEVICE_CENTER_DART:-}" && -x "$DEVICE_CENTER_DART" ]]; then
    echo "$DEVICE_CENTER_DART"
    return
  fi
  if command -v dart >/dev/null 2>&1; then
    local resolved
    resolved="$(command -v dart)"
    local sdk_dart
    sdk_dart="$(cd "$(dirname "$resolved")" && pwd)/cache/dart-sdk/bin/dart"
    if [[ -x "$sdk_dart" ]]; then
      echo "$sdk_dart"
    else
      echo "$resolved"
    fi
    return
  fi
  echo ""
}

mkdir -p "$OUTPUT_DIR"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/device-center-macos-build.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT

APP_BUNDLE="$OUTPUT_DIR/$APP_NAME.app"
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources/tools"

echo "==> Copying Info.plist and web assets"
cp "$ROOT/macos/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
# Let macOS encode the small Finder representations before signing the bundle.
ICON_FILE="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIconFile' "$APP_BUNDLE/Contents/Info.plist")"
ICON_PATH="$APP_BUNDLE/Contents/Resources/$ICON_FILE"
iconutil -c icns "$ROOT/macos/Resources/DeviceCenter.iconset" -o "$ICON_PATH"
iconutil -c iconset "$ICON_PATH" -o "$WORK_DIR/verified.iconset"
swift "$ROOT/macos/scripts/verify_small_icons.swift" \
  "$ROOT/macos/Resources/DeviceCenter.iconset" "$WORK_DIR/verified.iconset"
/usr/libexec/PlistBuddy -c "Set :LSMinimumSystemVersion $MIN_MACOS" "$APP_BUNDLE/Contents/Info.plist" >/dev/null
cp -R "$ROOT/public" "$APP_BUNDLE/Contents/Resources/public"

if [[ -f "$ROOT/.device-center/tools/bundletool.jar" ]]; then
  cp "$ROOT/.device-center/tools/bundletool.jar" "$APP_BUNDLE/Contents/Resources/tools/bundletool.jar"
fi

SWIFT_SOURCES=(
  "$ROOT/macos/Sources/main.swift"
  "$ROOT/macos/Sources/AppDelegate.swift"
  "$ROOT/macos/Sources/ServerProcess.swift"
  "$ROOT/macos/Sources/WebViewController.swift"
)
SDK_PATH="$(xcrun --show-sdk-path)"

compile_swift_slice() {
  local target_arch="$1"
  local output_bin="$2"
  echo "==> Compiling Swift shell ($target_arch, min macOS $MIN_MACOS)"
  swiftc \
    -O \
    -sdk "$SDK_PATH" \
    -target "${target_arch}-apple-macos${MIN_MACOS}" \
    -framework AppKit \
    -framework WebKit \
    -framework Foundation \
    "${SWIFT_SOURCES[@]}" \
    -o "$output_bin"
}

if [[ "$ARCH_MODE" == "universal" ]]; then
  compile_swift_slice "arm64" "$WORK_DIR/${EXECUTABLE_NAME}-arm64"
  compile_swift_slice "x86_64" "$WORK_DIR/${EXECUTABLE_NAME}-x86_64"
  echo "==> Creating Universal Swift binary with lipo"
  lipo -create \
    "$WORK_DIR/${EXECUTABLE_NAME}-arm64" \
    "$WORK_DIR/${EXECUTABLE_NAME}-x86_64" \
    -output "$APP_BUNDLE/Contents/MacOS/$EXECUTABLE_NAME"
else
  compile_swift_slice "$HOST_ARCH" "$APP_BUNDLE/Contents/MacOS/$EXECUTABLE_NAME"
fi
chmod +x "$APP_BUNDLE/Contents/MacOS/$EXECUTABLE_NAME"

DART_BIN="$(find_dart)"

compile_dart_host_server() {
  local out_path="$1"
  if [[ -z "$DART_BIN" ]]; then
    echo "Error: Dart SDK not found (install Dart or pass --server-arm64 / --server-x64)." >&2
    exit 1
  fi
  echo "==> Compiling Dart server binary for host ($HOST_ARCH)"
  "$DART_BIN" --suppress-analytics compile exe "$ROOT/bin/server.dart" -o "$out_path"
}

if [[ "$ARCH_MODE" == "universal" ]]; then
  if [[ -n "$SERVER_ARM64" ]]; then
    cp "$SERVER_ARM64" "$APP_BUNDLE/Contents/MacOS/server-arm64"
  elif [[ "$HOST_ARCH" == "arm64" ]]; then
    compile_dart_host_server "$APP_BUNDLE/Contents/MacOS/server-arm64"
  else
    echo "Error: Universal build on Intel requires --server-arm64 <path> (Dart does not cross-compile macOS arm64 from x86_64)." >&2
    exit 1
  fi

  if [[ -n "$SERVER_X64" ]]; then
    cp "$SERVER_X64" "$APP_BUNDLE/Contents/MacOS/server-x64"
  elif [[ "$HOST_ARCH" == "x86_64" ]]; then
    compile_dart_host_server "$APP_BUNDLE/Contents/MacOS/server-x64"
  else
    echo "Error: Universal build on Apple Silicon requires --server-x64 <path> (or build x86_64 via Rosetta / Intel CI runner)." >&2
    exit 1
  fi
  chmod +x "$APP_BUNDLE/Contents/MacOS/server-arm64" "$APP_BUNDLE/Contents/MacOS/server-x64"
else
  if [[ "$HOST_ARCH" == "arm64" ]]; then
    if [[ -n "$SERVER_ARM64" ]]; then
      cp "$SERVER_ARM64" "$APP_BUNDLE/Contents/MacOS/server-arm64"
    else
      compile_dart_host_server "$APP_BUNDLE/Contents/MacOS/server-arm64"
    fi
    chmod +x "$APP_BUNDLE/Contents/MacOS/server-arm64"
  else
    if [[ -n "$SERVER_X64" ]]; then
      cp "$SERVER_X64" "$APP_BUNDLE/Contents/MacOS/server-x64"
    else
      compile_dart_host_server "$APP_BUNDLE/Contents/MacOS/server-x64"
    fi
    chmod +x "$APP_BUNDLE/Contents/MacOS/server-x64"
  fi
fi

bundle_official_scrcpy() {
  local target_arch="$1" # arm64 or x86_64
  local asset_prefix
  if [[ "$target_arch" == "arm64" ]]; then
    asset_prefix="scrcpy-macos-aarch64-"
  else
    asset_prefix="scrcpy-macos-x86_64-"
  fi
  echo "==> Downloading official Genymobile/scrcpy ($target_arch)"
  local meta="$WORK_DIR/scrcpy-release.json"
  if [[ ! -f "$meta" ]]; then
    curl -fsSL -H "User-Agent: Device-Center" \
      "https://api.github.com/repos/Genymobile/scrcpy/releases/latest" -o "$meta"
  fi
  local asset_info
  asset_info="$(python3 - "$meta" "$asset_prefix" <<'PY'
import json, sys
data = json.load(open(sys.argv[1]))
prefix = sys.argv[2]
tar_url = tar_name = sum_url = ""
for asset in data.get("assets", []):
    name = asset.get("name", "")
    if name.startswith(prefix) and name.endswith(".tar.gz"):
        tar_name = name
        tar_url = asset.get("browser_download_url", "")
    elif name == "SHA256SUMS.txt":
        sum_url = asset.get("browser_download_url", "")
print(f"{tar_name}\t{tar_url}\t{sum_url}")
PY
)"
  IFS=$'\t' read -r tar_name tar_url sum_url <<<"$asset_info"
  if [[ -z "$tar_url" ]]; then
    echo "Error: could not locate $asset_prefix*.tar.gz in latest scrcpy release." >&2
    exit 1
  fi
  local archive="$WORK_DIR/$tar_name"
  curl -fsSL "$tar_url" -o "$archive"
  if [[ -n "$sum_url" ]]; then
    local sums="$WORK_DIR/SHA256SUMS.txt"
    [[ -f "$sums" ]] || curl -fsSL "$sum_url" -o "$sums"
    local expected actual
    expected="$(awk -v name="$tar_name" '{f=$2; sub(/^\*/, "", f); if (f==name) print tolower($1)}' "$sums")"
    actual="$(shasum -a 256 "$archive" | awk '{print tolower($1)}')"
    if [[ -z "$expected" || "$expected" != "$actual" ]]; then
      echo "Error: SHA-256 verification failed for $tar_name (expected $expected, got $actual)." >&2
      exit 1
    fi
  fi
  local extract="$WORK_DIR/extract-scrcpy-$target_arch"
  mkdir -p "$extract"
  tar -xzf "$archive" -C "$extract"
  local payload
  payload="$(find "$extract" -maxdepth 2 -name scrcpy -type f -exec dirname {} \; | head -n 1)"
  if [[ -z "$payload" ]]; then
    echo "Error: extracted archive did not contain scrcpy binary." >&2
    exit 1
  fi
  local dest="$APP_BUNDLE/Contents/Resources/tools/scrcpy-$target_arch"
  rm -rf "$dest"
  cp -R "$payload" "$dest"
  chmod +x "$dest/scrcpy"
}

bundle_official_platform_tools() {
  echo "==> Downloading official Android Platform-Tools (Universal macOS adb)"
  local zip_file="$WORK_DIR/platform-tools-latest-darwin.zip"
  curl -fsSL "https://dl.google.com/android/repository/platform-tools-latest-darwin.zip" -o "$zip_file"
  local extract="$WORK_DIR/extract-platform-tools"
  mkdir -p "$extract"
  unzip -q "$zip_file" -d "$extract"
  local dest="$APP_BUNDLE/Contents/Resources/tools/platform-tools"
  rm -rf "$dest"
  mkdir -p "$dest"
  cp "$extract/platform-tools/adb" "$dest/adb"
  chmod +x "$dest/adb"
}

if [[ "$BUNDLE_TOOLS" -eq 1 ]]; then
  bundle_official_platform_tools
  if [[ "$ARCH_MODE" == "universal" ]]; then
    bundle_official_scrcpy "arm64"
    bundle_official_scrcpy "x86_64"
  else
    bundle_official_scrcpy "$HOST_ARCH"
  fi
fi

echo "==> Inspecting Mach-O architectures and minimum macOS versions"
for bin in "$APP_BUNDLE/Contents/MacOS/"*; do
  echo "  - $(basename "$bin"): $(lipo -info "$bin" 2>/dev/null || file "$bin")"
  otool -l "$bin" | awk '/LC_BUILD_VERSION/,/sdk/ { if ($1 == "minos") print "    minos:", $2 }' || true
done

SIGN_IDENTITY="${CODESIGN_IDENTITY:--}"
echo "==> Signing app bundle (identity: $SIGN_IDENTITY)"
# Sign nested Dart executables explicitly before sealing the outer bundle.
for server in "$APP_BUNDLE/Contents/MacOS"/server-*; do
  if [[ "$SIGN_IDENTITY" == "-" ]]; then
    codesign --force --sign - "$server"
  else
    codesign --force --options runtime --sign "$SIGN_IDENTITY" "$server"
  fi
  codesign --verify --strict --verbose=2 "$server"
done
codesign --force --options runtime --sign "$SIGN_IDENTITY" "$APP_BUNDLE"
codesign --verify --deep --strict --verbose=2 "$APP_BUNDLE"

echo "==> Testing signed server on $HOST_ARCH"
(
  server="$APP_BUNDLE/Contents/MacOS/server-arm64"
  if [[ "$HOST_ARCH" == "x86_64" ]]; then
    server="$APP_BUNDLE/Contents/MacOS/server-x64"
  fi
  log="$WORK_DIR/server.log"
  mkdir -p "$WORK_DIR/data"
  export DEVICE_CENTER_PORT=0 DEVICE_CENTER_DATA_DIR="$WORK_DIR/data"
  export DEVICE_CENTER_PUBLIC_DIR="$APP_BUNDLE/Contents/Resources/public"
  export DEVICE_CENTER_TOOLS_DIR="$APP_BUNDLE/Contents/Resources/tools"
  "$server" >"$log" 2>&1 &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
  for ((attempt=0; attempt<100; attempt++)); do
    kill -0 "$pid" 2>/dev/null || break
    url=$(awk '/^Device Center: http:\/\/127[.]0[.]0[.]1:[0-9]+$/ {print $3; exit}' "$log")
    if [[ -n "$url" ]]; then
      if curl --noproxy '*' --fail --silent --show-error --max-time 15 "$url/api/health" >/dev/null; then
        exit 0
      fi
      break
    fi
    sleep 0.1
  done
  echo "Signed server failed startup: $server" >&2
  cat "$log" >&2
  exit 1
)

# Refresh the bundle timestamp without modifying any signed contents.
touch "$APP_BUNDLE"
if [[ "$SKIP_DMG" -eq 0 ]]; then
  DMG_SUFFIX="$([[ "$ARCH_MODE" == "universal" ]] && echo "Universal" || echo "$HOST_ARCH")"
  DMG_PATH="$OUTPUT_DIR/Device-Center-macOS-${DMG_SUFFIX}.dmg"
  DMG_STAGE="$WORK_DIR/dmg-stage"
  mkdir -p "$DMG_STAGE"
  cp -R "$APP_BUNDLE" "$DMG_STAGE/"
  ln -s /Applications "$DMG_STAGE/Applications"
  rm -f "$DMG_PATH"
  echo "==> Creating DMG installer: $DMG_PATH"
  hdiutil create \
    -volname "$APP_NAME" \
    -srcfolder "$DMG_STAGE" \
    -ov \
    -format UDZO \
    "$DMG_PATH" >/dev/null
  # Finder stores the DMG file icon in local metadata, outside the disk image.
  if ! swift "$ROOT/macos/scripts/set_dmg_icon.swift" "$ICON_PATH" "$DMG_PATH"; then
    echo "Warning: Finder could not set the local DMG file icon." >&2
  fi
  echo "DONE: $DMG_PATH"
else
  echo "DONE: $APP_BUNDLE"
fi
