#!/usr/bin/env bash
# ============================================================
#  Build script for ConfiaWorks Android APK
#  Usage: bash /root/confiaworksv/android/build-apk.sh
# ============================================================
set -euo pipefail

# ── Config ───────────────────────────────────────────────────
ANDROID_HOME="/opt/android-sdk"
BUILD_TOOLS="$ANDROID_HOME/build-tools/34.0.0"
PLATFORM="$ANDROID_HOME/platforms/android-34/android.jar"

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$PROJECT_DIR/app"
SRC_DIR="$APP_DIR/src/main"
JAVA_SRC="$SRC_DIR/java"
RES_DIR="$SRC_DIR/res"
MANIFEST="$SRC_DIR/AndroidManifest.xml"
OUTPUT_DIR="$PROJECT_DIR/output"

BUILD_DIR="$PROJECT_DIR/build"
GEN_DIR="$BUILD_DIR/gen"
OBJ_DIR="$BUILD_DIR/obj"
DEX_DIR="$BUILD_DIR/dex"

KEYSTORE="$PROJECT_DIR/confiaworks.keystore"
KEY_ALIAS="confiaworks"
KEY_PASS="confiaworks2026"

# Colors
GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; RESET='\033[0m'
ok()   { echo -e "${GREEN}✔ $*${RESET}"; }
step() { echo -e "\n${YELLOW}▶ $*${RESET}"; }
err()  { echo -e "${RED}✘ $*${RESET}" >&2; exit 1; }

# ── Clean previous build ────────────────────────────────────
step "Cleaning previous build..."
rm -rf "$BUILD_DIR"
mkdir -p "$GEN_DIR" "$OBJ_DIR" "$DEX_DIR" "$OUTPUT_DIR"
ok "Clean"

# ── 1. Generate R.java ──────────────────────────────────────
step "Generating R.java with aapt2..."

# Compile resources
"$BUILD_TOOLS/aapt2" compile --dir "$RES_DIR" -o "$BUILD_DIR/compiled_res.zip"
ok "Resources compiled"

# Link resources and generate R.java + base APK
"$BUILD_TOOLS/aapt2" link \
    -I "$PLATFORM" \
    --manifest "$MANIFEST" \
    --java "$GEN_DIR" \
    -o "$BUILD_DIR/base.apk" \
    "$BUILD_DIR/compiled_res.zip" \
    --auto-add-overlay
ok "R.java generated"

# ── 2. Compile Java sources ─────────────────────────────────
step "Compiling Java sources..."
JAVA_FILES=$(find "$JAVA_SRC" "$GEN_DIR" -name "*.java")
javac \
    -source 11 -target 11 \
    -classpath "$PLATFORM" \
    -d "$OBJ_DIR" \
    $JAVA_FILES
ok "Java compiled"

# ── 3. Convert to DEX ───────────────────────────────────────
step "Converting to DEX (d8)..."
CLASS_FILES=$(find "$OBJ_DIR" -name "*.class")
"$BUILD_TOOLS/d8" \
    --release \
    --lib "$PLATFORM" \
    --output "$DEX_DIR" \
    $CLASS_FILES
ok "DEX created"

# ── 4. Build unsigned APK ───────────────────────────────────
step "Building unsigned APK..."
cp "$BUILD_DIR/base.apk" "$BUILD_DIR/unsigned.apk"

# Add DEX to APK
cd "$DEX_DIR"
zip -u "$BUILD_DIR/unsigned.apk" classes.dex
cd "$PROJECT_DIR"
ok "Unsigned APK built"

# ── 5. Align APK ────────────────────────────────────────────
step "Aligning APK..."
"$BUILD_TOOLS/zipalign" -f -p 4 "$BUILD_DIR/unsigned.apk" "$BUILD_DIR/aligned.apk"
ok "APK aligned"

# ── 6. Sign APK ─────────────────────────────────────────────
step "Signing APK..."

# Generate keystore if not exists
if [ ! -f "$KEYSTORE" ]; then
    step "Generating signing keystore..."
    keytool -genkeypair \
        -keystore "$KEYSTORE" \
        -alias "$KEY_ALIAS" \
        -keyalg RSA -keysize 2048 \
        -validity 10000 \
        -storepass "$KEY_PASS" \
        -keypass "$KEY_PASS" \
        -dname "CN=ConfiaWorks, O=ConfiaWorks, C=SV"
    ok "Keystore generated"
fi

"$BUILD_TOOLS/apksigner" sign \
    --ks "$KEYSTORE" \
    --ks-key-alias "$KEY_ALIAS" \
    --ks-pass "pass:$KEY_PASS" \
    --key-pass "pass:$KEY_PASS" \
    --out "$OUTPUT_DIR/confiaworks.apk" \
    "$BUILD_DIR/aligned.apk"
ok "APK signed"

# ── 7. Verify ───────────────────────────────────────────────
step "Verifying APK..."
"$BUILD_TOOLS/apksigner" verify "$OUTPUT_DIR/confiaworks.apk"
ok "APK verified"

APK_SIZE=$(du -h "$OUTPUT_DIR/confiaworks.apk" | cut -f1)
echo ""
echo -e "${GREEN}════════════════════════════════════════${RESET}"
echo -e "${GREEN}  APK generado exitosamente!${RESET}"
echo -e "${GREEN}  Tamaño: $APK_SIZE${RESET}"
echo -e "${GREEN}  Ubicación: $OUTPUT_DIR/confiaworks.apk${RESET}"
echo -e "${GREEN}════════════════════════════════════════${RESET}"
